"use client";
// One coin: what it is, its chart, the trade box, and its fee trail (where every fee has gone).
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import { useApi, useNow } from "@/lib/api";
import { ago, amount, bpsPct, compact, dateTime, dir, left, pairName, pct, price, round, short, tokens, units, usd } from "@/lib/format";
import { referralLink } from "@/lib/shared/referral";
import { affPct, feeParts, type Coin, type CoinDetail, type Holder, type Payout, type ShoutPost, type Trade, type Trail } from "@/lib/types";
import { AffiliateCard } from "./Affiliate";
import { Chart } from "./Chart";
import { Explorer, useSite } from "./Shell";
import { Compose, Post } from "./ShoutParts";
import { TradeBox } from "./TradeBox";
import { Art, Bone, Copy, Ico, Mile, PairLogo, Ring, Tick } from "./ui";
import { rememberRef } from "./use-trade";
import { useWallet } from "./wallet";

type Tab = "trades" | "trail" | "holders" | "shout";
const TABS: [Tab, string][] = [["trades", "Trades"], ["trail", "Fee trail"], ["holders", "Holders"], ["shout", "Shout"]];

export function CoinPage({ address, post, refWallet }: { address: Hex; post: Hex | null; refWallet: string | null }) {
  const { data, error } = useApi<CoinDetail>(`/coins/${address}`, 5000);
  const [tab, setTab] = useState<Tab>("trades");
  const [fromPost, setFromPost] = useState<Hex | null>(post);
  useEffect(() => { rememberRef(address, refWallet); }, [address, refWallet]);
  useEffect(() => { if (location.hash === "#trail") setTab("trail"); }, []);

  if (error && !data) return <div className="first-coin"><h2>This coin is not on HEXTRACE</h2><p>Check the address, or look for it on the Coins page.</p><Link className="btn btn-line" href="/">All coins</Link></div>;
  if (!data) return <div className="cp-wait" aria-busy="true"><Bone w="40%" h={44} r={12} /><Bone w="100%" h={380} r={16} /></div>;
  const c = data.coin;
  const buyFromPost = (id: Hex) => { setFromPost(id); document.querySelector(".tb")?.scrollIntoView({ behavior: "smooth", block: "center" }); };
  return (
    <div className="cp">
      <Head c={c} />
      <AffStrip c={c} />
      <div className="cp-grid">
        <div className="cp-main">
          <Chart coin={c} />
          <section className="cp-tabs card">
            <div className="tabs" role="tablist" aria-label="About this coin">
              {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>)}
            </div>
            {tab === "trades" && <Trades c={c} />}
            {tab === "trail" && <TrailTab c={c} />}
            {tab === "holders" && <Holders c={c} />}
            {tab === "shout" && <ShoutTab c={c} onBuy={buyFromPost} />}
          </section>
        </div>
        <aside className="cp-side">
          <TradeBox coin={c} post={fromPost} viaLink={!!refWallet} />
          <AffiliateCard c={c} />
          <Split c={c} detail={data} />
        </aside>
      </div>
    </div>
  );
}

function Head({ c }: { c: Coin }) {
  const now = useNow(20);
  const stats: [string, React.ReactNode, string?][] = [
    ["Price", <Tick key="p" v={Number(c.priceE18)}>{price(c.priceUsd)}</Tick>],
    ["Market cap", <Tick key="m" v={Number(c.priceE18)}>{usd(c.mcapUsd)}</Tick>],
    ["24h", pct(c.change24h), dir(c.change24h)],
    ["Volume 24h", usd(c.volume24hUsd)],
    ["Holders", compact(c.holders)],
    ["Fee paid out", usd(c.feeUsd)],
  ];
  return (
    <header className="cp-head">
      <div className="cp-art"><Art src={c.image} alt={c.name} /></div>
      <div className="cp-id">
        <h1>{c.name}<span className="sym">{c.symbol}</span>{c.milestone && <Mile />}</h1>
        <p className="cp-desc">{c.description}</p>
        <div className="cp-chips">
          <span className="chip"><PairLogo symbol={c.quoteSymbol} />Priced in {pairName(c.quoteSymbol)}</span>
          <span className="chip">by <Explorer kind="address" id={c.creator}>{short(c.creator, 6, 4)}</Explorer></span>
          <span className="chip">{ago(c.createdAt, now)} old</span>
          <Copy text={c.address} label="Copy the coin's address"><span className="addr">{short(c.address, 6, 4)}</span></Copy>
          {(["website", "x", "telegram"] as const).map((k) => c.links[k] && <a key={k} className="chip chip-link" href={c.links[k]} target="_blank" rel="noreferrer nofollow">{k === "x" ? "X" : k === "website" ? "Website" : "Telegram"}<Ico n="out" /></a>)}
        </div>
      </div>
      <dl className="cp-stats">
        {stats.map(([k, v, cls]) => <div key={k}><dt>{k}</dt><dd className={cls ?? ""}>{v}</dd></div>)}
      </dl>
      <div className={`cp-mile${c.milestone ? " done" : ""}`}>
        <span>{c.milestone ? "Past the milestone" : `Milestone ${c.progress.toFixed(1)}%`}</span>
        <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(c.progress)} aria-label="Way to the milestone"><i style={{ transform: `scaleX(${Math.max(0.01, c.progress / 100)})` }} /></div>
      </div>
    </header>
  );
}

