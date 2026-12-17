import type {
  ArchiveMeta,
  AnomalyAnalysisResponse,
  AnomalyDay,
  AudienceId,
  BiasRow,
  CelestrakAnalysisResponse,
  ChatMessage,
  ChatResponse,
  CorsHealth,
  Cosmic2AnalysisResponse,
  DidbaseIonosondeResponse,
  DiurnalPoint,
  EkfAlert,
  EkfStatus,
  ForecastPoint,
  ForecastStatus,
  CnnGruTrainStatus,
  GicLiveModel,
  GicNetwork,
  GicReport,
  GicReportPeriod,
  GicSeriesResponse,
  GicStatusResponse,
  GicUploadResult,
  GfzKpAnalysisResponse,
  GoesXrayTimelinePoint,
  GuviOn2Response,
  WdcKyotoAnalysisResponse,
  IntermagnetAnalysisResponse,
  IntermagnetLatestResponse,
  IonoResponseFigures,
  ReceiverBiasResponse,
  IonoVtecPairResponse,
  TecGradientMapsResponse,
  TrigNetResponse,
  LiveObservation,
  LivePipelineStatus,
  LiveVtecHealth,
  LiveStationVtecSeries,
  TecMethodComparisonResponse,
  ZimbabweScientificPlotsResponse,
  NorthSouthTecResearchResponse,
  GlobalTecByStationResponse,
  NavigationNewsBriefApi,
  NavigationNewsBundleApi,
  NavigationNewsScheduleApi,
  BroadcastRecipient,
  BroadcastRecipientCreate,
  NavigationBroadcastOverview,
  NavigationBroadcastRunResult,
  NavigationBroadcastStatus,
  NavigationFacebookPostResult,
  NavigationFacebookStatus,
  NtripProbeResponse,
  OmniAnalysisResponse,
  PrnExplorerResponse,
  PrnConstellationPayload,
  PrnRow,
  ProcessingOptions,
  ProcessingSession,
  RinexConvertConfig,
  SeasonalRow,
  SolarActivityFull,
  FlareFrequenciesResponse,
  FlareMonthResponse,
  StormDaysResponse,
  SolarCycleIndicesResponse,
  EquatorialElectricFieldResponse,
  HeliosphericMonitorResponse,
  RadioBlackoutResponse,
  SunEarthObservatoryResponse,
  SolarCycleRow,
  SpaceWeatherCurrent,
  SpaceWeatherCorrelationResponse,
  SpaceWeatherHistoryResponse,
  SpaceWeatherLogStatus,
  SpaceWeatherReport,
  SpaceWeatherReportPeriod,
  SpaceWeatherTimelines,
  StormAlertStatus,
  Station,
  StationLiveStatus,
  StationStatusEvent,
  StationStatusLogStatus,
  StationActivityBoard,
  StationUptimeAnalysis,
  StationUptimeRow,
  StationUptimeTimelinePoint,
  RoverClientsSnapshot,
  TecHeatmapResponse,
  TecObservation,
  TecSummaryRow,
  TecHourlyRow,
  TecPlotSeries,
  VtecTheoryPayload,
  GeomagneticTheoryPayload,
  UnderstandingTecPayload,
} from "./types";
import { trignetCache } from "./trignetCache";
import { peekSpaceWeather, publishSpaceWeather } from "./spaceWeatherStore";
import { peekSolarActivity, publishSolarActivity } from "./solarActivityStore";
import { peekHeliosphericMonitor, rememberHeliosphericMonitor } from "./heliosphericStore";
import { peekStations, publishStations, purgeStaleStationsCache, stationsAreLiveAuthoritative } from "./stationsStore";
import {
  getSpaceWeatherNetworkAt,
  noteSpaceWeatherNetworkOk,
  resolveClientApiBase,
  resolveClientApiUrl,
  localApiFallbackUrl,
  spaceWeatherFetchedRecently,
} from "./clientApiBase";
import { getLoadProfile } from "./loadBudget";

function apiBase(): string {
  return resolveClientApiBase();
}

const KEY = process.env.NEXT_PUBLIC_API_KEY ?? "";
const FETCH_TIMEOUT_MS = 12_000;
const ANALYSIS_TIMEOUT_MS = 120_000;
/** First paint for /current — fail fast so UI leaves "Connecting". */
const SW_BOOT_TIMEOUT_MS = 4_000;
const SW_FAST_TIMEOUT_MS = 5_000;
/** EKF rebuild can be heavy; home page must not wait on it. */
const EKF_FAST_TIMEOUT_MS = 4_000;
/** Manual refresh may wait on a live NTRIP sample; dashboard polls must stay snappy. */
const TEC_HEATMAP_TIMEOUT_MS = 90_000;
const TEC_HEATMAP_FAST_TIMEOUT_MS = 5_000;
/** Solar monitor hits NOAA + NASA DONKI; allow cold-start headroom + one retry. */
const SOLAR_TIMEOUT_MS = 35_000;
/** Heliospheric monitor: allow cold NOAA + one retry before aborting. */
const HELIO_TIMEOUT_MS = 110_000;
const REPORT_TIMEOUT_MS = 180_000;
const LIVE_REFRESH_MIN_MS = 20_000;
/** Short gap before one retry — long delays hurt first paint on mobile. */
const RETRY_GAP_MS = 160;

let lastSolarNetworkAt = 0;
let lastHelioNetworkAt = 0;
let lastStationsNetworkAt = 0;

const inflightGets = new Map<string, Promise<unknown>>();

function dedupeGet<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightGets.get(key);
  if (existing) return existing as Promise<T>;
  const pending = fn().finally(() => {
    inflightGets.delete(key);
  });
  inflightGets.set(key, pending);
  return pending;
}

export function getCachedSpaceWeather(): SpaceWeatherCurrent | null {
  return peekSpaceWeather();
}

export function rememberSpaceWeather(data: SpaceWeatherCurrent): SpaceWeatherCurrent {
  return publishSpaceWeather(data);
}

function baseUrl(): string {
  return apiBase();
}

/** Builds the full request URL for `path` (shared with boot via clientApiBase). */
function apiUrl(path: string): string {
  return resolveClientApiUrl(path);
}

function friendlyFetchError(err: unknown, path: string): Error {
  if (err instanceof DOMException && err.name === "AbortError") {
    return new Error(
      `API ${path} timed out — ensure the FastAPI backend is running on port 8000 (run dev.ps1)`,
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("aborted") || msg.includes("AbortError")) {
    return new Error(
      `API ${path} timed out — ensure the FastAPI backend is running on port 8000 (run dev.ps1)`,
    );
  }
  if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
    return new Error(`API ${path} unreachable — start the backend with dev.ps1`);
  }
  return err instanceof Error ? err : new Error(msg);
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } catch (err) {
    throw friendlyFetchError(err, url);
  } finally {
    clearTimeout(timer);
  }
}

async function get<T>(
  path: string,
  params?: Record<string, string | number | undefined>,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<T> {
  const url = new URL(apiUrl(path));
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined) url.searchParams.set(k, String(v));
    });
  }
  try {
    const res = await fetchWithTimeout(
      url.toString(),
      { headers: KEY ? { "X-API-Key": KEY } : {} },
      timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`API ${path} → ${res.status} (${url.origin})`);
    }
    return res.json();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const fallback = /Failed to fetch|NetworkError|unreachable/i.test(message)
      ? localApiFallbackUrl(url.toString()) : null;
    if (fallback) {
      const response = await fetchWithTimeout(fallback, { headers: KEY ? { "X-API-Key": KEY } : {} }, timeoutMs);
      if (!response.ok) throw new Error(`The data service returned ${response.status}. Please retry shortly.`);
      return response.json();
    }
    throw friendlyFetchError(err, path);
  }
}

/** GET with one retry — helps Vercel cold starts on the home page. */
export async function getWithRetry<T>(
  path: string,
  params?: Record<string, string | number | undefined>,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<T> {
  try {
    return await get<T>(path, params, timeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Do not burn another full timeout on hard 4xx (except transient 408/429).
    if (/→\s*(401|403|404|405|410)\b/.test(msg)) throw err;
    await new Promise((r) => setTimeout(r, RETRY_GAP_MS));
    return get<T>(path, params, timeoutMs);
  }
}

async function post<T>(path: string, body: unknown, timeoutMs = FETCH_TIMEOUT_MS): Promise<T> {
  const res = await fetchWithTimeout(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(KEY ? { "X-API-Key": KEY } : {}) },
    body: JSON.stringify(body),
  }, timeoutMs);
  if (!res.ok) throw new Error(`API POST ${path} → ${res.status}`);
  return res.json();
}

// ── Space Weather ─────────────────────────────────────────────────────────────
function refreshSpaceWeatherNetwork(): Promise<SpaceWeatherCurrent> {
  return dedupeGet("space-weather/current", () => {
    const hasCache = Boolean(peekSpaceWeather());
    // Cold start must not sit on Connecting for 18s×2 when the API is down.
    const timeoutMs = hasCache ? SW_FAST_TIMEOUT_MS : SW_BOOT_TIMEOUT_MS;
    return getWithRetry<SpaceWeatherCurrent>(
      "/space-weather/current",
      { _ts: Date.now() },
      timeoutMs,
    )
      .then((data) => {
        noteSpaceWeatherNetworkOk();
        return publishSpaceWeather(data);
      })
      .catch((err) => {
        const cached = peekSpaceWeather();
        if (cached) return cached;
        throw err;
      });
  });
}

