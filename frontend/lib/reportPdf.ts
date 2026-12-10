/**
 * Client-side PDF report export — works on Vercel frontend without a backend round-trip.
 */
import type {
  AnomalyDay,
  GicReport,
  SpaceWeatherReport,
  StationUptimeAnalysis,
} from "@/lib/types";

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.slice(0, 19).replace("T", " ") + " UTC";
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return "—";
  return v.toFixed(digits);
}

async function createDoc(title: string, subtitle: string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFillColor(6, 13, 26);
  doc.rect(0, 0, 210, 32, "F");
  doc.setTextColor(0, 212, 255);
  doc.setFontSize(16);
  doc.text(title, 105, 14, { align: "center" });
  doc.setFontSize(9);
  doc.setTextColor(180, 200, 220);
  doc.text(subtitle, 105, 21, { align: "center" });
  doc.text("Zimbabwe GNSS Ionosphere Intelligence System (ZINGSA)", 105, 27, { align: "center" });
  doc.setTextColor(30, 30, 30);
  doc.setFontSize(10);
  return doc;
}

async function addTable(
  doc: import("jspdf").jsPDF,
  startY: number,
  head: string[][],
  body: (string | number)[][],
  title?: string,
): Promise<number> {
  const autoTable = (await import("jspdf-autotable")).default;
  if (title) {
    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    doc.text(title, 14, startY);
    startY += 6;
  }
  autoTable(doc, {
    startY,
    head,
    body,
    theme: "grid",
    headStyles: { fillColor: [30, 58, 95], textColor: [220, 230, 240], fontSize: 8 },
    bodyStyles: { fontSize: 8 },
    margin: { left: 14, right: 14 },
  });
  return (doc as import("jspdf").jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
}

function addFooter(doc: import("jspdf").jsPDF) {
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(120, 120, 120);
    doc.text(
      `Generated ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC · Page ${i} of ${pageCount}`,
      105,
      290,
      { align: "center" },
    );
  }
}

