"use client";

import { useEffect, useState } from "react";
import { getSunEarthObservatory } from "@/lib/api";
import type { SunEarthObservatoryResponse } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";

const REFRESH_MS = 60_000;

export function useObservatorySnapshot() {
  const [data, setData] = useState<SunEarthObservatoryResponse | null>(null);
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
        setError(err instanceof Error ? err.message : "Observatory snapshot unavailable.");
      } finally {
        if (active) setLoading(false);
      }
    };
    const stop = startVisiblePolling(load, REFRESH_MS);
    return () => {
      active = false;
      stop();
    };
  }, []);

  return { data, error, loading, reload: () => getSunEarthObservatory(true).then(setData).catch(() => undefined) };
}
