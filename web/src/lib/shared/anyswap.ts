// Swap: pay for a HEXTRACE coin with any coin in the wallet, on X Layer or on another EVM network (not Solana).
//
// How it works, in the buyer's order:
//   1. The coin is paid in its pair asset (OKB, USDC or a stock token). A wallet that already holds that asset on
//      X Layer buys in one step.
//   2. Anything else is first turned into the pair asset on X Layer, delivered to the buyer's own wallet. That leg
//      is found and built by LI.FI's public API (swaps on X Layer, bridges from other networks), called straight
//      from the buyer's browser: no key, and no server of ours in between.
//   3. Then the buy itself, through Uniswap's Universal Router, with what arrived.
// Selling works the other way round: sell for the pair asset, then turn that into whatever the seller wants.
//
// Pure fetch + viem, no browser or Node APIs: the website and the test scripts run this same code.
import { encodeFunctionData, maxUint256, type Hex } from 'viem';
import { CHAIN_ID, erc20Abi, NATIVE } from './chain';
import type { Call } from './launch';

const API = 'https://li.quest/v1';
/** Sent with every quote so the route provider can tell where its traffic comes from. Not a key. */
const INTEGRATOR = 'hextrace';
export const DEFAULT_CONVERT_SLIPPAGE = 0.01;
/** Below this the fixed costs of a route eat most of the amount: the website warns instead of quoting. */
export const MIN_CONVERT_USD = 1;

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
export class SwapError extends Error {
  constructor(readonly why: 'noRoute' | 'tooSmall' | 'rate' | 'network' | 'answer', message?: string) { super(message ?? why); }
}

async function get(f: Fetch, path: string, params: Record<string, string>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  let r: Awaited<ReturnType<Fetch>>;
  try {
    r = await f(`${API}${path}?${new URLSearchParams(params)}`, signal ? { signal } : undefined);
  } catch (e) {
    throw new SwapError('network', String((e as Error)?.message ?? e));
  }
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (r.status === 429) throw new SwapError('rate');
  if (!r.ok || !j) {
    const msg = typeof j?.message === 'string' ? j.message : `HTTP ${r.status}`;
    // The provider answers 404 with a text when nothing connects the two assets, or the amount is too small for it.
    throw new SwapError(r.status === 404 ? (/amount|small|minimum/i.test(msg) ? 'tooSmall' : 'noRoute') : 'answer', msg);
  }
  return j;
}

// ------------------------------------------------------------------ what the wallet holds

export type Held = {
  chainId: number;
  /** 0x0 = the network's own coin (ETH, OKB, BNB...). */
  address: Hex;
  symbol: string;
  name: string;
  decimals: number;
  amount: bigint;
  /** Dollar value, when the provider knows a price. */
  usd: number | null;
  logo: string | null;
  /** The provider's own screening of the token. Unverified tokens are shown last and marked, never hidden. */
  verified: boolean;
};

type RawToken = { address?: string; symbol?: string; name?: string; decimals?: number; amount?: string; chainId?: number; priceUSD?: string; logoURI?: string; verificationStatus?: string };
const isHexAddress = (a: unknown): a is Hex => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);

/** The EVM networks the provider serves, by id. Solana and other non-EVM networks are left out on purpose. */
export async function evmChains(f: Fetch, signal?: AbortSignal): Promise<Map<number, { name: string; logo: string | null; explorer: string | null; nativeSymbol: string }>> {
  const j = await get(f, '/chains', { chainTypes: 'EVM' }, signal);
  const out = new Map<number, { name: string; logo: string | null; explorer: string | null; nativeSymbol: string }>();
  for (const c of (Array.isArray(j.chains) ? j.chains : []) as Record<string, unknown>[]) {
    if (c.mainnet === false || typeof c.id !== 'number') continue;
    const explorers = (c.metamask as { blockExplorerUrls?: string[] } | undefined)?.blockExplorerUrls;
    out.set(c.id, { name: String(c.name ?? c.id), logo: typeof c.logoURI === 'string' ? c.logoURI : null, explorer: explorers?.[0] ?? null, nativeSymbol: String((c.nativeToken as { symbol?: string } | undefined)?.symbol ?? '') });
  }
  return out;
}

