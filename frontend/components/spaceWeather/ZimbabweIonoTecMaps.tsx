"use client";

import { useEffect, useRef, useState } from "react";
import { GradientHybridMap } from "@/components/maps/TecGradientMaps";
import { formatHarare } from "@/lib/advisoryShare";
import { getIonoVtecPair, peekIonoVtecPair } from "@/lib/api";
import { loadOpenLayers } from "@/lib/loadOpenLayers";
import { tecScaleFromVtec } from "@/lib/spaceWeatherMetrics";
import type { IonoVtecField, IonoVtecPairResponse } from "@/lib/types";

const EMPTY_GRID: Array<Array<number | null>> = [];

function scaleOf(pair: IonoVtecPairResponse | null): number {
  const values = [pair?.morning?.max_tecu, pair?.noon?.max_tecu, pair?.night?.max_tecu, pair?.current?.max_tecu].filter(
    (value): value is number => value != null && Number.isFinite(value) && value > 0,
  );
  return values.length ? Math.max(...values) : 0;
}

function TecMap({
  field,
  fallbackTitle,
  scaleMax,
  waiting,
  current,
  cached,
  generatedAt,
}: {
  field: IonoVtecField | undefined;
  fallbackTitle: string;
  scaleMax: number;
  waiting: boolean;
  current?: boolean;
  cached?: boolean;
  generatedAt?: string;
}) {
  const ready = Boolean(field?.available && field.lat0 != null && field.lon0 != null && field.grid.length);
  const observed = Date.parse(field?.observed_at ?? "");
  const age = Date.now() - observed;
  const status = current
    ? !Number.isFinite(age) || age < 0 ? "Measurement freshness unavailable"
      : age <= 15 * 60_000 ? "Recent measurements" : "Earlier measurements"
    : "Historical measurements";
  const title = !current && !field?.window_start && ready && field
    ? `${fallbackTitle} · ${field.label.replace(/^\w+ · /, "").replace(/ \([^)]* UT\)$/, "")}`
    : fallbackTitle;
  const snapshotStatus = [
    status,
    cached || field?.cached ? "cached snapshot" : null,
    field?.observed_at ? `newest input ${formatHarare(field.observed_at)}` : null,
    ready && field?.message ? field.message : null,
  ].filter(Boolean).join(" · ");
  return (
    <GradientHybridMap
      title={title}
      unit="TECU"
      grid={ready && field ? field.grid : EMPTY_GRID}
      lat0={field?.lat0 ?? -23}
      lon0={field?.lon0 ?? 25}
      diverging={false}
      scaleMax={ready ? scaleMax : null}
      measurementStart={field?.window_start}
      measurementEnd={field?.window_end}
      updatedAt={ready ? generatedAt : undefined}
      dataStatus={ready ? snapshotStatus : undefined}
      emptyMessage={
        waiting
          ? "Loading the measured TEC map…"
          : field?.message || "No measured TEC in this 15-minute window."
      }
    />
  );
}

function tecu(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value.toFixed(1);
}

function tecRangeComment(value: number): string {
  if (value < 10) return "below the platform's typical magnitude range (10 ≤ TEC < 40 TECU)";
  if (value < 40) return "within the platform's typical magnitude range (10 ≤ TEC < 40 TECU)";
  return `above the platform's typical magnitude range (10 ≤ TEC < 40 TECU), in the ${tecScaleFromVtec(value).title} magnitude band`;
}

function fieldSentence(name: string, field: IonoVtecField | undefined): string {
  if (!field) return `${name} has no measured grid yet; whether TEC was within or above the typical range cannot be assessed.`;
  const low = tecu(field.min_tecu);
  const high = tecu(field.max_tecu);
  const mean = tecu(field.mean_tecu);
  const label = field.window_start && field.window_end
    ? ` (${formatHarare(field.window_start)} – ${formatHarare(field.window_end)})`
    : "";
  if (!field.available || low == null || high == null || mean == null) {
    return `${name}${label}: ${field.message || "no measured grid in this 15-minute window."} Whether TEC was within or above the typical range cannot be assessed.`;
  }
  const peakComment = field.mean_tecu! < 40 && field.max_tecu! >= 40
    ? ` The mean was below 40 TECU, but the map maximum reached ${high} TECU, above the typical range.`
    : "";
  return `${name}${label} runs from ${low} to ${high} TECU, grid mean ${mean} TECU, from ${field.pierce_points} pierce points. The window mean was ${tecRangeComment(field.mean_tecu!)}.${peakComment}`;
}

export function zimbabweIonoMeasuredText(
  vtec: number | null,
  updatedUtc: string | null,
  pair: IonoVtecPairResponse | null,
  failed: boolean,
): string {
  const when = updatedUtc ? formatHarare(updatedUtc) : null;
  const measured = vtec != null && Number.isFinite(vtec) ? vtec : null;
  const level = measured == null ? null : tecScaleFromVtec(measured);
  const head = measured == null || level == null
    ? "Live network VTEC is unavailable."
    : `Network VTEC is ${measured.toFixed(1)} TECU${when ? ` at ${when}` : ""}. The current network mean is ${tecRangeComment(measured)}. These magnitude bands are descriptive, not validated local storm or GNSS safety limits.`;
  if (failed) {
    return `${head} The yesterday and current map grids could not be loaded from the TEC database.`;
  }
  if (!pair) {
    return `${head} Yesterday night, morning, and noon map statistics are still being calculated from the pierce points.`;
  }
  const note = pair.message && !pair.available ? ` ${pair.message}` : "";
  return `${head} ${fieldSentence("Yesterday night", pair.night)} ${fieldSentence("Yesterday morning", pair.morning)} ${fieldSentence("Yesterday noon", pair.noon)} ${fieldSentence("The current window", pair.current)}${note} One TECU is 10¹⁶ electrons per square metre. ΔTEC and ROTI stay unpublished until a quiet-day reference is validated.`;
}

