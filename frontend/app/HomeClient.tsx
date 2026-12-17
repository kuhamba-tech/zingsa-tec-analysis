"use client";

import { useEffect, useState } from "react";
import DataSources from "@/components/dashboard/DataSources";
import SpaceWeatherIntro from "@/components/dashboard/SpaceWeatherIntro";
import {
  getEkfStatus,
  getLivePipelineStatus,
  getSpaceWeather,
  getSolarActivity,
  getStations,
} from "@/lib/api";
import { absorbInlineBootPayload, bootSpaceWeather } from "@/lib/bootSpaceWeather";
import {
  mergeSpaceWeatherPreferDefined,
  peekSpaceWeather,
  publishSpaceWeather,
  subscribeSpaceWeather,
} from "@/lib/spaceWeatherStore";
import { noteSpaceWeatherNetworkOk } from "@/lib/clientApiBase";
import { FLARE_SCALE } from "@/lib/solarEventColors";
import { absorbInlineSolarBootPayload, subscribeSolarActivity } from "@/lib/solarActivityStore";

function publishBoot(sw: SpaceWeatherCurrent) {
  noteSpaceWeatherNetworkOk();
  publishSpaceWeather(sw);
  if (typeof window !== "undefined") {
    window.__ZGIIS_SW_BOOT = sw;
  }
}
import { peekStations, subscribeStations, stationsAreSpiderAuthoritative } from "@/lib/stationsStore";
import { mergeSpaceWeatherWithEkf } from "@/lib/homeSpaceWeather";
import { buildMetricCards, NOAA_G_SCALE, TEC_VTEC_SCALE, SOLAR_WIND_SPEED_SCALE, IMF_BZ_SCALE } from "@/lib/spaceWeatherMetrics";
import {
  countLiveStationStatuses,
  formatCorsConnectedShort,
  mergeStationsPreferLive,
} from "@/lib/liveStationStatus";
import {
  afterNextPaint,
  getLoadProfile,
  isDocumentVisible,
  scheduleSecondary,
} from "@/lib/loadBudget";
import HomeAlertSummary from "@/components/layout/HomeAlertSummary";
import HomeStormAlertBanner from "@/components/layout/HomeStormAlertBanner";
import DeferredMount from "@/components/spaceWeather/DeferredMount";
import { monitoringFreshness } from "@/lib/monitoringStatus";
import LocalIonosphereObservations from "@/components/spaceWeather/LocalIonosphereObservations";
import SpaceWeatherCorsMap from "@/components/spaceWeather/SpaceWeatherCorsMap";
import { loadCorsMapWithLayers } from "@/lib/loadCorsMapWithLayers";
import { useFeedFreshness, type FeedStatus } from "@/lib/feedStatus";
import type {
  Station,
  SpaceWeatherCurrent,
  SolarActivityFull,
} from "@/lib/types";
import type { MetricKey } from "@/lib/spaceWeatherMetrics";
import Link from "next/link";
import Image from "next/image";
import { DashboardHeaderClocks } from "@/components/dashboard/DashboardClocks";

const MODULES = [
  { href: "/processing",       icon: "⚙️",  title: "Processing",        desc: "Upload RINEX/CMN, download CORS RINEX for post-processing, or convert files" },
  { href: "/time-series",       icon: "📈",  title: "Time Series",       desc: "VTEC trends over time" },
  { href: "/prn-explorer",      icon: "🛰️",  title: "PRN Explorer",      desc: "Per-satellite TEC analysis" },
  { href: "/tec-heatmap",       icon: "🗺️",  title: "TEC Heatmap",       desc: "Interpolated VTEC grid over Zimbabwe" },
  { href: "/anomaly-detection", icon: "🔬",  title: "Anomaly Detection", desc: "Storm correlation and anomaly flagging" },
  { href: "/day-night-tec", icon: "🌓", title: "Day–Night TEC", desc: "Measured 24-hour, day, night and regional TEC" },
  {
    href: "/space-weather/?ask=1",
    icon: "🤖",
    title: "AskSpaceWeather AI",
    desc: "Conceptual architecture hub — from solar observations to national infrastructure protection",
  },
];

