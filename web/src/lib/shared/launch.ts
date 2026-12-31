import { encodeFunctionData, formatUnits, isAddress, maxUint256, parseUnits, type Hex } from 'viem';
import { affiliateIssues, affiliateTerms, cleanAffiliate, maxAffiliatePct, NO_AFFILIATE, type AffiliateDraft, type AffiliateIssue } from './affiliate';
import { erc20Abi, launcherAbi, NATIVE } from './chain';
import { cleanLinks, cleanText, MAX_DESCRIPTION, type ProfileLinks } from './profile';
import { quoteDecimals } from './quotes';

/** Fee per trade, in percent. Fixed for ever at launch. */
export const FEE_CHOICES = [0, 1, 1.5, 2, 2.5, 3] as const;
export type FeePct = (typeof FEE_CHOICES)[number];
export const MAX_TEAM = 7;

/** One team wallet and its part of the creator fee, in percent (two decimals at most). */
export type TeamSeat = { wallet: string; pct: number };

export type LaunchDraft = {
  name: string;
  symbol: string;
  description: string;
  category: 'meme' | 'ai' | 'defi' | 'other';
  links: ProfileLinks;
  /** What the coin is priced in: the pair asset's address (0x0 = native OKB). */
  quote: Hex;
  feePct: FeePct;
  /** Part of the fee, in whole percent, that buys the coin back and burns it. Fixed for ever at launch. */
  burnPct: number;
  /** An affiliate offer to open together with the coin; null = none (it can be opened any time later). */
  affiliate: AffiliateDraft | null;
  /** Empty = the creator fee goes to the launching wallet alone. */
  team: TeamSeat[];
  antiSnipe: boolean;
  firstBuy: string;
};

export const DEFAULT_DRAFT: LaunchDraft = {
  name: '', symbol: '', description: '', category: 'meme', links: {},
  quote: NATIVE, feePct: 1, burnPct: 0, affiliate: null, team: [], antiSnipe: true, firstBuy: '0',
};

export const MAX_NAME_BYTES = 32;
export const MAX_SYMBOL_BYTES = 10;
export const bytes = (s: string) => new TextEncoder().encode(s).length;
const bpsOf = (pct: number) => Math.round(pct * 100);
const isFee = (v: unknown): v is FeePct => (FEE_CHOICES as readonly number[]).includes(v as number);

export type LaunchIssue =
  | 'name' | 'nameLong' | 'symbol' | 'symbolLong' | 'description' | 'fee' | 'parts' | 'partsNoFee' | AffiliateIssue
  | 'team' | 'teamWallet' | 'teamTwice' | 'teamSelf' | 'teamPart' | 'teamTotal' | 'firstBuy' | 'firstBuyMax';

/** What is wrong with a team list. `lead` is the launching wallet when it is known: it cannot be a seat too. */
export function teamIssues(team: TeamSeat[], lead?: string | null): LaunchIssue[] {
  const out = new Set<LaunchIssue>();
  if (team.length > MAX_TEAM) out.add('team');
  const seen = new Set<string>();
  let total = 0;
  for (const s of team) {
    const w = s.wallet.trim().toLowerCase();
    if (!isAddress(w) || /^0x0{40}$/.test(w)) out.add('teamWallet');
    else if (seen.has(w)) out.add('teamTwice');
    else if (lead && w === lead.toLowerCase()) out.add('teamSelf');
    seen.add(w);
    const bps = bpsOf(s.pct);
    if (!Number.isFinite(s.pct) || bps < 1 || Math.abs(bps - s.pct * 100) > 1e-6) out.add('teamPart');
    total += bps;
  }
  if (total > 10_000) out.add('teamTotal');
  return [...out];
}

/** What the contract (or the metadata server) would refuse. Empty = ready, apart from the picture. `startMcap` = the
 *  market cap a coin with this pair starts at, in raw quote units. */
export function draftIssues(p: LaunchDraft, maxFirstBuy: bigint | null, lead?: string | null, startMcap: bigint | null = null): LaunchIssue[] {
  const out: LaunchIssue[] = [];
  if (!p.name.trim()) out.push('name');
  else if (bytes(p.name.trim()) > MAX_NAME_BYTES) out.push('nameLong');
  if (!p.symbol.trim()) out.push('symbol');
  else if (bytes(p.symbol.trim()) > MAX_SYMBOL_BYTES) out.push('symbolLong');
  if (p.description.length > MAX_DESCRIPTION) out.push('description');
  if (!isFee(p.feePct)) out.push('fee');
  const whole = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;
  if (!whole(p.burnPct)) out.push('parts');
  else if (p.feePct === 0 && (p.burnPct > 0 || p.affiliate || p.team.length > 0)) out.push('partsNoFee');
  else if (p.affiliate) out.push(...affiliateIssues(p.affiliate, draftMaxAffiliate(p), p.quote, startMcap));
  out.push(...teamIssues(p.team, lead));
  const first = firstBuyOf(p);
  if (first === null) out.push('firstBuy');
  else if (maxFirstBuy !== null && first > maxFirstBuy) out.push('firstBuyMax');
  return out;
}

/** The largest affiliate part this draft leaves room for, in percent. */
export const draftMaxAffiliate = (p: Pick<LaunchDraft, 'feePct' | 'burnPct'>): number => maxAffiliatePct({ taxBps: bpsOf(p.feePct), holderBps: 0, burnBps: p.burnPct * 100 });

