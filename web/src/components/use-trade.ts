"use client";
// One trade, start to finish, in the browser: read the wallet, build the steps with the shared code (the same code
// the tests use), then walk them: approval, free signature, the swap itself.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { api, txNow } from "@/lib/api";
import { linkMessage } from "@/lib/shared/affiliate";
import { hookAbi } from "@/lib/shared/chain";
import { readStoredRef, storedRefKey } from "@/lib/shared/referral";
import { permitMessage, quoteSwap, swapCall, swapSteps, TradeError, walletState, type JsonPermit, type Market, type Order, type WalletState } from "@/lib/shared/trade";
import { toast } from "./toast";
import { errorText, useTx, useWallet, xlayer } from "./wallet";

export type Stage = "" | "ask" | "link" | "approve" | "permit" | "swap";

export function useWalletState(m: Market | null, isBuy: boolean) {
  const { pub, address } = useWallet();
  const [state, setState] = useState<WalletState | null>(null);
  const key = m ? `${m.token}:${isBuy}:${address}` : "";
  const load = useCallback(async () => {
    if (!m || !address) return setState(null);
    try {
      setState(await walletState(pub, m, address, isBuy));
    } catch {
      /* keep the last reading */
    }
  }, [key, pub]);
  useEffect(() => {
    void load();
    const id = setInterval(() => { if (!document.hidden) void load(); }, 9000);
    return () => clearInterval(id);
  }, [load]);
  return { state, reload: load };
}

export type Quote = { key: string; out: bigint | null; error: "snipe" | "amount" | "network" | null };

export function useQuote(m: Market | null, isBuy: boolean, amountIn: bigint): Quote | null {
  const { pub } = useWallet();
  const [q, setQ] = useState<Quote | null>(null);
  const key = m ? `${m.token}:${isBuy}:${amountIn}` : "";
  useEffect(() => {
    if (!m || amountIn <= 0n) return setQ(null);
    let on = true;
    const ask = async () => {
      try {
        const out = await quoteSwap(pub, m, isBuy, amountIn);
        if (on) setQ({ key, out, error: null });
      } catch (e) {
        if (on) setQ({ key, out: null, error: e instanceof TradeError ? e.why : "network" });
      }
    };
    const first = setTimeout(ask, 220);
    const again = setInterval(() => { if (!document.hidden) void ask(); }, 6000);
    return () => { on = false; clearTimeout(first); clearInterval(again); };
  }, [key, pub]);
  return q && q.key === key ? q : null;
}

/** Remembers the link that brought this visitor to a coin (?ref=wallet), for 30 days. */
export function rememberRef(coin: string, ref: string | null) {
  if (!ref || !/^0x[0-9a-fA-F]{40}$/.test(ref)) return;
  try {
    localStorage.setItem(storedRefKey(coin), JSON.stringify({ referrer: ref, at: Math.floor(Date.now() / 1000) }));
  } catch { /* private mode: the link just does not stick */ }
}
const storedRef = (coin: string, buyer: string) => {
  try {
    return readStoredRef(localStorage.getItem(storedRefKey(coin)), Math.floor(Date.now() / 1000), buyer);
  } catch {
    return null;
  }
};

/** Who the contract says brought this wallet to `coin`, and whether a link is remembered here for a first buy. */
export function useBringer(coin: Hex): { by: Hex | null; link: boolean; reload: () => void } {
  const { pub, address, d } = useWallet();
  const [by, setBy] = useState<Hex | null>(null);
  const [link, setLink] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    setLink(storedRef(coin, address ?? "") !== null);
    setBy(null);
    if (!address) return;
    let on = true;
    pub.readContract({ abi: hookAbi, address: d.hook, functionName: "broughtBy", args: [coin, address] })
      .then((a) => { if (on) setBy(/^0x0{40}$/.test(a) ? null : a); })
      .catch(() => { /* the note is left out; the trade itself does not need it */ });
    return () => { on = false; };
  }, [coin, address, pub, d.hook, n]);
  return { by, link, reload: () => setN((x) => x + 1) };
}

/**
 * Which wallet a buy names as the one that brought it. The server decides (it knows the coin's team and whether a
 * post's writer still holds the coin), from the post the buyer clicked or the link that brought them earlier.
 * No answer = no wallet named: the part then stays with the creator side.
 */
