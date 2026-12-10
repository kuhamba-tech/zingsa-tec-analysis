import type { ChartAnalysisBlock } from "./multiSourceChartAnalysis";
import {
  crossRelateF107ToOtherGraphs,
  crossRelateGnssToOtherGraphs,
  crossRelateKpDstToSolarDrivers,
  crossRelateSolarWindToOtherGraphs,
  crossRelateVtecToOtherGraphs,
  type CrossGraphSnapshot,
} from "./dashboardChartAnalysis";
import { KP_BEAT, DST_BEAT, TEC_BEAT, WIND_BEAT, ZIMBABWE_TRANSLATION, CYCLE_25_SCALE } from "./scientistBulletin";
import type {
  SpaceWeatherReport,
  SpaceWeatherReportDiurnalCard,
  SpaceWeatherReportParameter,
} from "./types";

export type ReportGraphKind =
  | "kp"
  | "dst"
  | "tec"
  | "wind"
  | "f107"
  | "s4"
  | "gnss_risk"
  | "stations_online";

type Sample = { index: number; t: string; v: number };

type GraphSpec = {
  kind: ReportGraphKind;
  title: string;
  unit: string;
  digits: number;
  series: (number | null)[] | undefined;
};

function fmt(value: number | null | undefined, digits = 1, unit = ""): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  return `${value.toFixed(digits)}${unit}`;
}

function param(report: SpaceWeatherReport, matcher: RegExp): SpaceWeatherReportParameter | null {
  return report.parameters.find((row) => matcher.test(row.name)) ?? null;
}

function samples(labels: string[], values: (number | null)[] | undefined): Sample[] {
  if (!values?.length) return [];
  return labels
    .map((label, index) => ({ index, t: label, v: values[index] }))
    .filter((point): point is Sample => point.v != null && Number.isFinite(point.v));
}

function mean(points: Sample[]): number | null {
  if (!points.length) return null;
  return points.reduce((sum, point) => sum + point.v, 0) / points.length;
}

function peakOf(points: Sample[]): Sample | null {
  return points.reduce<Sample | null>((best, point) => (!best || point.v > best.v ? point : best), null);
}

function troughOf(points: Sample[]): Sample | null {
  return points.reduce<Sample | null>((best, point) => (!best || point.v < best.v ? point : best), null);
}

function latestOf(points: Sample[]): Sample | null {
  return points.at(-1) ?? null;
}

function valueAt(values: (number | null)[] | undefined, index: number): number | null {
  const value = values?.[index];
  return value != null && Number.isFinite(value) ? value : null;
}

function windowLabel(report: SpaceWeatherReport): string {
  const start = report.window_start.slice(0, 16).replace("T", " ");
  const end = report.window_end.slice(0, 16).replace("T", " ");
  return `${report.period_label || report.period} · ${start} to ${end} UTC`;
}

function graphsOf(report: SpaceWeatherReport): GraphSpec[] {
  const charts = report.charts;
  return [
    { kind: "wind", title: "Solar wind speed", unit: "km/s", digits: 0, series: charts.wind },
    { kind: "f107", title: "Solar flux F10.7", unit: "sfu", digits: 1, series: charts.f107 },
    { kind: "kp", title: "Kp index", unit: "", digits: 2, series: charts.kp },
    { kind: "dst", title: "Dst index", unit: "nT", digits: 0, series: charts.dst },
    { kind: "tec", title: "Network-mean TEC", unit: "TECU", digits: 1, series: charts.tec },
    { kind: "s4", title: "Scintillation S4", unit: "", digits: 3, series: charts.s4 },
    { kind: "gnss_risk", title: "GNSS risk score", unit: "", digits: 1, series: charts.gnss_risk },
    { kind: "stations_online", title: "CORS stations online", unit: "", digits: 0, series: charts.stations_online },
  ];
}

function companionLine(report: SpaceWeatherReport, index: number, skip: ReportGraphKind): string {
  return graphsOf(report)
    .filter((graph) => graph.kind !== skip)
    .map((graph) => {
      const value = valueAt(graph.series, index);
      const unit = graph.unit ? ` ${graph.unit}` : "";
      return `${graph.title} ${fmt(value, graph.digits, unit)}`;
    })
    .join("; ");
}