const GETTING_STARTED = [
  {
    step: 1,
    icon: "📡",
    title: "View live CORS status",
    desc: "See which of the 25 Zimbabwe CORS stations are streaming RTCM on NTRIP.",
    href: "/live-pipeline",
    cta: "Open Live Pipeline",
  },
  {
    step: 2,
    icon: "⚙️",
    title: "Upload RINEX or CMN",
    desc: "Run the VTEC pipeline on observation files, or reformat raw data with the RINEX converter.",
    href: "/processing",
    cta: "Go to Processing",
    altHref: "/processing#converter",
    altLabel: "RINEX converter",
  },
  {
    step: 3,
    icon: "📈",
    title: "Explore TEC trends",
    desc: "Review VTEC time series, regional heatmaps, and storm-correlated anomalies.",
    href: "/time-series",
    cta: "View Time Series",
  },
] as const;

const HOME_METRIC_KEYS: MetricKey[] = [
  "solar_flare",
  "solar_wind",
  "imf_bz",
  "geomagnetic_storm",
  "zimbabwe_iono",
  "stations",
];

const HOME_LABELS: Partial<Record<MetricKey, string>> = {
  solar_flare: "Solar Flares",
  solar_wind: "Solar Wind Speed",
  imf_bz: "IMF Bz",
  geomagnetic_storm: "Geomagnetic Storm",
  zimbabwe_iono: "Zimbabwe Ionosphere",
  stations: "CORS Connected",
};

