import os from "node:os";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { datasets, trainingRuns } from "@/db/schema";
import { AppError, notFound } from "@/core/errors";
import { DATA_DIR } from "@/core/logger";
import { exportDatasetJsonl } from "./datasets";

/**
 * Fine-tuning pipeline *preparation*. The core never trains on its own:
 * it exports versioned JSONL files and a trainer config into data/datasets,
 * after checking available resources. Training itself is run manually with
 * an external trainer (e.g. Unsloth / Axolotl / llama.cpp finetune); the resulting
 * adapter is then registered in Models and must pass the Evaluation Engine before promotion.
 */
export async function prepareTraining(input: { datasetId: string; baseModel: string; method?: string }) {
  const [d] = await db.select().from(datasets).where(eq(datasets.id, input.datasetId));
  if (!d) throw notFound("Dataset");
  if (!input.baseModel?.trim()) throw new AppError("baseModel is required");
  const method = ["lora", "qlora", "full"].includes(input.method ?? "") ? input.method! : "qlora";
  const ramGb = os.totalmem() / 1024 ** 3;
  const warnings: string[] = [];
  if (method === "full") warnings.push("Full fine-tuning is not realistic on 8 GB RAM / RTX 3050; use QLoRA.");
  if (ramGb < 12) warnings.push(`Only ${ramGb.toFixed(1)} GB RAM detected: stop other apps and use a ≤3B model with QLoRA.`);
  if (d.train.length < 50) warnings.push(`Only ${d.train.length} training examples; results will be weak (50–500+ recommended).`);

  const dir = path.join(DATA_DIR, "datasets", `v${d.version}`);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "train.jsonl"), await exportDatasetJsonl(d.id, "train"));
  await writeFile(path.join(dir, "validation.jsonl"), await exportDatasetJsonl(d.id, "validation"));
  const config = {
    baseModel: input.baseModel,
    method,
    lora: { r: 16, alpha: 32, dropout: 0.05, targetModules: ["q_proj", "k_proj", "v_proj", "o_proj"] },
    quantization: method === "qlora" ? "4bit-nf4" : "none",
    epochs: 2,
    batchSize: 1,
    gradientAccumulation: 8,
    maxSeqLength: 1024,
    train: path.join(dir, "train.jsonl"),
    validation: path.join(dir, "validation.jsonl"),
  };
  await writeFile(path.join(dir, "trainer-config.json"), JSON.stringify(config, null, 2));
  const [run] = await db
    .insert(trainingRuns)
    .values({
      datasetId: d.id,
      baseModel: input.baseModel,
      method,
      config,
      status: "prepared",
      note: `Files written to ${dir}. Run your trainer manually, register the adapter in Models, then evaluate.${warnings.length ? " Warnings: " + warnings.join(" ") : ""}`,
    })
    .returning();
  return { run, warnings, dir };
}

export async function listTrainingRuns() {
  return db.select().from(trainingRuns).orderBy(desc(trainingRuns.createdAt)).limit(20);
}
