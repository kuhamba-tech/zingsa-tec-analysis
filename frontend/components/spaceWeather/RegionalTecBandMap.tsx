"use client";

import { useEffect, useState } from "react";
import { GradientHybridMap } from "@/components/maps/TecGradientMaps";
import { getIonoVtecPair, peekIonoVtecPair } from "@/lib/api";
import { loadOpenLayers } from "@/lib/loadOpenLayers";
import type { IonoVtecPairResponse } from "@/lib/types";
import styles from "./RegionalTecBandMap.module.css";

const EMPTY_GRID: Array<Array<number | null>> = [];

function scaleOf(pair: IonoVtecPairResponse | null): number {
  const values = [
    pair?.morning?.max_tecu,
    pair?.noon?.max_tecu,
    pair?.night?.max_tecu,
    pair?.current?.max_tecu,
  ].filter((value): value is number => value != null && Number.isFinite(value) && value > 0);
  return values.length ? Math.max(...values) : 0;
}

/** Measured Zimbabwe TEC map (satellite basemap + red outline) for News regional context. */
export default function RegionalTecBandMap() {
  const [pair, setPair] = useState<IonoVtecPairResponse | null>(() => peekIonoVtecPair());
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    void loadOpenLayers().catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cached = peekIonoVtecPair();
    if (cached) setPair(cached);
    setFailed(false);
    async function refresh(force: boolean) {
      try {
        const payload = await getIonoVtecPair(force);
        if (cancelled) return;
        setPair(payload);
        setFailed(false);
        const complete = [payload.night, payload.morning, payload.noon, payload.current]
          .every(field => field?.available);
        timer = setTimeout(() => void refresh(true), complete ? 90_000 : 30_000);
      } catch {
        if (cancelled) return;
        setFailed(true);
        timer = setTimeout(() => void refresh(true), 30_000);
      }
    }
    void refresh(retry > 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [retry]);

  const waiting = !failed && pair == null;
  const field = pair?.current;
  const ready = Boolean(field?.available && field.lat0 != null && field.lon0 != null && field.grid.length);
  const scale = scaleOf(pair);
  const title = ready && field ? `Current TEC · ${field.label}` : "Current TEC";

  return (
    <figure className={styles.figure} aria-label="Measured Zimbabwe TEC map">
      {failed && (
        <p className={styles.status} role="status">
          The TEC map could not be loaded.{" "}
          <button className="btn" type="button" onClick={() => setRetry(value => value + 1)}>
            Retry TEC map
          </button>
        </p>
      )}
      <div className={styles.mapFrame}>
        <GradientHybridMap
          title={title}
          unit="TECU"
          grid={ready && field ? field.grid : EMPTY_GRID}
          lat0={field?.lat0 ?? -23}
          lon0={field?.lon0 ?? 25}
          diverging={false}
          scaleMax={ready ? scale : null}
          emptyMessage={
            waiting
              ? "Loading the measured TEC map…"
              : field?.message || "No measured TEC in this 15-minute window."
          }
        />
      </div>
      <figcaption className={styles.caption}>
        Measured national TEC map from GNSS pierce points inside the red Zimbabwe outline.
        Use the regional cards beside it for northern, central and southern station averages.
      </figcaption>
    </figure>
  );
}
