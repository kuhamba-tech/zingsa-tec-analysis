"use client";

import { useEffect, useState } from "react";
import { resolveClientApiUrl } from "@/lib/clientApiBase";
import { detectCandidateCoronalHoles, type CoronalHoleRegion } from "@/lib/coronalHoleDetect";
import styles from "./AnnotatedSolarDisk.module.css";

const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? "";

function proxyUrl(src: string) {
  return resolveClientApiUrl(`/space-weather/sdo-image-proxy?url=${encodeURIComponent(src)}`);
}

function labelAnchor(region: CoronalHoleRegion, index: number) {
  // Match the sample card: CH1 top-right, CH2 bottom-left.
  if (index === 0) {
    return {
      x: Math.min(0.92, region.centroid.x + 0.18),
      y: Math.max(0.08, region.centroid.y - 0.16),
    };
  }
  return {
    x: Math.max(0.08, region.centroid.x - 0.22),
    y: Math.min(0.9, region.centroid.y + 0.18),
  };
}

export default function AnnotatedSolarDisk({
  src,
  alt,
  imageTime,
  onError,
  className,
}: {
  src: string;
  alt: string;
  imageTime?: string | null;
  onError?: () => void;
  className?: string;
}) {
  const [regions, setRegions] = useState<CoronalHoleRegion[]>([]);
  const [failedDetect, setFailedDetect] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRegions([]);
    setFailedDetect(false);

    async function run() {
      try {
        const response = await fetch(proxyUrl(src), {
          cache: "force-cache",
          headers: API_KEY ? { "X-API-Key": API_KEY } : {},
        });
        if (!response.ok) throw new Error(`proxy ${response.status}`);
        const blob = await response.blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("canvas unavailable");
        ctx.drawImage(bitmap, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        bitmap.close();
        if (cancelled) return;
        const detected = detectCandidateCoronalHoles(imageData, { maxRegions: 2 });
        setRegions(detected.regions);
      } catch {
        if (!cancelled) setFailedDetect(true);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <div className={className}>
      <div className={styles.frame}>
        <img src={src} alt={alt} loading="lazy" onError={onError} />
        <svg className={styles.overlay} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <text className={styles.title} x="3.2" y="5.2">
            SDO/AIA 193 Å — Candidate coronal holes
          </text>
          {regions.map((region, index) => {
            const anchor = labelAnchor(region, index);
            const points = region.polygon.map(point => `${point.x * 100},${point.y * 100}`).join(" ");
            const textWidth = Math.min(46, Math.max(28, region.label.length * 1.55));
            const boxX = anchor.x * 100 - (index === 0 ? 2 : textWidth - 2);
            const boxY = anchor.y * 100 - 3.2;
            const tipX = region.centroid.x * 100;
            const tipY = region.centroid.y * 100;
            const labelJoinX = index === 0 ? boxX : boxX + textWidth;
            const labelJoinY = boxY + 3.2;
            return (
              <g key={region.id}>
                <polygon className={styles.hole} points={points} />
                <line
                  className={styles.leader}
                  x1={labelJoinX}
                  y1={labelJoinY}
                  x2={tipX}
                  y2={tipY}
                />
                <rect
                  className={styles.tag}
                  x={boxX}
                  y={boxY}
                  width={textWidth}
                  height={6.4}
                  rx="1.2"
                  ry="1.2"
                />
                <text className={styles.tagText} x={boxX + 1.6} y={boxY + 4.2}>
                  {region.label}
                </text>
              </g>
            );
          })}
          <text className={styles.stamp} x="3.2" y="97.4">
            {imageTime ? `SDO/AIA 193 ${imageTime}` : "SDO/AIA 193"}
          </text>
        </svg>
      </div>
      {!failedDetect && regions.length > 0 && (
        <p className={styles.note}>
          Cyan outlines mark the darkest Earth-facing patches on this AIA 193 Å frame as candidate coronal holes.
          Labels are automatic intensity detections, not a NOAA CH catalogue entry.
        </p>
      )}
    </div>
  );
}
