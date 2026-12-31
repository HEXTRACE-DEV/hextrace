"use client";
// The frame around every page: top bar (edge to edge), the payout tape, the bottom dock on phones, the wallet list
// and the notices.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useApi } from "@/lib/api";
import { amount, pairName, short, tokens, units } from "@/lib/format";
import type { Deployment } from "@/lib/shared/chain";
import { XL } from "@/lib/shared/chain";
import type { Payout, Trade } from "@/lib/types";
import { Footer } from "./Footer";
import { dismiss, useToasts } from "./toast";
import { Art, Copy, Ico, PairLogo, Tick } from "./ui";
import { useWallet, WalletProvider } from "./wallet";

type Site = { site: string; network: "fork" | "xlayer" };
const SiteCtx = createContext<Site>({ site: "", network: "fork" });
/** The site's public address (for share links; falls back to where the page is open) and the network. */
export const useSite = () => {
  const s = useContext(SiteCtx);
  return { ...s, origin: s.site || (typeof window !== "undefined" ? window.location.origin : "") };
};

// ---- the search box lives in the top bar, the Coins page listens
let query = "";
const qSubs = new Set<() => void>();
export const setQuery = (v: string) => { query = v; qSubs.forEach((f) => f()); };
export const useQuery = () => useSyncExternalStore((cb) => (qSubs.add(cb), () => qSubs.delete(cb)), () => query, () => "");

const NAV = [
  { href: "/", label: "Coins", ico: "grid" },
  { href: "/shout", label: "Shout", ico: "shout" },
  { href: "/swap", label: "Swap", ico: "swap" },
  { href: "/leaderboard", label: "Leaderboard", short: "Ranks", ico: "cup" },
  { href: "/earnings", label: "Earnings", ico: "wallet" },
] as const;
const isOn = (path: string, href: string) => (href === "/" ? path === "/" || path.startsWith("/coin") : path.startsWith(href));

export function Shell({ d, network, site, children }: { d: Deployment | null; network: "fork" | "xlayer"; site: string; children: ReactNode }) {
  if (!d) {
    return (
      <>
        <header className="top"><span className="brand"><img src="/assets/logos/hextrace-mark.svg" alt="" width={26} height={26} /><span>HEXTRACE</span></span></header>
        <main className="page"><p className="empty">HEXTRACE is not open on this network yet.</p></main>
      </>
    );
  }
  return (
    <SiteCtx.Provider value={{ site, network }}>
      <WalletProvider d={d}>
        <Top />
        <Tape />
        <main className="page">{children}</main>
        <Footer network={network} />
        <Dock />
        <WalletList />
        <Toaster />
      </WalletProvider>
    </SiteCtx.Provider>
  );
}

function Top() {
  const path = usePathname();
  const router = useRouter();
  const q = useQuery();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (e.key === "/" && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) { e.preventDefault(); input.current?.focus(); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  return (
    <header className="top">
      <Link className="brand" href="/" aria-label="HEXTRACE, all coins"><img src="/assets/logos/hextrace-mark.svg" alt="" width={26} height={26} /><span>HEXTRACE</span></Link>
      <nav className="nav" aria-label="Main">
        {NAV.map((n) => <Link key={n.href} href={n.href} className={isOn(path, n.href) ? "is-on" : ""} aria-current={isOn(path, n.href) ? "page" : undefined}>{n.label}</Link>)}
        <Link href="/docs" className={`nav-docs${isOn(path, "/docs") ? " is-on" : ""}`} aria-current={isOn(path, "/docs") ? "page" : undefined}>Docs</Link>
      </nav>
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (path !== "/") router.push("/"); }}>
        <Ico n="search" />
        <label className="sr" htmlFor="q">Search coins</label>
        <input id="q" ref={input} type="search" value={q} onChange={(e) => setQuery(e.target.value)} placeholder="Search coin, ticker or address" autoComplete="off" spellCheck={false} />
        <kbd>/</kbd>
      </form>
      <Net />
      <Link className="btn btn-gold top-launch" href="/launch"><Ico n="plus" />Launch</Link>
      <Account />
    </header>
  );
}

