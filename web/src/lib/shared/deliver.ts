// Buying a coin for somebody else's wallet with OKB, in one call. A bridge that brought the buyer's money to X Layer
// (or anyone holding OKB) makes the call; the coin always goes straight to `recipient`, never to the caller.
//
// A coin priced in OKB is one swap. For a coin priced in USDC or a stock the same call first turns the OKB into that
// asset in Uniswap v3's own pools (OKB -> dollar, dollar -> stock) and spends all of it on the coin.
// Pure viem: the web, the server and the scripts run this same code.
import { concatHex, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, numberToHex, parseAbi, parseAbiParameters, toFunctionSelector, type Hex, type PublicClient } from 'viem';
import { affiliateData } from './affiliate';
import { erc20Abi, NATIVE, routerAbi, XL } from './chain';
import type { Call } from './launch';
import { stockQuote } from './quotes';
import { poolKeyOf, zeroForOne } from './swap';
import { TradeError, type Market } from './trade';

/** Wrapped OKB, the form Uniswap v3 pools hold. */
export const WOKB = '0xe538905cf8410324e03a5a23c1c177a474d59b2b' as const;
/** The deep pools of X Layer used here are the 0.05% ones: OKB/USDC, OKB/USDG and every stock's dollar pool. */
const FEE = 500;
/** Universal Router shorthands: "the router itself", and "everything the router holds". */
const ROUTER = '0x0000000000000000000000000000000000000002' as const;
const ALL = 1n << 255n;

const V3_SWAP_EXACT_IN = '00', WRAP_ETH = '0b', V4_SWAP = '10';
// v4-periphery actions: SWAP_EXACT_IN_SINGLE, SETTLE, TAKE
const SWAP = '06', SETTLE = '0b', TAKE = '0e';
const swapParams = parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)');
const v4Input = parseAbiParameters('bytes actions, bytes[] params');
const settle = parseAbiParameters('address currency, uint256 amount, bool payerIsUser');
const take = parseAbiParameters('address currency, address recipient, uint256 amount');

/** The v3 path from wrapped OKB to a coin's pair asset. Null when the coin is priced in OKB itself. */
export function okbPath(quote: Hex): Hex | null {
  const q = quote.toLowerCase() as Hex;
  if (q === NATIVE) return null;
  const fee = numberToHex(FEE, { size: 3 });
  const stock = stockQuote(q);
  return stock ? concatHex([WOKB, fee, stock.stable as Hex, fee, q]) : concatHex([WOKB, fee, q]);
}

/** `link` = the buyer's own signature of the affiliate link. It ties the buyer only when the buyer sends this call
 *  themselves; a call sent by a bridge still pays `referrer` for this one trade. */
export type Delivery = { market: Market; amountOkb: bigint; minOut: bigint; recipient: Hex; deadline: bigint; referrer?: Hex | null; link?: Hex | null };

/** The one call: `amountOkb` of OKB goes in with it, at least `minOut` of the coin reaches `recipient`, or it all reverts. */
export function deliverCall(o: Delivery): Call {
  const { token, quote, hook } = o.market;
  const key = poolKeyOf(token, quote, hook);
  const path = okbPath(quote);
  const hookData = affiliateData(o.referrer, o.link, true);
  // 0 as the amount = "what was settled just before", which is everything that arrived
  const swap = encodeAbiParameters(swapParams, [{ poolKey: key, zeroForOne: zeroForOne(key, quote, true), amountIn: 0n, amountOutMinimum: o.minOut, minHopPriceX36: 0n, hookData }]);
  const pay = encodeAbiParameters(settle, [quote, path ? ALL : o.amountOkb, false]);
  const out = encodeAbiParameters(take, [token, o.recipient, 0n]);
  const v4 = encodeAbiParameters(v4Input, [`0x${SETTLE}${SWAP}${TAKE}`, [pay, swap, out]]);
  const inputs: Hex[] = path
    ? [
        encodeAbiParameters(parseAbiParameters('address, uint256'), [ROUTER, o.amountOkb]),
        // The coin's own minimum below protects the whole way, so this leg needs none of its own. Router 2.1.x also
        // reads a list of per-hop price limits at the end (empty = none); without it a one-pool path does not decode.
        encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool, uint256[]'), [ROUTER, o.amountOkb, 0n, path, false, []]),
        v4,
      ]
    : [v4];
  const commands = `0x${path ? WRAP_ETH + V3_SWAP_EXACT_IN : ''}${V4_SWAP}` as Hex;
  return { to: XL.universalRouter as Hex, data: encodeFunctionData({ abi: routerAbi, functionName: 'execute', args: [commands, inputs, o.deadline] }), value: o.amountOkb };
}

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
const multiAbi = parseAbi(['struct Call3Value { address target; bool allowFailure; uint256 value; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3Value(Call3Value[] calls) payable returns (Result[] returnData)']);
const SNIPE = toFunctionSelector('error SnipeLimit(uint256,uint256)').slice(2);

/**
 * How many coins `o` would bring to the recipient right now. It runs the very call that will be sent, hook, fee and
 * every leg included, without sending anything: asked as a contract that really holds OKB (the wrapped-OKB contract),
 * so the node needs nothing special. Throws TradeError like `quoteSwap`.
 */
export async function simulateDelivery(pub: Pick<PublicClient, 'call'>, o: Delivery): Promise<bigint> {
  if (o.amountOkb <= 0n || o.amountOkb >= 1n << 127n) throw new TradeError('amount');
  const call = deliverCall({ ...o, minOut: 0n });
  const held = { target: o.market.token, allowFailure: false, value: 0n, callData: encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [o.recipient] }) };
  try {
    const { data } = await pub.call({
      account: WOKB,
      to: MULTICALL3,
      value: o.amountOkb,
      data: encodeFunctionData({ abi: multiAbi, functionName: 'aggregate3Value', args: [[held, { target: call.to, allowFailure: false, value: call.value, callData: call.data }, held]] }),
    });
    if (!data) throw new TradeError('amount');
    const r = decodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3Value', data });
    const got = BigInt(r[2]!.returnData) - BigInt(r[0]!.returnData);
    if (got <= 0n) throw new TradeError('amount');
    return got;
  } catch (e) {
    if (e instanceof TradeError) throw e;
    const raw = JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    if (raw.includes(SNIPE)) throw new TradeError('snipe');
    if (/revert/i.test(raw)) throw new TradeError('amount');
    throw e;
  }
}