function joinEarlySpaceWeatherBoot(): Promise<SpaceWeatherCurrent> | null {
  if (typeof window === "undefined") return null;
  const pending = window.__ZGIIS_SW_BOOT_PROMISE;
  if (!pending || peekSpaceWeather()) return null;
  return pending.then((boot) => {
    if (boot) {
      noteSpaceWeatherNetworkOk();
      return publishSpaceWeather(boot);
    }
    return refreshSpaceWeatherNetwork();
  });
}

/** Instant last-good snapshot when available; network refresh stays in the background. */
export const getSpaceWeather = (requireNetwork = false) => {
  if (requireNetwork) {
    return dedupeGet("space-weather/current:verified", () =>
      getWithRetry<SpaceWeatherCurrent>("/space-weather/current", { _ts: Date.now() })
        .then((data) => {
          noteSpaceWeatherNetworkOk();
          return publishSpaceWeather(data);
        }),
    );
  }
  const cached = peekSpaceWeather();
  const recentlyFetched =
    spaceWeatherFetchedRecently(LIVE_REFRESH_MIN_MS) ||
    (cached != null && Date.now() - getSpaceWeatherNetworkAt() < LIVE_REFRESH_MIN_MS);
  if (cached && recentlyFetched) return Promise.resolve(cached);
  const early = joinEarlySpaceWeatherBoot();
  if (early) {
    if (cached) {
      void early;
      return Promise.resolve(cached);
    }
    return early;
  }
  const pending = refreshSpaceWeatherNetwork();
  if (cached) {
    void pending;
    return Promise.resolve(cached);
  }
  return pending;
};
export type SolarDiskRegion = {
  number: number;
  location: string;
  latitude_deg: number;
  central_meridian_deg: number;
  area_millionths: number;
  spot_count: number;
  magnetic_class: string;
  on_disk: boolean;
  x: number | null;
  y: number | null;
  label_x: number | null;
  label_y: number | null;
};

export type SolarDiskResponse = {
  mode: string;
  image_url: string;
  image_time: string | null;
  issued: string | null;
  active_region_count: number | null;
  sunspot_number: number | null;
  regions: SolarDiskRegion[];
  source: string;
  updated_utc: string | null;
  error: string | null;
};

export const getSolarDisk = (includeImage = true) =>
  get<SolarDiskResponse>("/space-weather/solar-disk", {
    _ts: Date.now(),
    ...(includeImage ? {} : { include_image: "false" }),
  }, 20_000);

export type SolarArchiveDay = {
  frames: { time: string; url: string }[];
  frames_193?: { time: string; url: string }[];
  regions?: { number: number; latitude_deg: number; central_meridian_deg: number }[];
  edited_report_available?: boolean;
  flare_regions: { time: string; start?: string | null; end?: string | null; flare_class: string; region: number | null; x: number | null; y: number | null }[];
};

export const getSolarArchiveDay = (day: string) =>
  dedupeGet(`solar-archive:${day}`, async () => {
    const path = "/space-weather/solar-archive";
    const url = new URL(apiUrl(path));
    url.searchParams.set("day", day);
    // Long local TEC requests can occupy the direct FastAPI browser connections.
    const proxy = process.env.NODE_ENV === "development" ? localApiFallbackUrl(url.toString()) : null;
    if (!proxy) return get<SolarArchiveDay>(path, { day }, 30_000);
    const response = await fetchWithTimeout(proxy, { headers: KEY ? { "X-API-Key": KEY } : {} }, 30_000);
    if (!response.ok) throw new Error("The solar archive is unavailable.");
    return response.json() as Promise<SolarArchiveDay>;
  });

export type ZimbabweRotiStation = {
  code: string;
  lat: number;
  lon: number;
  roti: number;
  satellites: number;
  observed_at: string;
};

export const getZimbabweRoti = () =>
  dedupeGet("zimbabwe-roti", () =>
    get<{ stations: ZimbabweRotiStation[]; method: string }>("/tec/zimbabwe-roti", undefined, 25_000),
  );

export type SolarBriefRegionChance = {
  number: number;
  c_percent: number;
  m_percent: number;
  x_percent: number;
};

export type SolarBriefFlareDay = {
  date: string;
  c_count: number;
  m_count: number;
  x_count: number;
  label: string;
};

export type SolarBriefSunEvent = {
  date: string;
  region: number | null;
  flare_class: string;
  start: string | null;
  maximum: string;
  end: string | null;
  duration_minutes?: number | null;
};

export type SolarBriefImage = {
  key: string;
  title: string;
  url: string;
  fallback_url: string;
  credit: string;
  image_time?: string | null;
};

export type SolarMonitorRegion = {
  number: number;
  kind: string;
  latitude: string;
  longitude: string;
  central_meridian_deg: number;
  spot_count: number | null;
  area_millionths: number | null;
  magnetic_class: string | null;
  limb: boolean;
  draw_x: number | null;
  draw_y: number | null;
  label_x: number | null;
  label_y: number | null;
  flare_today: string | null;
  flare_yesterday: string | null;
};

export type SolarBriefOutlookDay = {
  date: string;
  issued_utc?: string | null;
  geomag_issued_utc?: string | null;
  g1_percent?: number | null;
  g2_percent?: number | null;
  g3_g5_percent?: number | null;
  max_kp: number | null;
  r1_r2_percent: number | null;
  r3_percent: number | null;
  s1_percent: number | null;
};

export type SolarBriefResponse = {
  mode: string;
  issued: string | null;
  source: string;
  source_url: string;
  solarham_url: string;
  region_count: number | null;
  earth_facing_region_count: number | null;
  sunspot_number: number | null;
  visible_spot_count: number | null;
  latest_flare_class: string | null;
  sun_events: SolarBriefSunEvent[] | null;
  c_percent: number | null;
  m_percent: number | null;
  x_percent: number | null;
  regions: SolarBriefRegionChance[];
  flares_today: SolarBriefFlareDay | null;
  flares_yesterday: SolarBriefFlareDay | null;
  earth_directed_cme: boolean | null;
  coronal_hole_stream: boolean | null;
  stream_polarity: string | null;
  expected_kp: number | null;
  expected_kp_scale: string | null;
  expected_kp_window: string | null;
  storm_window: string | null;
  daily_outlook?: SolarBriefOutlookDay[];
  spotted_region_count: number | null;
  plage_count: number | null;
  monitor_issued: string | null;
  monitor_images: SolarBriefImage[];
  monitor_regions: SolarMonitorRegion[];
  images: SolarBriefImage[];
  updated_utc: string | null;
  error: string | null;
};

export const getSolarBrief = (forceRefresh = false) =>
  get<SolarBriefResponse>("/space-weather/solar-brief", { _ts: Date.now(), ...(forceRefresh ? { force_refresh: "true" } : {}) }, 70_000);

export const getDailyOutlook = () =>
  dedupeGet("space-weather/daily-outlook", () =>
    get<SolarBriefOutlookDay[]>("/space-weather/daily-outlook", undefined, 20_000),
  );

export const getHourlyScience = () =>
  dedupeGet("space-weather/hourly-science", () =>
    get<import("./hourlyScience").HourlyScience>("/space-weather/hourly-science", undefined, 55_000),
  );

/** Published public news stories (persisted by the scheduled publication cycle), newest first. */
export const getNewsStories = () =>
  dedupeGet("space-weather/news-stories", () =>
    get<{ items: import("./hourlyScience").NewsStory[]; available: boolean; generated_at: string }>(
      "/space-weather/news/stories", { limit: 60 }, 15_000,
    ),
  );

export const getHourlyScienceArchive = (reference?: string) =>
  get<{
    items: { id: string; issued_utc: string; headline: string }[];
    bulletin: import("./hourlyScience").HourlyScience | null;
  }>("/space-weather/hourly-science/archive", { reference }, 15_000);

export const getSolarActivity = (forceRefresh = false, requireNetwork = false) => {
  const cached = peekSolarActivity();
  if (!forceRefresh && !requireNetwork && cached) {
    const recentlyFetched = Date.now() - lastSolarNetworkAt < LIVE_REFRESH_MIN_MS;
    if (recentlyFetched) return Promise.resolve(cached);
    const pending = dedupeGet("space-weather/solar-activity", () =>
      getWithRetry<SolarActivityFull>(
        "/space-weather/solar-activity",
        { _ts: Date.now() },
        SW_FAST_TIMEOUT_MS,
      )
        .then((data) => {
          lastSolarNetworkAt = Date.now();
          return publishSolarActivity(data);
        })
        .catch(() => cached),
    );
    void pending;
    return Promise.resolve(cached);
  }

  // CleverTouch / constrained panels cannot wait 35s on NOAA+DONKI — fail soft
  // so metric cards leave "Updating…" and paint Unavailable or cached values.
  const profile = getLoadProfile();
  const coldSolarTimeout =
    profile.tv || profile.lightPayload ? 8_000 : SOLAR_TIMEOUT_MS;
  const fetchSolar = profile.tv || profile.lightPayload
    ? get<SolarActivityFull>
    : getWithRetry<SolarActivityFull>;

  return dedupeGet(`space-weather/solar-activity${forceRefresh ? ":refresh" : ""}${requireNetwork ? ":verified" : ""}`, () =>
    fetchSolar(
      "/space-weather/solar-activity",
      { _ts: Date.now(), ...(forceRefresh ? { force_refresh: "true" } : {}) },
      forceRefresh ? SOLAR_TIMEOUT_MS : cached ? SW_FAST_TIMEOUT_MS : coldSolarTimeout,
    )
      .then((data) => {
        lastSolarNetworkAt = Date.now();
        return publishSolarActivity(data);
      })
      .catch((err) => {
        if (requireNetwork) throw err;
        const fallback = peekSolarActivity();
        if (fallback) return fallback;
        throw err;
      }),
  );
};

