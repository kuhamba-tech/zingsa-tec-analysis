"use client";

import { useId } from "react";
import { ZIMBABWE_BOUNDS, ZIMBABWE_POLYGON } from "@/lib/zimbabweBoundary";
import { vtecColor } from "@/lib/spaceWeatherMetrics";
import styles from "./RegionalTecBandMap.module.css";

export type RegionalTecBand = {
  region: string;
  mean: number | null;
  stations: number;
  previous_day_mean?: number | null;
};

const BANDS = [
  { id: "Northern", latMax: ZIMBABWE_BOUNDS.maxLat, latMin: -18.2 },
  { id: "Central", latMax: -18.2, latMin: -20.2 },
  { id: "Southern", latMax: -20.2, latMin: ZIMBABWE_BOUNDS.minLat },
] as const;

const VIEW = { width: 420, height: 360, pad: 18 };

function project(lon: number, lat: number) {
  const x =
    VIEW.pad +
    ((lon - ZIMBABWE_BOUNDS.minLon) / (ZIMBABWE_BOUNDS.maxLon - ZIMBABWE_BOUNDS.minLon)) *
      (VIEW.width - VIEW.pad * 2);
  const y =
    VIEW.pad +
    ((ZIMBABWE_BOUNDS.maxLat - lat) / (ZIMBABWE_BOUNDS.maxLat - ZIMBABWE_BOUNDS.minLat)) *
      (VIEW.height - VIEW.pad * 2);
  return { x, y };
}

function formatTecu(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
}

export default function RegionalTecBandMap({
  regions,
}: {
  regions: RegionalTecBand[];
}) {
  const clipId = useId().replace(/:/g, "");
  const byName = new Map(regions.map(region => [region.region, region]));
  const outline = ZIMBABWE_POLYGON.map(([lon, lat]) => {
    const point = project(lon, lat);
    return `${point.x},${point.y}`;
  }).join(" ");

  const bandShapes = BANDS.map(band => {
    const topLeft = project(ZIMBABWE_BOUNDS.minLon, band.latMax);
    const bottomRight = project(ZIMBABWE_BOUNDS.maxLon, band.latMin);
    const reading = byName.get(band.id);
    const fill = vtecColor(reading?.mean ?? null);
    const labelY = (topLeft.y + bottomRight.y) / 2;
    return {
      id: band.id,
      x: topLeft.x,
      y: topLeft.y,
      width: bottomRight.x - topLeft.x,
      height: Math.max(8, bottomRight.y - topLeft.y),
      labelY,
      fill,
      mean: reading?.mean ?? null,
      stations: reading?.stations ?? 0,
    };
  });

  return (
    <figure className={styles.figure} aria-label="Zimbabwe northern, central and southern TEC bands">
      <svg
        className={styles.svg}
        viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
        role="img"
        aria-label="Map of Zimbabwe coloured by northern, central and southern mean VTEC"
      >
        <defs>
          <clipPath id={clipId}>
            <polygon points={outline} />
          </clipPath>
        </defs>
        <rect width={VIEW.width} height={VIEW.height} fill="#040b14" rx="8" />
        <g clipPath={`url(#${clipId})`}>
          {bandShapes.map(band => (
            <rect
              key={band.id}
              x={band.x}
              y={band.y}
              width={band.width}
              height={band.height}
              fill={band.fill}
              opacity={band.mean == null ? 0.28 : 0.82}
            />
          ))}
        </g>
        <polygon points={outline} fill="none" stroke="#9ec9e8" strokeWidth="2.2" />
        {bandShapes.map(band => (
          <g key={`${band.id}-label`}>
            <text
              x={VIEW.width / 2}
              y={band.labelY - 8}
              textAnchor="middle"
              className={styles.bandLabel}
            >
              {band.id}
            </text>
            <text
              x={VIEW.width / 2}
              y={band.labelY + 12}
              textAnchor="middle"
              className={styles.bandValue}
              fill={band.fill}
            >
              {formatTecu(band.mean)} TECU
            </text>
            <text
              x={VIEW.width / 2}
              y={band.labelY + 28}
              textAnchor="middle"
              className={styles.bandMeta}
            >
              {band.stations} station{band.stations === 1 ? "" : "s"}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className={styles.caption}>
        North–south TEC bands from the same CORS stations that produced the averages above.
        Colour follows the live VTEC magnitude scale used across the dashboard.
      </figcaption>
    </figure>
  );
}
