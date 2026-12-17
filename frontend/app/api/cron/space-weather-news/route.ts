import { NextResponse } from "next/server";
import { cronApiOrigin } from "@/lib/cronOrigin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Scheduled public-news cycle: assess the measured national conditions, then publish,
 * update or close stories under the publication policy (deduplication, minimum
 * intervals, escalation). Runs without any browser open.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, published: false }, { status: 401 });
  }

  const target = `${cronApiOrigin()}/api/space-weather-router/?__zr=${encodeURIComponent("/space-weather/news/publish")}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  const apiKey = process.env.API_KEY || process.env.NEXT_PUBLIC_API_KEY;
  if (apiKey) headers["X-API-Key"] = apiKey;
  if (secret) headers["X-Cron-Secret"] = secret;

  try {
    const response = await fetch(target, { method: "POST", headers, cache: "no-store", redirect: "manual" });
    const body = await response.json().catch(() => null);
    return NextResponse.json(
      {
        ok: response.ok && body?.ok !== false,
        status: response.status,
        published: body?.published?.length ?? 0,
        updated: body?.updated?.length ?? 0,
        resolved: body?.resolved?.length ?? 0,
        suppressed: body?.suppressed ?? null,
        reason: body?.reason ?? null,
      },
      { status: response.ok ? 200 : 502 },
    );
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "space-weather news publish failed" },
      { status: 502 },
    );
  }
}
