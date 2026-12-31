// Number and time formatting shared by every screen.

export function units(raw: string | bigint | null | undefined, decimals: number): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  try {
    const v = typeof raw === "bigint" ? raw : BigInt(raw);
    const base = 10n ** BigInt(decimals);
    return Number(v / base) + Number(v % base) / Number(base);
  } catch {
    return 0;
  }
}

const SUB = "₀₁₂₃₄₅₆₇₈₉";
const sub = (n: number) => String(n).split("").map((d) => SUB[Number(d)]).join("");

export function small(a: number): string {
  if (a === 0) return "0";
  if (a >= 0.001) return a.toFixed(5);
  const exp = Math.floor(Math.log10(a));
  const zeros = -exp - 1;
  const digits = Math.round(a * 10 ** (zeros + 4)).toString().padStart(4, "0").slice(0, 4);
  return `0.0${sub(zeros)}${digits}`;
}

/** $1.23M, $45.2K, $812, $4.07, $0.42 */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  if (a >= 100) return `${sign}$${a.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (a >= 1) return `${sign}$${a.toFixed(2)}`;
  if (a === 0) return "$0";
  if (a >= 0.01) return `${sign}$${a.toFixed(3)}`;
  return `${sign}$${small(a)}`;
}
export const price = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "–" : n >= 1 ? `$${n.toFixed(2)}` : `$${small(n)}`);

/** 1.2M, 34.5K, 812 */
export function compact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  if (a >= 100) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** An amount of a pair asset: 1.25 OKB, 0.0031 OKB, 42.50 USDC. */
export function amount(n: number, symbol?: string): string {
  const a = Math.abs(n);
  const s = a === 0 ? "0" : a >= 1000 ? compact(n) : a >= 1 ? n.toFixed(2) : a >= 0.001 ? n.toFixed(4) : n.toPrecision(2);
  return symbol ? `${s} ${symbol}` : s;
}
/** The same for round figures people chose themselves: 175 OKB, not 175.00 OKB. */
export const round = (n: number) => amount(n).replace(/\.00$/, "");
/** The short name people know: wNVDAx -> NVDA. */
export const pairName = (symbol: string) => symbol.replace(/^w([A-Z0-9]+)x$/, "$1");
export const quoteAmount = (raw: string | bigint | null | undefined, q: { quoteDecimals: number; quoteSymbol: string }, withSymbol = true) =>
  amount(units(raw, q.quoteDecimals), withSymbol ? pairName(q.quoteSymbol) : undefined);
export const tokens = (raw: string | bigint | null | undefined) => compact(units(raw, 18));

export const pct = (n: number, digits = 1) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${Math.abs(n) >= 1000 ? Math.round(Math.abs(n)).toLocaleString("en-US") : Math.abs(n).toFixed(digits)}%`;
/** 150 -> "1.5", 200 -> "2" */
export const bpsPct = (n: number) => String(+(n / 100).toFixed(2));
export const short = (a: string | null | undefined, head = 6, tail = 4) => (a ? `${a.slice(0, head)}…${a.slice(-tail)}` : "–");
export const dir = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "");

/** "now", "42s", "7m", "3h", "2d" */
export function ago(ts: number | string, now: number): string {
  const a = Math.abs(now - Number(ts));
  return a < 5 ? "now" : a < 60 ? `${Math.floor(a)}s` : a < 3600 ? `${Math.floor(a / 60)}m` : a < 86400 ? `${Math.floor(a / 3600)}h` : `${Math.floor(a / 86400)}d`;
}
/** 01:23 countdown. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 60))}:${p(s % 60)}`;
}
/** Time left in words: "2d 4h", "2h 14m", then a running clock for the last hour. */
export function left(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return s >= 86_400 ? `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : clock(s);
}
export const dateTime = (ts: number | string) => new Date(Number(ts) * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
