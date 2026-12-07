"use client";

import { useEffect, useRef, useState } from "react";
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
  const dataRef = useRef<SunEarthObservatoryResponse | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;

    const schedule = (delay: number) => {
      if (!active || document.hidden) return;
      timer = setTimeout(() => {
        void run();
      }, delay);
    };

    const run = async () => {
      timer = undefined;
      if (!active || running || document.hidden) return;
      running = true;
      try {
        // While Dst is Delayed/Stale, force NOAA kyoto-dst refresh until a newer hour lands.
        const seek = dstNeedsSeek(dataRef.current);
        const next = await getSunEarthObservatory(seek);
        if (!active) return;
        dataRef.current = next;
        setData(next);
        setError(null);
      } catch (err) {
        if (!active) return;
        // Keep any previous snapshot on screen; only surface an error when we have nothing yet.
        setError(err instanceof Error ? err.message : "Observatory snapshot unavailable.");
      } finally {
        running = false;
        if (active) setLoading(false);
        if (active && !document.hidden) {
          schedule(dstNeedsSeek(dataRef.current) ? SEEK_DST_MS : REFRESH_MS);
        }
      }
    };

    const visibilityChanged = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!document.hidden && !running) schedule(0);
    };

    document.addEventListener("visibilitychange", visibilityChanged);
    schedule(0);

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
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      stopContext();
    };
  }, []);

  return { data, context, error, loading };
}

export type ObservatorySnapshot = ReturnType<typeof useObservatorySnapshot>;