/** X Layer's real block number, ticking. If the network cannot be reached the badge just shows the name. */
function Net() {
  const [block, setBlock] = useState<number | null>(null);
  useEffect(() => {
    let on = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const j = (await (await fetch("/api/live", { cache: "no-store" })).json()) as { block: number | null };
        if (on) setBlock(j.block ?? null);
      } catch {
        if (on) setBlock(null);
      }
    };
    void load();
    const id = setInterval(load, 4000);
    return () => { on = false; clearInterval(id); };
  }, []);
  return (
    <div className="net" title="X Layer">
      <img src="/assets/logos/xlayer.png" alt="" width={18} height={18} /><span className="net-name">X Layer</span>
      {block !== null && <span className="net-live"><i /><Tick v={block}><b>{block.toLocaleString("en-US")}</b></Tick></span>}
    </div>
  );
}

function Account() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", down);
    addEventListener("keydown", key);
    return () => { removeEventListener("pointerdown", down); removeEventListener("keydown", key); };
  }, [open]);
  if (!w.address) return <button className="btn btn-line top-connect" type="button" onClick={w.openModal}>Connect</button>;
  return (
    <div className="acct" ref={box} data-open={open ? "" : undefined}>
      <button className="btn btn-line top-connect" type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><i className="acct-dot" /><span className="addr">{short(w.address, 6, 4)}</span><span className="addr addr-s" aria-hidden="true">{short(w.address, 4, 4)}</span></button>
      <div className="acct-menu" role="menu">
        <p>{w.walletName}</p>
        <Copy text={w.address} label="Copy address"><span className="addr">{short(w.address, 10, 8)}</span></Copy>
        <Link role="menuitem" href="/earnings" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}><Ico n="wallet" />My earnings</Link>
        <Link role="menuitem" href="/docs" tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}><Ico n="info" />Docs</Link>
        <button role="menuitem" type="button" tabIndex={open ? 0 : -1} onClick={() => { setOpen(false); w.disconnect(); }}><Ico n="x" />Disconnect</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ payout tape

const ROLE = { CREATOR: ["c", "Creator"], TEAM: ["t", "Team"], REFERRAL: ["l", "Affiliate"] } as const;

function Tape() {
  const pay = useApi<Payout[]>("/payouts?limit=24", 12_000).data;
  const trades = useApi<Trade[]>("/trades?limit=24", 12_000).data;
  // trades and payouts on one line, newest first: each chip takes the colour of what happened
  const items = useMemo(() => {
    const out: { at: number; tone: string; node: ReactNode }[] = [];
    for (const p of pay ?? []) {
      const sym = p.quoteSymbol ?? "OKB";
      const amt = amount(units(p.amount, p.quoteDecimals ?? 18));
      if (p.kind === "BUYBACK" && p.coinInfo) {
        out.push({ at: Number(p.timestamp), tone: "b", node: <><Art src={p.coinInfo.image} /><b>{p.coinInfo.symbol}</b><span className="to">burned</span><span className="amt">{tokens(p.tokens)}</span><span className="addr">for</span><span className="amt">{amt}</span><PairLogo symbol={sym} size={14} /></> });
      } else if (p.kind in ROLE) {
        const [k, name] = ROLE[p.kind as keyof typeof ROLE];
        out.push({ at: Number(p.timestamp), tone: k, node: <>{p.coinInfo && <><Art src={p.coinInfo.image} /><b>{p.coinInfo.symbol}</b></>}<span className="to">paid {name}</span><span className="addr">{short(p.who, 6, 4)}</span><span className="amt">{amt}</span><PairLogo symbol={sym} size={14} /></> });
      }
    }
    for (const t of trades ?? []) {
      if (!t.coinInfo) continue;
      out.push({ at: Number(t.timestamp), tone: t.isBuy ? "up" : "down", node: <><Art src={t.coinInfo.image} /><b>{t.coinInfo.symbol}</b><span className="to">{t.isBuy ? "buy" : "sell"}</span><span className="addr">{short(t.trader, 6, 4)}</span><span className="amt">{t.quoteUsd !== undefined ? `$${t.quoteUsd >= 100 ? Math.round(t.quoteUsd) : t.quoteUsd.toFixed(2)}` : ""}</span></> });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 30);
  }, [pay, trades]);
  const loaded = pay !== undefined || trades !== undefined;
  return (
    <section className="tape" aria-label="Latest trades and payouts">
      <div className="tape-label"><i />Live</div>
      <div className="tape-view">
        {items.length > 0 ? (
          <div className="tape-track" style={{ animationDuration: `${Math.max(40, items.length * 5)}s` }}>
            {[0, 1].map((copy) => items.map((it, i) => <span className="tape-item" data-t={it.tone} key={`${copy}-${i}`} aria-hidden={copy === 1 ? true : undefined}>{it.node}</span>))}
          </div>
        ) : (
          <p className="tape-none">{loaded ? "No trades yet. The first coin launched here starts the tape." : ""}</p>
        )}
      </div>
    </section>
  );
}

