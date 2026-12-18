import type { SolarBriefOutlookDay } from "./api";

export type HourlyMetric = {
  label: string;
  unit: string;
  source: string;
  impact: string;
  latest: number | null;
  time: string | null;
  min: number | null;
  max: number | null;
  first: number | null;
  mean: number | null;
  median: number | null;
  stddev: number | null;
  previous: number | null;
  six_hour_mean: number | null;
  daily_mean: number | null;
  change: number | null;
  percent: number | null;
  age_minutes: number | null;
  count: number;
  span_minutes: number;
  trend: string;
  quality: string;
  threshold: number;
};

type FlareWindow = {
  counts: Record<string, number>;
  largest: { class: string; time: string; region: number | null } | null;
};

export type SolarGalleryImage = {
  key: string;
  title: string;
  url: string;
  fallback_url?: string | null;
  credit?: string | null;
  image_time?: string | null;
  caption_public?: string;
  caption_engineer?: string;
};

export type SeriesPoint = { t: string; v: number };

export type FigurePlanItem = {
  section_id: string;
  audience: string;
  claim_key: string;
  figure_type: "solar_image" | "line_chart" | "tec_map" | string;
  image_key: string | null;
  series_keys: string[];
  caption_public: string;
  caption_engineer: string;
  source: string;
  observed_at: string | null;
};

export type PublicImpactCard = {
  title: string;
  body: string;
  kicker?: string;
  accent?: string;
  icon?: "survey" | "agriculture" | "power" | "aviation" | "mobile" | "construction" | "telecom";
};

export type PublicArticleSection = {
  id: string;
  title: string;
  paragraphs: string[];
  cards?: PublicImpactCard[];
};

export type PublicArticle = {
  brand: string;
  tagline: string;
  headline: string;
  kicker: string;
  welcome: string;
  sections: PublicArticleSection[];
  did_you_know: { id: string; title: string; body: string };
  arrival_times: { title: string; duration: string; note: string }[];
  highlights: {
    solar_wind_speed_km_s: number | null;
    solar_wind_speed_km_h: number | null;
    density_cm3: number | null;
    bt_nT: number | null;
    bz_nT: number | null;
    bz_direction: string;
    dst_nT: number | null;
    kp: number | null;
    vtec_tecu: number | null;
    gps_l1_delay_m: number | null;
  };
  published_cat: string;
  window_cat: string;
  next_update_cat: string;
  reading_minutes: number;
  word_count: number;
  footer: string;
  live_url: string;
};

export type EngineerArticle = {
  headline: string;
  summary: string[];
  sections: { title: string; observations: string[]; interpretation: string; coverage: string }[];
  metrics: Record<string, HourlyMetric>;
  bz: HourlyScience["bz"];
  solar: HourlyScience["solar"];
  regional_tec: HourlyScience["regional_tec"];
  forecast: SolarBriefOutlookDay[];
  kp_next: { time: string; value: number }[];
  local: HourlyScience["local"];
  notes: string[];
  window_cat: string;
  gps_l1_delay_m: number | null;
};

type NewsArea = {
  count: number; mean: number | null; matched: number; median: number | null;
  low: number | null; high: number | null; direction: number; reference?: number;
  percent?: number | null; delta?: number; hour_change?: number | null;
};

export type NewsVisual =
  | { type: "image"; url: string; alt: string; time?: string | null; caption: string; credit: string }
  | {
      type: "station_tec" | "cors_network";
      points: { code: string; name: string; lat: number; lon: number; value: number | null; percent: number | null }[];
      unit?: string; time?: string | null; caption: string; credit: string;
    };

export type NewsStory = {
  id: string; key: string; template: string; category: string; categories: string[];
  severity: number; status: "open" | "resolved" | "superseded" | "closed" | "live";
  headline: string; preview: string; body: string[]; sources: string[]; visual: NewsVisual | null;
  /** What happened, why, what is happening now, how it affects Zimbabwe, what happens next. */
  sections?: { key: "what" | "why" | "now" | "affects" | "next"; title: string; text: string }[];
  reading_minutes: number; analysis_url: string; links: { label: string; url: string }[];
  published_at: string; updated_at: string; version: number; parent_id: string | null;
  updates: { at: string; note: string }[];
};

