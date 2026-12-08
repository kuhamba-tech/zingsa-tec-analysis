"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { getSolarBrief, type SolarBriefResponse } from "@/lib/api";
import { analyzeAnnotatedCoronalHoleDisk } from "@/lib/sunWeekChartAnalysis";
import AnalysisExplainPanel from "./AnalysisExplainPanel";

/** Wraps AIA 193 / coronal-hole visuals with native AI week/hole reading. */
export default function SunCoronalHoleExplain({ children }: { children: ReactNode }) {
  const [brief, setBrief] = useState<SolarBriefResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSolarBrief()
      .then((payload) => {
        if (!cancelled) setBrief(payload);
      })
      .catch(() => {
        if (!cancelled) setBrief(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const analysis = useMemo(() => analyzeAnnotatedCoronalHoleDisk(brief), [brief]);
  const revision = `${brief?.updated_utc ?? ""}:${brief?.coronal_hole_stream ?? ""}:${brief?.earth_facing_region_count ?? ""}`;

  return (
    <AnalysisExplainPanel
      analysis={analysis}
      label="Earth-facing coronal holes"
      revision={revision}
    >
      {children}
    </AnalysisExplainPanel>
  );
}
