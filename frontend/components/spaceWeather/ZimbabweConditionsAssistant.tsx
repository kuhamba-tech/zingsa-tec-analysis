"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  getCachedSpaceWeather,
  getEkfStatus,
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

  const applyLiveBundle = async () => {
    const nextSw = getCachedSpaceWeather() ?? (await getSpaceWeather(false));
    const [nextSolar, nextEkf] = await Promise.all([
      getSolarActivity(false, false).catch(() => null),
      getEkfStatus().catch(() => null),
    ]);
    setSw(nextSw);
    setSolar(nextSolar);
    setEkf(nextEkf);
    setLiveMeanVtec(nextSw?.mean_vtec ?? null);
    setStationsOnline(nextSw?.stations_online ?? null);
    setStationsTotal(nextSw?.stations_total ?? null);
    return {
      sw: nextSw,
      solar: nextSolar,
      ekf: nextEkf,
      liveMeanVtec: nextSw?.mean_vtec ?? null,
      stationsOnline: nextSw?.stations_online ?? null,
      stationsTotal: nextSw?.stations_total ?? null,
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
        setNote("Measured platform readings only — nothing invented.");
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

  const input = { sw, solar, ekf, liveMeanVtec, stationsOnline, stationsTotal };

  useEffect(() => {
    if (embedded) return;
    // Keep the grounded brief current when live cards refresh.
    if (source === "ai") return;
    setBrief(buildZimbabweConditionsBrief(input));
    setSource("live");
    // Intentionally recompute from the latest live props only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sw, solar, ekf, liveMeanVtec, stationsOnline, stationsTotal, source, embedded]);

  const refreshLive = async () => {
    setBusy(true);
    setCopied(false);
    try {
      const bundle = embedded ? await applyLiveBundle() : input;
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
            AI-native first slice: a live, measured-only brief for Zimbabwe. Refine with the platform
            assistant when OpenAI is configured, or keep the grounded draft for operator review.
          </p>
        </div>
        {!embedded && (
          <Link href="/ai-assistant/" prefetch={false} className={styles.openLink}>
            Open full AI Assistant →
          </Link>
        )}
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
