"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import styles from "./SpaceWeatherReportsPanel.module.css";
import LineChart from "@/components/charts/LineChart";
import ScientificKnowledgeAssistant from "@/components/dashboard/ScientificKnowledgeAssistant";
import AnalysisExplainPanel from "@/components/spaceWeather/AnalysisExplainPanel";
import ChartAnalysisBox from "@/components/dashboard/ChartAnalysisBox";
import { getSpaceWeatherReport } from "@/lib/api";
import { downloadSpaceWeatherReportPdf } from "@/lib/reportPdf";
import { conditionsForSeries } from "@/lib/spaceWeatherMetrics";
import {
  analyzeReportChart,
  analyzeReportDiurnal,
  analyzeReportIndicators,
  analyzeReportOverview,
  analyzeReportSection,
  buildReportCrossReference,
  type ReportGraphKind,
} from "@/lib/spaceWeatherReportAnalysis";
import type {
  EkfStatus,
  SpaceWeatherReport,
  SpaceWeatherReportDiurnalCard,
  SpaceWeatherReportPeriod,
} from "@/lib/types";

function readableValueColor(color: string | null | undefined): string {
  // Keep severity accents, but never render unavailable/muted greys as grey text.
  if (!color || color === "#94a3b8" || color === "#64748b" || color === "#8aa0b3" || color === "#cbd5e1") {
    return "#ffffff";
  }
  return color;
}

function parameterColor(name: string, value: number | null): string {
  if (value == null) return "#ffffff";
  if (/kp/i.test(name)) {
    if (value < 3) return "#22c55e";
    if (value < 4) return "#84cc16";
    if (value < 5) return "#eab308";
    if (value < 6) return "#f97316";
    return "#ef4444";
  }
  if (/dst/i.test(name)) {
    if (value < -100) return "#ef4444";
    if (value < -50) return "#f97316";
    if (value < -20) return "#eab308";
    return "#00ff88";
  }
  if (/wind/i.test(name)) {
    if (value > 700) return "#f97316";
    if (value > 500) return "#eab308";
    return "#38bdf8";
  }
  if (/tec/i.test(name)) {
    if (value < 10) return "#00ff88";
    if (value < 40) return "#38bdf8";
    if (value < 100) return "#eab308";
    return "#ef4444";
  }
  if (/s4|scint/i.test(name)) {
    if (value >= 0.5) return "#ef4444";
    if (value >= 0.3) return "#f97316";
    if (value >= 0.15) return "#eab308";
    return "#22c55e";
  }
  return "#38bdf8";
}

function DiurnalMetricCard({ card }: { card: SpaceWeatherReportDiurnalCard }) {
  const valueColor = readableValueColor(card.value_color);
  return (
    <article
      className={styles.metricCard}
      aria-label={card.label}
      style={{ ["--fact-accent" as string]: valueColor }}
    >
      <span className={styles.metricLabel}>{card.label}</span>
      <strong className={styles.metricValue} style={{ color: valueColor }}>
        {card.value == null ? "Unavailable" : `${card.value.toFixed(1)} ${card.unit}`}
        <span className={styles.metricSubtitle} style={{ color: valueColor }}>
          · {card.status_label}
        </span>
      </strong>
      <span className={styles.metricNote}>
        Expected quiet band {card.expected_low.toFixed(0)}–{card.expected_high.toFixed(0)} TECU
      </span>
      <span className={styles.metricMeta}>
        {card.sample_count} sample{card.sample_count === 1 ? "" : "s"} · CAT{" "}
        {card.hours_cat[0]?.toString().padStart(2, "0")}–{card.hours_cat[card.hours_cat.length - 1]?.toString().padStart(2, "0")}
      </span>
    </article>
  );
}

const PERIODS: { id: SpaceWeatherReportPeriod; label: string }[] = [
  { id: "hourly", label: "Hourly Report (Last 1 Hour)" },
  { id: "daily", label: "Daily Report (Last 24 Hours)" },
  { id: "weekly", label: "Weekly Report (Last 7 Days)" },
  { id: "monthly", label: "Monthly Report (Last 30 Days)" },
  { id: "yearly", label: "Yearly Report (Last 365 Days)" },
];

