// Small building blocks for the docs' text. No state: they render on the server.
import Link from "next/link";
import type { ReactNode } from "react";
import { Copy, Ico } from "@/components/ui";

export type Section = { id: string; title: string; body: ReactNode };
export type DocPage = { slug: string; group: string; title: string; lead: string; sections: Section[] };

export const Steps = ({ items }: { items: [string, ReactNode][] }) => (
  <ol className="dx-steps">{items.map(([t, b], i) => <li key={t}><i aria-hidden="true">{i + 1}</i><div><b>{t}</b><p>{b}</p></div></li>)}</ol>
);

export const Table = ({ head, rows, label }: { head: string[]; rows: ReactNode[][]; label: string }) => (
  <div className="dx-table" tabIndex={0} role="region" aria-label={label}>
    <table>
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table>
  </div>
);

export const Note = ({ children, warn = false }: { children: ReactNode; warn?: boolean }) => (
  <div className={`dx-note${warn ? " strong" : ""}`}><Ico n="info" /><div>{children}</div></div>
);

/** What a reader can do next: whole cards are links. */
export const Cards = ({ items }: { items: { href: string; title: string; text: string }[] }) => (
  <ul className="dx-cards">{items.map((c) => <li key={c.href}><Link href={c.href}><b>{c.title}</b><p>{c.text}</p><Ico n="arrow" /></Link></li>)}</ul>
);

export const Asks = ({ items }: { items: [string, ReactNode][] }) => (
  <div className="dx-asks">{items.map(([q, a]) => <details key={q}><summary>{q}<Ico n="down" /></summary><div>{a}</div></details>)}</div>
);

export const Code = ({ children }: { children: string }) => (
  <div className="dx-code"><pre tabIndex={0}><code>{children}</code></pre><Copy text={children} label="Copy the code" /></div>
);
