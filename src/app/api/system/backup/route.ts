import { route } from "@/core/errors";
import { exportBackup, integrityCheck, listBackups, writeBackupFile } from "@/modules/system/backup";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  if (new URL(req.url).searchParams.get("download")) {
    const data = await exportBackup();
    return new Response(JSON.stringify(data), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="local-ai-core-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }
  return { backups: await listBackups(), integrity: await integrityCheck() };
});

export const POST = route(async () => ({ file: await writeBackupFile() }));
