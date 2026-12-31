"use client";
// The Coins page (the home: there is no landing). On top the banner and the latest posts, below every coin.
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApi, useNow } from "@/lib/api";
import { ago, dir, left, pairName, pct, short, usd } from "@/lib/format";
import { affPct, feeParts, type Coin, type ShoutPost, type Trade } from "@/lib/types";
import { Banner, type BannerPics } from "./Banner";
import { useQuery } from "./Shell";
import { tagOf } from "./ShoutParts";
import { Art, Bone, Ico, Mile, PairLogo, Pick, reducedMotion, Tick, TrailBar } from "./ui";

type Sort = "vol" | "new" | "mc" | "burn" | "link";
type PairF = "all" | "okb" | "usdc" | "stock";
const TABS: [Sort, string][] = [["vol", "Busiest"], ["new", "Newest"], ["mc", "Market cap"], ["burn", "Burning"], ["link", "Affiliate open"]];
const QUERY: Record<Sort, string> = { vol: "sort=trending", new: "sort=new", mc: "sort=mcap", burn: "sort=trending&filter=burn", link: "sort=trending&filter=affiliate" };

/** One page of the board: four rows of cards (however many fit side by side), or twenty lines in the rows view. */
const CARD_ROWS = 4;
const LINES = 20;
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** New trades since the page opened, by coin: the card shows them for a moment. */
function useHits() {
  const trades = useApi<Trade[]>("/trades?limit=20", 4000).data;
  const seen = useRef<Set<string> | null>(null);
  const [hits, setHits] = useState<Record<string, { text: string; buy: boolean; n: number }>>({});
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);
  useEffect(() => {
    if (!trades) return;
    if (!seen.current) { seen.current = new Set(trades.map((t) => t.id)); return; }
    const fresh = trades.filter((t) => !seen.current!.has(t.id));
    if (!fresh.length) return;
    fresh.forEach((t) => seen.current!.add(t.id));
    const stamp = Date.now();
    const next: typeof hits = {};
    for (const t of fresh.reverse()) next[t.coin] = { text: `${t.isBuy ? "Buy" : "Sell"} ${t.quoteUsd !== undefined ? usd(t.quoteUsd) : ""}`, buy: t.isBuy, n: stamp };
    setHits((h) => ({ ...h, ...next }));
    // each wave of hits leaves on its own timer, whatever arrives in between
    timers.current.push(window.setTimeout(() => setHits((h) => Object.fromEntries(Object.entries(h).filter(([, v]) => v.n > stamp))), 4200));
  }, [trades]);
  return hits;
}

