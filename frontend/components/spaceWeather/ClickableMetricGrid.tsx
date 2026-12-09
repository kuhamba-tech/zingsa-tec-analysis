"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import type { LiveStationCounts } from "@/lib/liveStationStatus";
import { FLARE_SCALE } from "@/lib/solarEventColors";
import { flareLetterOf } from "@/lib/flareEruption";
import { BARUAH_2024 } from "@/lib/scientistBulletin";
import {
  METRIC_EXPLANATIONS,
  DST_RING_SCALE,
  IMF_BT_SCALE,
  IMF_BZ_SCALE,
  NOAA_G_SCALE,
  SOLAR_WIND_DENSITY_SCALE,
  SOLAR_WIND_SPEED_SCALE,
  TEC_VTEC_SCALE,
  buildMetricCards,
  interpretMetric,
  type MetricCardSpec,
  type MetricDetailRow,
  type MetricKey,
} from "@/lib/spaceWeatherMetrics";
import { MetricCardIcon, MetricDetailIcon } from "./MetricCardIcons";
import type { EkfPoint, IonoVtecPairResponse, ObservatoryMetric, SunEarthObservatoryResponse, TimelinePoint } from "@/lib/types";

const detailLoading = () => <p role="status" style={{ margin: "0.65rem 0 0", fontSize: "0.78rem", color: "var(--text-muted)" }}>Loading detail…</p>;

const FlareClassMonitor = dynamic(() => import("./FlareClassMonitor"), { ssr: false, loading: detailLoading });
const FlareActivityTable = dynamic(() => import("./FlareActivityTable"), { ssr: false, loading: detailLoading });
const ActiveRegionInspector = dynamic(() => import("./ActiveRegionInspector"), { ssr: false, loading: detailLoading });
const SolarFlareFrequencyChart = dynamic(() => import("./SolarFlareFrequencyChart"), { ssr: false, loading: detailLoading });
const SolarFlareMonthChart = dynamic(() => import("./SolarFlareMonthChart"), { ssr: false, loading: detailLoading });
const CmeClassMonitor = dynamic(() => import("./CmeClassMonitor"), { ssr: false, loading: detailLoading });
const SolarWindClassMonitor = dynamic(() => import("./SolarWindClassMonitor"), { ssr: false, loading: detailLoading });
const ImfBzClassMonitor = dynamic(() => import("./ImfBzClassMonitor"), { ssr: false, loading: detailLoading });
const DstClassMonitor = dynamic(() => import("./DstClassMonitor"), { ssr: false, loading: detailLoading });
const KpGeomagneticClassMonitor = dynamic(() => import("./KpGeomagneticClassMonitor"), { ssr: false, loading: detailLoading });
const GeomagneticStormClassMonitor = dynamic(() => import("./GeomagneticStormClassMonitor"), { ssr: false, loading: detailLoading });
const GeomagneticStormDaysChart = dynamic(() => import("./GeomagneticStormDaysChart"), { ssr: false, loading: detailLoading });
const GnssRiskClassMonitor = dynamic(() => import("./GnssRiskClassMonitor"), { ssr: false, loading: detailLoading });
const TecPrimerBlock = dynamic(() => import("./TecPrimerBlock"), { ssr: false, loading: detailLoading });
const ZimbabweIonoTecMaps = dynamic(() => import("./ZimbabweIonoTecMaps"), { ssr: false, loading: detailLoading });
const EarthsideSolarNews = dynamic(() => import("./EarthsideSolarNews"), { ssr: false, loading: detailLoading });
const VisibleSolarDisk = dynamic(() => import("./VisibleSolarDisk"), { ssr: false, loading: detailLoading });
const SunNowCarousel = dynamic(() => import("./SunNowCarousel"), { ssr: false, loading: detailLoading });
const CorsConnectedDetail = dynamic(() => import("./CorsConnectedDetail"), { ssr: false, loading: detailLoading });