export const getSolarCycleIndices = (startYear = 1965, forceRefresh = false) =>
  dedupeGet(`space-weather/solar-cycle-indices:${startYear}${forceRefresh ? ":refresh" : ""}`, () =>
    get<SolarCycleIndicesResponse>(
      "/space-weather/solar-cycle-indices",
      {
        start_year: startYear,
        _ts: Date.now(),
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      ANALYSIS_TIMEOUT_MS,
    ),
  );

export const getFlareMonth = (forceRefresh = false, start?: string, end?: string) =>
  dedupeGet(`space-weather/flare-month:${start ?? ""}:${end ?? ""}${forceRefresh ? ":refresh" : ""}`, () =>
    get<FlareMonthResponse>(
      "/space-weather/flare-month",
      {
        _ts: Date.now(),
        start,
        end,
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      start ? 45_000 : 20_000,
    ),
  );

export const getStormDays = (forceRefresh = false) =>
  dedupeGet(`space-weather/storm-days${forceRefresh ? ":refresh" : ""}`, () =>
    get<StormDaysResponse>(
      "/space-weather/storm-days",
      {
        _ts: Date.now(),
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      120_000,
    ),
  );

export const getFlareFrequencies = (forceRefresh = false) =>
  dedupeGet(`space-weather/flare-frequencies${forceRefresh ? ":refresh" : ""}`, () =>
    get<FlareFrequenciesResponse>(
      "/space-weather/flare-frequencies",
      {
        _ts: Date.now(),
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      ANALYSIS_TIMEOUT_MS,
    ),
  );

function heliosphericObservationStale(data: HeliosphericMonitorResponse | null | undefined, maxAgeMs = 45 * 60_000) {
  if (!data) return false;
  const stamps = [
    ...(data.solar_wind?.times ?? []),
    ...(data.imf?.times ?? []),
  ]
    .map(value => Date.parse(value))
    .filter(value => Number.isFinite(value));
  if (!stamps.length) return false;
  return Date.now() - Math.max(...stamps) > maxAgeMs;
}

/** Core wind/IMF/Shue snapshot — keep under the scene budget; context loads separately. */
const OBSERVATORY_TIMEOUT_MS = 45_000;
const OBSERVATORY_CONTEXT_TIMEOUT_MS = 25_000;

export const getSunEarthObservatory = (forceRefresh = false) =>
  dedupeGet(`space-weather/sun-earth-observatory${forceRefresh ? ":refresh" : ""}`, () =>
    getWithRetry<SunEarthObservatoryResponse>(
      "/space-weather/sun-earth-observatory",
      {
        _ts: Date.now(),
        include_context: "false",
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      OBSERVATORY_TIMEOUT_MS,
    ),
  );

export const getSunEarthObservatoryContext = (forceRefresh = false) =>
  dedupeGet(`space-weather/sun-earth-observatory/context${forceRefresh ? ":refresh" : ""}`, () =>
    get<Pick<SunEarthObservatoryResponse, "earth_epic" | "zimbabwe_vtec">>(
      "/space-weather/sun-earth-observatory/context",
      forceRefresh ? { force_refresh: "true" } : undefined,
      OBSERVATORY_CONTEXT_TIMEOUT_MS,
    ),
  );

export const getRadioBlackout = (forceRefresh = false) =>
  dedupeGet(`space-weather/radio-blackout${forceRefresh ? ":refresh" : ""}`, () =>
    get<RadioBlackoutResponse>(
      "/space-weather/radio-blackout",
      {
        _ts: Date.now(),
        ...(forceRefresh ? { force_refresh: "true" } : {}),
      },
      HELIO_TIMEOUT_MS,
    ),
  );

export const getHeliosphericMonitor = (forceRefresh = false, requireNetwork = false) => {
  const cached = peekHeliosphericMonitor();
  const staleCached = heliosphericObservationStale(cached);
  const shouldForce = forceRefresh || staleCached;
  if (!shouldForce && !requireNetwork && cached) {
    const recentlyFetched = Date.now() - lastHelioNetworkAt < LIVE_REFRESH_MIN_MS;
    if (recentlyFetched) return Promise.resolve(cached);
    // Paint can use the stored series, but the caller must receive the NOAA
    // refresh. Returning the cache here left the ring-current line a day behind.
    return dedupeGet("space-weather/heliospheric-monitor", () =>
      get<HeliosphericMonitorResponse>(
        "/space-weather/heliospheric-monitor",
        { _ts: Date.now() },
        HELIO_TIMEOUT_MS,
      )
        .then((data) => {
          lastHelioNetworkAt = Date.now();
          return rememberHeliosphericMonitor(data);
        })
        .catch(() => cached),
    );
  }

  return dedupeGet(`space-weather/heliospheric-monitor${shouldForce ? ":refresh" : ""}${requireNetwork ? ":verified" : ""}${staleCached ? ":stale" : ""}`, () =>
    get<HeliosphericMonitorResponse>(
      "/space-weather/heliospheric-monitor",
      {
        _ts: Date.now(),
        ...(shouldForce ? { force_refresh: "true" } : {}),
      },
      HELIO_TIMEOUT_MS,
    )
      .then((data) => {
        lastHelioNetworkAt = Date.now();
        return rememberHeliosphericMonitor(data);
      })
      .catch((err) => {
        if (requireNetwork && !staleCached) throw err;
        const fallback = peekHeliosphericMonitor();
        if (fallback) return fallback;
        throw err;
      }),
  );
};

export const getEquatorialElectricField = (start?: string, days?: number) =>
  (start ? get : getWithRetry)<EquatorialElectricFieldResponse>(
    "/space-weather/equatorial-electric-field",
    { start, days, _ts: Date.now() },
    start ? 75_000 : 40_000,
  );

export interface GlobalGimGrid {
  observed_utc: string;
  times: string[];
  width: number;
  height: number;
  values: (number | null)[];
}

export interface SwarmZimbabweData {
  boundary: number[][];
  passes: {
    spacecraft: "A" | "C";
    entry: string;
    exit: string;
    track: number[][];
    crossing: number[][][];
    density: Record<string, number>;
  }[];
  last_sample: Record<"A" | "C", string | null>;
}

export function getSwarmZimbabwe(day: string) {
  return dedupeGet(`swarm-zimbabwe:${day}`, () =>
    get<SwarmZimbabweData>("/tec/swarm-zimbabwe", { day }, 75_000),
  );
}

export interface GlobalGimFrame {
  observed_utc: string;
  image_url: string;
}

export function getLiveGlobalGim() {
  return dedupeGet("gim-global-live", () => get<GlobalGimFrame>("/tec/gim-global/live"));
}

export function getGlobalGimByStation() {
  return dedupeGet("gim-global-by-station", () =>
    get<{ epoch: string; stations: { station: string; vtec_tecu: number }[] }>("/tec/gim-global/by-station"),
  );
}

export function getGlobalGim(day?: string, utcTime?: string) {
  return dedupeGet(`gim-global:${day ?? ""}:${utcTime ?? ""}`, () =>
    get<GlobalGimGrid>("/tec/gim-global", { day, utc_time: utcTime }, 55_000),
  );
}
export type UptimeMonitorReport = {
  status: string; checked_at: string | null; successful_at: string | null;
  error: string | null; tracked: number;
  active_incidents?: number; resolved_incidents?: number;
  mean_repair_minutes?: number | null;
  events: { id: string; station_code: string; station_name: string; event_type: string;
    time: string; started_at: string; ended_at: string | null }[];
};
export const getUptimeMonitor = (hours: number, station?: string) =>
  get<UptimeMonitorReport>("/cors/monitor", { hours, ...(station ? { station } : {}) });

export const getTimelines = (maxPoints = 168) => {
  const capped = Math.max(24, Math.min(2000, Math.round(maxPoints)));
  return dedupeGet(`space-weather/timelines:${capped}`, () =>
    getWithRetry<SpaceWeatherTimelines>(
      "/space-weather/timelines",
      { max_points: capped, _ts: Date.now() },
      // The merged log is a database read. 12s expires while VTEC bins are
      // running and the ionosphere panel then reports a failed timeline feed.
      60_000,
    ),
  );
};
export const refreshSpaceWeather = () =>
  fetch(apiUrl("/space-weather/refresh"), { method: "POST", headers: KEY ? { "X-API-Key": KEY } : {} });
export const getSpaceWeatherLogStatus = () => get<SpaceWeatherLogStatus>("/space-weather/log/status");
export const getSpaceWeatherHistory = (hours = 168, resample?: string) =>
  get<SpaceWeatherHistoryResponse>("/space-weather/history", { hours, resample });
export const getScientificTrends = (
  recent = "6h",
  baseline = "72h",
  parameters = "vtec,kp,dst,plasma_speed,s4",
) =>
  get<Record<string, unknown>>("/space-weather/scientific-trends", {
    recent,
    baseline,
    parameters,
    _ts: Date.now(),
  });
export const getSpaceWeatherCorrelations = (hours = 168, resample = "1h") =>
  get<SpaceWeatherCorrelationResponse>("/space-weather/correlations", { hours, resample });
export const getSpaceWeatherReport = (
  period: SpaceWeatherReportPeriod = "hourly",
  options?: { literature?: boolean },
) =>
  getWithRetry<SpaceWeatherReport>(
    "/space-weather/report",
    { period, ...(options?.literature ? { literature: "true" } : {}), _ts: Date.now() },
    REPORT_TIMEOUT_MS,
  );

export type ScientificRagStatus = {
  enabled: boolean;
  drive_configured: boolean;
  folder_id_set: boolean;
  auth_mode?: string;
  openai_embeddings_ready: boolean;
  database_ready: boolean;
  database_error?: string;
  counts: Record<string, number>;
};

export type ScientificRagDocument = {
  drive_file_id: string;
  title: string;
  mime_type?: string | null;
  status: string;
  error_message?: string | null;
  page_count?: number | null;
  indexed_at?: string | null;
  source_url?: string | null;
  doi?: string | null;
};

export type ScientificRagEvidence = {
  score: number;
  title?: string | null;
  citation_label?: string;
  source_url?: string | null;
  doi?: string | null;
  page_start?: number | null;
  page_end?: number | null;
  passage: string;
};

export type ScientificRagAskResponse = {
  mode: string;
  answer: string;
  evidence: ScientificRagEvidence[];
  evidence_block?: string;
};

export const getScientificRagStatus = () =>
  get<ScientificRagStatus>("/scientific-rag/status", { _ts: Date.now() });

export const getScientificRagDocuments = (limit = 100) =>
  get<{ documents: ScientificRagDocument[] }>("/scientific-rag/documents", { limit, _ts: Date.now() });

export async function syncScientificRag(maxFiles = 3, adminKey?: string) {
  const res = await fetchWithTimeout(apiUrl("/scientific-rag/sync"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(KEY ? { "X-API-Key": KEY } : {}),
      ...(adminKey ? { "X-Scientific-Rag-Admin-Key": adminKey } : {}),
    },
    body: JSON.stringify({ max_files: maxFiles }),
  });
  if (!res.ok) throw new Error(`API POST /scientific-rag/sync → ${res.status}`);
  return res.json() as Promise<{ ok: boolean; message?: string; indexed?: number; failed?: number }>;
}

export const askScientificRag = (question: string, includeLiveContext = true) =>
  post<ScientificRagAskResponse>("/scientific-rag/ask", {
    question,
    include_live_context: includeLiveContext,
  });
export const getEkfStatus = () =>
  get<EkfStatus>("/space-weather/ekf", { _ts: Date.now() }, EKF_FAST_TIMEOUT_MS);
/** Retried EKF fetch — use on manual refresh only; avoid blocking the 60s poll. */
export const getEkfStatusWithRetry = () =>
  getWithRetry<EkfStatus>("/space-weather/ekf", { _ts: Date.now() }, EKF_FAST_TIMEOUT_MS);
export const getStormAlertStatus = () => get<StormAlertStatus>("/space-weather/storm-alerts/status");
export const getAlertIntelligence = (hours = 24) =>
  get<import("@/lib/types").AlertIntelligence>("/space-weather/alert-intelligence", {
    hours,
    _ts: Date.now(),
  });
export const getEkfAlertLog = (hours = 24) => get<EkfAlert[]>("/space-weather/ekf/alerts", { hours });
export const getEarlyWarningSnapshot = (hours = 168, evaluate = false) =>
  get<import("@/lib/earlyWarningTypes").EarlyWarningSnapshot>("/space-weather/early-warning", {
    hours,
    evaluate: evaluate ? "true" : "false",
  });

export type AdvisoryCentreAssessment = {
  advisory_id: string;
  issued_utc: string;
  issued_cat: string;
  advisory_level: "GREEN" | "YELLOW" | "ORANGE" | "RED";
  advisory_label: string;
  tracks: {
    solar_watch: { level: string; status: string; evidence: string[]; watch_active?: boolean };
    geomagnetic: {
      level: string;
      status: string;
      evidence: string[];
      observed_storm?: boolean;
      g_scale?: { code: string | null; title: string | null; note?: string };
    };
    zimbabwe_gnss: {
      level: string;
      status: string;
      evidence: string[];
      confirmed_local_impact?: boolean;
    };
  };
  separation: {
    global_geomagnetic_level: string;
    zimbabwe_gnss_level: string;
    solar_watch_level: string;
    note: string;
  };
  observations: Record<string, number | string | null | undefined>;
  stakeholders: {
    id: string;
    title: string;
    advice: string;
    focus?: string;
    sector_level?: string;
  }[];
  confidence: { label: string; rationale: string };
  statement: {
    title: string;
    reference: string;
    status_line: string;
    body: string;
    plain_text: string;
    observed_conditions?: string[];
    attribution?: string;
  };
  forecast_note?: string;
  next_review_utc?: string;
  publication?: { state: string };
  thresholds?: Record<string, unknown>;
};

export const getAdvisoryCentre = (persist = false) =>
  get<AdvisoryCentreAssessment>("/space-weather/advisory-centre", {
    persist: persist ? "true" : "false",
    _ts: Date.now(),
  });

export const getAdvisoryCentreHistory = (limit = 50, level?: string, state?: "published") =>
  get<{ items: Array<{ advisory_id: string; issued_utc: string; level: string; state: string; statement?: AdvisoryCentreAssessment["statement"]; forecast_snapshot?: { days: SolarBriefOutlookDay[]; sources: string[] } | null }> }>(
    "/space-weather/advisory-centre/history",
    { limit, ...(level ? { level } : {}), state, _ts: Date.now() },
  );

export async function postAdvisoryCentreAction(
  action: "approve" | "publish" | "withdraw",
  advisoryId: string,
  adminKey?: string,
  reviewer?: string,
) {
  const res = await fetchWithTimeout(apiUrl(`/space-weather/advisory-centre/${action}`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(KEY ? { "X-API-Key": KEY } : {}),
      ...(adminKey ? { "X-Broadcast-Admin-Key": adminKey } : {}),
    },
    body: JSON.stringify({ advisory_id: advisoryId, reviewer }),
  });
  if (!res.ok) throw new Error(`API POST /space-weather/advisory-centre/${action} → ${res.status}`);
  return res.json() as Promise<{ ok: boolean; state: string }>;
}
export const ackEkfAlert = (alertId: string) =>
  fetch(apiUrl(`/space-weather/ekf/alerts/${alertId}/ack`), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
  });

// ── Navigation News (broadcast agent) ───────────────────────────────────────────
export const getScientificUpdates = () =>
  getWithRetry<import("./types").ScientificDiscussion>("/space-weather/scientific-updates", { _ts: Date.now() }, 12_000);

export const getNavigationNews = (
  audience?: AudienceId,
  refreshNtrip = false,
  force = false,
  city?: string,
  day?: string,
) =>
  getWithRetry<NavigationNewsBundleApi>("/navigation-news", {
    _ts: Date.now(),
    ...(city ? { city } : {}),
    ...(day ? { day } : {}),
    ...(audience ? { audience } : {}),
    ...(refreshNtrip ? { refresh_ntrip: "true" } : {}),
    ...(force ? { force: "true" } : {}),
  }, 30_000);

export const getNavigationNewsSchedule = () =>
  getWithRetry<NavigationNewsScheduleApi>("/navigation-news/schedule", { _ts: Date.now() });

export const getNavigationNewsBrief = (audience: AudienceId, refreshNtrip = false, force = false) =>
  getWithRetry<NavigationNewsBriefApi>(`/navigation-news/briefs/${audience}`, {
    _ts: Date.now(),
    ...(refreshNtrip ? { refresh_ntrip: "true" } : {}),
    ...(force ? { force: "true" } : {}),
  });

export const getBroadcastRecipients = async (): Promise<BroadcastRecipient[]> => {
  const paths = ["/navigation-news/broadcast/overview", "/navigation-news/recipients", "/navigation-news/broadcast/recipients"];
  for (const path of paths) {
    try {
      if (path.endsWith("/overview")) {
        const overview = await get<NavigationBroadcastOverview>(path, { _ts: Date.now() });
        return overview.recipients;
      }
      return await get<BroadcastRecipient[]>(path, { _ts: Date.now() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (!msg.includes("404")) throw e;
    }
  }
  throw new Error(`API /navigation-news/recipients → 404 (${baseUrl()}) — restart backend with dev.ps1`);
};

export const getBroadcastOverview = () =>
  getWithRetry<NavigationBroadcastOverview>("/navigation-news/broadcast/overview", { _ts: Date.now() });

export const createBroadcastRecipient = (body: BroadcastRecipientCreate) =>
  post<BroadcastRecipient>("/navigation-news/recipients", body);

export const updateBroadcastRecipient = (
  recipientId: string,
  body: Partial<BroadcastRecipientCreate> & { active?: boolean },
) =>
  fetch(apiUrl(`/navigation-news/recipients/${recipientId}`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(KEY ? { "X-API-Key": KEY } : {}) },
    body: JSON.stringify(body),
  }).then(async (res) => {
    if (!res.ok) throw new Error(`API PATCH /navigation-news/recipients → ${res.status}`);
    return res.json() as Promise<BroadcastRecipient>;
  });

export const deleteBroadcastRecipient = (recipientId: string) =>
  fetch(apiUrl(`/navigation-news/recipients/${recipientId}`), {
    method: "DELETE",
    headers: KEY ? { "X-API-Key": KEY } : {},
  }).then((res) => {
    if (!res.ok) throw new Error(`API DELETE /navigation-news/recipients → ${res.status}`);
  });

export const getNavigationBroadcastStatus = async (): Promise<NavigationBroadcastStatus> => {
  try {
    return await getWithRetry<NavigationBroadcastStatus>("/navigation-news/broadcast/status");
  } catch (primary) {
    try {
      const overview = await getWithRetry<NavigationBroadcastOverview>("/navigation-news/broadcast/overview");
      return overview.status;
    } catch {
      throw primary;
    }
  }
};

export const getNavigationFacebookStatus = async (): Promise<NavigationFacebookStatus> => {
  const paths = [
    "/navigation-news/facebook/status",
    "/navigation-news/broadcast/facebook/status",
  ];
  let lastError = "Facebook status unavailable";
  for (const path of paths) {
    try {
      return await getWithRetry<NavigationFacebookStatus>(path);
    } catch (e) {
      lastError = e instanceof Error ? e.message : lastError;
      if (!lastError.includes("404")) throw e;
    }
  }
  throw new Error(lastError);
};

export const sendNavigationWhatsApp = async (live = false): Promise<NavigationBroadcastRunResult> => {
  const res = await fetch(
    apiUrl(`/navigation-news/broadcast/whatsapp/send?live=${live ? "true" : "false"}`),
    {
      method: "POST",
      headers: KEY ? { "X-API-Key": KEY } : {},
    },
  );
  if (!res.ok) {
    const detail = res.status === 403
      ? "Broadcast admin key required for live sends — set BROADCAST_ADMIN_KEY on the server."
      : `API POST /navigation-news/broadcast/whatsapp/send → ${res.status}`;
    throw new Error(detail);
  }
  return res.json() as Promise<NavigationBroadcastRunResult>;
};

export const runNavigationBroadcast = () =>
  fetch(apiUrl("/navigation-news/broadcast/run"), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
  }).then(async (res) => {
    if (!res.ok) throw new Error(`API POST /navigation-news/broadcast/run → ${res.status}`);
    return res.json();
  });

export const testNavigationFacebookPost = async (live = false): Promise<NavigationFacebookPostResult> => {
  const paths = [
    `/navigation-news/facebook/test-post?live=${live ? "true" : "false"}`,
    `/navigation-news/broadcast/facebook/test-post?live=${live ? "true" : "false"}`,
  ];
  let lastError = "Facebook test post failed";
  for (const path of paths) {
    const res = await fetch(apiUrl(path), {
      method: "POST",
      headers: KEY ? { "X-API-Key": KEY } : {},
    });
    if (res.ok) {
      return res.json() as Promise<NavigationFacebookPostResult>;
    }
    lastError = `API POST ${path.split("?")[0]} → ${res.status}`;
    if (res.status !== 404) break;
  }
  throw new Error(lastError);
};

// ── CORS Network ──────────────────────────────────────────────────────────────
// A live refresh_ntrip=true probe of all 25 mountpoints from a Vercel
// serverless function genuinely takes ~45s (measured) -- well over the
// default 28s fetch timeout, so it was aborting (then retrying and
// aborting again) before ever completing, leaving the dashboard stuck on
// "Probing..." with a stale 0/25 reading. Give the live-probe call enough
// room; the default (archived-status) call keeps the normal fast timeout.
const NTRIP_LIVE_PROBE_TIMEOUT_MS = 90_000;
/** Cached stations are SWR from Spider — keep this short so a hung API never stalls the UI. */
const SPIDER_STATIONS_TIMEOUT_MS = 12_000;

function refreshStationsNetwork(refreshNtrip: boolean): Promise<Station[]> {
  return dedupeGet(`cors/stations:${refreshNtrip ? "live" : "cached"}`, () =>
    getWithRetry<Station[]>(
      "/cors/stations",
      {
        _ts: Date.now(),
        ...(refreshNtrip ? { refresh_ntrip: "true" } : {}),
      },
      refreshNtrip ? NTRIP_LIVE_PROBE_TIMEOUT_MS : SPIDER_STATIONS_TIMEOUT_MS,
    )
      .then((rows) => {
        if (Array.isArray(rows) && rows.length > 0) {
          const published = publishStations(rows);
          const snapshot = published.length ? published : rows;
          // Spider or NTRIP/archive counts as a successful live fetch.
          if (stationsAreLiveAuthoritative(snapshot)) {
            lastStationsNetworkAt = Date.now();
          }
          return Array.isArray(published) && published.length > 0 ? published : rows;
        }
        // An empty live response must clear the last in-memory snapshot. Old
        // station rows are more dangerous than an explicit unavailable state.
        purgeStaleStationsCache();
        return rows;
      })
      .catch((err) => {
        // Keep last live Spider/NTRIP snapshot on transient network failure.
        const cached = peekStations();
        if (cached.length > 0 && stationsAreLiveAuthoritative(cached)) {
          return cached;
        }
        purgeStaleStationsCache();
        throw err;
      }),
  );
}

/**
 * Instant in-memory Spider/NTRIP snapshot when available; network refresh stays
 * in the background. Never seeds from localStorage catalog greens/reds.
 */
export const getStations = (refreshNtrip = false) => {
  // Drop leftover localStorage catalog snapshots from older deploys (once per tab).
  if (typeof window !== "undefined" && !(window as Window & { __zgiisStationsPurged?: boolean }).__zgiisStationsPurged) {
    purgeStaleStationsCache();
    (window as Window & { __zgiisStationsPurged?: boolean }).__zgiisStationsPurged = true;
  }
  const cached = peekStations();
  const recentlyFetched = Date.now() - lastStationsNetworkAt < LIVE_REFRESH_MIN_MS;
  if (!refreshNtrip && cached.length > 0 && stationsAreLiveAuthoritative(cached)) {
    if (recentlyFetched) return Promise.resolve(cached);
    const pending = refreshStationsNetwork(false);
    void pending;
    return Promise.resolve(cached);
  }
  return refreshStationsNetwork(refreshNtrip);
};
export const getStation = (code: string) => get<Station>(`/cors/stations/${code}`);
export const getCorsHealth = () => get<CorsHealth>("/cors/health");
export const getRoverClients = (refresh = false) =>
  get<RoverClientsSnapshot>("/cors/rover-clients", {
    ...(refresh ? { refresh: "true" } : {}),
    _ts: Date.now(),
  });
export const getStationStatusLog = () => get<StationStatusLogStatus>("/cors/status/log");
export const getStationStatusEvents = (hours = 168, station?: string, event_type?: string) =>
  get<StationStatusEvent[]>("/cors/status/events", { hours, station, event_type });
export const getStationUptime = (hours = 168, station?: string) =>
  get<StationUptimeRow[]>("/cors/status/uptime", { hours, station });
export const getStationUptimeTimeline = (
  hours = 168,
  station?: string,
  bucket_minutes?: number,
) =>
  get<StationUptimeTimelinePoint[]>("/cors/status/timeline", {
    hours,
    station,
    bucket_minutes,
  });
export const getStationActivity = (
  hours = 168,
  station?: string,
  bucket_minutes?: number,
) =>
  get<StationActivityBoard>("/cors/status/activity", {
    hours,
    station,
    bucket_minutes,
  }, ANALYSIS_TIMEOUT_MS);

export const getStationUptimeAnalysis = (
  hours = 168,
  station?: string,
  bucket_minutes?: number,
) =>
  get<StationUptimeAnalysis>("/cors/status/analysis", {
    hours,
    station,
    bucket_minutes,
  }, ANALYSIS_TIMEOUT_MS);

// ── Processing ────────────────────────────────────────────────────────────────
function appendProcessingOptions(fd: FormData, opts?: ProcessingOptions) {
  if (!opts) return;
  if (opts.elevationMin !== undefined) fd.append("elevation_min", String(opts.elevationMin));
  if (opts.ippHeight !== undefined) fd.append("ipp_height", String(opts.ippHeight));
  if (opts.dcbFolder !== undefined) fd.append("dcb_folder", opts.dcbFolder);
  if (opts.stations !== undefined) fd.append("stations", opts.stations.join(","));
  if (opts.kpCsv !== undefined) fd.append("kp_csv", opts.kpCsv);
}

export async function uploadCmn(file: File, opts?: ProcessingOptions): Promise<ProcessingSession> {
  const fd = new FormData();
  fd.append("file", file);
  appendProcessingOptions(fd, opts);
  const res = await fetch(apiUrl("/processing/cmn"), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function uploadRinex(obs: File[], nav: File[], opts?: ProcessingOptions): Promise<ProcessingSession> {
  const fd = new FormData();
  obs.forEach((f) => fd.append("obs", f));
  nav.forEach((f) => fd.append("nav", f));
  appendProcessingOptions(fd, opts);
  const path = "/processing/rinex";
  const res = await fetchWithTimeout(apiUrl(path), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
    body: fd,
  }, 120_000);
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      const j = JSON.parse(text) as { detail?: string | { msg?: string }[] };
      if (typeof j.detail === "string") msg = j.detail;
      else if (Array.isArray(j.detail)) msg = j.detail.map((d) => d.msg ?? String(d)).join("; ");
    } catch {
      /* use raw text */
    }
    throw new Error(msg || `API ${path} -> ${res.status}`);
  }
  return res.json();
}

export async function convertRinex(files: File[], config: RinexConvertConfig): Promise<Blob> {
  const fd = new FormData();
  files.forEach((f) => fd.append("files", f));
  fd.append("config", JSON.stringify(config));
  const res = await fetchWithTimeout(apiUrl("/processing/rinex-convert"), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
    body: fd,
  }, 120_000);
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      const j = JSON.parse(text) as { detail?: string | { msg?: string }[] };
      if (typeof j.detail === "string") msg = j.detail;
      else if (Array.isArray(j.detail)) msg = j.detail.map((d) => d.msg ?? String(d)).join("; ");
    } catch {
      /* use raw text */
    }
    throw new Error(msg || `RINEX convert failed (${res.status})`);
  }
  return res.blob();
}