type TecMapPeriod = "night" | "morning" | "noon" | "current";

const TEC_MAP_PERIODS: Array<{ key: TecMapPeriod; label: string }> = [
  { key: "night", label: "Night" },
  { key: "morning", label: "Morning" },
  { key: "noon", label: "Noon" },
  { key: "current", label: "Latest" },
];

export default function ZimbabweIonoTecMaps({
  onPair,
}: {
  onPair?: (pair: IonoVtecPairResponse | null, failed: boolean) => void;
}) {
  const rootRef = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);
  const [activePeriod, setActivePeriod] = useState<TecMapPeriod>("current");
  const [pair, setPair] = useState<IonoVtecPairResponse | null>(() => {
    const cached = peekIonoVtecPair();
    return cached ? { ...cached, cached: true } : null;
  });
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const onPairRef = useRef(onPair);
  onPairRef.current = onPair;

  useEffect(() => {
    onPairRef.current?.(pair, failed);
  }, [pair, failed]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "480px", threshold: 0.01 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Warm OpenLayers only once the maps are near the viewport.
  useEffect(() => {
    if (!inView) return;
    void loadOpenLayers().catch(() => {});
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    setFailed(false);
    async function refresh(force: boolean) {
      try {
        const payload = await getIonoVtecPair(force);
        if (cancelled) return;
        setPair(payload);
        setFailed(false);
        const complete = [payload.night, payload.morning, payload.noon, payload.current]
          .every((field) => field?.available);
        attempt = complete ? 0 : attempt + 1;
        // Incomplete cold responses retry quickly; settled maps poll slowly.
        const delay = complete
          ? 90_000
          : attempt <= 2
            ? 4_000
            : attempt <= 5
              ? 10_000
              : 30_000;
        timer = setTimeout(() => void refresh(true), delay);
      } catch {
        if (cancelled) return;
        setFailed(true);
        attempt += 1;
        timer = setTimeout(() => void refresh(true), attempt <= 3 ? 5_000 : 30_000);
      }
    }
    void refresh(false);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [retry, inView]);

  const waiting = inView && !failed && pair == null;
  const scale = scaleOf(pair);
  const activeField =
    activePeriod === "night" ? pair?.night
      : activePeriod === "morning" ? pair?.morning
        : activePeriod === "noon" ? pair?.noon
          : pair?.current;
  const activeTitle =
    activePeriod === "night" ? "Yesterday night"
      : activePeriod === "morning" ? "Yesterday morning"
        : activePeriod === "noon" ? "Yesterday noon"
          : "Latest TEC map";

  return (
    <section ref={rootRef} className="tec-gradient-maps" aria-label="Yesterday night, morning, and noon TEC">
      <h2>Yesterday night, morning, and noon</h2>
      <p>
        Following Matamba and Danskin (2022), the reference windows are 03:30–03:45,
        10:45–11:00, and 12:25–12:40 CAT. When there are too few observations,
        a later measured window on the same day may be shown. The latest map falls
        back to the most recent denser 15-minute window from the last 24 hours when
        the live bin has fewer than 8 pierce points. Each map uses 15 minutes of
        code TEC. Filled colours show median vertical TEC on a 1° grid over the
        street map, inside Zimbabwe’s red border. The maps share one colour scale.
        Elevation is at least 30°. One map loads at a time to keep phones responsive.
      </p>
      {!inView && (
        <p role="status">Scroll to load measured TEC maps…</p>
      )}
      {failed && (
        <p role="status">
          The TEC maps could not be loaded. The TEC database may be temporarily unavailable.
          {" "}
          <button className="btn" type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry TEC maps
          </button>
        </p>
      )}
      {waiting && <p>Placing pierce points for yesterday night, morning, and noon.</p>}
      {pair && !pair.available && pair.message && <p role="status">{pair.message}</p>}
      {inView && (
        <>
          <div className="tec-gradient-map-period-tabs" role="tablist" aria-label="TEC map period">
            {TEC_MAP_PERIODS.map((period) => (
              <button
                key={period.key}
                type="button"
                role="tab"
                aria-selected={activePeriod === period.key}
                className={`btn tec-gradient-map-period-btn${activePeriod === period.key ? " active" : ""}`}
                onClick={() => setActivePeriod(period.key)}
              >
                {period.label}
              </button>
            ))}
          </div>
          <div className="tec-gradient-map-row tec-gradient-map-row-single">
            <TecMap
              key={activePeriod}
              field={activeField}
              fallbackTitle={activeTitle}
              scaleMax={scale}
              waiting={waiting}
              current={activePeriod === "current"}
              cached={pair?.cached || failed}
              generatedAt={activePeriod === "current" ? pair?.generated_at : undefined}
            />
          </div>
        </>
      )}
    </section>
  );
}