/** The affiliate offer, said once at the top of the page while it is open (the side card has the details). */
function AffStrip({ c }: { c: Coin }) {
  const w = useWallet();
  const { origin } = useSite();
  const now = useNow();
  const ends = Number(c.affiliate.endsAt), aim = BigInt(c.affiliate.mcapTarget);
  if (c.refBps === 0 || (ends > 0 && now >= ends)) return null;
  const me = w.address?.toLowerCase();
  const insider = !!me && (me === c.creator.toLowerCase() || c.team.some((s) => s.accepted && s.wallet.toLowerCase() === me));
  const more = () => document.querySelector(".aff")?.scrollIntoView({ behavior: "smooth", block: "center" });
  return (
    <section className="cp-aff" aria-label="Affiliate offer">
      <span className="cp-aff-state"><i aria-hidden="true" />Affiliate open</span>
      <p>
        <b>{affPct(c.platformBps, c.refBps)}% of the fee</b> goes to whoever brings a trader to {c.symbol}
        {ends > 0 && <span> · closes in <b>{left(ends - now)}</b></span>}
        {aim > 0n && <span> · {ends > 0 ? "or " : "closes "}at a market cap of <b>{round(units(aim, c.quoteDecimals))} {pairName(c.quoteSymbol)}</b></span>}
      </p>
      {insider ? <button type="button" className="btn btn-line btn-sm" onClick={more}>Manage the offer</button> : !w.address ? <button type="button" className="btn btn-gold btn-sm" onClick={w.openModal}>Connect to get my link</button> : <Copy text={referralLink(origin, c.address, w.address)} label="Copy my affiliate link"><span>Copy my link</span></Copy>}
      {!insider && <button type="button" className="cp-aff-more" onClick={more}>How it pays</button>}
    </section>
  );
}

function Trades({ c }: { c: Coin }) {
  const { data } = useApi<Trade[]>(`/coins/${c.address}/trades?limit=40`, 3500);
  const now = useNow(5);
  const seen = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => {
    if (!data) return new Set<string>();
    const out = new Set(seen.current ? data.filter((t) => !seen.current!.has(t.id)).map((t) => t.id) : []);
    seen.current = new Set(data.map((t) => t.id));
    return out;
  }, [data]);
  const q = { quoteDecimals: c.quoteDecimals, quoteSymbol: c.quoteSymbol };
  if (!data) return <div className="list-wait"><Bone w="100%" h={220} r={10} /></div>;
  if (!data.length) return <p className="empty">No trades yet. The first buy starts the chart.</p>;
  return (
    <div className="tbl" role="table" aria-label="Latest trades">
      <div className="tbl-h" role="row"><span>Side</span><span>Wallet</span><span className="r">{pairName(c.quoteSymbol)}</span><span className="r">{c.symbol}</span><span className="r col-fee">Fee</span><span className="r">Age</span></div>
      {data.map((t) => (
        <div className={`tbl-r${fresh.has(t.id) ? " new" : ""}`} role="row" key={t.id} data-buy={t.isBuy ? "1" : "0"}>
          <span className={t.isBuy ? "up" : "down"}>{t.firstBuy ? "First buy" : t.isBuy ? "Buy" : "Sell"}{t.referrer && <i className="via" title={`Brought by ${t.referrer}`}><Ico n="link" /></i>}</span>
          <Explorer kind="address" id={t.trader}>{short(t.trader, 6, 4)}</Explorer>
          <span className="r">{amount(units(t.quoteAmount, q.quoteDecimals))}</span>
          <span className="r">{tokens(t.tokenAmount)}</span>
          <span className="r col-fee">{amount(units(t.tax, q.quoteDecimals))}</span>
          <span className="r"><Explorer kind="tx" id={t.txHash}>{ago(t.timestamp, now)}</Explorer></span>
        </div>
      ))}
    </div>
  );
}

const PAY: Record<string, [string, string]> = { CREATOR: ["c", "Creator"], TEAM: ["t", "Team"], REFERRAL: ["l", "Affiliate"], BUYBACK: ["b", "Burn"] };

