import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import type {
  SpaceWeatherReport,
  SpaceWeatherReportDiurnalCard,
  SpaceWeatherReportParameter,
} from "./types";

function fmt(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  return value.toFixed(digits);
}

function param(report: SpaceWeatherReport, matcher: RegExp): SpaceWeatherReportParameter | null {
  return report.parameters.find((row) => matcher.test(row.name)) ?? null;
}

export function analyzeReportOverview(report: SpaceWeatherReport): ChartAnalysisBlock {
  const kp = param(report, /kp/i);
  const dst = param(report, /dst/i);
  const tec = param(report, /tec/i);
  const wind = param(report, /wind|vsw|solar/i);
  const period = report.period_label || report.period;

  return {
    lead: `This ${period.toLowerCase()} bulletin is ZINGSA’s evidence-led reading of archived Sun–Earth indicators for Zimbabwe. The overview states what the records support; it is not a forecast and not a substitute for local GNSS or power measurements.`,
    bullets: [
      report.executive_summary?.trim()
        ? `Bulletin overview: ${report.executive_summary.trim()}`
        : "No executive summary text was returned for this period — regenerate the report once the archive finishes loading.",
      `Impact label: ${report.impact.label} · risk note: ${report.impact.risk || "not stated"}.`,
      kp || dst || tec
        ? `Latest archived indicators in this window — Kp ${fmt(kp?.current)}, Dst ${fmt(dst?.current, 0)} nT, TEC ${fmt(tec?.current)} TECU${wind ? `, solar wind ${fmt(wind.current, 0)} km/s` : ""}.`
        : "Parameter tiles are still empty for this window.",
      `Archive coverage: ${report.sample_count.toLocaleString()} records from ${report.window_start.slice(0, 16).replace("T", " ")} to ${report.window_end.slice(0, 16).replace("T", " ")} UTC.`,
      "Zimbabwe impact: treat this overview as the starting brief. Confirm any GNSS, HF or power concern with the diurnal TEC cards, Kp/Dst charts, CORS uptime, and live Space Weather panels for the same UTC window.",
    ],
  };
}

export function analyzeReportDiurnal(cards: SpaceWeatherReportDiurnalCard[]): ChartAnalysisBlock {
  if (!cards.length) {
    return {
      lead: "Morning, noon and night TEC cards compare network-mean TEC in CAT with quiet-day climatology.",
      bullets: ["No diurnal TEC cards are available for this report window."],
    };
  }
  const outliers = cards.filter((card) => card.status !== "normal" && card.status !== "quiet");
  return {
    lead: "These cards show Zimbabwe network-mean TEC for morning, noon and night (CAT), compared with the quiet-day expected band used on Live Space Weather. Colour follows the same severity palette as the live metric cards.",
    bullets: [
      ...cards.map((card) =>
        card.value == null
          ? `${card.label}: unavailable (${card.sample_count} samples).`
          : `${card.label}: ${card.value.toFixed(1)} TECU · ${card.status_label} · expected quiet band ${card.expected_low.toFixed(0)}–${card.expected_high.toFixed(0)} TECU (${card.sample_count} samples).`,
      ),
      outliers.length
        ? `${outliers.length} diurnal window${outliers.length === 1 ? "" : "s"} sit outside the quiet band — check Kp/Dst timing before calling a storm-driven TEC change.`
        : "All plotted diurnal windows sit inside or near the quiet-day band in this report.",
      "Zimbabwe impact: a noon TEC excursion matters for daytime GNSS delay; a night-time spike with scintillation risk matters more for RTK and aviation users after sunset.",
    ],
  };
}

export function analyzeReportIndicators(parameters: SpaceWeatherReportParameter[]): ChartAnalysisBlock {
  if (!parameters.length) {
    return {
      lead: "Latest archived measurements summarise the end-of-window state for each indicator.",
      bullets: ["No indicator tiles are available for this report."],
    };
  }
  return {
    lead: "These tiles show the latest archived value in the report window for each space-weather indicator — not the period maximum. Use them with the charts below to see whether the latest point sits in a quiet, active or storm-like regime.",
    bullets: [
      ...parameters.slice(0, 8).map((row) =>
        row.current == null
          ? `${row.name}: unavailable · ${row.interpretation}`
          : `${row.name}: ${row.current.toFixed(1)}${row.unit ? ` ${row.unit}` : ""} (${row.trend}) · ${row.interpretation}`,
      ),
      parameters.length > 8 ? `Plus ${parameters.length - 8} further indicator tile${parameters.length - 8 === 1 ? "" : "s"} in the grid.` : "",
      "Zimbabwe impact: Kp/Dst set the geomagnetic context; TEC and scintillation set the local GNSS context. Do not declare a national outage from a single tile alone.",
    ].filter(Boolean),
  };
}

