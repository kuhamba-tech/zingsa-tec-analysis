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

function pointKey(x: number, y: number) {
  return `${x},${y}`;
}

/** Radial distance of a point to a segment. */
function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Douglas–Peucker simplification in normalized coordinates. */
function simplifyRdp(
  points: Array<{ x: number; y: number }>,
  epsilon: number,
): Array<{ x: number; y: number }> {
  if (points.length <= 3) return points;
  let maxDist = 0;
  let maxIndex = 0;
  const end = points.length - 1;
  const first = points[0]!;
  const last = points[end]!;
  for (let i = 1; i < end; i += 1) {
    const point = points[i]!;
    const dist = distanceToSegment(point.x, point.y, first.x, first.y, last.x, last.y);
    if (dist > maxDist) {
      maxDist = dist;
      maxIndex = i;
    }
  }
  if (maxDist <= epsilon) return [first, last];
  const left: Array<{ x: number; y: number }> = simplifyRdp(points.slice(0, maxIndex + 1), epsilon);
  const right: Array<{ x: number; y: number }> = simplifyRdp(points.slice(maxIndex), epsilon);
  return [...left.slice(0, -1), ...right];
}

function dilate(mask: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!mask[index]) continue;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

function erode(mask: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!mask[index]) continue;
      let keep = 1;
      for (let dy = -1; dy <= 1 && keep; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) {
            keep = 0;
            break;
          }
        }
      }
      out[index] = keep;
    }
  }
  return out;
}

function openClose(mask: Uint8Array, width: number, height: number) {
  // Opening removes thin filaments / pepper noise; closing fills small CH gaps.
  const opened = dilate(erode(erode(mask, width, height), width, height), width, height);
  const closed = erode(dilate(dilate(opened, width, height), width, height), width, height);
  return closed;
}

function traceBoundary(mask: Uint8Array, width: number, height: number, seed: number) {
  const component = new Uint8Array(width * height);
  const stack = [seed];
  component[seed] = 1;
  while (stack.length) {
    const current = stack.pop()!;
    const x = current % width;
    const y = Math.floor(current / width);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (!mask[next] || component[next]) continue;
      component[next] = 1;
      stack.push(next);
    }
  }

  type Vertex = { x: number; y: number };
  type Edge = { from: Vertex; to: Vertex; used: boolean };
  const edges: Edge[] = [];
  for (let index = 0; index < component.length; index += 1) {
    if (!component[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    if (y === 0 || !component[index - width]) {
      edges.push({ from: { x, y }, to: { x: x + 1, y }, used: false });
    }
    if (x === width - 1 || !component[index + 1]) {
      edges.push({ from: { x: x + 1, y }, to: { x: x + 1, y: y + 1 }, used: false });
    }
    if (y === height - 1 || !component[index + width]) {
      edges.push({ from: { x: x + 1, y: y + 1 }, to: { x, y: y + 1 }, used: false });
    }
    if (x === 0 || !component[index - 1]) {
      edges.push({ from: { x, y: y + 1 }, to: { x, y }, used: false });
    }
  }

  const byStart = new Map<string, Edge[]>();
  for (const edge of edges) {
    const key = pointKey(edge.from.x, edge.from.y);
    const bucket = byStart.get(key);
    if (bucket) bucket.push(edge);
    else byStart.set(key, [edge]);
  }

  const loops: Array<Array<Vertex>> = [];
  for (const first of edges) {
    if (first.used) continue;
    const loop: Vertex[] = [];
    let edge: Edge | undefined = first;
    while (edge && !edge.used) {
      edge.used = true;
      loop.push(edge.from);
      const nextKey = pointKey(edge.to.x, edge.to.y);
      edge = byStart.get(nextKey)?.find(candidate => !candidate.used);
    }
    if (loop.length >= 8) loops.push(loop);
  }

  const outer = loops.sort((a, b) => b.length - a.length)[0] ?? [];
  if (!outer.length) return [];

  // Drop consecutive duplicates from the edge walk, then simplify tightly.
  const cleaned: Array<{ x: number; y: number }> = [];
  for (const point of outer) {
    const nx = point.x / width;
    const ny = point.y / height;
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.hypot(prev.x - nx, prev.y - ny) < 1e-6) continue;
    cleaned.push({ x: nx, y: ny });
  }
  if (cleaned.length > 2) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) cleaned.pop();
  }

  // Keep enough vertices that outlines hug the dark patch instead of cutting through bright corona.
  const epsilon = 0.0045;
  const simplified = simplifyRdp(cleaned, epsilon);
  if (simplified.length >= 6) return simplified;
  // Fallback: uniform downsample if RDP collapsed too far.
  const maxPoints = Math.min(72, cleaned.length);
  const step = cleaned.length / maxPoints;
  const fallback: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < maxPoints; i += 1) {
    fallback.push(cleaned[Math.min(cleaned.length - 1, Math.floor(i * step))]!);
  }
  return fallback;
}

