"use client";
// Small shared pieces: pictures, pair logos, the milestone mark, the fee bar and ring, the menu, the moving number.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { pairName } from "@/lib/format";
import { pairLogo } from "@/lib/pairs";

const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type IcoName = "plus" | "search" | "down" | "grid" | "rows" | "shout" | "swap" | "wallet" | "copy" | "check" | "out" | "x" | "link" | "flame" | "arrow" | "flag" | "image" | "people" | "clock" | "info" | "cup" | "share";
const PATHS: Record<IcoName, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  down: <path d="M6 9l6 6 6-6" />,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
  rows: <path d="M4 6h16M4 12h16M4 18h16" />,
  shout: <><path d="M4 10v4h3l8 4V6l-8 4H4z" /><path d="M18.5 9.5a4 4 0 010 5" /></>,
  swap: <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
  wallet: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M16 12.5h2" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  out: <path d="M14 5h5v5M19 5l-8 8M11 6H7a2 2 0 00-2 2v9a2 2 0 002 2h9a2 2 0 002-2v-4" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  link: <><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></>,
  flame: <path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-1.800.8-3 1.800-4 .2 1.500 1 2.200 2 2.200C11.500 9 10.500 6 12 3z" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  flag: <path d="M5 21V4h11l-1.500 4 1.500 4H5" />,
  image: <><rect x="3.500" y="4.500" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.600" /><path d="M4 17l5-4.500 4 3.500 3-2.500 4 3.500" /></>,
  people: <><circle cx="9" cy="9" r="3.200" /><path d="M3.500 19c.6-3 2.800-4.500 5.500-4.500s4.900 1.500 5.500 4.500" /><path d="M16 6.200a3 3 0 010 5.600M17.500 14.800c1.700.6 2.700 2 3 4.200" /></>,
  clock: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500V12l3 2" /></>,
  info: <><circle cx="12" cy="12" r="8.500" /><path d="M12 11v5M12 7.800v.1" /></>,
  cup: <><path d="M8 4h8v5a4 4 0 01-8 0V4z" /><path d="M8 6H5v1a3 3 0 003 3M16 6h3v1a3 3 0 01-3 3M12 13v4M8 20h8M10 17h4" /></>,
  share: <><circle cx="6" cy="12" r="2.4" /><circle cx="17" cy="6" r="2.4" /><circle cx="17" cy="18" r="2.4" /><path d="M8.2 10.9l6.6-3.7M8.2 13.1l6.6 3.7" /></>,
};
export const Ico = ({ n, className = "" }: { n: IcoName; className?: string }) => (
  <svg className={`ico ${className}`} viewBox="0 0 24 24" aria-hidden="true">{PATHS[n]}</svg>
);

/** A coin's picture. A coin whose picture cannot be loaded gets a plain hexagon, never a letter. */
export function Art({ src, alt = "" }: { src: string | null | undefined; alt?: string }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return <svg className="art art-none" viewBox="0 0 40 40" role={alt ? "img" : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}><path d="M20 8 30.400 14v12L20 32 9.600 26V14z" /></svg>;
  return <img className="art" src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBad(true)} />;
}

/** A wallet's mark: a hexagon whose two metals and turn come from the address. Never a letter, never a made-up logo. */
/*  `metal` casts the same mark in gold (1), silver (2) or bronze (3), for the first three on the Leaderboard. */
const CAST = { 1: ["#d9981a", "#ffd65a"], 2: ["#9a9fab", "#eceef3"], 3: ["#a9643a", "#e9a77c"] } as const;
const BODY = ["#d9981a", "#9a9fab", "#a9643a", "#5c5f69", "#cbb78a", "#7d6a45", "#dedbd2", "#6f7f8c"];
const FACE = ["#ffd65a", "#eceef3", "#e9a77c", "#8b8f9a", "#f0e2bd", "#b79d66", "#ffffff", "#a9bac6"];
export function Hexicon({ address, size = 40, metal }: { address: string; size?: number; metal?: 1 | 2 | 3 }) {
  const n = parseInt(address.slice(2, 10), 16) || 0;
  const a = n % 8, b = (a + 1 + ((n >>> 9) % 7)) % 8, turn = ((n >>> 17) % 6) * 60; // two metals, never the same one twice
  return (
    <svg className="hexicon" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path d="M20 2 35.6 11v18L20 38 4.4 29V11z" fill={metal ? CAST[metal][0] : BODY[a]} />
      <g transform={`rotate(${turn} 20 20)`}>
        <path d="M20 20 35.6 11v18L20 38z" fill={metal ? CAST[metal][1] : FACE[b]} />
        <path d="M20 20 4.4 11 20 2z" fill="rgba(8,8,12,.34)" />
      </g>
    </svg>
  );
}

/** Logo of the asset a coin is priced in (real logos we host; a neutral ring when we have none). */
export function PairLogo({ symbol, size = 16, className = "" }: { symbol: string; size?: number; className?: string }) {
  const src = pairLogo(symbol);
  if (!src) return <svg className={`plogo plogo-none ${className}`} width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={pairName(symbol)}><circle cx="8" cy="8" r="6.500" /></svg>;
  return <img className={`plogo ${className}`} src={src} alt={pairName(symbol)} width={size} height={size} />;
}

