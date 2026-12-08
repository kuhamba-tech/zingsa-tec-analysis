import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type { LiveStationVtecSeries, ZimbabweScientificPlotsResponse } from "./types";
import { ZIMBABWE_LAT_BANDS } from "./zimbabweLatBands";

function peakHour(hours: number[], values: (number | null)[]): { hour: number; value: number } | null {
  let best: { hour: number; value: number } | null = null;
  hours.forEach((hour, index) => {
    const value = values[index];
    if (value == null || !Number.isFinite(value)) return;
    if (!best || value > best.value) best = { hour, value };
  });
  return best;
}

export function analyzeDiurnalLatBands(
  diurnal: NonNullable<ZimbabweScientificPlotsResponse["diurnal_latband"]> | null | undefined,
  selectedDay: string | null,
): ChartAnalysisBlock {
  if (!diurnal || diurnal.sample_count === 0) {
    return {
      lead: "Northern, central and southern Zimbabwe diurnal VTEC from live CORS stations. Median curves with IQR ribbons show the ordinary daytime rise and night-time fall.",
      bullets: ["No live VTEC samples are available yet for the latitudinal diurnal bands."],
    };
  }
  const bandSeries = (id: string) => {
    if (id === "northern") return diurnal.northern;
    if (id === "central") return diurnal.central;
    return diurnal.southern;
  };
  const peaks = ZIMBABWE_LAT_BANDS.map((band) => {
    const peak = peakHour(diurnal.hours, bandSeries(band.id).p50);
    return peak
      ? `${band.label} peaks near ${String(peak.hour).padStart(2, "0")} UT at ${peak.value.toFixed(1)} TECU`
      : null;
  }).filter(Boolean);
  const highest = ZIMBABWE_LAT_BANDS
    .map((band) => {
      const peak = peakHour(diurnal.hours, bandSeries(band.id).p50);
      return peak ? { label: band.label, value: peak.value } : null;
    })
    .filter((row): row is { label: string; value: number } => row != null)
    .sort((a, b) => b.value - a.value)[0];

  return {
    lead: "This graph shows median diurnal VTEC for northern, central and southern Zimbabwe with interquartile ribbons. GPS-TEC here is measured network data, not RBF or IRI model output.",
    bullets: [
      selectedDay
        ? `Day filter: ${selectedDay} UTC.`
        : "Showing the latest live window across the three latitude bands.",
      `${diurnal.sample_count.toLocaleString()} samples underpin these curves.`,
      ...(peaks as string[]),
      highest
        ? `Highest daytime peak is currently in the ${highest.label.toLowerCase()} band (${highest.value.toFixed(1)} TECU).`
        : "No daytime peak can be named yet.",
      "Zimbabwe impact: a coherent rise across all three bands is large-scale EUV/diurnal behaviour. A single-band spike or storm-day departure still needs Kp, Dst and southward Bz for attribution.",
    ],
  };
}

export function analyzeSeasonalDiurnal(
  seasonal: NonNullable<ZimbabweScientificPlotsResponse["seasonal"]> | null | undefined,
): ChartAnalysisBlock {
  const seasons = seasonal?.seasons ?? [];
  if (!seasons.length) {
    return {
      lead: "Seasonal diurnal TEC panels compare equinox and solstice windows from the CMN hourly archive.",
      bullets: ["No seasonal archive curves are available yet."],
    };
  }
  const available = seasons.filter((season) => season.available);
  const peaks = available.map((season) => {
    const peak = peakHour(season.hours, season.p50);
    return peak
      ? `${season.label}: peak ${peak.value.toFixed(1)} TECU near ${String(peak.hour).padStart(2, "0")} UT (${season.sample_count.toLocaleString()} samples)`
      : `${season.label}: available but no finite peak yet`;
  });
  return {
    lead: "These four panels show median GPS-TEC by UT hour within ±15 days of each equinox and solstice. A seasonal change in the daytime peak is the EUV climate of the solar cycle — not by itself a geomagnetic storm.",
    bullets: [
      `${available.length} of ${seasons.length} seasonal windows have measured curves.`,
      ...peaks,
      seasonal?.uncertainty ? `Uncertainty: ${seasonal.uncertainty}` : "",
      "Zimbabwe impact: use these panels for seasonal expectation. A storm sentence on a given day still needs Kp, Dst and southward Bz together with the live TEC trace.",
    ].filter(Boolean),
  };
}

export function analyzeModipTransect(
  transect: NonNullable<ZimbabweScientificPlotsResponse["modip_transect"]> | null | undefined,
): ChartAnalysisBlock {
  const points = transect?.points ?? [];
  if (!points.length) {
    return {
      lead: "TEC versus approximate geomagnetic latitude (MODIP) along Zimbabwe’s north–south CORS transect.",
      bullets: ["No live stations are available yet for the MODIP transect."],
    };
  }
  const sorted = [...points].sort((a, b) => b.vtec_mean - a.vtec_mean);
  const top = sorted[0];
  const bottom = sorted[sorted.length - 1];
  return {
    lead: "Station-mean live VTEC versus approximate MODIP (geographic latitude − 5° Africa offset). Whiskers are per-station IQR. This is a spatial snapshot of Zimbabwe’s ionosphere, not a time series.",
    bullets: [
      `${points.length} stations on the transect.`,
      top
        ? `Highest mean: ${top.station.toUpperCase()} ${top.vtec_mean.toFixed(1)} TECU.`
        : "Highest-mean station cannot be named yet.",
      bottom
        ? `Lowest mean: ${bottom.station.toUpperCase()} ${bottom.vtec_mean.toFixed(1)} TECU.`
        : "",
      transect?.regression
        ? `Linear fit slope ${transect.regression.slope_tecu_per_deg} TECU/° (R²=${transect.regression.r2}).`
        : "No linear fit is available for this snapshot.",
      "Zimbabwe impact: a steep north–south gradient can raise differential GNSS error between survey sites even when planetary Kp is moderate.",
    ].filter(Boolean),
  };
}

