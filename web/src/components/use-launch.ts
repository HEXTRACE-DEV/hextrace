"use client";
// Launching a coin from the browser: picture, details, then the one transaction.
import { useRef, useState } from "react";
import { parseEventLogs, type Hex } from "viem";
import { api } from "@/lib/api";
import { erc20Abi, launcherAbi, NATIVE } from "@/lib/shared/chain";
import { buildLaunch, launchArgs, payeesOf, type LaunchDraft } from "@/lib/shared/launch";
import { toast } from "./toast";
import { errorText, useTx, useWallet } from "./wallet";

export type LaunchPhase = "" | "picture" | "details" | "approve" | "sign" | "done";

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** A picture for a coin that has none: a field of hexagon cells, different for every name. Drawn here, no letters. */
export function drawHexArt(seed: string, size = 512): HTMLCanvasElement {
  const h = hash(seed.trim().toLowerCase() || "hex");
  const hue = h % 360;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const g = cv.getContext("2d")!;
  g.fillStyle = `hsl(${hue} 32% 13%)`;
  g.fillRect(0, 0, size, size);
  const r = size / (5 + (h >>> 7) % 3); // cell radius
  const w = Math.sqrt(3) * r;
  let n = h;
  const next = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let row = -1, y = 0; y < size + r; row++, y = row * 1.5 * r) {
    for (let x = (row & 1 ? w / 2 : 0) - w; x < size + w; x += w) {
      const v = next();
      const lit = v > 0.82, mid = v > 0.5;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        g[k ? "lineTo" : "moveTo"](x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94);
      }
      g.closePath();
      g.fillStyle = lit ? `hsl(${(hue + 28) % 360} 78% 64%)` : mid ? `hsl(${hue} 38% ${22 + v * 14}%)` : `hsl(${hue} 30% ${15 + v * 8}%)`;
      g.fill();
    }
  }
  return cv;
}
const toBlob = (cv: HTMLCanvasElement) => new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("could not draw the picture"))), "image/png"));

export function useLaunch() {
  const { d, pub, address, openModal } = useWallet();
  const tx = useTx();
  const [phase, setPhase] = useState<LaunchPhase>("");
  const saved = useRef<{ key: string; uri: string } | null>(null);

  /** Resolves to the new coin's address, or null when it stopped on the way. `shareBps` is the HEXTRACE share of the
   *  fee the creator was looking at: the contract refuses the launch if it is higher by then. */
  async function launch(draft: LaunchDraft, picture: File | null, shareBps: number): Promise<Hex | null> {
    if (!address) { openModal(); return null; }
    try {
      const key = JSON.stringify([draft.name, draft.symbol, draft.description, draft.category, draft.links, picture ? `${picture.name}:${picture.size}:${picture.lastModified}` : "auto"]);
      let uri = saved.current?.key === key ? saved.current.uri : "";
      if (!uri) {
        setPhase("picture");
        const form = new FormData();
        form.append("image", picture ?? new File([await toBlob(drawHexArt(`${draft.name}${draft.symbol}`))], "coin.png", { type: "image/png" }));
        const up = await api<{ image: string }>("/upload", { method: "POST", body: form });
        setPhase("details");
        const meta = await api<{ uri: string }>("/metadata", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: draft.name.trim(), symbol: draft.symbol.trim(), description: draft.description.trim(), category: draft.category, image: up.image, links: draft.links }),
        });
        uri = meta.uri;
        saved.current = { key, uri };
      }
      // 2) a first buy paid in a token needs the launcher to be allowed to take it
      const erc20 = draft.quote.toLowerCase() !== NATIVE;
      const allowance = erc20 ? await pub.readContract({ abi: erc20Abi, address: draft.quote, functionName: "allowance", args: [address, d.launcher] }) : 0n;
      const calls = buildLaunch(draft, uri, d, allowance, shareBps);
      if (calls.approve) {
        setPhase("approve");
        const ok = await tx.run("Approve the first buy", calls.approve);
        if (!ok) return null;
      }
      // 3) the launch itself: tried first without sending, then signed
      setPhase("sign");
      const l = calls.launch;
      const receipt = await tx.run(`Launch ${draft.symbol.trim()}`, async (put) => {
        await pub.simulateContract({ account: address, abi: launcherAbi, address: d.launcher, functionName: "launch", args: [launchArgs(draft, uri, shareBps), payeesOf(draft.team)], value: l.value });
        return put(l);
      }, "Live on X Layer");
      if (!receipt) return null;
      const log = parseEventLogs({ abi: launcherAbi, logs: receipt.logs, eventName: "CoinLaunched" })[0];
      if (!log) throw new Error("The launch went through, but the new coin's address was not in the receipt.");
      setPhase("done");
      return log.args.token.toLowerCase() as Hex;
    } catch (e) {
      toast({ kind: "fail", title: "Launch", text: errorText(e) });
      return null;
    } finally {
      setPhase((p) => (p === "done" ? p : ""));
    }
  }
  return { phase, step: tx.step, busy: phase !== "" && phase !== "done", launch, reset: () => setPhase("") };
}
