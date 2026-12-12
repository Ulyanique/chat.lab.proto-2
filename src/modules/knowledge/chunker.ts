/** Splits text into overlapping chunks along paragraph boundaries, keeping the nearest markdown heading as context. */
export function chunkText(text: string, size = 800, overlap = 120): string[] {
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pieces: { text: string; heading: string }[] = [];
  let heading = "";
  for (const p of paragraphs) {
    const h = p.match(/^#{1,6}\s+(.+)$/m);
    if (h && p.startsWith("#") && p.split("\n").length === 1) {
      heading = h[1];
      continue;
    }
    if (p.length <= size) {
      pieces.push({ text: p, heading });
    } else {
      // long paragraph: split by sentences, then hard-split if still too long
      const sentences = p.split(/(?<=[.!?])\s+/);
      let cur = "";
      for (const s of sentences) {
        if ((cur + " " + s).length > size && cur) {
          pieces.push({ text: cur, heading });
          cur = s;
        } else cur = cur ? cur + " " + s : s;
        while (cur.length > size * 1.5) {
          pieces.push({ text: cur.slice(0, size), heading });
          cur = cur.slice(size - overlap);
        }
      }
      if (cur) pieces.push({ text: cur, heading });
    }
  }

  const chunks: string[] = [];
  let buf = "";
  let bufHeading = "";
  for (const piece of pieces) {
    if (buf && (buf + "\n\n" + piece.text).length > size) {
      chunks.push(bufHeading ? `${bufHeading}\n${buf}` : buf);
      const tail = buf.slice(Math.max(0, buf.length - overlap));
      buf = tail && tail.length < buf.length ? tail + "\n\n" + piece.text : piece.text;
      bufHeading = piece.heading;
    } else {
      if (!buf) bufHeading = piece.heading;
      buf = buf ? buf + "\n\n" + piece.text : piece.text;
    }
  }
  if (buf) chunks.push(bufHeading ? `${bufHeading}\n${buf}` : buf);
  return chunks;
}
