"use client";
// Posts about a coin: one post, and the box to write one. A post is signed by its writer's wallet (free, no
// transaction). Buying from a post names its writer as the one who brought the buy.
import Link from "next/link";
import { useState } from "react";
import type { Hex } from "viem";
import { api, refresh } from "@/lib/api";
import { ago, bpsPct, pairName, short } from "@/lib/format";
import { cleanShout, removeShoutMessage, REPORT_REASONS, SHOUT_MAX_LINK, SHOUT_MAX_TEXT, shoutMessage, type ReportReason, type ShoutIssue } from "@/lib/shared/shout";
import { affPct, type ShoutPost } from "@/lib/types";
import { useSite } from "./Shell";
import { toast } from "./toast";
import { Art, Hexicon, Ico, PairLogo } from "./ui";
import { errorText, useWallet } from "./wallet";

const WHY: Record<ReportReason, string> = { spam: "Spam", misleading: "Misleading", harmful: "Harmful", other: "Something else" };
const ISSUE: Record<ShoutIssue, string> = {
  textEmpty: "Write something first.",
  textLong: `At most ${SHOUT_MAX_TEXT} characters.`,
  linkInText: "Put the link in the link field, so readers see where it really goes.",
  addressInText: "A contract address in the text is not allowed, except this coin's own.",
  link: "The link must be a plain https address.",
};

export function tagOf(s: ShoutPost) {
  if (s.role === "creator") return <span className="tag">Creator</span>;
  if (s.role === "team") return <span className="tag">Team</span>;
  if (s.pays) return <span className="tag earn">earns {affPct(s.coinInfo.platformBps, s.coinInfo.refBps)}% of fee</span>;
  return s.role === "holder" ? <span className="tag">Holder</span> : s.notPaying === "sold" ? <span className="tag">Sold</span> : null;
}

/** One post. `withCoin` shows which coin it is about (the feed); on a coin's own page that is left out. */
export function Post({ s, withCoin, onBuy }: { s: ShoutPost; withCoin: boolean; onBuy?: (post: Hex) => void }) {
  const w = useWallet();
  const { origin } = useSite();
  const [menu, setMenu] = useState(false);
  const [gone, setGone] = useState(false);
  const [shared, setShared] = useState(false);
  const share = () => void navigator.clipboard?.writeText(`${origin}/coin/${s.coin}?post=${s.id}`).then(() => { setShared(true); setTimeout(() => setShared(false), 1500); });
  const mine = w.address?.toLowerCase() === s.author.toLowerCase();
  const nowS = Math.floor(Date.now() / 1000);

  async function report(why: ReportReason) {
    setMenu(false);
    try {
      await api(`/shout/${s.id}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ why }) });
      toast({ kind: "ok", title: "Reported", text: "Thank you. It will be looked at." });
    } catch (e) {
      toast({ kind: "fail", title: "Report", text: errorText(e) });
    }
  }
  async function remove() {
    setMenu(false);
    const cl = await w.signer();
    if (!cl) return;
    const timestamp = Math.floor(Date.now() / 1000);
    const id = toast({ kind: "wallet", title: "Remove my post", text: "Sign the message in your wallet (no gas)" });
    try {
      const signature = await cl.signMessage({ account: cl.account!, message: removeShoutMessage(s.id, timestamp) });
      await api(`/shout/${s.id}/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ timestamp, signature }) });
      toast({ id, kind: "ok", title: "Post removed", text: "It no longer shows, and no longer pays." });
      setGone(true);
      refresh("/shout");
    } catch (e) {
      toast({ id, kind: "fail", title: "Remove my post", text: errorText(e) });
    }
  }
  if (gone) return null;
  const ci = s.coinInfo;
  return (
    <li className="post">
      <span className="post-av"><Hexicon address={s.author} /></span>
      <div className="post-main">
        <div className="post-meta">
          <b className="post-who">{short(s.author, 6, 4)}</b>{tagOf(s)}<span className="post-ago">{ago(s.at, nowS)}</span>
          <div className="post-more" data-open={menu ? "" : undefined}>
            <button type="button" aria-label="More" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Ico n="flag" /></button>
            <ul role="menu">
              {mine ? <li><button type="button" role="menuitem" onClick={() => void remove()}>Remove my post</button></li> : REPORT_REASONS.map((r) => <li key={r}><button type="button" role="menuitem" onClick={() => void report(r)}>Report: {WHY[r]}</button></li>)}
            </ul>
          </div>
        </div>
        <p className="post-text">{s.text}</p>
        {s.link && <a className="post-link" href={s.link} target="_blank" rel="noreferrer nofollow ugc"><Ico n="out" />{s.linkHost}</a>}
        {withCoin && (
          <Link className="post-coin" href={`/coin/${s.coin}`} aria-label={`Open ${ci.name}`}>
            <span className="post-coin-art"><Art src={ci.image} /></span>
            <span className="post-coin-id">
              <b>{ci.name}<span className="sym">{ci.symbol}</span></b>
              <span><PairLogo symbol={ci.quoteSymbol} size={14} />{pairName(ci.quoteSymbol)}<i>·</i>{ci.taxBps ? `Fee ${bpsPct(ci.taxBps)}%` : "No fee"}{ci.refBps > 0 && <em className="aff-tag">Affiliate {affPct(ci.platformBps, ci.refBps)}%</em>}</span>
            </span>
            <Ico n="arrow" />
          </Link>
        )}
        <div className="post-foot">
          {onBuy ? <button type="button" className="btn btn-gold btn-sm" onClick={() => onBuy(s.id)}>Buy {ci.symbol}</button> : <Link className="btn btn-gold btn-sm" href={`/coin/${s.coin}?post=${s.id}`}>Buy {ci.symbol}</Link>}
          <button type="button" className="post-act" data-done={shared ? "" : undefined} onClick={share}><Ico n={shared ? "check" : "share"} />{shared ? "Link copied" : "Share"}</button>
          <span className="post-pay">{s.pays ? "The writer is paid from the fee, you pay nothing extra" : s.notPaying === "insider" ? "Creator and team are paid as the team, not through posts" : s.notPaying === "closed" ? "The affiliate offer of this coin is closed" : s.notPaying === "sold" ? "The writer no longer holds enough to be paid" : ""}</span>
        </div>
      </div>
    </li>
  );
}

