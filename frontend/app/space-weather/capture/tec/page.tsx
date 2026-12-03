"use client";

import { useEffect, useState } from "react";
import { GradientHybridMap } from "@/components/maps/TecGradientMaps";
import { getIonoVtecPair } from "@/lib/api";
import { loadOpenLayers } from "@/lib/loadOpenLayers";
import type { IonoVtecField } from "@/lib/types";

const EMPTY_GRID: Array<Array<number | null>> = [];

/** Capture-only Current TEC map for Slack Space Weather News section 6. */
export default function CurrentTecCapturePage() {
  const [field, setField] = useState<IonoVtecField | undefined>(undefined);
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    void loadOpenLayers().catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const pair = await getIonoVtecPair(true);
        if (cancelled) return;
        setField(pair.current);
      } catch {
        if (!cancelled) setField(undefined);
      } finally {
        if (!cancelled) setWaiting(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const ready = Boolean(field?.available && field.lat0 != null && field.lon0 != null && field.grid.length);
  const scaleMax = ready && field?.max_tecu != null && field.max_tecu > 0 ? field.max_tecu : null;

  return (
    <div style={{ background: "#07111c", minHeight: "100vh", padding: "0.75rem" }}>
      <div style={{ maxWidth: "52rem", margin: "0 auto" }}>
        <GradientHybridMap
          title={ready && field ? `Current TEC · ${field.label}` : "Current TEC"}
          unit="TECU"
          grid={ready && field ? field.grid : EMPTY_GRID}
          lat0={field?.lat0 ?? -23}
          lon0={field?.lon0 ?? 25}
          diverging={false}
          scaleMax={scaleMax}
          emptyMessage={
            waiting
              ? "Loading the measured TEC map…"
              : field?.message || "No measured TEC in this 15-minute window."
          }
        />
        <p style={{ color: "#fff", fontSize: "0.85rem", marginTop: "0.65rem", lineHeight: 1.45 }}>
          Measured national TEC map from GNSS pierce points inside the red Zimbabwe outline.
        </p>
      </div>
    </div>
  );
}