function TrailTab({ c }: { c: Coin }) {
  const { data: t } = useApi<Trail>(`/coins/${c.address}/trail`, 8000);
  const now = useNow(20);
  const dec = c.quoteDecimals, sym = pairName(c.quoteSymbol);
  const q = (raw: string | null | undefined) => `${amount(units(raw ?? "0", dec))} ${sym}`;
  if (!t) return <div className="list-wait"><Bone w="100%" h={260} r={10} /></div>;
  if (c.taxBps === 0) return <p className="empty">This coin takes no fee from trades, so there is nothing to trace.</p>;
  const sum = [["c", "Creator side", t.totals.creator], ["b", "Burn", t.totals.burn], ["l", "Affiliates", t.totals.referrers], ...(c.platformBps > 0 ? [["h", "HEXTRACE", t.totals.platform] as const] : [])] as const;
  const payouts = t.payouts.filter((p) => PAY[p.kind]);
  return (
    <div className="trailtab" id="trail">
      <p className="trail-say">Every trade of {c.symbol} pays a {bpsPct(c.taxBps)}% fee. So far that is <b>{q(t.totals.fee.amount)}</b> ({usd(t.totals.fee.usd)}). This is where it went.</p>
      <div className="trail-sum">
        {sum.map(([k, name, p]) => (
          <div key={k} className={`k-${k}`}><span>{name}</span><b>{q(p.amount)}</b><em>{usd(p.usd)} · {p.pct.toFixed(1)}% of all fee</em><i style={{ transform: `scaleX(${Math.max(0.004, p.pct / 100)})` }} /></div>
        ))}
      </div>

      <h3>Who shares the creator side</h3>
      <div className="tbl tbl-team" role="table">
        <div className="tbl-h" role="row"><span>Wallet</span><span>Seat</span><span className="r">Share</span><span className="r">Earned</span><span className="r">Taken out</span></div>
        {t.team.wallets.map((m) => (
          <div className="tbl-r" role="row" key={m.wallet}>
            <Explorer kind="address" id={m.wallet}>{short(m.wallet, 6, 4)}</Explorer>
            <span>{m.role === "seat" ? (m.accepted ? "Team" : "Team, not accepted yet") : m.role === "lead" ? "Lead" : "Creator"}</span>
            <span className="r">{+(m.bps / 100).toFixed(2)}%</span>
            <span className="r">{q(m.earned)}</span>
            <span className="r">{q(m.claimed)}</span>
          </div>
        ))}
      </div>

      {c.burnBps > 0 && (
        <>
          <h3>Burn</h3>
          <dl className="trail-facts">
            <div><dt>Set aside from fees</dt><dd>{q(t.burn.setAside)}</dd></div>
            <div><dt>Spent buying back</dt><dd>{q(t.burn.spent)}</dd></div>
            <div><dt>Coins burned</dt><dd>{tokens(t.burn.coinsBurned)} {c.symbol} <em>({((units(t.burn.coinsBurned, 18) / 1e9) * 100).toFixed(3)}% of supply)</em></dd></div>
            <div><dt>Waiting for the next buyback</dt><dd>{t.burn.waiting === null ? "–" : q(t.burn.waiting)}</dd></div>
          </dl>
        </>
      )}

      {(c.refBps > 0 || t.referrers.trades > 0) && (
        <>
          <h3>Affiliates <em>{t.referrers.people} {t.referrers.people === 1 ? "person" : "people"} brought, {t.referrers.trades} trades paid</em></h3>
          {t.referrers.wallets.length === 0 ? <p className="note">Nobody has brought a trader yet.</p> : (
            <div className="tbl tbl-ref" role="table">
              <div className="tbl-h" role="row"><span>Wallet</span><span className="r">Trades paid</span><span className="r">Earned</span></div>
              {t.referrers.wallets.map((r) => <div className="tbl-r" role="row" key={r.referrer}><Explorer kind="address" id={r.referrer}>{short(r.referrer, 6, 4)}</Explorer><span className="r">{r.trades}</span><span className="r">{q(r.earned)}</span></div>)}
            </div>
          )}
        </>
      )}

      <h3>Latest payouts</h3>
      {payouts.length === 0 ? <p className="note">The creator side has not taken anything out{c.burnBps > 0 ? ", and nothing was bought back" : ""} yet. Fees wait in the contract until their owner claims them.</p> : (
        <div className="tbl tbl-pay" role="table">
          <div className="tbl-h" role="row"><span>To</span><span>Wallet</span><span className="r">Amount</span><span className="r">When</span></div>
          {payouts.slice(0, 20).map((p: Payout) => (
            <div className="tbl-r" role="row" key={p.id}>
              <span className={`who k-${PAY[p.kind]![0]}`}>{PAY[p.kind]![1]}</span>
              {p.kind === "BUYBACK" ? <span className="addr">{tokens(p.tokens)} {c.symbol} burned</span> : <Explorer kind="address" id={p.who}>{short(p.who, 6, 4)}</Explorer>}
              <span className="r">{q(p.amount)}</span>
              <span className="r"><Explorer kind="tx" id={p.txHash}>{now - Number(p.timestamp) < 86_400 ? ago(p.timestamp, now) : dateTime(p.timestamp)}</Explorer></span>
            </div>
          ))}
        </div>
      )}
      {t.referrers.trades > 0 && <p className="note">Affiliates take their money out per asset, for all their coins at once, so those payouts are not in this list.</p>}
    </div>
  );
}

