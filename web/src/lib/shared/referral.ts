// Affiliate links: a coin's page opened with ?ref=<wallet> remembers who brought the visitor; their first buy then
// names that wallet to the hook, which ties the two for this coin. Pure data + viem.
import { encodeFunctionData, getAddress, isAddress, type Hex } from 'viem';
import { hookAbi } from './chain';
import type { Call } from './launch';

export const REF_PARAM = 'ref';
/** A link stops counting after this long without being opened again. */
export const REF_MAX_AGE_SECONDS = 30 * 86_400;

/** The wallet a link names, or null: not an address, the empty address, or the buyer's own wallet. */
export function cleanReferrer(raw: string | null | undefined, buyer?: string | null): Hex | null {
  if (!raw || !isAddress(raw.trim())) return null;
  const a = getAddress(raw.trim());
  if (/^0x0{40}$/.test(a)) return null;
  if (buyer && a.toLowerCase() === buyer.toLowerCase()) return null;
  return a;
}

/** The link somebody shares: the coin's page with their wallet in it. */
export const referralLink = (site: string, coin: string, wallet: string) => `${site.replace(/\/$/, '')}/coin/${coin.toLowerCase()}?${REF_PARAM}=${getAddress(wallet)}`;

/** What the browser keeps per coin after a link was opened. */
export type StoredRef = { referrer: Hex; at: number };
export const storedRefKey = (coin: string) => `hextrace:ref:${coin.toLowerCase()}`;
export function readStoredRef(raw: string | null, now: number, buyer?: string | null): Hex | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredRef>;
    if (typeof v.at !== 'number' || now - v.at > REF_MAX_AGE_SECONDS) return null;
    return cleanReferrer(v.referrer, buyer);
  } catch {
    return null;
  }
}

/** Pays `referrer` everything their links earned in one quote asset. Anyone may send it; the money goes to them. */
export const claimReferralCall = (hook: Hex, referrer: Hex, quote: Hex): Call => ({ to: hook, data: encodeFunctionData({ abi: hookAbi, functionName: 'claimReferral', args: [referrer, quote] }), value: 0n });

/** What a trade of `quoteIn` books for the referrer, in the quote asset, at the open offer's part (`refBps`). */
export function referralOf(quoteIn: bigint, coin: { taxBps: number; platformBps: number; refBps: number }): bigint {
  const tax = (quoteIn * BigInt(coin.taxBps) + 9_999n) / 10_000n;
  const rest = tax - (tax * BigInt(coin.platformBps)) / 10_000n;
  return (rest * BigInt(coin.refBps)) / 10_000n;
}
