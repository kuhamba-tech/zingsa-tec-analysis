"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { getRadioBlackout } from "@/lib/api";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import type { RadioBlackoutResponse } from "@/lib/types";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./LiveRadioBlackout.module.css";

const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), { ssr: false });

const REFRESH_MS = 60_000;
const FALLBACK_MAP = "https://services.swpc.noaa.gov/images/d-rap/global.png";

function rLevelElevated(level: string | null | undefined) {
  if (!level) return false;
  return /^R[1-5]$/i.test(level.trim());
}

function zimbabweImpact(haf: number | null | undefined): string {
  if (haf == null || !Number.isFinite(haf)) {
    return "Zimbabwe impact cannot be judged until the HAF sample near 19°S, 30°E is available.";
  }
  if (haf <= 0) {
    return "D-RAP reports no positive highest affected frequency near the Zimbabwe sample point.";
  }
  return `Near the Zimbabwe sample point, D-RAP estimates about 1 dB of absorption at ${haf.toFixed(1)} MHz. Lower frequencies can experience greater absorption. Actual link performance depends on the path and operating frequency.`;
}

function analyzeRadioBlackout(data: RadioBlackoutResponse | null): ChartAnalysisBlock {
  const rLevel = data?.goes_r_scale?.r_level ?? null;
  const flux = data?.goes_r_scale?.flux_wm2;
  const haf = data?.zimbabwe_haf_mhz ?? null;
  const valid = data?.product_valid_at;
  const xray = data?.xray_message?.trim() || null;
  const proton = data?.proton_message?.trim() || null;
  const recovery = data?.estimated_recovery?.trim() || null;

  const lead =
    "This diagram is the NOAA SWPC D-Region Absorption Prediction (D-RAP). Colour shows the highest frequency affected by about 1 dB absorption on Earth’s sunlit ionosphere. Purple/low values mean only the lowest HF bands are touched. Red/high values mean higher HF frequencies are absorbed. The GOES R scale (R0–R5) is the operational radio-blackout rating from soft X-ray flux. This product is not a geomagnetic storm, Kp, or Zimbabwe TEC forecast.";

  const bullets: string[] = [
    rLevel
      ? `Current GOES radio-blackout level is ${rLevel}${
          flux != null && Number.isFinite(flux) ? ` at ${flux.toExponential(2)} W/m²` : ""
        }. R0 means no blackout; R1 begins near the M1 flare threshold.`
      : "The live GOES R-scale reading is unavailable for this refresh.",
    zimbabweImpact(haf),
    xray
      ? `SWPC X-ray message: ${xray}.`
      : "No SWPC X-ray status line is available for this product cycle.",
    proton
      ? `SWPC proton message: ${proton}. Proton events can add polar-path absorption; mid-latitude Zimbabwe is mainly X-ray driven on this map.`
      : "No SWPC proton status line is available for this product cycle.",
    valid
      ? `Product valid at ${valid}${recovery ? ` · recovery note: ${recovery}` : ""}.`
      : "Product validity time is still updating.",
    "For Zimbabwe, check D-RAP along the radio path. Use the GOES R scale for the larger dayside event and CORS TEC and S4 for local ionospheric conditions relevant to navigation.",
  ];

  return { lead, bullets };
}

