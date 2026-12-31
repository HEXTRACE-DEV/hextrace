import type { Metadata } from "next";
import { ShoutPage } from "@/components/ShoutPage";

export const metadata: Metadata = { title: "Shout", description: "Posts from people who hold the coin they write about. Buy from a post and its writer gets part of the fee." };

export default function Page() {
  return <ShoutPage />;
}
