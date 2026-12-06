"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Line, OrbitControls, Stars } from "@react-three/drei";
import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import type { SunEarthObservatoryResponse } from "@/lib/types";

const NASA_PROXY = (url: string) =>
  `/api/nasa-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;

const SDO_PROXY = (url: string) =>
  `/api/sdo-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;

/** Scene units: 1 unit ≈ 1 R_E around Earth; Sun is educationally enlarged and closer. */
const EARTH_X = 5.6;
const SUN_X = -6.4;
const EARTH_R = 0.72;

type SceneProps = {
  data: SunEarthObservatoryResponse | null;
  wavelengthKey: string;
  playing: boolean;
  reducedMotion: boolean;
  showMagnetosphere: boolean;
  showSolarWind: boolean;
  /** Educational substorm phase index: 0 Growth, 1 Onset, 2 Expansion, 3 Recovery. */
  substormPhase?: number | null;
  zoomZimbabwe: boolean;
  particleBudget: number;
  isMobile?: boolean;
  sceneActive?: boolean;
  compactTextures?: boolean;
};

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

function SunSphere({ url, detail }: { url: string; detail: number }) {
  const texture = useLoader(THREE.TextureLoader, SDO_PROXY(url));
  texture.colorSpace = THREE.SRGBColorSpace;
  return (
    <mesh position={[SUN_X, 0, 0]}>
      <sphereGeometry args={[1.55, detail, detail]} />
      <meshBasicMaterial map={texture} />
    </mesh>
  );
}

function SunFallback({ detail = 48 }: { detail?: number }) {
  return (
    <mesh position={[SUN_X, 0, 0]}>
      <sphereGeometry args={[1.55, detail, detail]} />
      <meshBasicMaterial color="#f59e0b" />
    </mesh>
  );
}

