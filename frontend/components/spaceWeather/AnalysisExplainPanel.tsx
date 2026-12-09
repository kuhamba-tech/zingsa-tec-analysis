"use client";

import dynamic from "next/dynamic";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";

const ChartAnalysisBox = dynamic(() => import("@/components/dashboard/ChartAnalysisBox"), { ssr: false });

function analysisRevision(block: ChartAnalysisBlock, revision?: string | number): string {
  if (revision != null && revision !== "") return String(revision);
  const insights = (block.insights ?? []).join("\n");
  return `${block.lead}\n${insights}\n${block.bullets.join("\n")}`;
}

export default function AnalysisExplainPanel({
  analysis,
  label,
  children,
  enabled = true,
  revision,
  afterLeadTitle = "Supporting detail · Zimbabwe impact",
}: {
  analysis: ChartAnalysisBlock;
  label: string;
  children: ReactNode;
  enabled?: boolean;
  /** Change this when the underlying graph window/data changes so the explanation remounts. */
  revision?: string | number;
  afterLeadTitle?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const contentKey = useMemo(() => analysisRevision(analysis, revision), [analysis, revision]);
  useAutoOpenOnView(ref, open, setOpen, { enabled });

  return (
    <div ref={ref} className="analysis-explain-panel" data-analysis-revision={contentKey.slice(0, 64)}>
      {children}
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${label}. ${open ? "Hide explanation" : "What does this graph mean?"}`}
        onClick={() => setOpen((value) => !value)}
        style={{
          marginTop: "0.55rem",
          background: "transparent",
          border: 0,
          padding: 0,
          color: "var(--accent, #4dbbff)",
          fontSize: "0.72rem",
          fontWeight: 700,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        {open ? "Hide explanation" : "What does this graph mean?"}
      </button>
      {open && (
        <ChartAnalysisBox
          key={contentKey}
          block={analysis}
          title="What does this graph mean?"
          afterLeadTitle={afterLeadTitle}
        />
      )}
    </div>
  );
}
