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

export type HourlyScience = {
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
  regional_tec: { region: string; mean: number | null; min: number | null; max: number | null; stations: number; previous_day_mean: number | null }[];
  local: { roti_station_count?: number; roti_max?: number | null; gradient_max?: number | null };
  sources: Record<string, string>;
  rules_version: string;
  period_start: string;
  period_end: string;
  next_review: string;
};
