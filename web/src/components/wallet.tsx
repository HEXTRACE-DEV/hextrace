"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPublicClient, createWalletClient, custom, defineChain, http, BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Hex, type PublicClient, type WalletClient } from "viem";
import type { Account } from "viem";
import type { Deployment } from "@/lib/shared/chain";
import { CHAIN_ID, XL } from "@/lib/shared/chain";
import { gasFor } from "@/lib/shared/gas";
import type { Call } from "@/lib/shared/launch";
import { refresh, syncClock } from "@/lib/api";
import { toast } from "./toast";

export const xlayer = defineChain({
  id: CHAIN_ID,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: ["/api/rpc"] } },
  blockExplorers: { default: { name: "OKLink", url: XL.explorer } },
});

export type Eip1193 = { request: (a: { method: string; params?: unknown }) => Promise<unknown>; on?: (e: string, f: (...a: never[]) => void) => void; removeListener?: (e: string, f: (...a: never[]) => void) => void };
export type WalletOption = { id: string; name: string; icon: string | null; note?: string; provider?: Eip1193; dev?: Account };

type Ctx = {
  d: Deployment;
  pub: PublicClient;
  address: Hex | null;
  walletName: string | null;
  options: WalletOption[];
  connecting: string | null;
  modal: boolean;
  openModal: () => void;
  closeModal: () => void;
  connect: (o: WalletOption) => Promise<void>;
  disconnect: () => void;
  signer: () => Promise<WalletClient | null>;
  /** The connected wallet's own provider, switched to another EVM network (a conversion that starts there). Null for test wallets. */
  providerOn: (chainId: number) => Promise<Eip1193 | null>;
};
const WalletCtx = createContext<Ctx | null>(null);
export const useWallet = () => {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside <WalletProvider>");
  return c;
};

const LAST = "hextrace.wallet";
const KNOWN_ICONS: Record<string, string> = {
  "io.rabby": "/assets/logos/rabby.svg",
  "com.okex.wallet": "/assets/logos/okx-wallet.svg",
  "io.metamask": "/assets/logos/metamask.svg",
};

