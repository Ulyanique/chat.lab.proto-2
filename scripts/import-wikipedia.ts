import "dotenv/config";

function parseArgs(args: string[]) {
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const part = args[i];
    if (!part.startsWith("--")) throw new Error(`Unexpected argument: ${part}`);
    const [rawKey, inline] = part.slice(2).split("=", 2);
    const key = rawKey.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (inline !== undefined) result[key] = inline;
    else if (args[i + 1] && !args[i + 1].startsWith("--")) result[key] = args[++i];
    else throw new Error(`Missing value for --${rawKey}`);
  }
  return result;
}

const HELP = `Import a local, uncompressed MediaWiki pages-articles XML dump.

Usage:
  npm run wiki:import -- --file ./enwiki-sample.xml --dump-id enwiki-20261201-sample \\
    --language en --license "CC BY-SA 4.0 / GFDL" \\
    --attribution "Wikipedia contributors; see source revisions" [--batch-size 25] [--max-pages 100]

The dump ID must identify one immutable file/version. Re-running the same ID resumes from the last committed page ID. Completed imports are normally a no-op (legacy raw-Wikitext rows are normalized once). .bz2 files must be decompressed before import.`;

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(HELP);
    return;
  }
  const args = parseArgs(process.argv.slice(2));
  const supported = new Set(["file", "dumpId", "language", "license", "attribution", "batchSize", "maxPages"]);
  const unknown = Object.keys(args).filter((key) => !supported.has(key));
  if (unknown.length) throw new Error(`Unknown option(s): ${unknown.join(", ")}`);
  const positiveInt = (value: string | undefined, name: string) => {
    if (value === undefined) return undefined;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`--${name} must be a positive integer`);
    return parsed;
  };

  const [{ pool }, { importWikipediaDump }] = await Promise.all([
    import("@/db"),
    import("@/modules/knowledge/wikipedia-dump"),
  ]);
  try {
    const result = await importWikipediaDump({
      file: args.file ?? "",
      dumpId: args.dumpId ?? "",
      language: args.language ?? "",
      license: args.license ?? "",
      attribution: args.attribution ?? "",
      batchSize: positiveInt(args.batchSize, "batch-size"),
      maxPages: positiveInt(args.maxPages, "max-pages"),
      onProgress: (state) => console.log(JSON.stringify({ progress: state })),
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  console.error(`\n${HELP}`);
  process.exitCode = 1;
});
