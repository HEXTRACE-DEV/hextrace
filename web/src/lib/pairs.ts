// The assets a coin can be priced in, with the logos we host ourselves.
import { NATIVE, type Hex } from "./shared/chain";
import { STOCK_QUOTES } from "./shared/quotes";

const STOCK_FILE: Record<string, string> = {
  wNVDAx: "wNVDAx.png", wSPCXx: "wSPCXx.webp", wTSLAx: "wTSLAx.png", wAAPLx: "wAAPLx.png", wMSFTx: "wMSFTx.png", wMETAx: "wMETAx.png",
  wSPYx: "wSPYx.png", wTCENTx: "wTCENTx.png", wXIAOx: "wXIAOx.png", wPOPMTx: "wPOPMTx.png",
};
/** Logo of a pair asset by its symbol. Null = we have no logo for it: a neutral mark is drawn instead. */
export const pairLogo = (symbol: string): string | null =>
  symbol === "OKB" ? "/assets/logos/okb.svg" : symbol === "USDC" ? "/assets/logos/usdc.svg" : STOCK_FILE[symbol] ? `/assets/logos/stocks/${STOCK_FILE[symbol]}` : null;

export type Pair = { address: Hex; symbol: string; label: string; name: string; kind: "native" | "stable" | "stock"; decimals: number };
/** Every pair the launch form knows, in the order it shows them. */
export const allPairs = (usdc: Hex): Pair[] => [
  { address: NATIVE, symbol: "OKB", label: "OKB", name: "OKB", kind: "native", decimals: 18 },
  { address: usdc, symbol: "USDC", label: "USDC", name: "USD Coin", kind: "stable", decimals: 6 },
  ...STOCK_QUOTES.map((s) => ({ address: s.address as Hex, symbol: s.symbol, label: s.symbol.replace(/^w([A-Z0-9]+)x$/, "$1"), name: s.name, kind: "stock" as const, decimals: 18 })),
];
