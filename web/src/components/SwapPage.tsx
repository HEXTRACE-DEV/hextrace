"use client";
// Swap: buy a HEXTRACE coin with whatever the wallet holds, on X Layer or on another EVM network (not Solana), or
// sell a coin into the asset you want.
//   - Paying with the coin's own pair asset, or with OKB: one transaction on X Layer.
//   - Paying from another network (ETH on Base, BNB...): one confirmation on that network. A bridge brings OKB to
//     X Layer and buys the coin for this wallet in the same transaction; if the buy cannot happen, it refunds.
//   - Anything else (another token on X Layer, or no bridge route): convert first, then buy, each step signed.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createWalletClient, encodeFunctionData, formatUnits, http, parseUnits, toHex, type Hex } from "viem";
import { refresh, txNow, useApi } from "@/lib/api";
import { amount as fmt, dir, pairName, pct, units, usd } from "@/lib/format";
import { conversionApproval, conversionStatus, evmChains, isStale, MIN_CONVERT_USD, pairAsset, planSell, quoteConversion, sameAsset, spendAfterConversion, SwapError, tokenInfo, walletHoldings, type Asset, type Conversion, type Fetch } from "@/lib/shared/anyswap";
import { bridgeApproval, bridgeBuy, bridgeRate, bridgeStatus, okbToSpend, relayDoor, type BridgeDoor, type BridgeRate } from "@/lib/shared/bridge";
import { chainLogo } from "@/lib/chains";
import { CHAIN_ID, erc20Abi, NATIVE } from "@/lib/shared/chain";
import { deliverCall, simulateDelivery, type Delivery } from "@/lib/shared/deliver";
import type { Call } from "@/lib/shared/launch";
import { GAS_RESERVE, impactPct, quoteSwap, TradeError, walletState, withSlippage, type Market } from "@/lib/shared/trade";
import type { Coin } from "@/lib/types";
import { toast } from "./toast";
import { Art, Bone, Ico, PairLogo } from "./ui";
import { linkFor, referrerFor, useQuote, useSwap, useWalletState, type Quote } from "./use-trade";
import { errorText, useTx, useWallet, xlayer, type Eip1193 } from "./wallet";

type Thing = Asset & { symbol: string; name: string; decimals: number; amount: bigint | null; usd: number | null; logo: string | null; verified: boolean; practice?: boolean };
type Route = "direct" | "okb" | "bridge" | "convert";
type Step = "" | "route" | "approve" | "convert" | "arrive" | "trade" | "done";
const net: Fetch = (url, init) => fetch(url, init);
const SLIP = 300;
const NOBODY = "0x000000000000000000000000000000000000dEaD" as Hex; // prices can be asked before a wallet is connected
const WHY: Record<SwapError["why"], string> = { noRoute: "No route connects these two right now", tooSmall: `Too small: try at least $${MIN_CONVERT_USD}`, rate: "Too many requests, wait a moment", network: "Could not reach the route provider", answer: "The route provider gave no usable answer" };
const key = (a: Asset) => `${a.chainId}:${a.address.toLowerCase()}`;
const parse = (s: string, dec: number) => { try { return /^\d*\.?\d*$/.test(s) && s !== "" && s !== "." ? parseUnits(s.slice(0, s.includes(".") ? s.indexOf(".") + 1 + dec : undefined) as `${number}`, dec) : 0n; } catch { return 0n; } };
const secs = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);

/** Typed amounts stay readable: six decimals are enough, cut and never rounded up (tiny amounts keep all of theirs). */
const trim = (raw: bigint, dec: number) => {
  const full = formatUnits(raw, dec);
  const cut = full.includes(".") ? full.slice(0, full.indexOf(".") + 7).replace(/0+$/, "").replace(/\.$/, "") : full;
  return Number(cut) > 0 ? cut : full;
};

/** The bridge, asked through our own server so its key never reaches the browser. A server without a key says so
 *  once; from then on this visitor's browser asks the bridge's open endpoint itself. */
const door: BridgeDoor = (() => {
  let open: BridgeDoor | null = null;
  const read = async (r: Response) => {
    const j = (await r.json().catch(() => null)) as { why?: SwapError["why"]; error?: string; direct?: boolean } | null;
    if (!r.ok || !j) throw new SwapError(j?.why ?? (r.status === 429 ? "rate" : "answer"), j?.error);
    return j.direct ? null : j;
  };
  const go = (url: string, init?: RequestInit) => fetch(url, { ...init, cache: "no-store" }).catch((e) => { throw new SwapError("network", String(e)); });
  const direct = () => (open ??= relayDoor((url, init) => fetch(url, init)));
  return {
    quote: async (a, signal) => (open ? null : await read(await go("/api/bridge", { method: "POST", headers: { "content-type": "application/json" }, signal, body: JSON.stringify({ from: a.from, wallet: a.wallet, amount: a.amount.toString(), call: a.call ? { to: a.call.to, data: a.call.data, value: a.call.value.toString() } : undefined }) }))) ?? direct().quote(a, signal),
    status: async (id, signal) => (open ? null : await read(await go(`/api/bridge?id=${id}`, { signal }))) ?? direct().status(id, signal),
  };
})();

