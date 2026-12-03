"use client";

import { useEffect, useMemo, useState } from "react";
import { getSolarArchiveDay, type SolarArchiveDay } from "@/lib/api";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./FlareAnnotatedSolarDisk.module.css";

type ArchiveFrame = SolarArchiveDay["frames"][number];
type FlareRegion = SolarArchiveDay["flare_regions"][number];

type AnnotatedFlare = FlareRegion & {
  x: number;
  y: number;
  day: string;
};

const MAX_FLARES = 3;
const MAX_FRAME_OFFSET_MS = 45 * 60_000;

function utcDay(iso: string) {
  return iso.slice(0, 10);
}

function dayOffsets(anchor: string): string[] {
  const base = Date.parse(`${anchor}T12:00:00Z`);
  if (!Number.isFinite(base)) return [anchor];
  return [0, -1, -2].map((offset) =>
    new Date(base + offset * 86_400_000).toISOString().slice(0, 10),
  );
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

function calloutSide(x: number, y: number, index: number): "tl" | "tr" | "bl" | "br" {
  if (index === 0) return x < 0.5 ? "tl" : "tr";
  if (index === 1) return x < 0.5 ? "tr" : "tl";
  return y < 0.55 ? "br" : "bl";
}

function pickFlares(days: Array<{ day: string; data: SolarArchiveDay }>): AnnotatedFlare[] {
  const all: AnnotatedFlare[] = [];
  for (const { day, data } of days) {
    for (const flare of data.flare_regions ?? []) {
      if (flare.x == null || flare.y == null) continue;
      if (!Number.isFinite(flare.x) || !Number.isFinite(flare.y)) continue;
      if (!/^[CMX]/i.test(flare.flare_class)) continue;
      all.push({ ...flare, x: flare.x, y: flare.y, day });
    }
  }
  return all
    .sort((a, b) => flareRank(b.flare_class) - flareRank(a.flare_class) || Date.parse(b.time) - Date.parse(a.time))
    .slice(0, MAX_FLARES)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

export default function FlareAnnotatedSolarDisk({
  periodEnd,
}: {
  /** Bulletin end time — used to choose which UTC days to load. */
  periodEnd?: string;
}) {
  const anchorDay = useMemo(() => {
    const stamp = periodEnd ? Date.parse(periodEnd) : Date.now();
    return new Date(Number.isFinite(stamp) ? stamp : Date.now()).toISOString().slice(0, 10);
  }, [periodEnd]);
  const days = useMemo(() => dayOffsets(anchorDay), [anchorDay]);
  const [archives, setArchives] = useState<Array<{ day: string; data: SolarArchiveDay }>>([]);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading NASA SDO flare archive…");

  useEffect(() => {
    let active = true;
    const load = async () => {
      const results = await Promise.all(
        days.map(async (day) => {
          try {
            const data = await getSolarArchiveDay(day);
            return { day, data };
          } catch {
            return null;
          }
        }),
      );
      if (!active) return;
      const ok = results.filter((item): item is { day: string; data: SolarArchiveDay } => item != null);
      setArchives(ok);
      setStatus(ok.length ? "" : "NASA SDO flare archive unavailable.");
    };
    const stop = startVisiblePolling(load, 5 * 60_000);
    return () => {
      active = false;
      stop();
    };
  }, [days]);

  const flares = useMemo(() => pickFlares(archives), [archives]);
  const focusTime = flares.length
    ? Date.parse(flares[flares.length - 1].time)
    : Date.parse(`${anchorDay}T12:00:00Z`);
  const frame = useMemo(() => {
    const preferred = archives.find((item) => item.day === utcDay(new Date(focusTime).toISOString()));
    const pool = [
      ...(preferred?.data.frames ?? []),
      ...archives.flatMap((item) => item.data.frames ?? []),
    ];
    return nearestFrame(pool, focusTime) ?? pool.at(-1);
  }, [archives, focusTime]);

  const showImage = Boolean(frame && failedUrl !== frame.url);

  return (
    <figure className={styles.figure} aria-label="NASA SDO sun with annotated flare positions">
      <div className={styles.disk}>
        {showImage && frame ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- SDO archive JPEGs are timestamped remote assets. */}
            <img
              key={frame.url}
              src={frame.url}
              alt={`NASA SDO AIA 131 Å solar disk recorded ${frame.time}`}
              width={512}
              height={512}
              decoding="async"
              onError={() => setFailedUrl(frame.url)}
              className={styles.image}
            />
            {flares.map((flare, index) => {
              const peak = formatPeakTime(flare.time);
              const side = calloutSide(flare.x, flare.y, index);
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
            })}
          </>
        ) : (
          <p className={styles.status} role="status">
            {frame ? "The SDO image could not be downloaded." : status || "No SDO AIA 131 Å frame is available."}
          </p>
        )}
      </div>
      <figcaption className={styles.caption}>
        {showImage && frame
          ? `NASA SDO AIA 131 Å · flare source regions annotated from NOAA event reports · ${frame.time.replace("T", " ").slice(0, 19)} UTC`
          : "NASA SDO AIA 131 Å · waiting for archive frames and NOAA flare locations."}
        {flares.length
          ? ` Marked: ${flares.map((flare) => flare.flare_class).join(", ")}.`
          : " No located M/C/X flares with disk positions in the recent archive."}
      </figcaption>
    </figure>
  );
}
