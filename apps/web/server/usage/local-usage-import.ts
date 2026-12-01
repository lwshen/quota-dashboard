import { parseLocalUsageReport, saveLocalUsageReport } from "@/server/storage";
import { LOCAL_USAGE_IMPORT_LIMIT } from "@/shared/local-usage";

export async function importLocalUsage(request: Request) {
  const tooLarge = () => Response.json({ error: "用量文件不能超过 16 MB。" }, { status: 413 });
  if (Number(request.headers.get("content-length")) > LOCAL_USAGE_IMPORT_LIMIT) return tooLarge();

  let value: unknown;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = request.body?.getReader();
    if (reader) {
      try {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          size += chunk.value.byteLength;
          if (size > LOCAL_USAGE_IMPORT_LIMIT) {
            void reader.cancel().catch(() => {});
            return tooLarge();
          }
          chunks.push(chunk.value);
        }
      } finally {
        reader.releaseLock();
      }
    }
    value = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    return Response.json({ error: "文件不是有效的 JSON。" }, { status: 400 });
  }
  const now = Date.now();
  const report = parseLocalUsageReport(value, now);
  if (!report) return Response.json({ error: "用量文件格式无效，请使用看板提供的导出脚本。" }, { status: 400 });
  return Response.json({ source: report.source, updated: saveLocalUsageReport(report, now) });
}