export function reportCrossSnapshot(report: SpaceWeatherReport): CrossGraphSnapshot {
  const labels = report.charts.labels ?? [];
  const kp = samples(labels, report.charts.kp);
  const dst = samples(labels, report.charts.dst);
  const wind = samples(labels, report.charts.wind);
  const tec = samples(labels, report.charts.tec);
  const s4 = samples(labels, report.charts.s4);
  const f107 = samples(labels, report.charts.f107);
  return {
    peakKp: peakOf(kp)?.v ?? null,
    troughDst: troughOf(dst)?.v ?? null,
    windPeakKms: peakOf(wind)?.v ?? null,
    windLatestKms: latestOf(wind)?.v ?? null,
    tecPeakTecu: peakOf(tec)?.v ?? null,
    s4Peak: peakOf(s4)?.v ?? null,
    f107LatestSfu: latestOf(f107)?.v ?? null,
    bzMinNtt: null,
    bzLatestNtt: null,
  };
}

function coverageLine(report: SpaceWeatherReport): string {
  const present = graphsOf(report)
    .filter((graph) => samples(report.charts.labels ?? [], graph.series).length)
    .map((graph) => graph.title);
  const missing = graphsOf(report)
    .filter((graph) => !samples(report.charts.labels ?? [], graph.series).length)
    .map((graph) => graph.title);
  return [
    present.length ? `Graphs with samples in this period: ${present.join(", ")}.` : "No graph series have samples in this period.",
    missing.length ? `Graphs without samples, left as gaps rather than filled: ${missing.join(", ")}.` : "Every archived report graph has at least one sample in this period.",
    "IMF Bz is not part of the report archive, so coupling is not inferred from the plotted graphs.",
  ].join(" ");
}

function timingLine(
  leftName: string,
  left: Sample | null,
  rightName: string,
  right: Sample | null,
): string | null {
  if (!left || !right) return null;
  const gap = Math.abs(left.index - right.index);
  return `${leftName} at ${left.t} and ${rightName} at ${right.t} are ${gap} plotted sample${gap === 1 ? "" : "s"} apart in this period. ${
    gap <= 1
      ? "They fall on the same or neighbouring plotted records, so the timing is consistent with a shared interval."
      : "They are separated on the plotted record, so they should not be written as one simultaneous peak without reading the samples between them."
  }`;
}

