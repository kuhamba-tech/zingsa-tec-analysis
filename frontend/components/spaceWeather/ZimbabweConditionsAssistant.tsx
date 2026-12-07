"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  getCachedSpaceWeather,
  getEkfStatus,
  getLiveStationReadings,
  getSolarActivity,
  getSpaceWeather,
  sendChat,
} from "@/lib/api";
import { safeClipboardWrite } from "@/lib/safeClipboard";
import type { EkfStatus, SolarActivityFull, SpaceWeatherCurrent } from "@/lib/types";
import {
  buildZimbabweConditionsBrief,
  ZIMBABWE_BRIEF_PROMPT,
} from "@/lib/zimbabweConditionsBrief";
import {
  buildWmoOperatorPack,
  type StationVtecSample,
} from "@/lib/wmoSpaceWeatherGuidance";
import styles from "./ZimbabweConditionsAssistant.module.css";

type Props = {
  sw?: SpaceWeatherCurrent | null;
  solar?: SolarActivityFull | null;
  ekf?: EkfStatus | null;
  liveMeanVtec?: number | null;
  stationsOnline?: number | null;
  stationsTotal?: number | null;
  /** When true, self-loads live readings and uses compact shell for AskSpaceWeather modal. */
  embedded?: boolean;
};

/**
 * AI-native operator brief: always grounded in live readings,
 * with optional OpenAI refinement through the existing /chat assistant.
 */