export type RinexArchiveStatus = {
  archive_root: string | null;
  archive_exists: boolean;
  url_template_configured: boolean;
  brdc_nav: boolean;
  message: string | null;
  stations?: Array<{ code: string; name: string; mountpoint: string }>;
};

export type RinexArchiveAvailability = {
  ok: boolean;
  message: string | null;
  archive_configured: boolean;
  url_configured: boolean;
  brdc_nav_available: boolean;
  coverage_pct?: number;
  period_days?: number;
  station_rows?: Array<{
    code: string;
    name: string;
    mountpoint: string;
    days_available: number;
    days_requested: number;
    obs_files: number;
    availability_pct: number;
  }>;
  files?: unknown[];
};

export const getRinexArchiveStatus = () => get<RinexArchiveStatus>("/processing/rinex-archive/status", undefined, 30_000);

export const getRinexArchiveAvailability = (opts: {
  stations: string[];
  start: string;
  end: string;
  includeNav?: boolean;
}) =>
  get<RinexArchiveAvailability>("/processing/rinex-archive/availability", {
    stations: opts.stations.join(","),
    start: opts.start,
    end: opts.end,
    include_nav: opts.includeNav === false ? "false" : "true",
  }, 30_000);

export async function downloadRinexArchive(body: {
  stations: string[];
  start: string;
  end: string;
  include_nav?: boolean;
  include_brdc_nav?: boolean;
}): Promise<Blob> {
  const res = await fetchWithTimeout(
    apiUrl("/processing/rinex-archive/download"),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(KEY ? { "X-API-Key": KEY } : {}),
      },
      body: JSON.stringify({
        stations: body.stations,
        start: body.start,
        end: body.end,
        include_nav: body.include_nav ?? true,
        include_brdc_nav: body.include_brdc_nav ?? true,
      }),
    },
    180_000,
  );
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      const j = JSON.parse(text) as { detail?: string };
      if (typeof j.detail === "string") msg = j.detail;
    } catch {
      /* raw */
    }
    throw new Error(msg || `RINEX download failed (${res.status})`);
  }
  return res.blob();
}

