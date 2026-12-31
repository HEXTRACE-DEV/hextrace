"use client";
// The banner on top of the Coins page: a few slides. One is live (the busiest coin), the others say what the site
// does, each with a number read from the chain. It is a plain sideways scroller, so a finger can swipe it; the dot of
// the open slide fills up and then the banner moves on (it waits while you point at it or touch it). After the last
// slide stands a copy of the first: the banner moves on to it and then, unseen, takes its place at the start again.
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useApi } from "@/lib/api";
import { amount, bpsPct, compact, dir, pairName, pct, units, usd } from "@/lib/format";
import { affPct, feeParts, type Coin, type ShoutPost, type Trail } from "@/lib/types";
import { Art, Bone, Ico, Mile, PairLogo, Ring, Tick, reducedMotion } from "./ui";

type Glyph = "affiliate" | "launch" | "swap" | "shout";
export type BannerPics = Partial<Record<Glyph | "busiest", string>>;

// One neon tube: a coloured stroke for the light and a thin white one for the hot core.
const tube = (d: string, key?: string) => <g key={key}><path className="tg" d={d} /><path className="tc" d={d} /></g>;
const ring = (cx: number, cy: number, key: string) => <g key={key}><circle className="tg" cx={cx} cy={cy} r={13} /><circle className="tc" cx={cx} cy={cy} r={13} /></g>;
const GLYPHS: Record<Glyph, ReactNode> = {
  launch: <>{tube("M160 156V84M132 112l28-28 28 28")}{tube("M136 172h48")}</>,
  affiliate: <>{ring(128, 118, "a")}{ring(190, 88, "b")}{ring(190, 148, "c")}{tube("M139.500 112.500l39-19M139.500 123.500l39 19")}</>,
  swap: <>{tube("M124 100h72M178 82l18 18-18 18")}{tube("M196 138h-72M142 120l-18 18 18 18")}</>,
  shout: <>{tube("M120 106v24h16l42 24V82l-42 24h-16z")}{tube("M192 102a24 24 0 010 32")}</>,
};
function Sign({ glyph }: { glyph: Glyph }) {
  return (
    <svg viewBox="0 0 320 236">
      {tube("M160 22 243.100 70v96L160 214 76.900 166V70z")}
      <g className="dim">{tube("M160 44 224.100 81v74L160 192 95.900 155V81z")}</g>
      <g className="glyph">{GLYPHS[glyph]}</g>
      <g className="sat dim">{tube("M44 46 56.100 53v14L44 74 31.900 67V53z")}</g>
      <g className="sat b dim">{tube("M286 141 293.800 145.500v9L286 159 278.200 154.500v-9z")}</g>
      <g className="sat c dim">{tube("M270 29 279.500 34.500v11L270 51 260.500 45.500v-11z")}</g>
    </svg>
  );
}
/** The picture of a slide: the finished picture when there is one in public/assets/banners, else a neon sign. */
function SlideArt({ glyph, pic }: { glyph: Glyph; pic?: string }) {
  if (pic) return <div className="bn-pic" aria-hidden="true"><img src={pic} alt="" fetchPriority="low" decoding="async" /></div>;
  return <div className="neon" aria-hidden="true"><Sign glyph={glyph} /><div className="neon-echo"><Sign glyph={glyph} /></div></div>;
}

