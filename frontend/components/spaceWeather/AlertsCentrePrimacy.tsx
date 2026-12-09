"use client";

import Link from "next/link";
import { buildHomeStormAlerts, shouldShowHomeStormAlerts } from "@/lib/homeStormAlerts";
import type { EarlyWarningSnapshot } from "@/lib/earlyWarningTypes";
import type { EkfAlert, EkfStatus, SpaceWeatherCurrent } from "@/lib/types";

type Props = {
  sw: SpaceWeatherCurrent | null;
  ekf: EkfStatus | null;
  ekfAlerts: EkfAlert[];
  snapshot: EarlyWarningSnapshot | null;
};

/**
 * Sticky triage strip for Alerts Centre — observed storm vs EKF residual vs feed count.
 * Not charts; not Advisory publish workflow.
 */
export default function AlertsCentrePrimacy({ sw, ekf, ekfAlerts, snapshot }: Props) {
  const stormVisible = shouldShowHomeStormAlerts(sw);
  const stormAlerts = stormVisible ? buildHomeStormAlerts(sw) : [];
  const stormSeverity = stormAlerts.some((a) => a.severity === "alert") ? "alert" : "warn";
  const stormMessage = stormAlerts.map((a) => a.message).join(" · ");

  const activeEkf = (ekf?.alerts?.length ? ekf.alerts : ekfAlerts).filter(
    (a) => !a.acknowledged_status && a.severity !== "Low",
  );
  const ekfBanner =
    ekf?.banner?.trim() ||
    (activeEkf[0]
      ? `Possible geomagnetic storm or ionospheric disturbance detected. The observed value has deviated significantly from the Extended Kalman Filter prediction (${activeEkf[0].parameter_label}).`
      : null);
  const ekfSeverity = activeEkf.some((a) => a.severity === "Severe" || a.severity === "High")
    ? "alert"
    : "warn";
  const needsAdvisory = activeEkf.some((a) => a.severity === "Severe" || a.severity === "High")
    || stormAlerts.some((a) => a.severity === "alert");

  const activeCount = snapshot?.summary?.active_count ?? snapshot?.active?.length ?? 0;
  const highest = snapshot?.summary?.highest_severity ?? "none";

  if (!stormVisible && !ekfBanner && activeCount === 0) {
    return (
      <section className="alerts-primacy alerts-primacy--quiet" aria-label="Current alert status">
        <div className="banner banner-info" role="status">
          <strong>Triage status</strong>
          <span> — Quiet: no observed storm threshold and no unacknowledged EKF residual above Low.</span>
        </div>
        <p className="alerts-primacy-roles">
          Alerts Centre = operational triage ·{" "}
          <Link href="/space-weather/">Live Space Weather</Link> = charts &amp; indices ·{" "}
          <Link href="/space-weather/advisory-centre/">Advisory Centre</Link> = formal sector products
        </p>
      </section>
    );
  }

  return (
    <section className="alerts-primacy" aria-label="Current alert primacy">
      {stormVisible && stormMessage && (
        <div
          className={`banner ${stormSeverity === "alert" ? "banner-alert" : "banner-warn"}`}
          role="alert"
        >
          <strong>Observed storm (Kp / Dst)</strong>
          <span> — {stormMessage}</span>
          {" "}
          <a href="#observed-storm-status">Jump to status</a>
        </div>
      )}
      {ekfBanner && (
        <div
          className={`banner ${ekfSeverity === "alert" ? "banner-alert" : "banner-warn"}`}
          role="alert"
        >
          <strong>EKF residual</strong>
          <span> — {ekfBanner}</span>
          {activeEkf[0] && (
            <span>
              {" "}
              (obs {activeEkf[0].observed_value ?? "—"} · pred {activeEkf[0].ekf_predicted_value ?? "—"} ·{" "}
              {activeEkf[0].severity})
            </span>
          )}
          {" "}
          <a href="#ekf-residual-log">Open residual log</a>
        </div>
      )}
      {activeCount > 0 && (
        <div className="banner banner-warn" role="status">
          <strong>Feed alerts</strong>
          <span>
            {" "}
            — {activeCount} active · highest severity {highest}
          </span>
          {" "}
          <a href="#alerts-activity">View Active list</a>
        </div>
      )}
      {needsAdvisory && (
        <div className="banner banner-info" role="status">
          <strong>Next step</strong>
          <span> — High/Severe conditions may warrant a formal sector statement.</span>
          {" "}
          <Link href="/space-weather/advisory-centre/">Issue / review Advisory</Link>
          {" · "}
          <Link href="/space-weather/">Check Live Space Weather charts</Link>
        </div>
      )}
      <p className="alerts-primacy-roles">
        Observed storm = Kp/Dst thresholds · EKF residual = filter prediction error · Advisory = publishable product
      </p>
    </section>
  );
}
