// What a coin can be paired with: OKB, USDC and tokenised stocks on X Layer, and the launch numbers of each pair.
// Pure data: the indexer, the server, the scripts and the web all read this one file.
import { NATIVE } from './chain';

const USDC = '0xb6ceceab302e2e4948951ee7843fc24e92933061' as const;
const USDG = '0x4ae46a509f6b1d9056937ba4500cb143933d2dc8' as const;

/** Every coin opens at about this market cap, whatever it is paired with. */
export const START_USD = 3_000;
/** The creator's own buy inside the launch transaction is capped at about this much (1 OKB). */
export const FIRST_BUY_USD = 85;
/** Market cap that earns a coin its milestone mark on the website. Nothing changes on chain at this point. */
export const MILESTONE_USD = 26_000;

export const STOCK_QUOTES = [
  { address: '0xa8ddb5cd96b5222afe198316e9a57caa642850d5', symbol: 'wNVDAx', name: 'NVIDIA', pool: '0x2a2b11730c2b6d99a58034a869dd810d7300a7b2', stable: USDG, milestone: 184n },
  { address: '0x8e2eed8b8b5e13ea7bf38e50d7821d2c57309072', symbol: 'wSPCXx', name: 'SpaceX', pool: '0x535aabfaf9a6fbc1a04317b98885706dc6bf1650', stable: USDG, milestone: 167n },
  { address: '0xc3fdbe3a68ee5de461d30415a8165cf9aefe1171', symbol: 'wTSLAx', name: 'Tesla', pool: '0x6a58944eed3d2074e137eb4e94b302fe4af247a6', stable: USDC, milestone: 67n },
  { address: '0x943bf64d566c32a2bcd41ac92fb63c111cc9de8f', symbol: 'wAAPLx', name: 'Apple', pool: '0xfdd9f2a36645ab7a65e04b32cc23a4184728b47c', stable: USDC, milestone: 75n },
  { address: '0x166fbe68274b6a47e025f4ba17388c539f1fa1d0', symbol: 'wMSFTx', name: 'Microsoft', pool: '0x66187278490a70a8ac26a6e159eb045f82dbfb57', stable: USDG, milestone: 56n },
  { address: '0xe840946ffebcd66b7c4e95095effafadfa0d0e56', symbol: 'wMETAx', name: 'Meta', pool: '0xfad9e3c7550768fd4f34bc9cefd365cc193c0fb0', stable: USDG, milestone: 36n },
  { address: '0x459d3ae62b86cc6125e06260dddfd3afed24a877', symbol: 'wGMEx', name: 'GameStop', pool: '0xb666c6572e0a76d0f0739f375be3c8a6dc02f84f', stable: USDC, milestone: 1227n },
  { address: '0xe7e553cd128f0011777323a0b44a7b96ea1cb540', symbol: 'wSPYx', name: 'S&P 500', pool: '0x07c40850d14064d20eb0afdef9574675392f2c11', stable: USDG, milestone: 35n },
  { address: '0x4c1ae29c159838fc1b224636e28e086eb69101f7', symbol: 'wQQQx', name: 'Nasdaq 100', pool: '0x2bd90724ffc80ba22ec7af8cfd2b4b51ff395b04', stable: USDC, milestone: 38n },
  { address: '0x41333df9e7639188bbfca5522dc4844398af9f9e', symbol: 'wTCENTx', name: 'Tencent', pool: '0xc89d8b547cea7cdeaa7474e7a90b6bad01fe992f', stable: USDG, milestone: 578n },
  { address: '0x076cf393e701839fc7a5832d2c68aafa235682ae', symbol: 'wXIAOx', name: 'Xiaomi', pool: '0xdc7f2f41b48cd4f482d8c900ac2fa1b5ad058417', stable: USDC, milestone: 8466n },
  { address: '0x4ebf5fd25b02022afad96e2fa25da54a246fded0', symbol: 'wPOPMTx', name: 'Pop Mart', pool: '0x4cd5c98fed5cc94876078cfb914f71b33a83152d', stable: USDC, milestone: 1428n },
] as const;

export type StockQuote = (typeof STOCK_QUOTES)[number];
export type QuoteKind = 'native' | 'stable' | 'stock';

const E18 = 10n ** 18n;
const STOCK = new Map<string, StockQuote>(STOCK_QUOTES.map((s) => [s.address.toLowerCase(), s]));

export const stockQuote = (quote: string): StockQuote | undefined => STOCK.get(quote.toLowerCase());
export const quoteKind = (quote: string): QuoteKind => (quote.toLowerCase() === NATIVE ? 'native' : STOCK.has(quote.toLowerCase()) ? 'stock' : 'stable');
/** USDC has 6 decimals; OKB and the stock tokens have 18. */
export const quoteDecimals = (quote: string): number => (quoteKind(quote) === 'stable' ? 6 : 18);
export const quoteSymbol = (quote: string): string =>
  quote.toLowerCase() === NATIVE ? 'OKB' : quote.toLowerCase() === USDC ? 'USDC' : (stockQuote(quote)?.symbol ?? '?');
export const quoteName = (quote: string): string =>
  quote.toLowerCase() === NATIVE ? 'OKB' : quote.toLowerCase() === USDC ? 'USDC' : (stockQuote(quote)?.name ?? '?');

/** Market cap, in raw units of the quote, that earns a coin its milestone mark (about $26,000). */
export function milestoneOf(quote: string): bigint | undefined {
  const q = quote.toLowerCase();
  if (q === NATIVE) return 300n * E18;
  if (q === USDC) return BigInt(MILESTONE_USD) * 10n ** 6n;
  const s = STOCK.get(q);
  return s ? s.milestone * E18 : undefined;
}

export function stockUsdFromSqrt(stock: { address: string; stable: string }, sqrtPriceX96: bigint): number {
  const raw = (Number(sqrtPriceX96) / 2 ** 96) ** 2; // token1 units per token0 unit
  if (!(raw > 0)) return 0;
  return stock.stable.toLowerCase() < stock.address.toLowerCase() ? 1e12 / raw : raw * 1e12;
}

/** About one dollar of a stock token, in raw units (from its milestone mark, so it needs no live price). */
export const stockDollar = (s: StockQuote): bigint => (s.milestone * E18) / BigInt(MILESTONE_USD);

/**
 * The numbers the owner gives the launcher when opening a stock pair (setPair), from the stock's dollar price at
 * that moment: where a coin starts and the cap of the creator's first buy. Raw units (18 decimals), rounded to 4
 * decimals of a token.
 */
export function stockLaunchNumbers(usdPerToken: number): { start: bigint; firstBuyMax: bigint } | null {
  if (!(usdPerToken > 0)) return null;
  const raw = (usd: number) => BigInt(Math.round((usd / usdPerToken) * 1e4)) * 10n ** 14n;
  const start = raw(START_USD);
  const firstBuyMax = raw(FIRST_BUY_USD);
  return start > 0n && firstBuyMax > 0n ? { start, firstBuyMax } : null;
}

/** OKB and USDC pairs: fixed numbers, set once by the deploy script. */
export const FIXED_LAUNCH = {
  okb: { start: 35n * E18, firstBuyMax: 1n * E18 },
  usdc: { start: BigInt(START_USD) * 10n ** 6n, firstBuyMax: BigInt(FIRST_BUY_USD) * 10n ** 6n },
} as const;