function Dock() {
  const path = usePathname();
  const item = (n: (typeof NAV)[number]) => <Link key={n.href} href={n.href} className={isOn(path, n.href) ? "is-on" : ""} aria-current={isOn(path, n.href) ? "page" : undefined}><Ico n={n.ico} />{"short" in n ? n.short : n.label}</Link>;
  return (
    <nav className="dock" aria-label="Main, bottom">
      {NAV.map(item)}
    </nav>
  );
}

// ------------------------------------------------------------------ wallet list

const KNOWN = [
  { name: "Rabby", icon: "/assets/logos/rabby.svg" },
  { name: "OKX Wallet", icon: "/assets/logos/okx-wallet.svg" },
  { name: "MetaMask", icon: "/assets/logos/metamask.svg" },
];

function WalletList() {
  const w = useWallet();
  const { network } = useSite();
  const box = useRef<HTMLDivElement>(null);
  // kept mounted for a moment after closing so the exit can play
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (w.modal) { setShown(true); return; }
    const t = setTimeout(() => setShown(false), 180);
    return () => clearTimeout(t);
  }, [w.modal]);
  useEffect(() => {
    if (!w.modal) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") w.closeModal(); };
    addEventListener("keydown", key);
    box.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => removeEventListener("keydown", key);
  }, [w.modal]);
  if (!shown && !w.modal) return null;
  return (
    <div className="veil" data-open={w.modal && shown ? "" : undefined} onPointerDown={(e) => { if (e.target === e.currentTarget) w.closeModal(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Connect a wallet" ref={box}>
        <header><h2>Connect a wallet</h2><button type="button" className="sheet-x" aria-label="Close" onClick={w.closeModal}><Ico n="x" /></button></header>
        {network === "fork" && <p className="sheet-note">Practice network. These test wallets hold play money only.</p>}
        <ul className="wallets">
          {w.options.map((o) => (
            <li key={o.id}>
              <button type="button" disabled={w.connecting !== null} onClick={() => void w.connect(o)}>
                {o.icon ? <img src={o.icon} alt="" width={30} height={30} /> : <svg className="wallet-none" viewBox="0 0 30 30" aria-hidden="true"><path d="M15 4 24.500 9.500v11L15 26 5.500 20.500v-11z" /></svg>}
                <span><b>{o.name}</b>{o.note && <em>{o.note}</em>}</span>
                {w.connecting === o.id ? <i className="spin" /> : <Ico n="arrow" />}
              </button>
            </li>
          ))}
        </ul>
        {w.options.length === 0 && (
          <div className="sheet-empty">
            <p>No wallet was found in this browser. HEXTRACE works with any X Layer wallet, for example:</p>
            <ul>{KNOWN.map((k) => <li key={k.name}><img src={k.icon} alt="" width={22} height={22} />{k.name}</li>)}</ul>
          </div>
        )}
        <p className="sheet-foot">HEXTRACE never holds your coins. Every action is a transaction you sign yourself.</p>
      </div>
    </div>
  );
}

function Toaster() {
  const list = useToasts();
  const { network } = useSite();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div className="toast" key={t.id} data-kind={t.kind}>
          <i className="toast-mark">{t.kind === "wallet" || t.kind === "pending" ? <span className="spin" /> : <Ico n={t.kind === "fail" ? "x" : t.kind === "info" || t.kind === "news" ? "info" : "check"} />}</i>
          <div><b>{t.title}</b>{t.text && <p>{t.text}</p>}</div>
          {t.hash && network === "xlayer" && <a href={`${XL.explorer}/tx/${t.hash}`} target="_blank" rel="noreferrer" aria-label="See the transaction"><Ico n="out" /></a>}
          {t.kind !== "wallet" && t.kind !== "pending" && <button type="button" aria-label="Close" onClick={() => dismiss(t.id)}><Ico n="x" /></button>}
        </div>
      ))}
    </div>
  );
}

/** "Open on the explorer" link; on the practice network there is nothing to open, so it is only the short address. */
export function Explorer({ kind, id, children }: { kind: "tx" | "address" | "token"; id: string; children?: ReactNode }) {
  const { network } = useSite();
  if (network !== "xlayer") return <span className="addr">{children ?? short(id)}</span>;
  return <a className="addr xlink" href={`${XL.explorer}/${kind}/${id}`} target="_blank" rel="noreferrer">{children ?? short(id)}</a>;
}
export { pairName };
