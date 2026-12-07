"use client";

import { useEffect, useMemo, useState } from "react";
import { getSolarBrief, type SolarMonitorRegion } from "@/lib/api";
import { resolveClientApiUrl } from "@/lib/clientApiBase";
import { detectCandidateCoronalHoles, type CoronalHoleRegion } from "@/lib/coronalHoleDetect";
import { getLoadProfile, scheduleSecondary } from "@/lib/loadBudget";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./AnnotatedSolarDisk.module.css";

const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? "";
const VIEW = 100;
const LATEST_AIA193_1024 = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg";
const LATEST_AIA193_512 = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0193.jpg";
const LIVE_REFRESH_MS = 5 * 60_000;

const blobCache = new Map<string, Promise<Blob>>();
const regionCache = new Map<string, CoronalHoleRegion[]>();

function preferCompactTextures(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(max-width: 900px)").matches || getLoadProfile().lightPayload;
}

function compactSdoUrl(url: string): string {
  return url.replace(/latest_1024_/g, "latest_512_").replace(/latest_2048_/g, "latest_512_");
}

function nextProxyUrl(src: string, bust?: number) {
  const url = `/api/sdo-image-proxy?url=${encodeURIComponent(src)}`;
  return bust != null ? `${url}&t=${bust}` : url;
}

function fastapiProxyUrl(src: string, bust?: number) {
  const url = resolveClientApiUrl(`/space-weather/sdo-image-proxy?url=${encodeURIComponent(src)}`);
  return bust != null ? `${url}${url.includes("?") ? "&" : "?"}t=${bust}` : url;
}

function cacheKey(src: string, bust?: number) {
  return bust != null ? `${src}#${bust}` : src;
}

async function fetchImageBlob(src: string, bust?: number) {
  const key = cacheKey(src, bust);
  const cached = blobCache.get(key);
  if (cached) return cached;

  const inflight = (async () => {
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
          cache: "force-cache",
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
  })();

  blobCache.set(key, inflight);
  try {
    return await inflight;
  } catch (error) {
    blobCache.delete(key);
    throw error;
  }
}

async function detectRegions(src: string, bust?: number): Promise<CoronalHoleRegion[]> {
  const key = cacheKey(src, bust);
  const hit = regionCache.get(key);
  if (hit) return hit;

  const blob = await fetchImageBlob(src, bust);
  const bitmap = await createImageBitmap(blob);
  try {
    // Downsample before hole detection to keep main-thread work bounded.
    const maxEdge = preferCompactTextures() ? 320 : 512;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const regions = detectCandidateCoronalHoles(
      ctx.getImageData(0, 0, width, height),
      { maxRegions: preferCompactTextures() ? 3 : 5 },
    ).regions;
    regionCache.set(key, regions);
    return regions;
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
  priority = false,
  detectHoles = true,
}: {
  src: string;
  alt: string;
  onError?: () => void;
  className?: string;
  /** When true, always use NASA's current AIA 193 quicklook and refresh annotations. */
  liveLatest?: boolean;
  /** Mark the LCP hero so the browser fetches it early. */
  priority?: boolean;
  /** When false, skip coronal-hole canvas analysis. */
  detectHoles?: boolean;
}) {
  const [regions, setRegions] = useState<CoronalHoleRegion[]>([]);
  const [arLabels, setArLabels] = useState<SolarMonitorRegion[]>([]);
  const [failedDetect, setFailedDetect] = useState(false);
  const [bust, setBust] = useState(() => Date.now());
  const [frameNote, setFrameNote] = useState("latest SDO quicklook");
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const apply = () => setCompact(preferCompactTextures());
    apply();
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 900px)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const latestUrl = compact ? LATEST_AIA193_512 : LATEST_AIA193_1024;
  const imageSrc = liveLatest
    ? latestUrl
    : (compact && /sdo\.gsfc\.nasa\.gov/.test(src) ? compactSdoUrl(src) : src);
  const displaySrc = useMemo(() => {
    if (liveLatest) return nextProxyUrl(latestUrl, bust);
    if (compact && /sdo\.gsfc\.nasa\.gov/.test(src)) return nextProxyUrl(compactSdoUrl(src));
    return src;
  }, [liveLatest, bust, src, compact, latestUrl]);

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
    if (!detectHoles) {
      setRegions([]);
      setFailedDetect(false);
      return;
    }
    let cancelled = false;
    setRegions([]);
    setFailedDetect(false);

    const run = () => {
      void detectRegions(imageSrc, liveLatest ? bust : undefined)
        .then((next) => {
          if (cancelled) return;
          setRegions(next);
          if (!next.length) setFailedDetect(true);
        })
        .catch(() => {
          if (!cancelled) setFailedDetect(true);
        });
    };

    // Keep hole detection off the News critical path; idle / secondary schedule.
    const cancel = scheduleSecondary(run, getLoadProfile());
    return () => {
      cancelled = true;
      cancel();
    };
  }, [imageSrc, liveLatest, bust, detectHoles]);

  return (
    <div className={className}>
      <div className={styles.frame}>
        <img
          key={displaySrc}
          src={displaySrc}
          alt={alt}
          width={compact ? 512 : 1024}
          height={compact ? 512 : 1024}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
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
