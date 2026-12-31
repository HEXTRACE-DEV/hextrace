// Server only: where our own backend and contracts live, and which RPC the server talks to.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Deployment, Hex } from "./shared/chain";

export const NETWORK: "fork" | "xlayer" = process.env.HEXTRACE_NETWORK === "xlayer" ? "xlayer" : "fork";
export const RPC_URLS = (process.env.HEXTRACE_RPC || (NETWORK === "fork" ? "http://127.0.0.1:8606" : "https://rpc.xlayer.tech,https://xlayer.drpc.org,https://xlayerrpc.okx.com"))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** Our own backend, read by the Next.js server only (never exposed to the browser). */
export const INDEXER_URL = (process.env.HEXTRACE_INDEXER_URL || "http://127.0.0.1:5910").replace(/\/+$/, "");
export const SERVER_URL = (process.env.HEXTRACE_SERVER_URL || "http://127.0.0.1:5920").replace(/\/+$/, "");
/** The public address of this site. Used in share links; the domain is the owner's choice, so it is never hardcoded. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "");

let cached: { at: number; raw: Record<string, string> | null } | null = null;

/** Every address the deploy script wrote down. Null until the contracts are deployed. */
function deployed(): Record<string, string> | null {
  if (cached && Date.now() - cached.at < 15_000) return cached.raw;
  const file = process.env.HEXTRACE_DEPLOYMENT || join(process.cwd(), "..", "contracts", "deployments", NETWORK === "xlayer" ? "196.json" : "fork.json");
  let raw: Record<string, string> | null = null;
  try {
    if (existsSync(/*turbopackIgnore: true*/ file)) raw = JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8")) as Record<string, string>;
  } catch {
    raw = null;
  }
  cached = { at: Date.now(), raw };
  return raw;
}

export function getDeployment(): Deployment | null {
  const j = deployed();
  if (!j?.launcher || !j.hook || !j.split || !j.usdc) return null;
  const a = (k: string) => j[k] as Hex;
  return { network: NETWORK, launcher: a("launcher"), hook: a("hook"), split: a("split"), boost: a("boost"), usdc: a("usdc"), poolManager: a("poolManager") };
}

/** The contract every coin is a copy of (shown in the docs). */
export const coinImplementation = (): string | null => deployed()?.standardImplementation ?? null;
