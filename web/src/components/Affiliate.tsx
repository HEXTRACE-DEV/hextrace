"use client";
// The affiliate offer of a coin: what it pays and what ends it, the visitor's own link, and the creator's controls.
// The rules live in the contract: whoever first brings a wallet is paid on every trade it makes in this coin, for as
// long as the offer is open. The creator opens, changes and closes it whenever they want.
import { useState } from "react";
import type { Hex } from "viem";
import { chainNow, useApi, useNow } from "@/lib/api";
import { ago, amount, left, pairName, round, short, units, usd } from "@/lib/format";
import { affiliateIssues, affiliateTerms, approveAffiliateCall, closeAffiliateCall, DEFAULT_AFFILIATE, dropProposalCall, lowerAffiliateCall, MAX_AFFILIATE_HOURS, maxAffiliatePct, MIN_AFFILIATE_PCT, openAffiliateCall, targetAt, type AffiliateDraft, type AffiliateIssue } from "@/lib/shared/affiliate";
import type { Call } from "@/lib/shared/launch";
import { referralLink } from "@/lib/shared/referral";
import { affPct, type AffiliateChange, type AffiliateView, type Coin } from "@/lib/types";
import { Explorer, useSite } from "./Shell";
import { Copy, Ico } from "./ui";
import { useTx, useWallet } from "./wallet";

const HOURS: [number, string][] = [[0, "No limit"], [1, "1h"], [3, "3h"], [24, "24h"], [168, "7d"]];
const TIMES = [2, 5, 10];
export const AFF_SAY: Record<AffiliateIssue, string> = {
  affPct: `The affiliate part is between ${MIN_AFFILIATE_PCT}% and what the burn leaves`,
  affHours: "The time limit is in whole hours, up to a year",
  affTarget: "The market cap target is not a valid number",
  affTargetLow: "The market cap target has to be above the market cap now",
};

type Asset = { address: string; symbol: string; decimals: number; usd: number };
/** A form that may leave a running stop as it is (`keepTime`, `keepTarget`). */
export type AffiliateForm = AffiliateDraft & { keepTime?: boolean; keepTarget?: boolean };
const plain = (f: AffiliateForm): AffiliateDraft => ({ pct: f.pct, hours: f.keepTime ? 0 : f.hours, target: f.keepTarget ? "" : f.target });

/** Percent, time limit and market-cap target. Used by the launch form and by the coin page. */
export function AffiliateFields({ v, set, max, asset, mcap, feePct, capSay = "now", keep, issues }: { v: AffiliateForm; set: (p: Partial<AffiliateForm>) => void; max: number; asset: Asset; mcap: bigint | null; feePct: number; capSay?: string; keep?: { time?: string; target?: string }; issues: AffiliateIssue[] }) {
  const [ownHours, setOwnHours] = useState("");
  const [times, setTimes] = useState(0);
  const sym = pairName(asset.symbol);
  const pct = Math.min(v.pct, max);
  const aim = Number(v.target);
  return (
    <div className="aff-fields">
      <div className={`lp-slide k-l${issues.includes("affPct") ? " bad" : ""}`}>
        <label htmlFor="aff-pct"><span>Affiliate part</span><b>{pct}% of the fee</b></label>
        <input id="aff-pct" type="range" min={MIN_AFFILIATE_PCT} max={max} step={5} value={pct} onChange={(e) => set({ pct: Number(e.target.value) })} style={{ "--v": `${((pct - MIN_AFFILIATE_PCT) / Math.max(1, max - MIN_AFFILIATE_PCT)) * 100}%` } as React.CSSProperties} />
        <p className="note">That is {+((feePct * pct) / 100).toFixed(3)}% of every trade they bring, taken from the creator side. Traders pay nothing extra.</p>
      </div>

      <div className={`aff-stop${issues.includes("affHours") ? " bad" : ""}`} role="group" aria-label="Time limit">
        <span className="aff-cap">Closes by itself after</span>
        <div className="aff-chips">
          {keep?.time && <button type="button" aria-pressed={!!v.keepTime} onClick={() => { setOwnHours(""); set({ keepTime: true }); }}>{keep.time}</button>}
          {HOURS.map(([h, label]) => <button key={h} type="button" aria-pressed={!v.keepTime && !ownHours && v.hours === h} onClick={() => { setOwnHours(""); set({ hours: h, keepTime: false }); }}>{label}</button>)}
          <label className="aff-own"><input value={ownHours} onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, 4); setOwnHours(t); set({ hours: Math.min(MAX_AFFILIATE_HOURS, Number(t) || 0), keepTime: false }); }} inputMode="numeric" placeholder="other" aria-label="Time limit in hours" /><i>h</i></label>
        </div>
      </div>

      <div className={`aff-stop${issues.includes("affTarget") || issues.includes("affTargetLow") ? " bad" : ""}`} role="group" aria-label="Market cap target">
        <span className="aff-cap">Or when the market cap reaches{mcap !== null && <em>{capSay} {round(units(mcap, asset.decimals))} {sym}</em>}</span>
        <div className="aff-chips">
          {keep?.target && <button type="button" aria-pressed={!!v.keepTarget} onClick={() => { setTimes(0); set({ keepTarget: true, target: "" }); }}>{keep.target}</button>}
          <button type="button" aria-pressed={!v.keepTarget && !v.target} onClick={() => { setTimes(0); set({ target: "", keepTarget: false }); }}>No target</button>
          {mcap !== null && TIMES.map((n) => <button key={n} type="button" aria-pressed={!v.keepTarget && times === n && !!v.target} onClick={() => { setTimes(n); set({ target: targetAt(mcap, n, asset.address), keepTarget: false }); }}>{n}×</button>)}
          <label className="aff-own aff-own-w"><input value={v.keepTarget ? "" : v.target} onChange={(e) => { const t = e.target.value.replace(",", "."); if (/^\d*\.?\d*$/.test(t)) { setTimes(0); set({ target: t, keepTarget: false }); } }} inputMode="decimal" placeholder="other" aria-label={`Market cap target in ${sym}`} /><i>{sym}</i></label>
        </div>
        {!v.keepTarget && aim > 0 && <p className="note">{round(aim)} {sym} is about {usd(aim * asset.usd)}.</p>}
      </div>
    </div>
  );
}

