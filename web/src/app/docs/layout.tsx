import type { ReactNode } from "react";
import { docPages } from "@/docs/pages";
import { DocsNav } from "@/docs/parts";

export default function DocsLayout({ children }: { children: ReactNode }) {
  const pages = docPages().map((p) => ({ slug: p.slug, group: p.group, title: p.title, heads: p.sections.map((s) => ({ id: s.id, title: s.title })) }));
  return <div className="dx"><DocsNav pages={pages} />{children}</div>;
}
