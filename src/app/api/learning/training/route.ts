import { readJson, route } from "@/core/errors";
import { prepareTraining } from "@/modules/learning/training";

export const POST = route(async (req) => prepareTraining(await readJson<{ datasetId: string; baseModel: string; method?: string }>(req)));
