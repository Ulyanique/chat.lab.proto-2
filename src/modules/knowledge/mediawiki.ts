import { createReadStream } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { SaxesParser } from "saxes";

const MAX_ARTICLE_CHARS = 2_000_000;

export interface MediaWikiPage {
  pageId: string;
  revisionId: string;
  revisionTimestamp: string;
  namespace: string;
  title: string;
  text: string;
  oversized: boolean;
}

/** Parse a MediaWiki pages-articles XML file with bounded per-page memory. */
export async function* readMediaWikiDump(filename: string, onBytes?: (chunk: Buffer) => void): AsyncGenerator<MediaWikiPage> {
  const parser = new SaxesParser({ xmlns: false });
  const decoder = new StringDecoder("utf8");
  const ready: MediaWikiPage[] = [];
  let page: MediaWikiPage | null = null;
  let field: "title" | "pageId" | "namespace" | "revisionId" | "revisionTimestamp" | "text" | null = null;
  let inRevision = false;
  let parseError: Error | null = null;

  const append = (value: string) => {
    if (!page || !field || !value) return;
    if (field === "text") {
      if (page.text.length + value.length > MAX_ARTICLE_CHARS) {
        page.oversized = true;
        page.text = "";
      } else if (!page.oversized) page.text += value;
      return;
    }
    if (field === "title") page.title += value;
    else if (field === "pageId") page.pageId += value;
    else if (field === "namespace") page.namespace += value;
    else if (field === "revisionId") page.revisionId += value;
    else if (field === "revisionTimestamp") page.revisionTimestamp += value;
  };

  parser.on("opentag", ({ name }) => {
    const tag = name.toLowerCase();
    if (tag === "page") {
      page = { pageId: "", revisionId: "", revisionTimestamp: "", namespace: "", title: "", text: "", oversized: false };
    } else if (page && tag === "revision") {
      inRevision = true;
    } else if (page && tag === "title" && !inRevision) field = "title";
    else if (page && tag === "ns") field = "namespace";
    else if (page && tag === "id") {
      if (inRevision && !page.revisionId) field = "revisionId";
      else if (!inRevision && !page.pageId) field = "pageId";
    } else if (page && inRevision && tag === "timestamp" && !page.revisionTimestamp) field = "revisionTimestamp";
    else if (page && inRevision && tag === "text" && page.namespace === "0") field = "text";
  });
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", ({ name }) => {
    const tag = name.toLowerCase();
    const closedField = field === "pageId" || field === "revisionId"
      ? tag === "id"
      : field === "revisionTimestamp"
        ? tag === "timestamp"
        : field === tag;
    if (closedField) field = null;
    if (tag === "revision") inRevision = false;
    if (tag === "page" && page) {
      ready.push(page);
      page = null;
    }
  });
  parser.on("error", (error) => { parseError = error; });

  const stream = createReadStream(filename, { highWaterMark: 64 * 1024 });
  for await (const chunk of stream) {
    onBytes?.(chunk);
    parser.write(decoder.write(chunk));
    if (parseError) throw parseError;
    while (ready.length) yield ready.shift()!;
  }
  const tail = decoder.end();
  if (tail) parser.write(tail);
  parser.close();
  if (parseError) throw parseError;
  while (ready.length) yield ready.shift()!;
}

/** Simple explicit wiki-link extraction; intentionally does not infer factual claims. */
export function extractWikitextLinks(wikitext: string, subject: string, limit = 500) {
  const links = new Map<string, { title: string; evidence: string }>();
  const normalizeLabel = (text: string) => text
    .replace(/<[^>]*>/g, " ")
    .replace(/'{2,5}/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);

  for (const match of wikitext.matchAll(/\[\[([^\[\]]{1,1000})\]\]/g)) {
    const parts = match[1].split("|");
    const rawTarget = (parts.shift() ?? "").split("#", 1)[0].replace(/^:/, "").replace(/_/g, " ").trim();
    if (!rawTarget || rawTarget.includes(":") || rawTarget.toLocaleLowerCase() === subject.toLocaleLowerCase()) continue;
    const title = normalizeLabel(rawTarget);
    const evidence = normalizeLabel(parts.length ? parts.join("|") : rawTarget);
    if (!title || !evidence || links.has(title.toLocaleLowerCase())) continue;
    links.set(title.toLocaleLowerCase(), { title, evidence });
    if (links.size >= limit) break;
  }
  return [...links.values()];
}
