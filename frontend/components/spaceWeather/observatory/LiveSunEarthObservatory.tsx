"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  TEC_VTEC_SCALE,
  formatVtecDisplay,
  tecScaleFromVtec,
  vtecColor,
} from "@/lib/spaceWeatherMetrics";
import type { ObservatoryMetric } from "@/lib/types";
import { getLoadProfile } from "@/lib/loadBudget";
import ObservatoryControls from "./ObservatoryControls";
import type { ObservatorySnapshot } from "./useObservatorySnapshot";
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

const SUBSTORM_PHASES = [
  {
    name: "Growth",
    duration: "30–60 min",
    description: "Solar-wind energy stretches the magnetotail. A thin auroral arc slowly brightens.",
  },
  {
    name: "Onset",
    duration: "1–3 min",
    description: "A localized arc brightens into beads, then breaks up as the tail begins to reconfigure.",
  },
  {
    name: "Expansion",
    duration: "15–30 min",
    description: "Aurora surges poleward while the plasma sheet and field lines reconfigure strongly.",
  },
  {
    name: "Recovery",
    duration: "1–2 hours",
    description: "The display fades to patchy pulsating aurora as the magnetosphere relaxes.",
  },
] as const;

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

export default function LiveSunEarthObservatory({ snapshot, fallbackVtec }: {
  snapshot: ObservatorySnapshot;
  fallbackVtec: number | null;
}) {
  const { data, context, error, loading } = snapshot;
  const earthEpic = context?.earth_epic ?? data?.earth_epic;
  const zimbabweVtec = context?.zimbabwe_vtec ?? data?.zimbabwe_vtec;
  const rootRef = useRef<HTMLElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [sceneMounted, setSceneMounted] = useState(false);
  const [mode, setMode] = useState<Mode>("live");
  /** Live diagram matching the Sun→Earth reference image; free orbit is the alternate. */
  const [illustrationLayout, setIllustrationLayout] = useState(true);
  const [wavelengthKey, setWavelengthKey] = useState("aia193");
  const [playing, setPlaying] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [showMagnetosphere, setShowMagnetosphere] = useState(true);
  const [showSolarWind, setShowSolarWind] = useState(true);
  const [zoomZimbabwe, setZoomZimbabwe] = useState(false);
  const [substormPhase, setSubstormPhase] = useState(0);
  const [isMobile, setIsMobile] = useState(false);
  const [requireSceneTap, setRequireSceneTap] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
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
    // Match CSS @media (max-width: 900px) so tablets get particle/DPR cuts.
    const mq = window.matchMedia("(max-width: 900px)");
    const apply = () => {
      const mobile = mq.matches;
      setIsMobile(mobile);
      setRequireSceneTap(mobile || getLoadProfile().lightPayload);
    };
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
        // Phones / light payloads wait for an explicit Load tap; desktop mounts when near view.
        if (visible && !requireSceneTap) setSceneMounted(true);
      },
      { rootMargin: "160px", threshold: 0.05 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [requireSceneTap]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === viewportRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const windOk = data?.solar_wind?.speed?.value != null;
  const modelledDisabled = !windOk || data?.magnetopause?.standoff_re == null;
  const particleBudget = isMobile ? 70 : 320;
  const sceneActive = inView && pageVisible;
  const educational = mode === "educational";
  const phase = SUBSTORM_PHASES[substormPhase];
  const advanceSubstorm = educational && playing && !reducedMotion && sceneActive && sceneMounted;

  useEffect(() => {
    if (!advanceSubstorm) return;
    const timer = window.setTimeout(() => {
      setSubstormPhase((substormPhase + 1) % SUBSTORM_PHASES.length);
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [advanceSubstorm, substormPhase]);
  const sdoLiveUrl = sdoUrlForViewport(
    data?.sdo_frames?.find((item) => item.key === wavelengthKey)?.url
      || data?.sdo_frames?.find((item) => item.key === "aia193")?.url,
    isMobile,
  );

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
      return "Waiting for solar-wind, IMF and standoff data.";
    }
    if (bzNow <= -5 || standoffNow < 9.5) {
      return "The model indicates a closer dayside boundary or stronger southward IMF.";
    }
    if (bzNow < -1.5 || standoffNow < 10.5) {
      return "The model indicates a somewhat closer boundary or southward IMF.";
    }
    return "Dayside standoff is near or above the model's reference distance.";
  })();

  return (
    <section ref={rootRef} className={`card ${styles.shell}`} aria-label="Live Sun–Earth Observatory">
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2 className={styles.title}>Live Sun–Earth Observatory</h2>
          <p className={styles.subtitle}>
            NASA SDO and DSCOVR EPIC imagery alongside a 3D scene driven by NOAA solar-wind and IMF data.
            Dayside magnetopause standoff uses the Shue (1998) model.
          </p>
        </div>
        <div className={styles.modes} role="tablist" aria-label="Observatory modes">
          <button
            type="button"
            role="tab"
            className={`${styles.modeBtn} ${mode === "live" ? styles.modeActive : ""}`}
            aria-selected={mode === "live"}
            onClick={() => setMode("live")}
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
            onClick={() => setMode("modelled")}
          >
            Modelled response
          </button>
          <button
            type="button"
            role="tab"
            className={`${styles.modeBtn} ${educational ? styles.modeActive : ""}`}
            aria-selected={educational}
            onClick={() => setMode("educational")}
          >
            Educational simulation
          </button>
        </div>
      </div>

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
          <h3>NASA Earth photo</h3>
          <p>Natural-colour image selected for a view of Southern Africa.</p>
          <div className={styles.realFrame}>
            {earthEpic?.url ? (
              <img
                src={nasaProxy(earthEpic.url)}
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
            {earthEpic?.date
              ? `DSCOVR EPIC · Captured ${earthEpic.date} UTC`
              : "NASA DSCOVR EPIC · waiting for frame"}
            {earthEpic?.centroid_lon != null
              ? ` · centred near ${Number(earthEpic.centroid_lat).toFixed(1)}°, ${Number(earthEpic.centroid_lon).toFixed(1)}°`
              : ""}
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
        <ZimbabweIonoMetric metric={zimbabweVtec} fallbackVtec={fallbackVtec} />
      </div>

      {mode === "live" && (
        <div className={styles.viewOptions} role="group" aria-label="Sun–Earth view">
          <button
            type="button"
            className={styles.waveBtn}
            aria-pressed={illustrationLayout}
            onClick={() => setIllustrationLayout(true)}
          >
            Sun–Earth illustration
          </button>
          <button
            type="button"
            className={styles.waveBtn}
            aria-pressed={!illustrationLayout}
            onClick={() => setIllustrationLayout(false)}
          >
            3D view
          </button>
        </div>
      )}
      <div
        ref={viewportRef}
        className={`${styles.viewport} ${fullscreen ? styles.viewportFullscreen : ""} ${illustrationLayout && !educational ? styles.illustrationViewport : ""}`}
      >
        {illustrationLayout && !educational && (
          <div className={styles.illustrationBanner} aria-hidden="true">
            <strong>From the Sun to Earth</strong>
            <span>Earth orientation from UTC · not to scale</span>
          </div>
        )}
        {!illustrationLayout && (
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
        )}
        {educational ? (
          <div className={`${styles.sceneNarrative} ${styles.educationalNarrative}`} role="status">
            <strong>Illustrated substorm · {phase.name} · {phase.duration}</strong>
            <span>{phase.description} Educational illustration only — not written to live databases.</span>
          </div>
        ) : (
          <div className={`${styles.sceneNarrative} ${illustrationLayout ? styles.illustrationNarrative : ""}`} role="status">
            <strong>
              Solar wind {speedNow == null ? "—" : `${Math.round(speedNow)} km/s`} · IMF Bz{" "}
              {bzNow == null ? "—" : `${bzNow > 0 ? "+" : ""}${bzNow.toFixed(1)} nT`}
            </strong>
            <span>
              {loading && !data
                ? "Loading live readings…"
                : error && !data
                  ? "Waiting for observatory API — retrying automatically."
                  : earthShieldState}
            </span>
          </div>
        )}
        {!sceneMounted ? (
          <div className={styles.viewportPlaceholder}>
            {requireSceneTap ? (
              <>
                <span>3D scene is deferred on this device to keep News responsive.</span>
                <button
                  type="button"
                  className={`btn ${styles.loadSceneBtn}`}
                  onClick={() => setSceneMounted(true)}
                >
                  Load 3D scene
                </button>
              </>
            ) : (
              "Scroll to load the live Sun–Earth simulation…"
            )}
          </div>
        ) : (
          <>
            {error && !data && (
              <div className={styles.feedBanner} role="status">
                Observatory feed is slow or unreachable. The diagram stays up and will fill in when NOAA wind/IMF arrives.
              </div>
            )}
            <SunEarthScene
              data={data}
              wavelengthKey={wavelengthKey}
              playing={playing && sceneActive}
              reducedMotion={reducedMotion}
              showMagnetosphere={showMagnetosphere}
              showSolarWind={showSolarWind && (educational || windOk || illustrationLayout)}
              substormPhase={educational ? substormPhase : null}
              illustrationLayout={illustrationLayout && !educational}
              zoomZimbabwe={zoomZimbabwe && !illustrationLayout}
              particleBudget={particleBudget}
              isMobile={isMobile}
              sceneActive={sceneActive}
              compactTextures={isMobile}
            />
          </>
        )}
        {educational && (
          <div className={styles.phaseControls} role="group" aria-label="Substorm phases">
            {SUBSTORM_PHASES.map(({ name }, index) => (
              <button
                key={name}
                type="button"
                className={`${styles.waveBtn} ${index === substormPhase ? styles.waveActive : ""}`}
                aria-pressed={index === substormPhase}
                onClick={() => {
                  setPlaying(false);
                  setSubstormPhase(index);
                }}
              >
                {name}
              </button>
            ))}
          </div>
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
        zoomZimbabwe={zoomZimbabwe}
        onZoomZimbabwe={() => {
          setIllustrationLayout(false);
          setZoomZimbabwe((zoomed) => !zoomed);
        }}
        onFullscreen={onFullscreen}
      />

      <div className={styles.statusRow}>
        <span>Source: {data?.source || "NOAA SWPC · NASA SDO"}</span>
        <span>Updated: {data?.updated_utc?.replace("T", " ").replace("Z", " UTC") || "—"}</span>
        <span>Mode: {mode === "live" ? "Live observations" : mode === "modelled" ? "Modelled response" : "Educational"}</span>
        {!educational && !windOk && <span>Solar-wind stream frozen — speed unavailable</span>}
      </div>
      <p className={styles.disclaimer}>
        {educational && "Educational playback illustrates four substorm phases. "}
        The Sun–Earth illustration is a live simulation driven by NOAA solar-wind, IMF and GOES X-ray feeds
        (NASA SDO on the Sun disk). Scene sizes, distances and animation times follow the reference diagram and are not to scale.
      </p>
    </section>
  );
}
