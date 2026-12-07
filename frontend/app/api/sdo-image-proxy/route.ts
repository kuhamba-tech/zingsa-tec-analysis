import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Same-origin NASA SDO proxy so the News page can detect coronal holes without tainting the canvas. */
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
    return NextResponse.json({ detail: "Only http(s) SDO URLs are allowed." }, { status: 400 });
  }
  if (host !== "sdo.gsfc.nasa.gov") {
    return NextResponse.json({ detail: "Only NASA SDO image URLs are allowed." }, { status: 400 });
  }
  if (!parsed.pathname.includes("/assets/img/")) {
    return NextResponse.json({ detail: "Only SDO asset image paths are allowed." }, { status: 400 });
  }

  const isLatestQuicklook = parsed.pathname.includes("/latest/latest_");
  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        "User-Agent": "ZGIIS/1.0 (Zimbabwe space-weather dashboard)",
        Accept: "image/*",
        ...(isLatestQuicklook ? { "Cache-Control": "no-cache" } : {}),
      },
      cache: isLatestQuicklook ? "no-store" : "force-cache",
      next: isLatestQuicklook ? { revalidate: 0 } : { revalidate: 300 },
    });
    if (!upstream.ok) {
      return NextResponse.json(
        { detail: `SDO image fetch failed: ${upstream.status}` },
        { status: 502 },
      );
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return NextResponse.json({ detail: "SDO response was not an image." }, { status: 502 });
    }
    const body = await upstream.arrayBuffer();
    const lastModified = upstream.headers.get("last-modified");
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        ...(lastModified ? { "Last-Modified": lastModified } : {}),
        "Cache-Control": isLatestQuicklook
          ? "no-store, max-age=0, must-revalidate"
          : "public, max-age=300",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ detail: `SDO image fetch failed: ${message}` }, { status: 502 });
  }
}
