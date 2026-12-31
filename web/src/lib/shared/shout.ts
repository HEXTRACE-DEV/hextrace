// Shout: short posts about a coin, where a buy through the post brings the buyer to its author: while the coin's
// affiliate offer is open, the author earns the affiliate part of what that buyer trades.
// Only the rules live here (what a post may contain, the text a wallet signs, who may post, and which wallet a buy
// names), so the server, the web and the simulation all use the same ones. Pure data, no browser or Node APIs.
import { isAddress, keccak256, stringToBytes, type Hex } from 'viem';
import { SUPPLY } from './chain';
import { cleanReferrer } from './referral';

/** A holder may post, and be paid through a post, from 0.01% of the supply. */
export const SHOUT_MIN_BALANCE = SUPPLY / 10_000n;
/** Per wallet, per coin, per 24 hours. */
export const SHOUT_MAX_PER_DAY = 5;
export const SHOUT_MAX_TEXT = 280;

/** The wallets that are already paid from the creator side: the creator (or team lead) and the ACCEPTED seats. */
export type Insiders = { creator: string; seats: string[] };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const isInsider = (wallet: string, i: Insiders) => same(wallet, i.creator) || i.seats.some((s) => same(s, wallet));

export type PostAnswer = 'ok' | 'notHolder' | 'tooMany';
export function mayPost(a: { wallet: string; balance: bigint; insiders: Insiders; postsLastDay: number }): PostAnswer {
  if (!isInsider(a.wallet, a.insiders) && a.balance < SHOUT_MIN_BALANCE) return 'notHolder';
  return a.postsLastDay >= SHOUT_MAX_PER_DAY ? 'tooMany' : 'ok';
}

/**
 * The wallet a buyer's FIRST buy names to the contract, or null (the part then stays with the creator side). A buyer
 * who was brought before stays with whoever brought them: the contract decides that, so this is not asked again.
 *  - The post whose Buy button was pressed counts first, if its author still qualifies NOW: post not hidden,
 *    still holding the minimum, not an insider, not the buyer.
 *  - Otherwise the link that brought this visitor earlier still counts, under the same insider and buyer rules.
 * Insiders never take the part: it would come out of what the whole team shares.
 */
export function referrerForBuy(a: {
  buyer: string;
  insiders: Insiders;
  post?: { author: string; authorBalance: bigint; hidden: boolean } | null;
  earlierLink?: string | null;
}): Hex | null {
  const ok = (w: string | null | undefined) => {
    const r = cleanReferrer(w, a.buyer);
    return r && !isInsider(r, a.insiders) ? r : null;
  };
  if (a.post && !a.post.hidden && a.post.authorBalance >= SHOUT_MIN_BALANCE) {
    const r = ok(a.post.author);
    if (r) return r;
  }
  return ok(a.earlierLink);
}

// ------------------------------------------------------------------ what a post may contain

export const SHOUT_MAX_LINK = 300;
/** A signed text is accepted this long after its time (and this far ahead, for a clock that is off). */
export const SHOUT_MAX_AGE_SECONDS = 600;

export type ShoutBody = { text: string; link: string };
export type ShoutIssue =
  | 'textEmpty' | 'textLong'
  | 'linkInText' // links go in their own field, where the reader sees the real address
  | 'addressInText' // a contract address that is not this coin's: the usual way to send buyers to a copy
  | 'link'; // not a plain https address

// Control characters, and invisible ones that can hide or reorder text. The joiner used inside emoji stays.
const HIDDEN_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const LINK_IN_TEXT = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}\/\S/i;

/** One https link in its canonical form, "" for none, or null when it is not allowed. */
export function cleanShoutLink(raw: unknown, ownHosts: readonly string[] = []): string | null {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) return '';
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  const host = u.hostname;
  // no look-alike letters (xn--), bare IP addresses, ports, or "https://known.com@other.com"
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) || /(^|\.)xn--/.test(host)) return null;
  // on HEXTRACE's own links only the post's Buy button decides who is paid
  if (ownHosts.includes(host)) u.searchParams.delete('ref');
  const out = u.toString();
  return out.length > SHOUT_MAX_LINK ? null : out;
}