const span = (seconds: number) => (seconds % 86_400 === 0 ? `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}` : seconds % 3600 === 0 ? `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}` : left(seconds));
/** "for 3 hours or until the market cap reaches 70 OKB, whichever comes first" */
export function stopsText(duration: number, target: number, symbol: string): string {
  const cap = `the market cap reaches ${round(target)} ${symbol}`;
  return duration && target ? `for ${span(duration)} or until ${cap}, whichever comes first` : duration ? `for ${span(duration)}` : target ? `until ${cap}` : "until the creator closes it";
}

/** The coin page's card: status for everybody, a link for those who share, controls for the creator and the team. */
export function AffiliateCard({ c }: { c: Coin }) {
  const w = useWallet();
  const { origin } = useSite();
  const tx = useTx();
  const now = useNow();
  const { data } = useApi<AffiliateView>(`/coins/${c.address}/affiliate`, 6000);
  const [form, setForm] = useState<AffiliateForm | null>(null);
  const [log, setLog] = useState(false);
  const [agreed, setAgreed] = useState(""); // the round this wallet just agreed to: the next reading confirms it
  const sym = pairName(c.quoteSymbol);
  const a = data ?? c.affiliate;
  const endsAt = Number(a.endsAt), aim = BigInt(a.mcapTarget);
  const open = a.open && (endsAt === 0 || now < endsAt); // the clock closes it before the next reading does

  if (c.taxBps === 0) return <section className="aff card"><header><h2>Affiliate</h2></header><p className="note">Trades of {c.symbol} pay no fee, so there is nothing to share with the people who bring traders.</p></section>;

  const me = w.address?.toLowerCase();
  const lead = !!me && me === c.creator.toLowerCase();
  const seat = !!me && c.team.some((s) => s.accepted && s.wallet.toLowerCase() === me);
  const voters = c.team.filter((s) => s.accepted);
  const max = maxAffiliatePct(c);
  const mcap = BigInt(c.mcap);
  const asset: Asset = { address: c.quote, symbol: c.quoteSymbol, decimals: c.quoteDecimals, usd: c.quoteUsd };
  const inQuote = (raw: bigint | string) => `${amount(units(raw, c.quoteDecimals))} ${sym}`;
  const goal = `${round(units(aim, c.quoteDecimals))} ${sym}`;
  const p = data?.proposal ?? null;
  const waitingFor = p ? voters.filter((s) => !p.approvals.some((x) => x.toLowerCase() === s.wallet.toLowerCase()) && !(agreed === p.round && s.wallet.toLowerCase() === me)) : [];
  const link = w.address ? referralLink(origin, c.address, w.address) : "";
  const send = (title: string, call: Call, ok: string) => tx.run(title, call, ok);

  // ---- the creator's form
  const issues = form ? affiliateIssues(plain(form), max, c.quote, mcap) : [];
  const sameTime = !!form && (form.keepTime || (endsAt === 0 && form.hours === 0));
  const sameAim = !!form && (form.keepTarget || (aim === 0n && form.target === ""));
  const was = Math.round(a.bps / 100);
  const lowerOnly = open && !!form && form.pct < was && sameTime && sameAim;
  const same = open && !!form && form.pct === was && sameTime && sameAim;
  const asks = !!form && c.shared && voters.length > 0 && !lowerOnly;

  async function submit() {
    if (!form || issues.length || same) return;
    const where = { hook: w.d.hook, split: w.d.split };
    let done;
    if (lowerOnly) done = await send(`Lower to ${form.pct}%`, lowerAffiliateCall(where, c.shared, c.address, form.pct * 100), `Affiliates now get ${form.pct}% of the fee`);
    else {
      const t = affiliateTerms(plain(form), c.quote);
      const terms = { ...t, duration: form.keepTime ? Math.max(60, endsAt - chainNow()) : t.duration, mcapTarget: form.keepTarget ? aim : t.mcapTarget };
      done = await send(asks ? "Ask the team" : open ? "Change the affiliate offer" : "Open the affiliate", openAffiliateCall(where, c.shared, c.address, terms), asks ? "The team can now agree" : `Open: ${form.pct}% of the fee`);
    }
    if (done) setForm(null);
  }

  return (
    <section className={`aff card${open ? " on" : ""}`} aria-label={`Affiliate offer of ${c.name}`}>
      <header><h2>Affiliate</h2><span className="aff-state"><i aria-hidden="true" />{open ? "Open" : "Closed"}</span></header>

      {open ? (
        <div className="aff-now" key="open">
          <p className="aff-big"><b>{affPct(c.platformBps, a.bps)}%</b><span>of the fee goes to whoever brought the trader<em>{+((c.taxBps * affPct(c.platformBps, a.bps)) / 10_000).toFixed(3)}% of each trade, in {sym}</em></span></p>
          {endsAt > 0 && <div className="aff-run"><span>Closes in</span><b>{left(endsAt - now)}</b><div className="meter"><i style={{ transform: `scaleX(${bar(endsAt - now, endsAt - Number(a.openedAt))})` }} /></div></div>}
          {aim > 0n && <div className="aff-run"><span>Closes at a market cap of</span><b>{goal}<em>{usd(units(aim, c.quoteDecimals) * c.quoteUsd)}</em></b><div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bar(Number(mcap), Number(aim)) * 100)} aria-label="Market cap on its way to the target"><i style={{ transform: `scaleX(${bar(Number(mcap), Number(aim))})` }} /></div></div>}
        </div>
      ) : (
        <p className="note aff-shut" key="shut">{data?.people ? "Links and posts pay nothing right now. People already brought stay with whoever brought them, and pay again if the creator reopens it." : `Links and posts about ${c.symbol} pay nothing right now. The creator can open this at any time.`}</p>
      )}

      {lead || seat ? null : open ? (
        <>
          {!w.address ? <button type="button" className="btn btn-line btn-sm" onClick={w.openModal}>Connect to get your link</button> : <Copy text={link} label="Copy your link"><span className="share-link">{link.replace(/^https?:\/\//, "")}</span></Copy>}
          <p className="note">Whoever buys through your link first counts as brought by you: you are paid on every buy and sell they make in {c.symbol} while this is open. The creator can change or close it at any time.</p>
        </>
      ) : null}

      {p && (lead || seat) && (
        <div className="aff-ask">
          <p><b>{Math.round(p.terms.bps / 100)}% of the fee</b> {stopsText(p.terms.duration, units(p.terms.mcapTarget, c.quoteDecimals), sym)}. The time starts when the whole team has agreed.</p>
          <p className="note">Waiting for {waitingFor.map((s) => short(s.wallet, 6, 4)).join(", ") || "the last confirmation"}</p>
          {seat && waitingFor.some((s) => s.wallet.toLowerCase() === me) && <button type="button" className="btn btn-gold btn-sm" disabled={tx.busy} onClick={() => void send("Agree to the affiliate offer", approveAffiliateCall(w.d.split, c.address, { bps: p.terms.bps, duration: p.terms.duration, mcapTarget: BigInt(p.terms.mcapTarget) }), "You agreed").then((r) => { if (r) setAgreed(p.round); })}>{tx.busy && <i className="spin" />}Agree</button>}
          {lead && <button type="button" className="btn btn-line btn-sm" disabled={tx.busy} onClick={() => void send("Withdraw the proposal", dropProposalCall(w.d.split, c.address), "Withdrawn")}>{tx.busy && <i className="spin" />}Withdraw</button>}
        </div>
      )}

      {lead && !form && (max < MIN_AFFILIATE_PCT ? <p className="note">This coin burns so much of its fee that there is nothing left to offer.</p> : (
        <div className="aff-act">
          <button type="button" className={`btn btn-sm ${open ? "btn-line" : "btn-gold"}`} disabled={tx.busy} onClick={() => setForm(open ? { pct: Math.min(was, max), hours: 0, target: "", keepTime: endsAt > 0, keepTarget: aim > 0n } : { ...DEFAULT_AFFILIATE, pct: Math.min(DEFAULT_AFFILIATE.pct, max) })}>{open ? "Change" : "Open affiliate"}</button>
          {open && <button type="button" className="btn btn-line btn-sm aff-close" disabled={tx.busy} onClick={() => void send("Close the affiliate", closeAffiliateCall({ hook: w.d.hook, split: w.d.split }, c.shared, c.address), "Closed. What people earned stays theirs")}>{tx.busy && <i className="spin" />}Close now</button>}
        </div>
      ))}
      {lead && form && (
        <form className="aff-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <AffiliateFields v={form} set={(x) => setForm((f) => f && { ...f, ...x })} max={max} asset={asset} mcap={mcap} feePct={c.taxBps / 100} issues={issues} keep={open ? { time: endsAt > 0 ? `As now, ${left(endsAt - now)}` : undefined, target: aim > 0n ? `As now, ${goal}` : undefined } : undefined} />
          <p className={`note${issues.length ? " warn" : ""}`}>{issues.length ? AFF_SAY[issues[0]!] : lowerOnly ? "Lowering takes effect at once and keeps the same end." : asks ? "Your team shares this fee, so every accepted wallet has to agree first. You can lower or close it on your own." : `Open ${stopsText(form.keepTime ? endsAt - now : form.hours * 3600, form.keepTarget ? units(aim, c.quoteDecimals) : Number(form.target) || 0, sym)}. You can change or close it at any time.`}</p>
          <div className="aff-act">
            <button type="submit" className="btn btn-gold btn-sm" disabled={tx.busy || issues.length > 0 || same}>{tx.busy && <i className="spin" />}{lowerOnly ? `Lower to ${form.pct}%` : asks ? "Ask the team" : open ? "Save the change" : "Open it"}</button>
            <button type="button" className="btn btn-line btn-sm" disabled={tx.busy} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      {data && (data.people > 0 || data.history.length > 0) && (
        <footer className="aff-foot">
          <span>{data.people} {data.people === 1 ? "person" : "people"} brought · {inQuote(data.earned)} paid</span>
          {data.history.length > 0 && <button type="button" aria-expanded={log} onClick={() => setLog((x) => !x)}>{log ? "Hide" : "Every change"}<Ico n="down" /></button>}
          {log && <ol>{data.history.map((h, i) => <Change key={`${h.timestamp}${h.kind}${i}`} h={h} sym={sym} decimals={c.quoteDecimals} now={now} />)}</ol>}
        </footer>
      )}
    </section>
  );
}

const bar = (v: number, of: number) => Math.min(1, Math.max(0.01, of > 0 ? v / of : 0));

function Change({ h, sym, decimals, now }: { h: AffiliateChange; sym: string; decimals: number; now: number }) {
  const what = h.kind === "OPENED" ? `Open at ${+(h.bps / 100).toFixed(2)}%, ${stopsText(h.endsAt === "0" ? 0 : Number(h.endsAt) - Number(h.timestamp), units(h.mcapTarget, decimals), sym)}` : h.kind === "LOWERED" ? `Lowered to ${+(h.bps / 100).toFixed(2)}%` : h.kind === "TARGET" ? "Closed: the market cap reached the target" : h.kind === "EXPIRED" ? "Closed: the time was up" : "Closed by the creator";
  const when = ago(h.timestamp, now);
  return <li><span>{what}</span>{h.txHash ? <Explorer kind="tx" id={h.txHash as Hex}>{when}</Explorer> : <em>{when}</em>}</li>;
}
