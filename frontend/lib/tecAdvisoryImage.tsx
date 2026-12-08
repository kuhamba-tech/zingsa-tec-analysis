import { ImageResponse } from "next/og";
import { cellIntersectsZimbabwe, ZIMBABWE_LAND } from "@/lib/zimbabweBoundary";
import type { IonoVtecField } from "@/lib/types";

function mix(t: number, a: [number, number, number], b: [number, number, number]): string {
  const u = Math.max(0, Math.min(1, t));
  const channel = (index: 0 | 1 | 2) => Math.round(a[index] + (b[index] - a[index]) * u);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function spatialColor(value: number, limit: number): string {
  const t = limit <= 0 ? 0 : Math.max(0, Math.min(1, value / limit));
  if (t < 0.25) return mix(t * 4, [8, 20, 160], [0, 180, 255]);
  if (t < 0.5) return mix((t - 0.25) * 4, [0, 180, 255], [35, 220, 140]);
  if (t < 0.75) return mix((t - 0.5) * 4, [35, 220, 140], [255, 230, 30]);
  return mix((t - 0.75) * 4, [255, 230, 30], [200, 20, 25]);
}

export function fieldHasMeasuredGrid(field: IonoVtecField | null | undefined): boolean {
  return Boolean(
    field?.available
    && field.lat0 != null
    && field.lon0 != null
    && Array.isArray(field.grid)
    && field.grid.length > 0,
  );
}

/** Slack-ready Current TEC PNG — measured grid only, never an empty placeholder. */
export function tecAdvisoryImage(field: IonoVtecField) {
  if (!fieldHasMeasuredGrid(field) || field.lat0 == null || field.lon0 == null) return null;

  const lat0 = field.lat0;
  const lon0 = field.lon0;
  const painted: Array<{ lon: number; lat: number; value: number }> = [];
  for (let i = 0; i < field.grid.length; i += 1) {
    const row = field.grid[i] ?? [];
    for (let j = 0; j < row.length; j += 1) {
      const value = row[j];
      if (value == null || !Number.isFinite(value)) continue;
      if (!cellIntersectsZimbabwe(lat0 + i, lon0 + j)) continue;
      painted.push({ lon: lon0 + j, lat: lat0 + i, value });
    }
  }
  if (!painted.length) return null;

  const limit = Math.max(
    field.max_tecu != null && Number.isFinite(field.max_tecu) ? field.max_tecu : 0,
    ...painted.map((cell) => cell.value),
  );
  if (!(limit > 0)) return null;

  const lons = ZIMBABWE_LAND.map(([lon]) => lon);
  const lats = ZIMBABWE_LAND.map(([, lat]) => lat);
  const minLon = Math.min(...lons) - 0.45;
  const maxLon = Math.max(...lons) + 0.45;
  const minLat = Math.min(...lats) - 0.45;
  const maxLat = Math.max(...lats) + 0.45;
  const outline = ZIMBABWE_LAND.map(([lon, lat]) => `${lon},${-lat}`).join(" ");
  const width = maxLon - minLon;
  const height = maxLat - minLat;
  const title = field.label ? `Current TEC · ${field.label}` : "Current TEC · Zimbabwe";
  const windowLabel = field.window_start && field.window_end
    ? `${field.window_start.slice(0, 16).replace("T", " ")} to ${field.window_end.slice(11, 16)} UTC`
    : `${field.pierce_points} GNSS pierce points`;
  const ticks = [1, 0.75, 0.5, 0.25, 0].map((fraction) => ({
    color: spatialColor(limit * fraction, limit),
    label: (limit * fraction).toFixed(fraction === 0 || fraction === 1 ? 0 : 1),
  }));

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: "100%",
          padding: 28,
          background: "#07111c",
          color: "#e8eef5",
        }}
      >
        <div style={{ fontSize: 30, fontWeight: 700 }}>{title}</div>
        <div style={{ marginTop: 8, fontSize: 18, color: "#a3b7ca" }}>
          Measured national TEC map · {windowLabel}
        </div>
        <div style={{ display: "flex", marginTop: 16, gap: 18, flex: 1 }}>
          <svg
            width="860"
            height="620"
            viewBox={`${minLon} ${-maxLat} ${width} ${height}`}
            style={{ background: "#0a1929", borderRadius: 12 }}
          >
            <rect x={minLon} y={-maxLat} width={width} height={height} fill="#07111c" />
            {painted.map((cell) => (
              <rect
                key={`${cell.lon}-${cell.lat}`}
                x={cell.lon}
                y={-(cell.lat + 1)}
                width={1}
                height={1}
                fill={spatialColor(cell.value, limit)}
                opacity={0.92}
              />
            ))}
            <polygon
              points={outline}
              fill="rgba(36, 77, 115, 0.12)"
              stroke="#ff6464"
              strokeWidth={0.08}
            />
          </svg>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 10, width: 220 }}>
            <div style={{ fontSize: 18, fontWeight: 700 }}>TECU</div>
            {ticks.map((tick) => (
              <div key={tick.label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ width: 28, height: 18, background: tick.color, borderRadius: 4 }} />
                <span style={{ fontSize: 18 }}>{tick.label}</span>
              </div>
            ))}
            <div style={{ marginTop: 18, fontSize: 16, color: "#a3b7ca", lineHeight: 1.4 }}>
              GNSS pierce points inside the red Zimbabwe outline.
            </div>
            <div style={{ fontSize: 16, color: "#a3b7ca" }}>
              Peak {limit.toFixed(1)} TECU · {field.pierce_points} IPPs
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 760 },
  );
}