/**
 * Everything the wallet holds on the EVM networks the provider knows, richest first. One request. Balances are the
 * provider's reading, good for choosing what to pay with; the amount actually spendable is checked on chain when the
 * step is built.
 */
export async function walletHoldings(f: Fetch, wallet: Hex, signal?: AbortSignal): Promise<Held[]> {
  const j = await get(f, `/wallets/${wallet}/balances`, {}, signal);
  const out: Held[] = [];
  for (const [chain, list] of Object.entries((j.balances ?? {}) as Record<string, RawToken[]>)) {
    const chainId = Number(chain);
    if (!Number.isInteger(chainId) || !Array.isArray(list)) continue; // non-EVM networks have text ids
    for (const t of list) {
      if (!isHexAddress(t.address) || typeof t.decimals !== 'number' || !/^\d+$/.test(t.amount ?? '')) continue;
      const amount = BigInt(t.amount!);
      if (amount === 0n) continue;
      const price = Number(t.priceUSD);
      out.push({
        chainId,
        address: t.address.toLowerCase() as Hex,
        symbol: String(t.symbol ?? '?').slice(0, 24),
        name: String(t.name ?? '').slice(0, 64),
        decimals: t.decimals,
        amount,
        usd: price > 0 ? (Number(amount) / 10 ** t.decimals) * price : null,
        logo: typeof t.logoURI === 'string' && t.logoURI.startsWith('https://') ? t.logoURI : null,
        verified: t.verificationStatus === 'verified',
      });
    }
  }
  return out.sort((a, b) => Number(b.verified) - Number(a.verified) || (b.usd ?? -1) - (a.usd ?? -1));
}

/** Fills in dollar values and logos from `tokenPrices`, and sorts again: verified first, then richest first. */
export function withPrices(held: Held[], prices: Map<string, { usd: number; logo: string | null }>): Held[] {
  return held
    .map((h) => {
      const p = prices.get(`${h.chainId}:${h.address}`);
      return p ? { ...h, usd: (Number(h.amount) / 10 ** h.decimals) * p.usd, logo: h.logo ?? p.logo } : h;
    })
    .sort((a, b) => Number(b.verified) - Number(a.verified) || (b.usd ?? -1) - (a.usd ?? -1));
}

/** Dollar prices of the tokens the provider lists on some networks, keyed "chainId:address" (lower case). */
export async function tokenPrices(f: Fetch, chainIds: number[], signal?: AbortSignal): Promise<Map<string, { usd: number; logo: string | null }>> {
  const j = await get(f, '/tokens', { chains: chainIds.join(',') }, signal);
  const out = new Map<string, { usd: number; logo: string | null }>();
  for (const [chain, list] of Object.entries((j.tokens ?? {}) as Record<string, RawToken[]>)) {
    for (const t of Array.isArray(list) ? list : []) {
      const usd = Number(t.priceUSD);
      if (isHexAddress(t.address) && usd > 0) out.set(`${chain}:${t.address.toLowerCase()}`, { usd, logo: typeof t.logoURI === 'string' ? t.logoURI : null });
    }
  }
  return out;
}

/** One token as the provider lists it: name, decimals, dollar price and logo. Null when it does not know the token. */
export async function tokenInfo(f: Fetch, a: { chainId: number; address: Hex }, signal?: AbortSignal): Promise<{ symbol: string; name: string; decimals: number; usd: number | null; logo: string | null } | null> {
  const t = (await get(f, '/token', { chain: String(a.chainId), token: a.address }, signal).catch(() => null)) as RawToken | null;
  if (!t || typeof t.decimals !== 'number') return null;
  const usd = Number(t.priceUSD);
  return { symbol: String(t.symbol ?? '?').slice(0, 24), name: String(t.name ?? '').slice(0, 64), decimals: t.decimals, usd: usd > 0 ? usd : null, logo: typeof t.logoURI === 'string' && t.logoURI.startsWith('https://') ? t.logoURI : null };
}

// ------------------------------------------------------------------ turning one asset into another

export type Asset = { chainId: number; address: Hex };
export const sameAsset = (a: Asset, b: Asset) => a.chainId === b.chainId && a.address.toLowerCase() === b.address.toLowerCase();
/** The asset a coin is paid in, as an asset on X Layer. */
export const pairAsset = (quote: Hex): Asset => ({ chainId: CHAIN_ID, address: quote.toLowerCase() as Hex });

