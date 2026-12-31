import type { Metadata, Viewport } from "next";
import { Figtree, Martian_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";
import { getDeployment, NETWORK, SITE_URL } from "@/lib/server";
import "./globals.css";

// next/font fetches these at build time and serves them from our own domain.
const sans = Figtree({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], variable: "--font-sans", display: "swap" });
const mono = Martian_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "HEXTRACE · coin launch on X Layer", template: "%s · HEXTRACE" },
  description: "Launch a coin on X Layer and see where every fee goes: creator, team, burn and the people who share it.",
  icons: { icon: "/assets/logos/hextrace-mark.svg" },
  // share cards need absolute picture addresses: known once the site has its domain
  ...(SITE_URL ? { metadataBase: new URL(SITE_URL) } : {}),
  openGraph: { siteName: "HEXTRACE", type: "website" },
};
export const viewport: Viewport = { themeColor: "#0a0a0b" };
// the contract addresses are read from a file when a request comes in, never baked into the build
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Shell d={getDeployment()} network={NETWORK} site={SITE_URL}>{children}</Shell>
      </body>
    </html>
  );
}
