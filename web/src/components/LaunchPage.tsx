"use client";
// Launch a coin. Left: the form, in the order people think about a coin. Right: the coin as it will look on the
// board, and where every fee will go. The ring and the bar glide as the numbers change.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { getAddress, isAddress, type Hex } from "viem";
import { refresh, useApi } from "@/lib/api";
import { amount, pairName, short, units, usd } from "@/lib/format";
import { allPairs } from "@/lib/pairs";
import { bytes, DEFAULT_DRAFT, draftIssues, draftMaxAffiliate, FEE_CHOICES, feeTrail, firstBuyOf, MAX_NAME_BYTES, MAX_SYMBOL_BYTES, MAX_TEAM, type LaunchDraft, type LaunchIssue } from "@/lib/shared/launch";
import { DEFAULT_AFFILIATE, MIN_AFFILIATE_PCT, type AffiliateIssue } from "@/lib/shared/affiliate";
import { MAX_DESCRIPTION } from "@/lib/shared/profile";
import { AFF_SAY, AffiliateFields, stopsText } from "./Affiliate";
import { Ico, PairLogo, Pick, Ring, TrailBar, type Parts } from "./ui";
import { drawHexArt, useLaunch } from "./use-launch";
import { useWallet } from "./wallet";

type Terms = {
  /** HEXTRACE's share of the fee for a coin launched right now, and a raise that has been announced. */
  platformShareBps: number;
  scheduled: { bps: number; effectiveAt: string } | null;
  paused: boolean;
  launch: { startUsd: number; firstBuyUsd: number; milestoneUsd: number };
  quotes: { quote: Hex; symbol: string; enabled: boolean; startMcap: string; maxFirstBuy: string; decimals: number; usd: number }[];
};