export const Mile = ({ label = "Past the milestone" }: { label?: string }) => (
  <svg className="mile" viewBox="0 0 20 20" role="img" aria-label={label}><title>{label}</title><path d="M10 1.500 17.400 5.750v8.500L10 18.500 2.600 14.250v-8.500z" /><path className="tick" d="M6.600 10.200l2.300 2.300 4.500-4.700" /></svg>
);

export type Parts = { creator: number; team: number; burn: number; link: number; house: number; seats?: number };
const KEYS = [["creator", "c", "Creator"], ["team", "t", "Team"], ["burn", "b", "Burn"], ["link", "l", "Affiliate"], ["house", "h", "HEXTRACE"]] as const;
const round1 = (n: number) => String(+n.toFixed(1));

/** Where one unit of a coin's fee goes: one bar, one colour per receiver. */
export function TrailBar({ feeBps, parts }: { feeBps: number; parts: Parts }) {
  const live = KEYS.filter(([k]) => parts[k] > 0.05);
  return (
    <div className="trail">
      <div className="trail-top">
        <span className="trail-fee">{feeBps ? `Fee ${+(feeBps / 100).toFixed(2)}%` : "No fee"}</span>
        <div className={`trail-bar${feeBps ? "" : " none"}`}>
          {feeBps > 0 && live.map(([k, c, n]) => <i key={k} className={`k-${c}`} style={{ flexGrow: parts[k] }} title={`${n} ${round1(parts[k])}%`} />)}
        </div>
      </div>
      <div className="trail-nums">
        {feeBps > 0 ? live.map(([k, c, n]) => <span key={k} className={`k-${c}`} title={`${n} ${round1(parts[k])}%`}>{round1(parts[k])}<i>%</i></span>) : <span className="nil">Nothing is taken from trades</span>}
      </div>
    </div>
  );
}

/** The same split as a hexagon ring. The segments glide when the numbers change (the launch form uses that). */
export function Ring({ parts, children, label }: { parts: Parts; children?: ReactNode; label: string }) {
  let at = 0;
  const total = KEYS.reduce((s, [k]) => s + parts[k], 0) || 1;
  return (
    <div className="ring">
      <svg viewBox="0 0 120 120" role="img" aria-label={label}>
        <path className="ring-base" d="M60 12 101.570 36v48L60 108 18.430 84V36z" />
        {KEYS.map(([k, c]) => {
          const s = (parts[k] / total) * 100;
          const from = at;
          at += s;
          const gap = s > 3 ? 1.600 : 0;
          return <path key={k} className={`ring-seg k-${c}`} d="M60 12 101.570 36v48L60 108 18.430 84V36z" pathLength={100} strokeDasharray={`${Math.max(0, s - gap)} ${100 - Math.max(0, s - gap)}`} strokeDashoffset={-(from + gap / 2)} style={{ opacity: s > 0.05 ? 1 : 0 }} />;
        })}
      </svg>
      <div className="ring-mid">{children}</div>
    </div>
  );
}

/** A number that shows it moved: a short nudge and a colour that fades back. Never animates on first paint. */
export function Tick({ v, children, className = "" }: { v: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(v);
  useEffect(() => {
    const el = ref.current;
    if (!el || prev.current === v) return;
    const up = v > prev.current;
    prev.current = v;
    if (document.hidden) return;
    el.animate(reducedMotion() ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ transform: `translateY(${up ? 4 : -4}px)`, opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 300, easing: EASE_OUT });
    el.dataset.moved = up ? "up" : "down";
    const t = setTimeout(() => { delete el.dataset.moved; }, 900);
    return () => clearTimeout(t);
  }, [v]);
  return <span ref={ref} className={`tick ${className}`}>{children}</span>;
}

export type Option<T extends string> = { value: T; label: string; icon?: ReactNode; note?: string; disabled?: boolean };
/** Our own menu (never the browser's select). Opens from its button; Escape and a click outside close it. */
export function Pick<T extends string>({ value, options, onChange, lead, className = "", wide = false }: { value: T; options: Option<T>[]; onChange: (v: T) => void; lead?: string; className?: string; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    addEventListener("pointerdown", down);
    addEventListener("keydown", key);
    return () => { removeEventListener("pointerdown", down); removeEventListener("keydown", key); };
  }, [open]);
  const now = options.find((o) => o.value === value);
  return (
    <div className={`pick ${wide ? "pick-wide" : ""} ${className}`} ref={box} data-open={open ? "" : undefined}>
      <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {lead ? <>{lead} </> : now?.icon}<b>{now?.label ?? "–"}</b><Ico n="down" />
      </button>
      <ul className="pick-menu" role="listbox">
        {options.map((o) => (
          <li key={o.value}>
            <button type="button" role="option" aria-selected={o.value === value} disabled={o.disabled} tabIndex={open ? 0 : -1} onClick={() => { onChange(o.value); setOpen(false); btn.current?.focus(); }}>
              {o.icon}<span>{o.label}</span>{o.note && <em>{o.note}</em>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Copies text; the icon turns into a tick for a moment. */
export function Copy({ text, label = "Copy", children }: { text: string; label?: string; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="copy" aria-label={label} title={label} data-done={done ? "" : undefined} onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); }); }}>
      {children}<span className="copy-ico"><Ico n="copy" /><Ico n="check" /></span>
    </button>
  );
}

/** Loading placeholder with the shape of the thing it stands for. */
export const Bone = ({ w, h = 14, r = 6 }: { w: number | string; h?: number; r?: number }) => <span className="bone" style={{ width: w, height: h, borderRadius: r }} aria-hidden="true" />;
