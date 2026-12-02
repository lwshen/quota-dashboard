import { NextResponse } from "next/server";
import { isLocalUsageTool } from "@/shared/local-usage";
import { parseLocalUsageBounds, readLocalUsageTrend } from "@/server/storage";
import { importLocalUsage } from "@/server/usage/local-usage-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const bounds = parseLocalUsageBounds(params.get("bounds"));
  const source = params.get("source") || null;
  const tool = params.get("tool") || null;
  const model = params.get("model") || null;
  if (!bounds || (tool !== null && !isLocalUsageTool(tool)) || (source?.length ?? 0) > 160 || (model?.length ?? 0) > 160) {
    return NextResponse.json({ error: "用量时间范围或筛选条件无效。" }, { status: 400 });
  }
  return NextResponse.json(readLocalUsageTrend(bounds, { source, tool, model }), { headers: { "Cache-Control": "private, no-store" } });
}

export function POST(request: Request) {
  return importLocalUsage(request);
}