function HomeMetricCard({
  icon,
  label,
  value,
  note,
  subtitle,
  valueColor,
  loading,
  showGScale,
  activeGCode,
  showTecScale,
  activeTecCode,
  showWindScale,
  activeWindSpeedCode,
  showBzScale,
  activeBzCode,
  showFlareScale,
}: {
  icon: string;
  label: string;
  value: string;
  note: string;
  subtitle?: string | null;
  valueColor: string;
  loading?: boolean;
  showGScale?: boolean;
  activeGCode?: string | null;
  showTecScale?: boolean;
  activeTecCode?: string | null;
  showWindScale?: boolean;
  activeWindSpeedCode?: string | null;
  showBzScale?: boolean;
  activeBzCode?: string | null;
  showFlareScale?: boolean;
}) {
  return (
    <div className={`sw-metric-card home-metric-card${showTecScale ? " home-metric-card-tec" : ""}`}>
      <span className="sw-metric-icon">{icon}</span>
      <div className="sw-metric-label">{label}</div>
      <div className="sw-metric-value" style={{ color: loading ? "var(--text-muted)" : valueColor }}>
        {loading ? "…" : value}
      </div>
      {subtitle ? <div className="sw-metric-subtitle">{subtitle}</div> : null}
      <div className="sw-metric-note">{loading ? "Loading live feed…" : note}</div>
      {showFlareScale && (
        <div className="sw-metric-flare-scale sw-metric-g-scale home-metric-band-scale" aria-label="GOES solar flare class scale: A, B, C, M, X">
          {FLARE_SCALE.map((band) => {
            const active = !loading && /^([ABCMX])\d/i.exec(value)?.[1].toUpperCase() === band.cls;
            return (
              <div key={band.cls} className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`} title={`${band.label}: ${band.desc} · ${band.flux}`} aria-current={active ? "true" : undefined}>
                <div className="sw-metric-flare-scale-bar" style={{ background: band.color, height: active ? 4 : 2 }} />
                <div className="sw-metric-flare-scale-letter" style={{ color: band.color, fontWeight: active ? 900 : 800 }}>{band.cls}</div>
                <div className="sw-metric-flare-scale-desc">{band.desc}</div>
              </div>
            );
          })}
        </div>
      )}
      {(showWindScale || showBzScale) && (
        <div className="sw-metric-flare-scale sw-metric-g-scale home-metric-band-scale" aria-label={showWindScale ? "Solar wind speed scale in km/s" : "IMF Bz scale in nT"}>
          {(showWindScale ? SOLAR_WIND_SPEED_SCALE : IMF_BZ_SCALE).map((band) => {
            const activeCode = loading ? null : showWindScale ? activeWindSpeedCode : activeBzCode;
            const active = activeCode === band.id;
            return (
              <div key={band.id} className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`} title={`${band.range}${showWindScale ? "" : " nT"} · ${band.label}`} aria-current={active ? "true" : undefined}>
                <div className="sw-metric-flare-scale-bar" style={{ background: band.color, height: active ? 4 : 2, opacity: active || !activeCode ? 1 : 0.45 }} />
                <div className="sw-metric-flare-scale-letter" style={{ color: band.color, fontWeight: active ? 900 : 800 }}>{band.short}</div>
                <div className="sw-metric-flare-scale-desc">{band.label.replaceAll("/", "/\u200b")}</div>
              </div>
            );
          })}
        </div>
      )}
      {showGScale ? (
        <div className="sw-metric-flare-scale sw-metric-g-scale" aria-label="NOAA G-scale (G0–G5)">
          {NOAA_G_SCALE.map((g) => {
            const active = activeGCode === g.code;
            return (
              <div
                className={`sw-metric-flare-scale-item${active ? " is-active" : ""}`}
                key={g.code}
                title={`${g.code} · ${g.desc}`}
              >
                <div
                  className="sw-metric-flare-scale-bar"
                  style={{
                    background: g.color,
                    height: active ? 4 : 2,
                    opacity: active || !activeGCode ? 1 : 0.45,
                  }}
                />
                <div
                  className="sw-metric-flare-scale-letter"
                  style={{ color: g.color, fontWeight: active ? 900 : 800 }}
                >
                  {g.code}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {showTecScale ? (
        <div
          className="sw-metric-flare-scale sw-metric-g-scale sw-metric-tec-scale"
          aria-label="VTEC magnitude scale (not time of day)"
        >
          {TEC_VTEC_SCALE.map((level) => {
            const active = activeTecCode === level.code;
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
                    opacity: active || !activeTecCode ? 1 : 0.45,
                  }}
                />
                <div
                  className="sw-metric-flare-scale-letter"
                  style={{ color: level.color, fontWeight: active ? 900 : 800 }}
                >
                  {level.range}
                </div>
                <div className="sw-metric-flare-scale-desc">{level.desc}</div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

type HomeClientProps = {
  /** SSR/bootstrap snapshot so Cursor previews paint metrics before client fetch. */
  initialSw?: SpaceWeatherCurrent | null;
  /** Solar snapshot fetched alongside SSR metrics; avoids a duplicate cold request. */
  initialSolar?: SolarActivityFull | null;
};

export default function HomeClient({ initialSw = null, initialSolar = null }: HomeClientProps) {
  const [stations, setStations] = useState<Station[]>([]);
  const [liveSw, setLiveSw] = useState<SpaceWeatherCurrent | null>(initialSw);
  const [displaySw, setDisplaySw] = useState<SpaceWeatherCurrent | null>(initialSw);
  const [solar, setSolar] = useState<SolarActivityFull | null>(initialSolar);
  const [solarLoading, setSolarLoading] = useState(!initialSolar);
  const [ekfFilled, setEkfFilled] = useState<Set<string>>(new Set());
  const [swStatus, setSwStatus] = useState<FeedStatus>(initialSw ? "ok" : "pending");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ntripProbedAt, setNtripProbedAt] = useState<string | null>(null);
  const [pipelineNote, setPipelineNote] = useState<string | null>(null);
  const [stationsLoading, setStationsLoading] = useState(
    !(initialSw?.stations_online != null && initialSw?.stations_total != null),
  );
  const [ntripRefreshing, setNtripRefreshing] = useState(false);
  const [gettingStartedOpen, setGettingStartedOpen] = useState(true);
  const [stationMean, setStationMean] = useState<number | null | undefined>(undefined);
  const [ionosphereNow, setIonosphereNow] = useState(0);
  const [loadProfile, setLoadProfile] = useState(() => getLoadProfile());
  useEffect(() => {
    setLoadProfile(getLoadProfile());
  }, []);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const cached = absorbInlineSolarBootPayload();
    if (cached) { setSolar(cached); setSolarLoading(false); }
    const unsubscribe = subscribeSolarActivity((next) => {
      if (!cancelled) { setSolar(next); setSolarLoading(false); }
    });
    const refresh = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const next = await getSolarActivity();
        if (!cancelled) setSolar(next);
      } catch {
        // Keep the last solar snapshot while the shared client retries.
      } finally {
        inFlight = false;
        if (!cancelled) setSolarLoading(false);
      }
    };
    if (initialSolar) {
      setSolarLoading(false);
    } else {
      void refresh();
    }
    const timer = window.setInterval(refresh, 60_000);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; unsubscribe(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [initialSolar]);

  useEffect(() => {
    if (!initialSw) return;
    publishBoot(initialSw);
  }, [initialSw]);

  // Warm OpenLayers only after first paint, and skip on constrained/mobile so
  // metric cards win the main thread before the map chunk downloads.
  useEffect(() => {
    const profile = getLoadProfile();
    if (profile.lightPayload) return;
    return scheduleSecondary(() => {
      void loadCorsMapWithLayers().catch(() => null);
    }, profile);
  }, []);

  useEffect(() => {
    setIonosphereNow(Date.now());
    const id = window.setInterval(() => setIonosphereNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      const seen = window.localStorage.getItem("zgiis:getting-started-seen");
      if (seen === "1") setGettingStartedOpen(false);
      else window.localStorage.setItem("zgiis:getting-started-seen", "1");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const applySw = (sw: SpaceWeatherCurrent, status: FeedStatus) => {
      if (cancelled || !sw) return;
      setLiveSw(sw);
      setDisplaySw(sw);
      setSwStatus((prev) => {
        // Never downgrade a live ok feed to stale because a cache re-apply raced in.
        if (prev === "ok" && status === "stale") return prev;
        return status;
      });
      if (sw.stations_online != null && sw.stations_total != null) {
        setStationsLoading(false);
      }
    };

    const fromBoot = Boolean(typeof window !== "undefined" && window.__ZGIIS_SW_BOOT);
    const cachedSw = absorbInlineBootPayload() ?? peekSpaceWeather();
    if (cachedSw) applySw(cachedSw, fromBoot ? "ok" : "stale");

    // Inline boot often lands before React hydrates — poll briefly so metrics
    // paint as soon as window.__ZGIIS_SW_BOOT is set.
    const started = Date.now();
    const poll = window.setInterval(() => {
      const hadBoot = Boolean(window.__ZGIIS_SW_BOOT);
      const boot = absorbInlineBootPayload();
      if (boot) {
        applySw(boot, hadBoot ? "ok" : "stale");
        window.clearInterval(poll);
      } else if (Date.now() - started > 2500) {
        window.clearInterval(poll);
      }
    }, 40);

    void bootSpaceWeather().then((sw) => {
      if (sw) applySw(sw, "ok");
    });

    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => subscribeSpaceWeather((next) => {
    setLiveSw(next);
    setDisplaySw((prev) => mergeSpaceWeatherPreferDefined(prev, next));
    setSwStatus("ok");
    setLoadError(null);
    if (next.stations_online != null && next.stations_total != null) {
      setStationsLoading(false);
    }
  }), []);

  useEffect(() => subscribeStations((next) => {
    if (next.length === 0) return;
    setStations((prev) => mergeStationsPreferLive(prev, next, { nextIsLiveProbe: false }));
    setStationsLoading(false);
  }), []);

  useEffect(() => {
    let cancelled = false;

    function applyStations(next: Station[]) {
      if (next.length === 0) return;
      setStations((prev) => mergeStationsPreferLive(prev, next, { nextIsLiveProbe: false }));
      const probed = next.find((s) => s.ntrip_probed_at)?.ntrip_probed_at ?? null;
      if (probed) setNtripProbedAt(probed);
    }

    async function load(background = false) {
      if (background && !isDocumentVisible()) return;
      const profile = getLoadProfile();
      const cached = peekSpaceWeather();

      if (!background) {
        if (cached) {
          setDisplaySw(cached);
          setLiveSw(cached);
          setSwStatus((prev) => (prev === "ok" ? "ok" : "stale"));
          if (cached.stations_online != null && cached.stations_total != null) {
            setStationsLoading(false);
          }
        } else {
          setSwStatus("pending");
          setLoadError(null);
        }
        setStationsLoading((prev) => {
          if (cached?.stations_online != null && cached?.stations_total != null) return false;
          return peekStations().length === 0 ? true : prev;
        });
        setNtripRefreshing(!cached && peekStations().length === 0);
      }

      // Paint space-weather metrics as soon as they arrive — do not wait on Spider/stations.
      const swPromise = getSpaceWeather()
        .then((value) => {
          if (cancelled) return value;
          setLiveSw(value);
          setDisplaySw(value);
          setSwStatus("ok");
          setLoadError(null);
          if (value.stations_online != null && value.stations_total != null) {
            setStationsLoading(false);
          }
          return value;
        })
        .catch(() => {
          if (cancelled) return cached;
          if (cached) {
            setSwStatus("stale");
            return cached;
          }
          if (!background) {
            setSwStatus("down");
            setLoadError(
              "Live API is not connected. Start the FastAPI backend on port 8000, then refresh.",
            );
          } else {
            setSwStatus("stale");
          }
          return null;
        });

      const runStations = () => {
        void getStations(false)
          .then((rows) => {
            if (cancelled) return rows;
            if (rows.length > 0) applyStations(rows);
            return rows;
          })
          .catch(() => [] as Station[])
          .finally(() => {
            if (!cancelled) {
              setStationsLoading(false);
              setNtripRefreshing(false);
            }
          });
      };

      // Secondary widgets after SW resolves (stations may still be in flight).
      void swPromise.then((sw) => {
        if (cancelled) return;
        const runEkf = () => {
          void Promise.allSettled([getEkfStatus(), getLivePipelineStatus()]).then(
            ([ekfResult, pipelineResult]) => {
              if (cancelled) return;
              const ekfData = ekfResult.status === "fulfilled" ? ekfResult.value : null;
              const merged = mergeSpaceWeatherWithEkf(sw, ekfData);
              if (merged) {
                setDisplaySw(merged.data);
                setEkfFilled(merged.ekfFilled);
              }
              if (pipelineResult.status === "fulfilled") {
                setPipelineNote(pipelineResult.value.message ?? null);
              }
            },
          );
        };
        if (background) {
          runEkf();
        } else {
          scheduleSecondary(runEkf, profile);
        }
      });

      if (background) {
        runStations();
        await swPromise;
        return;
      }

      // Stations after first paint when SW already has counts; otherwise soon after paint.
      const hasSwCounts =
        (cached?.stations_online != null && cached?.stations_total != null) ||
        peekStations().length > 0;
      if (hasSwCounts) {
        scheduleSecondary(runStations, profile);
      } else {
        afterNextPaint(runStations, profile.lightPayload ? 120 : 40);
      }
      await swPromise;
    }

    load(false);
    const profile = getLoadProfile();
    const timer = window.setInterval(() => load(true), profile.pollIntervalMs);
    const onVisibility = () => {
      if (isDocumentVisible()) void load(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const freshnessMsg = useFeedFreshness("space-weather", swStatus);
  const metricsPending = swStatus === "pending" && !displaySw;
  const hasSwStationCounts =
    displaySw?.stations_online != null && displaySw?.stations_total != null;

  const liveCounts = countLiveStationStatuses(stations);
  const spiderLive = stationsAreSpiderAuthoritative(stations);

  const recentSnapshot = monitoringFreshness(displaySw?.updated_utc, ionosphereNow, true) === "LIVE";
  const homeCards = buildMetricCards(displaySw && !recentSnapshot ? { ...displaySw, mean_vtec: null } : displaySw, {
    liveMeanVtec: stationMean,
    // Catalog-only snapshots (cold Vercel) must not override Spider/SW counts.
    liveStationCounts: spiderLive ? liveCounts : undefined,
    ekfFilled,
    indicesLoading: metricsPending,
    solar,
    solarLoading,
  })
    .filter((card) => HOME_METRIC_KEYS.includes(card.key))
    .sort((a, b) => HOME_METRIC_KEYS.indexOf(a.key) - HOME_METRIC_KEYS.indexOf(b.key))
    .map((card) => ({
      ...card,
      label: HOME_LABELS[card.key] ?? card.label,
      note:
        card.key === "stations" && spiderLive && liveCounts.total > 0
          ? formatCorsConnectedShort(liveCounts)
          : card.note,
    }));

  return (
    <div className="home-page">
      <div className="home-hero-header">
        <div className="home-top-intro">
          {/* Cursor/browser tooling can decorate SSR headings before hydration. */}
          <h1 suppressHydrationWarning className="page-title home-page-title">
            <span className="home-page-title-icon home-page-title-logo" aria-hidden>
              <Image
                src="/zingsa_logo.webp"
                alt=""
                width={80}
                height={80}
                className="home-hero-logo"
                priority
              />
            </span>
            <span className="home-page-title-text">
              <span className="home-page-title-line">ZINGSA Space Weather Monitoring</span>
            </span>
          </h1>
          <p suppressHydrationWarning className="page-subtitle home-page-subtitle">
            Monitoring the Sun, Earth’s Space Environment and Their Impacts on Zimbabwe.
          </p>
        </div>
        <div className="home-hero-clocks page-header-clocks" aria-label="Live clocks">
          <DashboardHeaderClocks />
        </div>
      </div>

      <HomeAlertSummary />
      <HomeStormAlertBanner sw={liveSw} />

      <div className="home-sw-row">
        <section id="home-live-data" suppressHydrationWarning className="home-sw-panel" aria-label="Live space weather">
          <h2 suppressHydrationWarning className="home-sw-heading">Live Space Weather · Zimbabwe CORS Network</h2>
          {freshnessMsg && <div className="banner banner-warn" style={{ fontSize: "0.8rem" }}>{freshnessMsg}</div>}
          {loadError && swStatus === "down" && (
            <div className="banner banner-warn" style={{ fontSize: "0.8rem" }}>
              {loadError}
            </div>
          )}
          {pipelineNote && !pipelineNote.includes("started") && (
            <div className="banner banner-info" style={{ fontSize: "0.78rem" }}>
              {pipelineNote}
            </div>
          )}
          {ntripRefreshing && stations.length === 0 && !hasSwStationCounts && (
            <div className="banner banner-info" style={{ fontSize: "0.78rem" }}>
              Checking live CORS streams…
            </div>
          )}
          {ntripProbedAt && !stationsLoading && (
            <div className="banner banner-info" style={{ fontSize: "0.72rem" }} aria-live="polite">
              Live NTRIP probe at {ntripProbedAt.replace("T", " ").replace("Z", " UTC")} — Online {liveCounts.online},
              Offline {liveCounts.offline}, Unavailable {liveCounts.unavailable}.
            </div>
          )}
          <div className="dashboard-metric-grid home-metric-grid">
            {homeCards.map((card) => (
              <HomeMetricCard
                key={card.key}
                icon={card.icon}
                label={card.label}
                value={card.value}
                note={card.note}
                subtitle={card.subtitle}
                valueColor={card.valueColor}
                showGScale={card.showGScale}
                activeGCode={card.activeGCode}
                showTecScale={card.showTecScale}
                activeTecCode={card.activeTecCode}
                showWindScale={card.showWindScale}
                activeWindSpeedCode={card.activeWindSpeedCode}
                showBzScale={card.showBzScale}
                activeBzCode={card.activeBzCode}
                showFlareScale={card.showFlareScale}
                loading={
                  card.key === "zimbabwe_iono"
                    ? stationMean === undefined && !(recentSnapshot && displaySw?.mean_vtec != null)
                    : card.key === "stations"
                    ? stationsLoading && !hasSwStationCounts
                    : card.key === "solar_flare" || card.key === "imf_bz"
                      ? solarLoading && !solar
                      : card.key === "solar_wind"
                        ? solarLoading && !solar && displaySw?.plasma_speed == null
                        : metricsPending
                }
              />
            ))}
          </div>
        </section>
      </div>

      <SpaceWeatherIntro />

      <LocalIonosphereObservations now={ionosphereNow} onMeanChange={setStationMean} />
      <DeferredMount
        className="sw-deferred-block"
        minHeight={520}
        minDelayMs={loadProfile.tv ? Math.min(loadProfile.heavyMountDelayMs, 600) : 80}
        rootMargin="200px 0px"
        fallback={
          <div className="home-map-loading" role="status" aria-live="polite">
            <span className="home-map-loading-spinner" aria-hidden="true" />
            <span>Loading CORS map…</span>
          </div>
        }
      >
        <SpaceWeatherCorsMap showStationPlots={false} />
      </DeferredMount>

      <section suppressHydrationWarning className="home-getting-started" aria-label="Getting started">
        <div className="home-getting-started-panel">
          <div className="home-getting-started-head">
            <div className="home-getting-started-copy">
              <h2 suppressHydrationWarning className="home-section-heading">Getting Started</h2>
              <p suppressHydrationWarning className="home-getting-started-sub">
                New here? Follow this workflow from live station health through processing to analysis.
              </p>
            </div>
            <button
              type="button"
              className="home-getting-started-toggle"
              aria-expanded={gettingStartedOpen}
              onClick={() => {
                setGettingStartedOpen((open) => {
                  const next = !open;
                  try {
                    window.localStorage.setItem("zgiis:getting-started-seen", next ? "0" : "1");
                  } catch {
                    /* ignore */
                  }
                  return next;
                });
              }}
            >
              {gettingStartedOpen ? "Hide" : "Show"}
            </button>
          </div>
          {gettingStartedOpen && (
            <ol className="home-steps-strip">
              {GETTING_STARTED.map((item, index) => (
                <li suppressHydrationWarning key={item.step} className="home-step-item">
                  {index > 0 && (
                    <span className="home-step-connector" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="20" height="20">
                        <path d="M8 5l8 7-8 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                  <article className="home-step-card">
                    <div className="home-step-card-top">
                      <span className="home-step-badge">Step {item.step}</span>
                      <span className="home-step-icon" aria-hidden="true">{item.icon}</span>
                    </div>
                    <h3 suppressHydrationWarning className="home-step-title">{item.title}</h3>
                    <p suppressHydrationWarning className="home-step-desc">{item.desc}</p>
                    <div className="home-step-actions">
                      <Link href={item.href} className="home-step-cta" prefetch={false}>
                        {item.cta}
                        <span aria-hidden="true"> →</span>
                      </Link>
                      {"altHref" in item && item.altHref && (
                        <Link href={item.altHref} className="home-step-alt" prefetch={false}>
                          {item.altLabel}
                        </Link>
                      )}
                    </div>
                  </article>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <section suppressHydrationWarning className="home-modules">
        <h2 suppressHydrationWarning className="home-section-heading">Analysis Modules</h2>
        <div className="analysis-modules-grid">
          {MODULES.map(({ href, icon, title, desc }) => (
            <Link key={href} href={href} className="home-module-link" prefetch={false}>
              <div className="card home-module-card">
                <div className="home-module-topline"><span className="home-module-icon" aria-hidden="true">{icon}</span><span className="home-module-open" aria-hidden="true">↗</span></div>
                <h3 className="home-module-title">{title}</h3>
                <div className="home-module-desc">{desc}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <DataSources />
    </div>
  );
}
