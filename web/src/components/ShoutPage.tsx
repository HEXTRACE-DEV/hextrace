"use client";
// Shout: a feed of posts about coins. Buying from a post pays its writer the coin's affiliate part of the fee.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Hex } from "viem";
import { api, useApi } from "@/lib/api";
import { affPct, type Coin, type ShoutPost } from "@/lib/types";
import { Compose, Post } from "./ShoutParts";
import { short } from "@/lib/format";
import { Art, Bone, Hexicon, Pick } from "./ui";
import { useWallet } from "./wallet";

type Page = { posts: ShoutPost[]; next: number | string | null };
type Folio = { positions: { coin: Coin; balance: string }[] };
const MIN_TO_POST = 100_000n * 10n ** 18n;

export function ShoutPage() {
  const w = useWallet();
  const [only, setOnly] = useState<"all" | "pays">("all");
  const first = useApi<Page>("/shout?limit=30", 10_000).data;
  const [older, setOlder] = useState<ShoutPost[]>([]);
  const [next, setNext] = useState<number | string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const folio = useApi<Folio>(w.address ? `/portfolio/${w.address}` : null, 30_000).data;
  const mineCoins = useApi<{ coins: Coin[] }>(w.address ? `/creator/${w.address}` : null, 30_000).data;
  const [coin, setCoin] = useState<Hex | "">("");

  const all = useMemo(() => {
    const seen = new Set<string>();
    return [...(first?.posts ?? []), ...older].filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  }, [first, older]);
  const posts = useMemo(() => all.filter((p) => only === "all" || p.pays), [all, only]);
  // what the loaded posts are about, and who writes the most (counted from the posts on this page)
  const hot = useMemo(() => {
    const m = new Map<string, { info: ShoutPost["coinInfo"]; n: number }>();
    for (const p of all) m.set(p.coin, { info: p.coinInfo, n: (m.get(p.coin)?.n ?? 0) + 1 });
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 5);
  }, [all]);
  const writers = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of all) m.set(p.author, (m.get(p.author) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [all]);
  const cursor = next === undefined ? (first?.next ?? null) : next;

  // the coins this wallet may post about: the ones it holds enough of, and the ones it made or has a seat in
  const can = useMemo(() => {
    const m = new Map<string, Coin>();
    for (const p of folio?.positions ?? []) if (BigInt(p.balance) >= MIN_TO_POST) m.set(p.coin.address, p.coin);
    for (const c of mineCoins?.coins ?? []) m.set(c.address, c);
    return [...m.values()];
  }, [folio, mineCoins]);
  useEffect(() => { if (can.length && !can.some((c) => c.address === coin)) setCoin(can[0]!.address); }, [can, coin]);
  const picked = can.find((c) => c.address === coin);

  async function more() {
    if (!cursor || loading) return;
    setLoading(true);
    try {
      const p = await api<Page>(`/shout?limit=30&before=${cursor}`);
      setOlder((o) => [...o, ...p.posts]);
      setNext(p.next ?? null);
    } catch {
      /* the button stays: try again */
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="sp">
      <div className="sp-feed">
        <header className="sp-top">
          <div><h1 className="h-page">Say why. Get paid when it lands.</h1></div>
          <div className="seg" role="group" aria-label="Which posts">
            <button type="button" aria-pressed={only === "all"} onClick={() => setOnly("all")}>All posts</button>
            <button type="button" aria-pressed={only === "pays"} onClick={() => setOnly("pays")}>Posts that pay</button>
          </div>
        </header>

        <section className="card sp-write" aria-label="Write a post">
          <span className="post-av">{w.address ? <Hexicon address={w.address} /> : <svg className="hexicon none" width={40} height={40} viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3.500 34.300 11.750v16.500L20 36.500 5.700 28.250v-16.500z" /></svg>}</span>
          <div className="sp-write-main">
            {!w.address ? (
              <><p className="sp-ask">What coin are you holding, and why?</p><p className="note">Posts are signed by your wallet. Signing is free and sends no transaction.</p><button type="button" className="btn btn-gold btn-sm" onClick={w.openModal}>Connect a wallet to post</button></>
            ) : !folio ? <Bone w="100%" h={120} r={12} /> : can.length === 0 ? (
              <><p className="sp-ask">Nothing to post about yet</p><p className="note">You can post about a coin once you hold at least 100,000 of it. <Link href="/">Find one on the board.</Link></p></>
            ) : (
              <>
                <Pick wide lead="About" value={coin as Hex} onChange={setCoin} options={can.map((c) => ({ value: c.address, label: c.symbol, note: c.name, icon: <span className="sp-ico"><Art src={c.image} /></span> }))} />
                {picked && <Compose coin={picked.address} symbol={picked.symbol} refPct={affPct(picked.platformBps, picked.refBps)} />}
              </>
            )}
          </div>
        </section>

        {!first ? <div className="sp-wait"><Bone w="100%" h={150} r={16} /><Bone w="100%" h={150} r={16} /></div> : posts.length === 0 ? <p className="empty">{only === "pays" ? "No paying posts right now." : "Nobody has posted yet. Hold a coin and tell people why."}</p> : (
          <ul className="posts sp-posts">{posts.map((s) => <Post key={s.id} s={s} withCoin />)}</ul>
        )}
        {cursor && posts.length > 0 && <button type="button" className="btn btn-line sp-more" disabled={loading} onClick={() => void more()}>{loading && <i className="spin" />}Older posts</button>}
      </div>

      <aside className="sp-side">
        {hot.length > 0 && (
          <section className="card sp-box">
            <h2>Talked about most</h2>
            <ol>
              {hot.map(({ info, n }, i) => (
                <li key={info.address}>
                  <Link href={`/coin/${info.address}`}>
                    <span className="sp-rank">{i + 1}</span><span className="sp-art"><Art src={info.image} /></span>
                    <span className="sp-name"><b>{info.name}</b><em>{n} {n === 1 ? "post" : "posts"}</em></span>
                    {info.refBps > 0 && <span className="aff-tag">Affiliate {affPct(info.platformBps, info.refBps)}%</span>}
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}
        {writers.length > 0 && (
          <section className="card sp-box">
            <h2>Most active writers</h2>
            <ol>
              {writers.map(([who, n], i) => (
                <li key={who}><div><span className="sp-rank">{i + 1}</span><Hexicon address={who} size={30} /><span className="sp-name"><b className="addr">{short(who, 6, 4)}</b></span><em>{n} {n === 1 ? "post" : "posts"}</em></div></li>
              ))}
            </ol>
          </section>
        )}
        <section className="card sp-how">
          <h2>How a post pays</h2>
          <ol>
            <li><b>1</b><span>You hold a coin and write why.</span></li>
            <li><b>2</b><span>Someone presses Buy on your post while the coin's affiliate offer is open.</span></li>
            <li><b>3</b><span>They count as brought by you: the affiliate part of the fee is yours on every trade they make in that coin. They pay nothing extra.</span></li>
          </ol>
          <p className="note">Creators and team wallets can post too, but are paid as the team, not through posts. At most 5 posts per coin a day.</p>
        </section>
      </aside>
    </div>
  );
}
