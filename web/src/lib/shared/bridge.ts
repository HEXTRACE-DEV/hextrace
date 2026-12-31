// Buying from another network with one confirmation. The buyer pays on their own network (ETH on Base, BNB...), a
// bridge's filler brings exactly that much OKB to X Layer and, in the same transaction, runs our buy for the buyer's
// wallet (deliver.ts). If the buy cannot happen (price moved too far, coin not buyable), the bridge refunds the buyer
// on the network they paid on.
//
// The bridge is Relay (api.relay.link). Its key must not reach a browser, so the website asks through its own
// server; the test scripts ask directly. Both go through a `BridgeDoor`, and everything the bridge answers is
// checked here before a wallet is asked to sign anything. Pure viem, no browser or Node APIs.
import { decodeFunctionData, encodeFunctionData, type Hex } from 'viem';
import { SwapError, type Asset } from './anyswap';
import { CHAIN_ID, erc20Abi, NATIVE, XL } from './chain';
import type { Call } from './launch';

/** `call` set: exactly `amount` of OKB must arrive on X Layer and be spent by that call. Without it: `amount` of
 *  `from` goes in, and the answer says how much OKB that brings. */
export type BridgeAsk = { from: Asset; wallet: Hex; amount: bigint; call?: Call };
export type BridgeDoor = { quote: (ask: BridgeAsk, signal?: AbortSignal) => Promise<unknown>; status: (requestId: string, signal?: AbortSignal) => Promise<unknown> };

/** Our buy uses up to about 450,000 gas (a stock pair). The filler is told to allow for twice that. */
export const DELIVERY_GAS = 900_000;
export const BRIDGE_SLIPPAGE_BPS = 50;
/**
 * Of the OKB a plain transfer would bring, this much is asked for when the bridge also has to buy: the extra it
 * charges for an exact amount and for running the buy (measured at about 1%) has to fit in what the
 * buyer typed. What is not needed simply is not paid: the deposit is the bridge's own price for this amount.
 */
export const okbToSpend = (plainOkb: bigint) => (plainOkb * 985n) / 1000n;
const isAddress = (a: unknown): a is Hex => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
const isId = (a: unknown): a is Hex => typeof a === 'string' && /^0x[0-9a-fA-F]{64}$/.test(a);
const big = (v: unknown): bigint | null => (typeof v === 'string' && /^\d{1,78}$/.test(v) ? BigInt(v) : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null);
const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

/** The body Relay's quote endpoint takes. Only the fields it documents: it refuses unknown ones. */
export function relayBody(a: BridgeAsk): Record<string, unknown> {
  if (a.from.chainId === CHAIN_ID) throw new SwapError('noRoute', 'already on X Layer');
  if (a.amount <= 0n) throw new SwapError('tooSmall');
  if (a.call && (!same(a.call.to, XL.universalRouter) || a.call.value !== a.amount)) throw new SwapError('answer', 'the call must spend exactly what arrives, in the router');
  return {
    user: a.wallet,
    recipient: a.wallet,
    refundTo: a.wallet,
    originChainId: a.from.chainId,
    destinationChainId: CHAIN_ID,
    originCurrency: a.from.address,
    destinationCurrency: NATIVE,
    amount: a.amount.toString(),
    tradeType: a.call ? 'EXACT_OUTPUT' : 'EXACT_INPUT',
    // An exact amount must arrive, so the bridge asks for a little more up front in case its own rate moves while
    // the buyer signs. Its default is 2%; half a percent is plenty for a fill that takes seconds. If the rate moves
    // further than that, nothing is bought and the buyer is refunded.
    ...(a.call ? { txs: [{ to: a.call.to, value: a.call.value.toString(), data: a.call.data }], txsGasLimit: DELIVERY_GAS, slippageTolerance: String(BRIDGE_SLIPPAGE_BPS) } : {}),
  };
}

