import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ico } from "@/components/ui";
import { docPages } from "@/docs/pages";
import { OnThisPage } from "@/docs/parts";

type Props = { params: Promise<{ slug?: string[] }> };
const slugOf = async (p: Props) => (await p.params).slug?.join("/") ?? "";
const hrefOf = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export async function generateMetadata(props: Props): Promise<Metadata> {
  const slug = await slugOf(props);
  const page = docPages().find((p) => p.slug === slug);
  return page ? { title: slug ? `${page.title} · Docs` : "Docs", description: page.lead } : { title: "Not here" };
}

export default async function Page(props: Props) {
  const slug = await slugOf(props);
  const pages = docPages();
  const i = pages.findIndex((p) => p.slug === slug);
  const page = pages[i];
  if (!page) notFound();
  const before = pages[i - 1], after = pages[i + 1];
  return (
    <>
      <article className="dx-page">
        <header><h1 className="h-page">{page.title}</h1><p>{page.lead}</p></header>
        {page.sections.map((s) => (
          <section key={s.id} aria-labelledby={s.id}>
            <h2 id={s.id}><a href={`#${s.id}`}>{s.title}</a></h2>
            {s.body}
          </section>
        ))}
        <nav className="dx-next" aria-label="Previous and next page">
          {before ? <Link href={hrefOf(before.slug)}><Ico n="arrow" /><span><em>Before</em><b>{before.title}</b></span></Link> : <span />}
          {after ? <Link className="to" href={hrefOf(after.slug)}><span><em>Next</em><b>{after.title}</b></span><Ico n="arrow" /></Link> : <span />}
        </nav>
      </article>
      <OnThisPage heads={page.sections.map((s) => ({ id: s.id, title: s.title }))} />
    </>
  );
}
