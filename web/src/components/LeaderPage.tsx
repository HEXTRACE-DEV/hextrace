"use client";
// Leaderboard: who traded the most, which creators earned the most fee, which affiliates were paid the most, and the
// coins themselves. Everything is counted from trades on the chain. Ranks only: nothing is promised for a place.
import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { Hex } from "viem";
import { useApi } from "@/lib/api";
import { compact, dir, pct, short, usd } from "@/lib/format";
import type { Coin } from "@/lib/types";
import { Explorer } from "./Shell";
import { Art, Bone, Hexicon, Mile, reducedMotion } from "./ui";
import { useWallet } from "./wallet";

type Brief = { address: Hex; name: string; symbol: string; image: string | null } | null;
type Board = {
  since: string;
  totals: { volumeUsd: number; trades: number; traders: number; feeUsd: number; affiliateUsd: number };
  traders: { address: Hex; volumeUsd: number; trades: number }[];
  creators: { address: Hex; earnedUsd: number; coins: number; coinInfo: Brief }[];
  affiliates: { address: Hex; earnedUsd: number; people: number; trades: number; coinInfo: Brief }[];
};
type Tab = "traders" | "creators" | "affiliates" | "coins";
const TABS: [Tab, string][] = [["traders", "Traders"], ["creators", "Creators"], ["affiliates", "Affiliates"], ["coins", "Coins"]];
const DAYS: [number, string][] = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]];

/** One line of any of the four boards. `main` is the figure the board is ranked by. */
type Place = 1 | 2 | 3;
/** `pic` and `name` are for the first three, who get a card: the picture in its medal and the name on its plate. */
type Row = { key: string; who: ReactNode; pic: (p: Place) => ReactNode; name: ReactNode; href?: string; main: string; more: ReactNode[]; me: boolean };
const HEAD: Record<Tab, [string, string, string[]]> = {
  traders: ["Trader", "Volume", ["Trades", "Average trade"]],
  creators: ["Creator", "Fee earned", ["Coins", "Best coin"]],
  affiliates: ["Affiliate", "Earned", ["People brought", "Trades paid", "Best coin"]],
  coins: ["Coin", "Volume 24h", ["Market cap", "24h", "Holders", "Fee paid out"]],
};
const SAY: Record<Tab, string> = {
  traders: "Ranked by what they bought and sold.",
  creators: "Ranked by the creator side of the fee their coins took in.",
  affiliates: "Ranked by what the trades of the people they brought paid them.",
  coins: "Ranked by trading volume of the last 24 hours.",
};

const wallet = (a: Hex, me: boolean, size = 34) => <span className="lb-who"><Hexicon address={a} size={size} /><Explorer kind="address" id={a}>{short(a, 6, 4)}</Explorer>{me && <span className="tag lb-you">You</span>}</span>;
const card = (a: Hex) => ({ pic: (p: Place) => <Hexicon address={a} size={120} metal={p} />, name: <Explorer kind="address" id={a}>{short(a, 6, 4)}</Explorer> });
const best = (c: Brief) => (c ? <Link className="lb-coin" href={`/coin/${c.address}`}><span><Art src={c.image} /></span>{c.symbol}</Link> : "–");