export const getSessionStatus = (id: string) => get<ProcessingSession>(`/processing/${id}/status`);

export const getSessionSummary = (id: string, mode: "daily" | "monthly" | "yearly" = "daily") =>
  get<TecSummaryRow[]>(`/processing/${id}/summary`, { mode });

export const getSessionHourly = (id: string) => get<TecHourlyRow[]>(`/processing/${id}/hourly`);

export const getSessionTecPlot = (id: string, raw = false) =>
  get<TecPlotSeries>(`/processing/${id}/tec-plot`, { raw: raw ? 1 : 0 });

export const getSessionBias = (id: string) => get<BiasRow[]>(`/processing/${id}/bias`);

export async function downloadSessionRaw(id: string): Promise<Blob> {
  const res = await fetch(apiUrl(`/processing/${id}/raw`), {
    headers: KEY ? { "X-API-Key": KEY } : {},
  });
  if (!res.ok) throw new Error(`API /processing/${id}/raw → ${res.status}`);
  return res.blob();
}

// ── TEC Analysis ──────────────────────────────────────────────────────────────
export interface ComparisonDriverRow {
  time: string;
  source: string;
  [field: string]: number | string | null | undefined;
}
export interface ComparisonDriversResponse {
  start: string;
  end: string;
  rows: ComparisonDriverRow[];
  notes: string[];
  source_url?: string;
}
export const getComparisonDrivers = (start: string, end: string) =>
  get<ComparisonDriversResponse>("/tec/comparison-drivers", { start, end }, ANALYSIS_TIMEOUT_MS);

