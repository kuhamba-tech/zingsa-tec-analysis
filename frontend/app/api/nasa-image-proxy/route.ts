import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED: Array<{ host: string; pathIncludes: string[] }> = [
  { host: "sdo.gsfc.nasa.gov", pathIncludes: ["/assets/img/"] },
  { host: "epic.gsfc.nasa.gov", pathIncludes: ["/archive/"] },
  { host: "eoimages.gsfc.nasa.gov", pathIncludes: ["/images/"] },
];

/** Same-origin NASA image proxy for SDO + DSCOVR EPIC Earth frames. */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("url")?.trim() ?? "";
  if (!raw) {
    return NextResponse.json({ detail: "url is required" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return NextResponse.json({ detail: "Invalid url" }, { status: 400 });
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return NextResponse.json({ detail: "Only http(s) NASA URLs are allowed." }, { status: 400 });
  }
  const rule = ALLOWED.find(item => item.host === host);
  if (!rule || !rule.pathIncludes.some(part => parsed.pathname.includes(part))) {
    return NextResponse.json({ detail: "Only approved NASA image URLs are allowed." }, { status: 400 });
  }

  const fresh = parsed.pathname.includes("/latest/") || host === "epic.gsfc.nasa.gov";
  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)",
        Accept: "image/*",
        ...(fresh ? { "Cache-Control": "no-cache" } : {}),
      },
      cache: fresh ? "no-store" : "force-cache",
      next: fresh ? { revalidate: 0 } : { revalidate: 3600 },
    });
    if (!upstream.ok) {
      return NextResponse.json(
        { detail: `NASA image fetch failed: ${upstream.status}` },
        { status: 502 },
      );
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return NextResponse.json({ detail: "NASA response was not an image." }, { status: 502 });
    }
    const body = await upstream.arrayBuffer();
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": fresh
          ? "no-store, max-age=0, must-revalidate"
          : "public, max-age=3600",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ detail: `NASA image fetch failed: ${message}` }, { status: 502 });
  }
}