function boundingAspect(points: Array<{ x: number; y: number }>) {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const w = Math.max(1e-6, maxX - minX);
  const h = Math.max(1e-6, maxY - minY);
  return Math.max(w / h, h / w);
}

/** Detect the largest dark on-disk patches as candidate coronal holes. */
export function detectCandidateCoronalHoles(
  imageData: ImageData,
  options?: { maxRegions?: number },
): CoronalHoleDetection {
  const { width, height, data } = imageData;
  const maxRegions = options?.maxRegions ?? 5;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  // SDO 1024 quick-look disk ≈ 479 px radius on a 1024 canvas.
  const radius = Math.min(width, height) * 0.467;
  const disk: CoronalHoleDetection["disk"] = {
    cx: cx / width,
    cy: cy / height,
    radius: radius / Math.min(width, height),
  };

  const intensities: number[] = [];
  const diskIndex: number[] = [];
  const radialBin: number[] = [];
  const RING_COUNT = 28;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      // Keep most of the disk; avoid extreme limb projection artefacts.
      if (r > radius * 0.94) continue;
      const i = (y * width + x) * 4;
      const value = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
      intensities.push(value);
      diskIndex.push(y * width + x);
      radialBin.push(Math.min(RING_COUNT - 1, Math.floor((r / radius) * RING_COUNT)));
    }
  }

  if (intensities.length < 200) {
    return { regions: [], disk };
  }

  // Flat-field by annular median so centre-disk holes are not lost to limb contrast.
  const ringValues: number[][] = Array.from({ length: RING_COUNT }, () => []);
  for (let n = 0; n < intensities.length; n += 1) {
    ringValues[radialBin[n]!]!.push(intensities[n]!);
  }
  const ringMedian = ringValues.map((values) => {
    if (!values.length) return 1;
    const sorted = [...values].sort((a, b) => a - b);
    return Math.max(1, percentile(sorted, 0.5));
  });

  const residual: number[] = new Array(intensities.length);
  for (let n = 0; n < intensities.length; n += 1) {
    residual[n] = intensities[n]! / ringMedian[radialBin[n]!]!;
  }

  const sortedResidual = [...residual].sort((a, b) => a - b);
  const sortedAbsolute = [...intensities].sort((a, b) => a - b);
  const absMedian = percentile(sortedAbsolute, 0.5);
  // Residual-first gate so mid-disk coronal holes are not lost to brighter quiet corona.
  // Absolute intensity only rejects clearly bright network / plage.
  const residualCut = Math.min(percentile(sortedResidual, 0.20), 0.82);
  const brightReject = Math.max(percentile(sortedAbsolute, 0.55), absMedian * 0.98);

  let mask = new Uint8Array(width * height);
  for (let n = 0; n < diskIndex.length; n += 1) {
    if (residual[n]! <= residualCut && intensities[n]! <= brightReject) {
      mask[diskIndex[n]!] = 1;
    }
  }
  mask = openClose(mask, width, height);

  // Keep mask on-disk only after morphology.
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    if (Math.hypot(x - cx, y - cy) > radius * 0.94) mask[index] = 0;
  }

  const visited = new Uint8Array(width * height);
  type Blob = {
    pixels: number[];
    area: number;
    sumX: number;
    sumY: number;
    sumIntensity: number;
    sumResidual: number;
    start: number;
    score: number;
  };
  const blobs: Blob[] = [];
  const diskArea = Math.PI * radius * radius;
  const minArea = diskArea * 0.0028;
  const residualAt = new Float32Array(width * height);
  for (let n = 0; n < diskIndex.length; n += 1) residualAt[diskIndex[n]!] = residual[n]!;

  for (const index of diskIndex) {
    if (!mask[index] || visited[index]) continue;
    const stack = [index];
    visited[index] = 1;
    const pixels: number[] = [];
    let sumX = 0;
    let sumY = 0;
    let sumIntensity = 0;
    let sumResidual = 0;
    while (stack.length) {
      const current = stack.pop()!;
      pixels.push(current);
      const x = current % width;
      const y = Math.floor(current / width);
      sumX += x;
      sumY += y;
      const px = (y * width + x) * 4;
      sumIntensity += luminance(data[px]!, data[px + 1]!, data[px + 2]!);
      sumResidual += residualAt[current]!;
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
    if (area < minArea) continue;
    const meanIntensity = sumIntensity / area;
    const meanResidual = sumResidual / area;
    // Prefer large + dark-relative patches (mid-disk CHs score via residual, not only absolute).
    const darkness = Math.max(0.05, 1 - meanIntensity / Math.max(absMedian, 1));
    const contrast = Math.max(0.05, 1 - meanResidual);
    const score = area * darkness * contrast * contrast;
    blobs.push({
      pixels,
      area,
      sumX,
      sumY,
      sumIntensity,
      sumResidual,
      start: pixels[0]!,
      score,
    });
  }

  blobs.sort((a, b) => b.score - a.score);

  // Prefer any strong dark patch in the inner disk (not only the exact centre).
  let centralBlob: Blob | undefined;
  let nearestDistance = radius * 0.55;
  for (const blob of blobs) {
    const distance = Math.hypot(blob.sumX / blob.area - cx, blob.sumY / blob.area - cy);
    if (distance < nearestDistance) {
      centralBlob = blob;
      nearestDistance = distance;
    }
  }

  type Ranked = Blob & { polygon: Array<{ x: number; y: number }> };
  const ranked: Ranked[] = [];
  for (const blob of blobs) {
    if (ranked.length >= maxRegions + 3) break;
    const polygon = traceBoundary(mask, width, height, blob.start);
    if (polygon.length < 4) continue;
    const aspect = boundingAspect(polygon);
    // Filaments are long, thin dark lanes — keep compact / moderately extended CHs.
    if (aspect > 3.6 && blob.area < diskArea * 0.015) continue;
    ranked.push({ ...blob, polygon });
  }

  let selected = ranked.slice(0, maxRegions);
  if (centralBlob && !selected.some(item => item.start === centralBlob.start)) {
    const central = ranked.find(item => item.start === centralBlob.start)
      ?? (() => {
        const polygon = traceBoundary(mask, width, height, centralBlob.start);
        return polygon.length >= 4 ? { ...centralBlob, polygon } : undefined;
      })();
    if (central && boundingAspect(central.polygon) <= 3.6) {
      selected = [...selected.slice(0, Math.max(0, maxRegions - 1)), central];
    }
  }

  const regions: CoronalHoleRegion[] = selected.map((blob, index) => {
    const centroid = {
      x: blob.sumX / blob.area / width,
      y: blob.sumY / blob.area / height,
    };
    const aspect = boundingAspect(blob.polygon);
    const id = `CH${index + 1}`;
    const label = aspect >= 1.7
      ? `${id}: Extended dark region`
      : `${id}: Candidate coronal hole`;
    return {
      id,
      label,
      polygon: blob.polygon,
      centroid,
      areaFraction: blob.area / diskArea,
      nearDiskCentre: blob.start === centralBlob?.start,
    };
  });

  return { regions, disk };
}
