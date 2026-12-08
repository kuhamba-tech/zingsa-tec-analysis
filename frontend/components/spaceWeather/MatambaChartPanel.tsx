"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import ChartAnalysisBox from "@/components/dashboard/ChartAnalysisBox";
import type { ChartAnalysisBlock } from "@/lib/multiSourceChartAnalysis";
import { useAutoOpenOnView } from "@/lib/useAutoOpenOnView";

export default function MatambaChartPanel({
  analysis,
  label,
  children,
}: {
  analysis: ChartAnalysisBlock;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const setOpenTrue = useCallback(() => setOpen(true), []);
  useAutoOpenOnView(ref, open, setOpenTrue);
  const toggle = () => setOpen((value) => !value);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  };

  return (
    <div
      ref={ref}
      className={`matamba-chart-panel${open ? " is-open" : ""}`}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={`${label}. ${open ? "Hide explanation" : "What does this graph mean?"}`}
      onClick={toggle}
      onKeyDown={onKeyDown}
    >
      {children}
      <div className="matamba-chart-panel-hint">
        {open ? "Hide explanation" : "What does this graph mean?"}
      </div>
      {open && (
        <div onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <ChartAnalysisBox block={analysis} title="Matamba and Danskin (2022)" />
        </div>
      )}
    </div>
  );
}