export type Conversion = {
  from: Asset;
  to: Asset;
  amountIn: bigint;
  /** What the route expects to deliver, and the least it may deliver before it reverts or refunds. */
  amountOut: bigint;
  amountOutMin: bigint;
  /** Name of the swap or bridge the provider picked. */
  via: string;
  /** Seconds until the money arrives on the destination network (0 = same transaction). */
  seconds: number;
  /** Costs already inside the quoted amounts, and network gas on the sending side, in dollars. */
  feeUsd: number;
  gasUsd: number;
  /** ERC-20 inputs: the contract that must be allowed to pull `amountIn`. Null for a network's own coin. */
  spender: Hex | null;
  /** The transaction to sign on `from.chainId`. */
  tx: { chainId: number; to: Hex; data: Hex; value: bigint; gasLimit: bigint | null };
  quotedAt: number;
};

const usdSum = (xs: unknown, only?: (x: Record<string, unknown>) => boolean) =>
  (Array.isArray(xs) ? (xs as Record<string, unknown>[]) : []).filter((x) => !only || only(x)).reduce((a, x) => a + (Number(x.amountUSD) || 0), 0);
const big = (v: unknown): bigint | null => (typeof v === 'string' && /^(0x[0-9a-fA-F]+|\d+)$/.test(v) ? BigInt(v) : null);

/**
 * A ready-to-sign route that turns `amountIn` of one asset into another, delivered to `wallet` (the same wallet on
 * the destination network). `slippage` is a fraction (0.01 = 1%). `now` is the caller's clock in milliseconds.
 */
export async function quoteConversion(f: Fetch, a: { from: Asset; to: Asset; amountIn: bigint; wallet: Hex; slippage?: number; now: number }, signal?: AbortSignal): Promise<Conversion> {
  if (a.amountIn <= 0n) throw new SwapError('tooSmall');
  if (sameAsset(a.from, a.to)) throw new SwapError('noRoute', 'same asset');
  const j = await get(
    f,
    '/quote',
    {
      fromChain: String(a.from.chainId),
      toChain: String(a.to.chainId),
      fromToken: a.from.address,
      toToken: a.to.address,
      fromAmount: a.amountIn.toString(),
      fromAddress: a.wallet,
      toAddress: a.wallet,
      slippage: String(a.slippage ?? DEFAULT_CONVERT_SLIPPAGE),
      integrator: INTEGRATOR,
    },
    signal,
  );
  const e = (j.estimate ?? {}) as Record<string, unknown>;
  const tr = (j.transactionRequest ?? {}) as Record<string, unknown>;
  const out = big(e.toAmount);
  const min = big(e.toAmountMin);
  if (out === null || min === null || out <= 0n || !isHexAddress(tr.to) || typeof tr.data !== 'string' || !tr.data.startsWith('0x')) throw new SwapError('answer', 'quote without a transaction');
  // The transaction must be for the network the buyer is paying on; anything else is not what was asked for.
  if (Number(tr.chainId) !== a.from.chainId) throw new SwapError('answer', 'quote for another network');
  const native = a.from.address.toLowerCase() === NATIVE;
  const spender = native ? null : isHexAddress(e.approvalAddress) ? e.approvalAddress : null;
  if (!native && !spender) throw new SwapError('answer', 'quote without an approval address');
  const value = big(tr.value) ?? 0n;
  // Paying with the network's own coin: the transaction carries at least the amount (a bridge may add its fee).
  if (native && value < a.amountIn) throw new SwapError('answer', 'quote value below the amount');
  return {
    from: a.from,
    to: a.to,
    amountIn: a.amountIn,
    amountOut: out,
    amountOutMin: min,
    via: String((j.toolDetails as { name?: string } | undefined)?.name ?? j.tool ?? ''),
    seconds: Number(e.executionDuration) || 0,
    feeUsd: usdSum(e.feeCosts, (x) => x.included !== false),
    gasUsd: usdSum(e.gasCosts),
    spender,
    tx: { chainId: a.from.chainId, to: tr.to, data: tr.data as Hex, value, gasLimit: big(tr.gasLimit) },
    quotedAt: a.now,
  };
}