export default function ZimbabweConditionsAssistant({
  sw: swProp = null,
  solar: solarProp = null,
  ekf: ekfProp = null,
  liveMeanVtec: liveMeanVtecProp = null,
  stationsOnline: stationsOnlineProp = null,
  stationsTotal: stationsTotalProp = null,
  embedded = false,
}: Props) {
  const [sw, setSw] = useState<SpaceWeatherCurrent | null>(swProp);
  const [solar, setSolar] = useState<SolarActivityFull | null>(solarProp ?? null);
  const [ekf, setEkf] = useState<EkfStatus | null>(ekfProp ?? null);
  const [liveMeanVtec, setLiveMeanVtec] = useState<number | null>(liveMeanVtecProp);
  const [stationsOnline, setStationsOnline] = useState<number | null>(stationsOnlineProp);
  const [stationsTotal, setStationsTotal] = useState<number | null>(stationsTotalProp);
  const [stationVtec, setStationVtec] = useState<StationVtecSample[] | null>(null);
  const [brief, setBrief] = useState("");
  const [source, setSource] = useState<"live" | "ai" | "">("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!embedded) {
      setSw(swProp);
      setSolar(solarProp ?? null);
      setEkf(ekfProp ?? null);
      setLiveMeanVtec(liveMeanVtecProp);
      setStationsOnline(stationsOnlineProp);
      setStationsTotal(stationsTotalProp);
    }
  }, [
    embedded,
    swProp,
    solarProp,
    ekfProp,
    liveMeanVtecProp,
    stationsOnlineProp,
    stationsTotalProp,
  ]);

  const loadStationGradient = async (): Promise<StationVtecSample[] | null> => {
    try {
      const rows = await getLiveStationReadings();
      const samples = rows
        .map((row) => {
          const vtec = row.latest_vtec ?? row.mean_vtec;
          if (vtec == null || !Number.isFinite(vtec) || vtec <= 0) return null;
          return { station: row.station, vtec };
        })
        .filter((row): row is StationVtecSample => row != null);
      return samples.length ? samples : null;
    } catch {
      return null;
    }
  };

  const applyLiveBundle = async () => {
    const nextSw = getCachedSpaceWeather() ?? (await getSpaceWeather(false));
    const [nextSolar, nextEkf, nextStations] = await Promise.all([
      getSolarActivity(false, false).catch(() => null),
      getEkfStatus().catch(() => null),
      loadStationGradient(),
    ]);
    setSw(nextSw);
    setSolar(nextSolar);
    setEkf(nextEkf);
    setLiveMeanVtec(nextSw?.mean_vtec ?? null);
    setStationsOnline(nextSw?.stations_online ?? null);
    setStationsTotal(nextSw?.stations_total ?? null);
    setStationVtec(nextStations);
    return {
      sw: nextSw,
      solar: nextSolar,
      ekf: nextEkf,
      liveMeanVtec: nextSw?.mean_vtec ?? null,
      stationsOnline: nextSw?.stations_online ?? null,
      stationsTotal: nextSw?.stations_total ?? null,
      stationVtec: nextStations,
    };
  };

  useEffect(() => {
    if (!embedded) return;
    let active = true;
    void applyLiveBundle()
      .then((bundle) => {
        if (!active) return;
        setBrief(buildZimbabweConditionsBrief(bundle));
        setSource("live");
        setNote("Measured platform readings only — WMO-1197 framed, nothing invented.");
      })
      .catch((error) => {
        if (!active) return;
        setNote(
          error instanceof Error
            ? `Could not load live readings (${error.message}).`
            : "Could not load live readings.",
        );
      });
    return () => {
      active = false;
    };
    // Load once when the embedded panel mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded]);

  useEffect(() => {
    if (embedded) return;
    let active = true;
    void loadStationGradient().then((samples) => {
      if (active) setStationVtec(samples);
    });
    return () => {
      active = false;
    };
  }, [embedded, swProp?.updated_utc]);

  const input = { sw, solar, ekf, liveMeanVtec, stationsOnline, stationsTotal, stationVtec };

  useEffect(() => {
    if (embedded) return;
    // Keep the grounded brief current when live cards refresh.
    if (source === "ai") return;
    setBrief(buildZimbabweConditionsBrief(input));
    setSource("live");
    // Intentionally recompute from the latest live props only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sw, solar, ekf, liveMeanVtec, stationsOnline, stationsTotal, stationVtec, source, embedded]);

  const wmoPack = useMemo(
    () =>
      buildWmoOperatorPack({
        sw,
        solar,
        liveMeanVtec,
        stationsOnline,
        stationsTotal,
        stationVtec,
      }),
    [sw, solar, liveMeanVtec, stationsOnline, stationsTotal, stationVtec],
  );

  const refreshLive = async () => {
    setBusy(true);
    setCopied(false);
    try {
      const bundle = embedded
        ? await applyLiveBundle()
        : { ...input, stationVtec: (await loadStationGradient()) ?? stationVtec };
      if (!embedded) setStationVtec(bundle.stationVtec ?? null);
      setBrief(buildZimbabweConditionsBrief(bundle));
      setSource("live");
      setNote(embedded ? "Updated from live platform readings." : "Updated from live metric cards.");
    } catch (error) {
      setNote(
        error instanceof Error
          ? `Refresh failed (${error.message}).`
          : "Refresh failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const refineWithAi = async () => {
    setBusy(true);
    setNote("");
    setCopied(false);
    try {
      const grounded = buildZimbabweConditionsBrief(input);
      const res = await sendChat([
        {
          role: "user",
          content: `${ZIMBABWE_BRIEF_PROMPT}\n\nGrounded draft already computed on the dashboard (use these numbers; do not invent others):\n${grounded}`,
        },
      ]);
      setBrief(res.reply || grounded);
      setSource("ai");
      if (!res.context_injected) {
        setNote("AI reply returned, but little live context was injected by the API.");
      } else if (/OPENAI_API_KEY|not configured/i.test(res.reply)) {
        setBrief(grounded);
        setSource("live");
        setNote("OpenAI is not configured on the API. Showing the live grounded brief instead.");
      } else {
        setNote("Refined with the ZGIIS AI assistant using live injected context.");
      }
    } catch (error) {
      const grounded = buildZimbabweConditionsBrief(input);
      setBrief(grounded);
      setSource("live");
      setNote(
        error instanceof Error
          ? `AI refine failed (${error.message}). Showing the live grounded brief.`
          : "AI refine failed. Showing the live grounded brief.",
      );
    } finally {
      setBusy(false);
    }
  };

  const copyBrief = async () => {
    const ok = await safeClipboardWrite(brief);
    setCopied(ok);
    setNote(ok ? "Brief copied for operator review." : "Could not copy to the clipboard.");
  };

  return (
    <section
      id="zimbabwe-conditions"
      className={`${embedded ? styles.shellEmbedded : `card ${styles.shell}`}`}
      aria-label="Zimbabwe conditions AI brief"
    >
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>Zimbabwe conditions assistant</h2>
          <p className={styles.subtitle}>
            AI-native brief grounded in live readings, framed with WMO-No. 1197 Ch.6 themes
            (GNSS dual-use, scintillation, VTEC gradients, Sun→Earth timing, sector awareness).
          </p>
        </div>
        {!embedded && (
          <Link href="/ai-assistant/" prefetch={false} className={styles.openLink}>
            Open full AI Assistant →
          </Link>
        )}
      </div>

      <div className={styles.wmoStrip} aria-label="WMO-aligned live advisories">
        <div className={`${styles.wmoChip} ${styles[`lvl_${wmoPack.stage.id === "quiet" ? "quiet" : "watch"}`]}`}>
          <strong>Stage</strong>
          <span>{wmoPack.stage.title}</span>
        </div>
        <div className={`${styles.wmoChip} ${styles[`lvl_${wmoPack.epb.inWindow ? "watch" : "quiet"}`]}`}>
          <strong>EPB window</strong>
          <span>{wmoPack.epb.inWindow ? "Open (evening CAT)" : "Closed"}</span>
        </div>
        <div
          className={`${styles.wmoChip} ${styles[`lvl_${wmoPack.s4?.level ?? "quiet"}`]}`}
        >
          <strong>S4 PNT</strong>
          <span>
            {wmoPack.s4
              ? `${wmoPack.s4.s4.toFixed(2)} · ${wmoPack.s4.condition}`
              : "Unavailable"}
          </span>
        </div>
        <div
          className={`${styles.wmoChip} ${styles[`lvl_${wmoPack.gradient?.level ?? "quiet"}`]}`}
        >
          <strong>VTEC gradient</strong>
          <span>
            {wmoPack.gradient
              ? `${wmoPack.gradient.rangeTecu.toFixed(1)} TECU · ${wmoPack.gradient.stationCount} sites`
              : "Need ≥3 stations"}
          </span>
        </div>
      </div>

      <div className={styles.sectorRow} aria-label="Sector awareness">
        {wmoPack.sectors.map((sector) => (
          <div key={sector.sector} className={`${styles.sectorChip} ${styles[`lvl_${sector.level}`]}`}>
            <strong>{sector.sector}</strong>
            <span>{sector.level}</span>
          </div>
        ))}
      </div>

      <div className={styles.actions}>
        <button type="button" className="btn" onClick={() => void refreshLive()} disabled={busy}>
          Refresh from live data
        </button>
        <button type="button" className="btn" onClick={() => void refineWithAi()} disabled={busy}>
          {busy ? "Asking AI…" : "Refine with AI"}
        </button>
        <button type="button" className="btn" onClick={() => void copyBrief()} disabled={!brief || busy}>
          {copied ? "Copied" : "Copy brief"}
        </button>
      </div>

      <div className={styles.meta} role="status">
        Source: {source === "ai" ? "AI refined + live context" : "Live grounded brief"}
        {note ? ` · ${note}` : ""}
      </div>

      <pre className={styles.brief}>{brief || "Waiting for live Space Weather readings…"}</pre>
    </section>
  );
}