/** The post as it is signed and shown, or what is wrong with it. The web runs this before asking for a signature. */
export function cleanShout(raw: { text?: unknown; link?: unknown }, coin: string, ownHosts: readonly string[] = []): ShoutBody | ShoutIssue {
  const text = typeof raw.text === 'string' ? raw.text.replace(/\s+/g, ' ').replace(HIDDEN_CHARS, '').replace(/ {2,}/g, ' ').trim() : '';
  if (!text) return 'textEmpty';
  if ([...text].length > SHOUT_MAX_TEXT) return 'textLong';
  if (LINK_IN_TEXT.test(text)) return 'linkInText';
  for (const m of text.match(/0x[0-9a-f]{40}/gi) ?? []) if (!same(m, coin)) return 'addressInText';
  const link = cleanShoutLink(raw.link, ownHosts);
  return link === null ? 'link' : { text, link };
}

// ------------------------------------------------------------------ signed texts (EIP-191 personal_sign)

/** What the author signs. Text and link hold no line breaks, so one field can never pass for another. */
export const shoutMessage = (coin: string, p: ShoutBody, timestamp: number): string =>
  ['HEXTRACE Shout: publish a post', 'Signing is free and sends no transaction.', `Coin: ${coin.toLowerCase()}`, `Text: ${p.text}`, `Link: ${p.link}`, `Time: ${timestamp}`].join('\n');
export const removeShoutMessage = (id: string, timestamp: number): string => ['HEXTRACE Shout: remove my post', `Post: ${id}`, `Time: ${timestamp}`].join('\n');
/** Signed by the launcher's owner. Hides a post from the website, or shows it again. */
export const hideShoutMessage = (id: string, hidden: boolean, reason: string, timestamp: number): string =>
  ['HEXTRACE website moderation', `Post: ${id}`, `Action: ${hidden ? 'hide' : 'show'}`, `Reason: ${reason}`, `Time: ${timestamp}`].join('\n');

/** A post's id follows from its author and signed text, so sending the same signature twice is the same post. */
export const shoutId = (author: string, message: string): Hex => keccak256(stringToBytes(`${author.toLowerCase()}\n${message}`));
export const isShoutId = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-f]{64}$/.test(v);

export const REPORT_REASONS = ['spam', 'misleading', 'harmful', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

// ------------------------------------------------------------------ what the server answers

export type ShoutRole = 'creator' | 'team' | 'holder' | 'none';
/** Why a post pays its author nothing right now: the coin's affiliate offer is closed, the author is paid as creator/team, or no longer holds enough. */
export type NotPaying = 'closed' | 'insider' | 'sold';
export type ShoutView = {
  id: Hex; n: number; coin: Hex; author: Hex; text: string; link: string; linkHost: string; at: number;
  /** null = could not be read from the chain just now. */
  role: ShoutRole | null; pays: boolean | null; notPaying: NotPaying | null;
};

/** The author's badge and whether the post pays, from what the chain says now. */
export function standing(a: { author: string; balance: bigint; insiders: Insiders; refBps: number }): Pick<ShoutView, 'role' | 'pays' | 'notPaying'> {
  const holds = a.balance >= SHOUT_MIN_BALANCE;
  const role: ShoutRole = same(a.author, a.insiders.creator) ? 'creator' : isInsider(a.author, a.insiders) ? 'team' : holds ? 'holder' : 'none';
  const notPaying: NotPaying | null = a.refBps === 0 ? 'closed' : role === 'creator' || role === 'team' ? 'insider' : holds ? null : 'sold';
  return { role, pays: notPaying === null, notPaying };
}
export const validAddress = (v: unknown): v is Hex => typeof v === 'string' && isAddress(v);