export function firstBuyOf(p: Pick<LaunchDraft, 'firstBuy' | 'quote'>): bigint | null {
  const s = p.firstBuy.trim() || '0';
  const dec = quoteDecimals(p.quote);
  if (!/^\d{1,12}(\.\d+)?$/.test(s) || (s.split('.')[1] ?? '').length > dec) return null;
  return parseUnits(s as `${number}`, dec);
}

/** Checks a draft that came from outside (a saved draft, a shared link). Null = not a draft. */
export function cleanDraft(raw: unknown): LaunchDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const whole = (v: unknown, def: number, min: number, max: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : def);
  const links = cleanLinks(r.links);
  const team = (Array.isArray(r.team) ? r.team : [])
    .slice(0, MAX_TEAM)
    .map((s) => (s && typeof s === 'object' ? (s as Record<string, unknown>) : {}))
    .map((s) => ({ wallet: typeof s.wallet === 'string' ? s.wallet.trim().slice(0, 42) : '', pct: typeof s.pct === 'number' && Number.isFinite(s.pct) ? Math.min(100, Math.max(0, Math.round(s.pct * 100) / 100)) : 0 }));
  return {
    name: cleanText(r.name).slice(0, 64),
    symbol: cleanText(r.symbol).replace(/^\$/, '').slice(0, 32),
    description: cleanText(r.description).slice(0, MAX_DESCRIPTION),
    category: r.category === 'ai' || r.category === 'defi' || r.category === 'other' ? r.category : 'meme',
    links: typeof links === 'string' ? {} : links,
    quote: typeof r.quote === 'string' && isAddress(r.quote) ? (r.quote.toLowerCase() as Hex) : NATIVE,
    feePct: isFee(r.feePct) ? r.feePct : DEFAULT_DRAFT.feePct,
    burnPct: whole(r.burnPct, 0, 0, 100),
    affiliate: cleanAffiliate(r.affiliate),
    team,
    antiSnipe: r.antiSnipe !== false,
    firstBuy: typeof r.firstBuy === 'string' && /^\d{1,12}(\.\d{1,18})?$/.test(r.firstBuy) ? r.firstBuy : '0',
  };
}

export type Call = { to: Hex; data: Hex; value: bigint };
export type Payee = { wallet: Hex; bps: number };

export const payeesOf = (team: TeamSeat[]): Payee[] => team.map((s) => ({ wallet: s.wallet.trim() as Hex, bps: bpsOf(s.pct) }));

/** The arguments of Launcher.launch for a draft whose metadata is saved at `uri`. `maxShareBps` is the HEXTRACE share
 *  of the fee the creator was shown: the launch is refused if the share is higher by the time it lands. */
export function launchArgs(p: LaunchDraft, uri: string, maxShareBps = 0) {
  return {
    name: p.name.trim(),
    symbol: p.symbol.trim(),
    metadataURI: uri,
    quote: p.quote,
    taxBps: bpsOf(p.feePct),
    maxShareBps,
    holderBps: 0,
    burnBps: p.burnPct * 100,
    affiliate: p.affiliate ? affiliateTerms(p.affiliate, p.quote) : NO_AFFILIATE,
    antiSnipe: p.antiSnipe,
    firstBuy: firstBuyOf(p) ?? 0n,
  };
}

/** The launch transaction, and the approval it needs first when the first buy is paid in a token (not OKB). */
export function buildLaunch(p: LaunchDraft, uri: string, d: { launcher: Hex }, allowance = 0n, maxShareBps = 0): { approve: Call | null; launch: Call } {
  const issues = draftIssues(p, null);
  if (issues.length) throw new Error(`draft is not ready: ${issues.join(', ')}`);
  const args = launchArgs(p, uri, maxShareBps);
  const erc20 = p.quote.toLowerCase() !== NATIVE;
  return {
    approve: erc20 && args.firstBuy > 0n && allowance < args.firstBuy ? { to: p.quote, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [d.launcher, args.firstBuy] }), value: 0n } : null,
    launch: { to: d.launcher, data: encodeFunctionData({ abi: launcherAbi, functionName: 'launch', args: [args, payeesOf(p.team)] }), value: erc20 ? 0n : args.firstBuy },
  };
}

/**
 * Where one unit of fee goes for this draft, in percent of the fee: the picture the launch form shows before the
 * coin exists. `platformBps` is the HEXTRACE share a launch right now would lock in (0 today). `brought` = a
 * trade by somebody who came through a link while the affiliate offer is open; else that part stays with the creator.
 */
export function feeTrail(p: Pick<LaunchDraft, 'burnPct' | 'affiliate' | 'team'>, platformBps = 0, brought = true) {
  const platform = platformBps / 100;
  const rest = 100 - platform;
  const burn = (rest * p.burnPct) / 100;
  const referrer = brought ? (rest * (p.affiliate?.pct ?? 0)) / 100 : 0;
  const creatorSide = rest - burn - referrer;
  const team = p.team.map((s) => ({ wallet: s.wallet, pct: (creatorSide * s.pct) / 100 }));
  const lead = creatorSide - team.reduce((a, s) => a + s.pct, 0);
  return { platform, burn, referrer, lead, team };
}

export const fmtUnits = (v: bigint, quote: string) => formatUnits(v, quoteDecimals(quote));
export const MAX_APPROVAL = maxUint256;
