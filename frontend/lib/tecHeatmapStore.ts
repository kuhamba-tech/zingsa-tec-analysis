"use client";

import { getTecHeatmap } from "@/lib/api";
import type { TecHeatmapResponse } from "@/lib/types";

const TTL_MS = 20_000;
const REFRESH_MS = 30_000;

type Listener = (heatmap: TecHeatmapResponse | null) => void;

let latest: TecHeatmapResponse | null = null;
let savedAt = 0;
let inflight: Promise<TecHeatmapResponse | null> | null = null;
let timer: number | null = null;
let refCount = 0;
let visibilityBound = false;
const listeners = new Set<Listener>();

function publish(next: TecHeatmapResponse | null) {
  latest = next;
  savedAt = Date.now();
  listeners.forEach((listener) => listener(next));
}

function onVisibilityChange() {
  if (typeof document === "undefined" || refCount <= 0) return;
  if (document.hidden) {
    stopTimer();
    return;
  }
  void loadTecHeatmap(true);
  startTimer();
}

function bindVisibility() {
  if (visibilityBound || typeof document === "undefined") return;
  document.addEventListener("visibilitychange", onVisibilityChange);
  visibilityBound = true;
}

function unbindVisibility() {
  if (!visibilityBound || typeof document === "undefined") return;
  document.removeEventListener("visibilitychange", onVisibilityChange);
  visibilityBound = false;
}

function startTimer() {
  if (typeof window === "undefined" || timer != null) return;
  if (typeof document !== "undefined" && document.hidden) return;
  timer = window.setInterval(() => {
    void loadTecHeatmap(true);
  }, REFRESH_MS);
}

function stopTimer() {
  if (typeof window === "undefined" || timer == null) return;
  window.clearInterval(timer);
  timer = null;
}

export function peekTecHeatmap(): TecHeatmapResponse | null {
  return latest;
}

export function subscribeTecHeatmap(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shared live-TEC fetch so the map, strip, and page boot do not each wait on a new build. */
export function loadTecHeatmap(force = false): Promise<TecHeatmapResponse | null> {
  if (!force && latest && Date.now() - savedAt < TTL_MS) {
    return Promise.resolve(latest);
  }
  if (inflight) return inflight;
  inflight = getTecHeatmap(0.05, false)
    .then((heatmap) => {
      publish(heatmap);
      return heatmap;
    })
    .catch(() => latest)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/**
 * Retain the live TEC heatmap poll. Callers must pair with
 * {@link releaseLiveTecHeatmap} when the map section unmounts.
 */
export function ensureLiveTecHeatmap(): void {
  if (typeof window === "undefined") return;
  refCount += 1;
  if (refCount === 1) {
    bindVisibility();
    void loadTecHeatmap();
    startTimer();
  }
}

/** Drop one retain on the live TEC heatmap poll; stop when no consumers remain. */
export function releaseLiveTecHeatmap(): void {
  if (typeof window === "undefined") return;
  if (refCount <= 0) return;
  refCount -= 1;
  if (refCount === 0) {
    stopTimer();
    unbindVisibility();
  }
}