function EpicEarthDisc({ url, detail }: { url: string; detail: number }) {
  const texture = useLoader(THREE.TextureLoader, NASA_PROXY(url));
  texture.colorSpace = THREE.SRGBColorSpace;
  return (
    <mesh position={[-EARTH_R * 1.02, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
      <circleGeometry args={[EARTH_R * 1.01, detail]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

function EarthSphere({
  zoomZimbabwe,
  epicUrl,
  detail,
}: {
  zoomZimbabwe: boolean;
  epicUrl?: string | null;
  detail: number;
}) {
  const { camera } = useThree();
  const zimbabwe = useMemo(() => latLonToVector3(-19.0, 29.5, EARTH_R * 1.03), []);

  useEffect(() => {
    if (!zoomZimbabwe) return;
    const target = zimbabwe.clone().add(new THREE.Vector3(EARTH_X, 0, 0));
    camera.position.set(target.x + 1.4, target.y + 0.55, target.z + 1.8);
    camera.lookAt(target);
  }, [zoomZimbabwe, camera, zimbabwe]);

  const earthRef = useRef<THREE.Mesh>(null);
  useFrame((_, delta) => {
    if (!epicUrl && earthRef.current) earthRef.current.rotation.y += delta * 0.045;
  });

  const shell = Math.max(16, Math.round(detail / 2));
  return (
    <group position={[EARTH_X, 0, 0]}>
      <mesh ref={earthRef} rotation={[0, Math.PI * 0.72, 0]}>
        <sphereGeometry args={[EARTH_R, detail, detail]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.88} metalness={0.03} />
      </mesh>
      <mesh>
        <sphereGeometry args={[EARTH_R * 1.04, shell, shell]} />
        <meshBasicMaterial color="#7dd3fc" transparent opacity={0.1} side={THREE.BackSide} />
      </mesh>
      {epicUrl ? (
        <Suspense fallback={null}>
          <TextureErrorBoundary fallback={null}>
            <EpicEarthDisc url={epicUrl} detail={detail} />
          </TextureErrorBoundary>
        </Suspense>
      ) : (
        <mesh rotation={[0, Math.PI / 2, 0]} position={[EARTH_R * 0.08, 0, 0]}>
          <sphereGeometry args={[EARTH_R * 1.01, shell, shell, 0, Math.PI]} />
          <meshBasicMaterial color="#020617" transparent opacity={0.32} side={THREE.DoubleSide} />
        </mesh>
      )}
      <mesh position={zimbabwe}>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshBasicMaterial color="#fbbf24" />
      </mesh>
    </group>
  );
}

function EarthFallback({ zoomZimbabwe }: { zoomZimbabwe: boolean }) {
  const zimbabwe = useMemo(() => latLonToVector3(-19.0, 29.5, EARTH_R * 1.03), []);
  const { camera } = useThree();
  useEffect(() => {
    if (!zoomZimbabwe) return;
    const target = zimbabwe.clone().add(new THREE.Vector3(EARTH_X, 0, 0));
    camera.position.set(target.x + 1.4, target.y + 0.55, target.z + 1.8);
    camera.lookAt(target);
  }, [zoomZimbabwe, camera, zimbabwe]);
  return (
    <group position={[EARTH_X, 0, 0]}>
      <mesh>
        <sphereGeometry args={[EARTH_R, 48, 48]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.9} />
      </mesh>
      <mesh position={zimbabwe}>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshBasicMaterial color="#fbbf24" />
      </mesh>
    </group>
  );
}

function SolarWindParticles({
  speed,
  density,
  playing,
  reducedMotion,
  budget,
  standoffRe,
}: {
  speed: number | null;
  density: number | null;
  playing: boolean;
  reducedMotion: boolean;
  budget: number;
  standoffRe: number | null;
}) {
  const count = Math.max(60, Math.min(budget, Math.round(90 + (density ?? 3) * 18)));
  const nose = EARTH_X - Math.max(1.6, Math.min(4.2, (standoffRe ?? 10) * 0.22));
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = SUN_X + 1.8 + Math.random() * (EARTH_X + 4 - (SUN_X + 1.8));
      arr[i * 3 + 1] = (Math.random() - 0.5) * 3.4;
      arr[i * 3 + 2] = (Math.random() - 0.5) * 3.4;
    }
    return arr;
  }, [count]);
  const ref = useRef<THREE.Points>(null);
  const speedFactor = Math.max(0.2, Math.min(2.8, (speed ?? 400) / 400));

  useFrame((_, delta) => {
    if (!playing || reducedMotion || !ref.current) return;
    const attr = ref.current.geometry.attributes.position as THREE.BufferAttribute;
    const step = delta * speedFactor * 2.15;
    for (let i = 0; i < attr.count; i++) {
      let x = attr.getX(i) + step;
      let y = attr.getY(i);
      let z = attr.getZ(i);
      // Deflect around the dayside magnetopause nose (educational, not MHD).
      if (x > nose - 1.2 && x < nose + 2.8) {
        const radial = Math.hypot(y, z);
        const clear = Math.max(0.55, (standoffRe ?? 10) * 0.09);
        if (radial < clear) {
          const push = (clear - radial + 0.08) * 0.08;
          const ang = Math.atan2(z, y || 0.0001);
          y += Math.cos(ang) * push;
          z += Math.sin(ang) * push;
        }
      }
      if (x > EARTH_X + 5.5) {
        x = SUN_X + 1.9 + Math.random() * 0.8;
        y = (Math.random() - 0.5) * 3.2;
        z = (Math.random() - 0.5) * 3.2;
      }
      attr.setXYZ(i, x, y, z);
    }
    attr.needsUpdate = true;
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.055}
        color="#f8fafc"
        transparent
        opacity={0.85}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

function SolarWindArrows({
  playing,
  reducedMotion,
  standoffRe,
}: {
  playing: boolean;
  reducedMotion: boolean;
  standoffRe: number | null;
}) {
  const group = useRef<THREE.Group>(null);
  const nose = EARTH_X - Math.max(1.6, Math.min(4.2, (standoffRe ?? 10) * 0.22));
  const seeds = useMemo(() => {
    const rows: Array<[number, number, number]> = [];
    for (let i = 0; i < 10; i++) {
      const y = -1.5 + i * 0.33;
      rows.push([nose - 2.4, y, 0.55]);
      rows.push([nose - 2.4, y, -0.55]);
    }
    return rows;
  }, [nose]);

  useFrame((_, delta) => {
    if (!group.current || !playing || reducedMotion) return;
    group.current.children.forEach((child, index) => {
      child.position.x += delta * 1.5;
      if (child.position.x > EARTH_X + 3.5) {
        const seed = seeds[index % seeds.length];
        child.position.set(seed[0], seed[1], seed[2]);
      }
    });
  });

  return (
    <group ref={group}>
      {seeds.map((seed, index) => (
        <mesh key={index} position={seed} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.045, 0.16, 6]} />
          <meshBasicMaterial color="#e2e8f0" transparent opacity={0.7} />
        </mesh>
      ))}
    </group>
  );
}

function MagnetopauseSurface({
  standoffRe,
  alpha,
  southward,
  detail,
}: {
  standoffRe: number;
  alpha: number;
  southward: boolean;
  detail: number;
}) {
  const geometry = useMemo(() => {
    const thetaSteps = Math.max(18, Math.round(detail * 0.55));
    const phiSteps = Math.max(24, Math.round(detail * 0.7));
    const positions: number[] = [];
    const indices: number[] = [];
    const scale = 0.22; // R_E → scene units around Earth
    for (let i = 0; i <= thetaSteps; i++) {
      const theta = (i / thetaSteps) * Math.PI * 0.92; // stop before deep wake singularity
      const rRe = shueRadiusRe(theta, standoffRe, alpha);
      for (let j = 0; j <= phiSteps; j++) {
        const phi = (j / phiSteps) * Math.PI * 2;
        const r = rRe * scale;
        // Sun is −X; θ=0 points toward the Sun.
        const x = EARTH_X - r * Math.cos(theta);
        const y = r * Math.sin(theta) * Math.cos(phi);
        const z = r * Math.sin(theta) * Math.sin(phi);
        positions.push(x, y, z);
      }
    }
    for (let i = 0; i < thetaSteps; i++) {
      for (let j = 0; j < phiSteps; j++) {
        const a = i * (phiSteps + 1) + j;
        const b = a + phiSteps + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }, [standoffRe, alpha, detail]);

  const color = southward ? "#fb7185" : "#38bdf8";
  return (
    <group>
      <mesh geometry={geometry}>
        <meshBasicMaterial
          color={color}
          wireframe
          transparent
          opacity={0.28}
          depthWrite={false}
        />
      </mesh>
      <mesh geometry={geometry}>
        <meshBasicMaterial
          color={color}
          transparent
          opacity={0.07}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

function MagneticFieldLines({
  standoffRe,
  southward,
  lineCount,
  tailStretch = 1,
}: {
  standoffRe: number;
  southward: boolean;
  lineCount: number;
  tailStretch?: number;
}) {
  const lines = useMemo(() => {
    const out: THREE.Vector3[][] = [];
    const Lshells = Array.from({ length: lineCount }, (_, i) => 1.35 + i * 0.55);
    for (const L of Lshells) {
      // Northern and southern closed/open educational traces in the noon–midnight plane.
      for (const hemisphere of [1, -1] as const) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 48; i++) {
          const t = i / 48;
          // Dayside compressed dipole-like arc, nightside stretched into the tail.
          const stretch = (1 + Math.max(0, (t - 0.45) * (southward ? 4.2 : 2.6))) * tailStretch;
          const open = southward && L > Math.max(2.2, standoffRe * 0.22);
          const theta = hemisphere > 0 ? t * Math.PI * 0.92 : Math.PI - t * Math.PI * 0.92;
          const r0 = EARTH_R * L * (0.85 + 0.2 * Math.sin(theta));
          const dayside = Math.cos(theta);
          const r = r0 * (dayside > 0 ? 0.72 + 0.28 * dayside : 1 + stretch * Math.abs(dayside));
          const x = EARTH_X + (open && dayside < 0 ? -r * dayside * 0.35 + stretch * 1.1 : -r * dayside * 0.55);
          const y = r * Math.sin(theta) * hemisphere * (open && dayside < 0 ? 0.55 : 1);
          const z = open && dayside < 0 ? (hemisphere * 0.08) : 0;
          pts.push(new THREE.Vector3(x, y, z));
        }
        out.push(pts);
      }
      // Slightly rotated copies for depth (reference video shows a bundle of lines).
      if (L > 2) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const theta = t * Math.PI;
          const stretch = (1 + Math.max(0, (0.5 - Math.cos(theta)) * (southward ? 2.4 : 1.3))) * tailStretch;
          const r = EARTH_R * L * stretch;
          pts.push(new THREE.Vector3(
            EARTH_X - r * Math.cos(theta) * 0.55,
            r * Math.sin(theta) * 0.35,
            r * Math.sin(theta) * 0.75,
          ));
        }
        out.push(pts);
      }
    }
    return out;
  }, [lineCount, southward, standoffRe, tailStretch]);

  return (
    <group>
      {lines.map((pts, index) => {
        const curve = new THREE.CatmullRomCurve3(pts);
        return (
          <Line
            key={index}
            points={curve.getPoints(64)}
            color={southward ? "#fda4af" : "#e2e8f0"}
            transparent
            opacity={0.55}
            lineWidth={1}
          />
        );
      })}
    </group>
  );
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
    const pulse = (0.4 + Math.sin(performance.now() * 0.004) * (southward ? 0.35 : 0.12)) * boost;
    if (north.current) {
      const mat = north.current.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(1, pulse);
    }
    if (southOval.current) {
      const mat = southOval.current.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(1, pulse * 0.9);
    }
  });
  const radius = EARTH_R * 0.78;
  const tube = Math.min(0.07, (southward ? 0.045 : 0.028) * Math.max(0.8, boost));
  return (
    <group position={[EARTH_X, 0, 0]}>
      <mesh ref={north} rotation={[Math.PI / 2.35, 0, 0]} position={[0, EARTH_R * 0.55, 0]}>
        <torusGeometry args={[radius * 0.42, tube, 10, 48]} />
        <meshBasicMaterial color="#4ade80" transparent opacity={0.7} depthWrite={false} />
      </mesh>
      <mesh ref={southOval} rotation={[Math.PI / 1.7, 0, 0]} position={[0, -EARTH_R * 0.55, 0]}>
        <torusGeometry args={[radius * 0.4, tube, 10, 48]} />
        <meshBasicMaterial color="#f87171" transparent opacity={0.65} depthWrite={false} />
      </mesh>
    </group>
  );
}

