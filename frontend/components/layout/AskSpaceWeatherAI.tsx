"use client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  getCachedSpaceWeather,
  getSpaceWeather,
  type SpaceWeatherGraph,
} from "@/lib/api";
import { formatDstDisplay, formatKpDisplay, formatS4Display } from "@/lib/spaceWeatherMetrics";
import type { SpaceWeatherCurrent } from "@/lib/types";
import { withTrailingSlash } from "@/lib/withTrailingSlash";
import { buildWmoOperatorPack } from "@/lib/wmoSpaceWeatherGuidance";
import styles from "./AskSpaceWeatherAI.module.css";

const SpaceWeatherAssistant = dynamic(
  () => import("@/components/spaceWeather/SpaceWeatherAssistant"),
  { ssr: false },
);
const ZimbabweConditionsAssistant = dynamic(
  () => import("@/components/spaceWeather/ZimbabweConditionsAssistant"),
  { ssr: false },
);

type View = "hub" | "assessment" | "ask";

const GRAPH_KEYS = new Set(["wind", "bz", "pressure", "dst", "xray"]);

function fmtVtec(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  return `${value.toFixed(1)} TECU`;
}

export default function AskSpaceWeatherAI({
  embedded = false,
  initiallyOpen = false,
  initialMetric = null,
}: {
  embedded?: boolean;
  initiallyOpen?: boolean;
  initialMetric?: SpaceWeatherGraph | null;
}) {
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(initiallyOpen);
  const [view, setView] = useState<View>(initialMetric ? "ask" : "hub");
  const [preferredMetric, setPreferredMetric] = useState<SpaceWeatherGraph | null>(initialMetric);
  const [sw, setSw] = useState<SpaceWeatherCurrent | null>(null);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setView("hub");
    setPreferredMetric(null);
    requestAnimationFrame(() => pillRef.current?.focus());
  }, []);

  const openTo = useCallback((next: View, metric: SpaceWeatherGraph | null = null) => {
    setPreferredMetric(metric);
    setView(next);
    setOpen(true);
  }, []);

  const loadLivePeek = useCallback(async () => {
    try {
      const next = getCachedSpaceWeather() ?? (await getSpaceWeather(false));
      setSw(next);
    } catch {
      // Keep prior peek; unavailable fields stay unavailable.
    }
  }, []);

  useEffect(() => {
    // Only the sidebar instance owns global open intents; the home illustration
    // copy must not also open a second dialog.
    if (embedded) return;
    const onExplain = (event: Event) => {
      const detail = (event as CustomEvent<SpaceWeatherGraph>).detail;
      const metric = GRAPH_KEYS.has(detail) ? detail : null;
      event.preventDefault();
      openTo("ask", metric);
    };
    window.addEventListener("space-weather:explain-graph", onExplain);
    return () => window.removeEventListener("space-weather:explain-graph", onExplain);
  }, [embedded, openTo]);

  useEffect(() => {
    if (embedded) return;
    if (searchParams.get("ask") === "1") {
      openTo("hub");
    }
  }, [embedded, searchParams, openTo]);

  useEffect(() => {
    if (!open) return;
    void loadLivePeek();
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const stops = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
        ) ?? []).filter((element) => element.getClientRects().length > 0);
        const first = stops[0];
        const last = stops.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (view !== "hub") {
          setView("hub");
          setPreferredMetric(null);
          return;
        }
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, close, view, loadLivePeek]);

  const wmoPack = useMemo(
    () =>
      buildWmoOperatorPack({
        sw,
        liveMeanVtec: sw?.mean_vtec ?? null,
        stationsOnline: sw?.stations_online ?? null,
        stationsTotal: sw?.stations_total ?? null,
      }),
    [sw],
  );

  const envLine = useMemo(() => {
    if (!sw) return "Waiting for live platform readings…";
    return [
      `Kp ${formatKpDisplay(sw.kp)}`,
      `Dst ${formatDstDisplay(sw.dst)}`,
      `VTEC ${fmtVtec(sw.mean_vtec)}`,
      `S4 ${formatS4Display(sw.s4)}`,
    ].join(" · ");
  }, [sw]);

  const sensingLine = useMemo(() => {
    if (!sw) return "CORS / NTRIP status unavailable";
    const online = sw.stations_online;
    const total = sw.stations_total;
    if (online == null) return "CORS connected count unavailable";
    return `CORS connected ${online}${total != null ? ` / ${total}` : ""} · measured TEC/S4 sensing`;
  }, [sw]);

  return (
    <div className={embedded ? styles.embeddedRoot : styles.sidebarRoot}>
      <button
        ref={pillRef}
        type="button"
        className={styles.pill}
        aria-label="AskSpaceWeather"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => openTo("hub")}
      >
        <Image
          src="/zingsa_logo.webp"
          alt=""
          width={34}
          height={34}
          className={styles.pillLogo}
          aria-hidden="true"
        />
        <span className={styles.pillLabel}>AskSpaceWeather</span>
        <span className={styles.pillBadge} aria-hidden="true">
          AI
        </span>
      </button>

      {open && createPortal(
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            className={`${styles.modal} ${styles.modalHub} ${view !== "hub" ? styles.modalWide : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <header className={styles.header}>
              <h2 id={titleId} className={styles.headerTitle}>
                AskSpaceWeather
              </h2>
              <p className={styles.headerSub}>
                ZINGSA Space Weather Platform · conceptual architecture
              </p>
              <button
                ref={closeRef}
                type="button"
                className={styles.close}
                aria-label="Close AskSpaceWeather"
                onClick={close}
              >
                ×
              </button>
            </header>

            <div className={`${styles.body} ${view !== "hub" ? styles.bodyDark : ""}`}>
              {view === "hub" ? (
                <>
                  <p className={styles.headline}>
                    From solar observations to national infrastructure protection
                  </p>
                  <p className={styles.journey}>
                    Observations &amp; Perception → Space Environment → Analytics &amp; Intelligence →
                    System Platform → Impacts &amp; Outcomes
                  </p>

                  <div className={styles.archStrip} aria-label="Conceptual architecture status">
                    <div className={`${styles.archChip} ${styles.archSense}`}>
                      <strong>1. Observations &amp; Perception</strong>
                      <span>
                        {sensingLine}. Ground sensors (CORS, GIC, magnetometers) and satellite feeds.
                      </span>
                    </div>
                    <div className={`${styles.archChip} ${styles.archEnv}`}>
                      <strong>2. Space Environment</strong>
                      <span>
                        {envLine}. Sun-to-near-Earth drivers: flares, CMEs, solar wind, IMF,
                        magnetosphere and ionosphere.
                      </span>
                    </div>
                    <div className={`${styles.archChip} ${styles.archIntel}`}>
                      <strong>3. Analytics &amp; Intelligence</strong>
                      <span>
                        {wmoPack.stage.title}. AI/ML analytics, anomaly detection, nowcasting and
                        forecasting on measured multi-source data.
                      </span>
                    </div>
                  </div>

                  <div className={styles.sectorRow} aria-label="Impacts and outcomes">
                    {wmoPack.sectors.map((sector) => (
                      <div
                        key={sector.sector}
                        className={`${styles.sectorChip} ${styles[`lvl_${sector.level}`]}`}
                        title={sector.note}
                      >
                        <strong>{sector.sector}</strong>
                        <span>{sector.level}</span>
                      </div>
                    ))}
                  </div>

                  <div className={styles.options}>
                    <button
                      type="button"
                      className={`${styles.card} ${styles.cardAi}`}
                      onClick={() => setView("assessment")}
                    >
                      <span className={`${styles.icon} ${styles.iconAi}`} aria-hidden="true">
                        AI
                      </span>
                      <span>
                        <span className={styles.cardTitleRow}>
                          <span className={styles.cardTitle}>
                            Analytics &amp; Intelligence — Quick assessment (recommended)
                          </span>
                          <span className={styles.badge}>Recommended</span>
                        </span>
                        <span className={styles.cardDesc}>
                          Measured Zimbabwe brief: anomaly-aware S4/VTEC gradients, Sun→Earth stage,
                          nowcast-style sector outcomes — nothing invented
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`${styles.card} ${styles.cardChat}`}
                      onClick={() => setView("ask")}
                    >
                      <span className={`${styles.icon} ${styles.iconChat}`} aria-hidden="true">
                        Obs
                      </span>
                      <span>
                        <span className={styles.cardTitleRow}>
                          <span className={styles.cardTitle}>
                            Observations &amp; Perception — Ask live observations
                          </span>
                        </span>
                        <span className={styles.cardDesc}>
                          Interrogate CORS/satellite-derived readings; explain graphs and compare
                          stations
                        </span>
                      </span>
                    </button>

                    <div className={styles.platformLinks} aria-label="System platform and outcomes">
                      <Link
                        href={withTrailingSlash("/space-weather")}
                        prefetch={false}
                        className={styles.card}
                        onClick={close}
                      >
                        <span className={`${styles.icon} ${styles.iconObs}`} aria-hidden="true">
                          SW
                        </span>
                        <span>
                          <span className={styles.cardTitleRow}>
                            <span className={styles.cardTitle}>
                              System Platform — Live monitoring &amp; visualisation
                            </span>
                          </span>
                          <span className={styles.cardDesc}>
                            Real-time data integration, dashboards, anomaly views and multi-agency
                            collaboration surfaces
                          </span>
                        </span>
                      </Link>

                      <Link
                        href={withTrailingSlash("/storm-watch")}
                        prefetch={false}
                        className={styles.card}
                        onClick={close}
                      >
                        <span className={`${styles.icon} ${styles.iconAlert}`} aria-hidden="true">
                          ⌂
                        </span>
                        <span>
                          <span className={styles.cardTitleRow}>
                            <span className={styles.cardTitle}>
                              System Platform — Monitoring &amp; alerts
                            </span>
                          </span>
                          <span className={styles.cardDesc}>
                            Early warnings, alert intelligence and geomagnetic disturbance watches
                          </span>
                        </span>
                      </Link>

                      <Link
                        href={withTrailingSlash("/ai-assistant")}
                        prefetch={false}
                        className={styles.card}
                        onClick={close}
                      >
                        <span className={`${styles.icon} ${styles.iconChat}`} aria-hidden="true">
                          Chat
                        </span>
                        <span>
                          <span className={styles.cardTitleRow}>
                            <span className={styles.cardTitle}>
                              Analytics &amp; Intelligence — Full AI Assistant
                            </span>
                          </span>
                          <span className={styles.cardDesc}>
                            Longer AI/ML-assisted operator sessions with live injected context
                          </span>
                        </span>
                      </Link>

                      <Link
                        href={withTrailingSlash("/gic-monitor")}
                        prefetch={false}
                        className={styles.card}
                        onClick={close}
                      >
                        <span className={`${styles.icon} ${styles.iconGic}`} aria-hidden="true">
                          GIC
                        </span>
                        <span>
                          <span className={styles.cardTitleRow}>
                            <span className={styles.cardTitle}>
                              Impacts &amp; Outcomes — GNSS, power, aviation, telecoms
                            </span>
                          </span>
                          <span className={styles.cardDesc}>
                            Protect critical services: GIC/power awareness alongside GNSS and sector
                            risk chips above
                          </span>
                        </span>
                      </Link>
                    </div>
                  </div>

                  <div className={styles.footnotes}>
                    <p>
                      <strong>Platform Enablers:</strong> integrated data pipelines, cloud services,
                      high-availability systems, interoperability (RTCM, IAGA, WMO/ICAO) and automated
                      monitoring, alerts and dissemination — measured-only policy.
                    </p>
                    <p>
                      <strong>Purpose &amp; Users:</strong> actionable intelligence for national
                      infrastructure protection and multi-sector decision-making (GNSS, power grid,
                      aviation, telecommunications).
                    </p>
                  </div>

                  <p className={styles.footer}>
                    Conceptual architecture of the ZINGSA Space Weather Platform · solar observations
                    → national infrastructure protection.
                  </p>
                </>
              ) : (
                <div className={styles.panelView}>
                  <button
                    type="button"
                    className={styles.back}
                    onClick={() => {
                      setView("hub");
                      setPreferredMetric(null);
                    }}
                  >
                    ← Back to conceptual architecture
                  </button>
                  {view === "assessment" ? (
                    <ZimbabweConditionsAssistant embedded />
                  ) : (
                    <SpaceWeatherAssistant embedded preferredMetric={preferredMetric} />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