export const getArchiveMeta = () => get<ArchiveMeta>("/tec/archive-meta", undefined, ANALYSIS_TIMEOUT_MS);
export const getTimeSeries = (params?: { station?: string; start?: string; end?: string; limit?: number }) =>
  get<TecObservation[]>("/tec/time-series", params, ANALYSIS_TIMEOUT_MS);
export const getDiurnal = (station?: string) => get<DiurnalPoint[]>("/tec/diurnal", { station }, ANALYSIS_TIMEOUT_MS);
export const getSeasonal = (station?: string) => get<SeasonalRow[]>("/tec/seasonal", { station }, ANALYSIS_TIMEOUT_MS);
export const getSolarCycle = (station?: string) => get<SolarCycleRow[]>("/tec/solar-cycle", { station }, ANALYSIS_TIMEOUT_MS);
export const getAnomalies = (threshold_pct = 95, station?: string) =>
  get<AnomalyDay[]>("/tec/anomalies", { threshold_pct, station }, ANALYSIS_TIMEOUT_MS);
export const getAnomalyAnalysis = (threshold_pct = 95, station?: string) =>
  get<AnomalyAnalysisResponse>("/tec/anomaly-analysis", { threshold_pct, station }, ANALYSIS_TIMEOUT_MS);
function rejectArchiveHeatmap(payload: TecHeatmapResponse): TecHeatmapResponse {
  const hasArchiveSource = (payload.stations ?? []).some((s) =>
    /processed_archive/i.test(s.source ?? ""),
  );
  const archiveQuality = payload.data_quality === "processed_archive";
  if (!archiveQuality && !hasArchiveSource) return payload;
  return {
    ...payload,
    available: false,
    stations: [],
    heat_points: [],
    grid: null,
    tec_min: null,
    tec_max: null,
    station_count: 0,
    data_quality: "none",
    message:
      "Live TEC heat map ignores processed RINEX/CMN archive values. Waiting for live NTRIP VTEC.",
  };
}

export const getTecHeatmap = async (hours = 0.05, refreshNtrip = false) => {
  // The API keeps each connected station's last caster visit (~30 min) and
  // interpolates only sites with no sample. The hours param is not a 3-minute cap.
  const liveHours = Math.min(Math.max(hours, 0.02), 0.05);
  const payload = await get<TecHeatmapResponse>(
    "/tec/heatmap",
    {
      hours: liveHours,
      _ts: Date.now(),
      ...(refreshNtrip ? { refresh_ntrip: "true" } : {}),
    },
    // Dashboard must not hold a connection for 45s waiting on NTRIP/SQLite.
    refreshNtrip ? TEC_HEATMAP_TIMEOUT_MS : TEC_HEATMAP_FAST_TIMEOUT_MS,
  );
  return rejectArchiveHeatmap(payload);
};

/** DLR 1h Global TEC forecast PNG (same asset the FastAPI proxy serves). */
export const DLR_GLOBAL_TEC_FORECAST_PNG =
  "https://data.impc.dlr.de/tec-forecast/" +
  "DLR_GNSS_GCG_L4_VTEC-FC-1H-NTCM-SCM_FC_GLOBAL/latest/" +
  "DLR_GNSS_GCG_L4_VTEC-FC-1H-NTCM-SCM_FC_GLOBAL_latest_I.png";

/** Object URL / direct URL for DLR's latest 1h global TEC forecast.
 * Prefer the FastAPI no-store proxy; if the API is busy (NTRIP/SQLite), fall
 * back to the DLR URL with a cache-buster so the Global TEC tab still renders.
 * Caller must revoke blob: object URLs.
 */
