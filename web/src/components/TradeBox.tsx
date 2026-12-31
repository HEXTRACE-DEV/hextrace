"use client";
// Buy and sell one coin. The figures come from Uniswap's own quoter, the steps from the shared trade code.
import { useEffect, useMemo, useState } from "react";
import { formatUnits, parseUnits, type Hex } from "viem";
import { refresh, txNow, useNow } from "@/lib/api";
import { amount as fmtAmount, bpsPct, clock, pairName, short, units } from "@/lib/format";
import { GAS_RESERVE, impactPct, withSlippage, type Market } from "@/lib/shared/trade";
import { affPct, feeParts, type Coin } from "@/lib/types";
import { Art, Ico, PairLogo, Pick } from "./ui";
import { useBringer, useQuote, useSwap, useWalletState } from "./use-trade";
import { useWallet } from "./wallet";

const QUICK: Record<Coin["quoteKind"], string[]> = { native: ["0.05", "0.2", "0.5", "1"], stable: ["5", "20", "50", "100"], stock: ["0.01", "0.05", "0.1", "0.5"] };
const SLIP = [["100", "1%"], ["300", "3%"], ["500", "5%"], ["1000", "10%"]] as const;

function parse(s: string, decimals: number): bigint {
  const t = s.trim().replace(",", ".");
  if (!/^\d*\.?\d*$/.test(t) || t === "" || t === ".") return 0n;
  const [a, b = ""] = t.split(".");
  try {
    return parseUnits(`${a || "0"}.${b.slice(0, decimals)}` as `${number}`, decimals);
  } catch {
    return 0n;
  }
}
const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

