"use client";

import { useEffect, useState } from "react";
import { GradientHybridMap } from "@/components/maps/TecGradientMaps";
import { getIonoVtecPair } from "@/lib/api";
import { loadOpenLayers } from "@/lib/loadOpenLayers";
import type { IonoVtecField } from "@/lib/types";

const EMPTY_GRID: Array<Array<number | null>> = [];
const MAX_ATTEMPTS = 24;
const RETRY_MS = 5_000;

function fieldReady(field: IonoVtecField | undefined): boolean {
  return Boolean(field?.available && field.lat0 != null && field.lon0 != null && field.grid.length);
}

/** Capture-only Current TEC map. Slack uses /api/space-weather-tec-image/ instead of this page. */
export default function CurrentTecCapturePage() {
  const [field, setField] = useState<IonoVtecField | undefined>(undefined);
  const [waiting, setWaiting] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void loadOpenLayers().catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load() {
      attempt += 1;
      try {
        const pair = await getIonoVtecPair(true);
        if (cancelled) return;
        const next = pair.current;
        setField(next);
        if (fieldReady(next)) {
          setWaiting(false);
          setFailed(false);
          return;
        }
      } catch {
        if (cancelled) return;
      }
      if (attempt >= MAX_ATTEMPTS) {
        if (!cancelled) {
          setWaiting(false);
          setFailed(true);
        }
        return;
      }
      timer = setTimeout(() => {
        void load();
      }, RETRY_MS);
    }

    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const ready = fieldReady(field);
  const scaleMax = ready && field?.max_tecu != null && field.max_tecu > 0 ? field.max_tecu : null;

  return (
    <div
      style={{ background: "#07111c", minHeight: "100vh", padding: "0.75rem" }}
      data-tec-ready={ready ? "1" : "0"}
      data-tec-waiting={waiting ? "1" : "0"}
    >
      <div style={{ maxWidth: "52rem", margin: "0 auto" }}>
        {waiting && !ready ? (
          <p role="status" style={{ color: "#cfe6fb", fontSize: "0.95rem", padding: "2rem 0.5rem" }}>
            Waiting for measured Current TEC… Slack attaches the rendered map image only after this data is ready.
          </p>
        ) : null}
        {(ready || failed || !waiting) && (
          <GradientHybridMap
            title={ready && field ? `Current TEC · ${field.label}` : "Current TEC"}
            unit="TECU"
            grid={ready && field ? field.grid : EMPTY_GRID}
            lat0={field?.lat0 ?? -23}
            lon0={field?.lon0 ?? 25}
            diverging={false}
            scaleMax={scaleMax}
            emptyMessage={
              failed
                ? field?.message || "No measured TEC in this 15-minute window."
                : "Loading the measured TEC map…"
            }
          />
        )}
        <p style={{ color: "#fff", fontSize: "0.85rem", marginTop: "0.65rem", lineHeight: 1.45 }}>
          Measured national TEC map from GNSS pierce points inside the red Zimbabwe outline.
        </p>
      </div>
    </div>
  );
}
