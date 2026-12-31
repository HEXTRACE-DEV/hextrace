import type { Metadata } from "next";
import { EarningsPage } from "@/components/EarningsPage";

export const metadata: Metadata = { title: "Earnings", description: "Fees waiting for you as a creator, a team wallet or an affiliate, and the coins you hold." };

export default function Page() {
  return <EarningsPage />;
}
