"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { ObservatoryMetric } from "@/lib/types";
import ObservatoryControls from "./ObservatoryControls";
import { useObservatorySnapshot } from "./useObservatorySnapshot";
import styles from "./LiveSunEarthObservatory.module.css";

const SunEarthScene = dynamic(() => import("./SunEarthScene"), {
  ssr: false,
  loading: () => (
    <div className={styles.viewportPlaceholder} role="status">
      Loading Sun–Earth scene…
    </div>
  ),
});

type Mode = "live" | "modelled" | "educational";

const WAVE_OPTIONS = [
  { key: "aia193", label: "193" },
  { key: "aia171", label: "171" },
  { key: "aia304", label: "304" },
  { key: "aia131", label: "131" },
  { key: "magnetogram", label: "HMI" },
] as const;

function formatMetric(metric: ObservatoryMetric | undefined | null, digits = 1): string {
  if (!metric || metric.value == null || !Number.isFinite(metric.value)) return "—";
  const abs = Math.abs(metric.value);
  const text = abs >= 1000 || (abs > 0 && abs < 0.01)
    ? metric.value.toExponential(2)
    : metric.value.toLocaleString("en", { maximumFractionDigits: digits });
  return `${text} ${metric.unit}`.trim();
}

function qualityClass(quality: string | undefined): string {
  const key = (quality || "Unavailable").toLowerCase();
  if (key === "current") return styles.qualityCurrent;
  if (key === "delayed") return styles.qualityDelayed;
  if (key === "stale") return styles.qualityStale;
  if (key === "modelled") return styles.qualityModelled;
  if (key === "educational") return styles.qualityEducational;
  return styles.qualityUnavailable;
}

function MetricCard({ label, metric, digits = 1 }: { label: string; metric?: ObservatoryMetric | null; digits?: number }) {
  const quality = metric?.quality || "Unavailable";
  return (
    <div className={styles.metric}>
      <span className={styles.metricLabel}>{label}</span>
      <span className={styles.metricValue}>{formatMetric(metric, digits)}</span>
      <span className={`${styles.quality} ${qualityClass(quality)}`}>{quality}</span>
      <span className={styles.metricMeta}>
        {metric?.observed_at
          ? `Obs ${metric.observed_at.replace("T", " ").replace("Z", " UTC")}`
          : "No observation time"}
      </span>
    </div>
  );
}

