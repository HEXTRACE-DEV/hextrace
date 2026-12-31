import { readdirSync } from "node:fs";
import path from "node:path";
import type { BannerPics } from "@/components/Banner";
import { Board } from "@/components/Board";

/** Pictures for the banner's slides, when there are any: public/assets/banners/{busiest,affiliate,launch,swap,shout}.webp
 *  (png, jpg and avif work too). A slide without a picture shows its neon sign (the busiest coin: nothing). */
function bannerPics(): BannerPics {
  const out: BannerPics = {};
  try {
    for (const f of readdirSync(path.join(process.cwd(), "public", "assets", "banners"))) {
      const m = f.match(/^(busiest|affiliate|launch|swap|shout)\.(webp|png|jpe?g|avif)$/);
      if (m) out[m[1] as keyof BannerPics] = `/assets/banners/${f}`;
    }
  } catch {
    /* no folder: no pictures */
  }
  return out;
}

export default function Page() {
  return <Board pics={bannerPics()} />;
}
