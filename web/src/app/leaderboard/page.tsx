import type { Metadata } from "next";
import { LeaderPage } from "@/components/LeaderPage";

export const metadata: Metadata = { title: "Leaderboard", description: "Top traders, creators, affiliates and coins on HEXTRACE, counted from trades on X Layer." };

export default function Page() {
  return <LeaderPage />;
}