export function analyzeQuietDisturbed(
  qd: NonNullable<ZimbabweScientificPlotsResponse["quiet_disturbed"]> | null | undefined,
): ChartAnalysisBlock {
  if (!qd?.available) {
    return {
      lead: "Quiet versus disturbed diurnal TEC composites compare geomagnetically calm and active hours using NOAA Kp.",
      bullets: ["Need overlapping live VTEC and Kp to build quiet/disturbed composites."],
    };
  }
  const quietPeak = peakHour(qd.hours, qd.quiet.p50);
  const disturbedPeak = peakHour(qd.hours, qd.disturbed.p50);
  const delta =
    quietPeak && disturbedPeak ? disturbedPeak.value - quietPeak.value : null;
  return {
    lead: `Composite diurnal VTEC when nearest NOAA Kp is quiet (Kp < ${qd.kp_threshold ?? 3}) versus disturbed (Kp ≥ ${qd.kp_threshold ?? 3}). The gap between the curves is the local storm departure, not the ordinary noon rise.`,
    bullets: [
      quietPeak
        ? `Quiet composite peak ${quietPeak.value.toFixed(1)} TECU near ${String(quietPeak.hour).padStart(2, "0")} UT.`
        : "Quiet composite has no finite peak yet.",
      disturbedPeak
        ? `Disturbed composite peak ${disturbedPeak.value.toFixed(1)} TECU near ${String(disturbedPeak.hour).padStart(2, "0")} UT.`
        : "Disturbed composite has no finite peak yet.",
      delta != null
        ? `Peak difference (disturbed − quiet) ≈ ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} TECU.`
        : "",
      qd.uncertainty ? `Uncertainty: ${qd.uncertainty}` : "",
      "Zimbabwe impact: when the disturbed curve lifts above quiet across afternoon/evening hours, expect GNSS delay and possible scintillation risk on the CORS network.",
    ].filter(Boolean),
  };
}

export function analyzeLiveMultiDayTec(rows: LiveStationVtecSeries[] | null): ChartAnalysisBlock {
  if (!rows?.length) {
    return {
      lead: "Live multi-day CORS VTEC for Zimbabwe stations. Each coloured series is a station median in successive time bins.",
      bullets: ["No live station VTEC series are loaded yet."],
    };
  }
  const usable = rows.filter((row) => row.points.some((point) => point.vtec_tecu > 0));
  const latestValues = usable
    .map((row) => {
      const last = [...row.points].reverse().find((point) => point.vtec_tecu > 0);
      return last ? { station: row.station, value: last.vtec_tecu, time: last.time } : null;
    })
    .filter((row): row is { station: string; value: number; time: string } => row != null)
    .sort((a, b) => b.value - a.value);
  const top = latestValues[0];
  return {
    lead: "This graph shows measured Zimbabwe CORS VTEC across recent days. It is the live ionospheric context for GNSS users — not a geomagnetic index and not a model forecast.",
    bullets: [
      `${usable.length} stations contribute positive VTEC samples in this window.`,
      top
        ? `Highest latest reading: ${top.station.toUpperCase()} ${top.value.toFixed(1)} TECU at ${top.time.slice(0, 16).replace("T", " ")} UTC.`
        : "No latest station reading can be named yet.",
      "Zimbabwe impact: sustained multi-station rises often track daytime EUV; sudden network-wide jumps should be checked against Kp/Dst and S4 before calling a storm effect.",
    ],
  };
}

export function analyzeNorthSouthSection(
  title: string,
  detail: string,
  facts: string[],
): ChartAnalysisBlock {
  return {
    lead: `${title}. ${detail}`,
    bullets: [
      ...facts.filter(Boolean),
      "Zimbabwe impact: north–south TEC structure and gradients matter for differential GNSS and for interpreting whether a local TEC change is geographic or storm-driven.",
    ],
  };
}

export function analyzeTecMethodGuide(): ChartAnalysisBlock {
  return {
    lead: "This teaching panel explains what TEC is, how to classify STEC/VTEC and calibration stages, and how GOPI/Seemala differs from Gg = Cesaroni for Zimbabwe CORS processing.",
    bullets: [
      "Name the quantity before comparing methods — mixing STEC with VTEC invents false storms.",
      "GOPI/Seemala and Gg=Cesaroni share the dual-frequency pipeline but differ in bias handling and mapping details.",
      "Zimbabwe impact: method choice changes absolute TEC level more than storm timing. Use one consistent method when writing operational TEC guidance.",
    ],
  };
}
