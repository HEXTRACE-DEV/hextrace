// The affiliate offer of a coin: the creator pays the people who bring traders a part of the fee, for as long as they
// want. The rules live in contracts/src/HextraceHook.sol (and HextraceSplit.sol for a team); this file holds the
// limits, the form the web shows, and the transactions. Pure viem, no browser or Node APIs.
import { encodeAbiParameters, encodeFunctionData, formatUnits, parseUnits, type Hex } from 'viem';
import { hookAbi, SUPPLY, splitAbi } from './chain';
import type { Call } from './launch';
import { quoteDecimals } from './quotes';

/** The contract's own limits, in percent of the fee left after the platform share. */
export const MIN_AFFILIATE_PCT = 5;
export const MAX_AFFILIATE_PCT = 80;
/** The form's longest time limit: a year. The contract takes any. */
export const MAX_AFFILIATE_HOURS = 24 * 365;
/** The form asks for a target at least this far above the market cap now, so the offer does not end at once. */
const TARGET_ROOM = { num: 105n, den: 100n };

export type AffiliateTerms = { bps: number; duration: number; mcapTarget: bigint };
export const NO_AFFILIATE: AffiliateTerms = { bps: 0, duration: 0, mcapTarget: 0n };

/** What the creator fills in. `hours` 0 = no time limit; `target` '' = no market-cap stop, else in the quote asset. */
export type AffiliateDraft = { pct: number; hours: number; target: string };
export const DEFAULT_AFFILIATE: AffiliateDraft = { pct: 40, hours: 0, target: '' };

/** The most a coin can offer: holders and burn keep their parts, and a coin without a fee has nothing to offer. */
export const maxAffiliatePct = (c: { taxBps: number; holderBps: number; burnBps: number }): number =>
  c.taxBps === 0 ? 0 : Math.min(MAX_AFFILIATE_PCT, Math.floor((10_000 - c.holderBps - c.burnBps) / 100));

export type AffiliateIssue = 'affPct' | 'affHours' | 'affTarget' | 'affTargetLow';

const targetOf = (d: Pick<AffiliateDraft, 'target'>, quote: string): bigint | null => {
  const s = d.target.trim();
  if (!s) return 0n;
  const dec = quoteDecimals(quote);
  if (!/^\d{1,12}(\.\d+)?$/.test(s) || (s.split('.')[1] ?? '').length > dec) return null;
  const v = parseUnits(s as `${number}`, dec);
  return v > 0n ? v : null;
};

/** What the contract would refuse. `mcap` = the market cap now (or at launch), in raw quote units; null = unknown. */
export function affiliateIssues(d: AffiliateDraft, maxPct: number, quote: string, mcap: bigint | null): AffiliateIssue[] {
  const out: AffiliateIssue[] = [];
  if (!Number.isInteger(d.pct) || d.pct < MIN_AFFILIATE_PCT || d.pct > maxPct) out.push('affPct');
  if (!Number.isInteger(d.hours) || d.hours < 0 || d.hours > MAX_AFFILIATE_HOURS) out.push('affHours');
  const target = targetOf(d, quote);
  if (target === null) out.push('affTarget');
  else if (target > 0n && mcap !== null && target * TARGET_ROOM.den < mcap * TARGET_ROOM.num) out.push('affTargetLow');
  return out;
}

export const affiliateTerms = (d: AffiliateDraft, quote: string): AffiliateTerms => ({ bps: d.pct * 100, duration: d.hours * 3600, mcapTarget: targetOf(d, quote) ?? 0n });

/** A market cap `times` the one now, as the short decimal string the form keeps (three meaningful digits). */
export function targetAt(mcap: bigint, times: number, quote: string): string {
  const v = Number(formatUnits(mcap, quoteDecimals(quote))) * times;
  if (!(v > 0)) return '';
  const digits = Math.max(0, 2 - Math.floor(Math.log10(v)));
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 2);
  return digits > 0 ? String(Number(v.toFixed(Math.min(digits, 8)))) : String(Math.round(v / unit) * unit);
}

/** Checks a draft that came from outside. Null = no offer. */
export function cleanAffiliate(raw: unknown): AffiliateDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number, def: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : def);
  return {
    pct: int(r.pct, MIN_AFFILIATE_PCT, MAX_AFFILIATE_PCT, DEFAULT_AFFILIATE.pct),
    hours: int(r.hours, 0, MAX_AFFILIATE_HOURS, 0),
    target: typeof r.target === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(r.target) ? r.target : '',
  };
}

// ------------------------------------------------------------------ the offer as the chain has it