export function analyzeReportSection(
  section: { id: string; title: string; paragraphs: string[] },
  report: SpaceWeatherReport,
): ChartAnalysisBlock {
  const body = section.paragraphs.map((paragraph) => paragraph.trim()).filter(Boolean);
  return {
    lead: `Native AI reading of the “${section.title}” section in this ${report.period} bulletin. The text below is grounded in the generated assessment for Zimbabwe; change the report period and regenerate to refresh it.`,
    bullets: [
      ...(body.length ? body : ["This section has no paragraphs in the current generated bulletin."]),
      `Window ${report.window_start.slice(0, 16).replace("T", " ")}–${report.window_end.slice(0, 16).replace("T", " ")} UTC · impact ${report.impact.label}.`,
      section.id === "methods"
        ? "Methods text explains how the bulletin was assembled. It does not by itself prove an operational impact over Zimbabwe."
        : "Zimbabwe impact: cross-check this narrative against the Kp, Dst and TEC charts and against CORS station uptime before issuing user guidance.",
    ],
  };
}

export function analyzeReportChart(
  kind: "kp" | "dst" | "tec",
  labels: string[],
  values: (number | null)[],
  periodLabel: string,
): ChartAnalysisBlock {
  const pairs = labels
    .map((label, index) => ({ t: label, v: values[index] }))
    .filter((point): point is { t: string; v: number } => point.v != null && Number.isFinite(point.v));
  const latest = pairs.at(-1) ?? null;
  const peak = pairs.reduce<(typeof pairs)[number] | null>(
    (best, point) => (!best || point.v > best.v ? point : best),
    null,
  );
  const trough = pairs.reduce<(typeof pairs)[number] | null>(
    (best, point) => (!best || point.v < best.v ? point : best),
    null,
  );

  if (kind === "kp") {
    return {
      lead: `Kp chart for this ${periodLabel.toLowerCase()}. Planetary Kp (0–9) summarises mid-latitude geomagnetic disturbance. G1 storm wording begins near Kp 5.`,
      bullets: [
        pairs.length
          ? `Window has ${pairs.length} Kp samples${latest ? `; latest ${latest.v.toFixed(2)} at ${latest.t}` : ""}${peak ? `; peak ${peak.v.toFixed(2)} at ${peak.t}` : ""}.`
          : "No Kp samples are plotted in this report chart.",
        peak && peak.v >= 5
          ? "Peak Kp reached storm level. Confirm Dst and Zimbabwe TEC before writing a local impact line."
          : "Peak Kp stays below the G1 storm threshold in this chart.",
        "Zimbabwe impact: elevated Kp is a cue to inspect CORS TEC and S4. High-latitude G-scale wording can overstate surface impact near 20°S.",
      ],
    };
  }

  if (kind === "dst") {
    return {
      lead: `Dst chart for this ${periodLabel.toLowerCase()}. Dst tracks the ring-current depression in nanotesla. About −50 nT marks a weak storm; near −100 nT is a clear main phase.`,
      bullets: [
        pairs.length
          ? `Window has ${pairs.length} Dst samples${latest ? `; latest ${Math.round(latest.v)} nT at ${latest.t}` : ""}${trough ? `; most negative ${Math.round(trough.v)} nT at ${trough.t}` : ""}.`
          : "No Dst samples are plotted in this report chart.",
        trough && trough.v <= -50
          ? "Dst crossed the −50 nT storm threshold. Pair the timing with Kp and with Zimbabwe TEC."
          : "Dst stays above the −50 nT storm threshold in this chart.",
        "Zimbabwe impact: a Dst main phase can lift or suppress TEC hours after solar-wind/Bz forcing — check the TEC chart in the same bulletin.",
      ],
    };
  }

  return {
    lead: `TEC chart for this ${periodLabel.toLowerCase()}. Network-mean vertical TEC over Zimbabwe CORS stations, in TECU. Daytime rises are often quiet EUV behaviour; storm-time changes need Kp/Dst support.`,
    bullets: [
      pairs.length
        ? `Window has ${pairs.length} TEC samples${latest ? `; latest ${latest.v.toFixed(1)} TECU at ${latest.t}` : ""}${peak ? `; peak ${peak.v.toFixed(1)} TECU at ${peak.t}` : ""}.`
        : "No TEC samples are plotted in this report chart.",
      "Zimbabwe impact: TEC sets GNSS ionospheric delay context for phones, survey and aviation users. Rapid changes and scintillation matter more than a high, steady daytime value alone.",
    ],
  };
}