function fmtUtc(iso: string): string {
  return iso.slice(0, 16).replace("T", " ") + " UTC";
}

interface Props {
  ekf?: EkfStatus | null;
  initialPeriod?: SpaceWeatherReportPeriod;
}


/** Space weather report card — dashboard and /reports. */
export default function SpaceWeatherReportsPanel({
  ekf = null,
  initialPeriod = "hourly",
}: Props) {
  const [period, setPeriod] = useState<SpaceWeatherReportPeriod>(initialPeriod);
  const [report, setReport] = useState<SpaceWeatherReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [literature, setLiterature] = useState(false);

  const load = useCallback(async (p: SpaceWeatherReportPeriod, withLiterature = literature) => {
    setBusy(true);
    setError(null);
    try {
      const data = await getSpaceWeatherReport(p, { literature: withLiterature });
      setReport(data);
    } catch (loadError) {
      const detail = loadError instanceof Error ? loadError.message : "Unknown report error";
      if (/timed out/i.test(detail)) {
        setError(
          "Report request timed out — the backend may be cold-starting. Click Generate Report to retry.",
        );
      } else if (/→ 5\d\d/.test(detail) || /→ 500/.test(detail)) {
        setError(
          "Report server error — try again in a moment. If it persists, check space-weather archive health.",
        );
      } else if (/unreachable|Failed to fetch|NetworkError/i.test(detail)) {
        setError("Could not reach the API — check that the backend is running.");
      } else {
        setError(`Could not load report — ${detail}`);
      }
      setReport(null);
    } finally {
      setBusy(false);
    }
  }, [literature]);

  useEffect(() => {
    setPeriod(initialPeriod);
  }, [initialPeriod]);

  useEffect(() => {
    void load(period, literature);
  }, [load, period, literature]);

  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? "Report";

  const chartsBlock = useMemo(() => {
    if (!report?.charts.labels.length) return null;
    const { labels } = report.charts;
    const revision = `${report.period}:${report.window_start}:${report.window_end}:${report.generated_utc}`;
    const chartPeriod = periodLabel.replace(/ Report.*/, "") || report.period_label || report.period;
    const graphs: {
      kind: ReportGraphKind;
      title: string;
      unit: string;
      color: string;
      data: (number | null)[];
      condition?: "kp" | "dst" | "tec" | "s4";
    }[] = [
      { kind: "wind", title: "Solar wind speed (km/s)", unit: "km/s", color: "#38bdf8", data: report.charts.wind ?? [] },
      { kind: "f107", title: "Solar flux F10.7 (sfu)", unit: "sfu", color: "#fbbf24", data: report.charts.f107 ?? [] },
      { kind: "kp", title: "Kp Index", unit: "Kp", color: "#a78bfa", data: report.charts.kp, condition: "kp" },
      { kind: "dst", title: "Dst Index (nT)", unit: "nT", color: "#168bd2", data: report.charts.dst, condition: "dst" },
      { kind: "tec", title: "TEC (TECU)", unit: "TECU", color: "#00ff88", data: report.charts.tec, condition: "tec" },
      { kind: "s4", title: "Scintillation S4", unit: "S4", color: "#fb7185", data: report.charts.s4 ?? [], condition: "s4" },
      { kind: "gnss_risk", title: "GNSS risk score", unit: "Risk", color: "#f97316", data: report.charts.gnss_risk ?? [] },
      { kind: "stations_online", title: "CORS stations online", unit: "Stations", color: "#22c55e", data: report.charts.stations_online ?? [] },
    ];

    return (
      <div className="sw-report-charts">
        {graphs.filter((graph) => graph.data.length > 0).map((graph) => {
          const analysis = analyzeReportChart(graph.kind, labels, graph.data, chartPeriod, report);
          return (
            <AnalysisExplainPanel
              key={graph.kind}
              analysis={analysis}
              label={`${graph.title} report chart`}
              revision={`${revision}:${graph.kind}`}
            >
              <div className="sw-report-mini-chart">
                <div className="sw-report-mini-title">{graph.title}</div>
                <LineChart
                  labels={labels}
                  datasets={[
                    { label: `${graph.title} (Observed)`, data: graph.data, color: graph.color },
                  ]}
                  yLabel={graph.unit}
                  height={140}
                  tooltipDetails={graph.condition ? conditionsForSeries(graph.data, graph.condition) : undefined}
                  tooltipDetailLabel={graph.condition ? "Condition" : undefined}
                  compact
                />
                <div className={styles.graphReading}>
                  <strong>Cross-reference for this period</strong>
                  <p>{analysis.lead}</p>
                  <ul>
                    {(analysis.insights ?? []).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                    {analysis.bullets.slice(0, 6).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </AnalysisExplainPanel>
          );
        })}
      </div>
    );
  }, [periodLabel, report]);

  const crossReference = useMemo(
    () => (report ? buildReportCrossReference(report) : null),
    [report],
  );

  const [exportBusy, setExportBusy] = useState(false);

  const handleExportJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `space_weather_${report.period}_report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = async () => {
    if (!report) return;
    setExportBusy(true);
    try {
      await downloadSpaceWeatherReportPdf(report);
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div className={`card sw-report-panel ${styles.panel}`}>
      <div className="sw-report-header">
        <div className="sw-report-header-copy">
          <div className="sw-report-icon" aria-hidden>📋</div>
          <div>
            <h2 className="sw-report-title">Space Weather Reports</h2>
            <p className="sw-report-subtitle">
              An evidence-led assessment of the Sun-Earth environment and its relevance to Zimbabwe.
            </p>
          </div>
        </div>
        <div className="sw-report-header-actions">
          <button
            type="button"
            className="btn sw-report-share-btn"
            onClick={() => {
              void import("@/lib/safeClipboard").then(({ safeClipboardWrite }) => {
                void safeClipboardWrite(window.location.href);
              });
            }}
          >
            Share
          </button>
          <button type="button" className="btn sw-report-export-btn" onClick={handleExportJson} disabled={!report}>
            Export JSON
          </button>
          <button
            type="button"
            className="btn btn-primary sw-report-export-btn"
            onClick={() => void handleExportPdf()}
            disabled={!report || exportBusy}
          >
            {exportBusy ? "Saving PDF…" : "Save PDF"}
          </button>
        </div>
      </div>

      <div className="sw-report-controls">
        <label className="sw-report-control-label">
          Select Report Period
          <select
            className="form-select sw-report-select"
            value={period}
            onChange={(e) => setPeriod(e.target.value as SpaceWeatherReportPeriod)}
          >
            {PERIODS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        {report && (
          <>
            <label className="sw-report-control-label">
              From
              <input className="form-input sw-report-date" readOnly value={fmtUtc(report.window_start)} />
            </label>
            <label className="sw-report-control-label">
              To
              <input className="form-input sw-report-date" readOnly value={fmtUtc(report.window_end)} />
            </label>
          </>
        )}
        <label className="sw-report-control-label" style={{ minWidth: "12rem" }}>
          Scientific literature
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", textTransform: "none", letterSpacing: "normal", fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={literature}
              onChange={(e) => setLiterature(e.target.checked)}
            />
            Enhance with Drive RAG
          </span>
        </label>
        <button type="button" className="btn sw-report-generate-btn" onClick={() => void load(period, literature)} disabled={busy}>
          {busy ? "Generating…" : "✦ Generate Report"}
        </button>
      </div>

      {error && <div className="banner banner-warn">{error}</div>}

      {busy && !report && <div className="banner banner-info">Building {periodLabel.toLowerCase()}…</div>}

      {report && !busy && (
        <>
          <article className={styles.assessment} aria-label="Scientific assessment">
            <header className={styles.masthead}>
              <span className={styles.kicker}>ZINGSA / Space weather assessment</span>
              <h3>{report.period.charAt(0).toUpperCase() + report.period.slice(1)} scientific bulletin</h3>
              <p>{fmtUtc(report.window_start)} to {fmtUtc(report.window_end)}</p>
              <div className={styles.metadata}><span>Issued {fmtUtc(report.generated_utc)}</span><span>{report.sample_count.toLocaleString()} archived records</span><span>Automated assessment / scientist review not recorded</span></div>
            </header>
            <AnalysisExplainPanel
              analysis={analyzeReportOverview(report)}
              label="Report overview"
              revision={`${report.period}:${report.generated_utc}:overview`}
            >
              <section className={styles.summary} aria-labelledby="report-summary-heading">
                <span className={styles.kicker}>01 / Overview</span>
                <h4 id="report-summary-heading">Assessment at a glance</h4>
                <p>
                  {report.sections?.length
                    ? report.executive_summary
                    : "This archive contains the parameter records shown below. Regenerate with the updated reporting service for the structured scientific assessment; local operational impacts have not been independently established."}
                </p>
                <p className={styles.scope}>
                  Retrospective assessment of available records. Local impacts and future conditions require
                  additional evidence.
                </p>
              </section>
            </AnalysisExplainPanel>

            {(report.diurnal_cards?.length ?? 0) > 0 && (
              <AnalysisExplainPanel
                analysis={analyzeReportDiurnal(report.diurnal_cards!, report)}
                label="Diurnal TEC report cards"
                revision={`${report.period}:${report.generated_utc}:diurnal`}
              >
                <section aria-labelledby="report-diurnal-heading">
                  <div className={styles.summary} style={{ borderBottom: "none", paddingBottom: "0.35rem" }}>
                    <span className={styles.kicker}>02 / Diurnal TEC</span>
                    <h4 id="report-diurnal-heading">Morning, noon and night versus expected quiet-day values</h4>
                    <p>
                      Network-mean TEC in CAT, compared with quiet-day climatological bands used on Live Space
                      Weather. Colour follows the same severity palette as the live metric cards.
                    </p>
                  </div>
                  <div className={`${styles.metricGrid} ${styles.metricGridDiurnal}`}>
                    {report.diurnal_cards!.map((card) => (
                      <DiurnalMetricCard key={card.id} card={card} />
                    ))}
                  </div>
                </section>
              </AnalysisExplainPanel>
            )}

            {report.parameters.length > 0 && (
              <AnalysisExplainPanel
                analysis={analyzeReportIndicators(report.parameters, report)}
                label="Report indicators"
                revision={`${report.period}:${report.generated_utc}:indicators`}
              >
                <section aria-labelledby="report-params-heading">
                  <div className={styles.summary} style={{ borderBottom: "none", paddingBottom: "0.35rem" }}>
                    <span className={styles.kicker}>03 / Indicators</span>
                    <h4 id="report-params-heading">Latest archived measurements</h4>
                    <p>Latest record in the window — not the period maximum. Tile layout matches Alerts Centre index cards.</p>
                  </div>
                  <div className={styles.metricGrid}>
                    {report.parameters.map((parameter) => {
                      const color = readableValueColor(parameterColor(parameter.name, parameter.current));
                      return (
                        <article
                          className={styles.metricCard}
                          key={parameter.name}
                          style={{ ["--fact-accent" as string]: color }}
                        >
                          <span className={styles.metricLabel}>{parameter.name}</span>
                          <strong className={styles.metricValue} style={{ color }}>
                            {parameter.current == null
                              ? "Unavailable"
                              : `${parameter.current.toFixed(1)}${parameter.unit ? ` ${parameter.unit}` : ""}`}
                            <span className={styles.metricSubtitle} style={{ color }}>
                              {" "}
                              · {parameter.current == null ? "—" : parameter.trend}
                            </span>
                          </strong>
                          <span className={styles.metricNote}>{parameter.interpretation}</span>
                        </article>
                      );
                    })}
                  </div>
                </section>
              </AnalysisExplainPanel>
            )}

            {report.sections?.length ? (
              <div className={styles.narrative}>
                {report.sections.map((section, index) => (
                  <AnalysisExplainPanel
                    key={section.id}
                    analysis={analyzeReportSection(section, report)}
                    label={section.title}
                    revision={`${report.period}:${report.generated_utc}:${section.id}`}
                  >
                    <section id={`report-${section.id}`}>
                      <span className={styles.kicker}>
                        {String(index + 4).padStart(2, "0")} /{" "}
                        {section.id === "methods" ? "Methods" : "Assessment"}
                      </span>
                      <h4>{section.title}</h4>
                      {section.paragraphs.map((paragraph, i) => (
                        <p key={i}>{paragraph}</p>
                      ))}
                    </section>
                  </AnalysisExplainPanel>
                ))}
              </div>
            ) : null}

            {report.tec_variation && (
              <section className={styles.crossReference} aria-labelledby="report-tec-variation-heading">
                <span className={styles.kicker}>TEC variation</span>
                <h4 id="report-tec-variation-heading">How TEC varied over this period</h4>
                <p>
                  This reading uses the measured network-mean TEC in the selected period. It follows the Analysis
                  explanation: what is happening, why it varies, how it trends, the Zimbabwe impact, and the confidence
                  of the record.
                  {report.tec_variation.source ? ` Source: ${report.tec_variation.source}.` : ""}
                  {report.tec_variation.sample_count != null
                    ? ` ${report.tec_variation.sample_count} valid TEC sample${report.tec_variation.sample_count === 1 ? "" : "s"}.`
                    : ""}
                </p>
                <ChartAnalysisBox
                  title="TEC variation analysis"
                  block={{
                    lead: report.tec_variation.lead ?? "",
                    insights: report.tec_variation.insights ?? [],
                    bullets: report.tec_variation.bullets ?? [],
                    sections: report.tec_variation.sections,
                    confidence: report.tec_variation.sections?.confidence,
                    references: [
                      {
                        label: "NOAA: total electron content",
                        url: "https://www.spaceweather.gov/phenomena/total-electron-content",
                      },
                    ],
                  }}
                />
                {report.tec_variation.sections && (
                  <div style={{ display: "grid", gap: "0.7rem", marginTop: "0.75rem" }}>
                    {(
                      [
                        ["whatHappening", "What is happening?"],
                        ["whyHappening", "Why is it happening?"],
                        ["trends", "Trend analysis"],
                        ["literature", "Scientific literature"],
                        ["zimbabweImpact", "Zimbabwe impact assessment"],
                        ["forecast", "Forecast and outlook"],
                        ["recommendations", "Recommended actions"],
                        ["confidence", "Data quality and confidence"],
                      ] as const
                    ).map(([key, label]) => {
                      const body = report.tec_variation?.sections?.[key];
                      if (!body) return null;
                      return (
                        <div key={key}>
                          <h4 style={{ margin: "0 0 0.25rem", fontSize: "0.86rem" }}>{label}</h4>
                          <p>{body}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
                {(report.tec_variation.hourly ?? []).length > 0 && (
                  <>
                    <h4>TEC by CAT hour</h4>
                    <div className={styles.solarTableWrap}>
                      <table className={styles.solarTable}>
                        <thead>
                          <tr>
                            <th>CAT hour</th>
                            <th>Mean (TECU)</th>
                            <th>Minimum (TECU)</th>
                            <th>Maximum (TECU)</th>
                            <th>Samples</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(report.tec_variation.hourly ?? []).map((row) => (
                            <tr key={row.hour_cat}>
                              <td>{String(row.hour_cat).padStart(2, "0")}:00 CAT</td>
                              <td>{row.mean.toFixed(1)}</td>
                              <td>{row.min.toFixed(1)}</td>
                              <td>{row.max.toFixed(1)}</td>
                              <td>{row.samples}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {(report.tec_variation.daily ?? []).length > 0 && (
                  <>
                    <h4>TEC by CAT day</h4>
                    <div className={styles.solarTableWrap}>
                      <table className={styles.solarTable}>
                        <thead>
                          <tr>
                            <th>CAT day</th>
                            <th>Mean (TECU)</th>
                            <th>Minimum (TECU)</th>
                            <th>Maximum (TECU)</th>
                            <th>Samples</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(report.tec_variation.daily ?? []).map((row) => (
                            <tr key={row.day}>
                              <td>{row.day}</td>
                              <td>{row.mean.toFixed(1)}</td>
                              <td>{row.min.toFixed(1)}</td>
                              <td>{row.max.toFixed(1)}</td>
                              <td>{row.samples}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            )}

            {report.driver_cross && (
              <section className={styles.crossReference} aria-labelledby="report-driver-cross-heading">
                <span className={styles.kicker}>Driver cross-reference</span>
                <h4 id="report-driver-cross-heading">Speed, Dst, Kp, IMF Bz and proton density</h4>
                <p>
                  These readings compare solar-wind speed, proton density, IMF Bz, Kp and Dst across the selected
                  period. Each row uses the nearest measured values at that time.
                </p>
                {report.driver_cross.charts?.labels?.length ? (
                  <div className="sw-report-charts">
                    {[
                      { title: "Solar wind speed (km/s)", unit: "km/s", color: "#38bdf8", data: report.driver_cross.charts.speed },
                      { title: "Proton density (cm⁻³)", unit: "cm⁻³", color: "#fbbf24", data: report.driver_cross.charts.density },
                      { title: "IMF Bz (nT)", unit: "nT", color: "#a78bfa", data: report.driver_cross.charts.bz },
                      { title: "Kp Index", unit: "Kp", color: "#c4b5fd", data: report.driver_cross.charts.kp },
                      { title: "Dst Index (nT)", unit: "nT", color: "#168bd2", data: report.driver_cross.charts.dst },
                    ].filter((graph) => graph.data?.some((value) => value != null)).map((graph) => (
                      <div className="sw-report-mini-chart" key={graph.title}>
                        <div className="sw-report-mini-title">{graph.title}</div>
                        <LineChart
                          labels={report.driver_cross!.charts!.labels}
                          datasets={[{ label: graph.title, data: graph.data, color: graph.color }]}
                          yLabel={graph.unit}
                          height={140}
                          compact
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
                {(report.driver_cross.samples ?? []).length > 0 && (
                  <div className={styles.solarTableWrap}>
                    <table className={styles.solarTable}>
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Speed (km/s)</th>
                          <th>Proton density (cm⁻³)</th>
                          <th>IMF Bz (nT)</th>
                          <th>Kp</th>
                          <th>Dst (nT)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(report.driver_cross.samples ?? []).map((sample) => (
                          <tr key={sample.time}>
                            <td>{sample.time.slice(0, 16).replace("T", " ")} UTC</td>
                            <td>{sample.speed == null ? "Unavailable" : sample.speed.toFixed(0)}</td>
                            <td>{sample.density == null ? "Unavailable" : sample.density.toFixed(2)}</td>
                            <td>{sample.bz == null ? "Unavailable" : sample.bz.toFixed(2)}</td>
                            <td>{sample.kp == null ? "Unavailable" : sample.kp.toFixed(2)}</td>
                            <td>{sample.dst == null ? "Unavailable" : sample.dst.toFixed(0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {crossReference && (
              <section className={styles.crossReference} aria-labelledby="report-cross-heading">
                <span className={styles.kicker}>Cross-reference</span>
                <h4 id="report-cross-heading">Graphs in this period, read together</h4>
                <p>{crossReference.lead}</p>
                {crossReference.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </section>
            )}

            {report.solar_events && (
              <section className={styles.crossReference} aria-labelledby="report-solar-events-heading">
                <span className={styles.kicker}>Flares and coronal holes</span>
                <h4 id="report-solar-events-heading">Candidate coronal holes when each flare erupted</h4>
                <p>
                  {report.solar_events.flare_count ?? 0} catalogued flare
                  {(report.solar_events.flare_count ?? 0) === 1 ? "" : "s"} in this period, of which{" "}
                  {report.solar_events.noticeable_flare_count ?? 0}{" "}
                  {(report.solar_events.noticeable_flare_count ?? 0) === 1 ? "is" : "are"} noticeable
                  (M-class, X-class, or C5.0 and stronger). The hole count is the number of candidate
                  coronal holes on the nearest AIA 193 Å image to the flare peak.
                </p>
                {(report.solar_events.flares ?? []).some((flare) => flare.detailed || flare.noticeable) ? (
                  <div className={styles.solarTableWrap}>
                    <table className={styles.solarTable}>
                      <thead>
                        <tr>
                          <th>Flare peak</th>
                          <th>Class</th>
                          <th>Region</th>
                          <th>Candidate coronal holes</th>
                          <th>AIA 193 Å observation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(report.solar_events.flares ?? [])
                          .filter((flare) => flare.detailed || flare.noticeable)
                          .map((flare) => (
                            <tr key={`${flare.time}-${flare.flare_class}`}>
                              <td>{flare.time.slice(0, 16).replace("T", " ")} UTC</td>
                              <td>{flare.flare_class}</td>
                              <td>{flare.region ?? "Not assigned"}</td>
                              <td>
                                {flare.coronal_hole_count == null
                                  ? flare.detailed
                                    ? "Unavailable"
                                    : "Not measured for this flare"
                                  : `${flare.coronal_hole_count}`}
                              </td>
                              <td>
                                {flare.coronal_hole_time
                                  ? `${flare.coronal_hole_time.slice(0, 16).replace("T", " ")} UTC`
                                  : "Unavailable"}
                                {flare.coronal_hole_gap_minutes != null
                                  ? ` · ${Math.round(flare.coronal_hole_gap_minutes)} min from peak`
                                  : ""}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p>No noticeable flare eruption is listed for this period, so there is no flare-time hole count to show.</p>
                )}
                {(report.solar_events.hole_samples ?? []).length > 0 && (
                  <>
                    <h4>How the candidate coronal-hole count changed</h4>
                    <div className={styles.solarTableWrap}>
                      <table className={styles.solarTable}>
                        <thead>
                          <tr>
                            <th>AIA 193 Å time</th>
                            <th>Candidate coronal holes</th>
                            <th>Dark-patch share of the disk</th>
                            <th>Largest patch</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(report.solar_events.hole_samples ?? []).map((sample) => (
                            <tr key={sample.time}>
                              <td>{sample.time.slice(0, 16).replace("T", " ")} UTC</td>
                              <td>{sample.count == null ? "Unavailable" : sample.count}</td>
                              <td>{sample.area_percent == null ? "Unavailable" : `${sample.area_percent.toFixed(1)}%`}</td>
                              <td>{sample.largest_place ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            )}

            {!!report.references?.length && (
              <footer className={styles.references}>
                <h4>Scientific reference framework</h4>
                <p>These references explain the indicators; they are not an endorsement of this generated bulletin.</p>
                {report.references.map((reference) => (
                  <a key={reference.url} href={reference.url} target="_blank" rel="noreferrer">
                    {reference.title}
                  </a>
                ))}
              </footer>
            )}
          </article>

          {chartsBlock && (
            <div className="sw-report-charts-section">
              <div className="sw-report-charts-header">
                <div className="sw-report-section-title">Key Charts ({periodLabel.replace(/ Report.*/, "")})</div>
                <Link className="btn sw-report-view-charts-btn" href="/time-series/">Explore time series</Link>
              </div>
              {chartsBlock}
              <p className={styles.chartNote}>Selected archive records, shown in UTC. Connecting lines are visual guides; gaps and short-lived peaks may not be fully represented. These plots are retrospective observations, not forecasts.</p>
            </div>
          )}
        </>
      )}

      <ScientificKnowledgeAssistant />
    </div>
  );
}
