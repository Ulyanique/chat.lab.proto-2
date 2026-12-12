import { readJson, route } from "@/core/errors";
import { submitFeedback } from "@/modules/learning/feedback";

export const POST = route(async (req) => submitFeedback(await readJson<{ messageId: string; rating: number; correction?: string }>(req)));
