// Server only. What the web knows about a coin beyond the chain: its picture, description and links (read only
// from our own metadata server, and only for the content-addressed addresses that server writes), and which coins
// the admin hid. Used by the data door (/api/x) and by the coin page's own title and share card.
import { INDEXER_URL, SERVER_URL } from "./server";

type Json = Record<string, unknown>;
export type Meta = { image: string | null; description: string; category: string; links: Record<string, string> };

const META_RE = /\/m\/([0-9a-f]{64})\.json$/;
const IMG_RE = /\/i\/([0-9a-f]{64}\.(?:png|jpg|webp|gif))$/;

export async function get<J>(url: string, ms = 8000): Promise<J | null> {
  try {
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
    return r.ok ? ((await r.json()) as J) : null;
  } catch {
    return null;
  }
}

const metaCache = new Map<string, Meta | null>();
const EMPTY: Meta = { image: null, description: "", category: "", links: {} };

export async function metaOf(uri: unknown): Promise<Meta> {
  const m = typeof uri === "string" ? uri.match(META_RE) : null;
  if (!m) return EMPTY;
  const hash = m[1]!;
  const hit = metaCache.get(hash);
  if (hit !== undefined) return hit ?? EMPTY;
  const j = await get<Json>(`${SERVER_URL}/m/${hash}.json`, 4000);
  if (!j) return EMPTY;
  const img = typeof j.image === "string" ? j.image.match(IMG_RE) : null;
  const links: Record<string, string> = {};
  if (j.links && typeof j.links === "object") {
    for (const k of ["website", "x", "telegram"]) {
      const v = (j.links as Json)[k];
      if (typeof v === "string" && /^https:\/\//.test(v)) links[k] = v;
    }
  }
  const meta: Meta = {
    image: img ? `/api/x/img/${img[1]}` : null,
    description: typeof j.description === "string" ? j.description.slice(0, 280) : "",
    category: typeof j.category === "string" ? j.category.slice(0, 16) : "",
    links,
  };
  if (metaCache.size > 20_000) metaCache.clear();
  metaCache.set(hash, meta);
  return meta;
}

// ---- hidden coins (admin moderation), refreshed every 15 s; unknown = hide nothing
let hiddenAt = 0;
let hidden = new Set<string>();
export async function hiddenSet(): Promise<Set<string>> {
  if (Date.now() - hiddenAt < 15_000) return hidden;
  const j = await get<{ coins: { coin: string }[] }>(`${SERVER_URL}/hidden`, 3000);
  if (j && Array.isArray(j.coins)) {
    hidden = new Set(j.coins.map((c) => String(c.coin).toLowerCase()));
    hiddenAt = Date.now();
  }
  return hidden;
}

// ---- the few facts a shared coin link shows (page title, share card), kept for half a minute
export type CoinCard = { name: string; symbol: string; description: string; image: string | null; taxBps: number; burnBps: number; refBps: number };
const cards = new Map<string, { at: number; c: CoinCard | null }>();

/** null = unknown, hidden by the admin, or the data service did not answer: the page then keeps its plain title. */
export async function coinCard(address: string): Promise<CoinCard | null> {
  const key = address.toLowerCase();
  const hit = cards.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.c;
  const [j, hide] = await Promise.all([get<{ coin: Json }>(`${INDEXER_URL}/coins/${key}`, 3000), hiddenSet()]);
  if (!j) return null; // not cached: the indexer may just be down
  const c = j.coin;
  let card: CoinCard | null = null;
  if (c && !hide.has(key)) {
    const m = await metaOf(c.metadataUri);
    card = { name: String(c.name).slice(0, 40), symbol: String(c.symbol).slice(0, 12), description: m.description, image: m.image, taxBps: Number(c.taxBps), burnBps: Number(c.burnBps), refBps: Number(c.refBps) };
  }
  if (cards.size > 5000) cards.clear();
  cards.set(key, { at: Date.now(), c: card });
  return card;
}