/** A door straight to Relay, for scripts and for our own server (which adds its key). */
export function relayDoor(f: typeof fetch, key?: string): BridgeDoor {
  const base = 'https://api.relay.link';
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) };
  const read = async (r: Response) => {
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (r.status === 429) throw new SwapError('rate');
    if (!r.ok || !j) {
      const code = String(j?.errorCode ?? '');
      const msg = typeof j?.message === 'string' ? j.message : `HTTP ${r.status}`;
      throw new SwapError(/AMOUNT_TOO_LOW|TOO_SMALL/i.test(code + msg) ? 'tooSmall' : /NO_SWAP_ROUTES|NO_QUOTES|UNSUPPORTED|INSUFFICIENT_LIQUIDITY|ROUTE/i.test(code + msg) ? 'noRoute' : 'answer', msg);
    }
    return j;
  };
  const go = async (url: string, init: RequestInit) => {
    try {
      return await f(url, init);
    } catch (e) {
      throw new SwapError('network', String((e as Error)?.message ?? e));
    }
  };
  return {
    // with a key the current endpoint, without one the old open one (slower limits, and it closes in February 2027)
    quote: async (ask, signal) => read(await go(`${base}${key ? '/quote/v3' : '/quote'}`, { method: 'POST', headers, body: JSON.stringify(relayBody(ask)), signal })),
    status: async (id, signal) => read(await go(`${base}/intents/status/v3?requestId=${id}`, { headers, signal })),
  };
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const usd = (v: unknown) => (Number(v) > 0 ? Number(v) : 0);

/** How much OKB `amount` of the buyer's asset brings to X Layer, after the bridge's own costs. */
export type BridgeRate = { okb: bigint; payUsd: number; costUsd: number; seconds: number; at: number };
export async function bridgeRate(door: BridgeDoor, a: Omit<BridgeAsk, 'call'>, signal?: AbortSignal): Promise<BridgeRate> {
  const d = obj(obj(await door.quote(a, signal)).details);
  const out = obj(d.currencyOut);
  const cur = obj(out.currency);
  const okb = big(out.amount);
  if (okb === null || okb <= 0n || Number(cur.chainId) !== CHAIN_ID || !same(cur.address, NATIVE)) throw new SwapError('answer', 'rate without an OKB amount');
  const payUsd = usd(obj(d.currencyIn).amountUsd);
  return { okb, payUsd, costUsd: Math.max(0, payUsd - usd(out.amountUsd)), seconds: Number(d.timeEstimate) || 0, at: Date.now() };
}

export type BridgeBuy = {
  requestId: Hex;
  /** What the buyer pays, in raw units of their asset. For a network's own coin it is the value of the deposit. */
  pay: bigint;
  /** ERC-20 only: the contract that pulls `pay`. Approve exactly `pay`, never more. */
  spender: Hex | null;
  /** The one transaction that sends the money, on the buyer's network. */
  deposit: { chainId: number; to: Hex; data: Hex; value: bigint };
  seconds: number;
  costUsd: number;
  quotedAt: number;
};

/**
 * A ready-to-sign purchase: the deposit on the buyer's network that makes the bridge run `ask.call` on X Layer.
 * Refuses any answer that is not exactly that: another network, another token, a different amount arriving, or a
 * step we do not know.
 */
