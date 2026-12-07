"use client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { SpaceWeatherGraph } from "@/lib/api";
import { withTrailingSlash } from "@/lib/withTrailingSlash";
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

export default function AskSpaceWeatherAI() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("hub");
  const [preferredMetric, setPreferredMetric] = useState<SpaceWeatherGraph | null>(null);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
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

  useEffect(() => {
    const onExplain = (event: Event) => {
      const detail = (event as CustomEvent<SpaceWeatherGraph>).detail;
      const metric = GRAPH_KEYS.has(detail) ? detail : null;
      openTo("ask", metric);
    };
    window.addEventListener("space-weather:explain-graph", onExplain);
    return () => window.removeEventListener("space-weather:explain-graph", onExplain);
  }, [openTo]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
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
  }, [open, close, view]);

  return (
    <div className={styles.root}>
      <button
        ref={pillRef}
        type="button"
        className={styles.pill}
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

      {open && (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div
            className={`${styles.modal} ${view !== "hub" ? styles.modalWide : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <header className={styles.header}>
              <h2 id={titleId} className={styles.headerTitle}>
                AskSpaceWeather
              </h2>
              <p className={styles.headerSub}>Space Weather AI Consultant</p>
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
                    How can we help assess space weather conditions today?
                  </p>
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
                          <span className={styles.cardTitle}>Quick assessment (recommended)</span>
                          <span className={styles.badge}>AI native</span>
                        </span>
                        <span className={styles.cardDesc}>
                          WMO-1197 framed Zimbabwe brief — S4 PNT, VTEC gradients, EPB window,
                          Sun→Earth stage and sector awareness
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`${styles.card} ${styles.cardChat}`}
                      onClick={() => setView("ask")}
                    >
                      <span className={`${styles.icon} ${styles.iconChat}`} aria-hidden="true">
                        Ask
                      </span>
                      <span>
                        <span className={styles.cardTitleRow}>
                          <span className={styles.cardTitle}>Ask live observations</span>
                        </span>
                        <span className={styles.cardDesc}>
                          Free questions plus graph explain and CORS station compare tools
                        </span>
                      </span>
                    </button>

                    <Link
                      href={withTrailingSlash("/ai-assistant")}
                      prefetch={false}
                      className={styles.card}
                      onClick={close}
                    >
                      <span className={`${styles.icon} ${styles.iconObs}`} aria-hidden="true">
                        Chat
                      </span>
                      <span>
                        <span className={styles.cardTitleRow}>
                          <span className={styles.cardTitle}>Full AI Assistant</span>
                        </span>
                        <span className={styles.cardDesc}>
                          Open the full ZGIIS chat workspace for longer operator sessions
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
                          <span className={styles.cardTitle}>Storm alerts & watches</span>
                        </span>
                        <span className={styles.cardDesc}>
                          Review NOAA bulletins and geomagnetic disturbance status
                        </span>
                      </span>
                    </Link>
                  </div>
                  <p className={styles.footer}>
                    Grounded in ZGIIS live readings · WMO-No. 1197 Ch.6 themes · no invented values.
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
                    ← Back to options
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
        </div>
      )}
    </div>
  );
}
