import { createHash, timingSafeEqual } from "node:crypto";
import { ENV } from "@/runtime/env";
import { importLocalUsage } from "@/server/usage/local-usage-import";

export const runtime = "nodejs";

function digest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export function POST(request: Request) {
  if (!ENV.localUsageUploadToken) return Response.json({ error: "自动上传未启用。" }, { status: 503 });
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token || !timingSafeEqual(digest(token), digest(ENV.localUsageUploadToken))) {
    return Response.json({ error: "上传密钥无效。" }, { status: 401 });
  }
  return importLocalUsage(request);
}
