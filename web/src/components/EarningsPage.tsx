"use client";
// What the connected wallet has earned and can take out: from its own coins (creator or team), from sharing
// (links and posts), and what it holds. Waiting amounts are read from the contracts, not estimated.
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { useApi } from "@/lib/api";
import { ago, amount, pairName, short, tokens, units, usd } from "@/lib/format";
import { claimReferralCall } from "@/lib/shared/referral";
import { acceptCall, claimableOf, claimCall, readTeam, roleOf, type Role, type TeamState } from "@/lib/shared/team";
import type { Call } from "@/lib/shared/launch";
import { affPct, type Coin, type Payout } from "@/lib/types";
import { Explorer } from "./Shell";
import { Art, Bone, Hexicon, PairLogo, Tick } from "./ui";
import { useNow } from "@/lib/api";
import { useTx, useWallet } from "./wallet";

type CreatorView = { coins: Coin[]; earnedUsd: number; unclaimedUsd: number; invited: number; claims: Payout[] };
type RefView = {
  earnedUsd: number; waitingUsd: number;
  quotes: { quote: Hex; symbol: string; decimals: number; earned: string; claimed: string; trades: number; waiting: string | null; earnedUsd: number; waitingUsd: number | null }[];
  coins: { coin: { address: Hex; name: string; symbol: string; image?: string | null } | null; quote: Hex; earned: string; earnedUsd: number; trades: number; lastAt: string }[];
  headcount: number;
  people: { id: string; coin: { address: Hex; name: string; symbol: string } | null; trader: Hex; trades: number; earnedUsd: number; at: string; lastAt: string }[];
};
type Folio = { totalUsd: number; positions: { coin: Coin; balance: string; valueUsd: number }[] };
type Mine = { team: TeamState; role: Role; waiting: bigint };

/** An empty part of the page: what would stand here, and the way to it. */
function None({ title, text, href, go }: { title: string; text: ReactNode; href: string; go: string }) {
  return (
    <div className="ep-none">
      <svg viewBox="0 0 40 46" aria-hidden="true"><path d="M20 2 37 12v22L20 44 3 34V12z" /></svg>
      <div><b>{title}</b><p>{text}</p></div>
      <Link className="btn btn-line btn-sm" href={href}>{go}</Link>
    </div>
  );
}

