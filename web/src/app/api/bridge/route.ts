import { SwapError } from "@/lib/shared/anyswap";
import { relayDoor, type BridgeAsk } from "@/lib/shared/bridge";
import { CHAIN_ID, XL } from "@/lib/shared/chain";

/**
 * The bridge, asked on the visitor's behalf, so its key (RELAY_API_KEY) never reaches a browser. Without a key this
 * door answers { direct: true } and the page asks the bridge's open endpoint straight from the visitor's browser instead: that
 * one has a small budget for each visitor and closes in February 2027, so a live site should have the key.
 *   POST /api/bridge            a price, or with `call` a ready-to-sign purchase
 *   GET  /api/bridge?id=0x…     where a purchase is
 * This door only opens one way: from another network to X Layer, and a call may only be a buy in the Universal
 * Router that spends exactly what arrives. So it cannot be used as somebody's free bridge key for anything else.
 */
const KEY = process.env.RELAY_API_KEY || "";
const door = relayDoor(fetch, KEY);
const noKey = () => json({ direct: true });
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const AMOUNT = /^[1-9]\d{0,60}$/;
const STATUS: Record<SwapError["why"], number> = { noRoute: 404, tooSmall: 404, rate: 429, network: 502, answer: 502 };

// a small budget for each visitor (memory only, resets on restart)
const seen = new Map<string, { at: number; n: number }>();
function over(req: Request, max: number) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || req.headers.get("x-real-ip") || "local";
  const now = Date.now();
  const e = seen.get(ip);
  if (!e || now - e.at > 60_000) {
    if (seen.size > 20_000) seen.clear();
    seen.set(ip, { at: now, n: 1 });
    return false;
  }
  return ++e.n > max;
}
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (e: unknown) => (e instanceof SwapError ? json({ why: e.why, error: e.message }, STATUS[e.why]) : json({ why: "network", error: "unreachable" }, 502));

export async function POST(req: Request) {
  if (!KEY) return noKey();
  if (over(req, 60)) return json({ why: "rate", error: "too many requests" }, 429);
  const b = (await req.json().catch(() => null)) as { from?: { chainId?: unknown; address?: unknown }; wallet?: unknown; amount?: unknown; call?: { to?: unknown; data?: unknown; value?: unknown } } | null;
  const chainId = Number(b?.from?.chainId);
  if (!b || !Number.isInteger(chainId) || chainId < 1 || chainId > 2 ** 31 || chainId === CHAIN_ID || typeof b.from?.address !== "string" || !ADDR.test(b.from.address) || typeof b.wallet !== "string" || !ADDR.test(b.wallet) || typeof b.amount !== "string" || !AMOUNT.test(b.amount)) return json({ why: "answer", error: "bad request" }, 400);
  const ask: BridgeAsk = { from: { chainId, address: b.from.address.toLowerCase() as `0x${string}` }, wallet: b.wallet as `0x${string}`, amount: BigInt(b.amount) };
  if (b.call) {
    const c = b.call;
    if (typeof c.to !== "string" || c.to.toLowerCase() !== XL.universalRouter.toLowerCase() || typeof c.data !== "string" || !/^0x[0-9a-fA-F]{8,12000}$/.test(c.data) || c.value !== b.amount) return json({ why: "answer", error: "bad call" }, 400);
    ask.call = { to: XL.universalRouter as `0x${string}`, data: c.data as `0x${string}`, value: ask.amount };
  }
  try {
    return json(await door.quote(ask, AbortSignal.timeout(25_000)));
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request) {
  if (!KEY) return noKey();
  if (over(req, 240)) return json({ why: "rate", error: "too many requests" }, 429);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ why: "answer", error: "bad id" }, 400);
  try {
    return json(await door.status(id, AbortSignal.timeout(15_000)));
  } catch (e) {
    return fail(e);
  }
}
