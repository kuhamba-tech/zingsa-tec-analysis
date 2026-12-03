import { cronApiOrigin } from "@/lib/cronOrigin";

/**
 * Hourly UTC tick. Space Weather News publish + Slack fire only at
 * 08:00 / 13:00 / 17:00 CAT when ZGIIS_HOURLY_NEWS_PUBLISH=1 (slot gate on by default).
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ created: false, reason: "cron_unauthorized" }, { status: 401 });
  }
  if (process.env.ZGIIS_FORECAST_CENTRE_AUTO_DRAFT !== "1" && process.env.ZGIIS_HOURLY_NEWS_PUBLISH !== "1") {
    return Response.json({ created: false, reason: "automatic_drafts_disabled" });
  }
  const target = new URL("/api/space-weather-router/", cronApiOrigin());
  target.searchParams.set("__zr", "/space-weather/forecast-centre/evaluate");
  const headers = new Headers({ Accept: "application/json", "X-Cron-Secret": secret });
  const apiKey = process.env.API_KEY || process.env.NEXT_PUBLIC_API_KEY;
  if (apiKey) headers.set("X-API-Key", apiKey);
  try {
    const response = await fetch(target, { method: "POST", cache: "no-store", headers, signal: AbortSignal.timeout(105_000) });
    if (!response.ok) return Response.json({ created: false, reason: "assessment_failed" }, { status: 502 });
    return Response.json(await response.json());
  } catch {
    return Response.json({ created: false, reason: "assessment_unavailable" }, { status: 502 });
  }
}