export async function fetchGlobalTecForecastObjectUrl(): Promise<string> {
  const bust = String(Date.now());
  const url = new URL(apiUrl("/tec/global-forecast-image"));
  url.searchParams.set("t", bust);
  try {
    const res = await fetchWithTimeout(
      url.toString(),
      {
        cache: "no-store",
        headers: KEY ? { "X-API-Key": KEY } : {},
      },
      12_000,
    );
    if (!res.ok) {
      throw new Error(`Global TEC forecast failed (${res.status})`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    // <img> can load the DLR URL directly without CORS; keeps the layer usable
    // when localhost:8000 is saturated by live NTRIP ingest.
    return `${DLR_GLOBAL_TEC_FORECAST_PNG}?t=${bust}`;
  }
}

/** Sample DLR Global TEC at each CORS site.
 * latestOnly returns the current map sample and skips the observation-table scan.
 */
export const getGlobalVtecByStation = (hours = 6, latestOnly = false) =>
  get<GlobalTecByStationResponse>(
    "/tec/global-vtec-by-station",
    { hours, ...(latestOnly ? { latest_only: "true" } : {}), _ts: Date.now() },
    latestOnly ? 25_000 : Math.max(FETCH_TIMEOUT_MS, 55_000),
  );

export const getOmniAnalysis = (start: string, end: string, station?: string) =>
  get<OmniAnalysisResponse>("/tec/omni-analysis", { start, end, station, _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);
export const getCelestrakAnalysis = (start: string, end: string, station?: string) =>
  get<CelestrakAnalysisResponse>("/tec/celestrak-analysis", { start, end, station, _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);
export const getIonoResponseFigures = (days = 180, includeRmse = true) =>
  dedupeGet(`iono-response-figures:${days}:${includeRmse}`, () => getWithRetry<IonoResponseFigures>(
    "/tec/iono-response-figures",
    { days, rmse: includeRmse ? 1 : 0, _ts: Date.now() },
    ANALYSIS_TIMEOUT_MS,
  ));

export const getReceiverBias = (days = 120) =>
  get<ReceiverBiasResponse>("/tec/receiver-bias", { days, _ts: Date.now() }, 30_000);

export const getTecGradients = () =>
  dedupeGet("tec/gradients", () =>
    getWithRetry<TecGradientMapsResponse>("/tec/gradients", { _ts: Date.now() }, 60_000));

const IONO_PAIR_FRESH_MS = 90_000;
let ionoPairMemory: { at: number; data: IonoVtecPairResponse } | null = null;

export function peekIonoVtecPair(): IonoVtecPairResponse | null {
  if (!ionoPairMemory) return null;
  if (Date.now() - ionoPairMemory.at > IONO_PAIR_FRESH_MS) return null;
  return ionoPairMemory.data;
}

export function getIonoVtecPair(force = false): Promise<IonoVtecPairResponse> {
  if (!force) {
    const cached = peekIonoVtecPair();
    if (cached) return Promise.resolve(cached);
  }
  // Cold builds wait up to ~18s server-side for the first real grids.
  return dedupeGet("tec/vtec-compare", () =>
    getWithRetry<IonoVtecPairResponse>("/tec/vtec-compare", { _ts: Date.now() }, 35_000).then((data) => {
      ionoPairMemory = { at: Date.now(), data };
      return data;
    }));
}

export const getGoesXrayArchive = (start: string, end: string) =>
  dedupeGet(`goes-xray-archive:${start}:${end}`, () =>
    get<GoesXrayTimelinePoint[]>("/space-weather/goes-xray-archive", { start, end }, 90_000),
  );

export const getGoesProtonArchive = (start: string, end: string) =>
  dedupeGet(`goes-proton-archive:${start}:${end}`, () =>
    get<{ t: string; flux: number }[]>("/space-weather/goes-proton-archive", { start, end }, 90_000),
  );

export const getGfzKpAnalysis = (start: string, end: string, station?: string, includeVtec = true) =>
  get<GfzKpAnalysisResponse>("/tec/gfz-kp-analysis", { start, end, station, include_vtec: includeVtec ? undefined : "false", _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);

export const getPlanetaryAp = (start: string, end: string) =>
  dedupeGet(`planetary-ap:${start}:${end}`, () => get<{
    series: Partial<Record<"celestrak" | "gfz" | "kyoto", Record<string, number>>>;
    live: { date: string; value: number; intervals: number } | null;
    unavailable: string[];
  }>("/tec/planetary-ap", { start, end }, 45_000));

export const getDstComparison = (start: string, end: string) =>
  dedupeGet(`dst-comparison:${start}:${end}`, () => get<{
    series: Partial<Record<"omni" | "kyoto", Record<string, number>>>;
    unavailable: string[];
  }>("/tec/dst-comparison", { start, end }, 45_000));
export const getWdcKyotoAnalysis = (start: string, end: string, station?: string) =>
  get<WdcKyotoAnalysisResponse>("/tec/wdc-kyoto-analysis", { start, end, station, _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);
export const getTrigNet = () =>
  trignetCache.load(() => get<TrigNetResponse>("/tec/trignet", { _ts: Date.now() }, 30_000));

export const getIntermagnetLatest = () =>
  get<IntermagnetLatestResponse>("/tec/intermagnet-latest", { _ts: Date.now() }, 25_000);

export async function getIntermagnetAnalysis(
  start: string,
  end: string,
  observatory: string,
  station?: string,
): Promise<IntermagnetAnalysisResponse> {
  const dayMs = 24 * 60 * 60 * 1000;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs < startMs ||
    endMs - startMs > 400 * dayMs
  ) {
    return get<IntermagnetAnalysisResponse>(
      "/tec/intermagnet-analysis",
      { start, end, observatory, station, _ts: Date.now() },
      ANALYSIS_TIMEOUT_MS,
    );
  }

  const ranges: { start: string; end: string }[] = [];
  for (let cursor = startMs; cursor <= endMs;) {
    const chunkEnd = Math.min(cursor + 30 * dayMs, endMs);
    ranges.push({
      start: new Date(cursor).toISOString().slice(0, 10),
      end: new Date(chunkEnd).toISOString().slice(0, 10),
    });
    cursor = chunkEnd + dayMs;
  }
  const results = await Promise.all(ranges.map(range =>
    get<IntermagnetAnalysisResponse>(
      "/tec/intermagnet-analysis",
      { ...range, observatory, station, _ts: Date.now() },
      ANALYSIS_TIMEOUT_MS,
    ),
  ));
  if (results.length === 1) return results[0];

  const series = results.flatMap(result => result.series).sort((a, b) => a.date.localeCompare(b.date));
  const storms = results.flatMap(result => result.storms).sort((a, b) => a.date.localeCompare(b.date));
  const meanFor = (isStorm: boolean) => {
    const values = series
      .filter(row => row.storm_flag === isStorm)
      .flatMap(row => row.mean_vtec == null ? [] : [row.mean_vtec]);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const maxOf = (values: (number | null | undefined)[]) => {
    const valid = values.filter((value): value is number => value != null && Number.isFinite(value));
    return valid.length ? Math.max(...valid) : null;
  };
  const fetchedAt = results.map(result => result.fetched_at)
    .filter((value): value is string => value != null)
    .sort();
  return {
    ...results[0],
    start_date: series[0]?.date ?? null,
    end_date: series[series.length - 1]?.date ?? null,
    days: series.length,
    storm_days: storms.length,
    max_dbdt: maxOf(series.map(row => row.max_dbdt)),
    max_range_h: maxOf(series.map(row => row.range_h)),
    max_gic_est_a: maxOf(series.map(row => row.gic_est_a)),
    mean_vtec_storm: meanFor(true),
    mean_vtec_quiet: meanFor(false),
    series,
    storms,
    fetched_at: fetchedAt[fetchedAt.length - 1] ?? null,
  };
}
export const getDidbaseIonosonde = (station: string, year?: number) =>
  get<DidbaseIonosondeResponse>("/tec/ionosonde-didbase", { station, year, _ts: Date.now() }, 30_000);
export const getGuviOn2 = (start?: string, end?: string) =>
  get<GuviOn2Response>("/tec/guvi-on2", { start, end, _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);

export const getGuviOn2Map = (day: string) =>
  dedupeGet(`guvi-on2-map:${day}`, () =>
    get<{ date: string | null; image_url: string | null }>("/space-weather/guvi-on2-map", { day }, 45_000),
  );
export const getCosmic2Analysis = (start: string, end: string) =>
  get<Cosmic2AnalysisResponse>("/tec/cosmic2-analysis", { start, end, _ts: Date.now() }, ANALYSIS_TIMEOUT_MS);
export const getPrn = (params?: {
  constellation?: string;
  station?: string;
  hours?: number;
  elev_min?: number;
}) => get<PrnRow[]>("/tec/prn", params);

export type PrnExplorerParams = {
  constellation?: string;
  station?: string;
  start?: string;
  end?: string;
  hours?: number;
  elev_min?: number;
  prns?: string;
  limit?: number;
};

export const getPrnExplorer = (params?: PrnExplorerParams) =>
  get<PrnExplorerResponse>("/tec/prn/explorer", params, 60_000);

export const getPrnConstellations = () =>
  get<PrnConstellationPayload>("/theory/prn-constellations");

// ── Live ──────────────────────────────────────────────────────────────────────
export const getLiveVtec = (
  hours = 2,
  station?: string,
  timeoutMs = FETCH_TIMEOUT_MS,
  limit = 2500,
) =>
  get<LiveObservation[]>(
    "/live/vtec",
    { hours, station, limit, _ts: Date.now() },
    timeoutMs,
  );
export const getTecMethodComparison = (
  hours = 6,
  station?: string,
  limit = 1500,
  timeoutMs = 45_000,
) =>
  dedupeGet(
    `live/tec-method-comparison:${hours}:${station ?? ""}:${limit}`,
    () =>
      get<TecMethodComparisonResponse>(
        "/live/tec-method-comparison",
        { hours, station, limit, _ts: Date.now() },
        timeoutMs,
      ),
  );
export const getTecMethodPeriods = (day?: string | null, timeoutMs = 30_000) =>
  get<{
    day: string;
    timezone: string;
    logged_days: string[];
    note?: string;
    periods: Array<{
      id: string;
      label: string;
      hours_local: string;
      station_hours: number;
      gopi: number | null;
      gg: number | null;
      global: number | null;
      gg_minus_gopi: number | null;
      gopi_minus_global: number | null;
      gg_minus_global: number | null;
      method_pairs: number;
      gopi_global_pairs: number;
      gg_global_pairs: number;
    }>;
  }>(
    "/live/tec-method-periods",
    { ...(day ? { day } : {}), _ts: Date.now() },
    timeoutMs,
  );
export type CorsConnectedNow = {
  online: number;
  offline: number;
  total: number;
  mean_vtec: number | null;
};

/** Memory-cached station count. Must stay fast enough for the two top cards. */
export const getCorsConnected = () =>
  get<CorsConnectedNow>("/cors/connected", { _ts: Date.now() }, 8_000);

/** 15-minute Gopi consensus only. Does not wait for the station history bins. */
export const getLiveStationReadings = () =>
  dedupeGet("live/vtec-by-station:latest", () =>
    getWithRetry<LiveStationVtecSeries[]>(
      "/live/vtec-by-station",
      { latest_only: "true", hours: 0.5, resample_minutes: 2, _ts: Date.now() },
      30_000,
    ),
  );

export const getLiveVtecByStation = (
  hours = 6,
  resampleMinutes = 2,
  timeoutMs?: number,
  day?: string | null,
  stationCodes?: string[],
) =>
  dedupeGet(`live/vtec-by-station:${hours}:${resampleMinutes}:${day ?? ""}:${timeoutMs ?? "default"}:${stationCodes?.join(",") ?? ""}`, () => get<LiveStationVtecSeries[]>(
    "/live/vtec-by-station",
    { hours, resample_minutes: resampleMinutes, ...(day ? { day } : {}), ...(stationCodes ? { stations: stationCodes.join(",") } : {}), _ts: Date.now() },
    // Cold SQL bins can take 20–60s under concurrent map/lab load; keep headroom.
    timeoutMs ??
      (hours >= 24
        ? 90_000
        : hours >= 12
          ? 60_000
          : hours >= 6
            ? 45_000
            : Math.max(FETCH_TIMEOUT_MS, 25_000)),
  ));
export const getZimbabweScientificPlots = (
  hours = 24,
  resampleMinutes = 15,
  timeoutMs = 90_000,
  day?: string | null,
  archiveOnly = false,
) =>
  getWithRetry<ZimbabweScientificPlotsResponse>(
    "/live/zimbabwe-scientific-plots",
    {
      hours,
      resample_minutes: resampleMinutes,
      ...(day ? { day } : {}),
      ...(archiveOnly ? { archive_only: 1 } : {}),
      _ts: Date.now(),
    },
    timeoutMs,
  );
export const getNorthSouthTecResearch = (
  hours = 24,
  resampleMinutes = 15,
  timeoutMs = 90_000,
) =>
  getWithRetry<NorthSouthTecResearchResponse>(
    "/live/north-south-tec-research",
    { hours, resample_minutes: resampleMinutes, _ts: Date.now() },
    timeoutMs,
  );
export const getLiveStations = () => get<StationLiveStatus[]>("/live/stations");
export const getKyotoIndices = (params:Record<string,string|number>) =>
  dedupeGet(`kyoto:${JSON.stringify(params)}`,()=>get<import("./kyotoIndices").KyotoResponse>("/space-weather/geomagnetic-indices",params,90_000));
export const getKyotoVtecComparison = (params:Record<string,string|number>) =>
  get<{points:{time:string;vtec:number;stations:number;observations:number}[];catalog:{code:string;region:string}[]}>("/space-weather/geomagnetic-vtec",params,55_000);
export const getTecClimatology = (params: Record<string,string|number>) =>
  getWithRetry<import("./tecClimatology").TecClimatology>("/live/tec-climatology", params, 120_000);
export async function getDayNightTec(): Promise<import("./dayNightTec").DayNightTec> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await get<import("./dayNightTec").DayNightTec>("/live/day-night-tec", { _ts: Date.now() }, 120_000);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/→\s*(401|403|404|405|410)\b/.test(msg)) throw err;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not load day–night TEC");
}
export const getLivePipelineStatus = () => get<LivePipelineStatus>("/live/pipeline-status");
export const getLiveVtecHealth = () =>
  get<LiveVtecHealth>("/live/vtec-health", { _ts: Date.now() });
export const getNtripStatus = (refresh = false, listen_sec = 4) =>
  getWithRetry<NtripProbeResponse>("/live/ntrip-status", {
    _ts: Date.now(),
    ...(refresh ? { refresh: "true" } : {}),
    listen_sec,
  });
export async function runNtripProbe(listen_sec = 6) {
  const url = new URL(apiUrl("/live/ntrip-probe"));
  url.searchParams.set("listen_sec", String(listen_sec));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch(url.toString(), {
      method: "POST",
      signal: controller.signal,
      headers: KEY ? { "X-API-Key": KEY } : {},
    });
    if (!res.ok) throw new Error(`API /live/ntrip-probe → ${res.status}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ── Forecast ──────────────────────────────────────────────────────────────────
export const getForecastStatus = () => get<ForecastStatus>("/forecast/status");
export const getCnnGruTrainStatus = () => get<CnnGruTrainStatus>("/forecast/train/status");
export const trainCnnGruModel = () => post<{ status: string }>("/forecast/train", {});
export const getStatisticalForecast = (horizon_days = 30) =>
  get<ForecastPoint[]>("/forecast/statistical", { horizon_days });
export const getCnnGruForecast = () => get<ForecastPoint[]>("/forecast/cnn-gru");

// ── Theory ────────────────────────────────────────────────────────────────────
export const getVtecTheory = () => get<VtecTheoryPayload>("/theory/vtec");
export const getGeomagneticTheory = () => get<GeomagneticTheoryPayload>("/theory/geomagnetic");
export const getUnderstandingTec = async (): Promise<UnderstandingTecPayload> => {
  try {
    return await get<UnderstandingTecPayload>("/theory/understanding-tec", undefined, 4_000);
  } catch {
    const res = await fetch("/data/understanding-tec.json", { cache: "force-cache" });
    if (!res.ok) {
      throw new Error(
        "Could not load Understanding TEC — run dev.ps1 to restart the FastAPI backend on port 8000.",
      );
    }
    return res.json();
  }
};

// ── Chat ──────────────────────────────────────────────────────────────────────
export const sendChat = (
  messages: ChatMessage[],
  station?: string,
  mode: "public" | "operational" | "research" = "operational",
) =>
  post<ChatResponse>("/chat", { messages, station, mode });

export const getScientificAiPolicy = () =>
  get<import("@/lib/types").ScientificAiPolicy>("/chat/scientific-policy");

export type SpaceWeatherGraph = "wind" | "bz" | "pressure" | "dst" | "xray";
export type SpaceWeatherAnalysis =
  | { kind: "graph"; hours: 0.25 | 0.5 | 1 | 3 | 6 | 12 | 24 | 72 | 168; metric: SpaceWeatherGraph }
  | { kind: "stations"; hours: 1 | 24 | 168; first: string; second: string };

type SpaceWeatherAnswer = { reply: string; evidence: string[]; generated: boolean; generated_at?: string };

export type SpaceWeatherResearchTopic = SpaceWeatherGraph | "stations";

export const getSpaceWeatherReferences = (topic: SpaceWeatherResearchTopic) =>
  get<{
    status: "verified" | "no_verified_matches" | "unavailable";
    references: { doi: string; title: string; year: number | null; journal: string | null; authors: string[]; url: string }[];
  }>("/chat/space-weather/references", { topic }, 15_000);

export async function askSpaceWeather(question: string, analysis?: SpaceWeatherAnalysis): Promise<SpaceWeatherAnswer> {
  const path = "/chat/space-weather";
  const response = await fetchWithTimeout(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(KEY ? { "X-API-Key": KEY } : {}) },
    body: JSON.stringify({ question, analysis }),
  }, 50_000);
  if (response.status === 503) {
    return get<SpaceWeatherAnswer>(path, analysis ? { analysis: JSON.stringify(analysis) } : undefined, 22_000);
  }
  if (!response.ok) throw new Error(`API POST ${path} → ${response.status}`);
  return response.json();
}

// ── GIC Monitor ───────────────────────────────────────────────────────────────
export const getGicNetwork = () => getWithRetry<GicNetwork>("/gic/network", { _ts: Date.now() });
export const getGicStatus = () => get<GicStatusResponse>("/gic/status", { _ts: Date.now() });
export const getGicSeries = (station_id: string, hours = 24, resample?: string) =>
  get<GicSeriesResponse>("/gic/series", { station_id, hours, resample, _ts: Date.now() });
export const getGicReport = (station_id: string, period: GicReportPeriod) =>
  get<GicReport>("/gic/report", { station_id, period, _ts: Date.now() });
export const getGicLiveModel = (hours = 24) =>
  get<GicLiveModel>("/gic/live-model", { hours, _ts: Date.now() });

export async function uploadGicFile(file: File, stationId: string, loggerTimezone?: string, calibrationId?: string): Promise<GicUploadResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("station_id", stationId);
  if (loggerTimezone) fd.append("logger_timezone", loggerTimezone);
  if (calibrationId) fd.append("calibration_id", calibrationId);
  const res = await fetch(apiUrl("/gic/upload"), {
    method: "POST",
    headers: KEY ? { "X-API-Key": KEY } : {},
    body: fd,
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      const j = JSON.parse(text) as { detail?: string };
      if (typeof j.detail === "string") msg = j.detail;
    } catch {
      /* use raw text */
    }
    throw new Error(msg || `GIC upload failed (${res.status})`);
  }
  return res.json();
}

export async function downloadGicReportCsv(station_id: string, period: GicReportPeriod): Promise<Blob> {
  const url = new URL(apiUrl("/gic/report"));
  url.searchParams.set("station_id", station_id);
  url.searchParams.set("period", period);
  url.searchParams.set("format", "csv");
  const res = await fetchWithTimeout(url.toString(), { headers: KEY ? { "X-API-Key": KEY } : {} });
  if (!res.ok) throw new Error(`API /gic/report → ${res.status}`);
  return res.blob();
}