export type NewsTodayItem = {
  key: string; label: string; status: string; detail: string | null; tone: "ok" | "watch" | "alert" | "off";
};

export type NewsToday = {
  assessed: string | null; updated: string; items: NewsTodayItem[];
  answers: { international: string; zimbabwe: string; meaning: string };
};

export type NewsOutlook = {
  updated: string;
  verified_international: {
    source: string; status: string;
    days: { date: string; max_kp: number; level: string; issued_utc: string; confidence: string;
      probabilities: Record<string, number> }[];
  };
  current_zimbabwe: { status: string; assessed: string | null; deviation: number | null; matched: number; total: number };
  conditional_local: { statements: string[]; status: string; basis: string };
  zimbabwe_forecast: { available: boolean; status: string; note: string };
};

export type HourlyScience = {
  news_today?: NewsToday;
  news_outlook?: NewsOutlook;
  news_candidates?: NewsStory[];
  public_news?: {
    national: NewsArea; regions: Record<string, NewsArea>; total: number;
    provinces?: Record<string, NewsArea>;
    kp: number | null; kp_time: string | null; assessed: string; latest: string | null;
    recent_storm: string | null; lesson: string; window: number;
    event: { key: string; kind: string; storm: number; direction: number; area: string | null; first: string };
    weekly: Array<{ date: string } & Record<string, number | string | null>>;
  };
  headline: string;
  summary: string[];
  sections: { title: string; observations: string[]; interpretation: string; coverage: string }[];
  metrics: Record<string, HourlyMetric>;
  bz: {
    southward_percent: number | null;
    longest_southward_minutes: number | null;
    below_5_minutes: number | null;
    below_10_minutes: number | null;
    north_to_south: number;
    south_to_north: number;
    last_transition: string | null;
  };
  solar: {
    active_regions: number | null;
    regions: { number: number; magnetic_class: string | null; limb: boolean }[];
    region_issue: string | null;
    flare_issue: string | null;
    aia193: { url: string; image_time?: string | null; title: string } | null;
    hour_flares: FlareWindow | null;
    daily_flares: FlareWindow | null;
    flux_level: string | null;
    r_level: string | null;
    m_percent: number | null;
    x_percent: number | null;
    earth_directed_cme: boolean | null;
    coronal_stream: boolean | null;
    stream_polarity: string | null;
  };
  forecast: SolarBriefOutlookDay[];
  kp_next: { time: string; value: number }[];
  regional_tec: { region: string; mean: number | null; min: number | null; max: number | null; stations: number; previous_day_mean: number | null; reference_stations?: number; matched_current_mean?: number | null }[];
  station_tec?: {
    mean: number | null;
    stations: number;
    latest_observed_at: string | null;
    freshness_minutes: number | null;
    regions_reporting: string[];
    reference_stations: number;
    matched_current_mean: number | null;
    previous_day_mean: number | null;
  };
  local: { roti_station_count?: number; roti_max?: number | null; gradient_max?: number | null; station_tec_feed_available?: boolean };
  sources: Record<string, string>;
  rules_version: string;
  period_start: string;
  period_end: string;
  next_review: string;
  solar_gallery?: SolarGalleryImage[];
  series?: Record<string, SeriesPoint[]>;
  figure_plan?: FigurePlanItem[];
  public_article?: PublicArticle;
  engineer_article?: EngineerArticle;
  did_you_know?: { id: string; title: string; body: string };
  whatsapp_public_detailed?: string;
  whatsapp_public_short?: string;
  whatsapp_flash?: string;
  whatsapp_engineer?: string;
  video_narration?: string;
  video_minutes?: number;
  publish_slots_cat?: string[];
  remote_media?: { soho_lasco: null; stereo: null; note: string };
};
