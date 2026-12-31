import type { Metadata } from "next";
import { SwapPage } from "@/components/SwapPage";

export const metadata: Metadata = { title: "Swap", description: "Buy any HEXTRACE coin with whatever you hold on any EVM network, or sell back into it." };

export default function Page() {
  return <SwapPage />;
}
