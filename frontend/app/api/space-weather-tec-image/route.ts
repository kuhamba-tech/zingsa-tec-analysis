import { cronApiOrigin } from "@/lib/cronOrigin";
import { fieldHasMeasuredGrid, tecAdvisoryImage } from "@/lib/tecAdvisoryImage";
import type { IonoVtecPairResponse } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

const RETRY_MS = 4_000;
const BUDGET_MS = 80_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchPair(target: string, apiKey: string | undefined): Promise<IonoVtecPairResponse | null> {
  try {
    const response = await fetch(target, {
      cache: "no-store",
      headers: apiKey ? { "X-API-Key": apiKey } : undefined,
      signal: AbortSignal.timeout(35_000),
    });
    if (!response.ok) return null;
    return await response.json() as IonoVtecPairResponse;
  } catch {
    return null;
  }
}

/** Measured Current TEC PNG for Slack. Never returns an empty placeholder image. */
export async function GET() {
  const path = "/tec/vtec-compare";
  // Vercel serves /tec/* through the named tec-router function (?__zr=...), not space-weather-router.
  const target = process.env.VERCEL === "1"
    ? `${cronApiOrigin()}/api/tec-router/?__zr=${encodeURIComponent(path)}`
    : `${(process.env.ZGIIS_BACKEND_URL || "http://127.0.0.1:8000").replace(/\/$/, "")}${path}`;
  const apiKey = process.env.API_KEY || process.env.NEXT_PUBLIC_API_KEY;
  const deadline = Date.now() + BUDGET_MS;

  while (Date.now() < deadline) {
    const pair = await fetchPair(`${target}${target.includes("?") ? "&" : "?"}_ts=${Date.now()}`, apiKey);
    const current = pair?.current;
    if (fieldHasMeasuredGrid(current) && current) {
      const image = tecAdvisoryImage(current);
      if (image) return image;
    }
    if (Date.now() + RETRY_MS >= deadline) break;
    await sleep(RETRY_MS);
  }

  return new Response("Measured Current TEC map unavailable", { status: 503 });
}