/** The box to write a post about `coin`. Holders (0.01% of the supply), the creator and accepted team may post. */
export function Compose({ coin, symbol, refPct }: { coin: Hex; symbol: string; refPct: number }) {
  const w = useWallet();
  const { origin } = useSite();
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const host = (() => { try { return [new URL(origin).host]; } catch { return []; } })();
  const clean = cleanShout({ text, link }, coin, host);
  const issue = typeof clean === "string" ? clean : null;

  async function send() {
    if (!w.address) return w.openModal();
    if (typeof clean === "string") return;
    const cl = await w.signer();
    if (!cl) return;
    setBusy(true);
    const timestamp = Math.floor(Date.now() / 1000);
    const id = toast({ kind: "wallet", title: "Post", text: "Sign the post in your wallet (no gas)" });
    try {
      const signature = await cl.signMessage({ account: cl.account!, message: shoutMessage(coin, clean, timestamp) });
      await api("/shout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin, author: w.address, text: clean.text, link: clean.link, timestamp, signature }) });
      toast({ id, kind: "ok", title: "Post", text: "Your post is up" });
      setText(""); setLink("");
      refresh("/shout");
    } catch (e) {
      toast({ id, kind: "fail", title: "Post", text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={SHOUT_MAX_TEXT + 40} rows={3} placeholder={`Why ${symbol}? Say it in your own words.`} aria-label="Your post" />
      <div className="compose-row">
        <label className="compose-link"><Ico n="link" /><input value={link} onChange={(e) => setLink(e.target.value)} maxLength={SHOUT_MAX_LINK} placeholder="One link, optional (https://…)" aria-label="Link" inputMode="url" autoComplete="off" spellCheck={false} /></label>
        <span className={`compose-count${text.length > SHOUT_MAX_TEXT ? " warn" : ""}`}>{text.length}/{SHOUT_MAX_TEXT}</span>
        <button className="btn btn-gold btn-sm" type="submit" disabled={busy || (!!w.address && (!!issue || !text.trim()))}>{busy ? <i className="spin" /> : null}{w.address ? "Post" : "Connect to post"}</button>
      </div>
      <p className="note">{text.trim() && issue && issue !== "textEmpty" ? <span className="warn">{ISSUE[issue]}</span> : refPct > 0 ? `Hold at least 100,000 ${symbol} to post. Whoever buys from your post first counts as brought by you: ${refPct}% of the fee of their trades is yours while the affiliate offer is open.` : `Hold at least 100,000 ${symbol} to post. The affiliate offer of this coin is closed, so posts pay nothing right now.`}</p>
    </form>
  );
}