export function buildReportCrossReference(report: SpaceWeatherReport): {
  lead: string;
  paragraphs: string[];
  graphReadings: { kind: ReportGraphKind; title: string; analysis: ChartAnalysisBlock }[];
} {
  const labels = report.charts.labels ?? [];
  const period = windowLabel(report);
  const kp = samples(labels, report.charts.kp);
  const dst = samples(labels, report.charts.dst);
  const wind = samples(labels, report.charts.wind);
  const tec = samples(labels, report.charts.tec);
  const s4 = samples(labels, report.charts.s4);
  const snapshot = reportCrossSnapshot(report);

  const paragraphs: string[] = [
    `Cross-reference for ${period}. The report compares every graph in this specified period, using the same chain as Analysis and Space Weather News: solar-wind speed and F10.7, then Kp and Dst, then Zimbabwe TEC and S4, then GNSS risk and CORS availability.`,
    coverageLine(report),
  ];

  const kpPeak = peakOf(kp);
  const dstTrough = troughOf(dst);
  const windPeak = peakOf(wind);
  const tecPeak = peakOf(tec);
  const tecLow = troughOf(tec);
  const s4Peak = peakOf(s4);

  if (kpPeak) {
    paragraphs.push(
      `Highest Kp in this period is ${kpPeak.v.toFixed(2)} at ${kpPeak.t} (${kpPeak.v >= 5 ? "G1 storm threshold or above" : kpPeak.v >= 4 ? "active, below G1" : "below the active band"}). At that plotted record: ${companionLine(report, kpPeak.index, "kp")}.`,
    );
  }
  if (dstTrough) {
    paragraphs.push(
      `Most negative Dst in this period is ${dstTrough.v.toFixed(0)} nT at ${dstTrough.t} (${dstTrough.v <= -50 ? "at or below the −50 nT storm marker" : "above the −50 nT storm marker"}). At that plotted record: ${companionLine(report, dstTrough.index, "dst")}.`,
    );
  }
  if (windPeak) {
    paragraphs.push(
      `Fastest solar wind in this period is ${windPeak.v.toFixed(0)} km/s at ${windPeak.t}${windPeak.v >= 500 ? ", at or above the 500 km/s fast-stream line" : ", below the 500 km/s fast-stream line"}. At that plotted record: ${companionLine(report, windPeak.index, "wind")}. Speed alone does not establish coupling without Bz.`,
    );
  }
  if (tecPeak) {
    paragraphs.push(
      `Highest network-mean TEC in this period is ${tecPeak.v.toFixed(1)} TECU at ${tecPeak.t}${tecLow ? `; lowest is ${tecLow.v.toFixed(1)} TECU at ${tecLow.t}` : ""}. At the TEC peak: ${companionLine(report, tecPeak.index, "tec")}.`,
    );
  }
  if (s4Peak) {
    paragraphs.push(
      `Highest S4 in this period is ${s4Peak.v.toFixed(3)} at ${s4Peak.t} (${s4Peak.v >= 0.5 ? "strong scintillation range" : s4Peak.v >= 0.3 ? "moderate scintillation range" : "below moderate scintillation"}). At that plotted record: ${companionLine(report, s4Peak.index, "s4")}.`,
    );
  }

  const timing = [
    timingLine("Kp peak", kpPeak, "Dst minimum", dstTrough),
    timingLine("solar-wind peak", windPeak, "Kp peak", kpPeak),
    timingLine("TEC peak", tecPeak, "Kp peak", kpPeak),
    timingLine("S4 peak", s4Peak, "TEC peak", tecPeak),
  ].filter((line): line is string => Boolean(line));
  paragraphs.push(...timing);

  if (report.diurnal_cards?.length) {
    paragraphs.push(
      `Diurnal TEC cards for this same period: ${report.diurnal_cards
        .map((card) =>
          card.value == null
            ? `${card.label} unavailable`
            : `${card.label} ${card.value.toFixed(1)} TECU (${card.status_label}; quiet band ${card.expected_low.toFixed(0)}–${card.expected_high.toFixed(0)} TECU)`,
        )
        .join("; ")}. Compare any card outside the quiet band with the Kp, Dst, wind and S4 graphs above before attributing the departure to a storm.`,
    );
  }

  paragraphs.push(
    `Planetary context from the paired graphs: peak Kp ${fmt(snapshot.peakKp, 2)}, most negative Dst ${fmt(snapshot.troughDst, 0, " nT")}, peak wind ${fmt(snapshot.windPeakKms, 0, " km/s")}, peak TEC ${fmt(snapshot.tecPeakTecu, 1, " TECU")}, peak S4 ${fmt(snapshot.s4Peak, 3)}.`,
  );
  paragraphs.push(
    "A Zimbabwe GNSS statement for this period needs the local TEC or S4 graph to change with the geomagnetic graphs. Correlation between graphs is not causation. Missing values stay unavailable.",
  );

  return {
    lead: `Detailed cross-reference of all report graphs for ${period}.`,
    paragraphs,
    graphReadings: graphsOf(report)
      .filter((graph) => (graph.series?.length ?? 0) > 0 || graph.kind === "kp" || graph.kind === "dst" || graph.kind === "tec")
      .map((graph) => ({
        kind: graph.kind,
        title: graph.title,
        analysis: analyzeReportChart(graph.kind, labels, graph.series ?? [], report.period_label || report.period, report),
      })),
  };
}

export function analyzeReportOverview(report: SpaceWeatherReport): ChartAnalysisBlock {
  const kp = param(report, /kp/i);
  const dst = param(report, /dst/i);
  const tec = param(report, /tec/i);
  const wind = param(report, /wind|vsw|solar/i);
  const period = report.period_label || report.period;
  const cross = buildReportCrossReference(report);

  return {
    lead: `This ${period.toLowerCase()} bulletin is ZINGSA’s evidence-led reading of archived Sun–Earth indicators for Zimbabwe. The overview states what the records support; it is not a forecast and not a substitute for local GNSS or power measurements.`,
    insights: cross.paragraphs.slice(0, 6),
    bullets: [
      report.executive_summary?.trim()
        ? `Bulletin overview: ${report.executive_summary.trim()}`
        : "No executive summary text was returned for this period — regenerate the report once the archive finishes loading.",
      `Impact label: ${report.impact.label} · risk note: ${report.impact.risk || "not stated"}.`,
      kp || dst || tec
        ? `Latest archived indicators in this window — Kp ${fmt(kp?.current)}, Dst ${fmt(dst?.current, 0)} nT, TEC ${fmt(tec?.current)} TECU${wind ? `, solar wind ${fmt(wind.current, 0)} km/s` : ""}.`
        : "Parameter tiles are still empty for this window.",
      `Archive coverage: ${report.sample_count.toLocaleString()} records from ${report.window_start.slice(0, 16).replace("T", " ")} to ${report.window_end.slice(0, 16).replace("T", " ")} UTC.`,
      "Zimbabwe impact: treat this overview as the starting brief. Confirm any GNSS, HF or power concern with the diurnal TEC cards, the period graphs, CORS uptime, and live Space Weather panels for the same UTC window.",
    ],
  };
}

