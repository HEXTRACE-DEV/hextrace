import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Not here" };

export default function NotFound() {
  return (
    <div className="first-coin">
      <svg viewBox="0 0 120 120" aria-hidden="true"><path d="M60 12 101.570 36v48L60 108 18.430 84V36z" /></svg>
      <h2>Nothing at this address</h2>
      <p>The link may be cut off, or the coin was never launched here. Every coin that exists is on the board.</p>
      <Link className="btn btn-gold" href="/">See all coins</Link>
    </div>
  );
}
