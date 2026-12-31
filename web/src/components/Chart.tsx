"use client";
// Price chart: candles and volume on a canvas, drawn by us. The pointer only moves a crosshair layer and rewrites
// one line of text, so moving it never re-renders React or redraws the candles.
import { useEffect, useRef, useState } from "react";
import { useApi } from "@/lib/api";
import { price as fmtPrice, usd } from "@/lib/format";
import type { Candle, Coin } from "@/lib/types";

const TFS: [number, string][] = [[60, "1m"], [300, "5m"], [900, "15m"], [3600, "1h"], [14400, "4h"], [86400, "1d"]];
const UP = "#5ecf96", DOWN = "#f0506e", GRID = "rgba(255,255,255,.06)", FAINT = "rgba(244,241,234,.5)";
type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };

export function Chart({ coin }: { coin: Coin }) {
  const [tf, setTf] = useState(300);
  const [mode, setMode] = useState<"price" | "mcap">("mcap");
  const { data } = useApi<Candle[]>(`/coins/${coin.address}/candles?tf=${tf}&n=120`, 6000);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const cross = useRef<HTMLDivElement>(null);
  const read = useRef<HTMLParagraphElement>(null);
  const geo = useRef<{ bars: Bar[]; x0: number; step: number; top: number; h: number; lo: number; hi: number } | null>(null);

  const fmt = mode === "mcap" ? usd : fmtPrice;

  useEffect(() => {
    const el = wrap.current, c = cv.current;
    if (!el || !c || !data?.length) return;
    // dollars per coin (or for all 1,000,000,000 coins), worked out from the coin's own current figures
    const scale = (Number(coin.priceE18) > 0 ? coin.priceUsd / Number(coin.priceE18) : 0) * (mode === "mcap" ? 1e9 : 1);
    const bars: Bar[] = data.map((d) => ({ t: d.t, o: Number(d.open) * scale, h: Number(d.high) * scale, l: Number(d.low) * scale, c: Number(d.close) * scale, v: Number(d.volume) }));
    const draw = () => {
      const w = el.clientWidth, h = el.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;
      c.width = w * dpr; c.height = h * dpr;
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const padR = 64, top = 10, volH = Math.round(h * 0.16), ph = h - top - volH - 26;
      let lo = Math.min(...bars.map((b) => b.l)), hi = Math.max(...bars.map((b) => b.h));
      if (hi === lo) { hi *= 1.02; lo *= 0.98; }
      const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
      const y = (v: number) => top + ph - ((v - lo) / (hi - lo)) * ph;
      const step = (w - padR) / bars.length, bw = Math.max(1, Math.min(14, step * 0.68));
      g.font = `11px ${getComputedStyle(el).getPropertyValue("--mono") || "monospace"}`;
      g.textBaseline = "middle";
      for (let i = 0; i <= 3; i++) {
        const v = lo + ((hi - lo) * i) / 3, yy = Math.round(y(v)) + 0.5;
        g.strokeStyle = GRID; g.beginPath(); g.moveTo(0, yy); g.lineTo(w - padR, yy); g.stroke();
        g.fillStyle = FAINT; g.fillText(fmt(v), w - padR + 8, yy);
      }
      const vmax = Math.max(...bars.map((b) => b.v), 1);
      bars.forEach((b, i) => {
        const x = i * step + step / 2, up = b.c >= b.o;
        g.fillStyle = g.strokeStyle = up ? UP : DOWN;
        g.globalAlpha = 0.28;
        const vh = (b.v / vmax) * volH;
        g.fillRect(x - bw / 2, h - 22 - vh, bw, vh);
        g.globalAlpha = 1;
        g.beginPath(); g.moveTo(Math.round(x) + 0.5, y(b.h)); g.lineTo(Math.round(x) + 0.5, y(b.l)); g.stroke();
        const yo = y(b.o), yc = y(b.c);
        g.fillRect(x - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo)));
      });
      // the last price, as a dashed line with its label
      const last = bars[bars.length - 1]!, yl = Math.round(y(last.c)) + 0.5, col = last.c >= last.o ? UP : DOWN;
      g.setLineDash([3, 4]); g.strokeStyle = col; g.beginPath(); g.moveTo(0, yl); g.lineTo(w - padR, yl); g.stroke(); g.setLineDash([]);
      g.fillStyle = col; g.fillRect(w - padR + 2, yl - 9, padR - 4, 18);
      g.fillStyle = "#0a0a0b"; g.fillText(fmt(last.c), w - padR + 8, yl);
      // time labels
      g.fillStyle = FAINT; g.textBaseline = "alphabetic";
      const every = Math.max(1, Math.round(bars.length / 6));
      for (let i = every; i < bars.length; i += every) {
        const dt = new Date(bars[i]!.t * 1000);
        const s = tf >= 86400 ? dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : dt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        g.fillText(s, i * step, h - 6);
      }
      geo.current = { bars, x0: 0, step, top, h: ph, lo, hi };
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [data, mode, tf, coin.priceUsd]);

  const say = (b: Bar | null) => {
    if (!read.current) return;
    read.current.textContent = b ? `O ${fmt(b.o)}   H ${fmt(b.h)}   L ${fmt(b.l)}   C ${fmt(b.c)}   ${new Date(b.t * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : "";
  };
  const move = (e: React.PointerEvent) => {
    const g = geo.current, el = wrap.current, x = cross.current;
    if (!g || !el || !x) return;
    const r = el.getBoundingClientRect();
    const i = Math.max(0, Math.min(g.bars.length - 1, Math.floor((e.clientX - r.left) / g.step)));
    x.style.transform = `translateX(${Math.round(i * g.step + g.step / 2)}px)`;
    x.style.opacity = "1";
    say(g.bars[i]!);
  };
  const leave = () => { if (cross.current) cross.current.style.opacity = "0"; say(null); };

  return (
    <section className="chart card" aria-label={`${coin.name} price chart`}>
      <header className="chart-top">
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === "mcap"} onClick={() => setMode("mcap")}>Market cap</button>
          <button type="button" aria-pressed={mode === "price"} onClick={() => setMode("price")}>Price</button>
        </div>
        <p className="chart-read" ref={read} aria-hidden="true" />
        <div className="seg seg-tf" role="group" aria-label="Candle size">
          {TFS.map(([s, label]) => <button key={s} type="button" aria-pressed={tf === s} onClick={() => setTf(s)}>{label}</button>)}
        </div>
      </header>
      <div className="chart-box" ref={wrap} onPointerMove={move} onPointerLeave={leave}>
        <canvas ref={cv} key={`${tf}-${mode}`} className={data?.length ? "chart-cv in" : "chart-cv"} />
        <div className="chart-cross" ref={cross} aria-hidden="true" />
        {data === undefined && <p className="chart-wait">Reading the trades…</p>}
      </div>
    </section>
  );
}
