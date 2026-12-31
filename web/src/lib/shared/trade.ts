import { encodeFunctionData, maxUint256, toFunctionSelector, type Hex, type PublicClient } from 'viem';
import { CHAIN_ID, erc20Abi, NATIVE, permit2Abi, quoterAbi, XL } from './chain';
import type { Call } from './launch';
import { buildSwap, MAX160, permitTypedData, poolKeyOf, withSlippage, zeroForOne, type PermitSingle } from './swap';

export const GAS_RESERVE = 2_000_000_000_000_000n; // 0.002 OKB
export const DEFAULT_SLIPPAGE_BPS = 300;
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
const multicallAbi = [{ type: 'function', name: 'getEthBalance', stateMutability: 'view', inputs: [{ name: 'addr', type: 'address' }], outputs: [{ name: 'balance', type: 'uint256' }] }] as const;
const SNIPE = toFunctionSelector('error SnipeLimit(uint256,uint256)').slice(2);

export type Market = { token: Hex; quote: Hex; hook: Hex };
export class TradeError extends Error {
  constructor(readonly why: 'snipe' | 'amount') { super(why); }
}

type Reader = Pick<PublicClient, 'simulateContract' | 'multicall' | 'getCode'>;

export async function quoteSwap(pub: Reader, m: Market, isBuy: boolean, amount: bigint, out = false): Promise<bigint> {
  if (amount <= 0n || amount >= 1n << 127n) throw new TradeError('amount');
  const key = poolKeyOf(m.token, m.quote, m.hook);
  try {
    const { result } = await pub.simulateContract({
      abi: quoterAbi,
      address: XL.quoter as Hex,
      functionName: out ? 'quoteExactOutputSingle' : 'quoteExactInputSingle',
      args: [{ poolKey: key, zeroForOne: zeroForOne(key, m.quote, isBuy), exactAmount: amount, hookData: '0x' }],
    });
    if (result[0] === 0n) throw new TradeError('amount');
    return result[0];
  } catch (e) {
    if (e instanceof TradeError) throw e;
    const raw = JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    if (raw.includes(SNIPE)) throw new TradeError('snipe');
    if (/revert/i.test(raw)) throw new TradeError('amount');
    throw e;
  }
}

export function impactPct(isBuy: boolean, amountIn: bigint, amountOut: bigint, taxBps: number, priceE18: bigint): number {
  if (priceE18 <= 0n || amountIn <= 0n || amountOut <= 0n) return 0;
  const keep = 1 - taxBps / 10_000;
  const paid = isBuy ? (Number(amountIn) * keep) / (Number(amountOut) / 1e18) : Number(amountOut) / keep / (Number(amountIn) / 1e18);
  const spot = Number(priceE18) / 1e18;
  return Math.max(0, Math.round((isBuy ? paid / spot - 1 : 1 - paid / spot) * 1000) / 10);
}

export type WalletState = { native: bigint; quote: bigint; token: bigint; erc20: bigint; permit: { amount: bigint; expiration: number; nonce: number } };

export async function walletState(pub: Reader, m: Market, wallet: Hex, isBuy: boolean): Promise<WalletState> {
  const native = m.quote.toLowerCase() === NATIVE;
  const tokenIn = isBuy ? m.quote : m.token;
  const erc20In = !(isBuy && native);
  const token = { abi: erc20Abi, address: m.token, functionName: 'balanceOf', args: [wallet] } as const;
  const [eth, tk, q, allowance, permit] = await pub.multicall({
    allowFailure: false,
    multicallAddress: MULTICALL3,
    contracts: [
      { abi: multicallAbi, address: MULTICALL3, functionName: 'getEthBalance', args: [wallet] },
      token,
      native ? token : { ...token, address: m.quote },
      { abi: erc20Abi, address: erc20In ? tokenIn : m.token, functionName: 'allowance', args: [wallet, XL.permit2 as Hex] },
      { abi: permit2Abi, address: XL.permit2 as Hex, functionName: 'allowance', args: [wallet, erc20In ? tokenIn : m.token, XL.universalRouter as Hex] },
    ],
  });
  return { native: eth, token: tk, quote: native ? eth : q, erc20: allowance, permit: { amount: permit[0], expiration: permit[1], nonce: permit[2] } };
}

type JsonCall = { to: Hex; data: Hex; value: string };
export type SwapStep = { kind: 'approve'; call: JsonCall } | { kind: 'permit'; permit: JsonPermit; typedData: unknown } | { kind: 'swap'; call: JsonCall | null; deadline: string };
export type JsonPermit = { token: Hex; amount: string; expiration: number; nonce: number; spender: Hex; sigDeadline: string };

const json = (c: Call): JsonCall => ({ to: c.to, data: c.data, value: c.value.toString() });
const permitOf = (p: JsonPermit): PermitSingle => ({ details: { token: p.token, amount: BigInt(p.amount), expiration: p.expiration, nonce: p.nonce }, spender: p.spender, sigDeadline: BigInt(p.sigDeadline) });
export const permitMessage = (p: JsonPermit) => permitTypedData(CHAIN_ID, permitOf(p));

export type Order = { market: Market; isBuy: boolean; amountIn: bigint; minOut: bigint; deadline: bigint; referrer?: Hex | null; /** The buyer's own signature of the link (`linkMessage`): with it the hook ties the buyer to `referrer`. */ link?: Hex | null };
export const swapCall = (o: Order, signed?: { permit: JsonPermit; signature: Hex }): Call =>
  buildSwap({ key: poolKeyOf(o.market.token, o.market.quote, o.market.hook), quote: o.market.quote, isBuy: o.isBuy, amountIn: o.amountIn, minOut: o.minOut, deadline: o.deadline, referrer: o.referrer, link: o.link, ...(signed ? { permit: { permit: permitOf(signed.permit), signature: signed.signature } } : {}) });

export async function swapSteps(pub: Reader, o: Order, wallet: Hex, w: WalletState, now: number): Promise<SwapStep[]> {
  const steps: SwapStep[] = [];
  const tokenIn = o.isBuy ? o.market.quote : o.market.token;
  let permit = false;
  if (tokenIn.toLowerCase() !== NATIVE) {
    if (w.erc20 < o.amountIn) steps.push({ kind: 'approve', call: { to: tokenIn, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [XL.permit2 as Hex, maxUint256] }), value: '0' } });
    if (w.permit.amount < o.amountIn || w.permit.expiration < now + 600) {
      const code = await pub.getCode({ address: wallet });
      if (code && code !== '0x') {
        steps.push({ kind: 'approve', call: { to: XL.permit2 as Hex, data: encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [tokenIn, XL.universalRouter as Hex, MAX160, now + 30 * 86_400] }), value: '0' } });
      } else {
        const p: JsonPermit = { token: tokenIn, amount: MAX160.toString(), expiration: now + 30 * 86_400, nonce: w.permit.nonce, spender: XL.universalRouter as Hex, sigDeadline: String(now + 1800) };
        const typed = JSON.parse(JSON.stringify(permitMessage(p), (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
        steps.push({ kind: 'permit', permit: p, typedData: typed });
        permit = true;
      }
    }
  }
  steps.push({ kind: 'swap', call: permit ? null : json(swapCall(o)), deadline: o.deadline.toString() });
  return steps;
}

export { withSlippage };