/** A coin's last offer. `bps` 0 = closed. `endsAt` 0 = no time limit; `mcapTarget` 0 = no market-cap stop. */
export type AffiliateRow = { bps: number; openedAt: number; endsAt: number; mcapTarget: bigint };
/** What a trade pays at `now` (chain seconds): an offer that ran out of time ends without a transaction. */
export const liveBps = (a: Pick<AffiliateRow, 'bps' | 'endsAt'>, now: number): number => (a.endsAt !== 0 && now >= a.endsAt ? 0 : a.bps);

/** Pool price (sqrt, X96) back to a market cap in quote units: the target as the hook stores it. */
export function mcapFromSqrt(sqrtX96: bigint, quoteIs0: boolean): bigint {
  if (sqrtX96 === 0n) return 0n;
  const ratio = sqrtX96 * sqrtX96;
  return quoteIs0 ? (SUPPLY << 192n) / ratio : (SUPPLY * ratio) >> 192n;
}

/**
 * The message a buyer signs, free and off chain, to be tied to an affiliate for one coin (EIP-712). The hook ties a
 * wallet only with that wallet's own signature, so a sender that carries other people's trades (a bridge, a
 * bundler) can never be tied by somebody else.
 */
export const linkTypes = { AffiliateLink: [{ name: 'coin', type: 'address' }, { name: 'affiliate', type: 'address' }] } as const;
export const linkMessage = (hook: Hex, chainId: number, coin: Hex, affiliate: Hex) =>
  ({ domain: { name: 'HEXTRACE', version: '1', chainId, verifyingContract: hook }, types: linkTypes, primaryType: 'AffiliateLink' as const, message: { coin, affiliate } });

/**
 * What a buy sends to the hook: who brought the trader and, when there is one, the trader's own signature of that
 * link (`linkMessage`). With the signature the hook ties the wallet that sends the transaction to them for this
 * coin; without it (a smart wallet, a buy that arrives through a bridge) they are still paid for this one trade.
 * Sells carry nothing: the hook knows who brought the seller.
 */
export function affiliateData(referrer: Hex | null | undefined, link: Hex | null | undefined, isBuy: boolean): Hex {
  const ok = (a: Hex | null | undefined): a is Hex => !!a && /^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0{40}$/.test(a);
  if (!isBuy || !ok(referrer)) return '0x';
  if (link && /^0x[0-9a-fA-F]{130}$/.test(link)) {
    const v = parseInt(link.slice(130), 16);
    const parity = v < 27 ? v + 27 : v;
    if (parity === 27 || parity === 28)
      return encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }], [referrer, BigInt(parity), `0x${link.slice(2, 66)}`, `0x${link.slice(66, 130)}`]);
  }
  return encodeAbiParameters([{ type: 'address' }], [referrer]);
}

// ------------------------------------------------------------------ transactions

type Where = { hook: Hex; split: Hex };
const call = (to: Hex, data: Hex): Call => ({ to, data, value: 0n });

/** Opens an offer or replaces the running one. A team's lead asks the team this way: it opens at once only when no
 *  other wallet has accepted a seat. */
export const openAffiliateCall = (d: Where, shared: boolean, token: Hex, terms: AffiliateTerms): Call =>
  shared
    ? call(d.split, encodeFunctionData({ abi: splitAbi, functionName: 'openAffiliate', args: [token, terms] }))
    : call(d.hook, encodeFunctionData({ abi: hookAbi, functionName: 'openAffiliate', args: [token, terms] }));
export const lowerAffiliateCall = (d: Where, shared: boolean, token: Hex, bps: number): Call =>
  shared
    ? call(d.split, encodeFunctionData({ abi: splitAbi, functionName: 'lowerAffiliate', args: [token, bps] }))
    : call(d.hook, encodeFunctionData({ abi: hookAbi, functionName: 'lowerAffiliate', args: [token, bps] }));
export const closeAffiliateCall = (d: Where, shared: boolean, token: Hex): Call =>
  shared
    ? call(d.split, encodeFunctionData({ abi: splitAbi, functionName: 'closeAffiliate', args: [token] }))
    : call(d.hook, encodeFunctionData({ abi: hookAbi, functionName: 'closeAffiliate', args: [token] }));
/** An accepted seat agrees to the terms the lead proposed: they must be exactly those. */
export const approveAffiliateCall = (split: Hex, token: Hex, terms: AffiliateTerms): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'approveAffiliate', args: [token, terms] }));
/** The lead withdraws whatever is waiting for approvals. */
export const dropProposalCall = (split: Hex, token: Hex): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'dropProposal', args: [token] }));
