"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { getStations } from "@/lib/api";
import { corsRegistryStations } from "@/lib/corsStationCatalog";
import { peekStations, subscribeStations } from "@/lib/stationsStore";
import {
  ensureLiveTecHeatmap,
  peekTecHeatmap,
  releaseLiveTecHeatmap,
  subscribeTecHeatmap,
} from "@/lib/tecHeatmapStore";
import { mergeTecHeatmapWithStations } from "@/lib/tecHeatmapMerge";
import { TecMapColorbar } from "@/components/maps/TecHeatMapLegend";
import type { Station, TecHeatmapResponse } from "@/lib/types";
import styles from "./PublicNews.module.css";

const CorsMap = dynamic(() => import("@/components/maps/CorsMap"), {
  ssr: false,
  loading: () => (
    <div className={styles.heatMapLoading} role="status">
      Loading live TEC map…
    </div>
  ),
});

/** Compact live TEC heat map for news cards. Uses measured CORS VTEC only. */
export default function NewsTecHeatMap({ height = 220 }: { height?: number }) {
  const [stations, setStations] = useState<Station[]>(() => {
    const cached = peekStations();
    return cached.length ? cached : corsRegistryStations();
  });
  const [heatmap, setHeatmap] = useState<TecHeatmapResponse | null>(() => peekTecHeatmap());

  useEffect(() => subscribeStations((next) => {
    if (next.length) setStations(next);
  }), []);

  useEffect(() => {
    let cancelled = false;
    const cached = peekStations();
    if (cached.length) setStations(cached);
    getStations(false)
      .then((rows) => {
        if (!cancelled && rows.length) setStations(rows);
      })
      .catch(() => {
        /* Keep registry coordinates; live status stays unknown until a later refresh. */
      });

    ensureLiveTecHeatmap();
    const unsubscribe = subscribeTecHeatmap((next) => {
      if (!cancelled && next) setHeatmap(next);
    });
    const cachedHeatmap = peekTecHeatmap();
    if (cachedHeatmap) setHeatmap(cachedHeatmap);

    return () => {
      cancelled = true;
      unsubscribe();
      releaseLiveTecHeatmap();
    };
  }, []);

  const displayHeatmap = useMemo(
    () => mergeTecHeatmapWithStations(heatmap, stations),
    [heatmap, stations],
  );

  return (
    <a
      href="/tec-heatmap/"
      className={styles.heatMapLink}
      aria-label="Open the live Zimbabwe TEC heat map"
    >
      <CorsMap
        stations={stations}
        height={height}
        layer="TEC Heat Map"
        heatmap={displayHeatmap}
      />
      <TecMapColorbar />
    </a>
  );
}
