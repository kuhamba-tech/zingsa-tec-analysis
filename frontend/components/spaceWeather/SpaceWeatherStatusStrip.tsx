"use client";

import type { SpaceWeatherAudience } from "@/lib/spaceWeatherAudience";
import { observationEpoch } from "@/lib/monitoringStatus";
import type { LiveStationCounts } from "@/lib/liveStationStatus";
import type { SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";

type Props = {
  sw: SpaceWeatherCurrent | null;
  solar: SolarActivityFull | null;
  liveStationCounts?: LiveStationCounts | null;
  now: number;
  audience: SpaceWeatherAudience;
  onAudienceChange: (next: SpaceWeatherAudience) => void;
  onJumpTab?: (tab: number) => void;
};

function ageMinutes(timestamp: string | null | undefined, now: number): number | null {
  const epoch = observationEpoch(timestamp);
  if (epoch == null || !Number.isFinite(now)) return null;
  return Math.max(0, Math.round((now - epoch) / 60_000));
}

function ageTone(age: number | null): "live" | "delayed" | "stale" | "unknown" {
  if (age == null) return "unknown";
  if (age < 15) return "live";
  if (age < 60) return "delayed";
  return "stale";
}

function conditionFromKp(kp: number | null): { label: string; tone: string } {
  if (kp == null) return { label: "Kp n/a", tone: "unknown" };
  if (kp >= 5) return { label: "Storm G1+", tone: "alert" };
  if (kp >= 4) return { label: "Active", tone: "warn" };
  if (kp >= 3) return { label: "Unsettled", tone: "warn" };
  return { label: "Quiet", tone: "live" };
}

/**
 * Sticky “what now?” strip: Quiet/Watch/Storm + key indices + Public/Engineers toggle.
 */
export default function SpaceWeatherStatusStrip({
  sw,
  solar,
  liveStationCounts,
  now,
  audience,
  onAudienceChange,
  onJumpTab,
}: Props) {
  const kp = sw?.kp ?? null;
  const dst = sw?.dst ?? null;
  const flare = solar?.flare_class?.trim() || "—";
  const risk = sw?.gnss_risk ?? "—";
  const snapAge = ageMinutes(sw?.updated_utc, now);
  const solarAge = ageMinutes(solar?.updated, now);
  const condition = conditionFromKp(kp);
  const corsOnline =
    liveStationCounts != null
      ? liveStationCounts.online
      : typeof sw?.stations_online === "number"
        ? sw.stations_online
        : null;
  const corsTotal = liveStationCounts?.total ?? 19;
  const cors =
    corsOnline != null ? `${corsOnline}/${corsTotal}` : "—";
  const localGap = corsOnline != null && corsOnline < 8;
  const staleLocal = snapAge != null && snapAge >= 30;

  return (
    <div className="sw-status-strip" role="region" aria-label="Space weather status now">
      <div className="sw-status-strip-main">
        <button
          type="button"
          className={`sw-status-condition sw-status-condition-${condition.tone}`}
          onClick={() => onJumpTab?.(0)}
          title="Open Live Metric Timelines"
        >
          <span className="sw-status-condition-label">Now</span>
          <strong>{condition.label}</strong>
        </button>

        <div className="sw-status-chips" role="list">
          <button type="button" className="sw-status-chip" role="listitem" onClick={() => onJumpTab?.(0)}>
            <span>Kp</span>
            <strong>{kp != null ? kp.toFixed(1) : "—"}</strong>
          </button>
          <button type="button" className="sw-status-chip" role="listitem" onClick={() => onJumpTab?.(0)}>
            <span>Dst</span>
            <strong>{dst != null ? `${Math.round(dst)} nT` : "—"}</strong>
          </button>
          <button type="button" className="sw-status-chip" role="listitem" onClick={() => onJumpTab?.(1)}>
            <span>Flare</span>
            <strong>{flare}</strong>
          </button>
          <button type="button" className="sw-status-chip" role="listitem" onClick={() => onJumpTab?.(2)}>
            <span>CORS</span>
            <strong>{cors}</strong>
          </button>
          <button type="button" className="sw-status-chip" role="listitem" onClick={() => onJumpTab?.(0)}>
            <span>GNSS risk</span>
            <strong>{risk}</strong>
          </button>
        </div>

        <div className="sw-status-ages" aria-label="Data freshness">
          <span className={`sw-age-badge sw-age-${ageTone(snapAge)}`}>
            Indices {snapAge != null ? `${snapAge}m` : "n/a"}
          </span>
          <span className={`sw-age-badge sw-age-${ageTone(solarAge)}`}>
            Solar {solarAge != null ? `${solarAge}m` : "n/a"}
          </span>
        </div>

        <div className="sw-audience-toggle" role="group" aria-label="Reading mode">
          <button
            type="button"
            className={audience === "public" ? "is-active" : undefined}
            aria-pressed={audience === "public"}
            onClick={() => onAudienceChange("public")}
          >
            Public
          </button>
          <button
            type="button"
            className={audience === "engineers" ? "is-active" : undefined}
            aria-pressed={audience === "engineers"}
            onClick={() => onAudienceChange("engineers")}
          >
            Engineers
          </button>
        </div>
      </div>

      {(localGap || staleLocal) && (
        <div className="sw-local-gap-banner" role="status">
          {localGap
            ? `Local data gap: only ${corsOnline} of 19 ZINGSA CORS stations are connected. Treat Zimbabwe TEC/S4 as incomplete until coverage recovers.`
            : `Local / index snapshot is ${snapAge} minutes old. Prefer live observation times on each card before changing operations.`}
        </div>
      )}
    </div>
  );
}
