// The gas limit a transaction is sent with. An estimate fits the chain exactly as it is at that moment. By the time
// the transaction lands the same call can need more: a coin launched with USDC or a stock needs up to 3.8% more gas
// when somebody else's launch lands first (its address, and with it the order of the pair, is a different one).
// Without room it would fail for a few units of gas. Only the gas that is used is paid for.
import type { Hex, PublicClient } from 'viem';
import type { Call } from './launch';

/** The estimate plus 30%. `undefined` when the node cannot estimate it: then the wallet decides, as it always could. */
export async function gasFor(pub: Pick<PublicClient, 'estimateGas'>, from: Hex, call: Call): Promise<bigint | undefined> {
  try {
    return ((await pub.estimateGas({ account: from, to: call.to, data: call.data, value: call.value })) * 13n) / 10n;
  } catch {
    return undefined;
  }
}
