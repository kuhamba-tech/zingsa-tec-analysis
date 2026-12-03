/** Candidate coronal-hole outlines from an Earth-facing AIA 193 Å disk image. */

export type CoronalHoleRegion = {
  id: string;
  label: string;
  /** Polygon in normalized image coordinates (0–1). */
  polygon: Array<{ x: number; y: number }>;
  centroid: { x: number; y: number };
  areaFraction: number;
  nearDiskCentre: boolean;
};

export type CoronalHoleDetection = {
  regions: CoronalHoleRegion[];
  disk: { cx: number; cy: number; radius: number };
};

function luminance(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[index]!;
}

function simplifyPolygon(points: Array<{ x: number; y: number }>, maxPoints = 36) {
  if (points.length <= maxPoints) return points;
  const step = points.length / maxPoints;
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(points[Math.min(points.length - 1, Math.floor(i * step))]!);
  }
  return out;
}

function traceBoundary(mask: Uint8Array, width: number, height: number, start: number) {
  const points: Array<{ x: number; y: number }> = [];
  const startX = start % width;
  const startY = Math.floor(start / width);
  let x = startX;
  let y = startY;
  // 8-connected contour walk (clockwise).
  const dirs = [
    [1, 0], [1, 1], [0, 1], [-1, 1],
    [-1, 0], [-1, -1], [0, -1], [1, -1],
  ] as const;
  let dir = 0;
  for (let step = 0; step < width * height; step += 1) {
    points.push({ x: (x + 0.5) / width, y: (y + 0.5) / height });
    let found = false;
    for (let turn = 0; turn < 8; turn += 1) {
      const nextDir = (dir + 6 + turn) % 8; // prefer left turns
      const nx = x + dirs[nextDir]![0];
      const ny = y + dirs[nextDir]![1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (!mask[ny * width + nx]) continue;
      x = nx;
      y = ny;
      dir = nextDir;
      found = true;
      break;
    }
    if (!found) break;
    if (x === startX && y === startY && points.length > 8) break;
  }
  return simplifyPolygon(points);
}

/** Detect the largest dark on-disk patches as candidate coronal holes. */
export function detectCandidateCoronalHoles(
  imageData: ImageData,
  options?: { maxRegions?: number },
): CoronalHoleDetection {
  const { width, height, data } = imageData;
  const maxRegions = options?.maxRegions ?? 4;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  // SDO 1024 quick-look disk ≈ 479 px radius on a 1024 canvas.
  const radius = Math.min(width, height) * 0.467;
  const intensities: number[] = [];
  const diskIndex: number[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      if (r > radius * 0.92) continue; // ignore extreme limb
      const i = (y * width + x) * 4;
      const value = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
      intensities.push(value);
      diskIndex.push(y * width + x);
    }
  }

  if (intensities.length < 200) {
    return { regions: [], disk: { cx: cx / width, cy: cy / height, radius: radius / Math.min(width, height) } };
  }

  const sorted = [...intensities].sort((a, b) => a - b);
  const median = percentile(sorted, 0.5);
  // Slightly inclusive dark cut so Earth-facing CH candidates still appear on bright AIA frames.
  const darkCut = Math.min(percentile(sorted, 0.28), median * 0.72);
  const mask = new Uint8Array(width * height);
  for (let n = 0; n < diskIndex.length; n += 1) {
    if (intensities[n]! <= darkCut) mask[diskIndex[n]!] = 1;
  }

  const visited = new Uint8Array(width * height);
  type Blob = { pixels: number[]; area: number; sumX: number; sumY: number; start: number };
  const blobs: Blob[] = [];

  for (const index of diskIndex) {
    if (!mask[index] || visited[index]) continue;
    const stack = [index];
    visited[index] = 1;
    const pixels: number[] = [];
    let sumX = 0;
    let sumY = 0;
    while (stack.length) {
      const current = stack.pop()!;
      pixels.push(current);
      const x = current % width;
      const y = Math.floor(current / width);
      sumX += x;
      sumY += y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (!mask[ni] || visited[ni]) continue;
        visited[ni] = 1;
        stack.push(ni);
      }
    }
    const area = pixels.length;
    const diskArea = Math.PI * radius * radius;
    if (area < diskArea * 0.0025) continue;
    blobs.push({ pixels, area, sumX, sumY, start: pixels[0]! });
  }

  blobs.sort((a, b) => b.area - a.area);
  const diskArea = Math.PI * radius * radius;
  let centralBlob: Blob | undefined;
  let nearestDistance = radius * 0.35;
  for (const blob of blobs) {
    const distance = Math.hypot(blob.sumX / blob.area - cx, blob.sumY / blob.area - cy);
    if (distance < nearestDistance) {
      centralBlob = blob;
      nearestDistance = distance;
    }
  }
  const selected = blobs.slice(0, maxRegions);
  if (centralBlob && selected.length && !selected.includes(centralBlob)) {
    selected[selected.length - 1] = centralBlob;
  }
  const regions: CoronalHoleRegion[] = selected.map((blob, index) => {
    const polygon = traceBoundary(mask, width, height, blob.start);
    const centroid = {
      x: blob.sumX / blob.area / width,
      y: blob.sumY / blob.area / height,
    };
    const aspect = (() => {
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const point of polygon) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y);
      }
      const w = Math.max(1e-6, maxX - minX);
      const h = Math.max(1e-6, maxY - minY);
      return Math.max(w / h, h / w);
    })();
    const id = `CH${index + 1}`;
    const label = index === 0
      ? `${id}: Candidate coronal hole`
      : aspect >= 1.55
        ? `${id}: Extended dark region`
        : `${id}: Candidate coronal hole`;
    return {
      id,
      label,
      polygon: polygon.length >= 4 ? polygon : [
        { x: centroid.x - 0.03, y: centroid.y - 0.03 },
        { x: centroid.x + 0.03, y: centroid.y - 0.03 },
        { x: centroid.x + 0.03, y: centroid.y + 0.03 },
        { x: centroid.x - 0.03, y: centroid.y + 0.03 },
      ],
      centroid,
      areaFraction: blob.area / diskArea,
      nearDiskCentre: blob === centralBlob,
    };
  });

  return {
    regions,
    disk: { cx: cx / width, cy: cy / height, radius: radius / Math.min(width, height) },
  };
}