/** "Jan 3, 14:05" in the reader's own time. */
const startsAt = (at: string) => new Date(Number(at) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const SAY: Record<LaunchIssue, string> = {
  name: "Give your coin a name",
  nameLong: "The name is too long",
  symbol: "Give your coin a ticker",
  symbolLong: "The ticker is too long",
  description: `The description is over ${MAX_DESCRIPTION} characters`,
  fee: "Pick a fee",
  parts: "The burn part is over 100%",
  ...AFF_SAY,
  partsNoFee: "With no fee there is nothing to burn or offer",
  team: `At most ${MAX_TEAM} team wallets`,
  teamWallet: "One team wallet is not a valid address",
  teamTwice: "A team wallet is listed twice",
  teamSelf: "Your own wallet is already the lead: take it off the team list",
  teamPart: "Every team wallet needs a part above 0%",
  teamTotal: "The team's parts add up to more than 100%",
  firstBuy: "The first buy is not a valid amount",
  firstBuyMax: "The first buy is above the limit",
};
const CATS = [["meme", "Meme"], ["ai", "AI"], ["defi", "DeFi"], ["other", "Other"]] as const;

export function LaunchPage() {
  const w = useWallet();
  const router = useRouter();
  const terms = useApi<Terms>("/terms", 30_000).data;
  const [d, setD] = useState<LaunchDraft>(DEFAULT_DRAFT);
  const [file, setFile] = useState<File | null>(null);
  const [art, setArt] = useState<string | null>(null);
  const [links, setLinks] = useState(false);
  const [tried, setTried] = useState(false);
  const pickFile = useRef<HTMLInputElement>(null);
  const l = useLaunch();
  const set = (p: Partial<LaunchDraft>) => setD((x) => ({ ...x, ...p }));

  const pairs = useMemo(() => allPairs(w.d.usdc), [w.d.usdc]);
  const pair = pairs.find((p) => p.address.toLowerCase() === d.quote.toLowerCase()) ?? pairs[0]!;
  const q = terms?.quotes.find((x) => x.quote.toLowerCase() === d.quote.toLowerCase());
  const maxFirst = q ? BigInt(q.maxFirstBuy) : null;
  const first = firstBuyOf(d);
  // the market cap right after the first buy: a target has to be above that, or the offer would end inside the launch
  const start = q ? BigInt(q.startMcap) : null;
  const opening = start ? (start + (first ?? 0n)) ** 2n / start : null;
  const issues = draftIssues(d, maxFirst, w.address, opening);
  const has = (...k: LaunchIssue[]) => tried && k.some((x) => issues.includes(x));
  const maxAff = draftMaxAffiliate(d);
  const sym = pairName(pair.symbol);

  // the picture: the chosen file, or one drawn from the name (a different one for every coin)
  useEffect(() => {
    if (file) {
      const url = URL.createObjectURL(file);
      setArt(url);
      return () => URL.revokeObjectURL(url);
    }
    const t = setTimeout(() => setArt(drawHexArt(`${d.name}${d.symbol}`, 256).toDataURL("image/png")), 120);
    return () => clearTimeout(t);
  }, [file, d.name, d.symbol]);

  const share = terms?.platformShareBps ?? 0;
  const trail = feeTrail(d, share);
  const parts: Parts = { creator: trail.lead, team: trail.team.reduce((a, s) => a + s.pct, 0), burn: trail.burn, link: trail.referrer, house: trail.platform, seats: d.team.length };
  const teamTotal = d.team.reduce((a, s) => a + (Number.isFinite(s.pct) ? s.pct : 0), 0);
  const noFee = d.feePct === 0;

  function chooseFee(f: (typeof FEE_CHOICES)[number]) {
    set(f === 0 ? { feePct: f, burnPct: 0, affiliate: null, team: [] } : { feePct: f });
  }
  /** Burn comes first: the affiliate part only gets what the burn leaves. */
  function burn(burnPct: number) {
    const room = draftMaxAffiliate({ feePct: d.feePct, burnPct });
    set({ burnPct, affiliate: d.affiliate && room >= MIN_AFFILIATE_PCT ? { ...d.affiliate, pct: Math.min(d.affiliate.pct, room) } : null });
  }
  function onFile(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type) || f.size > 4_000_000) return setFile(null);
    setFile(f);
  }
  const seat = (i: number, p: Partial<{ wallet: string; pct: number }>) => set({ team: d.team.map((s, j) => (j === i ? { ...s, ...p } : s)) });

  async function go() {
    if (!w.address) return w.openModal();
    setTried(true);
    if (issues.length || !terms || !q?.enabled || terms.paused) return;
    const team = d.team.map((s) => ({ ...s, wallet: isAddress(s.wallet.trim()) ? getAddress(s.wallet.trim()) : s.wallet }));
    const coin = await l.launch({ ...d, team }, file, share);
    if (!coin) refresh("/terms");
    else setTimeout(() => router.push(`/coin/${coin.toLowerCase()}`), 900);
  }
  const blocked = terms?.paused ? "Launching is paused right now" : q && !q.enabled ? `${sym} is not open as a pair yet` : tried && issues.length ? SAY[issues[0]!] : null;
  const label = !w.address ? "Connect a wallet to launch" : l.phase === "picture" ? "Saving the picture…" : l.phase === "details" ? "Saving the details…" : l.phase === "approve" ? `Approve ${sym} in your wallet` : l.phase === "sign" ? (l.step === "pending" ? "Waiting for X Layer…" : "Confirm the launch in your wallet") : l.phase === "done" ? "Your coin is live" : "Launch the coin";

  return (
    <div className="lp">
      <form className="lp-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <header className="lp-top">
          <h1 className="h-page">Write your coin</h1>
          <p className="sub">One transaction. The coin trades the moment it lands{terms && share === 0 ? ", and HEXTRACE takes nothing from its fee" : ""}.</p>
        </header>

        <section className="lp-card card">
          <h2><b>1</b>The coin</h2>
          <div className="lp-coin">
            <button type="button" className="lp-pic" onClick={() => pickFile.current?.click()} aria-label="Choose a picture">
              {art && <img src={art} alt="" />}
              <span><Ico n="image" />{file ? "Change" : "Add picture"}</span>
            </button>
            <input ref={pickFile} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => onFile(e.target.files?.[0])} />
            <div className="lp-fields">
              <label className={`fld${has("name", "nameLong") ? " bad" : ""}`}><span>Name<em>{bytes(d.name)}/{MAX_NAME_BYTES}</em></span><input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Hex Cat" autoComplete="off" /></label>
              <label className={`fld fld-sym${has("symbol", "symbolLong") ? " bad" : ""}`}><span>Ticker<em>{bytes(d.symbol)}/{MAX_SYMBOL_BYTES}</em></span><input value={d.symbol} onChange={(e) => set({ symbol: e.target.value.toUpperCase().replace(/\s/g, "") })} placeholder="HCAT" autoComplete="off" spellCheck={false} /></label>
            </div>
          </div>
          <label className={`fld${has("description") ? " bad" : ""}`}><span>What is it about<em>{d.description.length}/{MAX_DESCRIPTION}</em></span><textarea rows={2} value={d.description} onChange={(e) => set({ description: e.target.value })} placeholder="One or two honest lines." /></label>
          <div className="lp-row">
            <div className="seg" role="group" aria-label="Kind of coin">
              {CATS.map(([k, n]) => <button key={k} type="button" aria-pressed={d.category === k} onClick={() => set({ category: k })}>{n}</button>)}
            </div>
            <button type="button" className="lp-more" aria-expanded={links} onClick={() => setLinks((v) => !v)}><Ico n="link" />{links ? "Hide links" : "Add links"}</button>
          </div>
          {links && (
            <div className="lp-links">
              {(["website", "x", "telegram"] as const).map((k) => (
                <label className="fld" key={k}><span>{k === "x" ? "X" : k === "website" ? "Website" : "Telegram"}</span><input value={d.links[k] ?? ""} onChange={(e) => set({ links: { ...d.links, [k]: e.target.value } })} placeholder={k === "website" ? "https://" : k === "x" ? "https://x.com/…" : "https://t.me/…"} inputMode="url" autoComplete="off" spellCheck={false} /></label>
              ))}
            </div>
          )}
        </section>

        <section className="lp-card card">
          <h2><b>2</b>Priced in</h2>
          <div className="lp-row lp-pair">
            <Pick wide value={pair.address} onChange={(v) => set({ quote: v, firstBuy: "0", affiliate: d.affiliate && { ...d.affiliate, target: "" } })} options={pairs.map((p) => { const t = terms?.quotes.find((x) => x.quote.toLowerCase() === p.address.toLowerCase()); return { value: p.address, label: p.label, note: t && !t.enabled ? "not open yet" : p.name, icon: <PairLogo symbol={p.symbol} size={20} />, disabled: !!terms && !t?.enabled }; })} />
            <dl className="lp-facts">
              <div><dt>Starts at</dt><dd>{q ? <>{amount(units(q.startMcap, q.decimals))} {sym}<em>{usd(units(q.startMcap, q.decimals) * q.usd)}</em></> : "–"}</dd></div>
              <div><dt>Milestone</dt><dd>{terms ? <>{usd(terms.launch.milestoneUsd)}<em>a badge, nothing moves</em></> : "–"}</dd></div>
            </dl>
          </div>
          <p className="note">Buyers pay in {sym} and every fee is paid in {sym}. {pair.kind === "stock" ? "A stock token moves with its share price, so the coin's dollar value moves with it too." : pair.kind === "stable" ? "A dollar pair keeps the coin's numbers easy to read." : "OKB is what most X Layer wallets already hold."}</p>
        </section>

        <section className="lp-card card">
          <h2><b>3</b>Fee per trade</h2>
          <div className="lp-fee" role="group" aria-label="Fee per trade">
            {FEE_CHOICES.map((f) => <button key={f} type="button" aria-pressed={d.feePct === f} onClick={() => chooseFee(f)}>{f === 0 ? "None" : `${f}%`}</button>)}
          </div>
          <p className="note">{noFee ? "No fee: nobody earns from trades of this coin, you included. It cannot be added later." : `Every buy and sell pays ${d.feePct}%. It can never be raised. HEXTRACE keeps ${share / 100}% of it.`}</p>
          {terms?.scheduled && !noFee && <p className="note">Coins launched from {startsAt(terms.scheduled.effectiveAt)} on give HEXTRACE {terms.scheduled.bps / 100}% of their fee. A coin you launch before then never does.</p>}
        </section>

        <section className={`lp-card card${noFee ? " off" : ""}`} aria-disabled={noFee}>
          <h2><b>4</b>Who gets paid</h2>
          <div className={`lp-slide k-b${has("parts", "partsNoFee") ? " bad" : ""}`}>
            <label htmlFor="burn"><span>Burn share</span><b>{d.burnPct}%</b></label>
            <input id="burn" type="range" min={0} max={100} step={5} value={d.burnPct} disabled={noFee} onChange={(e) => burn(Number(e.target.value))} style={{ "--v": `${d.burnPct}%` } as React.CSSProperties} />
            <p className="note">This part of the fee buys the coin back from the market and burns it.</p>
          </div>
          <div className="lp-aff">
            <button type="button" className="lp-switch" role="switch" aria-checked={!!d.affiliate} disabled={noFee || maxAff < MIN_AFFILIATE_PCT} onClick={() => set({ affiliate: d.affiliate ? null : { ...DEFAULT_AFFILIATE, pct: Math.min(DEFAULT_AFFILIATE.pct, maxAff) } })}>
              <i aria-hidden="true" /><span><b>Open affiliate from the start</b><em>Pay people for the traders their links bring. You can also open it later, change it or close it, whenever you want.</em></span>
            </button>
            {d.affiliate && (
              <div className="lp-aff-in">
                <AffiliateFields v={d.affiliate} set={(p) => setD((x) => ({ ...x, affiliate: x.affiliate && { pct: p.pct ?? x.affiliate.pct, hours: p.hours ?? x.affiliate.hours, target: p.target ?? x.affiliate.target } }))} max={maxAff} asset={{ address: pair.address, symbol: pair.symbol, decimals: pair.decimals, usd: q?.usd ?? 0 }} mcap={opening} capSay="starts at" feePct={d.feePct} issues={tried || d.affiliate.target ? issues.filter((x): x is AffiliateIssue => x in AFF_SAY) : []} />
                <p className="note">Open {stopsText(d.affiliate.hours * 3600, Number(d.affiliate.target) || 0, sym)}. On trades nobody brought, this part stays with you.</p>
              </div>
            )}
          </div>
          <div className={`lp-team${has("team", "teamWallet", "teamTwice", "teamSelf", "teamPart", "teamTotal") ? " bad" : ""}`}>
            <div className="lp-team-top"><span>Team wallets <em>{d.team.length}/{MAX_TEAM}</em></span><span className="note">You keep <b>{Math.max(0, 100 - teamTotal)}%</b> of the creator side</span></div>
            {d.team.map((s, i) => (
              <div className="lp-seat" key={i}>
                <input value={s.wallet} onChange={(e) => seat(i, { wallet: e.target.value })} placeholder="0x… wallet" aria-label={`Team wallet ${i + 1}`} autoComplete="off" spellCheck={false} />
                <label><input value={Number.isFinite(s.pct) && s.pct > 0 ? s.pct : ""} onChange={(e) => seat(i, { pct: Math.min(100, Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, "")) || 0))) })} inputMode="numeric" placeholder="0" aria-label={`Part of team wallet ${i + 1}`} /><i>%</i></label>
                <button type="button" aria-label="Remove this wallet" onClick={() => set({ team: d.team.filter((_, j) => j !== i) })}><Ico n="x" /></button>
              </div>
            ))}
            {d.team.length < MAX_TEAM && <button type="button" className="lp-add" disabled={noFee} onClick={() => set({ team: [...d.team, { wallet: "", pct: 10 }] })}><Ico n="plus" />Add a team wallet</button>}
            {d.team.length > 0 && <p className="note">Each wallet has to accept its seat first. Until it does, its part stays with you.</p>}
          </div>
        </section>

        <section className="lp-card card">
          <h2><b>5</b>The first minutes</h2>
          <div className="lp-row lp-first">
            <label className={`fld${has("firstBuy", "firstBuyMax") ? " bad" : ""}`}>
              <span>Buy in first<em>{maxFirst !== null ? `up to ${amount(units(maxFirst, pair.decimals))} ${sym}` : ""}</em></span>
              <span className="fld-in"><input value={d.firstBuy === "0" ? "" : d.firstBuy} onChange={(e) => { if (/^\d*[.,]?\d*$/.test(e.target.value)) set({ firstBuy: e.target.value.replace(",", ".") || "0" }); }} inputMode="decimal" placeholder="0" autoComplete="off" /><i>{sym}</i>{maxFirst !== null && <button type="button" onClick={() => set({ firstBuy: String(units(maxFirst, pair.decimals)) })}>Max</button>}</span>
            </label>
            <button type="button" className="lp-switch" role="switch" aria-checked={d.antiSnipe} onClick={() => set({ antiSnipe: !d.antiSnipe })}>
              <i aria-hidden="true" /><span><b>Slow start</b><em>For the first 2 minutes one buy can take at most 1% of the supply.</em></span>
            </button>
          </div>
          <p className="note">Your first buy happens inside the launch transaction, before anyone else can trade.{first && first > 0n && q ? ` It costs ${amount(units(first, pair.decimals))} ${sym} (${usd(units(first, pair.decimals) * q.usd)}).` : ""}</p>
        </section>
      </form>

      <aside className="lp-side">
        <p className="lp-side-cap">How it will look</p>
        <article className="coin lp-preview">
          <div className="coin-art">
            <span className="coin-pic">{art ? <img className="art" src={art} alt="" /> : null}</span>
            <span className="coin-tab hi"><PairLogo symbol={pair.symbol} size={17} />{sym}</span>
            <span className="coin-tab lo"><small>MC</small><b data-mc>{q ? usd(units(q.startMcap, q.decimals) * q.usd) : "–"}</b></span>
          </div>
          <div className="coin-body">
            <div className="coin-id">
              <div className="coin-head"><h3>{d.name || "Your coin"}</h3><span className="sym">{d.symbol || "TICKER"}</span></div>
              <p className="coin-desc">{d.description || "What it is about shows here."}</p>
            </div>
            <div className="coin-box">
              <dl className="coin-stats">
                <div><dt>24h</dt><dd>new</dd></div>
                <div><dt>Volume</dt><dd>$0</dd></div>
                <div><dt>Holders</dt><dd>{first && first > 0n ? 1 : 0}</dd></div>
              </dl>
              <TrailBar feeBps={d.feePct * 100} parts={parts} />
            </div>
          </div>
        </article>

        <section className="lp-trail card">
          <header><h2>Where each fee will go</h2><span className="note">Fee and burn lock at launch</span></header>
          <div className="lp-trail-body">
            <Ring parts={noFee ? { creator: 0, team: 0, burn: 0, link: 0, house: 0 } : parts} label="Where each fee will go"><b>{noFee ? "0" : d.feePct}%</b><span>fee</span></Ring>
            {noFee ? <p className="note">Nothing is taken from trades.</p> : (
              <ul className="split-list">
                <li className="k-c"><span>You{w.address ? ` (${short(w.address, 4, 4)})` : ""}</span><b>{+parts.creator.toFixed(1)}%</b></li>
                {trail.team.map((s, i) => <li className="k-t" key={i}><span>{isAddress(s.wallet.trim()) ? short(s.wallet.trim(), 6, 4) : `Team wallet ${i + 1}`}</span><b>{+s.pct.toFixed(1)}%</b></li>)}
                {parts.burn > 0 && <li className="k-b"><span>Bought back and burned</span><b>{+parts.burn.toFixed(1)}%</b></li>}
                {parts.link > 0 && <li className="k-l"><span>Affiliate, when they brought the trader</span><b>{+parts.link.toFixed(1)}%</b></li>}
                {parts.house > 0 && <li className="k-h"><span>HEXTRACE</span><b>{+parts.house.toFixed(1)}%</b></li>}
              </ul>
            )}
          </div>
          {!noFee && <p className="lp-eg">On a 1 {sym} trade the fee is {amount(d.feePct / 100)} {sym}: {amount((d.feePct / 100) * (parts.creator / 100))} to you{parts.team > 0 ? `, ${amount((d.feePct / 100) * (parts.team / 100))} to the team` : ""}{parts.burn > 0 ? `, ${amount((d.feePct / 100) * (parts.burn / 100))} burned` : ""}{parts.link > 0 ? `, ${amount((d.feePct / 100) * (parts.link / 100))} to the affiliate` : ""}{parts.house > 0 ? `, ${amount((d.feePct / 100) * (parts.house / 100))} to HEXTRACE` : ""}.</p>}
        </section>

        <div className="lp-go">
          <button type="button" className={`btn btn-gold btn-wide${l.phase === "done" ? " done" : ""}`} disabled={l.busy || l.phase === "done" || (!!w.address && !!blocked)} onClick={() => void go()}>
            {l.busy && <i className="spin" />}{l.phase === "done" && <Ico n="check" />}{label}
          </button>
          <p className={`note${blocked ? " warn" : ""}`}>{blocked ?? `You pay the network fee${first && first > 0n ? " and your first buy" : ""}. Nothing else.`}</p>
        </div>
      </aside>
    </div>
  );
}