export default function LiveRadioBlackout() {
  const [data, setData] = useState<RadioBlackoutResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bust, setBust] = useState(() => Date.now());
  const [imgFailed, setImgFailed] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const next = await getRadioBlackout();
        if (!active) return;
        setData(next);
        setError(next.error);
        setBust(Date.now());
        setImgFailed(false);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Radio blackout feed unavailable.");
      }
    };
    const stop = startVisiblePolling(load, REFRESH_MS);
    return () => {
      active = false;
      stop();
    };
  }, []);

  const mapSrc = useMemo(() => {
    const base = data?.images?.global || FALLBACK_MAP;
    return `${base}${base.includes("?") ? "&" : "?"}t=${bust}`;
  }, [data?.images?.global, bust]);

  const analysis = useMemo(() => analyzeRadioBlackout(data), [data]);
  useAutoOpenOnView(panelRef, explainOpen, setExplainOpen, {
    enabled: Boolean(data || error),
  });

  const rLevel = data?.goes_r_scale?.r_level ?? null;
  const haf = data?.zimbabwe_haf_mhz;

  return (
    <section ref={panelRef} className={styles.panel} aria-label="Live radio blackout update">
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h3 className={styles.title}>Live radio blackout · NOAA D-RAP</h3>
          <p className={styles.subtitle}>
            Dayside HF absorption map updates with GOES X-ray and proton input. This is the
            operational radio-blackout picture for Earth’s sunlit side.
          </p>
        </div>
      </div>

      <div className={styles.metrics} aria-label="Radio blackout status">
        <div className={styles.metric}>
          <span className={styles.metricLabel}>GOES R scale</span>
          <span className={`${styles.metricValue} ${rLevelElevated(rLevel) ? styles.metricValueAlert : ""}`}>
            {rLevel || "—"}
          </span>
          <span className={styles.metricMeta}>
            {data?.goes_r_scale?.flux_wm2 != null
              ? `${data.goes_r_scale.flux_wm2.toExponential(2)} W/m²`
              : "Live X-ray class mapping"}
          </span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Zimbabwe HAF</span>
          <span className={styles.metricValue}>
            {haf == null ? "—" : `${haf.toFixed(1)} MHz`}
          </span>
          <span className={styles.metricMeta}>
            Highest frequency with ~1 dB absorption near 19°S, 30°E
          </span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>X-ray message</span>
          <span className={styles.metricValue} style={{ fontSize: "0.86rem" }}>
            {data?.xray_message || "—"}
          </span>
          <span className={styles.metricMeta}>{data?.proton_message || "Proton status pending"}</span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>Product valid</span>
          <span className={styles.metricValue} style={{ fontSize: "0.86rem" }}>
            {data?.product_valid_at || "—"}
          </span>
          <span className={styles.metricMeta}>
            Recovery: {data?.estimated_recovery || "No estimate"}
          </span>
        </div>
      </div>

      <figure className={styles.frame}>
        {!imgFailed ? (
          <img
            key={mapSrc}
            src={mapSrc}
            alt="NOAA SWPC global D-region absorption prediction map"
            loading="lazy"
            decoding="async"
            sizes="(max-width: 720px) 100vw, min(100vw, 56rem)"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <p className={styles.status} role="status">D-RAP map image unavailable right now.</p>
        )}
        <figcaption className={styles.caption}>
          Highest frequency affected by ~1 dB absorption · NOAA/SWPC D-RAP global product
          {data?.product_valid_at ? ` · valid ${data.product_valid_at}` : ""}
        </figcaption>
      </figure>

      {error && <p className={styles.status} role="status">{error}</p>}

      <button
        type="button"
        className={styles.explainBtn}
        aria-expanded={explainOpen}
        onClick={() => setExplainOpen((open) => !open)}
      >
        {explainOpen ? "Hide explanation" : "What does this graph mean?"}
      </button>
      {explainOpen && (
        <ChartAnalysisBox
          block={analysis}
          title="What does this graph mean?"
          afterLeadTitle="Scientific interpretation · Zimbabwe impact"
        />
      )}

      <div className={styles.footer}>
        <span>Source: {data?.source || "NOAA SWPC D-RAP"}</span>
        <a
          href={data?.source_url || "https://www.swpc.noaa.gov/products/d-region-absorption-predictions-d-rap"}
          target="_blank"
          rel="noreferrer"
        >
          Open SWPC D-RAP
        </a>
        <span>Refreshes about every minute while this tab is visible</span>
      </div>
      <p className={styles.disclaimer}>
        {data?.disclaimer
          || "D-RAP maps dayside HF absorption from solar X-rays and energetic protons. It is not a geomagnetic storm forecast."}
      </p>
    </section>
  );
}
