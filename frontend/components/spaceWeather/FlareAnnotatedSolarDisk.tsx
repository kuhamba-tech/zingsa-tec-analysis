"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getSolarArchiveDay,
  getSolarBrief,
  type SolarArchiveDay,
  type SolarBriefResponse,
  type SolarMonitorRegion,
} from "@/lib/api";
import { analyzeWeeklySunDevelopment } from "@/lib/sunWeekChartAnalysis";
import { startVisiblePolling } from "@/lib/visiblePolling";
import AnalysisExplainPanel from "./AnalysisExplainPanel";
import styles from "./FlareAnnotatedSolarDisk.module.css";

type ArchiveFrame = SolarArchiveDay["frames"][number];

type AnnotatedFlare = {
  time: string;
  flare_class: string;
  region: number | null;
  x: number;
  y: number;
  day: string;
};

const MAX_FLARES = 3;
const MAX_FRAME_OFFSET_MS = 3 * 60 * 60_000;
const LATEST_AIA131 = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0131.jpg";

function dayOffsetsFromNow(): string[] {
  const now = Date.now();
  return [0, -1, -2].map((offset) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10));
}

function flareRank(cls: string): number {
  const match = /^([ABCMX])(\d+(?:\.\d+)?)/i.exec(cls.trim());
  if (!match) return 0;
  const letter = match[1].toUpperCase();
  const level = { A: 1, B: 2, C: 3, M: 4, X: 5 }[letter] ?? 0;
  return level * 100 + Number(match[2]);
}

function formatPeakTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { time: "—", date: "—" };
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const month = date.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  return {
    time: `${hours}:${minutes} UTC`,
    date: `${month} ${date.getUTCDate()}, ${date.getUTCFullYear()}`,
  };
}