export async function downloadSpaceWeatherReportPdf(report: SpaceWeatherReport) {
  const doc = await createDoc("Space Weather Report", report.period_label);
  let y = 40;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Window: ${fmtUtc(report.window_start)} → ${fmtUtc(report.window_end)}`, 14, y);
  y += 5;
  doc.text(`Archived records: ${report.sample_count}`, 14, y);
  y += 8;

  const paragraph = (text: string, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 11 : 9);
    const lines: string[] = doc.splitTextToSize(text, 182);
    for (const line of lines) {
      if (y > 276) { doc.addPage(); y = 20; }
      doc.text(line, 14, y);
      y += 4.8;
    }
    y += 3;
  };
  paragraph("Automated scientific assessment / scientist review not recorded");
  paragraph("Assessment at a glance", true);
  paragraph(report.sections?.length ? report.executive_summary : "Structured assessment unavailable. The archived measurements below do not independently establish local impacts.");
  for (const section of report.sections ?? []) {
    if (y > 255) { doc.addPage(); y = 20; }
    paragraph(section.title, true);
    for (const text of section.paragraphs) paragraph(text);
  }
  if (report.references?.length) {
    paragraph("Scientific reference framework", true);
    for (const reference of report.references) paragraph(`${reference.title}: ${reference.url}`);
  }
  if (y > 245) { doc.addPage(); y = 20; }

  if (report.parameters.length) {
    y = await addTable(
      doc,
      y,
      [["Parameter", "Latest archived value", "Archive trend"]],
      report.parameters.map((p) => [
        p.name,
        p.current != null ? `${fmtNum(p.current)}${p.unit ? ` ${p.unit}` : ""}` : "—",
        p.trend,
      ]),
      "Latest archived measurements",
    );
  }

  if (report.gnss_stations.length) {
    y = await addTable(
      doc,
      y,
      [["Station", "Availability %", "RTK note"]],
      report.gnss_stations.slice(0, 30).map((s) => [
        `${(s.station_code ?? "—").toUpperCase()} ${s.station_name ?? ""}`.trim(),
        s.availability_pct != null ? fmtNum(s.availability_pct, 1) : "—",
        s.rtk_note.slice(0, 80),
      ]),
      "CORS service availability (not impact attribution)",
    );
  }

  const { buildReportCrossReference } = await import("@/lib/spaceWeatherReportAnalysis");
  const cross = buildReportCrossReference(report);
  paragraph("Cross-reference of graphs in this period", true);
  paragraph(cross.lead);
  for (const text of cross.paragraphs) paragraph(text);
  for (const reading of cross.graphReadings) {
    paragraph(reading.title, true);
    paragraph(reading.analysis.lead);
    for (const line of reading.analysis.insights ?? []) paragraph(line);
    for (const line of reading.analysis.bullets) paragraph(line);
  }

  if (report.tec_variation) {
    paragraph("How TEC varied over this period", true);
    if (report.tec_variation.lead) paragraph(report.tec_variation.lead);
    for (const line of report.tec_variation.insights ?? []) paragraph(line);
    const tecSections = report.tec_variation.sections;
    if (tecSections) {
      const labels: [keyof NonNullable<typeof tecSections>, string][] = [
        ["whatHappening", "What is happening?"],
        ["whyHappening", "Why is it happening?"],
        ["trends", "Trend analysis"],
        ["literature", "Scientific literature"],
        ["zimbabweImpact", "Zimbabwe impact assessment"],
        ["forecast", "Forecast and outlook"],
        ["recommendations", "Recommended actions"],
        ["confidence", "Data quality and confidence"],
      ];
      for (const [key, label] of labels) {
        const body = tecSections[key];
        if (!body) continue;
        paragraph(label, true);
        paragraph(body);
      }
    }
    if (report.tec_variation.hourly?.length) {
      if (y > 240) {
        doc.addPage();
        y = 20;
      }
      y = await addTable(
        doc,
        y,
        [["CAT hour", "Mean TECU", "Minimum", "Maximum", "Samples"]],
        report.tec_variation.hourly.map((row) => [
          `${String(row.hour_cat).padStart(2, "0")}:00`,
          fmtNum(row.mean, 1),
          fmtNum(row.min, 1),
          fmtNum(row.max, 1),
          String(row.samples),
        ]),
        "TEC by CAT hour",
      );
    }
    if (report.tec_variation.daily?.length) {
      if (y > 240) {
        doc.addPage();
        y = 20;
      }
      y = await addTable(
        doc,
        y,
        [["CAT day", "Mean TECU", "Minimum", "Maximum", "Samples"]],
        report.tec_variation.daily.map((row) => [
          row.day,
          fmtNum(row.mean, 1),
          fmtNum(row.min, 1),
          fmtNum(row.max, 1),
          String(row.samples),
        ]),
        "TEC by CAT day",
      );
    }
  }

  if (report.driver_cross?.samples?.length) {
    if (y > 240) {
      doc.addPage();
      y = 20;
    }
    y = await addTable(
      doc,
      y,
      [["Time", "Speed", "Density", "IMF Bz", "Kp", "Dst"]],
      report.driver_cross.samples.map((sample) => [
        `${sample.time.slice(0, 16).replace("T", " ")} UTC`,
        fmtNum(sample.speed, 0),
        fmtNum(sample.density, 2),
        fmtNum(sample.bz, 2),
        fmtNum(sample.kp, 2),
        fmtNum(sample.dst, 0),
      ]),
      "Speed, proton density, IMF Bz, Kp and Dst in this period",
    );
  }

  if (report.solar_events) {
    const flares = (report.solar_events.flares ?? []).filter((flare) => flare.detailed || flare.noticeable);
    if (flares.length) {
      if (y > 240) {
        doc.addPage();
        y = 20;
      }
      y = await addTable(
        doc,
        y,
        [["Flare peak", "Class", "Region", "Candidate holes", "AIA 193 observation"]],
        flares.map((flare) => [
          `${flare.time.slice(0, 16).replace("T", " ")} UTC`,
          flare.flare_class,
          flare.region ?? "Not assigned",
          flare.coronal_hole_count == null
            ? flare.detailed
              ? "Unavailable"
              : "Not measured"
            : String(flare.coronal_hole_count),
          flare.coronal_hole_time
            ? `${flare.coronal_hole_time.slice(0, 16).replace("T", " ")} UTC`
            : "Unavailable",
        ]),
        "Candidate coronal holes when each flare erupted",
      );
    }
    const samples = report.solar_events.hole_samples ?? [];
    if (samples.length) {
      if (y > 240) {
        doc.addPage();
        y = 20;
      }
      y = await addTable(
        doc,
        y,
        [["AIA 193 time", "Candidate holes", "Dark-patch share", "Largest patch"]],
        samples.map((sample) => [
          `${sample.time.slice(0, 16).replace("T", " ")} UTC`,
          sample.count == null ? "Unavailable" : String(sample.count),
          sample.area_percent == null ? "Unavailable" : `${sample.area_percent.toFixed(1)}%`,
          sample.largest_place ?? "—",
        ]),
        "Candidate coronal-hole count through this period",
      );
    }
  }

  if (report.charts.labels.length) {
    if (y > 240) {
      doc.addPage();
      y = 20;
    }
    y = await addTable(
      doc,
      y,
      [["Time", "Wind", "F10.7", "Kp", "Dst", "TEC", "S4", "Risk", "Stations"]],
      report.charts.labels.map((label, i) => [
        label,
        fmtNum(report.charts.wind?.[i], 0),
        fmtNum(report.charts.f107?.[i], 1),
        fmtNum(report.charts.kp[i], 1),
        fmtNum(report.charts.dst[i], 0),
        fmtNum(report.charts.tec[i], 2),
        fmtNum(report.charts.s4?.[i], 3),
        fmtNum(report.charts.gnss_risk?.[i], 1),
        fmtNum(report.charts.stations_online?.[i], 0),
      ]),
      "Time series snapshot",
    );
  }

  addFooter(doc);
  triggerDownload(doc.output("blob"), `space_weather_${report.period}_report.pdf`);
}

const catDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Harare", day: "numeric", month: "short", year: "numeric",
});
const catTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Harare", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function durationText(minutes: number) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const remainder = total % 60;
  return [hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "",
    remainder || !hours ? `${remainder} minute${remainder === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}

export async function downloadStationDowntimePdf(analysis: StationUptimeAnalysis, endTime: number) {
  if (!analysis.station_code || !analysis.samples) return;
  const [{ jsPDF }, { default: autoTable }, image] = await Promise.all([
    import("jspdf"), import("jspdf-autotable"),
    fetch("/station-report-letterhead.png").then(async response => {
      if (!response.ok) throw new Error("The station report letterhead could not be loaded.");
      return new Uint8Array(await response.arrayBuffer());
    }),
  ]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 72;
  const tableWidth = width - margin * 2;
  const code = analysis.station_code.toUpperCase();
  const name = analysis.station_name ?? code;
  const startTime = endTime - analysis.hours * 3_600_000;
  const header = () => {
    doc.addImage(image, "PNG", 0, 0, width, width * 160 / 595.32, "station-letterhead");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(30);
    doc.text("ZIMBABWE NATIONAL GEOSPATIAL AND SPACE AGENCY", width / 2, height - 13, { align: "center" });
  };
  const text = (value: string, y: number, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(12);
    doc.setTextColor(0);
    doc.text(value, margin, y);
  };
  const table = (startY: number, head: string[][], body: string[][]) => {
    autoTable(doc, {
      startY, head, body, theme: "grid", tableWidth,
      margin: { left: margin, right: margin, top: 174, bottom: 46 },
      styles: { font: "helvetica", fontSize: 10, textColor: [0, 0, 0], lineColor: [110, 110, 110], cellPadding: 4 },
      headStyles: { fillColor: [233, 233, 233], textColor: [0, 0, 0] },
      rowPageBreak: "avoid",
    });
    return (doc as typeof doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  };
  text(`${name.toUpperCase()} STATION`, 181, true);
  text("Station Downtime and Data Availability Assessment", 197, true);
  let y = table(203, [], [
    ["Station", `${name} (${code})`],
    ["Monitoring period", `${catDate.format(startTime)} ${catTime.format(startTime)} - ${catDate.format(endTime)} ${catTime.format(endTime)} CAT`],
    ["References", "ZINGSA Space Weather Platform"],
  ]);
  text(`Average data availability: ${fmtNum(analysis.online_pct, 1)}%`, y + 22, true);
  text("1.1 Downtime Records", y + 46, true);
  const outages = [...(analysis.outage_intervals ?? [])].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  y = table(y + 54, [["Date", "Downtime period (CAT)", "Duration"]], outages.length ? outages.map(outage => {
    const start = new Date(outage.started_at);
    const end = outage.ended_at ? new Date(outage.ended_at) : null;
    const date = catDate.format(start);
    const crossDay = end != null && date !== catDate.format(end);
    const first = `${outage.start_exact === false ? "By " : ""}${catTime.format(start)}`;
    return [
      crossDay ? `${date} - ${catDate.format(end)}` : date,
      end ? `${first} - ${crossDay ? `${catDate.format(end)} ` : ""}${catTime.format(end)}` : `${first} - ongoing`,
      `${outage.ongoing || outage.start_exact === false ? "At least " : ""}${durationText(outage.duration_min)}`,
    ];
  }) : [["-", "No confirmed downtime recorded in this period.", "-"]]);

  const block = (title: string, paragraphs: string[]) => {
    doc.setFontSize(11);
    const lines = paragraphs.flatMap(p => [...doc.splitTextToSize(p, tableWidth), ""]);
    if (y + 35 + lines.length * 13 > height - 45) {
      doc.addPage();
      y = 166;
    }
    text(title, y + 24, true);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.text(lines, margin, y + 42, { lineHeightFactor: 1.18 });
    y += 42 + lines.length * 13;
  };
  const longest = outages.reduce<(typeof outages)[number] | null>((best, row) =>
    best == null || row.duration_min > best.duration_min ? row : best, null);
  block("1.2 Observations", [
    `${analysis.outage_events} confirmed downtime interval(s). The archive uses a minimum of ${analysis.outage_min_minutes ?? 10} minutes.`,
    ...(longest ? [`Longest listed interval: ${durationText(longest.duration_min)} from ${catDate.format(new Date(longest.started_at))} at ${catTime.format(new Date(longest.started_at))} CAT.`] : []),
    ...(analysis.outage_events > outages.length ? [`The archive response contains ${outages.length} of those intervals.`] : []),
    `Availability uses ${analysis.samples} archived status samples. ${fmtNum(analysis.unknown_pct, 1)}% of recorded status was unknown.`,
  ]);
  block("1.5 Conclusion", [outages.length
    ? "Review station power, communications and equipment logs for the recorded periods to establish the cause of the interruptions."
    : "The archive recorded no confirmed interruption during the monitoring period. Availability reflects the recorded status samples."]);
  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page);
    header();
  }
  triggerDownload(doc.output("blob"), `station_downtime_${code}_${new Date(endTime).toISOString().slice(0, 10)}.pdf`);
}

export async function downloadUptimeReportPdf(analysis: StationUptimeAnalysis, scopeLabel: string) {
  const doc = await createDoc("CORS Station Uptime Report", scopeLabel);
  let y = 40;
  doc.setFontSize(9);
  doc.text(`Period: ${analysis.hours} hours · Bucket: ${analysis.bucket_minutes} min`, 14, y);
  y += 5;
  doc.text(
    `Network online: ${fmtNum(analysis.network_online_pct, 1)}% · Outages (≥${analysis.outage_min_minutes ?? 10} min): ${analysis.outage_events} · Short drops: ${analysis.short_drops ?? 0}`,
    14,
    y,
  );
  y += 8;

  if (analysis.stations.length) {
    y = await addTable(
      doc,
      y,
      [["Station", "Samples", "Online %", "Offline %", "Unknown %"]],
      analysis.stations.map((r) => [
        `${r.station_code.toUpperCase()} — ${r.station_name}`,
        String(r.samples),
        fmtNum(r.online_pct, 1),
        fmtNum(r.offline_pct, 1),
        fmtNum(r.unknown_pct, 1),
      ]),
      "Per-station availability",
    );
  }

  if (analysis.timeline.length) {
    if (y > 230) {
      doc.addPage();
      y = 20;
    }
    y = await addTable(
      doc,
      y,
      [["Time (UTC)", "Online %", "Online", "Offline", "Unknown"]],
      analysis.timeline.map((p) => [
        fmtUtc(p.time),
        fmtNum(p.online_pct, 1),
        String(p.online_count),
        String(p.offline_count),
        String(p.unknown_count),
      ]),
      "Availability timeline",
    );
  }

  const outages = analysis.outage_intervals ?? [];
  if (outages.length) {
    if (y > 230) {
      doc.addPage();
      y = 20;
    }
    await addTable(
      doc,
      y,
      [["Station", "Started (UTC)", "Ended (UTC)", "Duration (min)", "Ongoing"]],
      outages.map((o) => [
        o.station_code.toUpperCase(),
        fmtUtc(o.started_at),
        o.ended_at ? fmtUtc(o.ended_at) : "—",
        fmtNum(o.duration_min, 0),
        o.ongoing ? "Yes" : "No",
      ]),
      "Outage intervals",
    );
  }

  addFooter(doc);
  const scope = analysis.station_code ?? "network";
  triggerDownload(doc.output("blob"), `cors_uptime_${scope}_${analysis.hours}h.pdf`);
}

export async function downloadGicReportPdf(report: GicReport) {
  const doc = await createDoc("GIC Monitor Report", `${report.station_id} · ${report.period_label}`);
  let y = 40;
  doc.setFontSize(9);
  doc.text(`Window: ${fmtUtc(report.window_start)} → ${fmtUtc(report.window_end)}`, 14, y);
  y += 5;
  doc.text(`Samples: ${report.sample_count}`, 14, y);
  y += 8;

  if (report.coverage) {
    y = await addTable(doc, y, [["Observation coverage", "Value"]], [
      ["Stored / valid records", `${report.coverage.records} / ${report.coverage.valid_records}`],
      ["Expected sampling cadence (s)", report.coverage.cadence_seconds == null ? "Unknown" : String(report.coverage.cadence_seconds)],
      ["Missing data (%)", report.coverage.missing_pct == null ? "Unknown; cadence required" : String(report.coverage.missing_pct)],
      ["Duration method", report.duration_method ?? "Observed adjoining intervals only"],
    ], "Data quality and coverage");
  }
  if (report.statistics) {
    const s = report.statistics;
    y = await addTable(
      doc,
      y,
      [["Metric", "Value"]],
      [
        ["Peak |GIC| (A)", fmtNum(s.peak_abs_a, 2)],
        ["Peak time (UTC)", fmtUtc(s.peak_time)],
        ["Mean GIC (A)", fmtNum(s.mean_a, 2)],
        ["Std dev (A)", fmtNum(s.std_a, 2)],
        ["95th percentile |GIC| (A)", fmtNum(s.p95_abs_a, 2)],
        [`Events >= ${report.event_threshold_a ?? 10} A (monitoring)`, String(report.events.length)],
      ],
      "Statistics",
    );
  }

  if (report.band_minutes.length) {
    y = await addTable(
      doc,
      y,
      [["Monitoring category", "Observed minutes", "Samples"]],
      report.band_minutes.map((b) => [b.level, String(b.minutes), String(b.samples)]),
      "Monitoring category occupancy",
    );
  }

  if (report.events.length) {
    if (y > 230) {
      doc.addPage();
      y = 20;
    }
    y = await addTable(
      doc,
      y,
      [["Start (UTC)", "Duration (min)", "Peak (A)", "Band"]],
      report.events.map((e) => [
        fmtUtc(e.start),
        fmtNum(e.duration_min, 0),
        fmtNum(e.peak_gic_a, 2),
        e.level,
      ]),
      "Large-GIC events",
    );
  }

  if (report.interpretation.length) {
    if (y > 250) {
      doc.addPage();
      y = 20;
    }
    doc.setFont("helvetica", "bold");
    doc.text("Interpretation", 14, y);
    y += 5;
    doc.setFont("helvetica", "normal");
    for (const note of report.interpretation) {
      const lines = doc.splitTextToSize(`• ${note}`, 182);
      for (const line of lines as string[]) {
        if (y > 276) { doc.addPage(); y = 20; }
        doc.text(line, 14, y);
        y += 4.5;
      }
      y += 2;
    }
  }

  addFooter(doc);
  triggerDownload(
    doc.output("blob"),
    `gic_${report.station_id.toLowerCase()}_${report.period}_report.pdf`,
  );
}

export async function downloadAnomalyReportPdf(days: AnomalyDay[], thresholdPct: number) {
  const flagged = days.filter((d) => d.anomaly);
  const doc = await createDoc("TEC Anomaly Report", `${thresholdPct}th percentile threshold`);
  let y = 40;
  doc.setFontSize(9);
  doc.text(`Archive days: ${days.length} · Anomaly days: ${flagged.length}`, 14, y);
  y += 8;

  if (flagged.length) {
    await addTable(
      doc,
      y,
      [["Date", "Mean VTEC", "Threshold", "Kp", "Dst", "Storm", "TEC response"]],
      flagged.slice(0, 50).map((d) => [
        d.date,
        fmtNum(d.mean_vtec, 2),
        fmtNum(d.threshold, 2),
        d.kp != null ? fmtNum(d.kp, 1) : "—",
        d.dst != null ? fmtNum(d.dst, 0) : "—",
        d.storm_flag ? "Yes" : "No",
        (d.tec_response ?? "—").slice(0, 40),
      ]),
      "Flagged anomaly days",
    );
  } else {
    doc.text("No anomaly days in the selected archive range.", 14, y);
  }

  addFooter(doc);
  triggerDownload(doc.output("blob"), `tec_anomalies_${thresholdPct}pct.pdf`);
}

/** ZINGSA Space Weather Advisory Centre statement PDF (measurement-traceable text only). */
export async function downloadAdvisoryCentrePdf(assessment: {
  advisory_id: string;
  issued_utc: string;
  issued_cat: string;
  advisory_level: string;
  advisory_label: string;
  confidence: { label: string; rationale: string };
  statement: { body: string; plain_text?: string; attribution?: string };
  tracks: Record<string, { evidence?: string[] }>;
  stakeholders: { title: string; advice: string }[];
  next_review_utc?: string;
  forecast_note?: string;
}) {
  const doc = await createDoc(
    "Space Weather Advisory",
    `${assessment.advisory_level} — ${assessment.advisory_label}`,
  );
  let y = 40;
  const write = (text: string, bold = false, size = 9) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    const lines: string[] = doc.splitTextToSize(text, 182);
    for (const line of lines) {
      if (y > 276) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, 14, y);
      y += bold ? 5.2 : 4.6;
    }
    y += 2.5;
  };

  write(`Reference: ${assessment.advisory_id}`, true, 11);
  write(`Issued: ${fmtUtc(assessment.issued_utc)} · ${assessment.issued_cat}`);
  write(`Status: ${assessment.advisory_level} — ${assessment.advisory_label}`, true, 11);
  write(assessment.statement.body);
  if (assessment.forecast_note) {
    write("Forecast note", true);
    write(assessment.forecast_note);
  }
  write("Evidence (observed tracks)", true);
  for (const track of Object.values(assessment.tracks || {})) {
    for (const line of track.evidence || []) write(`• ${line}`);
  }
  write("Stakeholder guidance", true);
  for (const item of assessment.stakeholders || []) {
    write(item.title, true);
    write(item.advice);
  }
  write("Confidence", true);
  write(`${assessment.confidence.label} — ${assessment.confidence.rationale}`);
  if (assessment.next_review_utc) write(`Next review: ${fmtUtc(assessment.next_review_utc)}`);
  write(assessment.statement.attribution || "ZINGSA Space Science Department — Space Weather Advisory Centre");
  write(
    "This product separates global geomagnetic hazard from Zimbabwe GNSS reliability. Solar-wind speed alone is never classified as a geomagnetic storm.",
  );

  addFooter(doc);
  triggerDownload(doc.output("blob"), `${assessment.advisory_id}.pdf`);
}