const TAGS: Record<string, string> = { creator: "Creator", burned: "Burned", pool: "Trading pool", contract: "Contract" };
function Holders({ c }: { c: Coin }) {
  const { data } = useApi<Holder[]>(`/coins/${c.address}/holders`, 15_000);
  if (!data) return <div className="list-wait"><Bone w="100%" h={220} r={10} /></div>;
  return (
    <div className="tbl tbl-hold" role="table" aria-label="Top holders">
      <div className="tbl-h" role="row"><span>#</span><span>Wallet</span><span className="r">{c.symbol}</span><span className="r">Of supply</span></div>
      {data.map((h, i) => (
        <div className="tbl-r" role="row" key={h.address}>
          <span className="rank">{i + 1}</span>
          <span><Explorer kind="address" id={h.address}>{short(h.address, 6, 4)}</Explorer>{h.tag && <span className="tag">{TAGS[h.tag] ?? h.tag}</span>}</span>
          <span className="r">{tokens(h.balance)}</span>
          <span className="r sup"><i style={{ transform: `scaleX(${Math.min(1, h.share / 100)})` }} />{h.share.toFixed(2)}%</span>
        </div>
      ))}
    </div>
  );
}

function ShoutTab({ c, onBuy }: { c: Coin; onBuy: (id: Hex) => void }) {
  const { data } = useApi<{ posts: ShoutPost[] }>(`/shout?coin=${c.address}&limit=30`, 10_000);
  const refPct = affPct(c.platformBps, c.refBps);
  return (
    <div className="shouttab">
      <Compose coin={c.address} symbol={c.symbol} refPct={refPct} />
      {!data ? <Bone w="100%" h={120} r={10} /> : data.posts.length === 0 ? <p className="empty">No posts about {c.symbol} yet.</p> : <ul className="posts">{data.posts.map((s) => <Post key={s.id} s={s} withCoin={false} onBuy={onBuy} />)}</ul>}
    </div>
  );
}

/** The fee split right now, with what is waiting to be claimed. Fee and burn are fixed at launch; the affiliate part
 *  is the creator's own to open and close, out of the creator side. */
function Split({ c, detail }: { c: Coin; detail: CoinDetail }) {
  const parts = useMemo(() => feeParts(c), [c]);
  const rows: [string, string, number][] = [["c", "Creator", parts.creator], ["t", `Team (${parts.seats})`, parts.team], ["b", "Burned", parts.burn], ["l", "Affiliate", parts.link], ["h", "HEXTRACE", parts.house]];
  // What the creator side has not taken out: still in the pool contract, plus (team coins) what the team contract
  // has already booked to each wallet and that wallet has not claimed.
  const waiting = useMemo(() => {
    if (detail.unclaimed.creatorFees === null) return null;
    let w = BigInt(detail.unclaimed.creatorFees);
    if (detail.team.shared) for (const m of [...detail.team.wallets, ...detail.team.former]) w += BigInt(m.earned) - BigInt(m.claimed);
    return w.toString();
  }, [detail]);
  return (
    <section className="split card" aria-label="Where the fee goes">
      <header><h2>Where the fee goes</h2><span className="note">{c.burnBps > 0 ? "Fee and burn never change" : "The fee never changes"}</span></header>
      <div className="split-body">
        <Ring parts={parts} label={`Where the ${c.name} fee goes`}><b>{bpsPct(c.taxBps)}%</b><span>fee</span></Ring>
        {c.taxBps === 0 ? <p className="note">Trades of this coin pay no fee to anyone.</p> : (
          <ul className="split-list">
            {rows.filter((r) => r[2] > 0.05).map(([k, name, v]) => <li key={k} className={`k-${k}`}><span>{name}</span><b>{+v.toFixed(1)}%</b></li>)}
            {parts.link > 0.05 && <li className="split-foot">The affiliate part is paid only when somebody brought the trader. Otherwise it stays with the creator side.</li>}
          </ul>
        )}
      </div>
      {waiting !== null && c.taxBps > 0 && <p className="split-wait">Not taken out yet by the creator side: <b>{amount(units(waiting, c.quoteDecimals))} {pairName(c.quoteSymbol)}</b></p>}
    </section>
  );
}