export function Banner({ coin: c, pics, onOffers }: { coin?: Coin; pics: BannerPics; onOffers: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [hold, setHold] = useState(false);
  // before the first launch there is no busiest coin: the row then opens with Launch
  const names = c ? ["Busiest today", "Affiliate", "Launch", "Swap", "Shout"] : ["Launch", "Affiliate", "Swap", "Shout"];
  const n = names.length;
  const land = useRef<ReturnType<typeof setTimeout>>(undefined);
  const leaving = useRef(false); // on the copy, but on the way back to the last slide
  /** To the same slide at the other end of the row, without moving on screen. */
  const jump = (el: HTMLDivElement, i: number) => el.scrollTo({ left: i * el.clientWidth, behavior: "instant" });
  const go = useCallback((i: number) => {
    const el = track.current;
    if (!el) return;
    const now = Math.round(el.scrollLeft / el.clientWidth);
    if (now === n && i > 0) jump(el, 0);
    if (i < 0) { if (now === 0) { leaving.current = true; jump(el, n); } i = n - 1; }
    el.scrollTo({ left: i * el.clientWidth, behavior: reducedMotion() ? "instant" : "smooth" });
  }, [n]);
  const onScroll = () => {
    const el = track.current;
    if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i % n !== at) setAt(i % n);
    clearTimeout(land.current);
    if (i !== n) leaving.current = false;
    else if (!leaving.current) land.current = setTimeout(() => { if (Math.abs(el.scrollLeft - n * el.clientWidth) <= n) jump(el, 0); }, 90);
  };
  useEffect(() => () => clearTimeout(land.current), []);

  const offers = useApi<Coin[]>("/coins?sort=trending&filter=affiliate&limit=6", 20_000).data;
  const stats = useApi<{ coins: number }>("/stats", 30_000).data;
  // said only while it is true for a coin launched right now
  const terms = useApi<{ platformShareBps: number; quotes: { kind: string; enabled: boolean }[] }>("/terms", 30_000).data;
  const free = terms?.platformShareBps === 0;
  const stocks = !!terms?.quotes.some((q) => q.kind === "stock" && q.enabled);
  const posts = useApi<{ posts: ShoutPost[] }>("/shout?limit=4", 15_000).data?.posts;
  const best = offers?.reduce((m, x) => Math.max(m, affPct(x.platformBps, x.refBps)), 0) ?? 0;
  const last = posts?.[0];

  const slides: Record<string, ReactNode> = {
    "Busiest today": c && <Hot c={c} pic={pics.busiest} />,
    Affiliate: (
      <article className="bn-slide" aria-label="Affiliate">
        <div className="bn-text">
          <p className="bn-kicker"><i />Affiliate</p>
          <h2>Bring traders. Earn on every trade they make.</h2>
          <p>When a creator opens an offer, your link pays you a share of the fee: buys and sells, for as long as the offer is open.</p>
          {offers && offers.length > 0 && (
            <p className="bn-live">
              <span className="bn-stack">{offers.slice(0, 5).map((x) => <span key={x.address}><Art src={x.image} /></span>)}</span>
              <span><b>{offers.length}{offers.length === 6 ? "+" : ""} {offers.length === 1 ? "offer" : "offers"} open now</b>, up to <b>{best}%</b> of the fee</span>
            </p>
          )}
          <div className="bn-act"><button type="button" className="btn btn-gold" onClick={onOffers}>See the open offers</button><Link className="btn btn-line" href="/earnings">My affiliate earnings</Link></div>
        </div>
        <SlideArt glyph="affiliate" pic={pics.affiliate} />
      </article>
    ),
    Launch: (
      <article className="bn-slide" aria-label="Launch">
        <div className="bn-text">
          <p className="bn-kicker"><i />Launch</p>
          <h2>{free ? "Launch a coin. The fee is yours." : "Launch a coin. Earn from every trade."}</h2>
          <p>Pick a fee from 0 to 3%. {free && "HEXTRACE takes nothing from it. "}Share it with up to 7 team wallets, burn a part, or pay the people who bring traders.</p>
          {stats && stats.coins > 0 && <p className="bn-live"><span><b>{stats.coins.toLocaleString("en-US")}</b> {stats.coins === 1 ? "coin" : "coins"} launched here so far</span></p>}
          <div className="bn-act"><Link className="btn btn-gold" href="/launch"><Ico n="plus" />Launch a coin</Link></div>
        </div>
        <SlideArt glyph="launch" pic={pics.launch} />
      </article>
    ),
    Swap: (
      <article className="bn-slide" aria-label="Swap">
        <div className="bn-text">
          <p className="bn-kicker"><i />Swap</p>
          <h2>Pay with anything you hold.</h2>
          <p>Any coin in your wallet, on any EVM network, can buy a coin here in one go. Selling works the other way round.</p>
          <p className="bn-live">
            <span className="bn-stack logos">{["OKB", "USDC", ...(stocks ? ["wNVDAx", "wTSLAx", "wAAPLx"] : [])].map((s) => <span key={s}><PairLogo symbol={s} size={26} /></span>)}</span>
            <span>Coins here are priced in <b>OKB</b>{stocks ? <>, <b>USDC</b> or <b>stock tokens</b></> : <> or <b>USDC</b></>}</span>
          </p>
          <div className="bn-act"><Link className="btn btn-gold" href="/swap"><Ico n="swap" />Open Swap</Link></div>
        </div>
        <SlideArt glyph="swap" pic={pics.swap} />
      </article>
    ),
    Shout: (
      <article className="bn-slide" aria-label="Shout">
        <div className="bn-text">
          <p className="bn-kicker"><i />Shout</p>
          <h2>Say why. Get paid when it lands.</h2>
          <p>Post about a coin you hold. Whoever buys from your post counts as brought by you.</p>
          {last && <p className="bn-quote"><b>{last.coinInfo.symbol}</b>{last.text}</p>}
          <div className="bn-act"><Link className="btn btn-gold" href="/shout"><Ico n="shout" />Open Shout</Link></div>
        </div>
        <SlideArt glyph="shout" pic={pics.shout} />
      </article>
    ),
  };

  return (
    <div className="bn" data-hold={hold ? "" : undefined} role="region" aria-roledescription="carousel" aria-label="What is on HEXTRACE"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHold(true); }} onPointerLeave={() => setHold(false)}
      onTouchStart={() => setHold(true)} onTouchEnd={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <div className="bn-track" ref={track} onScroll={onScroll}>
        {names.map((name) => <Fragment key={name}>{slides[name]}</Fragment>)}
        <div className="bn-again" aria-hidden="true" inert>{slides[names[0]!]}</div>
      </div>

      <div className="bn-nav">
        {names.map((name, i) => (
          <button key={name} type="button" className="bn-dot" aria-label={`Slide ${i + 1} of ${n}: ${name}`} aria-current={i === at ? "true" : undefined} onClick={() => go(i)}>
            {i === at && <i key={at} onAnimationEnd={() => go(at + 1)} />}
          </button>
        ))}
        <button type="button" className="bn-arrow bn-prev" aria-label="Previous slide" onClick={() => go(at - 1)}><Ico n="arrow" /></button>
        <button type="button" className="bn-arrow" aria-label="Next slide" onClick={() => go(at + 1)}><Ico n="arrow" /></button>
      </div>
    </div>
  );
}