export async function referrerFor(coin: Hex, buyer: Hex, post?: Hex | null): Promise<Hex | null> {
  const link = storedRef(coin, buyer);
  if (!post && !link) return null;
  try {
    const a = await api<{ referrer: Hex | null }>("/shout/referrer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin, buyer, post: post ?? undefined, link: link ?? undefined }) });
    return a.referrer ?? null;
  } catch {
    return null;
  }
}

type LinkWallet = Pick<ReturnType<typeof useWallet>, "pub" | "address" | "signer">;

/**
 * The buyer's own signature of the affiliate link, free and without gas. The hook ties a wallet to an affiliate
 * only with it, so nobody can tie a wallet (or a shared sender) that is not theirs. Asked once per coin and
 * affiliate and kept in this browser; asked only while the offer is open and the wallet is not tied yet. Without
 * it the buy still goes through and the affiliate is paid for this one trade.
 */
export async function linkFor(w: LinkWallet, market: Market, referrer: Hex | null | undefined, onAsk?: () => void): Promise<Hex | null> {
  if (!referrer || !w.address) return null;
  const key = `hextrace.link:${market.hook}:${market.token}:${w.address}:${referrer}`.toLowerCase();
  try {
    const kept = localStorage.getItem(key);
    if (kept && /^0x[0-9a-fA-F]{130}$/.test(kept)) return kept as Hex;
  } catch { /* private mode: ask again */ }
  let id: number | undefined;
  try {
    const [tied, bps] = await Promise.all([
      w.pub.readContract({ address: market.hook, abi: hookAbi, functionName: "broughtBy", args: [market.token, w.address] }),
      w.pub.readContract({ address: market.hook, abi: hookAbi, functionName: "affiliateBps", args: [market.token] }),
    ]);
    if (!/^0x0{40}$/.test(tied) || bps === 0n) return null;
    const cl = await w.signer();
    if (!cl) return null;
    onAsk?.();
    id = toast({ kind: "wallet", title: "Confirm the link", text: "Sign the message in your wallet (no gas)" });
    const signature = await cl.signTypedData({ account: cl.account!, ...linkMessage(market.hook, xlayer.id, market.token, referrer) });
    toast({ id, kind: "ok", title: "Confirm the link", text: "Signed" });
    try { localStorage.setItem(key, signature); } catch { /* private mode */ }
    return signature;
  } catch {
    if (id !== undefined) toast({ id, kind: "info", title: "Confirm the link", text: "Skipped. The buy goes on." });
    return null;
  }
}

export function useSwap() {
  const w = useWallet();
  const tx = useTx();
  const [stage, setStage] = useState<Stage>("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const set = (s: Stage) => { if (alive.current) setStage(s); };

  async function run(o: Order, words: { title: string; ok: string; symbolIn: string; post?: Hex | null }): Promise<boolean> {
    if (!w.address) { w.openModal(); return false; }
    try {
      set("ask");
      let order: Order = o;
      if (o.isBuy) {
        const referrer = await referrerFor(o.market.token, w.address, words.post);
        order = { ...o, referrer, link: await linkFor(w, o.market, referrer, () => set("link")) };
        set("ask");
      }
      const state = await walletState(w.pub, order.market, w.address, order.isBuy);
      const steps = await swapSteps(w.pub, order, w.address, state, txNow());
      let signed: { permit: JsonPermit; signature: Hex } | undefined;
      for (const s of steps) {
        if (s.kind === "approve") {
          set("approve");
          const call = s.call;
          const r = await tx.run(`Approve ${words.symbolIn}`, { to: call.to, data: call.data, value: BigInt(call.value) });
          if (!r) return false;
        } else if (s.kind === "permit") {
          set("permit");
          const cl = await w.signer();
          if (!cl) return false;
          const id = toast({ kind: "wallet", title: "Allow trading", text: "Sign the message in your wallet (no gas)" });
          try {
            const signature = await cl.signTypedData({ account: cl.account!, ...permitMessage(s.permit) });
            toast({ id, kind: "ok", title: "Allow trading", text: "Signed" });
            signed = { permit: s.permit, signature };
          } catch (e) {
            toast({ id, kind: "fail", title: "Allow trading", text: errorText(e) });
            return false;
          }
        } else {
          set("swap");
          const call = swapCall(order, signed);
          const r = await tx.run(words.title, call, words.ok);
          return r !== null;
        }
      }
      return false;
    } catch (e) {
      toast({ kind: "fail", title: words.title, text: errorText(e) });
      return false;
    } finally {
      set("");
    }
  }
  return { stage, step: tx.step, busy: stage !== "" || tx.busy, run };
}
