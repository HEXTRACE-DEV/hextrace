"use client";
// The living parts of the docs: the list of pages with its search, the fee calculator, and the figures that are read
// from the launcher contract instead of being written down (they can change, a page of text would not).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Ico, PairLogo, Ring, type Parts } from "@/components/ui";
import { useWallet } from "@/components/wallet";
import { useApi } from "@/lib/api";
import { pairName, round, units, usd } from "@/lib/format";
import { allPairs } from "@/lib/pairs";
import { DEFAULT_AFFILIATE, MIN_AFFILIATE_PCT } from "@/lib/shared/affiliate";
import { draftMaxAffiliate, FEE_CHOICES, feeTrail, type FeePct } from "@/lib/shared/launch";

type Terms = {
  platformShareBps: number;
  scheduled: { bps: number; effectiveAt: string } | null;
  quotes: { quote: string; enabled: boolean; startMcap: string; maxFirstBuy: string; decimals: number; usd: number }[];
};
const useTerms = () => useApi<Terms>("/terms", 60_000).data;

// ------------------------------------------------------------------ pages and search

export type DocEntry = { slug: string; group: string; title: string; heads: { id: string; title: string }[] };
const hrefOf = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export function DocsNav({ pages }: { pages: DocEntry[] }) {
  const path = usePathname();
  const [find, setFind] = useState("");
  const [open, setOpen] = useState(false); // phones: the list folds away under one button
  useEffect(() => { setOpen(false); setFind(""); }, [path]);
  const here = pages.find((p) => hrefOf(p.slug) === path);
  const q = find.trim().toLowerCase();
  const hits = useMemo(() => (q ? pages.flatMap((p) => {
    const heads = p.heads.filter((h) => h.title.toLowerCase().includes(q));
    return p.title.toLowerCase().includes(q) || heads.length ? [{ p, heads }] : [];
  }) : []), [pages, q]);
  const groups = [...new Set(pages.map((p) => p.group))];
  return (
    <aside className="dx-side" data-open={open ? "" : undefined}>
      <button type="button" className="dx-toggle" aria-expanded={open} aria-controls="dx-list" onClick={() => setOpen((o) => !o)}><Ico n="rows" /><span>{here?.title ?? "Docs"}</span><Ico n="down" /></button>
      <div className="dx-list" id="dx-list">
        <label className="dx-find"><Ico n="search" /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find in the docs" aria-label="Find in the docs" autoComplete="off" spellCheck={false} /></label>
        <nav aria-label="Docs">
          {q ? (hits.length === 0 ? <p className="note">Nothing found for “{find.trim()}”.</p> : (
            <ul>
              {hits.map(({ p, heads }) => (
                <li key={p.slug}>
                  <Link href={hrefOf(p.slug)}>{p.title}</Link>
                  {heads.map((h) => <Link className="dx-sub" key={h.id} href={`${hrefOf(p.slug)}#${h.id}`}>{h.title}</Link>)}
                </li>
              ))}
            </ul>
          )) : groups.map((g) => (
            <div key={g}>
              <h2>{g}</h2>
              <ul>{pages.filter((p) => p.group === g).map((p) => <li key={p.slug}><Link href={hrefOf(p.slug)} aria-current={hrefOf(p.slug) === path ? "page" : undefined}>{p.title}</Link></li>)}</ul>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}

/** "On this page", with the part being read marked. Wide screens only. */
export function OnThisPage({ heads }: { heads: { id: string; title: string }[] }) {
  const [at, setAt] = useState<string | undefined>(heads[0]?.id);
  useEffect(() => {
    const read = () => {
      let now: string | undefined = heads[0]?.id;
      for (const h of heads) if ((document.getElementById(h.id)?.getBoundingClientRect().top ?? Infinity) < 150) now = h.id;
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) now = heads.at(-1)?.id;
      setAt(now);
    };
    read();
    addEventListener("scroll", read, { passive: true });
    return () => removeEventListener("scroll", read);
  }, [heads]);
  return (
    <aside className="dx-toc" aria-label="On this page">
      <h2>On this page</h2>
      <ul>{heads.map((h) => <li key={h.id}><a href={`#${h.id}`} aria-current={at === h.id ? "true" : undefined}>{h.title}</a></li>)}</ul>
    </aside>
  );
}

// ------------------------------------------------------------------ figures read from the chain

const when = (at: string) => new Date(Number(at) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** HEXTRACE's own share of a coin's fee, as the launcher answers it right now. */
export function ShareNow() {
  const t = useTerms();
  return (
    <p className="dx-live">
      <i aria-hidden="true" />
      <span>{t ? <>A coin launched right now gives HEXTRACE <b>{t.platformShareBps / 100}%</b> of its fee.{t.scheduled ? <> Announced: <b>{t.scheduled.bps / 100}%</b> for coins launched from {when(t.scheduled.effectiveAt)} on.</> : " No change is announced."}</> : "Reading the launcher contract…"}</span>
    </p>
  );
}

export function PairTable() {
  const w = useWallet();
  const t = useTerms();
  return (
    <div className="dx-table" tabIndex={0} role="region" aria-label="Pairs">
      <table>
        <thead><tr><th>Priced in</th><th>A coin starts at</th><th>Largest first buy</th></tr></thead>
        <tbody>
          {allPairs(w.d.usdc).map((p) => {
            const q = t?.quotes.find((x) => x.quote.toLowerCase() === p.address.toLowerCase());
            const say = (raw: string) => <>{round(units(raw, p.decimals))} {pairName(p.symbol)} <em>{usd(units(raw, p.decimals) * (q?.usd ?? 0))}</em></>;
            return (
              <tr key={p.address}>
                <td><span className="dx-pair"><PairLogo symbol={p.symbol} size={22} /><b>{p.label}</b>{p.name !== p.label && <em>{p.name}</em>}</span></td>
                {!t ? <td colSpan={2}>…</td> : !q?.enabled ? <td colSpan={2}>Not open for new coins</td> : <><td>{say(q.startMcap)}</td><td>{say(q.maxFirstBuy)}</td></>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ fee calculator

/** 0.3, not 0.3000; a very small part keeps two meaningful digits. */
const okb = (n: number) => (n > 0 && n < 0.0001 ? n.toPrecision(2) : (+n.toFixed(4)).toLocaleString("en-US", { maximumFractionDigits: 4 }));

/** The same arithmetic the launch form uses, on a trade the reader makes up. */
export function FeeCalc() {
  const t = useTerms();
  const share = t?.platformShareBps ?? 0;
  const [size, setSize] = useState("10");
  const [feePct, setFee] = useState<FeePct>(3);
  const [burnPct, setBurn] = useState(20);
  const [aff, setAff] = useState<number>(DEFAULT_AFFILIATE.pct);
  const [team, setTeam] = useState(25);
  const [brought, setBrought] = useState(true);
  const none = feePct === 0;
  const room = draftMaxAffiliate({ feePct, burnPct });
  const affPct = room >= MIN_AFFILIATE_PCT ? Math.min(aff, room) : 0;
  const trail = feeTrail({ burnPct, affiliate: affPct ? { ...DEFAULT_AFFILIATE, pct: affPct } : null, team: team ? [{ wallet: "", pct: team }] : [] }, share, brought);
  const teamPart = trail.team.reduce((a, s) => a + s.pct, 0);
  const parts: Parts = none ? { creator: 0, team: 0, burn: 0, link: 0, house: 0 } : { creator: trail.lead, team: teamPart, burn: trail.burn, link: trail.referrer, house: trail.platform, seats: team ? 1 : 0 };
  const trade = Number(size.replace(",", ".")) || 0;
  const fee = (trade * feePct) / 100;
  const rows: [string, string, number][] = [["c", "Creator", parts.creator], ["t", "Team wallets", parts.team], ["b", "Bought back and burned", parts.burn], ["l", "Affiliate", parts.link], ["h", "HEXTRACE", parts.house]];
  const slide = (id: string, k: string, label: string, v: number, max: number, set: (n: number) => void, off = false) => (
    <div className={`lp-slide k-${k}`}>
      <label htmlFor={id}><span>{label}</span><b>{v}%</b></label>
      <input id={id} type="range" min={0} max={max} step={5} value={v} disabled={none || off} onChange={(e) => set(Number(e.target.value))} style={{ "--v": `${max ? (v / max) * 100 : 0}%` } as React.CSSProperties} />
    </div>
  );
  return (
    <section className="dx-calc card" aria-label="Fee calculator">
      <div className="dx-calc-in">
        <label className="fld"><span>One trade of</span><span className="fld-in"><input value={size} onChange={(e) => { if (/^\d*[.,]?\d*$/.test(e.target.value)) setSize(e.target.value); }} inputMode="decimal" autoComplete="off" /><i>OKB</i></span></label>
        <div className="dx-calc-fee"><span>Fee per trade</span>
          <div className="lp-fee" role="group" aria-label="Fee per trade">{FEE_CHOICES.map((f) => <button key={f} type="button" aria-pressed={feePct === f} onClick={() => setFee(f)}>{f === 0 ? "None" : `${f}%`}</button>)}</div>
        </div>
        {slide("dx-burn", "b", "Burn share", burnPct, 100, setBurn)}
        {slide("dx-aff", "l", "Affiliate offer", affPct, 80, setAff, room < MIN_AFFILIATE_PCT)}
        {slide("dx-team", "t", "Team's part of the creator side", team, 100, setTeam)}
        <button type="button" className="lp-switch" role="switch" aria-checked={brought} disabled={none || !affPct} onClick={() => setBrought((b) => !b)}>
          <i aria-hidden="true" /><span><b>Somebody brought this trader</b><em>Without that, the affiliate part stays on the creator side.</em></span>
        </button>
      </div>
      <div className="dx-calc-out" aria-live="polite">
        <Ring parts={parts} label="Where the fee of this trade goes"><b>{okb(fee)}</b><span>OKB fee</span></Ring>
        {none ? <p className="note">No fee: the trader pays only the network, and nobody earns from the trade.</p> : (
          <ul className="split-list">
            {rows.filter((r) => r[2] > 0.05).map(([k, name, v]) => <li key={k} className={`k-${k}`}><span>{name}</span><em>{+v.toFixed(1)}%</em><b>{okb((fee * v) / 100)} OKB</b></li>)}
          </ul>
        )}
      </div>
    </section>
  );
}