interface Props {
  sw: SpaceWeatherCurrent | null;
  updatedUtc?: string | null;
  showHint?: boolean;
  liveStationCounts?: LiveStationCounts | null;
  loading?: boolean;
  solar?: SolarActivityFull | null;
  liveMeanVtec?: number | null;
  observatory?: SunEarthObservatoryResponse | null;
  observatoryVtec?: ObservatoryMetric | null;
  solarLoading?: boolean;
  now?: number;
  refreshFailed?: boolean;
  solarRefreshFailed?: boolean;
  corsPoints?: TimelinePoint[] | null;
  corsEkfPoints?: EkfPoint[] | null;
  windPoints?: TimelinePoint[] | null;
  imfPoints?: TimelinePoint[] | null;
  dstPoints?: TimelinePoint[] | null;
  kpPoints?: TimelinePoint[] | null;
  gnssPoints?: TimelinePoint[] | null;
  audience?: "public" | "engineers";
}

function freshnessClass(freshness: MetricCardSpec["freshness"]): string {
  if (freshness === "LIVE") return "sw-metric-fresh sw-metric-fresh-live";
  if (freshness === "DELAYED") return "sw-metric-fresh sw-metric-fresh-delayed";
  if (freshness === "STALE") return "sw-metric-fresh sw-metric-fresh-stale";
  return "sw-metric-fresh sw-metric-fresh-unavailable";
}

