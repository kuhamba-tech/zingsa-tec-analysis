"use client";

import { useEffect, useMemo, useState } from "react";
import { getUptimeMonitor, type UptimeMonitorReport } from "@/lib/api";

function cat(value: string | null) {
  if (!value) return "Awaiting first check";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Harare",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}

function duration(start: string, end: string | null, now: number) {
  const startMs = Date.parse(start);
  const endMs = end ? Date.parse(end) : now;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "Unknown";
  const seconds = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h`;
  }
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function durationMinutes(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  const end = new Date(Date.UTC(1970, 0, 1) + value * 60000);
  return Number.isFinite(end.getTime()) ? duration("1970-01-01T00:00:00Z", end.toISOString(), 0) : "—";
}

function eventLabel(eventType: string) {
  return eventType === "DOWN" ? "DOWN" : "UP";
}

export default function UptimeMonitoringPanel({ hours, station }: { hours: number; station: string }) {
  const [report, setReport] = useState<UptimeMonitorReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  const [filter, setFilter] = useState<"all" | "down" | "recovered">("all");
  useEffect(() => {
    let cancelled = false;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = await getUptimeMonitor(hours, station || undefined);
        if (!cancelled) { setReport(next); setFailed(false); }
      } catch { if (!cancelled) setFailed(true); }
      finally { busy = false; }
    };
    void refresh();
    setNow(Date.now());
    const poll = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { cancelled = true; window.clearInterval(poll); window.clearInterval(clock); };
  }, [hours, station]);
  const healthy = !failed && report?.status === "monitoring";
  const healthLabel = failed
    ? "Unavailable"
    : !report
      ? "Checking"
      : healthy
        ? "Operational"
        : report.status === "stopped"
          ? "Worker stopped"
          : "Communication problem";
  const events = useMemo(() => {
    const rows = report?.events ?? [];
    if (filter === "down") return rows.filter((event) => event.event_type === "DOWN");
    if (filter === "recovered") return rows.filter((event) => Boolean(event.ended_at));
    return rows;
  }, [filter, report?.events]);
  const activeIncidents = report?.active_incidents
    ?? (report?.events ?? []).filter((event) => !event.ended_at && event.event_type === "DOWN").length;
  const meanRepair = report?.mean_repair_minutes ?? null;

  return <section className="card uptime-monitor-panel" aria-labelledby="recent-station-events">
    <div className="uptime-monitor-heading">
      <div>
        <h3 id="recent-station-events">Recent Station Events</h3>
        <p>Confirmed transitions from the monitoring database. Initially offline stations establish a baseline and do not create DOWN events.</p>
      </div>
      <span className={`uptime-health-badge${healthy ? " is-healthy" : ""}`} role="status">
        {failed ? "Monitor unavailable" : !report ? "Checking monitor..." : healthy ? `Monitoring active · ${report.tracked} stations` : report.status === "stopped" ? "Monitoring worker stopped" : "Communication problem"}
      </span>
    </div>
    <div className="uptime-kpi-grid">
      <div className="uptime-kpi"><span>Active incidents</span><strong className={activeIncidents ? "is-danger" : "is-good"}>{activeIncidents}</strong><small>Confirmed and unresolved</small></div>
      <div className="uptime-kpi"><span>Mean time to repair</span><strong>{durationMinutes(meanRepair)}</strong><small>{report?.resolved_incidents ?? 0} resolved incidents</small></div>
      <div className="uptime-kpi"><span>Monitoring health</span><strong className={healthy ? "is-good" : "is-warning"}>{healthLabel}</strong><small>Last worker check: {cat(report?.checked_at ?? null)}</small></div>
    </div>
    {report?.error && <p className="banner banner-warn" role="alert">{report.error}</p>}
    <div className="uptime-event-toolbar" role="tablist" aria-label="Station event filter">
      {(["all", "down", "recovered"] as const).map((value) => <button key={value} type="button" className={`home-map-layer-btn${filter === value ? " is-active" : ""}`} onClick={() => setFilter(value)} role="tab" aria-selected={filter === value}>{value === "all" ? "All events" : value === "down" ? "Down" : "Recovered"}</button>)}
    </div>
    <div className="uptime-events-table-wrap"><table className="uptime-events-table">
      <thead><tr>{["Station", "Event / time (CAT)", "Outage duration", "Incident"].map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{events.map(event => <tr key={event.id}>
        <td><strong>{event.station_code.toUpperCase()}</strong><small>{event.station_name}</small></td>
        <td><span className={`uptime-event-pill ${event.event_type === "DOWN" ? "is-down" : "is-up"}`}>{eventLabel(event.event_type)}</span><small>{cat(event.time)}</small></td>
        <td>{duration(event.started_at, event.ended_at, now)}</td>
        <td><span className={`uptime-incident-state ${event.ended_at ? "is-resolved" : "is-open"}`}>{event.ended_at ? "Resolved" : "Open"}</span></td>
      </tr>)}</tbody>
    </table></div>
    {report && !events.length && <p className="uptime-empty-state">No events match this filter in the selected period.</p>}
  </section>;
}
