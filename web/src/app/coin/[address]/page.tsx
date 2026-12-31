import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Hex } from "viem";
import { CoinPage } from "@/components/CoinPage";
import { coinCard } from "@/lib/coinmeta";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (bps: number) => `${+(bps / 100).toFixed(2)}%`;

/** A shared coin link (an affiliate link, a post) shows the coin's own name, picture and fee, not a generic card. */
export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return {};
  const c = await coinCard(address);
  if (!c) return { title: "Coin" };
  const fee = c.taxBps === 0 ? "No fee on trades." : `Fee ${pct(c.taxBps)} per trade${c.burnBps ? `, ${pct(c.burnBps)} of it burned` : ""}${c.refBps ? `, ${pct(c.refBps)} to whoever brought the trader` : ""}.`;
  const title = `${c.name} (${c.symbol})`;
  const description = `${c.description ? c.description + " " : ""}${fee}`.slice(0, 200);
  const images = c.image ? [{ url: c.image }] : undefined;
  return { title, description, openGraph: { title: `${title} on HEXTRACE`, description, images }, twitter: { card: "summary", title: `${title} on HEXTRACE`, description, images: c.image ? [c.image] : undefined } };
}

export default async function Page({ params, searchParams }: { params: Promise<{ address: string }>; searchParams: Promise<Search> }) {
  const { address } = await params;
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) notFound();
  const q = await searchParams;
  const post = one(q.post), ref = one(q.ref);
  return <CoinPage address={address.toLowerCase() as Hex} post={post && /^0x[0-9a-f]{64}$/.test(post) ? (post as Hex) : null} refWallet={ref && /^0x[0-9a-fA-F]{40}$/.test(ref) ? ref : null} />;
}