export function TradeBox({ coin, post, viaLink }: { coin: Coin; post: Hex | null; viaLink: boolean }) {
  const w = useWallet();
  const [isBuy, setIsBuy] = useState(true);
  const [text, setText] = useState("");
  const [slip, setSlip] = useState<(typeof SLIP)[number][0]>("300");
  const market = useMemo<Market>(() => ({ token: coin.address, quote: coin.quote, hook: w.d.hook }), [coin.address, coin.quote, w.d.hook]);
  const decIn = isBuy ? coin.quoteDecimals : 18;
  const decOut = isBuy ? 18 : coin.quoteDecimals;
  const symIn = isBuy ? pairName(coin.quoteSymbol) : coin.symbol;
  const symOut = isBuy ? coin.symbol : pairName(coin.quoteSymbol);
  const amountIn = parse(text, decIn);
  const { state, reload } = useWalletState(market, isBuy);
  const quote = useQuote(market, isBuy, amountIn);
  const swap = useSwap();
  const now = useNow();

  const native = coin.quoteKind === "native";
  const have = state ? (isBuy ? (native ? (state.native > GAS_RESERVE ? state.native - GAS_RESERVE : 0n) : state.quote) : state.token) : null;
  const out = quote?.out ?? null;
  const minOut = out !== null ? withSlippage(out, Number(slip)) : 0n;
  const impact = out !== null ? impactPct(isBuy, amountIn, out, coin.taxBps, BigInt(coin.priceE18)) : 0;
  const slowLeft = coin.antiSnipe ? Math.min(120, Number(coin.createdAt) + 120 - now) : 0;
  const parts = feeParts(coin);
  const sharePct = affPct(coin.platformBps, coin.refBps);
  const came = useBringer(coin.address);
  // who the fee of the next trade also pays: the one who brought this wallet, or (first buy) the link it came through
  const link = viaLink || came.link;
  const brings = coin.refBps > 0 && (!!came.by || (isBuy && (!!post || link)));

  // switching side starts clean; the amount typed for one side means nothing on the other
  useEffect(() => { setText(""); }, [isBuy]);

  const pickShare = (p: number) => { if (have !== null) setText(trim(formatUnits((have * BigInt(p)) / 100n, decIn))); };
  const why = !w.address ? "Connect a wallet" : amountIn === 0n ? "Enter an amount" : have !== null && amountIn > have ? `Not enough ${symIn}` : quote?.error === "snipe" ? "Above the slow-start limit" : quote?.error === "amount" ? "The pool cannot fill this amount" : quote?.error === "network" ? "Could not get a price, trying again" : out === null ? "Getting the price…" : null;
  const label = swap.stage === "ask" ? "Checking…" : swap.stage === "approve" ? `Approve ${symIn} in your wallet` : swap.stage === "permit" || swap.stage === "link" ? "Sign in your wallet" : swap.stage === "swap" ? (swap.step === "pending" ? "Waiting for X Layer…" : "Confirm in your wallet") : (why ?? `${isBuy ? "Buy" : "Sell"} ${coin.symbol}`);

  async function go() {
    if (!w.address) return w.openModal();
    if (why || out === null) return;
    const ok = await swap.run(
      { market, isBuy, amountIn, minOut, deadline: BigInt(txNow() + 900) },
      { title: `${isBuy ? "Buy" : "Sell"} ${coin.symbol}`, ok: `${isBuy ? "Bought" : "Sold"} ${fmtAmount(units(isBuy ? out : amountIn, 18))} ${coin.symbol}`, symbolIn: symIn, post: isBuy ? post : null },
    );
    if (ok) { setText(""); void reload(); came.reload(); refresh(`/coins/${coin.address}`); }
  }

  return (
    <section className="tb card" data-side={isBuy ? "buy" : "sell"} aria-label={`Trade ${coin.name}`}>
      <div className="tb-side" role="group" aria-label="Side">
        <i className="tb-thumb" aria-hidden="true" />
        <button type="button" aria-pressed={isBuy} onClick={() => setIsBuy(true)}>Buy</button>
        <button type="button" aria-pressed={!isBuy} onClick={() => setIsBuy(false)}>Sell</button>
      </div>

      <label className="tb-field">
        <span className="tb-cap"><span>You pay</span>{have !== null && <button type="button" className="tb-bal" onClick={() => pickShare(100)}>Balance {fmtAmount(units(have, decIn))}</button>}</span>
        <span className="tb-row">
          <input inputMode="decimal" autoComplete="off" spellCheck={false} placeholder="0" value={text} onChange={(e) => { if (/^\d*[.,]?\d*$/.test(e.target.value)) setText(e.target.value); }} aria-label={`Amount of ${symIn}`} />
          <span className="tb-asset">{isBuy ? <PairLogo symbol={coin.quoteSymbol} size={22} /> : <span className="tb-coin"><Art src={coin.image} /></span>}{symIn}</span>
        </span>
      </label>
      <div className="tb-quick">
        {isBuy ? QUICK[coin.quoteKind].map((q) => <button key={q} type="button" onClick={() => setText(q)}>{q}</button>) : [25, 50, 75, 100].map((p) => <button key={p} type="button" disabled={have === null} onClick={() => pickShare(p)}>{p}%</button>)}
      </div>

      <div className="tb-get">
        <span className="tb-cap"><span>You get</span><span>{out !== null ? `at least ${fmtAmount(units(minOut, decOut))}` : ""}</span></span>
        <span className="tb-row">
          <output className={`tb-out${amountIn > 0n && out === null && !quote?.error ? " wait" : ""}`}>{out !== null ? fmtAmount(units(out, decOut)) : "0"}</output>
          <span className="tb-asset">{isBuy ? <span className="tb-coin"><Art src={coin.image} /></span> : <PairLogo symbol={coin.quoteSymbol} size={22} />}{symOut}</span>
        </span>
      </div>

      <dl className="tb-facts">
        <div><dt>Fee on this trade</dt><dd>{coin.taxBps ? `${bpsPct(coin.taxBps)}%` : "none"}</dd></div>
        {coin.taxBps > 0 && (
          <div className="tb-where"><dt>It goes to</dt><dd>
            {parts.creator + parts.team > 0.05 && <span className="k-c">{parts.team > 0.05 ? "creator and team" : "creator"}</span>}
            {parts.burn > 0.05 && <span className="k-b">burn</span>}
            {brings && <span className="k-l">affiliate</span>}
            {parts.house > 0.05 && <span className="k-h">HEXTRACE</span>}
          </dd></div>
        )}
        <div><dt>Price moves by</dt><dd className={impact >= 5 ? "warn" : ""}>{out !== null ? `${impact}%` : "–"}</dd></div>
        <div><dt>Give up if price slips</dt><dd><Pick value={slip} onChange={setSlip} options={SLIP.map(([value, label]) => ({ value, label }))} className="pick-mini" /></dd></div>
      </dl>

      {slowLeft > 0 && <p className="tb-note"><Ico n="clock" />Slow start: for {clock(slowLeft)} more, one buy can take at most 1% of the supply.</p>}
      {brings && <p className="tb-note tb-via"><Ico n="link" /><span>{came.by ? `${short(came.by, 6, 4)} brought you to this coin and gets ${sharePct}% of the fee when you trade it.` : `You came through ${post ? "a post" : "somebody's link"}. If you buy, its owner counts as the one who brought you and gets ${sharePct}% of the fee when you trade ${coin.symbol}, now and later.`} You pay nothing extra.</span></p>}

      <button type="button" className={`btn btn-wide ${isBuy ? "btn-up" : "btn-down"}`} disabled={swap.busy || (!!w.address && !!why)} onClick={() => void go()}>
        {swap.busy && <i className="spin" />}{label}
      </button>
    </section>
  );
}
