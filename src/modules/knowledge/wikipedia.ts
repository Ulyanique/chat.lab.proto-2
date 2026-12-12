export interface WikipediaLink {
  title: string;
  evidence: string;
}

export interface WikipediaArticle {
  title: string;
  sourceUrl: string;
  links: WikipediaLink[];
}

function attributes(tag: string) {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return result;
}

function decodePath(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function decodeEntities(text: string) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => safeCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => safeCodePoint(parseInt(n, 16)));
}

function safeCodePoint(value: number) {
  return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
    ? String.fromCodePoint(value)
    : "�";
}

function wikiUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443") ||
      !/(^|\.)wikipedia\.org$/i.test(url.hostname) ||
      !url.pathname.startsWith("/wiki/")
    ) return null;
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

/** Extracts a conservative article-link graph from a saved Wikimedia article HTML page. */
export function extractWikipediaArticle(html: string, fallbackUrl?: string): WikipediaArticle | null {
  const linkTag = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map(([tag]) => attributes(tag))
    .find((a) => a.rel?.toLowerCase().split(/\s+/).includes("canonical"));
  const canonical = wikiUrl(linkTag?.href ?? fallbackUrl);
  if (!canonical) return null;

  const pageTitle = decodePath(canonical.pathname.slice("/wiki/".length))
    .replace(/_/g, " ")
    .trim();
  if (!pageTitle) return null;

  const contentStart = html.search(/id=["']mw-content-text["']/i);
  const contentHtml = contentStart < 0 ? html : html.slice(contentStart, html.search(/id=["']catlinks["']/i) > contentStart ? html.search(/id=["']catlinks["']/i) : undefined);
  const links = new Map<string, WikipediaLink>();
  for (const match of contentHtml.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const a = attributes(match[0].slice(0, match[0].indexOf(">") + 1));
    const isWikiLink = a.rel?.toLowerCase().split(/\s+/).includes("mw:wikilink") ?? false;
    if (!a.href || (!isWikiLink && contentStart < 0)) continue;
    let target: URL;
    try {
      target = new URL(a.href, canonical);
    } catch {
      continue;
    }
    if (target.hostname !== canonical.hostname || !target.pathname.startsWith("/wiki/")) continue;
    const rawTitle = decodePath(target.pathname.slice("/wiki/".length).split("#")[0]).replace(/_/g, " ").trim();
    // Namespace pages, anchors and non-article routes are not knowledge-graph concepts.
    if (!rawTitle || rawTitle.includes(":") || rawTitle.toLocaleLowerCase() === pageTitle.toLocaleLowerCase()) continue;
    const title = (a.title || rawTitle).trim();
    const evidence = decodeEntities(match[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 300);
    if (!title || !evidence || links.has(title.toLocaleLowerCase())) continue;
    links.set(title.toLocaleLowerCase(), { title, evidence });
    if (links.size >= 500) break;
  }

  return { title: pageTitle, sourceUrl: canonical.href, links: [...links.values()] };
}