export function EarningsPage() {
  const w = useWallet();
  const a = w.address;
  const creator = useApi<CreatorView>(a ? `/creator/${a}` : null, 12_000).data;
  const ref = useApi<RefView>(a ? `/referrer/${a}` : null, 12_000).data;
  const folio = useApi<Folio>(a ? `/portfolio/${a}` : null, 20_000).data;
  const tx = useTx();
  const now = useNow(20);
  const [mine, setMine] = useState<Record<string, Mine>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [by, setBy] = useState<"coin" | "person">("coin");
  const [all, setAll] = useState(false);

  // what this wallet is in each coin's team, and what it can take out, straight from the contracts
  const ids = creator?.coins.map((c) => c.address).join(",") ?? "";
  const stamp = creator?.coins.reduce((s, c) => s + Number(c.trades) + c.team.filter((t) => t.accepted).length, creator.claims.length) ?? 0;
  useEffect(() => {
    if (!a || !ids) return setMine({});
    let live = true;
    void Promise.all(
      ids.split(",").map(async (id) => {
        try {
          const team = await readTeam(w.pub, w.d, id as Hex);
          return [id, { team, role: roleOf(team, a), waiting: await claimableOf(w.pub, w.d, team, id as Hex, a) }] as const;
        } catch {
          return null;
        }
      }),
    ).then((rows) => { if (live) setMine(Object.fromEntries(rows.filter((r) => r !== null))); });
    return () => { live = false; };
  }, [a, ids, stamp, w.pub, w.d]);

  if (!a) {
    return (
      <div className="first-coin">
        <svg viewBox="0 0 120 120" aria-hidden="true"><path d="M60 12 101.57 36v48L60 108 18.43 84V36z" /></svg>
        <h2>Your earnings live in your wallet</h2>
        <p>Connect it to see what your coins, your team seats and your links have earned, and to take it out.</p>
        <button type="button" className="btn btn-gold" onClick={w.openModal}>Connect a wallet</button>
      </div>
    );
  }

  const send = async (key: string, title: string, call: Call, ok: string) => {
    setBusy(key);
    await tx.run(title, call, ok);
    setBusy(null);
  };
  // from the coins: what waits in the contracts right now (read above), plus what this wallet already took out
  const byId = new Map((creator?.coins ?? []).map((c) => [c.address, c]));
  const usdOf = (raw: string | bigint, coin: string) => { const c = byId.get(coin as Hex); return c ? units(raw, c.quoteDecimals) * c.quoteUsd : 0; };
  const coinsWaiting = (creator?.coins ?? []).reduce((s, c) => s + (mine[c.address] ? usdOf(mine[c.address]!.waiting, c.address) : 0), 0);
  const coinsTaken = (creator?.claims ?? []).filter((p) => p.kind === "CREATOR" || p.kind === "TEAM").reduce((s, p) => s + usdOf(p.amount, p.coin ?? ""), 0);
  const waitingUsd = coinsWaiting + (ref?.waitingUsd ?? 0);
  const held = folio?.positions.filter((p) => p.valueUsd >= 0.01); // what is left after "sell all" is not a holding
  const earnedUsd = coinsWaiting + coinsTaken + (ref?.earnedUsd ?? 0);

  return (
    <div className="ep">
      <section className="ep-top">
        <div className="ep-total">
          <header><Explorer kind="address" id={a}>{short(a, 6, 4)}</Explorer></header>
          <h1><Tick v={waitingUsd}>{usd(waitingUsd)}</Tick><small>waiting for you</small></h1>
          <p>Fees are not sent on their own. They wait in the contract, in the asset the coin is priced in, until you take them out. Only your wallet can.</p>
        </div>
        <dl className="ep-tiles">
          <div className="ep-tile"><dt>Earned so far</dt><dd>{usd(earnedUsd)}</dd></div>
          <div className="ep-tile"><dt>Coins you hold</dt><dd>{usd(folio?.totalUsd ?? 0)}</dd></div>
          <div className="ep-tile"><dt>From your coins</dt><dd>{usd(coinsWaiting + coinsTaken)}</dd></div>
          <div className="ep-tile"><dt>From affiliate</dt><dd>{usd(ref?.earnedUsd ?? 0)}</dd></div>
        </dl>
      </section>

      <div className="ep-cols">
        <section className="ep-block">
          <header><h2>From your coins</h2><span className="note">As the creator, or as a team wallet</span></header>
          {!creator ? <Bone w="100%" h={104} r={14} /> : creator.coins.length === 0 ? <None title="No coin of yours yet" text="Launch one and its fee shows up here, trade by trade. A team seat counts too." href="/launch" go="Launch a coin" /> : (
            <div className="ep-rows">
              {creator.coins.map((c) => {
                const m = mine[c.address];
                const sym = pairName(c.quoteSymbol);
                const role = m?.role;
                return (
                  <div className="ep-row" key={c.address}>
                    <Link className="ep-coin" href={`/coin/${c.address}`}><span className="ep-art"><Art src={c.image} /></span><span><b>{c.name}</b><em>{c.symbol} · fee {c.taxBps / 100}%{c.refBps > 0 ? ` · affiliate ${affPct(c.platformBps, c.refBps)}%` : ""}</em></span></Link>
                    <span className={`ep-role${role === "invited" ? " invited" : ""}`}>{role === "lead" ? (c.shared ? `Lead · ${(m!.team.leadBps / 100).toFixed(0)}%` : "Creator") : role === "seat" ? `Team · ${((m!.team.seats.find((s) => s.wallet === a.toLowerCase())?.bps ?? 0) / 100).toFixed(0)}%` : role === "invited" ? "Seat offered" : "–"}</span>
                    <span className="ep-num"><em>Waiting</em><b>{m ? `${amount(units(m.waiting, c.quoteDecimals))} ${sym}` : "…"}</b></span>
                    {role === "invited" ? (
                      <button type="button" className="btn btn-gold btn-sm" disabled={busy !== null} onClick={() => void send(`a${c.address}`, `Accept the ${c.symbol} seat`, acceptCall(w.d.split, c.address), "You are on the team")}>{busy === `a${c.address}` && <i className="spin" />}Accept seat</button>
                    ) : (
                      <button type="button" className="btn btn-line btn-sm" disabled={busy !== null || !m || m.waiting === 0n} onClick={() => void send(`c${c.address}`, `Take out ${c.symbol} fees`, claimCall(w.d, m!.team, c.address), `${amount(units(m!.waiting, c.quoteDecimals))} ${sym} is in your wallet`)}>{busy === `c${c.address}` && <i className="spin" />}Take out</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="ep-block">
          <header>
            <h2>From affiliate</h2>
            {ref && ref.people.length > 0 ? (
              <div className="seg" role="group" aria-label="Show affiliate earnings by">
                <button type="button" aria-pressed={by === "coin"} onClick={() => setBy("coin")}>Coins</button>
                <button type="button" aria-pressed={by === "person"} onClick={() => setBy("person")}>People ({ref.headcount})</button>
              </div>
            ) : <span className="note">Trades of the people you brought</span>}
          </header>
          {!ref ? <Bone w="100%" h={104} r={14} /> : ref.quotes.length === 0 ? <None title="Nothing through your links yet" text="Pick a coin with an open offer and share its link, or write a post about a coin you hold." href="/shout" go="Write a post" /> : (
            <>
              <div className="ep-chips">
                {ref.quotes.map((q) => (
                  <div className="ep-chip" key={q.quote}>
                    <PairLogo symbol={q.symbol} size={26} />
                    <span><em>{q.trades} trades paid you</em><b>{q.waiting === null ? "–" : amount(units(q.waiting, q.decimals))} {pairName(q.symbol)}</b></span>
                    <button type="button" className="btn btn-line btn-sm" disabled={busy !== null || !q.waiting || q.waiting === "0"} onClick={() => void send(`r${q.quote}`, `Take out ${pairName(q.symbol)} from affiliate`, claimReferralCall(w.d.hook, a, q.quote), "It is in your wallet")}>{busy === `r${q.quote}` && <i className="spin" />}Take out</button>
                  </div>
                ))}
              </div>
              {by === "coin" && <div className="tbl ep-tbl" role="table" aria-label="Coins that paid you">
                <div className="tbl-h" role="row"><span>Coin</span><span className="r">Trades</span><span className="r">Earned</span><span className="r">Last</span></div>
                {ref.coins.map((r, i) => (
                  <div className="tbl-r" role="row" key={i}>
                    <span className="ep-who">{r.coin ? <Link href={`/coin/${r.coin.address}`}><span className="ep-art"><Art src={r.coin.image} /></span>{r.coin.name} <em>{r.coin.symbol}</em></Link> : "–"}</span>
                    <span className="r">{r.trades}</span><span className="r">{usd(r.earnedUsd)}</span><span className="r">{ago(r.lastAt, now)}</span>
                  </div>
                ))}
              </div>}
            </>
          )}
          {ref && by === "person" && ref.people.length > 0 && (
            <div className="tbl ep-tbl ep-people" role="table" aria-label="People you brought">
              <div className="tbl-h" role="row"><span>Trader</span><span>Coin</span><span className="r">Trades</span><span className="r">Earned</span><span className="r">Last</span></div>
              {ref.people.slice(0, 50).map((p) => (
                <div className="tbl-r" role="row" key={p.id}>
                  <span className="ep-who"><Hexicon address={p.trader} size={24} /><Explorer kind="address" id={p.trader}>{short(p.trader, 6, 4)}</Explorer></span>
                  <span>{p.coin ? <Link href={`/coin/${p.coin.address}`}>{p.coin.symbol}</Link> : "–"}</span>
                  <span className="r">{p.trades}</span><span className="r">{usd(p.earnedUsd)}</span><span className="r">{ago(p.lastAt, now)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="ep-block">
        <header><h2>Coins you hold</h2>{folio && held && held.length > 0 && <><span className="note">{held.length} {held.length === 1 ? "coin" : "coins"}</span><strong>{usd(folio.totalUsd)}</strong></>}</header>
        {!held ? <Bone w="100%" h={104} r={14} /> : held.length === 0 ? <None title="No HEXTRACE coin in this wallet yet" text="Buy one on the board and it shows here with what it is worth now." href="/" go="See the board" /> : (
          <div className="ep-hold" data-all={all ? "" : undefined}>
            {held.map((p) => (
              <Link className="ep-pos" href={`/coin/${p.coin.address}`} key={p.coin.address}>
                <span className="ep-art"><Art src={p.coin.image} /></span>
                <span><b>{p.coin.symbol}</b><em>{tokens(p.balance)}</em></span>
                <strong>{usd(p.valueUsd)}</strong>
              </Link>
            ))}
          </div>
        )}
        {held && held.length > 8 && <button type="button" className={`btn btn-line btn-sm ep-more${held.length <= 14 ? " few" : ""}`} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${held.length}`}</button>}
      </section>
    </div>
  );
}
