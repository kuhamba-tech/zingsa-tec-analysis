"use client";

import { useEffect, useState } from "react";
import { resolveClientApiUrl } from "@/lib/clientApiBase";
import { detectCandidateCoronalHoles, type CoronalHoleRegion } from "@/lib/coronalHoleDetect";
import styles from "./AnnotatedSolarDisk.module.css";

const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? "";
const VIEW = 100;

function nextProxyUrl(src: string) {
  return `/api/sdo-image-proxy?url=${encodeURIComponent(src)}`;
}

function fastapiProxyUrl(src: string) {
  return resolveClientApiUrl(`/space-weather/sdo-image-proxy?url=${encodeURIComponent(src)}`);
}

async function fetchImageBlob(src: string) {
  const attempts: Array<{ url: string; headers?: HeadersInit }> = [
    { url: nextProxyUrl(src) },
    {
      url: fastapiProxyUrl(src),
      headers: API_KEY ? { "X-API-Key": API_KEY } : {},
    },
  ];

  let lastError: Error | null = null;
  for (const attempt of attempts) {
    try {
      const response = await fetch(attempt.url, {
        cache: "force-cache",
        headers: attempt.headers,
      });
      if (!response.ok) throw new Error(`proxy ${response.status}`);
      const blob = await response.blob();
      if (!blob.type.startsWith("image/") && blob.size < 1024) {
        throw new Error("proxy returned non-image");
      }
      return blob;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error("SDO proxy unavailable");
}

let lastDetection: { src: string; promise: Promise<CoronalHoleRegion[]> } | null = null;

function detectRegions(src: string): Promise<CoronalHoleRegion[]> {
  if (lastDetection?.src === src) return lastDetection.promise;
  const promise = (async () => {
    const blob = await fetchImageBlob(src);
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("canvas unavailable");
      ctx.drawImage(bitmap, 0, 0);
      return detectCandidateCoronalHoles(
        ctx.getImageData(0, 0, canvas.width, canvas.height),
        { maxRegions: 4 },
      ).regions;
    } finally {
      bitmap.close();
    }
  })().finally(() => {
    if (lastDetection?.promise === promise) lastDetection = null;
  });
  lastDetection = { src, promise };
  return promise;
}

export default function AnnotatedSolarDisk({
  src,
  alt,
  onError,
  className,
}: {
  src: string;
  alt: string;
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
        const regions = await detectRegions(src);
        if (cancelled) return;
        setRegions(regions);
        if (!regions.length) setFailedDetect(true);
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
          {regions.map(region => (
            <polygon
              key={region.id}
              className={styles.hole}
              points={region.polygon.map(({ x, y }) => `${(x * VIEW).toFixed(2)},${(y * VIEW).toFixed(2)}`).join(" ")}
            />
          ))}
        </svg>
      </div>
      {!failedDetect && regions.length > 0 && (
        <p className={styles.note}>
          Blue outlines mark dark patches that may be coronal holes, where faster solar wind can escape.{" "}
          {regions.some(region => region.nearDiskCentre) && "The dark patch near the centre also needs review. "}
          The outlines are based on image brightness.
        </p>
      )}
    </div>
  );
}
