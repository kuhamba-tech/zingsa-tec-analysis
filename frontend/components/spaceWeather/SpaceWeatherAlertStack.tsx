"use client";

import Link from "next/link";
import { buildHomeStormAlerts, shouldShowHomeStormAlerts } from "@/lib/homeStormAlerts";
import type { LiveStationCounts } from "@/lib/liveStationStatus";
import { observationEpoch } from "@/lib/monitoringStatus";
import type { EkfStatus, SpaceWeatherCurrent } from "@/lib/types";

type Props = {
  sw: SpaceWeatherCurrent | null;
  ekf?: EkfStatus | null;
  liveStationCounts?: LiveStationCounts | null;
  now?: number;
  onJumpTab?: (tab: number) => void;
};

/**
 * Single top alert stack for Live Space Weather:
 * geomagnetic storm (Kp/Dst) + EKF residual banner + local CORS/data gap.
 */
export default function SpaceWeatherAlertStack({
  sw,
  ekf = null,
  liveStationCounts = null,
  now = Date.now(),
  onJumpTab,
}: Props) {
  const stormVisible = shouldShowHomeStormAlerts(sw);
  const stormAlerts = stormVisible ? buildHomeStormAlerts(sw) : [];
  const stormSeverity = stormAlerts.some((a) => a.severity === "alert") ? "alert" : "warn";
  const stormMessage = stormAlerts.map((a) => a.message).join(" · ");

  const activeEkf = (ekf?.alerts ?? []).filter(
    (a) => !a.acknowledged_status && a.severity !== "Low",
  );
  const ekfBanner =
    ekf?.banner?.trim() ||
    (activeEkf[0]
      ? `Possible geomagnetic disturbance detected: ${activeEkf[0].parameter_label} observed value differs significantly from EKF prediction.`
      : null);
  const ekfSeverity = activeEkf.some((a) => a.severity === "Severe" || a.severity === "High")
    ? "alert"
    : "warn";

  const corsOnline =
    liveStationCounts != null
      ? liveStationCounts.online
      : typeof sw?.stations_online === "number"
        ? sw.stations_online
        : null;
  const snapEpoch = observationEpoch(sw?.updated_utc);
  const snapAgeMin =
    snapEpoch != null && Number.isFinite(now)
      ? Math.max(0, Math.round((now - snapEpoch) / 60_000))
      : null;
  const localGap = corsOnline != null && corsOnline < 8;
  const staleLocal = snapAgeMin != null && snapAgeMin >= 30;
  const gapMessage = localGap
    ? `Local data gap: only ${corsOnline} of 19 ZINGSA CORS stations are connected. Treat Zimbabwe TEC/S4 as incomplete until coverage recovers.`
    : staleLocal
      ? `Local / index snapshot is ${snapAgeMin} minutes old. Prefer live observation times on each card before changing operations.`
      : null;

  if (!stormVisible && !ekfBanner && !gapMessage) return null;

  return (
    <section className="sw-alert-stack" aria-label="Space weather alerts">
      {stormVisible && stormMessage && (
        <div
          className={`banner ${stormSeverity === "alert" ? "banner-alert" : "banner-warn"}`}
          role="alert"
        >
          <strong>Storm alert</strong>
          <span> — {stormMessage}</span>
          {" "}
          <Link href="/storm-watch/" prefetch={false}>Open Alerts</Link>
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
              ({activeEkf[0].parameter_label}: obs {activeEkf[0].observed_value ?? "—"}, pred{" "}
              {activeEkf[0].ekf_predicted_value ?? "—"}, sev {activeEkf[0].severity})
            </span>
          )}
          {" "}
          <button type="button" className="btn" onClick={() => onJumpTab?.(0)}>
            View timelines
          </button>
        </div>
      )}
      {gapMessage && (
        <div className="banner banner-warn" role="status">
          <strong>Local coverage</strong>
          <span> — {gapMessage}</span>
          {" "}
          <button type="button" className="btn" onClick={() => onJumpTab?.(2)}>
            Zimbabwe tab
          </button>
        </div>
      )}
    </section>
  );
}