export function LeaderPage() {
  const w = useWallet();
  const [tab, setTab] = useState<Tab>("traders");
  const [days, setDays] = useState(7);
  const { data, error } = useApi<Board>(`/leaderboard?days=${days}`, 20_000);
  const coins = useApi<Coin[]>(tab === "coins" ? "/coins?sort=trending&limit=60" : null, 20_000).data;
  const me = w.address?.toLowerCase();
  const mine = (a: string) => !!me && a.toLowerCase() === me;

  let rows: Row[] | undefined;
  if (tab === "traders") rows = data?.traders.map((r) => ({ key: r.address, who: wallet(r.address, mine(r.address)), ...card(r.address), main: usd(r.volumeUsd), more: [r.trades.toLocaleString("en-US"), usd(r.volumeUsd / Math.max(1, r.trades))], me: mine(r.address) }));
  else if (tab === "creators") rows = data?.creators.map((r) => ({ key: r.address, who: wallet(r.address, mine(r.address)), ...card(r.address), main: usd(r.earnedUsd), more: [String(r.coins), best(r.coinInfo)], me: mine(r.address) }));
  else if (tab === "affiliates") rows = data?.affiliates.map((r) => ({ key: r.address, who: wallet(r.address, mine(r.address)), ...card(r.address), main: usd(r.earnedUsd), more: [String(r.people), r.trades.toLocaleString("en-US"), best(r.coinInfo)], me: mine(r.address) }));
  else rows = coins && [...coins].sort((a, b) => b.volume24hUsd - a.volume24hUsd).map((c) => ({
    key: c.address, href: `/coin/${c.address}`, pic: () => <Art src={c.image} />, name: <><Link className="nf-link" href={`/coin/${c.address}`}>{c.name}</Link><span className="sym">{c.symbol}</span></>, main: usd(c.volume24hUsd), me: mine(c.creator),
    who: <span className="lb-who"><span className="lb-art"><Art src={c.image} /></span><b>{c.name}</b><span className="sym">{c.symbol}</span>{c.milestone && <Mile />}</span>,
    more: [usd(c.mcapUsd), <span key="c" className={dir(c.change24h)}>{pct(c.change24h)}</span>, compact(c.holders), usd(c.feeUsd)],
  }));

  const [who, main, more] = HEAD[tab];
  const t = data?.totals;
  const tiles: [string, number | undefined, (n: number) => string][] = [
    ["Volume", t?.volumeUsd, usd],
    ["Trades", t?.trades, (n) => Math.round(n).toLocaleString("en-US")],
    ["Traders", t?.traders, (n) => Math.round(n).toLocaleString("en-US")],
    ["Fee from trades", t?.feeUsd, usd],
    ["Paid to affiliates", t?.affiliateUsd, usd],
  ];
  return (
    <div className="lb">
      <header className="lb-top">
        <div><h1 className="h-page">Who moves HEXTRACE</h1><p className="sub">Counted from trades on X Layer. Ranks only: no prize is promised for a place.</p></div>
        <div className="seg" role="group" aria-label="Period">
          {DAYS.map(([d, label]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>)}
        </div>
      </header>

      <dl className="lb-tiles" aria-label={`Totals of the last ${DAYS.find(([d]) => d === days)![1]}`}>
        {tiles.map(([name, v, fmt]) => <div className="lb-tile" key={name}><dt>{name}</dt><dd>{v === undefined ? <Bone w={90} h={26} /> : <Count v={v} fmt={fmt} />}</dd></div>)}
      </dl>

      <div className="lb-bar">
        <div className="tabs" role="tablist" aria-label="Board">
          {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>)}
        </div>
        <p className="note">{SAY[tab]}</p>
      </div>

      {rows === undefined ? (error ? <p className="empty">The leaderboard cannot be reached right now. It will come back on its own.</p> : <div className="lb-wait"><Bone w="100%" h={190} r={20} /><Bone w="100%" h={320} r={16} /></div>) : rows.length === 0 ? (
        <p className="empty">{tab === "affiliates" ? "No affiliate was paid in this period." : tab === "coins" ? "No coin has been launched here yet." : "Nothing was traded in this period."}</p>
      ) : (
        <div key={`${tab}-${days}`} className="lb-body">
          <ol className="lb-podium" aria-label="First three">
            {rows.slice(0, 3).map((r, i) => (
              <li key={r.key} className={`nf p${i + 1}`}>
                <Tilt>
                  <div className="nf-art">
                    <img className="nf-bg" src={`/assets/cards/${i + 1}.webp`} alt="" width={1200} height={900} decoding="async" />
                    <span className="nf-rank" aria-label={`Place ${i + 1}`}>#{i + 1}</span>
                    <span className="nf-ed">{tab === "coins" ? "24 hours" : DAYS.find(([d]) => d === days)![1]}</span>
                    <span className="nf-medal"><span>{r.pic((i + 1) as Place)}</span></span>
                    <i className="nf-gloss" aria-hidden="true" />
                  </div>
                  <div className="nf-plate">
                    <p className="nf-name">{r.name}{r.me && <span className="tag lb-you">You</span>}</p>
                    <dl><div><dt>{main}</dt><dd>{r.main}</dd></div><div><dt>{more[0]}</dt><dd>{r.more[0]}</dd></div></dl>
                  </div>
                </Tilt>
              </li>
            ))}
          </ol>
          <div className="lb-table" role="table" aria-label={`${TABS.find(([k]) => k === tab)![1]}, ranked`} style={{ "--n": more.length + 1 } as React.CSSProperties}>
            <div className="lb-h" role="row"><span>#</span><span>{who}</span><span className="r">{main}</span>{more.map((m) => <span key={m} className="r lb-x">{m}</span>)}</div>
            {rows.map((r, i) => (
              <div className={`lb-r${r.me ? " me" : ""}`} role="row" key={r.key} data-top={i < 3 ? i + 1 : undefined}>
                <span className="lb-rank">{i < 3 ? <i className="lb-medal sm">{i + 1}</i> : i + 1}</span>
                {r.href ? <Link className="lb-link" href={r.href}>{r.who}</Link> : r.who}
                <span className="r lb-main">{r.main}</span>
                {r.more.map((m, k) => <span key={k} className="r lb-x">{m}</span>)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A card that leans towards the mouse; its picture and medal shift against each other, so it has depth. Mouse only,
 *  and still for people who ask for less motion. */
function Tilt({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const put = (x: number, y: number, on: boolean) => {
    const el = box.current;
    if (!el) return;
    const at = (q: string, t: string) => { const n = el.querySelector<HTMLElement>(q); if (n) n.style.transform = on ? t : ""; };
    el.style.transform = on ? `perspective(1000px) rotateX(${(-y * 9).toFixed(2)}deg) rotateY(${(x * 11).toFixed(2)}deg)` : "";
    at(".nf-bg", `scale(1.08) translate(${(-x * 10).toFixed(1)}px,${(-y * 8).toFixed(1)}px)`);
    at(".nf-medal", `translate(${(x * 14).toFixed(1)}px,${(y * 10).toFixed(1)}px)`);
    at(".nf-gloss", `translateX(${(x * 60).toFixed(1)}%)`);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || reducedMotion()) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect(); // the still parent: the card itself is leaning
    put((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5, true);
  };
  return <div className="nf-card" ref={box} onPointerMove={move} onPointerLeave={() => put(0, 0, false)}>{children}</div>;
}

/** A total that counts up to its value the first time, and glides to a new one later. */
function Count({ v, fmt }: { v: number; fmt: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = shown.current, b = v;
    shown.current = v;
    if (a === b || reducedMotion() || document.hidden) { el.textContent = fmt(b); return; }
    const t0 = performance.now();
    let id = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 800);
      el.textContent = fmt(a + (b - a) * (1 - Math.pow(1 - k, 4)));
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(id); el.textContent = fmt(b); };
  }, [v]);
  return <span ref={ref}>{fmt(shown.current)}</span>;
}