export async function bridgeBuy(door: BridgeDoor, ask: BridgeAsk & { call: Call }, now: number, signal?: AbortSignal): Promise<BridgeBuy> {
  const j = obj(await door.quote(ask, signal));
  const d = obj(j.details);
  const cin = obj(d.currencyIn);
  const cout = obj(d.currencyOut);
  const pay = big(cin.amount);
  if (pay === null || pay <= 0n) throw new SwapError('answer', 'no amount to pay');
  if (Number(obj(cin.currency).chainId) !== ask.from.chainId || !same(obj(cin.currency).address, ask.from.address)) throw new SwapError('answer', 'priced in another asset');
  if (big(cout.amount) !== ask.amount || Number(obj(cout.currency).chainId) !== CHAIN_ID || !same(obj(cout.currency).address, NATIVE)) throw new SwapError('answer', 'a different amount would arrive');
  const native = ask.from.address.toLowerCase() === NATIVE;
  let spender: Hex | null = null;
  let deposit: BridgeBuy['deposit'] | null = null;
  let requestId: unknown = j.requestId;
  for (const s of Array.isArray(j.steps) ? (j.steps as Raw[]) : []) {
    requestId ??= s.requestId;
    // the open endpoint wraps each transaction in `items`; the current one puts it on the step itself
    const txs = Array.isArray(s.items) ? (s.items as Raw[]).map((i) => obj(i.data)) : [obj(s.data)];
    for (const t of txs) {
      const value = big(t.value) ?? (typeof t.value === 'string' && /^0x[0-9a-fA-F]+$/.test(t.value) ? BigInt(t.value) : null);
      if (Number(t.chainId) !== ask.from.chainId || !isAddress(t.to) || typeof t.data !== 'string' || !/^0x[0-9a-fA-F]*$/.test(t.data) || value === null) throw new SwapError('answer', 'a step for another network');
      if (t.from !== undefined && !same(t.from, ask.wallet)) throw new SwapError('answer', 'a step for another wallet');
      if (s.id === 'approve') {
        if (native || !same(t.to, ask.from.address) || value !== 0n) throw new SwapError('answer', 'an approval we did not ask for');
        const call = decodeFunctionData({ abi: erc20Abi, data: t.data as Hex });
        if (call.functionName !== 'approve') throw new SwapError('answer', 'an approval we did not ask for');
        spender = (call.args as readonly [Hex, bigint])[0];
      } else if (s.id === 'deposit' && !deposit) {
        if (native ? value !== pay : value !== 0n) throw new SwapError('answer', 'the deposit carries a different amount');
        deposit = { chainId: ask.from.chainId, to: t.to, data: t.data as Hex, value };
      } else throw new SwapError('answer', `unknown step ${String(s.id)}`);
    }
  }
  if (!deposit || !isId(requestId)) throw new SwapError('answer', 'no deposit to sign');
  // a token is pulled by the contract the deposit goes to; an approval for anybody else is refused
  if (spender && !same(spender, deposit.to)) throw new SwapError('answer', 'approval for a different contract');
  return { requestId, pay, spender, deposit, seconds: Number(d.timeEstimate) || 0, costUsd: Math.max(0, usd(cin.amountUsd) - usd(cout.amountUsd)), quotedAt: now };
}

/** The approval a token deposit needs first: exactly the amount, to the bridge's own contract. Null when enough is allowed. */
export function bridgeApproval(b: BridgeBuy, token: Hex, allowance: bigint): Call | null {
  if (!b.spender || allowance >= b.pay) return null;
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [b.spender, b.pay] }), value: 0n };
}

export type BridgeState = 'pending' | 'done' | 'refunded' | 'unknown';
/** Where a purchase is. "done" = the buy ran on X Layer; "refunded" = the money is back on the buyer's network. */
export async function bridgeStatus(door: BridgeDoor, requestId: string, signal?: AbortSignal): Promise<{ state: BridgeState; destinationTx: Hex | null; reason: string | null }> {
  const j = obj(await door.status(requestId, signal));
  const s = String(j.status ?? '');
  const hashes = Array.isArray(j.txHashes) ? (j.txHashes as unknown[]).filter(isId) : [];
  // "failure" is not the end for the bridge: it retries or refunds, so it stays pending here
  const state: BridgeState = s === 'success' ? 'done' : s === 'refund' ? 'refunded' : ['waiting', 'depositing', 'pending', 'submitted', 'failure'].includes(s) ? 'pending' : 'unknown';
  return { state, destinationTx: hashes[0] ?? null, reason: typeof j.revertReason === 'string' ? j.revertReason : typeof j.failReason === 'string' ? j.failReason : null };
}