/** Quotes go stale: prices move and bridges reprice. Ask again after this long. */
export const CONVERSION_MAX_AGE_MS = 45_000;
export const isStale = (c: Conversion, now: number) => now - c.quotedAt > CONVERSION_MAX_AGE_MS;

/** The approval a conversion needs first, or null. Exactly the amount: the spender is a third party's contract. */
export function conversionApproval(c: Conversion, allowance: bigint): Call | null {
  if (!c.spender || allowance >= c.amountIn) return null;
  return { to: c.from.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [c.spender, c.amountIn] }), value: 0n };
}

export type ConversionState = 'pending' | 'done' | 'refunded' | 'failed' | 'unknown';
/**
 * Where a cross-network conversion is. `received` is what really arrived on the destination network (raw units),
 * once it has. A same-network conversion is finished when its own transaction is: no need to ask.
 */
export async function conversionStatus(f: Fetch, c: Pick<Conversion, 'from' | 'to'>, txHash: Hex, signal?: AbortSignal): Promise<{ state: ConversionState; received: bigint | null; destinationTx: Hex | null }> {
  let j: Record<string, unknown>;
  try {
    j = await get(f, '/status', { txHash, fromChain: String(c.from.chainId), toChain: String(c.to.chainId) }, signal);
  } catch (e) {
    if (e instanceof SwapError && (e.why === 'noRoute' || e.why === 'answer')) return { state: 'unknown', received: null, destinationTx: null };
    throw e;
  }
  const receiving = (j.receiving ?? {}) as Record<string, unknown>;
  const status = String(j.status ?? '');
  const sub = String(j.substatus ?? '');
  const state: ConversionState = status === 'DONE' ? (sub === 'REFUNDED' ? 'refunded' : 'done') : status === 'FAILED' ? 'failed' : status === 'PENDING' ? 'pending' : 'unknown';
  // "done" only counts when the provider names the asset that was asked for: a partial fill pays out something else.
  const rightToken = isHexAddress((receiving.token as { address?: string } | undefined)?.address) && (receiving.token as { address: string }).address.toLowerCase() === c.to.address.toLowerCase();
  return {
    state: state === 'done' && !rightToken ? 'refunded' : state,
    received: state === 'done' && rightToken ? big(receiving.amount) : null,
    destinationTx: typeof receiving.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(receiving.txHash) ? (receiving.txHash as Hex) : null,
  };
}

// ------------------------------------------------------------------ the plan for one swap

export type SwapPlan =
  /** The wallet pays in the coin's own pair asset on X Layer: just the buy. */
  | { kind: 'direct'; pay: Asset }
  /** First turn `pay` into the pair asset on X Layer (one transaction, plus an approval for tokens), then buy. */
  | { kind: 'convert'; pay: Asset; into: Asset; crossNetwork: boolean };

/** How `pay` reaches a coin priced in `quote`. Pure: no network. */
export function planBuy(pay: Asset, quote: Hex): SwapPlan {
  const into = pairAsset(quote);
  return sameAsset(pay, into) ? { kind: 'direct', pay } : { kind: 'convert', pay, into, crossNetwork: pay.chainId !== CHAIN_ID };
}

/** How the proceeds of a sale reach the asset the seller wants. */
export function planSell(quote: Hex, want: Asset): { kind: 'direct' } | { kind: 'convert'; from: Asset; into: Asset; crossNetwork: boolean } {
  const from = pairAsset(quote);
  return sameAsset(from, want) ? { kind: 'direct' } : { kind: 'convert', from, into: want, crossNetwork: want.chainId !== CHAIN_ID };
}

/**
 * How much of the pair asset to spend on the coin after a conversion arrived: what really arrived, never more than
 * the wallet now holds, and for OKB a little is left for gas.
 */
export function spendAfterConversion(received: bigint, balance: bigint, quote: Hex, gasReserve: bigint): bigint {
  const cap = quote.toLowerCase() === NATIVE ? (balance > gasReserve ? balance - gasReserve : 0n) : balance;
  return received < cap ? received : cap;
}

export const MAX_APPROVAL = maxUint256;