// The practice network has no other networks behind it. These stand in for a wallet that holds coins elsewhere,
// so the whole page can be tried: prices and the bridge's quote are live, the balances are not real.
const PRACTICE: { chainId: number; address: Hex; symbol: string; name: string; decimals: number; has: string; chain: string }[] = [
  { chainId: 1, address: NATIVE as Hex, symbol: "ETH", name: "Ether", decimals: 18, has: "1.5", chain: "Ethereum" },
  { chainId: 8453, address: NATIVE as Hex, symbol: "ETH", name: "Ether", decimals: 18, has: "0.8", chain: "Base" },
  { chainId: 42161, address: NATIVE as Hex, symbol: "ETH", name: "Ether", decimals: 18, has: "0.5", chain: "Arbitrum" },
  { chainId: 56, address: NATIVE as Hex, symbol: "BNB", name: "BNB", decimals: 18, has: "3", chain: "BNB Chain" },
  { chainId: 8453, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", name: "USD Coin", decimals: 6, has: "1000", chain: "Base" },
];

/** What a delivery of `okb` would bring `to` right now: asked 220 ms after the last change, then every 6 s. */
function useDelivery(m: Market | null, okb: bigint, to: Hex): Quote | null {
  const { pub } = useWallet();
  const [q, setQ] = useState<Quote | null>(null);
  const k = m ? `${m.token}:${okb}:${to}` : "";
  useEffect(() => {
    if (!m || okb <= 0n) return setQ(null);
    let on = true;
    const ask = async () => {
      try {
        const out = await simulateDelivery(pub, { market: m, amountOkb: okb, minOut: 0n, recipient: to, deadline: BigInt(txNow() + 900) });
        if (on) setQ({ key: k, out, error: null });
      } catch (e) {
        if (on) setQ({ key: k, out: null, error: e instanceof TradeError ? e.why : "network" });
      }
    };
    const first = setTimeout(ask, 220);
    const again = setInterval(() => { if (!document.hidden) void ask(); }, 6000);
    return () => { on = false; clearTimeout(first); clearInterval(again); };
  }, [k, pub]);
  return q && q.key === k ? q : null;
}

export function SwapPage() {
  const w = useWallet();
  const fork = w.d.network === "fork";
  const coins = useApi<Coin[]>("/coins?sort=trending&limit=80", 20_000).data;
  const [buying, setBuying] = useState(true);
  // the window a coin is picked in: which side it is for, and whether it is open
  const [slot, setSlot] = useState<"asset" | "coin">("asset");
  const [picking, setPicking] = useState(false);
  const [find, setFind] = useState("");
  const [coinId, setCoinId] = useState<Hex | null>(null);
  const [assetKey, setAssetKey] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [part, setPart] = useState<{ text: string; raw: bigint } | null>(null); // 25% / 50% / Max: the exact amount behind the shortened number
  const [held, setHeld] = useState<Thing[] | null>(null);
  const [practice, setPractice] = useState<Thing[]>([]);
  const [chains, setChains] = useState<Map<number, { name: string; logo: string | null }>>(new Map());
  const [conv, setConv] = useState<{ c: Conversion | null; err: string | null; busy: boolean }>({ c: null, err: null, busy: false });
  const [rate, setRate] = useState<{ k: string; r: BridgeRate | null; err: string | null }>({ k: "", r: null, err: null });
  const [rateTry, setRateTry] = useState(0);
  const [noBridge, setNoBridge] = useState<Set<string>>(new Set()); // assets the bridge has no route for: they go the two-step way
  const [step, setStep] = useState<Step>("");
  const [note, setNote] = useState("");
  const swap = useSwap();
  const tx = useTx();
  const flow = useRef(0);

  const coin = coins?.find((c) => c.address === coinId) ?? coins?.[0] ?? null;
  const market = useMemo<Market | null>(() => (coin ? { token: coin.address, quote: coin.quote, hook: w.d.hook } : null), [coin?.address, coin?.quote, w.d.hook]);
  const ws = useWalletState(market, buying);

  // ---- the practice network's stand-in coins, given their real names, prices and logos
  useEffect(() => {
    if (!fork) return;
    let on = true;
    setChains(new Map(PRACTICE.map((p) => [p.chainId, { name: p.chain, logo: null }])));
    void Promise.all(PRACTICE.map(async (p): Promise<Thing> => {
      const amount = parseUnits(p.has as `${number}`, p.decimals);
      const info = await tokenInfo(net, p).catch(() => null);
      return { chainId: p.chainId, address: p.address.toLowerCase() as Hex, symbol: p.symbol, name: p.name, decimals: p.decimals, amount, usd: info?.usd ? Number(p.has) * info.usd : null, logo: info?.logo ?? null, verified: true, practice: true };
    })).then((list) => { if (on) setPractice(list); });
    return () => { on = false; };
  }, [fork]);

  // ---- what the wallet holds
  useEffect(() => {
    if (!w.address) return setHeld(null);
    let on = true;
    const a = w.address;
    (async () => {
      try {
        if (fork) {
          const [okb, usdc] = await Promise.all([w.pub.getBalance({ address: a }), w.pub.readContract({ abi: erc20Abi, address: w.d.usdc, functionName: "balanceOf", args: [a] })]);
          if (on) setHeld([{ chainId: CHAIN_ID, address: NATIVE, symbol: "OKB", name: "OKB", decimals: 18, amount: okb, usd: null, logo: null, verified: true }, { chainId: CHAIN_ID, address: w.d.usdc.toLowerCase() as Hex, symbol: "USDC", name: "USD Coin", decimals: 6, amount: usdc, usd: null, logo: null, verified: true }]);
          return;
        }
        const [h, ch] = await Promise.all([walletHoldings(net, a), evmChains(net).catch(() => new Map())]);
        if (!on) return;
        setChains(ch);
        setHeld(h.filter((x) => ch.size === 0 || ch.has(x.chainId)));
      } catch {
        if (on) setHeld([]);
      }
    })();
    return () => { on = false; };
  }, [w.address, fork, w.pub, w.d.usdc, step === "done"]);

  // the usual assets first (they are always offered), then whatever else the wallet holds
  const wants = useMemo<Thing[]>(() => {
    const base: Thing[] = [
      { chainId: CHAIN_ID, address: NATIVE, symbol: "OKB", name: "OKB", decimals: 18, amount: null, usd: null, logo: null, verified: true },
      { chainId: CHAIN_ID, address: w.d.usdc.toLowerCase() as Hex, symbol: "USDC", name: "USD Coin", decimals: 6, amount: null, usd: null, logo: null, verified: true },
      ...(fork ? [] : ([[1, "ETH", "Ether"], [8453, "ETH", "Ether"], [42161, "ETH", "Ether"], [56, "BNB", "BNB"]] as const).map(([chainId, symbol, name]) => ({ chainId, address: NATIVE as Hex, symbol, name, decimals: 18, amount: null, usd: null, logo: null, verified: true }))),
    ];
    const seen = new Set(base.map(key));
    return [...base.map((b) => held?.find((h) => key(h) === key(b)) ?? b), ...(held ?? []).filter((h) => !seen.has(key(h)))];
  }, [held, fork, w.d.usdc]);
  // On the practice network: its stand-ins first when buying (that is what the page is for); a sale stays on X Layer.
  const list = fork ? (buying ? [...practice, ...wants] : wants) : buying ? (held ?? wants) : wants;
  const pair = coin ? pairAsset(coin.quote) : null;
  const asset = list.find((x) => key(x) === assetKey) ?? (fork && buying ? practice[0] : undefined) ?? (pair ? list.find((x) => key(x) === key(pair)) : undefined) ?? list[0] ?? null;
  const chainName = (id: number) => (id === CHAIN_ID ? "X Layer" : (chains.get(id)?.name ?? `Network ${id}`));

  // ---- which way the money goes
  const route: Route | null = !coin || !asset || !pair ? null
    : !buying ? (planSell(coin.quote, asset).kind === "direct" ? "direct" : "convert")
    : sameAsset(asset, pair) ? "direct"
    : asset.chainId === CHAIN_ID && asset.address === NATIVE ? "okb"
    : asset.chainId !== CHAIN_ID && !noBridge.has(key(asset)) ? "bridge" : "convert";
  const direct = route === "direct";
  const one = route !== "convert"; // one confirmation, nothing to explain step by step

  // ---- the numbers
  const who = w.address ?? NOBODY;
  const decIn = buying ? (asset?.decimals ?? 18) : 18;
  const amountIn = part && part.text === text ? part.raw : parse(text.replace(",", "."), decIn);
  const sellOut = useQuote(market, false, !buying ? amountIn : 0n);

  // bridge: how much OKB the amount brings to X Layer (asked again every half minute)
  const rateKey = route === "bridge" && asset && amountIn > 0n ? `${key(asset)}:${amountIn}:${who}` : "";
  useEffect(() => {
    if (!rateKey || !asset) return;
    const ac = new AbortController();
    const from = { chainId: asset.chainId, address: asset.address };
    const ask = () => bridgeRate(door, { from, wallet: who, amount: amountIn }, ac.signal)
      .then((r) => setRate({ k: rateKey, r, err: null }))
      .catch((e) => {
        if (ac.signal.aborted) return;
        // no bridge for this asset: the two-step way may still know one (not on the practice network)
        if (e instanceof SwapError && e.why === "noRoute" && !fork) return setNoBridge((s) => new Set(s).add(key(from)));
        setRate({ k: rateKey, r: null, err: e instanceof SwapError ? WHY[e.why] : "Could not get a price" });
      });
    const t = setTimeout(ask, 500);
    const again = setInterval(() => { if (!document.hidden && flow.current === 0) void ask(); }, 30_000);
    return () => { ac.abort(); clearTimeout(t); clearInterval(again); };
  }, [rateKey, rateTry]);
  // the bridge was busy: ask once more a little later, by itself
  useEffect(() => {
    if (rate.k !== rateKey || rate.err !== WHY.rate) return;
    const t = setTimeout(() => setRateTry((n) => n + 1), 12_000);
    return () => clearTimeout(t);
  }, [rate, rateKey]);
  const bridge = rate.k === rateKey ? rate : { k: "", r: null, err: null };
  const okbIn = route === "okb" ? amountIn : route === "bridge" && bridge.r ? okbToSpend(bridge.r.okb) : 0n;
  const delivery = useDelivery(market, buying ? okbIn : 0n, who);

  // two-step way: the conversion in front of a buy, or behind a sale
  const toConvert = buying ? amountIn : sellOut?.out ? withSlippage(sellOut.out, SLIP) : 0n;
  const from = pair && asset ? (buying ? asset : pair) : null;
  const to = pair && asset ? (buying ? pair : asset) : null;
  const convKey = route === "convert" && from && to && toConvert > 0n && w.address ? `${key(from)}>${key(to)}:${toConvert}` : "";
  useEffect(() => {
    if (!convKey || !from || !to || !w.address) return setConv({ c: null, err: null, busy: false });
    const ac = new AbortController();
    setConv((x) => ({ ...x, busy: true, err: null }));
    const ask = () => quoteConversion(net, { from, to, amountIn: toConvert, wallet: w.address!, now: Date.now() }, ac.signal).then((c) => setConv({ c, err: null, busy: false })).catch((e) => { if (!ac.signal.aborted) setConv({ c: null, err: e instanceof SwapError ? WHY[e.why] : "Could not get a route", busy: false }); });
    const t = setTimeout(ask, 500);
    const again = setInterval(() => { if (!document.hidden && flow.current === 0) void ask(); }, 30_000);
    return () => { ac.abort(); clearTimeout(t); clearInterval(again); };
  }, [convKey]);
  const buyOut = useQuote(market, true, buying && (direct || route === "convert") ? (direct ? amountIn : (conv.c?.amountOutMin ?? 0n)) : 0n);
  const viaOkb = route === "okb" || route === "bridge";
  const poolQuote = !buying ? sellOut : viaOkb ? delivery : buyOut;
  const getRaw = buying ? (poolQuote?.out ?? null) : direct ? (sellOut?.out ?? null) : (conv.c?.amountOut ?? null);
  const getDec = buying ? 18 : (asset?.decimals ?? 18);
  const okbFree = ws.state ? (ws.state.native > GAS_RESERVE ? ws.state.native - GAS_RESERVE : 0n) : null;
  const have = !buying ? (ws.state?.token ?? null) : direct ? (ws.state ? (coin!.quoteKind === "native" ? okbFree : ws.state.quote) : null) : route === "okb" ? okbFree : (asset?.amount ?? null);

  // how far the price moves: known whenever the amount that reaches the pool is known in the pool's own asset
  const spend = !buying || direct ? amountIn : route === "convert" ? (conv.c?.amountOutMin ?? 0n) : coin?.quoteKind === "native" ? okbIn : 0n;
  const impact = coin && spend > 0n && poolQuote?.out ? impactPct(buying, spend, poolQuote.out, coin.taxBps, BigInt(coin.priceE18)) : null;
  const least = getRaw === null || amountIn === 0n ? null : buying || direct ? withSlippage(getRaw, SLIP) : (conv.c?.amountOutMin ?? null);
  // dollars: the pair assets from the coins' own prices, everything else from what the wallet reading said
  const unitUsd = (x: Thing): number | null => {
    const q = coins?.find((c) => key(pairAsset(c.quote)) === key(x))?.quoteUsd;
    if (q) return q;
    const n = x.amount ? units(x.amount, x.decimals) : 0;
    return x.usd !== null && n > 0 ? x.usd / n : null;
  };
  const worth = (x: Thing) => x.usd ?? (x.amount !== null && unitUsd(x) !== null ? units(x.amount, x.decimals) * unitUsd(x)! : null);
  const assetUsd = asset ? unitUsd(asset) : null;
  const inUsd = buying ? assetUsd : (coin?.priceUsd ?? null);
  const outUsd = buying ? (coin?.priceUsd ?? null) : assetUsd;
  const payUsd = amountIn > 0n && inUsd !== null ? units(amountIn, decIn) * inUsd : null;
  const getUsd = getRaw !== null && amountIn > 0n && outUsd !== null ? units(getRaw, getDec) * outUsd : null;
  const most = have === null ? null : buying && asset?.address === NATIVE && (route === "bridge" || route === "convert") ? (have * 98n) / 100n : have;
  // the rate this very order gets when there is one, the market's otherwise
  const rateText = !coin || !asset ? "–" : getRaw !== null && amountIn > 0n
    ? (buying ? `1 ${asset.symbol} ≈ ${fmt(units(getRaw, 18) / units(amountIn, decIn))} ${coin.symbol}` : `1 ${coin.symbol} ≈ ${fmt(units(getRaw, getDec) / units(amountIn, 18))} ${asset.symbol}`)
    : assetUsd && coin.priceUsd > 0 ? `1 ${asset.symbol} ≈ ${fmt(assetUsd / coin.priceUsd)} ${coin.symbol}` : "–";

  const why = !coin || !asset ? "Pick what to swap" : amountIn === 0n ? "Enter an amount"
    : w.address && have !== null && amountIn > have ? `Not enough ${buying ? asset.symbol : coin.symbol}`
    : poolQuote?.error === "snipe" ? "Above the slow-start limit"
    : route === "bridge" && bridge.err ? bridge.err
    : route === "convert" && conv.err ? conv.err
    : route === "convert" && fork ? "Not on the practice network"
    : poolQuote?.error === "amount" ? "The pool cannot fill this amount"
    : getRaw === null ? "Getting the price…" : null;
  const busy = step !== "" && step !== "done";

  // ---- sending on another network goes through the wallet's own provider
  async function rawWait(p: Eip1193, hash: Hex): Promise<boolean> {
    for (let i = 0; i < 200; i++) {
      const r = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null)) as { status?: string } | null;
      if (r?.status) return r.status === "0x1";
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    return false;
  }
  async function rawSend(p: Eip1193, title: string, t: { to: Hex; data: Hex; value: bigint }): Promise<Hex | null> {
    const id = toast({ kind: "wallet", title, text: "Confirm in your wallet" });
    try {
      const hash = (await p.request({ method: "eth_sendTransaction", params: [{ from: w.address, to: t.to, data: t.data, value: toHex(t.value) }] })) as Hex;
      toast({ id, kind: "pending", title, text: "Waiting for the network" });
      if (!(await rawWait(p, hash))) throw new Error("The transaction was reverted");
      toast({ id, kind: "ok", title, text: "Confirmed" });
      return hash;
    } catch (e) {
      toast({ id, kind: "fail", title, text: errorText(e) });
      return null;
    }
  }
  const allowanceOn = async (p: Eip1193, token: Hex, spender: Hex) => {
    const raw = (await p.request({ method: "eth_call", params: [{ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [w.address!, spender] }) }, "latest"] })) as Hex;
    return BigInt(raw === "0x" ? 0 : raw);
  };

  /** Runs one conversion to the end. Resolves to what arrived (raw units of `c.to`), or null. */
  async function convert(c0: Conversion, sym: string): Promise<bigint | null> {
    const a = w.address!;
    const c = isStale(c0, Date.now()) ? await quoteConversion(net, { from: c0.from, to: c0.to, amountIn: c0.amountIn, wallet: a, now: Date.now() }) : c0;
    const title = `Convert ${sym}`;
    if (c.tx.chainId === CHAIN_ID) {
      const bal = () => (c.to.address === NATIVE ? w.pub.getBalance({ address: a }) : w.pub.readContract({ abi: erc20Abi, address: c.to.address, functionName: "balanceOf", args: [a] }));
      const before = await bal();
      if (c.spender) {
        const ok = conversionApproval(c, await w.pub.readContract({ abi: erc20Abi, address: c.from.address, functionName: "allowance", args: [a, c.spender] }));
        if (ok) { setStep("approve"); if (!(await tx.run(`Approve ${sym}`, { to: ok.to, data: ok.data, value: 0n }))) return null; }
      }
      setStep("convert");
      const r = await tx.run(title, { to: c.tx.to, data: c.tx.data, value: c.tx.value }, "Converted");
      if (!r) return null;
      const got = (await bal()) - before;
      return got > 0n ? got : c.amountOutMin;
    }
    const p = await w.providerOn(c.tx.chainId);
    if (!p) { toast({ kind: "fail", title, text: "This wallet cannot sign on that network here" }); return null; }
    if (c.spender) {
      const ok = conversionApproval(c, await allowanceOn(p, c.from.address, c.spender));
      if (ok) { setStep("approve"); if (!(await rawSend(p, `Approve ${sym}`, ok))) return null; }
    }
    setStep("convert");
    const hash = await rawSend(p, title, c.tx);
    if (!hash) return null;
    setStep("arrive");
    for (let i = 0; i < 240; i++) {
      const s = await conversionStatus(net, c, hash).catch(() => null);
      if (s?.state === "done") return s.received ?? c.amountOutMin;
      if (s?.state === "refunded" || s?.state === "failed") { toast({ kind: "fail", title, text: s.state === "refunded" ? "The route sent your money back. Nothing was bought." : "The route failed. Check the wallet on the sending network." }); return null; }
      setNote(`On its way to ${chainName(c.to.chainId)}… ${Math.round((i * 5) / 60)} min`);
      await new Promise((ok) => setTimeout(ok, 5000));
    }
    toast({ kind: "info", title, text: "Still on its way. It will arrive in your wallet; buy the coin then." });
    return null;
  }

  /** The buy as one call that brings the coin to this wallet, priced a moment ago and protected by a minimum. */
  async function delivery_(c: Coin, m: Market, okb: bigint, own = false): Promise<{ call: Call; out: bigint }> {
    const referrer = await referrerFor(c.address, w.address!);
    // Only a buy this wallet sends itself can tie it to the link; one that a bridge delivers pays the link for this trade.
    const link = own ? await linkFor(w, m, referrer) : null;
    const order: Delivery = { market: m, amountOkb: okb, minOut: 0n, recipient: w.address!, deadline: BigInt(txNow() + 1200), referrer, link };
    const out = await simulateDelivery(w.pub, order);
    return { call: deliverCall({ ...order, minOut: withSlippage(out, SLIP) }), out };
  }

  /** Practice network only: a test wallet stands in for the bridge and sends the very call the bridge would. */
  async function practiceFill(title: string, call: Call, done: string): Promise<boolean> {
    const id = toast({ kind: "pending", title, text: "Practice: a test wallet plays the bridge" });
    try {
      const m = await import("@/lib/devwallet");
      const filler = m.PRACTICE_FILLER;
      const need = call.value + 10n ** 17n;
      if ((await w.pub.getBalance({ address: filler.address })) < need) {
        const bank = [...m.DEV_WALLETS].reverse().find((x) => x.account.address.toLowerCase() !== w.address!.toLowerCase())!.account;
        await w.pub.waitForTransactionReceipt({ hash: await createWalletClient({ account: bank, chain: xlayer, transport: http("/api/rpc") }).sendTransaction({ to: filler.address, value: need * 3n }) });
      }
      const hash = await createWalletClient({ account: filler, chain: xlayer, transport: http("/api/rpc") }).sendTransaction({ to: call.to, data: call.data, value: call.value });
      const r = await w.pub.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("The buy was reverted");
      toast({ id, kind: "ok", title, text: done });
      return true;
    } catch (e) {
      toast({ id, kind: "fail", title, text: errorText(e) });
      return false;
    }
  }

  /** From another network: one confirmation there, and the coin arrives here. */
  async function bridged(c: Coin, m: Market, a: Thing): Promise<boolean> {
    const title = `Buy ${c.symbol}`;
    const from = { chainId: a.chainId, address: a.address };
    setStep("route");
    const fresh = bridge.r && w.address && Date.now() - bridge.r.at < 20_000 ? bridge.r : await bridgeRate(door, { from, wallet: w.address!, amount: amountIn });
    let okb = okbToSpend(fresh.okb);
    let d = await delivery_(c, m, okb);
    const bought = (out: bigint) => `About ${fmt(units(out, 18))} ${c.symbol} in your wallet`;
    if (fork) { setStep("arrive"); return practiceFill(title, d.call, bought(d.out)); }
    let b = await bridgeBuy(door, { from, wallet: w.address!, amount: okb, call: d.call }, Date.now());
    if (b.pay > amountIn) {
      // the bridge asks more than was kept aside for it: buy a little less, so the typed amount covers it
      okb = (((okb * amountIn) / b.pay) * 998n) / 1000n;
      d = await delivery_(c, m, okb);
      b = await bridgeBuy(door, { from, wallet: w.address!, amount: okb, call: d.call }, Date.now());
      if (b.pay > amountIn) throw new SwapError("answer");
    }
    const p = await w.providerOn(a.chainId);
    if (!p) { toast({ kind: "fail", title, text: "This wallet cannot sign on that network here" }); return false; }
    if (b.spender) {
      const ok = bridgeApproval(b, a.address, await allowanceOn(p, a.address, b.spender));
      if (ok) { setStep("approve"); if (!(await rawSend(p, `Approve ${a.symbol}`, ok))) return false; }
    }
    setStep("convert");
    if (!(await rawSend(p, title, b.deposit))) return false;
    setStep("arrive");
    const id = toast({ kind: "pending", title, text: `Buying on X Layer…` });
    for (let i = 0; i < 280; i++) {
      const s = await bridgeStatus(door, b.requestId).catch(() => null);
      if (s?.state === "done") { toast({ id, kind: "ok", title, text: bought(d.out) }); return true; }
      if (s?.state === "refunded") { toast({ id, kind: "fail", title, text: `The price moved too far. Your ${a.symbol} was sent back on ${chainName(a.chainId)}.` }); return false; }
      await new Promise((ok) => setTimeout(ok, 2500));
    }
    toast({ id, kind: "info", title, text: `Still on its way: the coin arrives in your wallet, or your ${a.symbol} comes back.` });
    return false;
  }

  async function go() {
    if (!w.address) return w.openModal();
    if (why || !coin || !asset || !market || !route) return;
    const id = ++flow.current;
    setNote("");
    try {
      if (buying && route === "bridge") {
        if (!(await bridged(coin, market, asset))) return setStep("");
      } else if (buying && route === "okb") {
        setStep("trade");
        const d = await delivery_(coin, market, amountIn, true);
        if (!(await tx.run(`Buy ${coin.symbol}`, d.call, `Bought ${fmt(units(d.out, 18))} ${coin.symbol}`))) return setStep("");
      } else if (buying) {
        let spend = amountIn;
        if (route === "convert") {
          if (!conv.c) return;
          setStep("route");
          const got = await convert(conv.c, asset.symbol);
          if (got === null) return setStep("");
          const st = await walletState(w.pub, market, w.address, true);
          spend = spendAfterConversion(got, coin.quoteKind === "native" ? st.native : st.quote, coin.quote, GAS_RESERVE);
          if (spend <= 0n) return setStep("");
        }
        setStep("trade");
        const out = await quoteSwap(w.pub, market, true, spend);
        const ok = await swap.run({ market, isBuy: true, amountIn: spend, minOut: withSlippage(out, SLIP), deadline: BigInt(txNow() + 900) }, { title: `Buy ${coin.symbol}`, ok: `Bought ${fmt(units(out, 18))} ${coin.symbol}`, symbolIn: pairName(coin.quoteSymbol) });
        if (!ok) return setStep(""); // the amount stays, so it can be tried again
      } else {
        setStep("trade");
        const out = await quoteSwap(w.pub, market, false, amountIn);
        const min = withSlippage(out, SLIP);
        const ok = await swap.run({ market, isBuy: false, amountIn, minOut: min, deadline: BigInt(txNow() + 900) }, { title: `Sell ${coin.symbol}`, ok: `Sold for ${fmt(units(out, coin.quoteDecimals))} ${pairName(coin.quoteSymbol)}`, symbolIn: coin.symbol });
        if (!ok) return setStep("");
        if (route === "convert") {
          setStep("route");
          const c = await quoteConversion(net, { from: pairAsset(coin.quote), to: asset, amountIn: min, wallet: w.address, now: Date.now() });
          if ((await convert(c, pairName(coin.quoteSymbol))) === null) return setStep("");
        }
      }
      setStep("done");
      setText("");
      void ws.reload();
      refresh("/coins");
    } catch (e) {
      toast({ kind: "fail", title: "Swap", text: e instanceof SwapError ? WHY[e.why] : e instanceof TradeError ? (e.why === "snipe" ? "Above the slow-start limit" : "The pool cannot fill this amount") : errorText(e) });
      setStep("");
    } finally {
      if (flow.current === id) flow.current = 0;
    }
  }
  useEffect(() => { if (step === "done") { const t = setTimeout(() => setStep(""), 2600); return () => clearTimeout(t); } }, [step]);

  const label = step === "route" ? (route === "bridge" ? "Getting the final price…" : "Preparing the route…") : step === "approve" ? "Approve in your wallet" : step === "convert" ? "Confirm in your wallet" : step === "arrive" ? (route === "bridge" ? "Buying on X Layer…" : note || "On its way…") : step === "trade" ? (swap.stage === "approve" ? "Approve in your wallet" : swap.stage === "permit" || swap.stage === "link" ? "Sign in your wallet" : "Confirm in your wallet") : step === "done" ? "Done"
    : !w.address ? "Connect a wallet" : (why ?? (buying ? `Buy ${coin?.symbol ?? ""}` : `Sell ${coin?.symbol ?? ""}`));
  const pairSym = coin ? pairName(coin.quoteSymbol) : "";
  const lines: [string, string, boolean][] = !coin || !asset || route !== "convert" ? [] : buying
    ? [[`Convert ${asset.symbol} into ${pairSym}`, conv.c ? `${conv.c.via} · about ${secs(conv.c.seconds)} · costs ${usd(conv.c.feeUsd + conv.c.gasUsd)}` : conv.busy ? "finding a route…" : (conv.err ?? "enter an amount"), step === "approve" || step === "convert" || step === "arrive" || step === "route"], [`Buy ${coin.symbol} with ${pairSym}`, `in its own pool · fee ${coin.taxBps / 100}%`, step === "trade"]]
    : [[`Sell ${coin.symbol} for ${pairSym}`, `in its own pool · fee ${coin.taxBps / 100}%`, step === "trade"], [`Convert ${pairSym} into ${asset.symbol}`, conv.c ? `${conv.c.via} · costs ${usd(conv.c.feeUsd + conv.c.gasUsd)}` : conv.busy ? "finding a route…" : (conv.err ?? "enter an amount"), step === "route" || step === "approve" || step === "convert" || step === "arrive"]];
  const foot = route === "bridge" ? (fork ? "Practice network: the price is live, the balance is not. A test wallet plays the bridge." : `One confirmation on ${asset ? chainName(asset.chainId) : "your network"}. If the price moves too far, your ${asset?.symbol ?? "money"} is sent back.`)
    : one ? "One transaction in your wallet." : fork ? "Practice network: a sale ends in the coin's own pair here." : "Each step is its own transaction. If a conversion cannot finish, the route sends your money back.";

  const q = find.trim().toLowerCase();
  const shown = list.filter((x) => !q || `${x.symbol} ${x.name} ${chainName(x.chainId)}`.toLowerCase().includes(q)).slice(0, 60);
  const shownCoins = (coins ?? []).filter((c) => !q || `${c.symbol} ${c.name} ${c.address}`.toLowerCase().includes(q)).slice(0, 60);
  const open = (side: "asset" | "coin") => { setSlot(side); setFind(""); setPicking(true); };
  const pickCoin = (c: Coin) => { setCoinId(c.address); setPart(null); if (fork && !buying) setAssetKey(null); setPicking(false); }; // practice network: a sale ends in the coin's own pair
  const pickAsset = (x: Thing) => { setAssetKey(key(x)); setPart(null); setText(""); setPicking(false); };
  const assetChip = (
    <button type="button" className="sw-chip" aria-haspopup="dialog" onClick={() => open("asset")}>
      {asset ? <><Logo t={asset} chain={chainLogo(asset.chainId, chains.get(asset.chainId)?.logo)} /><span><b>{asset.symbol}</b><em>{chainName(asset.chainId)}</em></span></> : <b>Pick</b>}<Ico n="down" />
    </button>
  );
  const coinChip = (
    <button type="button" className="sw-chip" aria-haspopup="dialog" onClick={() => open("coin")}>
      {coin ? <><span className="sw-art"><Art src={coin.image} /></span><span><b>{coin.symbol}</b><em>{coin.name}</em></span></> : <b>Pick</b>}<Ico n="down" />
    </button>
  );

  return (
    <div className="sw">
      <header className="sw-head"><h1 className="h-page">{buying ? "Pay with anything you hold" : "Sell into what you want"}</h1><p className="sw-sub">{buying ? "ETH, BNB, USDC or OKB, from any network. The coin lands in your wallet on X Layer." : "Sell a coin and leave with the asset you want."}</p></header>
      <section className="sw-box card" aria-label="Swap">
        <label className="sw-field">
          <span className="sw-cap"><span>You pay</span>{have !== null && w.address && <span>{asset?.practice && buying ? "Practice balance" : "Balance"} <b>{fmt(units(have, decIn))}</b></span>}</span>
          <span className="sw-row"><input inputMode="decimal" placeholder="0" autoComplete="off" value={text} onChange={(e) => { if (/^\d*[.,]?\d*$/.test(e.target.value)) setText(e.target.value); }} aria-label="Amount you pay" />{buying ? assetChip : coinChip}</span>
          <span className="sw-foot"><span>{payUsd !== null ? usd(payUsd) : "$0"}</span>
            {w.address && most !== null && most > 0n && <span className="sw-parts">{([[25n, "25%"], [50n, "50%"], [100n, "Max"]] as const).map(([p, l]) => <button key={l} type="button" onClick={() => { const raw = (most * p) / 100n; const t = trim(raw, decIn); setPart({ text: t, raw }); setText(t); }}>{l}</button>)}</span>}
          </span>
        </label>
        <button type="button" className="sw-flip" aria-label="Swap the direction" onClick={() => { setBuying((b) => !b); setText(""); setPart(null); setAssetKey(null); }}><Ico n="swap" /></button>
        <div className="sw-field">
          <span className="sw-cap"><span>You get</span></span>
          <span className="sw-row"><output className={amountIn > 0n && getRaw === null && !why ? "wait" : ""}>{getRaw !== null ? fmt(units(getRaw, getDec)) : "0"}</output>{buying ? coinChip : assetChip}</span>
          <span className="sw-foot"><span>{getUsd !== null ? `about ${usd(getUsd)}` : "$0"}</span></span>
        </div>

        <dl className="sw-facts">
          <div><dt>Rate</dt><dd>{rateText}</dd></div>
          <div><dt>Coin fee</dt><dd>{coin ? `${coin.taxBps / 100}%` : "–"}</dd></div>
          {route === "bridge" && <div><dt>Bridge from {asset ? chainName(asset.chainId) : ""}</dt><dd>{bridge.r ? `about ${secs(bridge.r.seconds)} · costs ${usd(bridge.r.costUsd)}` : "–"}</dd></div>}
          {(impact !== null || !viaOkb) && <div><dt>Price moves by</dt><dd className={impact !== null && impact >= 5 ? "warn" : ""}>{impact !== null ? `${impact}%` : "–"}</dd></div>}
          <div><dt>You get at least</dt><dd>{least !== null ? `${fmt(units(least, getDec))} ${buying ? (coin?.symbol ?? "") : (asset?.symbol ?? "")}` : "–"}</dd></div>
        </dl>
        {lines.length > 1 && (
          <ol className="sw-path" aria-label="What will happen">
            {lines.map(([a, b, live], i) => <li key={i} className={live ? "live" : step === "done" ? "ok" : ""}><i aria-hidden="true">{i + 1}</i><span><b>{a}</b><em>{b}</em></span></li>)}
          </ol>
        )}

        <button type="button" className={`btn btn-wide ${!w.address ? "btn-gold" : why && !busy ? "btn-soft sw-idle" : buying ? "btn-up" : "btn-down"}`} disabled={busy || (!!w.address && !!why)} onClick={() => void go()}>{busy && <i className="spin" />}{label}</button>
        <p className="sw-note">{foot}</p>
      </section>

      <PickWindow open={picking} onClose={() => setPicking(false)} title={slot === "coin" ? (buying ? "Coin to buy" : "Coin to sell") : buying ? "Pay with" : "Turn it into"}
        find={find} onFind={setFind} hint={slot === "coin" ? "Name, ticker or address" : "Coin or network"} caps={slot === "coin" ? ["Coin", "Market cap"] : ["Coin", fork && buying ? "Practice balance" : "In your wallet"]}
        onFirst={() => { if (slot === "coin") { if (shownCoins[0]) pickCoin(shownCoins[0]); } else if (shown[0]) pickAsset(shown[0]); }}>
        {slot === "coin" ? (!coins ? <li className="pw-wait"><Bone w="100%" h={220} r={12} /></li> : shownCoins.length === 0 ? <li className="pw-empty"><p>No coin matches.</p></li> : shownCoins.map((c) => (
          <li key={c.address}><button type="button" aria-pressed={coin?.address === c.address} onClick={() => pickCoin(c)}>
            <span className="sw-art"><Art src={c.image} /></span>
            <span className="pw-name"><b>{c.symbol}</b><em>{c.name}</em></span>
            <span className="pw-num"><b>{usd(c.mcapUsd)}</b><em><i className={dir(c.change24h)}>{pct(c.change24h)}</i><PairLogo symbol={c.quoteSymbol} size={13} />{pairName(c.quoteSymbol)}</em></span>
          </button></li>
        ))) : <>
          {!w.address && buying && !fork && <li className="pw-connect"><p>Connect a wallet to see everything you can pay with.</p><button type="button" className="btn btn-gold btn-sm" onClick={() => { setPicking(false); w.openModal(); }}>Connect</button></li>}
          {w.address && held === null && buying && !fork ? <li className="pw-wait"><Bone w="100%" h={220} r={12} /></li> : shown.length === 0 ? <li className="pw-empty"><p>{buying && !q ? "Nothing found in this wallet." : "Nothing matches."}</p></li> : shown.map((x) => (
            <li key={key(x)}><button type="button" aria-pressed={!!asset && key(asset) === key(x)} onClick={() => pickAsset(x)}>
              <Logo t={x} chain={chainLogo(x.chainId, chains.get(x.chainId)?.logo)} />
              <span className="pw-name"><b>{x.symbol}{!x.verified && <i className="tag">unverified</i>}</b><em>{chainName(x.chainId)}</em></span>
              <span className="pw-num"><b>{x.amount !== null ? fmt(units(x.amount, x.decimals)) : ""}</b><em>{worth(x) !== null ? usd(worth(x)) : ""}</em></span>
            </button></li>
          ))}
        </>}
      </PickWindow>
    </div>
  );
}