function PlasmaSheet({
  active,
  playing,
  reducedMotion,
}: {
  active: boolean;
  playing: boolean;
  reducedMotion: boolean;
}) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    if (!ref.current || !playing || reducedMotion || !active) return;
    const mat = ref.current.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.18 + Math.sin(performance.now() * 0.0035) * 0.08;
  });
  if (!active) return null;
  return (
    <mesh ref={ref} position={[EARTH_X + 2.8, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
      <cylinderGeometry args={[0.12, 0.55, 4.2, 24, 1, true]} />
      <meshBasicMaterial color="#c084fc" transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

function Magnetosphere({
  standoffRe,
  alpha,
  bz,
  detail,
  playing,
  reducedMotion,
  isMobile,
  illustrated,
}: {
  standoffRe: number | null;
  alpha: number | null;
  bz: number | null;
  detail: number;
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
  const open = illustrated ? illustrated.plasmaSheet : (southward || r0 < 9.8);
  return (
    <group>
      <MagnetopauseSurface
        standoffRe={r0}
        alpha={flaring}
        southward={southward}
        detail={detail}
      />
      <MagneticFieldLines
        standoffRe={r0}
        southward={southward}
        lineCount={isMobile ? 3 : 5}
        tailStretch={illustrated?.tailStretch ?? 1}
      />
      <AuroralOvals
        southward={open}
        playing={playing}
        reducedMotion={reducedMotion}
        boost={illustrated?.auroraBoost ?? 1}
      />
      <PlasmaSheet active={open} playing={playing} reducedMotion={reducedMotion} />
    </group>
  );
}

function SceneBody(props: SceneProps) {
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
  const sdoUnavailable = !frame?.url;
  const epicUrl = props.data?.earth_epic?.url ?? null;
  const starCount = mobile ? 280 : 1200;

  return (
    <>
      <color attach="background" args={["#020617"]} />
      <ambientLight intensity={0.4} />
      <pointLight position={[SUN_X, 0, 0]} intensity={2.6} color="#fff7ed" distance={24} />
      <directionalLight position={[SUN_X + 2, 2, 4]} intensity={0.55} color="#bfdbfe" />
      <Stars radius={80} depth={40} count={starCount} factor={mobile ? 2.2 : 3} saturation={0} fade speed={0.4} />
      <Suspense fallback={<SunFallback detail={detail} />}>
        {sdoUnavailable ? <SunFallback detail={detail} /> : (
          <TextureErrorBoundary key={sunUrl} fallback={<SunFallback detail={detail} />}>
            <SunSphere url={sunUrl} detail={detail} />
          </TextureErrorBoundary>
        )}
      </Suspense>
      <Suspense fallback={<EarthFallback zoomZimbabwe={props.zoomZimbabwe} />}>
        <TextureErrorBoundary key={`earth-${epicUrl || "marble"}`} fallback={<EarthFallback zoomZimbabwe={props.zoomZimbabwe} />}>
          <EarthSphere zoomZimbabwe={props.zoomZimbabwe} epicUrl={epicUrl} detail={detail} />
        </TextureErrorBoundary>
      </Suspense>
      {props.showSolarWind && (
        <>
          <SolarWindParticles
            speed={speed}
            density={density}
            playing={props.playing}
            reducedMotion={props.reducedMotion}
            budget={props.particleBudget}
            standoffRe={standoff}
          />
          {!mobile && (
            <SolarWindArrows
              playing={props.playing}
              reducedMotion={props.reducedMotion}
              standoffRe={standoff}
            />
          )}
        </>
      )}
      {props.showMagnetosphere && (
        <Magnetosphere
          standoffRe={standoff}
          alpha={alpha}
          bz={bz}
          detail={detail}
          playing={props.playing}
          reducedMotion={props.reducedMotion}
          isMobile={mobile}
          illustrated={illustrated}
        />
      )}
      <OrbitControls
        enablePan={false}
        minDistance={5}
        maxDistance={22}
        enableDamping={!mobile}
        rotateSpeed={mobile ? 0.7 : 1}
        target={[2.2, 0, 0]}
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
      camera={{ position: [0.6, 1.8, 11], fov: mobile ? 50 : 42 }}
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
