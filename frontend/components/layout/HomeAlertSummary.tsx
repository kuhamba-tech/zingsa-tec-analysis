"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getEarlyWarningSnapshot } from "@/lib/api";
import type { EarlyWarningSnapshot } from "@/lib/earlyWarningTypes";
import { scheduleSecondary } from "@/lib/loadBudget";

function tone(severity: string): string {
  if (severity === "severe") return "banner-alert";
  if (severity === "warning" || severity === "watch") return "banner-warn";
  if (severity === "advisory") return "banner-info";
  return "banner-info";
}

/** Compact National Dashboard summary — details live on /storm-watch/. */
export default function HomeAlertSummary() {
  const [snapshot, setSnapshot] = useState<EarlyWarningSnapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const payload = await getEarlyWarningSnapshot(48, false);
        if (cancelled) return;
        setSnapshot(payload);
        setUnavailable(!Number.isInteger(payload.summary?.active_count) || Boolean(payload.diagnostics?.rtsw_error));
      } catch {
        if (!cancelled) setUnavailable(true);
      } finally {
        pending = false;
      }
    };
    const cancelInitial = scheduleSecondary(() => { void refresh(); });
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      cancelInitial();
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const summary = snapshot?.summary;
  const count = summary?.active_count ?? 0;
  const severity = summary?.highest_severity ?? "none";
  const label = unavailable
    ? count > 0
      ? `Alert status unavailable · last response listed ${count} active`
      : "Space-weather alert status unavailable"
    : !snapshot
      ? "Checking space-weather alerts…"
      : count > 0
        ? `${count} active alert${count === 1 ? "" : "s"} · highest severity ${severity}`
        : "No active space-weather alerts";

  return (
    <section className="home-storm-alerts" aria-label="Space weather alert summary">
      <Link
        href="/storm-watch/"
        className={`banner ${unavailable ? "banner-warn" : tone(severity)} home-storm-alert`}
        style={{ textDecoration: "none", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "0.45rem 0.65rem" }}
      >
        <span className="home-storm-alert-label">Alerts</span>
        <span className="home-storm-alert-msg" role="status">{label}</span>
      </Link>
      <p className="home-storm-alert-foot">
        <Link href="/storm-watch/">Open Alerts Centre</Link>
      </p>
    </section>
  );
}
