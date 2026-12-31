import { get, hiddenSet, metaOf } from "@/lib/coinmeta";
import { INDEXER_URL, SERVER_URL } from "@/lib/server";


type Json = Record<string, unknown>;

const FILE_RE = /^[0-9a-f]{64}\.(png|jpg|webp|gif)$/;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ID_RE = /^0x[0-9a-f]{64}$/;

const isCoin = (v: unknown): boolean => !!v && typeof v === "object" && typeof (v as Json).address === "string" && "metadataUri" in (v as Json) && "taxBps" in (v as Json);
const HIDDEN = Symbol("hidden");

/** Walks an indexer response: dresses coin objects, adds pictures to rows that point at a coin, drops hidden coins. */
async function enrich(v: unknown, hide: Set<string>): Promise<unknown> {
  if (Array.isArray(v)) {
    const out = await Promise.all(v.map((x) => enrich(x, hide)));
    return out.filter((x) => x !== HIDDEN);
  }
  if (!v || typeof v !== "object") return v;
  const o = v as Json;
  if (isCoin(o)) return hide.has(String(o.address).toLowerCase()) ? HIDDEN : { ...o, ...(await metaOf(o.metadataUri)) };
  const ref = typeof o.coin === "string" ? o.coin : isCoin(o.coin) ? String((o.coin as Json).address) : null;
  if (ref && hide.has(ref.toLowerCase())) return HIDDEN;
  const out: Json = {};
  for (const [k, val] of Object.entries(o)) {
    if ((k === "coinInfo" || k === "coin") && val && typeof val === "object" && !isCoin(val) && "metadataUri" in (val as Json)) {
      out[k] = { ...(val as Json), image: (await metaOf((val as Json).metadataUri)).image };
    } else out[k] = await enrich(val, hide);
    if (out[k] === HIDDEN) out[k] = null;
  }
  return out;
}

// ---- the few coin facts a post shows, kept for half a minute
type Brief = { address: string; name: string; symbol: string; image: string | null; quote: string; quoteSymbol: string; taxBps: number; refBps: number; platformBps: number; burnBps: number };
const briefs = new Map<string, { at: number; b: Brief | null }>();
async function briefOf(coin: string): Promise<Brief | null> {
  const key = coin.toLowerCase();
  const hit = briefs.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.b;
  const j = await get<{ coin: Json }>(`${INDEXER_URL}/coins/${key}`, 5000);
  const c = j?.coin;
  const b: Brief | null = c
    ? { address: key, name: String(c.name), symbol: String(c.symbol), image: (await metaOf(c.metadataUri)).image, quote: String(c.quote), quoteSymbol: String(c.quoteSymbol), taxBps: Number(c.taxBps), refBps: Number(c.refBps), platformBps: Number(c.platformBps), burnBps: Number(c.burnBps) }
    : null;
  if (briefs.size > 5000) briefs.clear();
  if (j) briefs.set(key, { at: Date.now(), b });
  return b;
}

/** The visitor's address, so the backend can limit each visitor on their own. */
const forwarded = (req: Request) => ({ "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "" });
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const pass = async (r: Response) => new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const head = path[0] ?? "";
  const search = new URL(req.url).search;

  if (head === "img") {
    const file = path[1] ?? "";
    if (path.length !== 2 || !FILE_RE.test(file)) return json({ error: "not found" }, 404);
    try {
      const r = await fetch(`${SERVER_URL}/i/${file}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return json({ error: "not found" }, 404);
      return new Response(r.body, {
        headers: { "content-type": r.headers.get("content-type") ?? "application/octet-stream", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
      });
    } catch {
      return json({ error: "unreachable" }, 502);
    }
  }

  if (head === "shout" && path.length === 1) {
    try {
      const r = await fetch(`${SERVER_URL}/shout${search}`, { headers: forwarded(req), cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (!r.ok) return pass(r);
      const j = (await r.json()) as { posts: Json[]; next: unknown };
      const posts = await Promise.all(j.posts.map(async (p) => ({ ...p, coinInfo: await briefOf(String(p.coin)) })));
      return json({ posts: posts.filter((p) => p.coinInfo), next: j.next });
    } catch {
      return json({ error: "unreachable" }, 502);
    }
  }

  if (head === "profile" || head === "hidden") {
    if (head === "profile" && !(path.length === 2 && ADDR_RE.test(path[1]!))) return json({ error: "bad address" }, 400);
    try {
      return pass(await fetch(`${SERVER_URL}/${path.join("/")}`, { headers: forwarded(req), cache: "no-store", signal: AbortSignal.timeout(12_000) }));
    } catch {
      return json({ error: "unreachable" }, 502);
    }
  }

  if (!path.every((p) => /^[A-Za-z0-9_.-]{1,80}$/.test(p))) return json({ error: "bad path" }, 400);
  let r: Response;
  try {
    r = await fetch(`${INDEXER_URL}/${path.join("/")}${search}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  } catch {
    return json({ error: "unreachable" }, 502);
  }
  if (!r.ok) return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
  const hide = await hiddenSet();
  const body = await enrich(await r.json(), hide);
  if (body === HIDDEN) return json({ error: "not found" }, 404);
  if (head === "coins" && path.length === 2 && body && typeof body === "object" && isCoin((body as Json).coin)) {
    const coin = (body as Json).coin as Json;
    const p = await get<{ profile: { links?: Record<string, string>; description?: string; timestamp?: number } | null }>(`${SERVER_URL}/profile/${String(coin.address)}`, 3000);
    if (p?.profile) {
      coin.links = p.profile.links ?? coin.links;
      if (typeof p.profile.description === "string") coin.description = p.profile.description;
      coin.profileEditedAt = p.profile.timestamp ?? null;
    }
  }
  return json(body);
}

/** Which POST paths go to the server: upload, metadata, profile/<coin>, shout, shout/referrer, shout/<id>/report|remove. */
function postTarget(path: string[]): string | null {
  const [a, b, c] = path;
  if (path.length === 1 && (a === "upload" || a === "metadata" || a === "shout")) return a;
  if (path.length === 2 && a === "profile" && ADDR_RE.test(b!)) return `profile/${b}`;
  if (path.length === 2 && a === "shout" && b === "referrer") return "shout/referrer";
  if (path.length === 3 && a === "shout" && ID_RE.test(b!) && (c === "report" || c === "remove")) return `shout/${b}/${c}`;
  return null;
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const target = postTarget(path);
  if (!target) return json({ error: "not found" }, 404);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 6 * 1024 * 1024) return json({ error: "too large" }, 413);
  try {
    const r = await fetch(`${SERVER_URL}/${target}`, {
      method: "POST",
      headers: { "content-type": req.headers.get("content-type") ?? "application/json", ...forwarded(req) },
      body: await req.arrayBuffer(),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    return pass(r);
  } catch {
    return json({ error: "unreachable" }, 502);
  }
}
