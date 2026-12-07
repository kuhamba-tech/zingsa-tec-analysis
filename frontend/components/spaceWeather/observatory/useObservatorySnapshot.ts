"use client";

import { useEffect, useState } from "react";
import { getSunEarthObservatory, getSunEarthObservatoryContext } from "@/lib/api";
import type { SunEarthObservatoryResponse } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";

const REFRESH_MS = 60_000;

export function useObservatorySnapshot() {
  const [data, setData] = useState<SunEarthObservatoryResponse | null>(null);
  const [context, setContext] = useState<Pick<SunEarthObservatoryResponse, "earth_epic" | "zimbabwe_vtec"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await getSunEarthObservatory();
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
    const stop = startVisiblePolling(load, REFRESH_MS);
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
  }, []);

  return { data, context, error, loading };
}

export type ObservatorySnapshot = ReturnType<typeof useObservatorySnapshot>;