export default function LiveSunEarthObservatory() {
  const { data, error, loading } = useObservatorySnapshot();
  const rootRef = useRef<HTMLElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [mode, setMode] = useState<Mode>("live");
  const [wavelengthKey, setWavelengthKey] = useState("aia193");
  const [playing, setPlaying] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [showMagnetosphere, setShowMagnetosphere] = useState(true);
  const [showSolarWind, setShowSolarWind] = useState(true);
  const [zoomZimbabwe, setZoomZimbabwe] = useState(false);
  const [eduNotice, setEduNotice] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReducedMotion(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 640px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setInView(true);
      },
      { rootMargin: "120px", threshold: 0.08 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === viewportRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const windOk = data?.solar_wind?.speed?.value != null;
  const modelledDisabled = !windOk || data?.magnetopause?.standoff_re == null;
  const particleBudget = isMobile ? 80 : 220;

  const onMode = (next: Mode) => {
    if (next === "educational") {
      setEduNotice(true);
      return;
    }
    setEduNotice(false);
    setMode(next);
  };

  const onFullscreen = () => {
    const node = viewportRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    void node.requestFullscreen?.();
  };

  return (
    <section ref={rootRef} className={`card ${styles.shell}`} aria-label="Live Sun–Earth Observatory">
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2 className={styles.title}>Live Sun–Earth Observatory</h2>
          <p className={styles.subtitle}>
            Real SDO disk textures and NOAA solar-wind / IMF drivers. Magnetopause standoff is
            Shue (1998) modelled response — not a full MHD run.
          </p>
        </div>
        <div className={styles.modes} role="tablist" aria-label="Observatory modes">
          <button
            type="button"
            role="tab"
            className={`${styles.modeBtn} ${mode === "live" ? styles.modeActive : ""}`}
            aria-selected={mode === "live"}
            onClick={() => onMode("live")}
          >
            Live observations
          </button>
          <button
            type="button"
            role="tab"
            className={`${styles.modeBtn} ${mode === "modelled" ? styles.modeActive : ""} ${modelledDisabled ? styles.modeDisabled : ""}`}
            aria-selected={mode === "modelled"}
            disabled={modelledDisabled}
            title={modelledDisabled ? "Solar-wind / IMF inputs unavailable for modelled response" : undefined}
            onClick={() => onMode("modelled")}
          >
            Modelled response
          </button>
          <button
            type="button"
            role="tab"
            className={`${styles.modeBtn} ${styles.modeDisabled}`}
            aria-selected={false}
            onClick={() => onMode("educational")}
          >
            Educational simulation
          </button>
        </div>
      </div>

      {eduNotice && (
        <p className={styles.notice} role="status">
          Educational sandbox is coming next. Phase 1 keeps live observations and modelled
          magnetopause / solar-wind response only — no synthetic values are written to the database.
        </p>
      )}

      <div className={styles.metrics} aria-label="Live observatory metrics">
        <MetricCard label="Solar wind" metric={data?.solar_wind?.speed} digits={0} />
        <MetricCard label="IMF Bz" metric={data?.imf?.bz} />
        <MetricCard label="Pdyn" metric={data?.solar_wind?.dynamic_pressure} digits={2} />
        <MetricCard label="Dst" metric={data?.geomagnetic?.dst} digits={0} />
        <MetricCard label="Zimbabwe VTEC" metric={data?.zimbabwe_vtec} digits={1} />
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Magnetopause R₀</span>
          <span className={styles.metricValue}>
            {data?.magnetopause?.standoff_re != null
              ? `${data.magnetopause.standoff_re.toFixed(2)} R_E`
              : "—"}
          </span>
          <span className={`${styles.quality} ${qualityClass(data?.magnetopause?.quality)}`}>
            {data?.magnetopause?.quality || "Unavailable"}
          </span>
          <span className={styles.metricMeta}>{data?.magnetopause?.model || "Shue (1998)"}</span>
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`${styles.viewport} ${fullscreen ? styles.viewportFullscreen : ""}`}
      >
        <div className={styles.wavelengths} role="group" aria-label="SDO wavelength">
          {WAVE_OPTIONS.map((wave) => (
            <button
              key={wave.key}
              type="button"
              className={`${styles.waveBtn} ${wavelengthKey === wave.key ? styles.waveActive : ""}`}
              onClick={() => setWavelengthKey(wave.key)}
            >
              {wave.label}
            </button>
          ))}
        </div>
        {!inView ? (
          <div className={styles.viewportPlaceholder}>Scroll to load the 3D observatory…</div>
        ) : loading && !data ? (
          <div className={styles.viewportPlaceholder} role="status">Loading observatory feeds…</div>
        ) : error && !data ? (
          <div className={styles.viewportPlaceholder} role="alert">{error}</div>
        ) : (
          <SunEarthScene
            data={data}
            wavelengthKey={wavelengthKey}
            playing={playing && mode !== "educational"}
            reducedMotion={reducedMotion}
            showMagnetosphere={showMagnetosphere && (mode === "modelled" || mode === "live")}
            showSolarWind={showSolarWind && windOk && (mode === "modelled" || mode === "live")}
            zoomZimbabwe={zoomZimbabwe}
            particleBudget={particleBudget}
          />
        )}
      </div>

      <ObservatoryControls
        playing={playing}
        onPlayingChange={setPlaying}
        reducedMotion={reducedMotion}
        onReducedMotionChange={(next) => {
          setReducedMotion(next);
          if (next) setPlaying(false);
        }}
        showMagnetosphere={showMagnetosphere}
        onShowMagnetosphereChange={setShowMagnetosphere}
        showSolarWind={showSolarWind}
        onShowSolarWindChange={setShowSolarWind}
        onZoomZimbabwe={() => {
          setZoomZimbabwe(true);
          window.setTimeout(() => setZoomZimbabwe(false), 800);
        }}
        onFullscreen={onFullscreen}
      />

      <div className={styles.statusRow}>
        <span>Source: {data?.source || "NOAA SWPC · NASA SDO"}</span>
        <span>Updated: {data?.updated_utc?.replace("T", " ").replace("Z", " UTC") || "—"}</span>
        <span>Mode: {mode === "live" ? "Live observations" : mode === "modelled" ? "Modelled response" : "Educational"}</span>
        {!windOk && <span>Solar-wind stream frozen — speed unavailable</span>}
      </div>
      <p className={styles.disclaimer}>
        {data?.disclaimer
          || "Distances, sizes and animation times are compressed for education. Earth texture: NASA Blue Marble via three-globe public sample (not live EPIC day-side imagery)."}
      </p>
    </section>
  );
}
