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

/** Scene units per Earth radius for the magnetosphere drawing. */
const RE = 0.2;

function shuePoint(theta: number, phi: number, r0: number, alpha: number) {
  const r = shueRadiusRe(theta, r0, alpha) * RE;
  return new THREE.Vector3(
    EARTH_X - r * Math.cos(theta),
    r * Math.sin(theta) * Math.cos(phi),
    r * Math.sin(theta) * Math.sin(phi),
  );
}

/**
 * Light magnetopause silhouette (image-1 shield kept as a mask only).
 * A few Shue outline curves — not a dense triangulated wireframe dome.
 */
function MagnetopauseShieldMask({
  standoffRe,
  alpha,
  southward,
}: {
  standoffRe: number;
  alpha: number;
  southward: boolean;
}) {
  const outlines = useMemo(() => {
    const curves: THREE.Vector3[][] = [];
    // Noon–midnight meridian outline (main shield silhouette).
    const meridian: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) {
      const theta = (i / 48) * Math.PI * 0.95;
      meridian.push(shuePoint(theta, 0, standoffRe, alpha));
    }
    for (let i = 48; i >= 0; i--) {
      const theta = (i / 48) * Math.PI * 0.95;
      meridian.push(shuePoint(theta, Math.PI, standoffRe, alpha));
    }
    curves.push(meridian);
    // Two soft latitude belts to suggest a 3D boundary without a grid fill.
    for (const phi of [Math.PI * 0.35, -Math.PI * 0.35]) {
      const belt: THREE.Vector3[] = [];
      for (let i = 0; i <= 36; i++) {
        const theta = (i / 36) * Math.PI * 0.88;
        belt.push(shuePoint(theta, phi, standoffRe, alpha));
      }
      curves.push(belt);
    }
    return curves;
  }, [standoffRe, alpha]);

  const color = southward ? "#fb7185" : "#7dd3fc";
  return (
    <group>
      {outlines.map((pts, index) => (
        <Line
          key={index}
          points={pts}
          color={color}
          transparent
          opacity={index === 0 ? 0.55 : 0.28}
          lineWidth={index === 0 ? 1.5 : 1}
        />
      ))}
    </group>
  );
}

/**
 * Image-2 / video-style magnetosphere: nested noon-midnight field lines that
 * form a compressed dayside shield and a long magnetotail (Shue-shaped).
 */
function MagneticFieldLines({
  standoffRe,
  alpha,
  southward,
  lineCount,
  tailStretch = 1,
}: {
  standoffRe: number;
  alpha: number;
  southward: boolean;
  lineCount: number;
  tailStretch?: number;
}) {
  const lines = useMemo(() => {
    const out: THREE.Vector3[][] = [];
    const n = Math.max(5, lineCount);
    const fractions = Array.from({ length: n }, (_, i) => 0.28 + (i / Math.max(1, n - 1)) * 0.68);
    const yawSet = n >= 5 ? [0, 0.24, -0.24] : [0, 0.18];
    const thetaMax = Math.PI * (0.9 + Math.min(0.08, (tailStretch - 1) * 0.06));

    for (const yaw of yawSet) {
      for (const frac of fractions) {
        const curve: THREE.Vector3[] = [];
        for (let i = 0; i <= 56; i++) {
          const theta = (i / 56) * thetaMax;
          const r = shueRadiusRe(theta, standoffRe, alpha) * RE * frac;
          const stretch = theta > Math.PI * 0.45
            ? 1 + (theta - Math.PI * 0.45) * 1.1 * tailStretch * (southward ? 1.25 : 1)
            : 1;
          const rr = r * stretch;
          const x = -rr * Math.cos(theta);
          const y = rr * Math.sin(theta);
          curve.push(new THREE.Vector3(EARTH_X + x * Math.cos(yaw), y, x * Math.sin(yaw)));
        }
        for (let i = 56; i >= 0; i--) {
          const theta = (i / 56) * thetaMax;
          const r = shueRadiusRe(theta, standoffRe, alpha) * RE * frac;
          const stretch = theta > Math.PI * 0.45
            ? 1 + (theta - Math.PI * 0.45) * 1.1 * tailStretch * (southward ? 1.25 : 1)
            : 1;
          const rr = r * stretch;
          const x = -rr * Math.cos(theta);
          const y = -rr * Math.sin(theta);
          curve.push(new THREE.Vector3(EARTH_X + x * Math.cos(yaw), y, x * Math.sin(yaw)));
        }
        out.push(curve);
      }
    }
    return out;
  }, [lineCount, southward, standoffRe, alpha, tailStretch]);

  return (
    <group>
      {lines.map((pts, index) => (
        <Line
          key={index}
          points={pts}
          color="#f8fafc"
          transparent
          opacity={0.8}
          lineWidth={1.15}
        />
      ))}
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
      {/* Rainbow-ish polar rings like the reference “out in space” panel. */}
      <mesh ref={north} rotation={[Math.PI / 2.2, 0, 0]} position={[0, EARTH_R * 0.62, 0]}>
        <torusGeometry args={[EARTH_R * 0.28, tube, 8, 40]} />
        <meshBasicMaterial color="#4ade80" transparent opacity={0.75} depthWrite={false} />
      </mesh>
      <mesh rotation={[Math.PI / 2.2, 0, 0]} position={[0, EARTH_R * 0.58, 0]}>
        <torusGeometry args={[EARTH_R * 0.22, tube * 0.7, 8, 32]} />
        <meshBasicMaterial color="#fbbf24" transparent opacity={0.45} depthWrite={false} />
      </mesh>
      <mesh ref={southOval} rotation={[Math.PI / 1.85, 0, 0]} position={[0, -EARTH_R * 0.62, 0]}>
        <torusGeometry args={[EARTH_R * 0.27, tube, 8, 40]} />
        <meshBasicMaterial color="#f87171" transparent opacity={0.7} depthWrite={false} />
      </mesh>
      <mesh rotation={[Math.PI / 1.85, 0, 0]} position={[0, -EARTH_R * 0.58, 0]}>
        <torusGeometry args={[EARTH_R * 0.2, tube * 0.7, 8, 32]} />
        <meshBasicMaterial color="#c084fc" transparent opacity={0.4} depthWrite={false} />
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
  const length = 3.6 * stretch;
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
  const open = illustrated ? illustrated.plasmaSheet : (southward || r0 < 9.8);
  const stretch = illustrated?.tailStretch ?? 1;
  return (
    <group>
      {/* Image-1 shield kept only as a light outline mask. */}
      <MagnetopauseShieldMask standoffRe={r0} alpha={flaring} southward={southward} />
      {/* Image-2 / video primary representation: field lines. */}
      <MagneticFieldLines
        standoffRe={r0}
        alpha={flaring}
        southward={southward}
        lineCount={isMobile ? 4 : 6}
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
        <SolarWindParticles
          speed={speed}
          density={density}
          playing={props.playing}
          reducedMotion={props.reducedMotion}
          budget={props.particleBudget}
          standoffRe={standoff}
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
      <OrbitControls
        enablePan={false}
        minDistance={5}
        maxDistance={22}
        enableDamping={!mobile}
        rotateSpeed={mobile ? 0.7 : 1}
        target={[3.4, 0, 0]}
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
      camera={{ position: [1.2, 1.35, 9.5], fov: mobile ? 48 : 40 }}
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