/** The busiest coin, with where its fee has gone. */
function Hot({ c, pic }: { c: Coin; pic?: string }) {
  const trail = useApi<Trail>(`/coins/${c.address}/trail`, 15_000).data;
  const parts = useMemo(() => feeParts(c), [c]);
  const paid = (raw: string | undefined) => `${amount(units(raw ?? "0", c.quoteDecimals))} ${pairName(c.quoteSymbol)}`;
  const rows: [string, string, number, string | undefined][] = [
    ["c", parts.team > 0 ? `Creator and team (${parts.seats + 1})` : "Creator", parts.creator + parts.team, trail?.totals.creator.amount],
    ["b", "Burn", parts.burn, trail?.totals.burn.amount],
    ["l", "Affiliate", parts.link, trail?.totals.referrers.amount],
    ["h", "HEXTRACE", parts.house, trail?.totals.platform.amount],
  ];
  return (
    <article className="bn-slide bn-hot" aria-label={`Busiest today: ${c.name}`}>
      {pic && <div className="bn-pic" aria-hidden="true"><img src={pic} alt="" width={2000} height={857} decoding="async" /></div>}
      <Link className="bn-coin" href={`/coin/${c.address}`} aria-label={`Open ${c.name}`}><Art src={c.image} /></Link>
      <div className="bn-text">
        <p className="bn-kicker"><i />Busiest today<PairLogo symbol={c.quoteSymbol} size={16} /></p>
        <h2><span>{c.name}</span><span className="sym">{c.symbol}</span>{c.milestone && <Mile />}</h2>
        <p>{c.description || "A coin on HEXTRACE."}</p>
        <dl className="bn-stats">
          <div><dt>Market cap</dt><dd><Tick v={Number(c.priceE18)}>{usd(c.mcapUsd)}</Tick></dd></div>
          <div><dt>24h</dt><dd className={dir(c.change24h)}>{pct(c.change24h)}</dd></div>
          <div><dt>Volume</dt><dd>{usd(c.volume24hUsd)}</dd></div>
          <div><dt>Holders</dt><dd>{compact(c.holders)}</dd></div>
        </dl>
        <Spark points={c.spark} up={c.change24h >= 0} />
        <div className="bn-act">
          <Link className="btn btn-gold" href={`/coin/${c.address}`}>Buy {c.symbol}</Link>
          <Link className="btn btn-line" href={`/coin/${c.address}#trail`}>See its fee trail</Link>
        </div>
      </div>
      <div className="bn-trail">
        <Ring parts={parts} label={`Where the ${c.name} fee goes`}><b>{bpsPct(c.taxBps)}%</b><span>fee</span></Ring>
        <div className="paid">
          <p>Paid out so far</p>
          <ul>
            {c.taxBps === 0 ? <li className="paid-nil">This coin takes no fee.</li> : rows.filter((r) => r[2] > 0.05 || (r[3] && r[3] !== "0")).map(([k, name, share, raw]) => (
              <li key={k} className={`k-${k}`}><span>{name} <i>{+share.toFixed(1)}%</i></span><b>{trail ? paid(raw) : <Bone w={64} />}</b></li>
            ))}
          </ul>
        </div>
      </div>
    </article>
  );
}

/** The day's price as one line. It is drawn once, left to right, when the slide appears. */
function Spark({ points, up }: { points: number[]; up: boolean }) {
  const d = useMemo(() => {
    if (points.length < 2) return "";
    const lo = Math.min(...points), hi = Math.max(...points), span = hi - lo || 1;
    return points.map((p, i) => `${i ? "L" : "M"}${((i * 400) / (points.length - 1)).toFixed(1)} ${(58 - ((p - lo) / span) * 50).toFixed(1)}`).join("");
  }, [points]);
  if (!d) return <div className="spark" />;
  const tone = up ? "63,227,154" : "255,79,118";
  return (
    <svg className="spark" viewBox="0 0 400 64" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d}L400 64L0 64Z`} fill={`rgba(${tone},.1)`} />
      <path d={d} fill="none" stroke={`rgb(${tone})`} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