/** NOAA brief events store date as YYYY/MM/DD and maximum as HH:MM only. */
function briefPeakIso(dateText: string | null | undefined, maximum: string): string | null {
  const day = String(dateText || "").trim().replace(/\//g, "-");
  const clock = String(maximum || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
  if (!match) return null;
  const iso = `${day}T${match[1].padStart(2, "0")}:${match[2]}:00Z`;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}

function nearestFrame(frames: ArchiveFrame[] | undefined, time: number) {
  let frame: ArchiveFrame | undefined;
  let best = MAX_FRAME_OFFSET_MS + 1;
  for (const candidate of frames ?? []) {
    const distance = Math.abs(Date.parse(candidate.time) - time);
    if (distance < best) {
      best = distance;
      frame = candidate;
    }
  }
  return frame;
}

type CalloutCorner = "tl" | "tr" | "bl" | "br";

/** Prefer the disk quadrant nearest the flare; never stack two callouts on one corner. */
function calloutSide(x: number, y: number, used: Set<CalloutCorner>): CalloutCorner {
  const preferred: CalloutCorner =
    y < 0.5 ? (x < 0.5 ? "tl" : "tr") : x < 0.5 ? "bl" : "br";
  if (!used.has(preferred)) return preferred;
  const order: CalloutCorner[] =
    x < 0.5 ? ["tl", "bl", "tr", "br"] : ["tr", "br", "tl", "bl"];
  return order.find((side) => !used.has(side)) ?? preferred;
}

function placeFromMonitor(
  region: number | null,
  peakIso: string,
  monitors: SolarMonitorRegion[],
): { x: number; y: number } | null {
  if (region == null) return null;
  const match = monitors.find((item) => item.number === region);
  if (!match) return null;
  if (match.draw_x != null && match.draw_y != null) {
    return { x: match.draw_x, y: match.draw_y };
  }
  if (match.label_x != null && match.label_y != null) {
    return { x: match.label_x, y: match.label_y };
  }
  // Approximate Earth-facing placement from heliographic CMD + latitude ("12 N").
  const peak = Date.parse(peakIso);
  if (!Number.isFinite(peak)) return null;
  const hours = (peak - Date.parse(`${peakIso.slice(0, 10)}T00:00:00Z`)) / 3_600_000;
  const latParts = /^(\d+(?:\.\d+)?)\s*([NS])$/i.exec(match.latitude.trim());
  if (!latParts) return null;
  const latDeg = latParts[2].toUpperCase() === "S" ? -Number(latParts[1]) : Number(latParts[1]);
  if (!Number.isFinite(latDeg)) return null;
  const cmd = match.central_meridian_deg + hours * (13.2 / 24);
  if (Math.abs(cmd) >= 100) return null;
  const latRad = (latDeg * Math.PI) / 180;
  const cmdRad = (cmd * Math.PI) / 180;
  if (Math.cos(latRad) * Math.cos(cmdRad) <= 0) return null;
  return {
    x: 0.5 + 0.465 * Math.cos(latRad) * Math.sin(cmdRad),
    y: 0.5 - 0.465 * Math.sin(latRad),
  };
}

function fromArchive(days: Array<{ day: string; data: SolarArchiveDay }>): AnnotatedFlare[] {
  const all: AnnotatedFlare[] = [];
  for (const { day, data } of days) {
    for (const flare of data.flare_regions ?? []) {
      if (flare.x == null || flare.y == null) continue;
      if (!Number.isFinite(flare.x) || !Number.isFinite(flare.y)) continue;
      if (!/^[CMX]/i.test(flare.flare_class)) continue;
      all.push({
        time: flare.time,
        flare_class: flare.flare_class,
        region: flare.region,
        x: flare.x,
        y: flare.y,
        day,
      });
    }
  }
  return all;
}

function fromBrief(brief: SolarBriefResponse | null): AnnotatedFlare[] {
  if (!brief?.sun_events?.length) return [];
  const monitors = brief.monitor_regions ?? [];
  const out: AnnotatedFlare[] = [];
  for (const event of brief.sun_events) {
    if (!/^[CMX]/i.test(event.flare_class)) continue;
    const peakIso = briefPeakIso(event.date, event.maximum);
    if (!peakIso) continue;
    const placed = placeFromMonitor(event.region, peakIso, monitors);
    if (!placed) continue;
    out.push({
      time: peakIso,
      flare_class: event.flare_class,
      region: event.region,
      x: placed.x,
      y: placed.y,
      day: event.date?.replace(/\//g, "-") || peakIso.slice(0, 10),
    });
  }
  return out;
}

/** Prefer the newest M/X flares, then newest C-class, up to MAX_FLARES. */
function pickLatestFlares(candidates: AnnotatedFlare[]): AnnotatedFlare[] {
  const dedup = new Map<string, AnnotatedFlare>();
  for (const flare of candidates) {
    const key = `${flare.flare_class}:${flare.time.slice(0, 16)}:${flare.region ?? ""}`;
    const previous = dedup.get(key);
    if (!previous || Date.parse(flare.time) >= Date.parse(previous.time)) dedup.set(key, flare);
  }
  const all = [...dedup.values()];
  const mx = all
    .filter((flare) => /^[MX]/i.test(flare.flare_class))
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || flareRank(b.flare_class) - flareRank(a.flare_class));
  const c = all
    .filter((flare) => /^C/i.test(flare.flare_class))
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time) || flareRank(b.flare_class) - flareRank(a.flare_class));
  const picked = [...mx.slice(0, MAX_FLARES)];
  for (const flare of c) {
    if (picked.length >= MAX_FLARES) break;
    picked.push(flare);
  }
  return picked.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

export default function FlareAnnotatedSolarDisk({
  periodEnd: _periodEnd,
}: {
  /** Kept for API compatibility; live disk always uses the current UTC day. */
  periodEnd?: string;
}) {
  const [archives, setArchives] = useState<Array<{ day: string; data: SolarArchiveDay }>>([]);
  const [brief, setBrief] = useState<SolarBriefResponse | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading NASA SDO flare archive…");

  useEffect(() => {
    let active = true;
    const load = async () => {
      const days = dayOffsetsFromNow();
      const [briefResult, ...archiveResults] = await Promise.all([
        getSolarBrief().catch(() => null),
        ...days.map(async (day) => {
          try {
            const data = await getSolarArchiveDay(day);
            return { day, data };
          } catch {
            return null;
          }
        }),
      ]);
      if (!active) return;
      const ok = archiveResults.filter(
        (item): item is { day: string; data: SolarArchiveDay } => item != null,
      );
      setBrief(briefResult);
      setArchives(ok);
      setStatus(ok.length || briefResult ? "" : "NASA SDO flare archive unavailable.");
    };
    const stop = startVisiblePolling(load, 3 * 60_000);
    return () => {
      active = false;
      stop();
    };
  }, []);

  const flares = useMemo(
    () => pickLatestFlares([...fromArchive(archives), ...fromBrief(brief)]),
    [archives, brief],
  );

  const focusTime = flares.length
    ? Math.max(...flares.map((flare) => Date.parse(flare.time)))
    : Date.now();

  const liveFrame = useMemo(() => {
    const image = brief?.monitor_images?.find((item) => item.key === "aia131")
      ?? brief?.images?.find((item) => /131/.test(item.key) || /131/.test(item.title));
    if (!image?.url) return null;
    return {
      time: image.image_time || new Date().toISOString(),
      url: image.url || image.fallback_url,
    } satisfies ArchiveFrame;
  }, [brief]);

  const frame = useMemo(() => {
    const pool = archives.flatMap((item) => item.data.frames ?? []);
    const nearPeak = nearestFrame(pool, focusTime);
    // Prefer the live SDO 131 frame when annotating the latest events.
    if (liveFrame?.url) return liveFrame;
    return nearPeak ?? pool.at(-1) ?? { time: new Date().toISOString(), url: LATEST_AIA131 };
  }, [archives, focusTime, liveFrame]);

  const showImage = Boolean(frame && failedUrl !== frame.url);
  const weekAnalysis = useMemo(
    () =>
      analyzeWeeklySunDevelopment({
        brief,
        peaks: flares.map((flare) => ({ x: Date.parse(flare.time), label: flare.flare_class })),
      }),
    [brief, flares],
  );
  const revision = `${brief?.updated_utc ?? ""}:${flares.map((flare) => `${flare.flare_class}:${flare.time}`).join("|")}:${frame?.time ?? ""}`;

  return (
    <AnalysisExplainPanel
      analysis={weekAnalysis}
      label="Flare-annotated solar disk · weekly development"
      revision={revision}
    >
    <figure className={styles.figure} aria-label="NASA SDO sun with annotated flare positions">
      <div className={styles.disk}>
        {showImage && frame ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- SDO archive JPEGs are timestamped remote assets. */}
            <img
              key={frame.url}
              src={frame.url}
              alt={`NASA SDO AIA 131 Å solar disk recorded ${frame.time}`}
              width={1024}
              height={1024}
              decoding="async"
              onError={() => setFailedUrl(frame.url)}
              className={styles.image}
            />
            {(() => {
              const usedCorners = new Set<CalloutCorner>();
              return flares.map((flare) => {
                const peak = formatPeakTime(flare.time);
                const side = calloutSide(flare.x, flare.y, usedCorners);
                usedCorners.add(side);
                return (
                  <div key={`${flare.time}:${flare.flare_class}:${flare.region ?? "n"}`} className={styles.markerLayer}>
                    <span
                      className={styles.hotspot}
                      style={{ left: `${flare.x * 100}%`, top: `${flare.y * 100}%` }}
                      aria-hidden
                    />
                    <aside className={`${styles.callout} ${styles[side]}`}>
                      <div className={styles.crop} aria-hidden>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={frame.url}
                          alt=""
                          style={{
                            objectPosition: `${flare.x * 100}% ${flare.y * 100}%`,
                            transformOrigin: `${flare.x * 100}% ${flare.y * 100}%`,
                          }}
                        />
                      </div>
                      <p>
                        <strong>{flare.flare_class} flare</strong>
                        {flare.region != null ? <span>AR{flare.region}</span> : null}
                        <span>{peak.time}</span>
                        <span>{peak.date}</span>
                      </p>
                    </aside>
                  </div>
                );
              });
            })()}
          </>
        ) : (
          <p className={styles.status} role="status">
            {frame ? "The SDO image could not be downloaded." : status || "No SDO AIA 131 Å frame is available."}
          </p>
        )}
      </div>
      <figcaption className={styles.caption}>
        {showImage && frame
          ? `NASA SDO AIA 131 Å · latest NOAA-located flares · ${String(frame.time).replace("T", " ").slice(0, 19)} UTC`
          : "NASA SDO AIA 131 Å · waiting for archive frames and NOAA flare locations."}
        {flares.length
          ? ` Marked: ${flares.map((flare) => flare.flare_class).join(", ")}.`
          : " No located C/M/X flares with disk positions in the latest NOAA reports."}
      </figcaption>
    </figure>
    </AnalysisExplainPanel>
  );
}