export function WalletProvider({ d, children }: { d: Deployment; children: ReactNode }) {
  const pub = useMemo(() => createPublicClient({ chain: xlayer, transport: http("/api/rpc", { batch: { wait: 12 } }) }) as PublicClient, []);
  const [options, setOptions] = useState<WalletOption[]>([]);
  const [address, setAddress] = useState<Hex | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const active = useRef<WalletOption | null>(null);
  const client = useRef<WalletClient | null>(null);

  useEffect(() => {
    if (d.network === "fork") {
      let on = true;
      void import("@/lib/devwallet").then((m) => {
        if (!on) return;
        const list = m.DEV_WALLETS.map((w) => ({ id: w.id, name: w.name, icon: null, note: w.note, dev: w.account }));
        setOptions(list);
        const last = list.find((w) => w.id === localStorage.getItem(LAST));
        if (last) void connectTo(last, true);
      });
      return () => { on = false; };
    }
    const found = new Map<string, WalletOption>();
    const push = () => setOptions([...found.values()]);
    const onAnnounce = (e: Event) => {
      const det = (e as CustomEvent<{ info: { rdns: string; name: string; icon: string }; provider: Eip1193 }>).detail;
      if (!det?.info?.rdns || found.has(det.info.rdns)) return;
      const icon = KNOWN_ICONS[det.info.rdns] ?? (/^data:image\/(png|svg\+xml|webp|jpeg);/.test(det.info.icon) ? det.info.icon : null);
      found.set(det.info.rdns, { id: det.info.rdns, name: det.info.name, icon, provider: det.provider });
      push();
      if (det.info.rdns === localStorage.getItem(LAST) && !active.current) void connectTo(found.get(det.info.rdns)!, true);
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const legacy = setTimeout(() => {
      const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
      if (found.size === 0 && eth) {
        found.set("injected", { id: "injected", name: "Browser wallet", icon: null, provider: eth });
        push();
      }
    }, 400);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(legacy);
    };
  }, [d.network]);

  const drop = useCallback(() => {
    active.current = null;
    client.current = null;
    setAddress(null);
    setWalletName(null);
  }, []);

  const connectTo = useCallback(async (o: WalletOption, silent = false) => {
    setConnecting(o.id);
    try {
      if (o.dev) {
        const account = o.dev;
        client.current = createWalletClient({ account, chain: xlayer, transport: http("/api/rpc") });
        setAddress(account.address);
      } else if (o.provider) {
        const accounts = (await o.provider.request({ method: silent ? "eth_accounts" : "eth_requestAccounts" })) as Hex[];
        if (!accounts?.[0]) {
          if (!silent) throw new Error("The wallet returned no account");
          return;
        }
        client.current = createWalletClient({ account: accounts[0], chain: xlayer, transport: custom(o.provider) });
        setAddress(accounts[0]);
        o.provider.on?.("accountsChanged", ((accs: Hex[]) => {
          if (active.current !== o) return;
          if (!accs?.[0]) return drop();
          client.current = createWalletClient({ account: accs[0], chain: xlayer, transport: custom(o.provider!) });
          setAddress(accs[0]);
        }) as never);
      }
      active.current = o;
      setWalletName(o.name);
      localStorage.setItem(LAST, o.id);
      setModal(false);
    } catch (e) {
      if (!silent) toast({ kind: "fail", title: "Could not connect", text: errorText(e) });
    } finally {
      setConnecting(null);
    }
  }, [drop]);

  const disconnect = useCallback(() => {
    localStorage.removeItem(LAST);
    drop();
  }, [drop]);

  const signer = useCallback(async () => {
    const c = client.current;
    const o = active.current;
    if (!c || !o) {
      setModal(true);
      return null;
    }
    if (o.provider) {
      const hex = `0x${CHAIN_ID.toString(16)}`;
      const now = (await o.provider.request({ method: "eth_chainId" })) as string;
      if (now?.toLowerCase() !== hex) {
        try {
          await o.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
        } catch (e) {
          if ((e as { code?: number }).code !== 4902) throw e;
          await o.provider.request({
            method: "wallet_addEthereumChain",
            params: [{ chainId: hex, chainName: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: ["https://rpc.xlayer.tech"], blockExplorerUrls: [XL.explorer] }],
          });
        }
      }
    }
    return c;
  }, []);

  const providerOn = useCallback(async (chainId: number) => {
    const o = active.current;
    if (!o?.provider) return null;
    const hex = `0x${chainId.toString(16)}`;
    const now = (await o.provider.request({ method: "eth_chainId" })) as string;
    if (now?.toLowerCase() !== hex) await o.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    return o.provider;
  }, []);

  const value = useMemo<Ctx>(
    () => ({ d, pub, address, walletName, options, connecting, modal, openModal: () => setModal(true), closeModal: () => setModal(false), connect: (o) => connectTo(o), disconnect, signer, providerOn }),
    [d, pub, address, walletName, options, connecting, modal, connectTo, disconnect, signer, providerOn],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function errorText(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "Cancelled in the wallet";
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = rev?.data?.errorName;
    if (name) return REVERTS[name] ?? name;
    return e.shortMessage.replace(/\.$/, "");
  }
  const m = (e as { message?: string })?.message ?? String(e);
  if (/user rejected|denied|4001/i.test(m)) return "Cancelled in the wallet";
  return m.split("\n")[0]!.slice(0, 140);
}
const REVERTS: Record<string, string> = {
  BadTax: "That fee is not one of the choices",
  BadTeam: "The team list is not valid: check the wallets and their shares",
  BadSplit: "The shares do not add up",
  BadName: "The name is empty or too long",
  BadSymbol: "The ticker is empty or too long",
  SnipeLimit: "Slow start: in the first 2 minutes one buy can take at most 1% of the supply",
  FirstBuyTooLarge: "The first buy is above the limit for this pair",
  Paused: "New launches are paused right now",
  PairClosed: "This pair is not open for new launches",
  ShareAboveAccepted: "HEXTRACE's share of the fee has just changed. Look at the new split, then launch again",
  FirstBuyNotFilled: "The first buy could not be filled",
  OnlyCreator: "Only the coin's creator can do this",
  BadAffiliate: "The affiliate part is outside what this coin can offer",
  TargetReached: "The market cap target is already reached",
  NotSeated: "This wallet has no seat on the team",
  AlreadyAccepted: "This seat was already accepted",
  WalletTaken: "That wallet already has a seat",
  BadValue: "The amount sent does not match",
  Slippage: "The price moved past your limit",
  V4TooLittleReceived: "The price moved past your limit",
};

export type TxStep = "idle" | "wallet" | "pending" | "ok" | "fail";

export function useTx() {
  const { pub, signer } = useWallet();
  const [step, setStep] = useState<TxStep>("idle");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const set = (s: TxStep) => { if (alive.current) setStep(s); };

  const run = useCallback(
    async (title: string, send: Call | ((put: (call: Call) => Promise<Hex>) => Promise<Hex>), okText?: string) => {
      let c: WalletClient | null;
      try {
        c = await signer();
      } catch (e) {
        toast({ kind: "fail", title: "Wrong network", text: errorText(e) });
        return null;
      }
      if (!c) return null;
      set("wallet");
      const id = toast({ kind: "wallet", title, text: "Confirm in your wallet" });
      try {
        const cl = c;
        const put = async (call: Call) => {
          const gas = await gasFor(pub, cl.account!.address, call);
          return cl.sendTransaction({ account: cl.account!, chain: xlayer, to: call.to, data: call.data, value: call.value, gas });
        };
        const hash = await (typeof send === "function" ? send(put) : put(send));
        set("pending");
        toast({ id, kind: "pending", title, text: "Waiting for X Layer", hash });
        const receipt = await pub.waitForTransactionReceipt({ hash, pollingInterval: 700 });
        if (receipt.status !== "success") throw new Error("The transaction was reverted");
        set("ok");
        toast({ id, kind: "ok", title, text: okText ?? "Confirmed", hash });
        setTimeout(() => { void syncClock(); refresh("/"); }, 900);
        setTimeout(() => refresh("/"), 3200);
        setTimeout(() => set("idle"), 1800);
        return receipt;
      } catch (e) {
        set("fail");
        toast({ id, kind: "fail", title, text: errorText(e) });
        setTimeout(() => set("idle"), 1600);
        return null;
      }
    },
    [pub, signer],
  );
  return { step, busy: step === "wallet" || step === "pending", run };
}
