"use client";

import {
  SCIENTIFIC_SECTION_LABELS,
  SCIENTIFIC_SECTION_ORDER,
} from "@/lib/scientificIntelligence";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";

export default function ChartAnalysisBox({
  block,
  title = "What this chart tells you",
  afterLeadTitle,
}: {
  block: ChartAnalysisBlock;
  title?: string;
  /** When set, the lead is what the graph shows and the bullets are the interpretation. */
  afterLeadTitle?: string;
}) {
  const insights = (block.insights ?? []).filter(Boolean);
  const bullets = block.bullets.filter(Boolean);
  const sections = block.sections;
  const hasSections =
    !!sections &&
    SCIENTIFIC_SECTION_ORDER.some((key) => Boolean(sections[key]?.trim()));
  const showBullets = bullets.length > 0 && (!insights.length || bullets.some((b, i) => b !== insights[i]));

  if (!block.lead && !insights.length && !bullets.length && !hasSections) return null;

  return (
    <div
      className="chart-analysis"
      style={{
        marginTop: "0.85rem",
        padding: "0.75rem 0.9rem",
        borderLeft: "3px solid var(--accent)",
        background: "rgba(22, 139, 210, 0.08)",
        borderRadius: "0 6px 6px 0",
      }}
    >
      <h4>{title}</h4>
      {block.lead && (
        <p
          style={{
            margin: afterLeadTitle || insights.length ? "0 0 0.75rem" : "0 0 0.55rem",
            fontSize: "0.84rem",
            lineHeight: 1.5,
            color: "var(--text)",
          }}
        >
          {block.lead}
        </p>
      )}

      {insights.length > 0 && (
        <div
          className="chart-analysis-insights"
          style={{
            margin: "0 0 0.85rem",
            padding: "0.65rem 0.75rem",
            border: "1px solid rgba(22, 139, 210, 0.45)",
            borderRadius: 8,
            background: "rgba(0, 0, 0, 0.28)",
          }}
        >
          <h4 style={{ margin: "0 0 0.45rem", fontSize: "0.78rem", letterSpacing: "0.04em", textTransform: "uppercase" }}>
            Key Scientific Insights
          </h4>
          <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.82rem", color: "var(--text)", lineHeight: 1.55 }}>
            {insights.map((text, i) => (
              <li key={`insight-${i}`} style={{ marginBottom: "0.35rem" }}>
                {text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {afterLeadTitle && showBullets && <h4>{afterLeadTitle}</h4>}
      {showBullets && (
        <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.82rem", color: "var(--text-muted)", lineHeight: 1.55 }}>
          {bullets.map((text, i) => (
            <li key={`bullet-${i}`} style={{ marginBottom: "0.35rem" }}>
              {text}
            </li>
          ))}
        </ul>
      )}

      {hasSections && sections && (
        <div style={{ marginTop: "0.85rem", display: "grid", gap: "0.45rem" }}>
          {SCIENTIFIC_SECTION_ORDER.map((key) => {
            const body = sections[key]?.trim();
            if (!body) return null;
            return (
              <details key={key} open={key === "zimbabweImpact" || key === "whatHappening"}>
                <summary
                  style={{
                    cursor: "pointer",
                    fontSize: "0.76rem",
                    fontWeight: 750,
                    color: "var(--accent, #4dbbff)",
                    listStyle: "none",
                  }}
                >
                  {SCIENTIFIC_SECTION_LABELS[key]}
                </summary>
                <p style={{ margin: "0.35rem 0 0.15rem", fontSize: "0.8rem", lineHeight: 1.5, color: "var(--text-muted)" }}>
                  {body}
                </p>
              </details>
            );
          })}
        </div>
      )}

      {(block.confidence || (block.references && block.references.length > 0)) && (
        <div style={{ marginTop: "0.75rem", fontSize: "0.76rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
          {block.confidence && <p style={{ margin: "0 0 0.35rem" }}>Confidence: {block.confidence}</p>}
          {block.references && block.references.length > 0 && (
            <div>
              <strong style={{ color: "var(--text)" }}>References</strong>
              <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem" }}>
                {block.references.map((ref, i) => (
                  <li key={`ref-${i}`}>
                    {ref.url ? (
                      <a href={ref.url} target="_blank" rel="noreferrer">
                        {ref.label}
                      </a>
                    ) : (
                      ref.label
                    )}
                    {ref.note ? ` — ${ref.note}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