function DetailRows({ rows }: { rows: MetricDetailRow[] }) {
  const isList = rows.some((row) => Boolean(row.icon));
  return (
    <div className={`sw-metric-detail-rows${isList ? " sw-metric-detail-rows-list" : ""}`}>
      {rows.map((row) => {
        const detailIcon = row.icon ? <MetricDetailIcon kind={row.icon} /> : null;
        return (
          <div className="sw-metric-detail-row" key={row.label}>
            <span className="sw-metric-detail-left">
              {detailIcon || row.icon ? (
                <span className="sw-metric-detail-icon" aria-hidden>
                  {detailIcon ?? row.icon}
                </span>
              ) : null}
              <span className="sw-metric-detail-label">{row.label}</span>
            </span>
            <span className="sw-metric-detail-value" style={row.valueColor ? { color: row.valueColor } : undefined}>
              {row.value}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function FlareScaleLegend({ activeLetter }: { activeLetter?: string | null }) {
  return (
    <div className="sw-metric-flare-scale" aria-label="GOES flare class scale (NOAA)">
      {FLARE_SCALE.map((f) => (
        <div
          className={`sw-metric-flare-scale-item${activeLetter === f.cls ? " is-active" : ""}`}
          key={f.cls}
          title={`${f.label}: ${f.desc} solar X-ray (${f.flux})`}
        >
          <div className="sw-metric-flare-scale-bar" style={{ background: f.color }} />
          <div className="sw-metric-flare-scale-letter" style={{ color: f.color }}>
            {f.cls}-
          </div>
          <div className="sw-metric-flare-scale-desc">{f.desc}</div>
        </div>
      ))}
    </div>
  );
}

function ChipScale({
  caption,
  bands,
  activeCode,
}: {
  caption: string;
  bands: readonly { id: string; range: string; label: string; color: string }[];
  activeCode?: string | null;
}) {
  return (
    <div className="sw-metric-chip-scale" aria-label={`${caption} scale`}>
      <div className="sw-metric-chip-caption">{caption}</div>
      <div className="sw-metric-chip-row">
        {bands.map((band) => {
          const active = activeCode === band.id;
          return (
            <span
              className={`sw-metric-chip${active ? " is-active" : ""}`}
              key={band.id}
              style={{ color: band.color }}
              title={`${band.range} · ${band.label}`}
              aria-current={active ? "true" : undefined}
            >
              <span className="sw-metric-chip-swatch" style={{ background: band.color }} />
              {band.range} {band.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function DstScaleLegend({ activeCode }: { activeCode?: string | null }) {
  return (
    <div className="sw-metric-flare-scale sw-metric-bz-scale" aria-label="Dst ring-current scale">
      {DST_RING_SCALE.map((band) => {
        const active = activeCode === band.id;
        return (
          <div
            className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`}
            key={band.id}
            title={`${band.label}: ${band.range} nT`}
            aria-current={active ? "true" : undefined}
          >
            <div
              className="sw-metric-flare-scale-bar"
              style={{
                background: band.color,
                height: active ? 4 : 2,
                opacity: active || !activeCode ? 1 : 0.55,
              }}
            />
            <div className="sw-metric-flare-scale-letter" style={{ color: band.color }}>
              {band.label}
            </div>
            <div className="sw-metric-flare-scale-desc">{band.short}</div>
          </div>
        );
      })}
    </div>
  );
}

function BzScaleLegend({ activeCode }: { activeCode?: string | null }) {
  return (
    <div className="sw-metric-flare-scale sw-metric-bz-scale" aria-label="IMF Bz scale in nT">
      {IMF_BZ_SCALE.map((band) => {
        const active = activeCode === band.id;
        return (
          <div
            className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`}
            key={band.id}
            title={`${band.range} nT · ${band.label}`}
            aria-current={active ? "true" : undefined}
          >
            <div
              className="sw-metric-flare-scale-bar"
              style={{
                background: band.color,
                height: active ? 4 : 2,
                opacity: active || !activeCode ? 1 : 0.55,
              }}
            />
            <div className="sw-metric-flare-scale-letter" style={{ color: band.color }}>
              {band.short}
            </div>
            <div className="sw-metric-flare-scale-desc">{band.label.replaceAll("/", "/\u200b")}</div>
          </div>
        );
      })}
    </div>
  );
}

function GScaleLegend({ activeCode }: { activeCode?: string | null }) {
  return (
    <div className="sw-metric-flare-scale sw-metric-g-scale" aria-label="NOAA G-scale (G0–G5)">
      {NOAA_G_SCALE.map((g) => {
        const active = activeCode === g.code;
        return (
          <div
            className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`}
            key={g.code}
            title={`${g.code} · ${g.desc}${
              g.code === "G0"
                ? " (Kp 0–4)"
                : g.code === "G1"
                  ? " (Kp 5)"
                  : g.code === "G2"
                    ? " (Kp 6)"
                    : g.code === "G3"
                      ? " (Kp 7)"
                      : g.code === "G4"
                        ? " (Kp 8)"
                        : " (Kp 9)"
            }`}
          >
            <div
              className="sw-metric-flare-scale-bar"
              style={{
                background: g.color,
                height: active ? 4 : 2,
                opacity: active || !activeCode ? 1 : 0.45,
              }}
            />
            <div
              className="sw-metric-flare-scale-letter"
              style={{
                color: g.color,
                fontWeight: active ? 900 : 800,
              }}
            >
              {g.code}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TecScaleLegend({ activeCode }: { activeCode?: string | null }) {
  return (
    <div
      className="sw-metric-flare-scale sw-metric-g-scale sw-metric-tec-scale"
      aria-label="VTEC magnitude scale (not time of day)"
    >
      {TEC_VTEC_SCALE.map((level) => {
        const active = activeCode === level.code;
        return (
          <div
            className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`}
            key={level.code}
            title={`${level.desc}: ${level.range} TECU (magnitude band, not clock time)`}
          >
            <div
              className="sw-metric-flare-scale-bar"
              style={{
                background: level.color,
                height: active ? 4 : 2,
                opacity: active || !activeCode ? 1 : 0.45,
              }}
            />
            <div
              className="sw-metric-flare-scale-letter"
              style={{
                color: level.color,
                fontWeight: active ? 900 : 800,
              }}
            >
              {level.range}
            </div>
            <div className="sw-metric-flare-scale-desc">{level.desc}</div>
          </div>
        );
      })}
    </div>
  );
}

function MetricCardButton({
  metricKey,
  label,
  value,
  note,
  valueColor,
  source,
  observedAt,
  freshness,
  subtitle,
  detailRows,
  showFlareScale,
  showGScale,
  activeGCode,
  activeKpBand,
  showTecScale,
  activeTecCode,
  showBzScale,
  activeBzCode,
  showDstScale,
  activeDstCode,
  showWindScale,
  activeWindSpeedCode,
  activeBtCode,
  activeDensityCode,
  selected,
  disabled,
  onClick,
}: {
  metricKey: MetricKey;
  label: string;
  value: string;
  note: string;
  valueColor: string;
  source?: string;
  observedAt?: string | null;
  freshness?: MetricCardSpec["freshness"];
  subtitle?: string | null;
  detailRows?: MetricDetailRow[];
  showFlareScale?: boolean;
  showGScale?: boolean;
  activeGCode?: string | null;
  activeKpBand?: string | null;
  showTecScale?: boolean;
  activeTecCode?: string | null;
  showBzScale?: boolean;
  activeBzCode?: string | null;
  showDstScale?: boolean;
  activeDstCode?: string | null;
  showWindScale?: boolean;
  activeWindSpeedCode?: string | null;
  activeBtCode?: string | null;
  activeDensityCode?: string | null;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const isSummary = Boolean(detailRows?.length) && !detailRows?.some((r) => r.icon);
  const isWindList = Boolean(detailRows?.some((r) => r.icon));
  const isFlare = Boolean(showFlareScale);
  const isGStorm = Boolean(showGScale);
  const isTecIono = Boolean(showTecScale);
  const isBz = Boolean(showBzScale);
  const isDst = Boolean(showDstScale);
  const isEventCount =
    metricKey === "donki_flares" || metricKey === "donki_cmes" || metricKey === "donki_storms";

  return (
    <button
      type="button"
      className={`sw-metric-card${isSummary ? " sw-metric-card-summary" : ""}${isWindList ? " sw-metric-card-wind" : ""}${isFlare ? " sw-metric-card-flare" : ""}${isGStorm ? " sw-metric-card-gstorm" : ""}${isTecIono ? " sw-metric-card-tec" : ""}${isBz ? " sw-metric-card-bz" : ""}${isDst ? " sw-metric-card-dst" : ""}${isEventCount ? " sw-metric-card-events" : ""}${selected ? " sw-metric-card-selected" : ""}${disabled ? " is-loading" : ""}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      data-metric={metricKey}
      aria-label={`${label}: ${value}. What does this graph mean?.`}
      suppressHydrationWarning
    >
      <span className="sw-metric-icon" aria-hidden>
        <MetricCardIcon metricKey={metricKey} />
      </span>
      <div className="sw-metric-label">{label}</div>
      {isFlare && <div className="sw-metric-eyebrow">Current class:</div>}
      <div className="sw-metric-value" style={{ color: valueColor }}>
        {value}
      </div>
      {subtitle ? <div className="sw-metric-subtitle">{subtitle}</div> : null}
      {showWindScale ? (
        <ChipScale caption="Speed" bands={SOLAR_WIND_SPEED_SCALE} activeCode={activeWindSpeedCode ?? null} />
      ) : null}
      {detailRows?.length ? <DetailRows rows={detailRows} /> : null}
      {showWindScale ? (
        <ChipScale caption="Density" bands={SOLAR_WIND_DENSITY_SCALE} activeCode={activeDensityCode ?? null} />
      ) : null}
      {showWindScale ? (
        <ChipScale caption="Bt" bands={IMF_BT_SCALE} activeCode={activeBtCode ?? null} />
      ) : null}
      {showFlareScale ? <FlareScaleLegend activeLetter={flareLetterOf(value)} /> : null}
      {showGScale ? <GScaleLegend activeCode={activeGCode ?? null} /> : null}
      {showTecScale ? <TecScaleLegend activeCode={activeTecCode} /> : null}
      {showBzScale ? <BzScaleLegend activeCode={activeBzCode ?? null} /> : null}
      {showDstScale ? <DstScaleLegend activeCode={activeDstCode ?? null} /> : null}
      {note ? <div className="sw-metric-note">{note}</div> : null}
      <div className="sw-metric-meta">
        {freshness && (
          <span className={freshnessClass(freshness)}>
            {freshness === "LIVE" ? "CURRENT" : freshness}
          </span>
        )}
        {source && <span className="sw-metric-source">{source}</span>}
        {observedAt && <span className="sw-metric-observed">{observedAt}</span>}
      </div>
    </button>
  );
}

function CatalogWindow({
  status,
  start,
  end,
  label,
  count,
}: {
  status?: string | null;
  start?: string | null;
  end?: string | null;
  label: string;
  count: number | null;
}) {
  return (
    <div className="sw-metric-explain-body" style={{ marginTop: "0.65rem" }}>
      <div className="sw-metric-explain-heading">Expanded details</div>
      <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
        <li>Feed: NASA DONKI ({status || "unknown"})</li>
        {start && end ? (
          <li>
            Window: {start} – {end}
          </li>
        ) : null}
        <li>
          {label}: {count == null ? "—" : count}
        </li>
      </ul>
    </div>
  );
}

function ExplanationPanel({
  label,
  value,
  metricKey,
  sw,
  solar,
  liveMeanVtec,
  detailRows,
  corsPoints,
  corsEkfPoints,
  counts,
  now,
  windPoints,
  imfPoints,
  dstPoints,
  kpPoints,
  gnssPoints,
  panelRef,
}: {
  label: string;
  value: string;
  metricKey: MetricKey;
  sw: SpaceWeatherCurrent | null;
  solar?: SolarActivityFull | null;
  liveMeanVtec?: number | null;
  detailRows?: MetricDetailRow[];
  corsPoints?: TimelinePoint[] | null;
  corsEkfPoints?: EkfPoint[] | null;
  counts?: LiveStationCounts | null;
  now?: number;
  windPoints?: TimelinePoint[] | null;
  imfPoints?: TimelinePoint[] | null;
  dstPoints?: TimelinePoint[] | null;
  kpPoints?: TimelinePoint[] | null;
  gnssPoints?: TimelinePoint[] | null;
  panelRef?: RefObject<HTMLDivElement | null>;
}) {
  const [ionoPair, setIonoPair] = useState<IonoVtecPairResponse | null>(null);
  const [ionoFailed, setIonoFailed] = useState(false);
  const [ionoExplain, setIonoExplain] = useState(METRIC_EXPLANATIONS.zimbabwe_iono);
  const networkVtec = liveMeanVtec ?? sw?.mean_vtec ?? null;

  useEffect(() => {
    if (metricKey !== "zimbabwe_iono") return;
    let cancelled = false;
    void import("./ZimbabweIonoTecMaps").then(({ zimbabweIonoMeasuredText }) => {
      if (cancelled) return;
      setIonoExplain(
        zimbabweIonoMeasuredText(networkVtec, sw?.updated_utc ?? null, ionoPair, ionoFailed),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [ionoFailed, ionoPair, metricKey, networkVtec, sw?.updated_utc]);

  return (
    <div className="sw-metric-explain" ref={panelRef}>
      <div className="sw-metric-explain-title">{label}</div>
      <div className="sw-metric-explain-current">Current value: {value}</div>
      {metricKey === "solar_flare" && <FlareActivityTable solar={solar ?? null} />}
      {metricKey === "solar_activity" && <SunNowCarousel />}
      {metricKey === "dst" && (
        <div style={{ marginTop: "0.85rem" }}>
          <DstClassMonitor sw={sw} points={dstPoints} />
        </div>
      )}
      {metricKey === "imf_bz" && (
        <div style={{ marginTop: "0.85rem" }}>
          <ImfBzClassMonitor solar={solar ?? null} points={imfPoints} />
        </div>
      )}
      {metricKey === "donki_cmes" && (
        <div style={{ marginTop: "0.85rem" }}>
          <CmeClassMonitor solar={solar ?? null} now={now} />
        </div>
      )}
      {metricKey === "donki_storms" && (
        <div style={{ marginTop: "0.85rem" }}>
          <GeomagneticStormClassMonitor solar={solar ?? null} sw={sw} now={now} />
          <GeomagneticStormDaysChart />
        </div>
      )}
      {metricKey === "gnss_risk" && (
        <div style={{ marginTop: "0.85rem" }}>
          <GnssRiskClassMonitor sw={sw} points={gnssPoints} />
        </div>
      )}
      {metricKey === "zimbabwe_iono" && (
        <div style={{ marginTop: "0.85rem" }}>
          <ZimbabweIonoTecMaps
            onPair={(pair, failed) => {
              setIonoPair(pair);
              setIonoFailed(failed);
            }}
          />
        </div>
      )}
      <div className="sw-metric-explain-heading">Explanation</div>
      <p className="sw-metric-explain-body">
        {metricKey === "zimbabwe_iono" ? ionoExplain : METRIC_EXPLANATIONS[metricKey]}
      </p>
      {metricKey === "solar_flare" && (
        <>
          <div className="sw-metric-explain-heading">How long does solar activity take to reach Earth?</div>
          <p className="sw-metric-explain-body">
            Flare radiation arrives in about eight minutes, energetic particles in minutes to hours, and CMEs in roughly one to three days.
          </p>
        </>
      )}
      {(metricKey === "geomagnetic_storm" ||
        metricKey === "dst" ||
        metricKey === "solar_wind" ||
        metricKey === "imf_bz" ||
        metricKey === "donki_cmes" ||
        metricKey === "gnss_risk") && (
        <>
          <div className="sw-metric-explain-heading">3–4 February 2022 · a moderate storm</div>
          <p className="sw-metric-explain-body">{BARUAH_2024}</p>
        </>
      )}
      {metricKey === "donki_flares" && (
        <>
          <div className="sw-metric-explain-heading">26 August 2026 · M2.2 flare, R1</div>
          <p className="sw-metric-explain-body">
            NOAA reported a minor flare that peaked at 06:34 UTC on 26 August 2026 and reached M2.2.
            The radio-blackout scale for that flare is R1. The GOES-19 SUVI image at 131 Å, taken at
            06:32 UTC, shows the bright site circled on the disk. That wavelength lights up the hot
            flare plasma.
          </p>
          <p className="sw-metric-explain-body" style={{ marginTop: "0.45rem" }}>
            A solar flare is a release of stored coronal energy, measured here by the soft X-ray flux.
            An M2 flare is ordinary near solar maximum. Flares of this size are usually impulsive:
            the X-ray flux rises and falls within minutes, though some events last longer. The effect
            at Earth is immediate and only on the sunlit side: a weak, temporary degradation of
            high-frequency radio. R1 is that radio effect. It is not a geomagnetic storm, and it is
            not by itself a change in Zimbabwe TEC.
          </p>
        </>
      )}
      {metricKey === "donki_cmes" && (
        <>
          <div className="sw-metric-explain-heading">11 October 2026 · G2 watch</div>
          <p className="sw-metric-explain-body">
            NOAA issued a geomagnetic storm watch for the 11 October UTC day at G2, moderate.
            Several coronal mass ejections were expected to reach Earth and raise geomagnetic activity.
            A CME is an eruption of solar plasma together with magnetic field. A storm follows only if
            that structure arrives and the field inside it stays southward. A watch at this level is
            not rare. The plots beside the watch are a WSA-ENLIL run from 8 October 2026, 21:00 UTC:
            plasma density and radial speed at Earth and at STEREO-A, with the disturbed structure
            drawn near 11 October 00:00 UTC. Whether the response reaches a moderate storm depends on
            the direction of the embedded field. Over Zimbabwe that arrival is read on TEC and S4
            from the CORS network.
          </p>
          <div className="sw-metric-explain-heading">27–29 August 2026 · coronal hole, then a CME</div>
          <p className="sw-metric-explain-body">
            The watches for 27–29 August were G1 and then G2. The driver was a coronal-hole high-speed
            stream, followed by a CME. On the solar image the coronal hole is the darker patch in the
            GOES-19 SUVI 195 Å frame of 26 August 2026, 16:36 UTC: a cooler, less dense part of the
            corona, so the wind leaves faster. The coronagraph frame under it is the CME, the bright
            front leaving the Sun. The fast stream arrives first as a compressed region in the
            interplanetary field, and activity can step up quickly. The ejection behind it can lift
            the response further. The positioning check for Zimbabwe is a southward field, then a
            change in TEC or S4 on the CORS network.
          </p>
        </>
      )}
      {metricKey === "zimbabwe_iono" && (
        <div style={{ marginTop: "0.75rem" }}>
          <TecPrimerBlock />
        </div>
      )}
      <div className="sw-metric-explain-heading">Current Metric Interpretation</div>
      <p className="sw-metric-explain-body">
        {interpretMetric(sw, metricKey, { solar, liveMeanVtec, liveStationCounts: counts })}
      </p>
      {metricKey === "stations" && (
        <>
          <CorsConnectedDetail
            points={corsPoints ?? []}
            ekfPoints={corsEkfPoints}
            counts={counts}
          />
          <p className="sw-metric-explain-body" style={{ marginTop: "0.65rem" }}>
            <Link href="/#cors-network" className="link-inline">
              View Network — open Zimbabwe CORS map
            </Link>
            . Online status, GNSS observation availability, and TEC processing are not always the same
            state.
          </p>
        </>
      )}
      {metricKey === "solar_activity" && (
        <div style={{ marginTop: "0.85rem" }}>
          <ActiveRegionInspector />
        </div>
      )}
      {metricKey === "solar_activity" && <VisibleSolarDisk embedded />}
      {metricKey === "solar_activity" && (
        <EarthsideSolarNews solar={solar ?? null} kp={sw?.kp ?? null} includeGeomagnetics={false} />
      )}
      {metricKey === "solar_activity" && solar && (
        <div className="sw-metric-explain-body" style={{ marginTop: "0.65rem" }}>
          <div className="sw-metric-explain-heading">Expanded details</div>
          <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
            <li>Solar activity: {solar.activity_label?.trim() || "Unavailable"}</li>
            <li>
              SWPC alerts:{" "}
              {Array.isArray(solar.alerts) ? solar.alerts.length : "Unavailable"}
            </li>
            <li>
              <Link href="/storm-watch/" className="link-inline">
                Open Alerts Centre
              </Link>
            </li>
          </ul>
        </div>
      )}
      {metricKey === "solar_flare" && (
        <div style={{ marginTop: "0.85rem" }}>
          <ActiveRegionInspector />
          <SolarFlareMonthChart />
          <SolarFlareFrequencyChart />
        </div>
      )}
      {(metricKey === "solar_flare" || metricKey === "donki_flares") && (
        <div style={{ marginTop: "0.85rem" }}>
          <FlareClassMonitor solar={solar ?? null} now={now} />
        </div>
      )}
      {metricKey === "solar_flare" && solar && (
        <div className="sw-metric-explain-body" style={{ marginTop: "0.65rem" }}>
          <div className="sw-metric-explain-heading">Expanded details</div>
          <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
            <li>Current class: {solar.flare_class?.trim() || "Unavailable"}</li>
            <li>
              Flux:{" "}
              {solar.flux != null && Number.isFinite(solar.flux)
                ? `${solar.flux.toExponential(2)} W/m²`
                : "Unavailable"}
            </li>
            <li>Band: GOES soft X-ray 0.1–0.8 nm</li>
          </ul>
        </div>
      )}
      {metricKey === "solar_wind" && (
        <div style={{ marginTop: "0.85rem" }}>
          <SolarWindClassMonitor solar={solar ?? null} points={windPoints} />
        </div>
      )}
      {metricKey === "solar_wind" && Boolean(detailRows?.length) && (
        <div className="sw-metric-explain-body" style={{ marginTop: "0.65rem" }}>
          <div className="sw-metric-explain-heading">Expanded details</div>
          <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
            {detailRows?.map((row) => <li key={row.label}>{row.label}: {row.value}</li>)}
          </ul>
        </div>
      )}
      {metricKey === "geomagnetic_storm" && (
        <div style={{ marginTop: "0.85rem" }}>
          <KpGeomagneticClassMonitor sw={sw} points={kpPoints} />
        </div>
      )}
      {metricKey === "donki_flares" && solar && (
        <CatalogWindow
          status={solar.donki_status}
          start={solar.donki_date_start}
          end={solar.donki_date_end}
          label="Flare events"
          count={Array.isArray(solar.donki_flares) ? solar.donki_flares.length : null}
        />
      )}
      {metricKey === "donki_cmes" && solar && (
        <CatalogWindow
          status={solar.donki_status}
          start={solar.donki_date_start}
          end={solar.donki_date_end}
          label="CME events"
          count={Array.isArray(solar.donki_cmes) ? solar.donki_cmes.length : null}
        />
      )}
      {metricKey === "donki_storms" && solar && (
        <CatalogWindow
          status={solar.donki_status}
          start={solar.donki_date_start}
          end={solar.donki_date_end}
          label="Geomagnetic storm events"
          count={Array.isArray(solar.donki_storms) ? solar.donki_storms.length : null}
        />
      )}
    </div>
  );
}

export default function ClickableMetricGrid({
  sw,
  updatedUtc,
  showHint = true,
  liveStationCounts = null,
  loading = false,
  solar = null,
  liveMeanVtec = null,
  observatory = null,
  observatoryVtec = null,
  solarLoading = false,
  now,
  refreshFailed = false,
  solarRefreshFailed = false,
  corsPoints = null,
  corsEkfPoints = null,
  windPoints = null,
  imfPoints = null,
  dstPoints = null,
  kpPoints = null,
  gnssPoints = null,
  audience = "engineers",
}: Props) {
  const [selected, setSelected] = useState<MetricKey | null>(null);
  const explainRef = useRef<HTMLDivElement | null>(null);
  const cards = buildMetricCards(sw, {
    liveStationCounts,
    solar,
    liveMeanVtec,
    observatory,
    observatoryVtec,
    solarLoading,
    indicesLoading: loading,
    now,
    refreshFailed,
    solarRefreshFailed,
    audience,
  });

  const updatedNote = updatedUtc
    ? ` · Snapshot ${updatedUtc.slice(0, 16).replace("T", " ")} UTC`
    : "";

  const selectedCard = selected ? cards.find((c) => c.key === selected) : null;

  const bootstrapping = loading && !sw && !solar;

  // Close the explanation once the user scrolls down past it.
  useEffect(() => {
    if (!selected) return;
    const el = explainRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        // Fully above the viewport → scrolled past while going down.
        if (!entry.isIntersecting && entry.boundingClientRect.bottom < 0) {
          setSelected(null);
        }
      },
      { threshold: 0, root: null, rootMargin: "0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [selected]);

  return (
    <div className="sw-metric-section">
      {showHint && (
        <p className="sw-metric-hint" suppressHydrationWarning>
          What is happening now — click a card for the scientific explanation.{updatedNote}
          {bootstrapping ? " · Connecting to live feeds…" : ""}
        </p>
      )}
      <div className="dashboard-metric-grid sw-metric-grid">
        {cards.map((card) => (
          <MetricCardButton
            key={card.key}
            metricKey={card.key}
            label={card.label}
            value={card.value}
            note={card.note}
            valueColor={card.valueColor}
            source={card.source}
            observedAt={card.observedAt}
            freshness={card.freshness}
            subtitle={card.subtitle}
            detailRows={card.detailRows}
            showFlareScale={card.showFlareScale}
            showGScale={card.showGScale}
            activeGCode={card.activeGCode}
            activeKpBand={card.activeKpBand}
            showTecScale={card.showTecScale}
            activeTecCode={card.activeTecCode}
            showBzScale={card.showBzScale}
            activeBzCode={card.activeBzCode}
            showDstScale={card.showDstScale}
            activeDstCode={card.activeDstCode}
            showWindScale={card.showWindScale}
            activeWindSpeedCode={card.activeWindSpeedCode}
            activeBtCode={card.activeBtCode}
            activeDensityCode={card.activeDensityCode}
            selected={selected === card.key}
            disabled={false}
            onClick={() => setSelected((prev) => (prev === card.key ? null : card.key))}
          />
        ))}
      </div>
      {selectedCard && (
        <ExplanationPanel
          label={selectedCard.label}
          value={selectedCard.value}
          metricKey={selectedCard.key}
          sw={sw}
          solar={solar}
          liveMeanVtec={observatoryVtec?.value ?? liveMeanVtec}
          detailRows={selectedCard.detailRows}
          corsPoints={corsPoints}
          corsEkfPoints={corsEkfPoints}
          counts={liveStationCounts}
          now={now}
          windPoints={windPoints}
          imfPoints={imfPoints}
          dstPoints={dstPoints}
          kpPoints={kpPoints}
          gnssPoints={gnssPoints}
          panelRef={explainRef}
        />
      )}
    </div>
  );
}
