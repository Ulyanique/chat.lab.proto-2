import { route, readJson } from "@/core/errors";
import { runChat, type ChatEvent } from "@/modules/chat/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface Body {
  content?: string;
  mode?: "send" | "edit" | "regenerate";
  editMessageId?: string;
  useMemory?: boolean;
  useKnowledge?: boolean;
  attachments?: { name: string; text: string }[];
}

/** POST /api/chat/:id/message — streams the assistant answer as Server-Sent Events. */
export const POST = route<{ id: string }>(async (req, { id }) => {
  const body = await readJson<Body>(req);
  let content = body.content ?? "";
  for (const a of body.attachments ?? []) {
    content += `\n\n[Attached file: ${a.name}]\n\`\`\`\n${String(a.text).slice(0, 20_000)}\n\`\`\``;
  }

  const iterator = runChat({
    conversationId: id,
    content,
    mode: body.mode ?? "send",
    editMessageId: body.editMessageId,
    useMemory: body.useMemory !== false,
    useKnowledge: body.useKnowledge !== false,
    signal: req.signal, // aborts when the client cancels / disconnects
  });

  // Pull the first event eagerly so validation errors become proper HTTP errors.
  const first = await iterator.next();
  const enc = new TextEncoder();
  const frame = (e: ChatEvent) => enc.encode(`data: ${JSON.stringify(e)}\n\n`);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: ChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(frame(e));
        } catch {
          open = false; // client went away; keep draining so the partial answer is saved
        }
      };
      try {
        if (!first.done) send(first.value);
        if (!first.done) {
          for await (const e of iterator) send(e);
        }
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : "Generation failed" });
      } finally {
        if (open) {
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" },
  });
});
