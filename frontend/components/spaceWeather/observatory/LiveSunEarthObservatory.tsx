"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { getSpaceWeather } from "@/lib/api";
import {
  TEC_VTEC_SCALE,
  formatVtecDisplay,
  tecScaleFromVtec,
  vtecColor,
} from "@/lib/spaceWeatherMetrics";
import type { ObservatoryMetric } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";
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

function nasaProxy(url: string) {
  return `/api/nasa-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;
}

function sdoProxy(url: string) {
  return `/api/sdo-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;
}

/** Prefer 512px SDO quicklooks on narrow viewports to cut image bytes. */
function sdoUrlForViewport(url: string | undefined | null, compact: boolean): string {
  const fallback = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg";
  const base = url || fallback;
  if (!compact) return base;
  return base.replace(/latest_1024_/g, "latest_512_").replace(/latest_2048_/g, "latest_512_");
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

function ZimbabweIonoMetric({
  metric,
  fallbackVtec,
}: {
  metric?: ObservatoryMetric | null;
  fallbackVtec?: number | null;
}) {
  const value = metric?.value != null && Number.isFinite(metric.value)
    ? metric.value
    : (fallbackVtec != null && Number.isFinite(fallbackVtec) ? fallbackVtec : null);
  const level = tecScaleFromVtec(value);
  const quality = value == null
    ? "Unavailable"
    : (metric?.quality && metric.value != null ? metric.quality : "Current");
  const note = value == null
    ? "No recent VTEC measurements · check Live Pipeline"
    : "ΔTEC / ROTI: reference baseline under development";
  return (
    <div className={`${styles.metric} ${styles.ionoMetric}`} aria-label="Zimbabwe Ionosphere">
      <span className={styles.metricLabel}>Zimbabwe Ionosphere</span>
      <span className={styles.metricValue} style={{ color: vtecColor(value) }}>
        {value == null ? "No recent TEC" : formatVtecDisplay(value)}
      </span>
      <div
        className={styles.tecScale}
        aria-label="VTEC magnitude scale (not time of day)"
      >
        {TEC_VTEC_SCALE.map((band) => {
          const active = level.code === band.code;
          return (
            <div
              key={band.code}
              className={`${styles.tecScaleItem}${active ? ` ${styles.tecScaleActive}` : ""}`}
              title={`${band.desc}: ${band.range} TECU`}
            >
              <i style={{ background: band.color, opacity: active || value == null ? 1 : 0.45 }} />
              <strong style={{ color: band.color }}>{band.range}</strong>
              <span>{band.desc}</span>
            </div>
          );
        })}
      </div>
      <span className={`${styles.quality} ${qualityClass(quality)}`}>{quality}</span>
      <span className={styles.metricMeta}>{note}</span>
      <span className={styles.metricMeta}>
        {(metric?.source || "ZINGSA CORS live VTEC")}
        {metric?.observed_at
          ? ` · Obs ${metric.observed_at.replace("T", " ").replace("Z", " UTC")}`
          : ""}
      </span>
    </div>
  );
}

export default function LiveSunEarthObservatory() {
  const { data, error, loading } = useObservatorySnapshot();
  const rootRef = useRef<HTMLElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [sceneMounted, setSceneMounted] = useState(false);
  const [mode, setMode] = useState<Mode>("live");
  const [wavelengthKey, setWavelengthKey] = useState("aia193");
  const [playing, setPlaying] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [showMagnetosphere, setShowMagnetosphere] = useState(true);
  const [showSolarWind, setShowSolarWind] = useState(true);
  const [zoomZimbabwe, setZoomZimbabwe] = useState(false);
  const [eduNotice, setEduNotice] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [fallbackVtec, setFallbackVtec] = useState<number | null>(null);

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
    const mq = window.matchMedia("(max-width: 720px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setInView(visible);
        if (visible) setSceneMounted(true);
      },
      { rootMargin: "160px", threshold: 0.05 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === viewportRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Same live network mean as the home Zimbabwe Ionosphere card when observatory VTEC is empty.
  useEffect(() => {
    const observatoryHasVtec = data?.zimbabwe_vtec?.value != null
      && Number.isFinite(data.zimbabwe_vtec.value);
    if (observatoryHasVtec) {
      setFallbackVtec(null);
      return;
    }
    const stop = startVisiblePolling(async () => {
      try {
        const current = await getSpaceWeather(true);
        const next = current?.mean_vtec;
        setFallbackVtec(next != null && Number.isFinite(next) ? next : null);
      } catch {
        setFallbackVtec(null);
      }
    }, 60_000);
    return stop;
  }, [data?.zimbabwe_vtec?.value]);

  const windOk = data?.solar_wind?.speed?.value != null;
  const modelledDisabled = !windOk || data?.magnetopause?.standoff_re == null;
  const particleBudget = isMobile ? 48 : 220;
  const sceneActive = inView && pageVisible;
  const sdoLiveUrl = sdoUrlForViewport(
    data?.sdo_frames?.find((item) => item.key === wavelengthKey)?.url
      || data?.sdo_frames?.find((item) => item.key === "aia193")?.url,
    isMobile,
  );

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

  const speedNow = data?.solar_wind?.speed?.value ?? null;
  const bzNow = data?.imf?.bz?.value ?? null;
  const standoffNow = data?.magnetopause?.standoff_re ?? null;
  const earthShieldState = (() => {
    if (speedNow == null || bzNow == null || standoffNow == null) {
      return "Earth shield status: waiting for full live inputs.";
    }
    if (bzNow <= -5 || standoffNow < 9.5) {
      return "Earth shield is open/compressed. More solar plasma can enter.";
    }
    if (bzNow < -1.5 || standoffNow < 10.5) {
      return "Earth shield is opening a little. Some plasma is entering.";
    }
    return "Earth shield is mostly closed. No major plasma entry now.";
  })();

  return (
    <section ref={rootRef} className={`card ${styles.shell}`} aria-label="Live Sun–Earth Observatory">
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2 className={styles.title}>Live Sun–Earth Observatory</h2>
          <p className={styles.subtitle}>
            Real NASA SDO Sun and real NASA DSCOVR EPIC Earth photographs, plus NOAA solar-wind / IMF
            drivers. Magnetopause standoff is Shue (1998) modelled response — not a full MHD run.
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

      <div className={styles.realPair} aria-label="Real Sun and real Earth imagery">
        <figure className={styles.realCard}>
          <h3>Solar activity</h3>
          <p>Actual NASA SDO imagery of the Earth-facing Sun.</p>
          <div className={styles.realFrame}>
            <img
              src={sdoProxy(sdoLiveUrl)}
              alt="NASA SDO Earth-facing solar disk"
              loading="lazy"
              decoding="async"
              sizes="(max-width: 900px) 100vw, 50vw"
            />
          </div>
          <figcaption className={styles.realCaption}>
            NASA SDO · {wavelengthKey.toUpperCase()} · real solar image, not an illustration
          </figcaption>
        </figure>
        <figure className={styles.realCard}>
          <h3>Earth&apos;s response</h3>
          <p>Actual NASA DSCOVR EPIC natural-colour photograph of Earth.</p>
          <div className={styles.realFrame}>
            {data?.earth_epic?.url ? (
              <img
                src={nasaProxy(data.earth_epic.url)}
                alt="NASA DSCOVR EPIC real Earth full disk"
                loading="lazy"
                decoding="async"
                sizes="(max-width: 900px) 100vw, 50vw"
              />
            ) : (
              <div className={styles.viewportPlaceholder} role="status">
                Loading real Earth (DSCOVR EPIC)…
              </div>
            )}
          </div>
          <figcaption className={styles.realCaption}>
            {data?.earth_epic?.date
              ? `NASA DSCOVR EPIC · ${data.earth_epic.date}`
              : "NASA DSCOVR EPIC · waiting for frame"}
            {data?.earth_epic?.centroid_lon != null
              ? ` · centred near ${Number(data.earth_epic.centroid_lat).toFixed(1)}°, ${Number(data.earth_epic.centroid_lon).toFixed(1)}°`
              : ""}
            {" · real Earth photo, not an illustration"}
          </figcaption>
        </figure>
      </div>

      <div className={styles.metrics} aria-label="Live observatory metrics">
        <MetricCard label="Solar wind" metric={data?.solar_wind?.speed} digits={0} />
        <MetricCard label="IMF Bz" metric={data?.imf?.bz} />
        <MetricCard label="Pdyn" metric={data?.solar_wind?.dynamic_pressure} digits={2} />
        <MetricCard label="Dst" metric={data?.geomagnetic?.dst} digits={0} />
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
        <ZimbabweIonoMetric metric={data?.zimbabwe_vtec} fallbackVtec={fallbackVtec} />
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
        <div className={styles.sceneNarrative} role="status" aria-live="polite">
          <strong>
            Solar wind {speedNow == null ? "—" : `${Math.round(speedNow)} km/s`} · IMF Bz{" "}
            {bzNow == null ? "—" : `${bzNow > 0 ? "+" : ""}${bzNow.toFixed(1)} nT`}
          </strong>
          <span>{earthShieldState}</span>
        </div>
        {!sceneMounted ? (
          <div className={styles.viewportPlaceholder}>Scroll to load the 3D observatory…</div>
        ) : loading && !data ? (
          <div className={styles.viewportPlaceholder} role="status">Loading observatory feeds…</div>
        ) : error && !data ? (
          <div className={styles.viewportPlaceholder} role="alert">{error}</div>
        ) : (
          <SunEarthScene
            data={data}
            wavelengthKey={wavelengthKey}
            playing={playing && mode !== "educational" && sceneActive}
            reducedMotion={reducedMotion}
            showMagnetosphere={showMagnetosphere && (mode === "modelled" || mode === "live")}
            showSolarWind={showSolarWind && windOk && (mode === "modelled" || mode === "live")}
            zoomZimbabwe={zoomZimbabwe}
            particleBudget={particleBudget}
            isMobile={isMobile}
            sceneActive={sceneActive}
            compactTextures={isMobile}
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
          || "Distances, sizes and animation times are compressed for education. The Sun panel is real NASA SDO imagery; the Earth panel is a real NASA DSCOVR EPIC photograph."}
      </p>
    </section>
  );
}
