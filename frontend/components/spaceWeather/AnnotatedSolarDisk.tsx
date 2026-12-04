"use client";

import { useEffect, useMemo, useState } from "react";
import { getSolarBrief, type SolarMonitorRegion } from "@/lib/api";
import { resolveClientApiUrl } from "@/lib/clientApiBase";
import { detectCandidateCoronalHoles, type CoronalHoleRegion } from "@/lib/coronalHoleDetect";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./AnnotatedSolarDisk.module.css";

const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? "";
const VIEW = 100;
const LATEST_AIA193 = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg";
const LIVE_REFRESH_MS = 5 * 60_000;

function nextProxyUrl(src: string, bust?: number) {
  const url = `/api/sdo-image-proxy?url=${encodeURIComponent(src)}`;
  return bust != null ? `${url}&t=${bust}` : url;
}

function fastapiProxyUrl(src: string, bust?: number) {
  const url = resolveClientApiUrl(`/space-weather/sdo-image-proxy?url=${encodeURIComponent(src)}`);
  return bust != null ? `${url}${url.includes("?") ? "&" : "?"}t=${bust}` : url;
}

async function fetchImageBlob(src: string, bust?: number) {
  const attempts: Array<{ url: string; headers?: HeadersInit }> = [
    { url: nextProxyUrl(src, bust) },
    {
      url: fastapiProxyUrl(src, bust),
      headers: API_KEY ? { "X-API-Key": API_KEY } : {},
    },
  ];

  let lastError: Error | null = null;
  for (const attempt of attempts) {
    try {
      const response = await fetch(attempt.url, {
        cache: "no-store",
        headers: attempt.headers,
      });
      if (!response.ok) throw new Error(`proxy ${response.status}`);
      const blob = await response.blob();
      if (!blob.type.startsWith("image/") && blob.size < 1024) {
        throw new Error("proxy returned non-image");
      }
      return blob;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error("SDO proxy unavailable");
}

async function detectRegions(src: string, bust?: number): Promise<CoronalHoleRegion[]> {
  const blob = await fetchImageBlob(src, bust);
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(bitmap, 0, 0);
    return detectCandidateCoronalHoles(
      ctx.getImageData(0, 0, canvas.width, canvas.height),
      { maxRegions: 4 },
    ).regions;
  } finally {
    bitmap.close();
  }
}

function visibleRegions(monitors: SolarMonitorRegion[]) {
  return monitors.filter(
    (region) =>
      region.draw_x != null
      && region.draw_y != null
      && Number.isFinite(region.draw_x)
      && Number.isFinite(region.draw_y)
      && Math.abs(region.central_meridian_deg) < 90,
  );
}

export default function AnnotatedSolarDisk({
  src,
  alt,
  onError,
  className,
  liveLatest = false,
}: {
  src: string;
  alt: string;
  onError?: () => void;
  className?: string;
  /** When true, always use NASA's current AIA 193 quicklook and refresh annotations. */
  liveLatest?: boolean;
}) {
  const [regions, setRegions] = useState<CoronalHoleRegion[]>([]);
  const [arLabels, setArLabels] = useState<SolarMonitorRegion[]>([]);
  const [failedDetect, setFailedDetect] = useState(false);
  const [bust, setBust] = useState(() => Date.now());
  const [frameNote, setFrameNote] = useState("latest SDO quicklook");

  const imageSrc = liveLatest ? LATEST_AIA193 : src;
  const displaySrc = useMemo(
    () => (liveLatest ? nextProxyUrl(LATEST_AIA193, bust) : src),
    [liveLatest, bust, src],
  );

  useEffect(() => {
    if (!liveLatest) return;
    const stop = startVisiblePolling(async () => {
      setBust(Date.now());
      try {
        const brief = await getSolarBrief();
        setArLabels(visibleRegions(brief.monitor_regions ?? []));
        const issued = brief.monitor_issued || brief.updated_utc;
        setFrameNote(issued ? `live · regions ${issued}` : "live SDO AIA 193 quicklook");
      } catch {
        setArLabels([]);
      }
    }, LIVE_REFRESH_MS);
    return stop;
  }, [liveLatest]);

  useEffect(() => {
    let cancelled = false;
    setRegions([]);
    setFailedDetect(false);

    async function run() {
      try {
        const next = await detectRegions(imageSrc, liveLatest ? bust : undefined);
        if (cancelled) return;
        setRegions(next);
        if (!next.length) setFailedDetect(true);
      } catch {
        if (!cancelled) setFailedDetect(true);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [imageSrc, liveLatest, bust]);

  return (
    <div className={className}>
      <div className={styles.frame}>
        <img
          key={displaySrc}
          src={displaySrc}
          alt={alt}
          loading="lazy"
          onError={onError}
        />
        <svg className={styles.overlay} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {liveLatest && (
            <g className={styles.grid} fill="none">
              <circle cx="50" cy="50" r="46.5" />
              <ellipse cx="50" cy="50" rx="23.25" ry="46.5" />
              <path d="M50 3.5V96.5 M3.5 50H96.5 M9.73 26.75H90.27 M9.73 73.25H90.27 M26.75 9.73H73.25 M26.75 90.27H73.25" />
            </g>
          )}
          {regions.map(region => (
            <polygon
              key={region.id}
              className={styles.hole}
              points={region.polygon.map(({ x, y }) => `${(x * VIEW).toFixed(2)},${(y * VIEW).toFixed(2)}`).join(" ")}
            />
          ))}
          {liveLatest && arLabels.map(region => (
            <text
              key={region.number}
              className={styles.arLabel}
              x={Math.min(94, Math.max(6, (region.draw_x ?? 0.5) * VIEW))}
              y={Math.min(97, Math.max(4, (region.draw_y ?? 0.5) * VIEW - 1.2))}
              textAnchor="middle"
            >
              {region.number}
            </text>
          ))}
        </svg>
      </div>
      {!failedDetect && regions.length > 0 && (
        <p className={styles.note}>
          Blue outlines mark the darkest Earth-facing patches that may be coronal holes, where faster solar wind can escape.{" "}
          {regions.some(region => region.nearDiskCentre) && "A central dark patch is highlighted for review. "}
          {liveLatest && arLabels.length > 0
            ? "Blue numbers are the latest NOAA active regions on the Earth-facing disk. "
            : null}
          Outlines are brightness-based candidates, not a confirmed CH catalogue.
        </p>
      )}
      {liveLatest && <p className={styles.meta}>AIA 193 Å · {frameNote} · NASA SDO</p>}
    </div>
  );
}
