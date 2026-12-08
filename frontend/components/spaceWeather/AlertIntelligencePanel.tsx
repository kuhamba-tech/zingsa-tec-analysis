"use client";

import { useCallback, useEffect, useState } from "react";
import { getAlertIntelligence } from "@/lib/api";
import type { AlertIntelligence } from "@/lib/types";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./EarlyWarningCentre.module.css";

const LEVEL_COLOR: Record<string, string> = {
  low: "#38bdf8",
  watch: "#eab308",
  high: "#f97316",
  severe: "#ef4444",
};

function when(value: string | null | undefined): string {
  if (!value) return "time unavailable";
  const time = new Date(value);
  return Number.isNaN(time.getTime())
    ? value
    : time.toISOString().replace("T", " ").replace(".000Z", " UTC");
}

export default function AlertIntelligencePanel() {
  const [assessment, setAssessment] = useState<AlertIntelligence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getAlertIntelligence(24);
      setAssessment(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Alert intelligence is unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    return startVisiblePolling(async () => {
      await load();
    }, 60_000);
  }, [load]);

  const levelColor = LEVEL_COLOR[assessment?.level ?? "low"] ?? "#38bdf8";

  return (
    <section className={styles.intelligence} aria-labelledby="alert-intelligence-title">
      <div className={styles.intelligenceHeader}>
        <div>
          <span className={styles.eyebrow}>Native AI operations brief</span>
          <h2 id="alert-intelligence-title">Why this alert matters — and what to do</h2>
          <p>
            A measured-evidence assessment for operator review. It does not invent missing values or
            replace official operational procedures.
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh assessment"}
        </button>
      </div>

      {error && !assessment && (
        <div className="banner banner-warn" role="status">{error}</div>
      )}
      {!assessment && loading && (
        <p role="status">Building the evidence-grounded alert assessment…</p>
      )}

      {assessment && (
        <>
          <div className={styles.intelligenceSummary} style={{ borderColor: levelColor }}>
            <div className={styles.intelligenceBadges}>
              <span style={{ color: levelColor }}>{assessment.level.toUpperCase()}</span>
              <span>Confidence: {assessment.confidence}</span>
              <span>{assessment.requires_operator_review ? "Operator review required" : "Routine monitoring"}</span>
            </div>
            <h3>{assessment.headline}</h3>
            <p>{assessment.explanation}</p>
            <small>Generated {when(assessment.generated_at)}</small>
          </div>

          <div className={styles.intelligenceGrid}>
            <div>
              <h3>Measured cross-checks</h3>
              <div className={styles.evidenceGrid}>
                {assessment.evidence.map((item) => (
                  <article key={item.label} className={item.available ? styles.evidence : styles.evidenceMissing}>
                    <strong>{item.label}</strong>
                    <span>{item.display}</span>
                    <small>{item.available ? item.source : "Unavailable — not treated as normal"}</small>
                  </article>
                ))}
              </div>
            </div>

            <div>
              <h3>Recommended operator actions</h3>
              <div className={styles.actionList}>
                {assessment.actions.map((action) => (
                  <article key={action.audience}>
                    <div>
                      <strong>{action.audience}</strong>
                      <span className={styles.actionRisk}>{action.risk}</span>
                    </div>
                    <ul>{action.steps.map((step) => <li key={step}>{step}</li>)}</ul>
                  </article>
                ))}
              </div>
            </div>
          </div>

          <details className={styles.intelligenceDetails}>
            <summary>Show trigger evidence and data limitations</summary>
            {assessment.trigger_evidence.length > 0 ? (
              <ul>
                {assessment.trigger_evidence.map((item, index) => (
                  <li key={`${String(item.alert_id)}-${index}`}>
                    <strong>{String(item.title)}</strong>
                    {" — "}{String(item.message)}
                    {item.source ? ` · Source: ${String(item.source)}` : ""}
                  </li>
                ))}
              </ul>
            ) : <p>No active early-warning trigger is recorded.</p>}
            {assessment.ekf_evidence.length > 0 && (
              <p>Recent EKF deviations are included as cross-check evidence, not as standalone storm confirmation.</p>
            )}
            {assessment.data_gaps.length > 0 && (
              <p><strong>Unavailable indicators:</strong> {assessment.data_gaps.join(", ")}.</p>
            )}
            <p>{assessment.source_policy}</p>
          </details>
        </>
      )}
    </section>
  );
}
