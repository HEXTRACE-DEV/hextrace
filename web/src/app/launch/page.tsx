import type { Metadata } from "next";
import { LaunchPage } from "@/components/LaunchPage";

export const metadata: Metadata = { title: "Launch a coin", description: "Write your coin, choose its fee and who gets paid, and launch it on X Layer in one transaction." };

export default function Page() {
  return <LaunchPage />;
}