/** The window a coin is picked in. It lies over the page (drawn in the body, so nothing on the page moves), closes on
 *  Escape, on a click outside and on a pick, and hands the focus back to the button that opened it. */
function PickWindow({ open, onClose, title, find, onFind, hint, caps, onFirst, children }: { open: boolean; onClose: () => void; title: string; find: string; onFind: (v: string) => void; hint: string; caps: [string, string]; onFirst: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [live, setLive] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (open) { setMounted(true); return; }
    setLive(false);
    const t = setTimeout(() => setMounted(false), 200); // stays a moment so the way out can play
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    if (!open || !mounted || !box.current) return;
    const el = box.current;
    const from = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const gap = innerWidth - root.clientWidth;
    root.style.overflow = "hidden";
    if (gap > 0) document.body.style.paddingRight = `${gap}px`;
    void el.offsetWidth; // the closed state has to be drawn once before it can move to the open one
    setLive(true);
    // a mouse user can type at once; on a phone the keyboard would cover the list
    (matchMedia("(pointer:fine)").matches ? el.querySelector("input") : el)?.focus({ preventScroll: true });
    el.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close.current();
      if (e.key !== "Tab") return;
      const all = [...el.querySelectorAll<HTMLElement>("button,input")];
      const last = all[all.length - 1];
      if (e.shiftKey ? document.activeElement === all[0] || document.activeElement === el : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : all[0])?.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      root.style.overflow = "";
      document.body.style.paddingRight = "";
      from?.focus({ preventScroll: true });
    };
  }, [open, mounted]);
  if (!mounted) return null;
  return createPortal(
    <div className="veil" data-open={live ? "" : undefined} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet pw" role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <header><h2>{title}</h2><button type="button" className="sheet-x" aria-label="Close" onClick={onClose}><Ico n="x" /></button></header>
        <label className="pw-find"><Ico n="search" /><input value={find} onChange={(e) => onFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onFirst(); } }} placeholder={hint} aria-label="Search" autoComplete="off" spellCheck={false} /></label>
        <p className="pw-caps" aria-hidden="true"><span>{caps[0]}</span><span>{caps[1]}</span></p>
        <ul>{children}</ul>
      </div>
    </div>,
    document.body,
  );
}

/** A token's logo with the logo of the network it is on in its corner. */
function Logo({ t, chain }: { t: Thing; chain: string | null }) {
  return <span className="sw-tok"><TokenLogo t={t} />{chain && <img className="sw-net" src={chain} alt="" width={18} height={18} loading="lazy" referrerPolicy="no-referrer" />}</span>;
}

/** Ours for the pair assets, the route provider's for everything else, a neutral mark when unknown. */
function TokenLogo({ t }: { t: Thing }) {
  if (t.chainId === CHAIN_ID && (t.symbol === "OKB" || t.symbol === "USDC")) return <PairLogo symbol={t.symbol} size={32} />;
  if (t.address === NATIVE && (t.symbol === "ETH" || t.symbol === "BNB")) return <img className="sw-logo" src={`/assets/logos/${t.symbol.toLowerCase()}.webp`} alt="" width={32} height={32} />;
  return t.logo ? <img className="sw-logo" src={t.logo} alt="" width={32} height={32} loading="lazy" referrerPolicy="no-referrer" /> : <span className="sw-logo none" aria-hidden="true"><svg viewBox="0 0 120 120"><path d="M60 12 101.57 36v48L60 108 18.43 84V36z" /></svg></span>;
}
