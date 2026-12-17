"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Billboard, Line, OrbitControls, Stars } from "@react-three/drei";
import { Component, Suspense, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { getSolarDisk, type SolarDiskRegion } from "@/lib/api";
import { detectCandidateCoronalHoles, type CoronalHoleRegion } from "@/lib/coronalHoleDetect";
import type { SunEarthObservatoryResponse } from "@/lib/types";
import { subsolarPoint } from "@/lib/subsolarPoint";
import { startVisiblePolling } from "@/lib/visiblePolling";
import styles from "./LiveSunEarthObservatory.module.css";
import ObservatorySceneLabel from "./ObservatorySceneLabel";

const SDO_PROXY = (url: string) =>
  `/api/sdo-image-proxy?url=${encodeURIComponent(url)}`;
const SDO_REFRESH_MS = 2 * 60_000;

/** Scene units: 1 unit ≈ 1 R_E around Earth; Sun is educationally enlarged and closer. */
const EARTH_X = 5;
const SUN_X = -6.8;
const EARTH_R = 0.98;
const SUN_R = 2.35;
const SUN_IMAGE_SCALE = 0.84;
const SUN_IMAGE_INSET = (1 - SUN_IMAGE_SCALE) / 2;
/** Bright limb flare on the Sun billboard — shared by the burst mesh and callout tip. */
const SOLAR_FLARE_LOCAL: [number, number, number] = [SUN_R * 0.62, SUN_R * 0.48, 0.12];
const OVERVIEW_X = 1;
const OVERVIEW_DISTANCE = 15;
/** Pull back slightly so Sun, wind lanes, Earth and magnetosphere match the reference diagram. */
const ILLUSTRATION_DISTANCE = 17.5;

type SceneProps = {
  data: SunEarthObservatoryResponse | null;
  wavelengthKey: string;
  playing: boolean;
  reducedMotion: boolean;
  showMagnetosphere: boolean;
  showSolarWind: boolean;
  /** Educational substorm phase index: 0 Growth, 1 Onset, 2 Expansion, 3 Recovery. */
  substormPhase?: number | null;
  /** Locked Sun→Earth overview matching the reference diagram labels. */
  illustrationLayout?: boolean;
  zoomZimbabwe: boolean;
  particleBudget: number;
  isMobile?: boolean;
  sceneActive?: boolean;
  compactTextures?: boolean;
};

/** GOES long-band flux → educational flare intensity for the Sun burst. */
function flareIntensity(fluxWm2: number | null | undefined): number {
  if (fluxWm2 == null || !Number.isFinite(fluxWm2) || fluxWm2 <= 0) return 0.35;
  if (fluxWm2 >= 1e-4) return 1.35; // X
  if (fluxWm2 >= 1e-5) return 1.05; // M
  if (fluxWm2 >= 1e-6) return 0.75; // C
  if (fluxWm2 >= 1e-7) return 0.5; // B
  return 0.35;
}

type SubstormVisual = {
  standoffRe: number;
  alpha: number;
  bz: number;
  auroraBoost: number;
  plasmaSheet: boolean;
  tailStretch: number;
};

/** Illustrated magnetosphere states matching the reference substorm phases. */
function substormVisual(phase: number | null | undefined): SubstormVisual | null {
  if (phase == null || !Number.isFinite(phase)) return null;
  switch (Math.max(0, Math.min(3, Math.round(phase)))) {
    case 0: // Growth — tail stretches, energy loads
      return { standoffRe: 10.2, alpha: 0.62, bz: -2.5, auroraBoost: 0.45, plasmaSheet: true, tailStretch: 1.35 };
    case 1: // Onset — local brightening / reconnection start
      return { standoffRe: 9.6, alpha: 0.68, bz: -4.5, auroraBoost: 0.9, plasmaSheet: true, tailStretch: 1.7 };
    case 2: // Expansion — strong open/tail reconfiguration
      return { standoffRe: 8.8, alpha: 0.78, bz: -8, auroraBoost: 1.35, plasmaSheet: true, tailStretch: 2.15 };
    default: // Recovery — relax toward quieter field
      return { standoffRe: 10.8, alpha: 0.55, bz: -0.8, auroraBoost: 0.3, plasmaSheet: false, tailStretch: 1.05 };
  }
}

function compactSdoUrl(url: string, compact: boolean) {
  if (!compact) return url;
  return url.replace(/latest_1024_/g, "latest_512_").replace(/latest_2048_/g, "latest_512_");
}

function latLonToVector3(lat: number, lon: number, radius: number) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

const ZIMBABWE_POSITION = latLonToVector3(-19, 29.5, EARTH_R * 1.025);

/** Shue (1998) radial distance in R_E for polar angle θ from the Sun–Earth line. */
function shueRadiusRe(theta: number, r0: number, alpha: number) {
  const cos = Math.cos(theta);
  const denom = 1 + Math.max(-0.999, Math.min(0.999, cos));
  return r0 * ((2 / denom) ** alpha);
}

class TextureErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

function solarAnnotations(image: CanvasImageSource, detectHoles: boolean, compact: boolean) {
  const canvas = document.createElement("canvas");
  const size = compact ? 320 : 512;
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: detectHoles });
  if (!context) return null;

  let regions: CoronalHoleRegion[] = [];
  if (detectHoles) {
    context.drawImage(image, 0, 0, size, size);
    regions = detectCandidateCoronalHoles(context.getImageData(0, 0, size, size), {
      maxRegions: compact ? 3 : 5,
    }).regions;
    context.clearRect(0, 0, size, size);
  }

  // Draw the same grid as the annotated solar quicklook, fitted to the scene disk.
  context.scale(size, size);
  context.strokeStyle = "rgba(255, 255, 255, 0.45)";
  context.lineWidth = 0.004;
  const radius = 0.495;
  context.beginPath();
  context.ellipse(0.5, 0.5, radius, radius, 0, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.ellipse(0.5, 0.5, radius / 2, radius, 0, 0, Math.PI * 2);
  context.moveTo(0.5, 0.5 - radius);
  context.lineTo(0.5, 0.5 + radius);
  for (const latitude of [-60, -30, 0, 30, 60]) {
    const radians = THREE.MathUtils.degToRad(latitude);
    const y = 0.5 - radius * Math.sin(radians);
    const halfWidth = radius * Math.cos(radians);
    context.moveTo(0.5 - halfWidth, y);
    context.lineTo(0.5 + halfWidth, y);
  }
  context.stroke();

  context.fillStyle = "rgba(77, 163, 255, 0.14)";
  context.strokeStyle = "#4da3ff";
  context.lineWidth = 0.007;
  context.lineJoin = "round";
  for (const { polygon } of regions) {
    const path = new Path2D();
    polygon.forEach(({ x, y }, index) => {
      const u = (x - SUN_IMAGE_INSET) / SUN_IMAGE_SCALE;
      const v = (y - SUN_IMAGE_INSET) / SUN_IMAGE_SCALE;
      if (index === 0) path.moveTo(u, v);
      else path.lineTo(u, v);
    });
    path.closePath();
    context.fill(path);
    context.stroke(path);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

type SunFrame = {
  texture: THREE.Texture;
  annotations: THREE.CanvasTexture | null;
  updated: number | null;
  checked: number;
};

function utcTime(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function SpriteLabel({
  text,
  secondary,
  position,
  width,
  compact = false,
}: {
  text: string;
  secondary?: string;
  position: [number, number, number];
  width: number;
  compact?: boolean;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    const lines = secondary ? [text, secondary] : [text];
    const fontSize = compact ? 34 : 24;
    const font = `${compact ? 800 : 650} ${fontSize}px Arial, sans-serif`;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.font = font;
    const padding = compact ? 18 : 22;
    const lineHeight = fontSize + (compact ? 0 : 8);
    canvas.width = Math.max(
      compact ? 96 : 160,
      ...lines.map(line => Math.ceil(context.measureText(line).width + padding * 2)),
    );
    canvas.height = lineHeight * lines.length + padding * 2;
    context.font = font;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgba(3, 9, 22, 0.92)";
    context.strokeStyle = "rgba(180, 207, 239, 0.7)";
    context.lineWidth = 2;
    context.fillRect(1, 1, canvas.width - 2, canvas.height - 2);
    context.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
    lines.forEach((line, index) => {
      context.fillStyle = index === 0 ? "#f8fafc" : "#7dd3fc";
      context.font = index === 0 ? font : `500 ${Math.max(16, fontSize - 4)}px Arial, sans-serif`;
      context.fillText(line, canvas.width / 2, padding + lineHeight * (index + 0.5));
    });
    const next = new THREE.CanvasTexture(canvas);
    next.colorSpace = THREE.SRGBColorSpace;
    next.minFilter = THREE.LinearFilter;
    next.needsUpdate = true;
    return next;
  }, [compact, secondary, text]);

  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  const height = width * (texture.image.height / texture.image.width);

  return (
    <sprite position={position} scale={[width, height, 1]}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function SunDisc({ url, detail, regions, detectHoles, active, showStatus }: {
  url: string;
  detail: number;
  regions: SolarDiskRegion[];
  detectHoles: boolean;
  active: boolean;
  showStatus: boolean;
}) {
  const [frame, setFrame] = useState<SunFrame | null>(null);
  const [failed, setFailed] = useState(false);
  const texture = frame?.texture;
  const annotations = frame?.annotations;
  useEffect(() => () => {
    texture?.dispose();
    annotations?.dispose();
  }, [texture, annotations]);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let request: AbortController | undefined;
    const stop = startVisiblePolling(async () => {
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 15_000);
      let blobUrl: string | undefined;
      try {
        const response = await fetch(SDO_PROXY(url), { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error(`SDO image HTTP ${response.status}`);
        const modified = Date.parse(response.headers.get("last-modified") ?? "");
        blobUrl = URL.createObjectURL(await response.blob());
        const image = new Image();
        image.src = blobUrl;
        await image.decode();
        if (stopped) return;

        // Build and publish both layers from this exact frame.
        const nextAnnotations = solarAnnotations(image, detectHoles, detail <= 32);
        const nextTexture = new THREE.Texture(image);
        nextTexture.colorSpace = THREE.SRGBColorSpace;
        nextTexture.repeat.setScalar(SUN_IMAGE_SCALE);
        nextTexture.offset.setScalar(SUN_IMAGE_INSET);
        nextTexture.needsUpdate = true;
        setFrame({
          texture: nextTexture,
          annotations: nextAnnotations,
          updated: Number.isFinite(modified) ? modified : null,
          checked: Date.now(),
        });
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      }
    }, SDO_REFRESH_MS);
    return () => {
      stopped = true;
      stop();
      request?.abort();
    };
  }, [active, url, detail, detectHoles]);

  const status = frame
    ? failed
      ? `Last available SDO frame · checked ${utcTime(frame.checked)}`
      : frame.updated == null
        ? `SDO image checked ${utcTime(frame.checked)}`
        : `SDO image updated ${utcTime(frame.updated)}`
    : failed ? "SDO image unavailable · retrying" : "Loading SDO image…";

  return (
    <>
      {texture ? (
        <mesh>
          <circleGeometry args={[SUN_R, detail]} />
          <meshBasicMaterial map={texture} toneMapped={false} />
        </mesh>
      ) : <SunFallback detail={detail} />}
      {annotations && (
        <mesh position={[0, 0, 0.02]}>
          <circleGeometry args={[SUN_R, detail]} />
          <meshBasicMaterial map={annotations} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      {showStatus && (
        <SpriteLabel
          position={[0, -SUN_R - 0.4, 0.05]}
          text={status}
          secondary={detectHoles && annotations ? "Blue outlines · candidate coronal holes" : undefined}
          width={4.5}
        />
      )}
      {texture && regions.map((region) => {
        const latitude = THREE.MathUtils.degToRad(region.latitude_deg);
        const longitude = THREE.MathUtils.degToRad(region.central_meridian_deg);
        // Keep the text inside the cropped quicklook at the limb.
        const radius = SUN_R * 0.87;
        const x = radius * Math.cos(latitude) * Math.sin(longitude);
        const y = radius * Math.sin(latitude) + 0.1;
        return (
          <SpriteLabel
            key={region.number}
            position={[x, y, 0.05]}
            text={String(region.number)}
            width={0.65}
            compact
          />
        );
      })}
    </>
  );
}

function SunFallback({ detail }: { detail: number }) {
  return (
    <mesh>
      <circleGeometry args={[SUN_R, detail]} />
      <meshBasicMaterial color="#f59e0b" />
    </mesh>
  );
}

function SunCorona() {
  return (
    <mesh position={[0, 0, -0.06]}>
      <planeGeometry args={[SUN_R * 3.5, SUN_R * 3.5]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        vertexShader={`
          varying vec2 diskUv;
          void main() {
            diskUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={`
          varying vec2 diskUv;
          void main() {
            vec2 offset = diskUv - 0.5;
            float radius = length(offset) * 3.5;
            float angle = atan(offset.y, offset.x);
            float rays = 0.85 + 0.15 * sin(angle * 9.0) + 0.12 * cos(angle * 17.0);
            float glow = exp(-max(0.0, radius - 0.97) * 6.5) * rays;
            glow *= 1.0 - smoothstep(1.35, 1.7, radius);
            gl_FragColor = vec4(mix(vec3(1.0, 0.18, 0.015), vec3(1.0, 0.68, 0.1), glow), glow * 0.72);
          }
        `}
      />
    </mesh>
  );
}

/** Bright limb eruption — strength follows live GOES X-ray flux. */
function SolarFlareBurst({
  intensity,
  playing,
  reducedMotion,
  tipRef,
}: {
  intensity: number;
  playing: boolean;
  reducedMotion: boolean;
  tipRef?: RefObject<THREE.Object3D | null>;
}) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!ref.current || !playing || reducedMotion) return;
    const pulse = 0.72 + Math.sin(performance.now() * 0.005) * 0.18;
    (ref.current.material as THREE.MeshBasicMaterial).opacity = Math.min(1, intensity * pulse * 0.55);
    ref.current.scale.setScalar(0.85 + intensity * 0.35 * pulse);
  });
  return (
    <group ref={tipRef} position={SOLAR_FLARE_LOCAL}>
      <mesh ref={ref}>
        <sphereGeometry args={[0.28, 16, 16]} />
        <meshBasicMaterial
          color="#fff4c8"
          transparent
          opacity={0.55}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
}

function EarthSurface({ detail }: { detail: number }) {
  const texture = useLoader(THREE.TextureLoader, "/images/blue-marble-observatory.webp");
  texture.colorSpace = THREE.SRGBColorSpace;
  return (
    <mesh>
      <sphereGeometry args={[EARTH_R, detail, detail]} />
      <meshStandardMaterial map={texture} roughness={0.9} />
    </mesh>
  );
}

function EarthSphere({ detail, illustration, orientation }: {
  detail: number;
  illustration?: boolean;
  orientation: THREE.Euler;
}) {
  const scale = illustration ? 1.22 : 1;
  const fallback = (
    <mesh>
      <sphereGeometry args={[EARTH_R, detail, detail]} />
      <meshStandardMaterial color="#1d4ed8" roughness={0.9} />
    </mesh>
  );
  return (
    <group position={[EARTH_X, 0, 0]} scale={scale}>
      <group rotation={orientation}>
        <Suspense fallback={fallback}>
          <TextureErrorBoundary fallback={fallback}>
            <EarthSurface detail={detail} />
          </TextureErrorBoundary>
        </Suspense>
        <mesh position={ZIMBABWE_POSITION}>
          <sphereGeometry args={[0.035, 12, 12]} />
          <meshBasicMaterial color="#fbbf24" />
        </mesh>
      </group>
      {/* Cyan ionosphere rim — matches the classic FROM THE SUN TO EARTH diagram. */}
      <mesh>
        <sphereGeometry args={[EARTH_R * 1.115, detail, detail]} />
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          vertexShader={`
            varying vec3 viewNormal;
            varying vec3 viewDirection;
            void main() {
              vec4 eye = modelViewMatrix * vec4(position, 1.0);
              viewNormal = normalize(normalMatrix * normal);
              viewDirection = normalize(-eye.xyz);
              gl_Position = projectionMatrix * eye;
            }
          `}
          fragmentShader={`
            varying vec3 viewNormal;
            varying vec3 viewDirection;
            void main() {
              float facing = max(0.0, dot(normalize(viewNormal), normalize(viewDirection)));
              float rim = pow(1.0 - facing, 2.2) * smoothstep(0.0, 0.27, facing);
              gl_FragColor = vec4(0.04, 0.61, 1.0, rim * 1.55);
            }
          `}
        />
      </mesh>
      {/* Thin violet shell outside the cyan rim, as on the classic diagram. */}
      <mesh>
        <sphereGeometry args={[EARTH_R * 1.22, detail, detail]} />
        <shaderMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          vertexShader={`
            varying vec3 viewNormal;
            varying vec3 viewDirection;
            void main() {
              vec4 eye = modelViewMatrix * vec4(position, 1.0);
              viewNormal = normalize(normalMatrix * normal);
              viewDirection = normalize(-eye.xyz);
              gl_Position = projectionMatrix * eye;
            }
          `}
          fragmentShader={`
            varying vec3 viewNormal;
            varying vec3 viewDirection;
            void main() {
              float facing = max(0.0, dot(normalize(viewNormal), normalize(viewDirection)));
              float rim = pow(1.0 - facing, 1.6) * smoothstep(0.0, 0.4, facing);
              gl_FragColor = vec4(0.78, 0.28, 0.95, rim * 0.85);
            }
          `}
        />
      </mesh>
    </group>
  );
}

/** Scene units per Earth radius for the magnetosphere drawing. */
const RE = 0.2;

function GlowingLine({
  points,
  color,
  opacity = 0.8,
}: {
  points: THREE.Vector3[];
  color: string;
  opacity?: number;
}) {
  return (
    <>
      <Line points={points} color={color} transparent opacity={opacity * 0.16}
        lineWidth={5} depthWrite={false} blending={THREE.AdditiveBlending} />
      <Line points={points} color={color} transparent opacity={opacity}
        lineWidth={1.35} depthWrite={false} />
    </>
  );
}

function SolarWindFlow({
  speed,
  density,
  playing,
  reducedMotion,
  budget,
  standoffRe,
  enterPlasma,
}: {
  speed: number | null;
  density: number | null;
  playing: boolean;
  reducedMotion: boolean;
  budget: number;
  standoffRe: number | null;
  enterPlasma: boolean;
}) {
  const streams = useMemo(() => {
    const nose = EARTH_X - THREE.MathUtils.clamp((standoffRe ?? 10) * RE, 1.65, 2.6);
    const lanes = enterPlasma
      ? [-1, -0.55, -0.19, 0.19, 0.55, 1]
      : [-1.08, -0.86, -0.64, -0.43, -0.24, -0.08, 0.08, 0.24, 0.43, 0.64, 0.86, 1.08];
    return lanes.map((lane) => {
      const side = Math.sign(lane);
      const entering = enterPlasma && Math.abs(lane) < 0.45;
      const point = (x: number, y: number) => new THREE.Vector3(x, y, 0.08);
      const laneY = lane * 0.64;
      const start = point(SUN_X + SUN_R * 0.85, laneY);
      const curve = new THREE.CurvePath<THREE.Vector3>();

      if (entering) {
        const entryX = -2.2;
        curve.add(new THREE.LineCurve3(start, point(entryX, laneY)));
        curve.add(new THREE.CubicBezierCurve3(
          point(entryX, laneY), point(nose - 0.35, laneY * 0.9), point(nose + 0.15, side * EARTH_R * 0.95),
          point(EARTH_X + 1.85, side * 0.18),
        ));
      } else {
        // Northward Bz: streams approach from the Sun, split ahead of the
        // shield, and wrap as a sheath that follows the magnetopause contour
        // above and below, then continue downstream outside the tail.
        const spread = Math.abs(lane);
        const heading = side === 0 ? 1 : side;
        const r0 = THREE.MathUtils.clamp(standoffRe ?? 10, 8, 13);
        const alpha = 0.62;
        const gap = 0.2 + spread * 0.28;
        const outside = (theta: number, extra = 0) => {
          const radius = shueRadiusRe(theta, r0, alpha) * RE + gap + extra;
          return point(EARTH_X - radius * Math.cos(theta), radius * Math.sin(theta));
        };
        const bowX = nose - 0.95 - spread * 0.06;
        const flank = outside(heading * 1.96, 0.02);
        const tailY = heading * Math.max(Math.abs(flank.y) * 0.92, Math.abs(laneY) + 1.7);
        const splitX = bowX - 0.85;
        // Incoming solar wind stays straight and horizontal until the split.
        curve.add(new THREE.LineCurve3(start, point(splitX, laneY)));
        // Turn outward from the lane height and follow the shield. Do not dip
        // inward first, which folds the stream back on itself at the split.
        const deflectionPoints = [
          point(splitX, laneY),
          point(splitX + 0.32, laneY + heading * 0.03),
          point(splitX + 0.64, laneY + heading * (0.1 + spread * 0.05)),
        ];
        let joined = false;
        for (let step = 0; step <= 30; step++) {
          const theta = 0.14 + step * 0.066;
          if (theta > 2.12) break;
          const sample = outside(heading * theta, 0.02);
          if (!joined && Math.abs(sample.y) < Math.abs(laneY) + 0.08) continue;
          joined = true;
          deflectionPoints.push(sample);
        }
        let outward = Math.abs(laneY);
        for (const sample of deflectionPoints) {
          if (sample.x > EARTH_X + 1.2) break;
          if (Math.abs(sample.y) < outward) sample.y = heading * outward;
          else outward = Math.abs(sample.y);
        }
        deflectionPoints.push(
          point(EARTH_X + 2.2, flank.y * 0.95),
          point(EARTH_X + 3.75, tailY),
          point(EARTH_X + 5.3, tailY * 0.98),
          point(EARTH_X + 6.95, tailY * 0.98),
        );
        const deflection = new THREE.CatmullRomCurve3(
          deflectionPoints,
          false,
          "centripetal",
          0.06,
        );
        const keptOutside = deflection.getSpacedPoints(160).map((sample) => {
          const dx = EARTH_X - sample.x;
          const dist = Math.hypot(dx, sample.y);
          if (sample.x < bowX - 0.2 || dist < 0.001) return sample;
          const theta = Math.atan2(sample.y, dx);
          const minDist = shueRadiusRe(theta, r0, alpha) * RE + 0.32 + spread * 0.18;
          if (dist >= minDist) return sample;
          const scale = minDist / dist;
          return point(EARTH_X - dx * scale, sample.y * scale);
        });
        curve.add(new THREE.CatmullRomCurve3(keptOutside, false, "centripetal", 0.04));
      }

      const arrows = (entering ? [0.82] : [0.22, 0.9]).map((progress) => {
        const tip = curve.getPoint(progress);
        const tangent = curve.getTangent(progress);
        const wing = new THREE.Vector3(-tangent.y, tangent.x, 0);
        const base = tip.clone().addScaledVector(tangent, -0.29);
        return [base.clone().addScaledVector(wing, 0.105), tip, base.addScaledVector(wing, -0.105)];
      });
      return { lane, entering, curve, points: curve.getSpacedPoints(96), arrows };
    });
  }, [enterPlasma, standoffRe]);

  const count = Math.max(60, Math.min(budget, Math.round(90 + (density ?? 3) * 18)));
  const particles = useMemo(() => {
    const progress = Float32Array.from({ length: count }, () => Math.random());
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      streams[i % streams.length].curve.getPoint(progress[i]).toArray(positions, i * 3);
    }
    return { progress, positions };
  }, [count, streams]);
  const pointsRef = useRef<THREE.Points>(null);
  const speedFactor = THREE.MathUtils.clamp((speed ?? 400) / 400, 0.2, 2.8);

  useFrame((_, delta) => {
    if (!playing || reducedMotion || !pointsRef.current) return;
    const attr = pointsRef.current.geometry.getAttribute("position");
    const travel = delta * speedFactor * 2.15;
    for (let i = 0; i < count; i++) {
      const { curve } = streams[i % streams.length];
      const progress = (particles.progress[i] + travel / curve.getLength()) % 1;
      particles.progress[i] = progress;
      const point = curve.getPoint(progress);
      attr.setXYZ(i, point.x, point.y, point.z);
    }
    attr.needsUpdate = true;
  });

  return (
    <>
      {streams.map(({ lane, entering, points, arrows }) => (
        <group key={lane}>
          <GlowingLine points={points} color={entering ? "#ff7a45" : "#ff9c2f"} opacity={entering ? 0.78 : 0.62} />
          {arrows.map((arrow, index) => (
            <GlowingLine key={index} points={arrow} color={entering ? "#ffd9a0" : "#ffd26d"} />
          ))}
        </group>
      ))}
      <points ref={pointsRef} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[particles.positions, 3]} />
        </bufferGeometry>
        <pointsMaterial size={0.055} color="#ffc367" transparent opacity={0.85} sizeAttenuation depthWrite={false} />
      </points>
    </>
  );
}

function MagnetopauseArc({ standoffRe, alpha, southward }: {
  standoffRe: number;
  alpha: number;
  southward: boolean;
}) {
  const points = useMemo(() => Array.from({ length: 65 }, (_, index) => {
    const theta = (index / 64 - 0.5) * Math.PI * 0.96;
    const r = shueRadiusRe(theta, THREE.MathUtils.clamp(standoffRe, 8, 13), alpha) * RE;
    return new THREE.Vector3(EARTH_X - r * Math.cos(theta), r * Math.sin(theta), 0);
  }), [standoffRe, alpha]);

  // Magenta/purple dayside shield arc, matching the classic diagram bow boundary.
  return <GlowingLine points={points} color={southward ? "#f080ff" : "#d060ff"} opacity={0.95} />;
}

function BowShockArc({ standoffRe, alpha }: { standoffRe: number; alpha: number }) {
  const points = useMemo(() => Array.from({ length: 49 }, (_, index) => {
    const theta = (index / 48 - 0.5) * Math.PI * 0.88;
    const r = shueRadiusRe(theta, THREE.MathUtils.clamp(standoffRe, 8, 13), alpha) * RE + 0.42;
    return new THREE.Vector3(EARTH_X - r * Math.cos(theta), r * Math.sin(theta), 0);
  }), [standoffRe, alpha]);

  return <GlowingLine points={points} color="#e8b04a" opacity={0.72} />;
}

function MagneticFieldLines({
  standoffRe,
  southward,
  lineCount,
  tailStretch,
}: {
  standoffRe: number;
  southward: boolean;
  lineCount: number;
  tailStretch: number;
}) {
  const lines = useMemo(() => {
    // Classic diagram style: nested near-circular rings with only mild nightside stretch.
    const outer = THREE.MathUtils.clamp(standoffRe * RE * 0.92, 1.55, 2.35);
    const stretch = 1 + Math.min(0.28, (tailStretch - 1) * 0.22);
    return Array.from({ length: lineCount }, (_, index) => {
      const fraction = index / Math.max(1, lineCount - 1);
      const radius = 1.08 + fraction * (outer - 1.08);
      const height = radius * (0.98 + fraction * 0.04);
      const dayRadius = radius * 0.9;
      const nightRadius = radius * (1.06 + fraction * 0.12 * stretch);
      return Array.from({ length: 97 }, (_, point) => {
        const angle = (point / 96) * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        // Blend from dayside (sunward, −x) to nightside (+x) without a long magnetotail.
        const radial = dayRadius + (nightRadius - dayRadius) * ((1 + c) / 2);
        return new THREE.Vector3(EARTH_X + radial * c, height * s, -0.08);
      });
    });
  }, [lineCount, standoffRe, tailStretch]);

  return lines.map((points, index) => (
    <GlowingLine
      key={index}
      points={points}
      color={southward ? "#5a8cff" : "#2f9dff"}
      opacity={0.68 + index / lines.length * 0.28}
    />
  ));
}

function AuroralOvals({
  southward,
  playing,
  reducedMotion,
  boost = 1,
}: {
  southward: boolean;
  playing: boolean;
  reducedMotion: boolean;
  boost?: number;
}) {
  const north = useRef<THREE.Mesh>(null);
  const southOval = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!playing || reducedMotion) return;
    const pulse = (0.45 + Math.sin(performance.now() * 0.004) * (southward ? 0.35 : 0.12)) * boost;
    if (north.current) {
      (north.current.material as THREE.MeshBasicMaterial).opacity = Math.min(1, pulse);
    }
    if (southOval.current) {
      (southOval.current.material as THREE.MeshBasicMaterial).opacity = Math.min(1, pulse * 0.9);
    }
  });
  const tube = Math.min(0.055, (southward ? 0.04 : 0.025) * Math.max(0.85, boost));
  return (
    <group position={[EARTH_X, 0, 0]}>
      <mesh ref={north} rotation={[Math.PI / 2, 0, 0]} position={[0, EARTH_R * 0.8, 0]}>
        <torusGeometry args={[EARTH_R * 0.64, tube, 8, 40]} />
        <meshBasicMaterial color="#4ade80" transparent opacity={0.75} depthWrite={false} />
      </mesh>
      <mesh ref={southOval} rotation={[Math.PI / 2, 0, 0]} position={[0, -EARTH_R * 0.8, 0]}>
        <torusGeometry args={[EARTH_R * 0.64, tube, 8, 40]} />
        <meshBasicMaterial color="#4ade80" transparent opacity={0.7} depthWrite={false} />
      </mesh>
    </group>
  );
}

function PlasmaSheet({
  active,
  playing,
  reducedMotion,
  stretch = 1,
}: {
  active: boolean;
  playing: boolean;
  reducedMotion: boolean;
  stretch?: number;
}) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!ref.current || !playing || reducedMotion || !active) return;
    (ref.current.material as THREE.MeshBasicMaterial).opacity =
      0.16 + Math.sin(performance.now() * 0.0035) * 0.07;
  });
  if (!active) return null;
  const length = 2.9 + Math.min(1.8, (stretch - 1) * 1.6);
  return (
    <mesh
      ref={ref}
      position={[EARTH_X + 0.55 + length * 0.45, 0, 0]}
      scale={[length, 1, 1]}
    >
      <planeGeometry args={[1, 0.55]} />
      <meshBasicMaterial
        color="#a855f7"
        transparent
        opacity={0.2}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

function Magnetosphere({
  standoffRe,
  alpha,
  bz,
  playing,
  reducedMotion,
  isMobile,
  illustrated,
}: {
  standoffRe: number | null;
  alpha: number | null;
  bz: number | null;
  playing: boolean;
  reducedMotion: boolean;
  isMobile: boolean;
  illustrated: SubstormVisual | null;
}) {
  const r0 = illustrated?.standoffRe ?? standoffRe;
  if (r0 == null) return null;
  const southward = illustrated ? illustrated.bz < 0 : (bz != null && bz < 0);
  const flaring = illustrated?.alpha
    ?? (alpha != null && Number.isFinite(alpha) ? alpha : 0.6);
  // Plasma entry follows IMF Bz: southward opens the shield; northward keeps it closed.
  const open = illustrated ? illustrated.plasmaSheet : southward;
  const stretch = illustrated?.tailStretch ?? 1;
  return (
    <group>
      <BowShockArc standoffRe={r0} alpha={flaring} />
      <MagnetopauseArc standoffRe={r0} alpha={flaring} southward={southward} />
      <MagneticFieldLines
        standoffRe={r0}
        southward={southward}
        lineCount={isMobile ? 6 : 9}
        tailStretch={stretch}
      />
      <AuroralOvals
        southward={open}
        playing={playing}
        reducedMotion={reducedMotion}
        boost={illustrated?.auroraBoost ?? 1}
      />
      <PlasmaSheet
        active={open}
        playing={playing}
        reducedMotion={reducedMotion}
        stretch={stretch}
      />
    </group>
  );
}

function SceneBody(props: SceneProps) {
  const { camera, size, invalidate } = useThree();
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const flareTip = useRef<THREE.Object3D>(null);
  const [orientationTime, setOrientationTime] = useState(Date.now);
  const [solarRegions, setSolarRegions] = useState<SolarDiskRegion[]>([]);
  const showSolarRegions = props.substormPhase == null && !props.zoomZimbabwe;
  const pollSolarRegions = showSolarRegions && props.sceneActive !== false;
  useEffect(() => {
    if (!pollSolarRegions) return;
    let active = true;
    const stop = startVisiblePolling(async () => {
      const disk = await getSolarDisk(false);
      if (active && disk.mode === "live") {
        setSolarRegions(disk.regions.filter((region) =>
          region.on_disk &&
          Number.isFinite(region.latitude_deg) &&
          Number.isFinite(region.central_meridian_deg),
        ));
      }
    }, 5 * 60_000);
    return () => {
      active = false;
      stop();
    };
  }, [pollSolarRegions]);
  const { orientation, sunlight } = useMemo(() => {
    const { latitude, longitude } = subsolarPoint(orientationTime);
    return {
      orientation: new THREE.Euler(0, Math.PI - longitude, 0),
      // Keep north up and account for solar declination in the lighting.
      sunlight: new THREE.Vector3(SUN_X * Math.cos(latitude), -SUN_X * Math.sin(latitude), 0),
    };
  }, [orientationTime]);
  const zoomTarget = useRef<THREE.Vector3 | null>(null);
  const playing = props.playing && props.sceneActive !== false;
  useEffect(() => {
    if (!playing) return;
    const update = () => setOrientationTime(Date.now());
    update();
    const timer = window.setInterval(update, 15_000);
    return () => window.clearInterval(timer);
  }, [playing]);
  const aspect = size.width / Math.max(1, size.height);
  const illustration = Boolean(props.illustrationLayout);
  const overviewDistance = illustration ? ILLUSTRATION_DISTANCE : OVERVIEW_DISTANCE;
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera) || aspect <= 0) return;
    const fit = THREE.MathUtils.radToDeg(
      2 * Math.atan((illustration ? 9.5 : 11) / (overviewDistance * Math.max(0.55, aspect))),
    );
    camera.fov = Math.max(illustration ? 38 : 32, fit);
    camera.updateProjectionMatrix();
    invalidate();
  }, [aspect, camera, illustration, invalidate, overviewDistance]);

  useEffect(() => {
    if (!controls.current) return;
    if (!props.zoomZimbabwe || illustration) {
      zoomTarget.current = null;
      controls.current.target.set(OVERVIEW_X, 0.15, 0);
      camera.position.set(OVERVIEW_X, illustration ? 0.35 : 0.9, overviewDistance);
    }
    controls.current.update();
    invalidate();
  }, [camera, illustration, invalidate, overviewDistance, props.zoomZimbabwe]);

  useEffect(() => {
    if (!controls.current || !props.zoomZimbabwe || illustration) return;
    const marker = ZIMBABWE_POSITION.clone().applyEuler(orientation);
    const target = new THREE.Vector3(EARTH_X + marker.x, marker.y, marker.z);
    if (zoomTarget.current) {
      camera.position.add(target.clone().sub(zoomTarget.current));
    } else {
      camera.position.set(EARTH_X + marker.x * 4, marker.y * 4, marker.z * 4);
    }
    zoomTarget.current = target;
    controls.current.target.copy(target);
    controls.current.update();
    invalidate();
  }, [camera, illustration, invalidate, orientation, props.zoomZimbabwe]);

  const mobile = Boolean(props.isMobile);
  const detail = mobile ? 32 : 64;
  const frame = props.data?.sdo_frames?.find((item) => item.key === props.wavelengthKey)
    ?? props.data?.sdo_frames?.find((item) => item.key === "aia193")
    ?? props.data?.sdo_frames?.[0];
  const sunUrl = compactSdoUrl(
    frame?.url ?? "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0193.jpg",
    Boolean(props.compactTextures),
  );
  const illustrated = substormVisual(props.substormPhase);
  const speed = illustrated ? 450 : (props.data?.solar_wind?.speed?.value ?? null);
  const density = illustrated ? 6 : (props.data?.solar_wind?.density?.value ?? null);
  const bz = illustrated ? illustrated.bz : (props.data?.imf?.bz?.value ?? null);
  const standoff = illustrated ? illustrated.standoffRe : (props.data?.magnetopause?.standoff_re ?? null);
  const alpha = illustrated ? illustrated.alpha : (props.data?.magnetopause?.flaring_alpha ?? null);
  const enterPlasma = illustrated ? illustrated.plasmaSheet : (bz != null && bz < 0);
  const xrayFlux = illustrated ? 3e-6 : (props.data?.xray?.value ?? null);
  const flareBoost = flareIntensity(xrayFlux);
  const starCount = mobile ? 280 : 1200;
  const showDiagramLabels = illustration || (!mobile && !props.zoomZimbabwe);
  const windCaption = speed == null
    ? "Waiting for live wind"
    : enterPlasma
      ? `${Math.round(speed)} km/s · Bz south — plasma entering`
      : bz != null && bz >= 0
        ? `${Math.round(speed)} km/s · Bz north — plasma deflected`
        : `${Math.round(speed)} km/s`;

  return (
    <>
      <color attach="background" args={["#020617"]} />
      <ambientLight intensity={0.28} />
      <directionalLight position={sunlight} intensity={2.8} color="#fff0d7" />
      <Stars radius={80} depth={40} count={starCount} factor={mobile ? 2.2 : 2.6} saturation={0.3} fade speed={0} />
      <Billboard position={[SUN_X, 0, 0]}>
        <SunCorona />
        <SunDisc
          key={sunUrl}
          url={sunUrl}
          detail={detail}
          regions={showSolarRegions ? solarRegions : []}
          detectHoles={(frame?.key ?? "aia193") === "aia193"}
          active={props.sceneActive !== false}
          showStatus={!props.zoomZimbabwe}
        />
        <SolarFlareBurst
          intensity={flareBoost}
          playing={props.playing}
          reducedMotion={props.reducedMotion}
          tipRef={flareTip}
        />
      </Billboard>
      <EarthSphere detail={detail} illustration={illustration} orientation={orientation} />
      {props.showSolarWind && (
        <SolarWindFlow
          speed={speed}
          density={density}
          playing={props.playing}
          reducedMotion={props.reducedMotion}
          budget={props.particleBudget}
          standoffRe={standoff}
          enterPlasma={enterPlasma}
        />
      )}
      {props.showMagnetosphere && (
        <Magnetosphere
          standoffRe={standoff}
          alpha={alpha}
          bz={bz}
          playing={props.playing}
          reducedMotion={props.reducedMotion}
          isMobile={mobile}
          illustrated={illustrated}
        />
      )}
      {showDiagramLabels && (
        <>
          <ObservatorySceneLabel
            name="Solar flare (radiation)"
            caption="Live GOES X-ray response"
            position={[-5.35, 3.45, 0.3]}
            anchor={[SUN_X + SOLAR_FLARE_LOCAL[0], SOLAR_FLARE_LOCAL[1], SOLAR_FLARE_LOCAL[2]]}
            anchorRef={flareTip}
          />
          {props.showSolarWind && (
            <ObservatorySceneLabel
              name="Solar wind (particles & plasma)"
              caption={windCaption}
              position={[0.35, 3.15, 0.3]}
              anchor={[-0.35, 0.48, 0.15]}
            />
          )}
          {props.showMagnetosphere && (
            <ObservatorySceneLabel
              name="Magnetosphere (Earth's magnetic shield)"
              caption={standoff == null ? "Waiting for standoff" : `R₀ ${standoff.toFixed(1)} R_E`}
              position={[7.55, 3.85, 0.3]}
              anchor={[6, 1.7, 0.1]}
            />
          )}
          <ObservatorySceneLabel
            name="Ionosphere (upper atmosphere)"
            caption="Live Zimbabwe VTEC region"
            position={[3.55, -2.55, 0.3]}
            anchor={[4.74, -0.98, 0.26]}
          />
        </>
      )}
      <OrbitControls
        ref={controls}
        enablePan={false}
        enableRotate={!illustration}
        enableZoom={!illustration}
        minDistance={2.5}
        maxDistance={22}
        enableDamping={!mobile && !illustration}
        rotateSpeed={mobile ? 0.7 : 1}
        target={[OVERVIEW_X, 0, 0]}
      />
    </>
  );
}

export default function SunEarthScene(props: SceneProps) {
  const mobile = Boolean(props.isMobile);
  const active = props.sceneActive !== false;
  const animate = props.playing && !props.reducedMotion && active;
  return (
    <Canvas
      camera={{ position: [OVERVIEW_X, 0.9, OVERVIEW_DISTANCE], fov: 42 }}
      dpr={mobile ? 1 : [1, 1.5]}
      frameloop={!active ? "never" : animate ? "always" : "demand"}
      gl={{
        antialias: !mobile,
        alpha: false,
        powerPreference: mobile ? "default" : "high-performance",
        stencil: false,
        depth: true,
      }}
      style={{ width: "100%", height: "100%", background: "#020617", touchAction: "none" }}
    >
      <SceneBody {...props} />
    </Canvas>
  );
}