export function analyzeReportDiurnal(cards: SpaceWeatherReportDiurnalCard[], report?: SpaceWeatherReport): ChartAnalysisBlock {
  if (!cards.length) {
    return {
      lead: "Morning, noon and night TEC cards compare network-mean TEC in CAT with quiet-day climatology.",
      bullets: ["No diurnal TEC cards are available for this report window."],
    };
  }
  const outliers = cards.filter((card) => card.status !== "normal" && card.status !== "quiet" && card.status !== "within_expected");
  const snapshot = report ? reportCrossSnapshot(report) : null;
  return {
    lead: "These cards show Zimbabwe network-mean TEC for morning, noon and night (CAT), compared with the quiet-day expected band used on Live Space Weather. Colour follows the same severity palette as the live metric cards.",
    insights: snapshot
      ? [
          `Cross-read against this period: peak Kp ${fmt(snapshot.peakKp, 2)}, most negative Dst ${fmt(snapshot.troughDst, 0, " nT")}, peak solar wind ${fmt(snapshot.windPeakKms, 0, " km/s")}, peak TEC ${fmt(snapshot.tecPeakTecu, 1, " TECU")}, peak S4 ${fmt(snapshot.s4Peak, 3)}.`,
          outliers.length
            ? "One or more diurnal means sit outside the quiet band. That departure is compared with the geomagnetic and scintillation graphs in this same period before any storm attribution."
            : "The diurnal means sit inside or near the quiet-day band. Short-lived TEC or S4 peaks on the period graphs can still exist inside a quiet mean.",
          "IMF Bz is not archived with this report, so a diurnal departure is not assigned to southward coupling from these cards alone.",
        ]
      : undefined,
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

export function analyzeReportIndicators(parameters: SpaceWeatherReportParameter[], report?: SpaceWeatherReport): ChartAnalysisBlock {
  if (!parameters.length) {
    return {
      lead: "Latest archived measurements summarise the end-of-window state for each indicator.",
      bullets: ["No indicator tiles are available for this report."],
    };
  }
  const snapshot = report ? reportCrossSnapshot(report) : null;
  return {
    lead: "These tiles show the latest archived value in the report window for each space-weather indicator — not the period maximum. Use them with the charts below to see whether the latest point sits in a quiet, active or storm-like regime.",
    insights: snapshot
      ? [
          `Latest tiles are the end of the period, while the graphs carry the extremes. Period peak Kp ${fmt(snapshot.peakKp, 2)}; most negative Dst ${fmt(snapshot.troughDst, 0, " nT")}; peak wind ${fmt(snapshot.windPeakKms, 0, " km/s")}; peak TEC ${fmt(snapshot.tecPeakTecu, 1, " TECU")}; peak S4 ${fmt(snapshot.s4Peak, 3)}.`,
          "Read each latest tile against the matching graph for this period. A quiet latest value can follow an earlier peak that the tile itself does not show.",
          "Cross-reference order: solar wind and F10.7, Kp and Dst, TEC and S4, then GNSS risk. IMF Bz is not on these tiles.",
        ]
      : undefined,
    bullets: [
      ...parameters.map((row) =>
        row.current == null
          ? `${row.name}: unavailable · ${row.interpretation}`
          : `${row.name}: ${row.current.toFixed(1)}${row.unit ? ` ${row.unit}` : ""} (${row.trend}) · ${row.interpretation}`,
      ),
      "Zimbabwe impact: Kp/Dst set the geomagnetic context; TEC and scintillation set the local GNSS context. Do not declare a national outage from a single tile alone.",
    ],
  };
}

export function analyzeReportSection(
  section: { id: string; title: string; paragraphs: string[] },
  report: SpaceWeatherReport,
): ChartAnalysisBlock {
  const body = section.paragraphs.map((paragraph) => paragraph.trim()).filter(Boolean);
  const cross = buildReportCrossReference(report);
  return {
    lead: `Native AI reading of the “${section.title}” section in this ${report.period} bulletin. The text below is grounded in the generated assessment for Zimbabwe; change the report period and regenerate to refresh it.`,
    insights: section.id === "cross_reference" ? cross.paragraphs : cross.paragraphs.slice(0, 4),
    bullets: [
      ...(body.length ? body : ["This section has no paragraphs in the current generated bulletin."]),
      `Window ${report.window_start.slice(0, 16).replace("T", " ")}–${report.window_end.slice(0, 16).replace("T", " ")} UTC · impact ${report.impact.label}.`,
      section.id === "methods"
        ? "Methods text explains how the bulletin was assembled. It does not by itself prove an operational impact over Zimbabwe."
        : "Zimbabwe impact: cross-check this narrative against every graph in this period — solar wind, F10.7, Kp, Dst, TEC, S4, GNSS risk and CORS availability — before issuing user guidance.",
    ],
  };
}

function seriesBullets(
  title: string,
  unit: string,
  digits: number,
  points: Sample[],
  report: SpaceWeatherReport | undefined,
  kind: ReportGraphKind,
  periodLabel: string,
): string[] {
  const latest = latestOf(points);
  const peak = peakOf(points);
  const trough = troughOf(points);
  const average = mean(points);
  const unitText = unit ? ` ${unit}` : "";
  if (!points.length) return [`No ${title} samples are plotted for this ${periodLabel.toLowerCase()}.`];
  const lines = [
    `${title} in this ${periodLabel.toLowerCase()} has ${points.length} plotted samples. Mean ${fmt(average, digits, unitText)}; lowest ${fmt(trough?.v, digits, unitText)}${trough ? ` at ${trough.t}` : ""}; highest ${fmt(peak?.v, digits, unitText)}${peak ? ` at ${peak.t}` : ""}; latest ${fmt(latest?.v, digits, unitText)}${latest ? ` at ${latest.t}` : ""}.`,
  ];
  if (report && peak) {
    lines.push(`At the highest ${title} sample (${peak.t}), the other graphs in this same period read: ${companionLine(report, peak.index, kind)}.`);
  }
  if (report && trough && peak && trough.index !== peak.index) {
    lines.push(`At the lowest ${title} sample (${trough.t}), the other graphs in this same period read: ${companionLine(report, trough.index, kind)}.`);
  }
  if (report && latest) {
    lines.push(`At the latest ${title} sample (${latest.t}), the other graphs in this same period read: ${companionLine(report, latest.index, kind)}.`);
  }
  return lines;
}

export function analyzeReportChart(
  kind: ReportGraphKind,
  labels: string[],
  values: (number | null)[],
  periodLabel: string,
  report?: SpaceWeatherReport,
): ChartAnalysisBlock {
  const points = samples(labels, values);
  const latest = latestOf(points);
  const peak = peakOf(points);
  const trough = troughOf(points);
  const snapshot = report ? reportCrossSnapshot(report) : {
    peakKp: kind === "kp" ? peak?.v ?? null : null,
    troughDst: kind === "dst" ? trough?.v ?? null : null,
    windPeakKms: kind === "wind" ? peak?.v ?? null : null,
    windLatestKms: kind === "wind" ? latest?.v ?? null : null,
    tecPeakTecu: kind === "tec" ? peak?.v ?? null : null,
    s4Peak: kind === "s4" ? peak?.v ?? null : null,
    f107LatestSfu: kind === "f107" ? latest?.v ?? null : null,
    bzMinNtt: null,
  };
  const period = periodLabel || report?.period_label || "selected period";
  const shared = report ? seriesBullets(
    kind === "kp" ? "Kp"
      : kind === "dst" ? "Dst"
        : kind === "tec" ? "TEC"
          : kind === "wind" ? "Solar-wind speed"
            : kind === "f107" ? "F10.7"
              : kind === "s4" ? "S4"
                : kind === "gnss_risk" ? "GNSS risk"
                  : "CORS stations online",
    kind === "dst" ? "nT" : kind === "tec" ? "TECU" : kind === "wind" ? "km/s" : kind === "f107" ? "sfu" : "",
    kind === "kp" ? 2 : kind === "s4" ? 3 : kind === "dst" || kind === "wind" || kind === "stations_online" ? 0 : 1,
    points,
    report,
    kind,
    period,
  ) : [];

  if (kind === "kp") {
    const stormSamples = points.filter((point) => point.v >= 5).length;
    return {
      lead: `Kp chart for this ${period.toLowerCase()} (${report ? windowLabel(report) : period}). Planetary Kp summarises geomagnetic disturbance. G1 storm wording begins near Kp 5. This graph is cross-read with Dst, solar wind, TEC and S4 in the same period.`,
      insights: [
        ...crossRelateKpDstToSolarDrivers({
          peakKp: peak ? { time: peak.index, value: peak.v } : null,
          troughDst: snapshot.troughDst != null ? { time: trough?.index ?? 0, value: snapshot.troughDst } : null,
          g1Count: stormSamples,
          activeKp4Count: points.filter((point) => point.v >= 4 && point.v < 5).length,
          windPeakKms: snapshot.windPeakKms,
          bzMinNtt: null,
        }),
        "IMF Bz is not stored on the report graphs, so this Kp reading does not claim southward coupling.",
        snapshot.tecPeakTecu != null
          ? `Paired Zimbabwe TEC peak in this period is ${snapshot.tecPeakTecu.toFixed(1)} TECU. A Kp rise is a cue to inspect that TEC graph and S4, not a local impact by itself.`
          : "Zimbabwe TEC is unavailable for pairing with this Kp graph.",
      ],
      bullets: [
        KP_BEAT,
        ...shared,
        peak
          ? `Peak Kp ${peak.v.toFixed(2)} at ${peak.t}${peak.v >= 5 ? " reached storm level. Confirm Dst and Zimbabwe TEC before writing a local impact line." : " stays below the G1 storm threshold."}`
          : "No Kp peak is available.",
        stormSamples ? `${stormSamples} plotted Kp sample${stormSamples === 1 ? "" : "s"} reached Kp 5 or higher.` : "No plotted Kp sample reached the G1 threshold.",
        latest ? `Latest Kp ${latest.v.toFixed(2)} at ${latest.t}.` : "Latest Kp is unavailable.",
        ZIMBABWE_TRANSLATION,
      ],
      sections: {
        whatHappening: peak ? `Kp ranged through a peak of ${peak.v.toFixed(2)} at ${peak.t} in this report period.` : "Kp samples are unavailable in this period.",
        whyHappening: "Kp responds after solar-wind driving and magnetic coupling. The report can pair Kp with wind, Dst, TEC and S4, but it cannot name Bz from this archive.",
        trends: latest && peak ? `Latest Kp is ${latest.v.toFixed(2)}; the period peak is ${peak.v.toFixed(2)}.` : "Trend cannot be stated without Kp samples.",
        zimbabweImpact: ZIMBABWE_TRANSLATION,
        recommendations: "Compare the Kp peak time with Dst, solar wind, TEC and S4 on the other graphs in this same report period.",
        confidence: points.length ? `${points.length} plotted Kp samples from the archived report window.` : "No Kp samples.",
      },
    };
  }

  if (kind === "dst") {
    const stormSamples = points.filter((point) => point.v <= -50).length;
    return {
      lead: `Dst chart for this ${period.toLowerCase()}. Dst tracks the ring-current depression in nanotesla. About −50 nT marks a weak storm. Cross-read Kp, solar wind, TEC and S4 in this same period.`,
      insights: [
        ...crossRelateKpDstToSolarDrivers({
          peakKp: snapshot.peakKp != null ? { time: peak?.index ?? 0, value: snapshot.peakKp } : null,
          troughDst: trough ? { time: trough.index, value: trough.v } : null,
          dstThrough50Count: stormSamples,
          windPeakKms: snapshot.windPeakKms,
          bzMinNtt: null,
        }),
        "IMF Bz is not stored on the report graphs, so a Dst depression is not assigned to southward coupling from this chart alone.",
      ],
      bullets: [
        DST_BEAT,
        ...shared,
        trough
          ? `Most negative Dst ${Math.round(trough.v)} nT at ${trough.t}${trough.v <= -50 ? ". Pair the timing with Kp and Zimbabwe TEC." : ". Dst stays above the −50 nT storm threshold at this minimum."}`
          : "No Dst samples are plotted in this report chart.",
        stormSamples ? `${stormSamples} plotted Dst sample${stormSamples === 1 ? "" : "s"} crossed −50 nT.` : "No plotted Dst sample crossed −50 nT.",
        "Zimbabwe impact: a Dst main phase can lift or suppress TEC hours after solar-wind forcing — check the TEC and S4 graphs in this same bulletin.",
      ],
      sections: {
        whatHappening: trough ? `The most negative Dst in this period is ${Math.round(trough.v)} nT at ${trough.t}.` : "Dst samples are unavailable.",
        whyHappening: "Dst falls when the ring current strengthens, often after sustained driving. Read it with Kp and solar wind from this period.",
        zimbabweImpact: ZIMBABWE_TRANSLATION,
        recommendations: "Pair the Dst minimum with Kp, TEC and S4 at the same report times.",
        confidence: points.length ? `${points.length} plotted Dst samples.` : "No Dst samples.",
      },
    };
  }

  if (kind === "wind") {
    return {
      lead: `Solar-wind speed chart for this ${period.toLowerCase()}. Speed is the archived plasma speed in km/s. Cross-read Kp, Dst, TEC and S4 in this same period. Bz is not archived here.`,
      insights: [
        ...crossRelateSolarWindToOtherGraphs({
          ...snapshot,
          peakSpeed: peak?.v ?? null,
          latestSpeed: latest?.v ?? null,
        }),
        "The report archive does not include density, so dynamic pressure is not calculated from these wind samples.",
      ],
      bullets: [
        WIND_BEAT,
        ...shared,
        peak ? `Fastest wind ${peak.v.toFixed(0)} km/s at ${peak.t}${peak.v >= 500 ? " — fast-stream range; watch Kp and Dst in this same period." : "."}` : "No wind peak is available.",
        "Zimbabwe impact is not claimed from solar-wind speed alone.",
      ],
      sections: {
        whatHappening: latest ? `Latest archived solar wind is ${latest.v.toFixed(0)} km/s at ${latest.t}.` : "Solar-wind samples are unavailable.",
        whyHappening: WIND_BEAT,
        zimbabweImpact: ZIMBABWE_TRANSLATION,
        recommendations: "Pair this wind graph with Kp, Dst, TEC and S4 for the same report period.",
        confidence: points.length ? `${points.length} plotted solar-wind samples.` : "No solar-wind samples.",
      },
    };
  }

  if (kind === "f107") {
    return {
      lead: `F10.7 chart for this ${period.toLowerCase()}. Solar radio flux sets the background TEC level over weeks. Cross-read Zimbabwe TEC and the geomagnetic graphs; F10.7 does not time a storm.`,
      insights: crossRelateF107ToOtherGraphs({
        ...snapshot,
        f107Peak: peak?.v ?? null,
        f107Latest: latest?.v ?? null,
      }),
      bullets: [
        CYCLE_25_SCALE,
        ...shared,
        "Zimbabwe impact: higher F10.7 can raise the quiet TEC background. Storm departures still need Kp, Dst, TEC and S4.",
      ],
      sections: {
        whatHappening: latest ? `Latest F10.7 is ${latest.v.toFixed(1)} sfu at ${latest.t}.` : "F10.7 samples are unavailable.",
        whyHappening: "F10.7 tracks solar EUV forcing over days to weeks.",
        zimbabweImpact: "Background TEC over Zimbabwe generally rises in higher-flux intervals. That climate signal is separate from a storm-time TEC or S4 change.",
        recommendations: "Use F10.7 as context for the TEC graph in this period, not as a storm index.",
        confidence: points.length ? `${points.length} plotted F10.7 samples.` : "No F10.7 samples.",
      },
    };
  }

  if (kind === "tec") {
    return {
      lead: `TEC chart for this ${period.toLowerCase()}. Network-mean vertical TEC over Zimbabwe CORS stations, in TECU. Daytime rises are often quiet EUV behaviour; storm-time changes need support from the other graphs in this period.`,
      insights: crossRelateVtecToOtherGraphs({
        ...snapshot,
        tecPeak: peak?.v ?? null,
        tecLatest: latest?.v ?? null,
      }),
      bullets: [
        TEC_BEAT,
        ...shared,
        "Zimbabwe impact: TEC sets GNSS ionospheric delay context. Rapid changes and scintillation matter more than a high, steady daytime value alone.",
        ZIMBABWE_TRANSLATION,
      ],
      sections: {
        whatHappening: latest ? `Latest network-mean TEC is ${latest.v.toFixed(1)} TECU at ${latest.t}.` : "TEC samples are unavailable.",
        whyHappening: TEC_BEAT,
        zimbabweImpact: ZIMBABWE_TRANSLATION,
        recommendations: "Compare TEC peaks with Kp, Dst, solar wind and S4 in this same report period.",
        confidence: points.length ? `${points.length} plotted TEC samples.` : "No TEC samples.",
      },
    };
  }

  if (kind === "s4") {
    return {
      lead: `S4 chart for this ${period.toLowerCase()}. S4 is the archived scintillation index. Read it with TEC, Kp, Dst and solar wind in this same period.`,
      insights: crossRelateGnssToOtherGraphs({
        ...snapshot,
        s4PeakLocal: peak?.v ?? null,
        s4Latest: latest?.v ?? null,
      }),
      bullets: [
        ...shared,
        peak ? `Peak S4 ${peak.v.toFixed(3)} at ${peak.t}${peak.v >= 0.5 ? " — strong scintillation range." : peak.v >= 0.3 ? " — moderate scintillation range." : " — below moderate scintillation."}` : "No S4 peak is available.",
        "Zimbabwe impact: S4 describes amplitude fading on GNSS links. Do not declare a positioning outage from S4 alone.",
      ],
      sections: {
        whatHappening: latest ? `Latest S4 is ${latest.v.toFixed(3)} at ${latest.t}.` : "S4 samples are unavailable.",
        whyHappening: "S4 rises when the GNSS signal amplitude fluctuates, including storm-time irregularities and evening equatorial structure.",
        zimbabweImpact: "Over Zimbabwe, S4 is the local scintillation graph and should be read beside TEC.",
        recommendations: "Check S4 peaks against TEC, Kp and Dst in this period, then station tracking quality.",
        confidence: points.length ? `${points.length} plotted S4 samples.` : "No S4 samples.",
      },
    };
  }

  if (kind === "gnss_risk") {
    return {
      lead: `GNSS risk chart for this ${period.toLowerCase()}. The archived score summarises operational risk from the logged indicators. Cross-read Kp, Dst, TEC and S4 in this same period.`,
      insights: crossRelateGnssToOtherGraphs({
        ...snapshot,
        riskPeak: peak?.v ?? null,
        s4PeakLocal: snapshot.s4Peak,
      }),
      bullets: [
        ...shared,
        "This score is an operations summary. It does not replace station-level tracking quality.",
      ],
      sections: {
        whatHappening: latest ? `Latest GNSS risk score is ${latest.v.toFixed(1)} at ${latest.t}.` : "GNSS risk samples are unavailable.",
        whyHappening: "The score is derived from the logged space-weather indicators, so it should move with Kp, Dst, TEC or S4 when those inputs change.",
        zimbabweImpact: "Use the score as a prompt to inspect TEC and S4, not as proof of a positioning failure.",
        recommendations: "When the risk score peaks, read the TEC, S4, Kp and Dst values at that same report time.",
        confidence: points.length ? `${points.length} plotted GNSS risk samples.` : "No GNSS risk samples.",
      },
    };
  }

  return {
    lead: `CORS stations-online chart for this ${period.toLowerCase()}. Availability describes service continuity. Cross-read TEC and S4, because gaps can change the network mean.`,
    insights: [
      peak ? `Highest plotted station count is ${peak.v.toFixed(0)} at ${peak.t}.` : "Station counts are unavailable.",
      trough ? `Lowest plotted station count is ${trough.v.toFixed(0)} at ${trough.t}. At that record: ${report ? companionLine(report, trough.index, "stations_online") : "companion graphs unavailable"}.` : "Lowest station count is unavailable.",
      "A drop in stations online can come from power, communications or equipment. It is not attributed to space weather from availability alone.",
      snapshot.tecPeakTecu != null
        ? `TEC peak in this period is ${snapshot.tecPeakTecu.toFixed(1)} TECU. Interpret network-mean TEC with the station count at the same times.`
        : "TEC is unavailable for pairing with station availability.",
    ],
    bullets: [
      ...shared,
      "Zimbabwe impact: fewer online CORS stations reduce confidence in the network-mean TEC and S4 graphs for those times.",
    ],
    sections: {
      whatHappening: latest ? `Latest plotted station count is ${latest.v.toFixed(0)} at ${latest.t}.` : "Station counts are unavailable.",
      whyHappening: "The count changes when stations report or stop reporting. The archive does not record the cause.",
      zimbabweImpact: "TEC and S4 means are more representative when more CORS stations are online.",
      recommendations: "If the station count falls, treat TEC and S4 for those times as less complete.",
      confidence: points.length ? `${points.length} plotted station-count samples.` : "No station-count samples.",
    },
  };
}