export function Board({ pics = {} }: { pics?: BannerPics }) {
  const q = useQuery().trim();
  const [sort, setSort] = useState<Sort>("vol");
  const [pair, setPair] = useState<PairF>("all");
  const [view, setView] = useState<"grid" | "rows">("grid");
  useEffect(() => { if (localStorage.getItem("hextrace.view") === "rows") setView("rows"); }, []);
  const pickView = (v: "grid" | "rows") => { setView(v); localStorage.setItem("hextrace.view", v); };

  const wrap = useRef<HTMLElement>(null);
  // how many cards stand side by side right now (the grid decides, we read it back)
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(0);
  useBeforePaint(() => {
    const el = grid.current;
    if (!el || view === "rows") return;
    const read = () => setCols(getComputedStyle(el).gridTemplateColumns.split(" ").length);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);
  const size = view === "rows" ? LINES : cols * CARD_ROWS;

  // where the page starts; another tab, filter, search or view starts again at the first page
  const list = `${QUERY[sort]}${pair !== "all" ? `&quote=${pair}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const scope = `${view}|${list}`;
  const [from, setFrom] = useState({ scope, at: 0 });
  if (from.scope !== scope) setFrom({ scope, at: 0 });
  const page = size && from.scope === scope ? Math.floor(from.at / size) : 0;
  const pathOf = (n: number) => (size ? `/coins?${list}&limit=${size}&offset=${n * size}` : null);
  const { data: coins, error } = useApi<Coin[]>(pathOf(page), 6000);
  // the next page is read ahead: it says whether there is one, and it opens at once
  const more = useApi<Coin[]>(coins?.length ? pathOf(page + 1) : null, 30_000).data;
  const turn = (n: number) => {
    setFrom({ scope, at: n * size });
    wrap.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  };
  const top = useApi<Coin[]>("/coins?sort=trending&limit=1", 9000).data;
  const hits = useHits();
  const now = useNow(30);

  // the first set of cards arrives as a wave; later changes (sort, filter, search) are instant
  const [first, setFirst] = useState(true);
  useEffect(() => {
    if (!coins) return;
    const id = setTimeout(() => setFirst(false), 800);
    return () => clearTimeout(id);
  }, [coins === undefined]);

  // the banner's "See the open offers": show that tab and bring the board into view
  const showOffers = () => { setSort("link"); wrap.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const none = coins !== undefined && coins.length === 0 && page === 0;
  const blank = none && !q && sort === "vol" && pair === "all"; // nothing launched yet at all
  return (
    <>
      <h1 className="sr">Coins</h1>
      {top ? <Stage key={top[0] ? "on" : "new"} coin={top[0]} pics={pics} onOffers={showOffers} /> : <div className="stage stage-wait" aria-hidden="true"><div className="bn" /><div className="shouts" /></div>}
      <section className="board-wrap" data-view={view} ref={wrap}>
        <div className="bar">
          <div className="tabs" role="tablist" aria-label="Sort coins">
            {TABS.map(([k, label]) => <button key={k} type="button" role="tab" data-k={k} aria-selected={sort === k} onClick={() => setSort(k)}>{label}</button>)}
          </div>
          <ul className="legend" aria-label="Where each coin's fee goes">
            <li className="k-c">Creator</li><li className="k-t">Team</li><li className="k-b">Burn</li><li className="k-l">Affiliate</li>
          </ul>
          <Pick<PairF>
            lead="Priced in"
            value={pair}
            onChange={setPair}
            options={[
              { value: "all", label: "All", icon: <span className="any" /> },
              { value: "okb", label: "OKB", icon: <PairLogo symbol="OKB" size={18} /> },
              { value: "usdc", label: "USDC", icon: <PairLogo symbol="USDC" size={18} /> },
              { value: "stock", label: "Stocks", icon: <span className="duo"><PairLogo symbol="wNVDAx" size={18} /><PairLogo symbol="wTSLAx" size={18} /></span> },
            ]}
          />
          <div className="view" role="group" aria-label="View">
            <button type="button" aria-pressed={view === "grid"} aria-label="Pictures" onClick={() => pickView("grid")}><Ico n="grid" /></button>
            <button type="button" aria-pressed={view === "rows"} aria-label="Rows" onClick={() => pickView("rows")}><Ico n="rows" /></button>
          </div>
        </div>
        <div className="rows-head" aria-hidden="true"><span /><span>Coin</span><span>Market cap</span><span>24h</span><span>Volume</span><span>Holders</span><span>Fee goes to</span><span className="r">Age</span></div>
        <div className="board" ref={grid} data-first={first && coins ? "" : undefined}>
          {coins === undefined && !error && Array.from({ length: 10 }, (_, i) => <div className="coin coin-wait" key={i} aria-hidden="true"><div className="coin-art" /><div className="coin-body"><Bone w="60%" h={18} /><Bone w="90%" /><Bone w="100%" h={30} /></div></div>)}
          {coins?.map((c) => <Card key={c.address} c={c} hit={hits[c.address]} now={now} />)}
        </div>
        {(page > 0 || (more && more.length > 0)) && (
          <nav className="pages" aria-label="Pages of coins">
            <button type="button" className="btn btn-line btn-sm pages-prev" disabled={page === 0} onClick={() => turn(page - 1)}><Ico n="arrow" />Previous</button>
            <span>Page <b>{page + 1}</b></span>
            <button type="button" className="btn btn-line btn-sm" disabled={!more || more.length === 0} onClick={() => turn(page + 1)}>Next<Ico n="arrow" /></button>
          </nav>
        )}
        {error && coins === undefined && <p className="empty">The coin list cannot be reached right now. It will come back on its own.</p>}
        {none && !blank && <p className="empty">{sort === "link" && !q && pair === "all" ? "No creator is paying affiliates right now." : "No coin matches that."}</p>}
        {blank && (
          <div className="first-coin">
            <svg viewBox="0 0 120 120" aria-hidden="true"><path d="M60 12 101.570 36v48L60 108 18.430 84V36z" /></svg>
            <h2>No coin has been launched here yet</h2>
            <p>The first one takes about a minute: a name, a picture, and who gets the fee.</p>
            <Link className="btn btn-gold" href="/launch"><Ico n="plus" />Launch the first coin</Link>
          </div>
        )}
      </section>
    </>
  );
}

function Card({ c, hit, now }: { c: Coin; hit?: { text: string; buy: boolean }; now: number }) {
  const parts = useMemo(() => feeParts(c), [c]);
  const d = dir(c.change24h);
  const aff = c.refBps > 0;
  const ends = Number(c.affiliate.endsAt);
  return (
    <article className={`coin${hit ? " bump" : ""}${aff ? " coin-aff" : ""}`} data-buy={hit ? (hit.buy ? "1" : "0") : undefined}>
      {aff && <i className="coin-ring" aria-hidden="true" />}
      <div className="coin-art">
        <span className="coin-pic"><Art src={c.image} /></span>
        {aff
          ? <span className="coin-tab hi aff"><b>Affiliate {affPct(c.platformBps, c.refBps)}%{ends > now && <em>{left(ends - now)}</em>}</b></span>
          : <span className="coin-tab hi"><PairLogo symbol={c.quoteSymbol} size={17} />{pairName(c.quoteSymbol)}</span>}
        {aff && <span className="coin-side"><PairLogo symbol={c.quoteSymbol} size={20} /></span>}
        <span className="coin-tab lo"><small>MC</small><b data-mc><Tick v={Number(c.priceE18)}>{usd(c.mcapUsd)}</Tick></b></span>
        <span className={`hit${hit ? " on" : ""}${hit && !hit.buy ? " sell" : ""}`} aria-hidden="true">{hit?.text}</span>
      </div>
      <div className="coin-body">
        <div className="coin-id">
          <div className="coin-head">
            <h3><Link href={`/coin/${c.address}`}>{c.name}</Link></h3><span className="sym">{c.symbol}</span>{c.milestone && <Mile label="Past the milestone" />}<PairLogo symbol={c.quoteSymbol} className="pair-in" />{aff && <span className="aff-tag">Affiliate {affPct(c.platformBps, c.refBps)}%</span>}
          </div>
          <p className="coin-desc">{c.description || "\u00a0"}</p>
        </div>
        <div className="coin-foot"><span className="addr">{short(c.creator, 6, 4)}</span><span>{ago(c.createdAt, now)}</span></div>
        <div className="coin-box">
          <dl className="coin-stats">
            <div className="st-mc"><dt>Market cap</dt><dd data-mc><Tick v={Number(c.priceE18)}>{usd(c.mcapUsd)}</Tick></dd></div>
            <div><dt>24h</dt><dd className={d}>{pct(c.change24h)}</dd></div>
            <div><dt>Volume</dt><dd>{usd(c.volume24hUsd)}</dd></div>
            <div className="st-hold"><dt>Holders</dt><dd>{c.holders.toLocaleString("en-US")}</dd></div>
          </dl>
          <TrailBar feeBps={c.taxBps} parts={parts} />
        </div>
      </div>
    </article>
  );
}

/** The banner, and the newest posts beside it. */
function Stage({ coin, pics, onOffers }: { coin?: Coin; pics: BannerPics; onOffers: () => void }) {
  const shouts = useApi<{ posts: ShoutPost[] }>("/shout?limit=4", 15_000).data;
  const now = useNow(30);
  return (
    <section className="stage">
      <Banner coin={coin} pics={pics} onOffers={onOffers} />
      <aside className="shouts">
        <header><h2>Shout</h2><span className="shouts-note">Buy from a post, its writer gets paid</span><Link href="/shout">All posts</Link></header>
        <ul>
          {shouts?.posts.slice(0, 4).map((s) => <ShoutLine key={s.id} s={s} now={now} />)}
          {shouts && shouts.posts.length === 0 && <li className="shouts-none"><p>Nobody has posted yet. Hold a coin and tell people why.</p><Link className="btn btn-line btn-sm" href="/shout">Write the first post</Link></li>}
          {!shouts && Array.from({ length: 3 }, (_, i) => <li className="shout" key={i} aria-hidden="true"><span className="shout-art" /><div className="shout-meta"><Bone w={120} /></div><p className="shout-text"><Bone w="90%" /></p></li>)}
        </ul>
      </aside>
    </section>
  );
}

/** Posts are stamped with the real clock (the chain clock of a practice network can differ). `tick` only re-renders. */
export const wall = (tick: number) => Math.floor(Date.now() / 1000) + (tick & 0);

function ShoutLine({ s, now }: { s: ShoutPost; now: number }) {
  return (
    <li className="shout">
      <Link className="shout-art" href={`/coin/${s.coin}`} aria-label={`Open ${s.coinInfo.name}`}><Art src={s.coinInfo.image} /></Link>
      <div className="shout-meta"><b>{s.coinInfo.symbol}</b><span className="addr">{short(s.author, 6, 4)}</span>{tagOf(s)}<span>{ago(s.at, wall(now))}</span></div>
      <p className="shout-text">{s.text}</p>
      <Link className="shout-buy" href={`/coin/${s.coin}?post=${s.id}`}>Buy</Link>
    </li>
  );
}
