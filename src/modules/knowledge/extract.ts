import { AppError } from "@/core/errors";

const MAX_BYTES = 15 * 1024 * 1024;

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

/** Document Processor: turns an uploaded file into plain text. */
export async function extractText(filename: string, buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_BYTES) throw new AppError("File is larger than 15 MB", 413, "too_large");
  const ext = filename.toLowerCase().split(".").pop() ?? "";

  if (ext === "pdf") {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await pdfText(pdf, { mergePages: true });
    return (Array.isArray(text) ? text.join("\n\n") : text).trim();
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer });
    return value.trim();
  }
  const raw = buffer.toString("utf8");
  if (ext === "html" || ext === "htm") return htmlToText(raw);
  if (ext === "json") {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }
  if (raw.includes("\u0000")) throw new AppError(`Unsupported binary file type: .${ext}`, 415, "unsupported");
  return raw.trim();
}
