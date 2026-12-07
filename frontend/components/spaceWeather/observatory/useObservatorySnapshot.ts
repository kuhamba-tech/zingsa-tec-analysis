"use client";

import { useEffect, useState } from "react";
import { getSunEarthObservatory, getSunEarthObservatoryContext } from "@/lib/api";
import type { SunEarthObservatoryResponse } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";

const REFRESH_MS = 60_000;
const SEEK_DST_MS = 30_000;

function dstNeedsSeek(data: SunEarthObservatoryResponse | null): boolean {
  const quality = data?.geomagnetic?.dst?.quality;
  return quality === "Delayed" || quality === "Stale";
}

export function useObservatorySnapshot() {
  const [data, setData] = useState<SunEarthObservatoryResponse | null>(null);
  const [context, setContext] = useState<Pick<SunEarthObservatoryResponse, "earth_epic" | "zimbabwe_vtec"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seekDst = dstNeedsSeek(data);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        // While Dst is Delayed/Stale, force NOAA kyoto-dst refresh until a newer hour lands.
        const next = await getSunEarthObservatory(seekDst);
        if (!active) return;
        setData(next);
        setError(null);
      } catch (err) {
        if (!active) return;
        // Keep any previous snapshot on screen; only surface an error when we have nothing yet.
        setError(err instanceof Error ? err.message : "Observatory snapshot unavailable.");
      } finally {
        if (active) setLoading(false);
      }
    };
    const stop = startVisiblePolling(load, seekDst ? SEEK_DST_MS : REFRESH_MS);
    const stopContext = startVisiblePolling(async () => {
      try {
        const next = await getSunEarthObservatoryContext();
        if (active) setContext(next);
      } catch {
        // EPIC / VTEC are optional — never block the live Sun–Earth scene on them.
      }
    }, REFRESH_MS);
    return () => {
      active = false;
      stop();
      stopContext();
    };
  }, [seekDst]);

  return { data, context, error, loading };
}

export type ObservatorySnapshot = ReturnType<typeof useObservatorySnapshot>;
