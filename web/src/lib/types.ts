// Shapes of what /api/x answers (the indexer's rows, with bigints as strings).
import type { Hex } from "./shared/chain";

export type Seat = { wallet: Hex; bps: number; accepted: boolean };

/** A coin's affiliate offer. `bps` 0 = closed; `endsAt` "0" = no time limit; `mcapTarget` "0" = no market-cap stop. */
export type AffiliateNow = { open: boolean; bps: number; openedAt: string; endsAt: string; mcapTarget: string };
export type AffiliateChange = { kind: "OPENED" | "LOWERED" | "CLOSED" | "TARGET" | "EXPIRED"; bps: number; endsAt: string; mcapTarget: string; timestamp: string; txHash: Hex | null };
export type AffiliateView = AffiliateNow & {
  proposal: { round: string; by: Hex; terms: { bps: number; duration: number; mcapTarget: string }; approvals: Hex[]; at: string } | null;
  people: number; trades: number; earned: string; earnedUsd: number;
  history: AffiliateChange[];
};

export type Coin = {
  address: Hex;
  creator: Hex;
  shared: boolean;
  team: Seat[];
  quote: Hex;
  quoteSymbol: string;
  quoteName: string;
  quoteKind: "native" | "stable" | "stock";
  quoteDecimals: number;
  quoteUsd: number;
  name: string;
  symbol: string;
  metadataUri: string;
  createdAt: string;
  startMcap: string;
  firstBuy: string;
  taxBps: number;
  platformBps: number;
  dividend: boolean;
  holderBps: number;
  burnBps: number;
  /** What the affiliate offer pays right now, 0 = closed. */
  refBps: number;
  affiliate: AffiliateNow;
  antiSnipe: boolean;
  priceE18: string;
  volume: string;
  trades: number;
  taxTotal: string;
  creatorEarned: string;
  burnEarned: string;
  refEarned: string;
  refTrades: number;
  broughtCount: number;
  buybackSpent: string;
  tokensBurned: string;
  milestoneAt: string | null;
  lastTradeAt: string;
  spark: number[];
  change24h: number;
  volume24h: string;
  trades24h: number;
  holders: number;
  mcap: string;
  mcapUsd: number;
  priceUsd: number;
  volumeUsd: number;
  volume24hUsd: number;
  creatorEarnedUsd: number;
  feeUsd: number;
  milestone: boolean;
  progress: number;
  // added by /api/x from the coin's own metadata
  image: string | null;
  description: string;
  category: string;
  links: { website?: string; x?: string; telegram?: string };
};

export type CoinInfo = { address: Hex; name: string; symbol: string; image: string | null; quote: Hex };

export type Trade = {
  id: string;
  coin: Hex;
  trader: Hex;
  isBuy: boolean;
  quoteAmount: string;
  tokenAmount: string;
  tax: string;
  priceE18: string;
  timestamp: string;
  txHash: Hex;
  firstBuy: boolean;
  referrer: Hex | null;
  refAmount: string;
  quoteUsd?: number;
  coinInfo?: CoinInfo;
};

export type Payout = {
  id: string;
  coin: Hex | null;
  quote: Hex;
  who: Hex;
  kind: "CREATOR" | "TEAM" | "REFERRAL" | "BUYBACK" | "DIVIDEND" | "PLATFORM";
  amount: string;
  tokens: string | null;
  timestamp: string;
  txHash: Hex;
  quoteSymbol?: string;
  quoteDecimals?: number;
  usd?: number;
  coinInfo?: CoinInfo | null;
};

export type TeamWallet = { wallet: Hex; role: "creator" | "lead" | "seat"; bps: number; listedBps: number; accepted: boolean; earned: string; claimed: string };
export type TeamView = { shared: boolean; proposal: unknown; wallets: TeamWallet[]; former: { wallet: Hex; earned: string; claimed: string }[] };

export type CoinDetail = { coin: Coin; unclaimed: { creatorFees: string | null; holderReserve: string | null; burnReserve: string | null }; team: TeamView };

type Part = { amount: string; usd: number; pct: number };
export type Trail = {
  fixed: { platform: number; holders: number; burn: number; referrer: number; creator: number };
  totals: { fee: Part; creator: Part; burn: Part; referrers: Part; holders: Part; platform: Part };
  waiting: { creator: string | null; holders: string | null; burn: string | null };
  team: TeamView;
  burn: { setAside: string; spent: string; coinsBurned: string; waiting: string | null; buybacks: Payout[] };
  referrers: { trades: number; people: number; wallets: { referrer: Hex; earned: string; earnedUsd: number; trades: number; lastAt: string }[] };
  payouts: Payout[];
};

export type Holder = { address: Hex; balance: string; share: number; tag?: "creator" | "burned" | "pool" | "contract" };
export type Candle = { t: number; open: string; high: string; low: string; close: string; volume: string; trades: number };

export type ShoutPost = {
  id: Hex;
  n: number;
  coin: Hex;
  author: Hex;
  text: string;
  link: string;
  linkHost: string;
  at: number;
  role: "creator" | "team" | "holder" | "none" | null;
  pays: boolean | null;
  notPaying: "closed" | "insider" | "sold" | null;
  coinInfo: { address: Hex; name: string; symbol: string; image: string | null; quote: Hex; quoteSymbol: string; taxBps: number; refBps: number; platformBps: number; burnBps: number };
};

/** The affiliate part in percent of the whole fee. */
export const affPct = (platformBps: number, bps: number) => +(((100 - platformBps / 100) * bps) / 10_000).toFixed(1);

/** The parts of one unit of fee right now, in percent of the fee: creator, team, burn, affiliate, and the HEXTRACE
 *  share the coin locked in at launch (0 for coins launched while HEXTRACE took nothing). The affiliate
 *  part is paid only on trades of people somebody brought; on the others it stays with the creator side. */
export function feeParts(c: Pick<Coin, "platformBps" | "burnBps" | "refBps" | "team" | "shared">): { creator: number; team: number; burn: number; link: number; house: number; seats: number } {
  const house = c.platformBps / 100;
  const rest = 100 - house;
  const burn = (rest * c.burnBps) / 10_000;
  const link = (rest * c.refBps) / 10_000;
  const side = rest - burn - link;
  const seats = c.shared ? c.team.filter((s) => s.accepted) : [];
  const teamShare = seats.reduce((a, s) => a + s.bps, 0) / 10_000;
  return { creator: side * (1 - teamShare), team: side * teamShare, burn, link, house, seats: seats.length };
}
