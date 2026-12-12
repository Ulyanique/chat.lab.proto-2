const DISPLAY_TEMPLATES = new Set([
  "lang", "nowrap", "small", "smaller", "big", "mono", "plainlist", "ubl", "unbulleted list",
  "flatlist", "hlist", "quote", "blockquote", "center", "nobold", "nobold-unbulleted-list",
]);

function findTemplateEnd(text: string, start: number) {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text.startsWith("{{", i)) {
      depth++;
      i++;
    } else if (text.startsWith("}}", i)) {
      depth--;
      i++;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function splitTemplateParts(text: string) {
  const parts: string[] = [];
  let start = 0;
  let templateDepth = 0;
  let linkDepth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("{{", i)) {
      templateDepth++;
      i++;
    } else if (text.startsWith("}}", i) && templateDepth) {
      templateDepth--;
      i++;
    } else if (text.startsWith("[[", i)) {
      linkDepth++;
      i++;
    } else if (text.startsWith("]]", i) && linkDepth) {
      linkDepth--;
      i++;
    } else if (text[i] === "|" && templateDepth === 0 && linkDepth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function renderTemplate(body: string, depth: number): string {
  if (depth > 8) return " ";
  const [rawName = "", ...rawArgs] = splitTemplateParts(body);
  const name = rawName.trim().replace(/^(?:subst|safesubst):/i, "").toLowerCase();
  if (!DISPLAY_TEMPLATES.has(name) && name !== "convert" && name !== "cvt") return " ";
  const positional = rawArgs
    .map((arg) => arg.trim())
    .filter((arg) => arg && !/^[\w-]+\s*=/.test(arg))
    .map((arg) => renderTemplates(arg, depth + 1).trim())
    .filter(Boolean);
  if (name === "lang") return positional.slice(1).join(" ");
  if (name === "convert" || name === "cvt") return positional.slice(0, 2).join(" ");
  return positional.join(" ");
}

function renderTemplates(text: string, depth = 0): string {
  let out = "";
  for (let i = 0; i < text.length;) {
    if (text.startsWith("{{", i)) {
      const end = findTemplateEnd(text, i);
      if (end < 0) {
        out += " ";
        break;
      }
      out += renderTemplate(text.slice(i + 2, end - 2), depth + 1);
      i = end;
    } else {
      out += text[i++];
    }
  }
  return out;
}

function renderWikilinks(text: string) {
  let out = text;
  for (let pass = 0; pass < 6; pass++) {
    const next = out.replace(/\[\[([^\[\]]{1,2000})\]\]/g, (_whole, inside: string) => {
      const [rawTarget = "", ...labels] = inside.split("|");
      const target = rawTarget.split("#", 1)[0].replace(/^:/, "").replace(/_/g, " ").trim();
      if (!target || /^(?:file|image|category):/i.test(target)) return " ";
      if (target.includes(":")) return " ";
      return labels.length ? labels.join("|") : target;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

function decodeEntities(text: string) {
  return text
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function flattenTables(text: string) {
  return text
    .replace(/^\s*\{\|.*$/gm, "")
    .replace(/^\s*\|\}.*$/gm, "")
    .replace(/^\s*\|-.*$/gm, "")
    .replace(/^\s*!+\s?(.*)$/gm, (_line, cells: string) => cells.split(/!!/).map((cell) => cell.replace(/\s*!\s*$/, "").trim()).join(" | "))
    .replace(/^\s*\|\s?(.*)$/gm, (_line, cells: string) => cells.split(/\|\|/).map((cell) => cell.replace(/\s*\|\s*$/, "").trim()).filter(Boolean).join(" | "));
}

/** Deterministic, deliberately conservative Wikitext-to-text projection for retrieval. */
export function normalizeWikitext(wikitext: string): string {
  const literalRegions: string[] = [];
  let tokenPrefix = "\uE000WTX";
  while (wikitext.includes(tokenPrefix)) tokenPrefix += "X";
  let text = wikitext
    // <nowiki> disables Wikitext parsing: protect its literal contents from link/template passes.
    .replace(/<nowiki\b[^>]*>([\s\S]*?)<\/nowiki\s*>|<nowiki\b[^>]*\/\s*>/gi, (_match, contents: string | undefined) => {
      if (contents === undefined) return " ";
      const token = `${tokenPrefix}${literalRegions.length}\uE001`;
      literalRegions.push(contents);
      return token;
    })
    .replace(/<!---[\s\S]*?--->|<!--[\s\S]*?-->/g, " ")
    .replace(/<ref\b[^>]*\/\s*>/gi, " ")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref\s*>/gi, " ")
    .replace(/<references\b[^>]*>[\s\S]*?<\/references\s*>/gi, " ")
    .replace(/<(gallery|timeline)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(syntaxhighlight|source|math)\b[^>]*>|<\/(syntaxhighlight|source|math)\s*>/gi, "")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|table|section|blockquote|br)>/gi, "\n");
  text = renderTemplates(text);
  text = flattenTables(text);
  text = text.replace(/\[https?:\/\/[^\s\]]+(?:\s+([^\]]+))?\]/gi, (_all, label: string | undefined) => label || " ");
  text = renderWikilinks(text);
  text = text
    .replace(/^={1,6}\s*(.*?)\s*={1,6}\s*$/gm, "$1")
    .replace(/^\s*[*#;:]+\s?/gm, "")
    .replace(/'{2,5}/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  text = decodeEntities(text)
    .replace(/&(?:[a-z][a-z\d]+|#\d+|#x[\da-f]+);/gi, " ")
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
  return text.replace(new RegExp(`${tokenPrefix}(\\d+)\\uE001`, "g"), (_token, index: string) => literalRegions[Number(index)] ?? "");
}
