"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { OrbitControls, Stars } from "@react-three/drei";
import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import type { SunEarthObservatoryResponse } from "@/lib/types";

const NASA_PROXY = (url: string) =>
  `/api/nasa-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;

const SDO_PROXY = (url: string) =>
  `/api/sdo-image-proxy?url=${encodeURIComponent(url)}&t=${Math.floor(Date.now() / 300_000)}`;

type SceneProps = {
  data: SunEarthObservatoryResponse | null;
  wavelengthKey: string;
  playing: boolean;
  reducedMotion: boolean;
  showMagnetosphere: boolean;
  showSolarWind: boolean;
  zoomZimbabwe: boolean;
  particleBudget: number;
  isMobile?: boolean;
  sceneActive?: boolean;
  compactTextures?: boolean;
};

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
    <mesh position={[-6.2, 0, 0]}>
      <sphereGeometry args={[1.65, detail, detail]} />
      <meshBasicMaterial map={texture} />
    </mesh>
  );
}

function SunFallback({ detail = 48 }: { detail?: number }) {
  return (
    <mesh position={[-6.2, 0, 0]}>
      <sphereGeometry args={[1.65, detail, detail]} />
      <meshBasicMaterial color="#f59e0b" />
    </mesh>
  );
}

function EpicEarthDisc({ url, detail }: { url: string; detail: number }) {
  const texture = useLoader(THREE.TextureLoader, NASA_PROXY(url));
  texture.colorSpace = THREE.SRGBColorSpace;
  // EPIC frames already show the sunlit Earth disk from L1 — face them toward the Sun (−X).
  return (
    <mesh position={[-1.05, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
      <circleGeometry args={[1.02, detail]} />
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
  const zimbabwe = useMemo(() => latLonToVector3(-19.0, 29.5, 1.03), []);

  useEffect(() => {
    if (!zoomZimbabwe) return;
    const target = zimbabwe.clone().add(new THREE.Vector3(6.2, 0, 0));
    camera.position.set(target.x + 1.8, target.y + 0.7, target.z + 2.1);
    camera.lookAt(target);
  }, [zoomZimbabwe, camera, zimbabwe]);

  const earthRef = useRef<THREE.Mesh>(null);
  useFrame((_, delta) => {
    if (!epicUrl && earthRef.current) earthRef.current.rotation.y += delta * 0.045;
  });

  const shell = Math.max(16, Math.round(detail / 2));
  return (
    <group position={[6.2, 0, 0]}>
      <mesh ref={earthRef} rotation={[0, Math.PI * 0.72, 0]}>
        <sphereGeometry args={[1, detail, detail]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.88} metalness={0.03} />
      </mesh>
      <mesh>
        <sphereGeometry args={[1.03, shell, shell]} />
        <meshBasicMaterial color="#7dd3fc" transparent opacity={0.08} side={THREE.BackSide} />
      </mesh>
      {epicUrl ? (
        <Suspense fallback={null}>
          <TextureErrorBoundary fallback={null}>
            <EpicEarthDisc url={epicUrl} detail={detail} />
          </TextureErrorBoundary>
        </Suspense>
      ) : (
        <mesh rotation={[0, Math.PI / 2, 0]} position={[0.12, 0, 0]}>
          <sphereGeometry args={[1.01, shell, shell, 0, Math.PI]} />
          <meshBasicMaterial color="#020617" transparent opacity={0.32} side={THREE.DoubleSide} />
        </mesh>
      )}
      <mesh position={zimbabwe}>
        <sphereGeometry args={[0.045, 12, 12]} />
        <meshBasicMaterial color="#fbbf24" />
      </mesh>
    </group>
  );
}

function EarthFallback({ zoomZimbabwe }: { zoomZimbabwe: boolean }) {
  const zimbabwe = useMemo(() => latLonToVector3(-19.0, 29.5, 1.03), []);
  const { camera } = useThree();
  useEffect(() => {
    if (!zoomZimbabwe) return;
    const target = zimbabwe.clone().add(new THREE.Vector3(6.2, 0, 0));
    camera.position.set(target.x + 1.8, target.y + 0.7, target.z + 2.1);
    camera.lookAt(target);
  }, [zoomZimbabwe, camera, zimbabwe]);
  return (
    <group position={[6.2, 0, 0]}>
      <mesh>
        <sphereGeometry args={[1, 48, 48]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.9} />
      </mesh>
      <mesh position={zimbabwe}>
        <sphereGeometry args={[0.045, 12, 12]} />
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
}: {
  speed: number | null;
  density: number | null;
  playing: boolean;
  reducedMotion: boolean;
  budget: number;
}) {
  const count = Math.max(40, Math.min(budget, Math.round(60 + (density ?? 3) * 12)));
  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = -4.2 + Math.random() * 8.5;
      arr[i * 3 + 1] = (Math.random() - 0.5) * 1.6;
      arr[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
    }
    return arr;
  }, [count]);
  const ref = useRef<THREE.Points>(null);
  const speedFactor = Math.max(0.15, Math.min(2.5, (speed ?? 400) / 400));

  useFrame((_, delta) => {
    if (!playing || reducedMotion || !ref.current) return;
    const attr = ref.current.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      let x = attr.getX(i) + delta * speedFactor * 1.8;
      if (x > 5.2) x = -4.4;
      attr.setX(i, x);
    }
    attr.needsUpdate = true;
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.045}
        color="#fde68a"
        transparent
        opacity={0.75}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

function Magnetopause({
  standoffRe,
  southward,
}: {
  standoffRe: number | null;
  southward: boolean;
}) {
  const scale = Math.max(0.55, Math.min(1.45, (standoffRe ?? 10) / 10));
  return (
    <group position={[5.35, 0, 0]}>
      <mesh scale={[0.55 * scale, 1.15 * scale, 1.15 * scale]} rotation={[0, 0, Math.PI / 2]}>
        <sphereGeometry args={[1.15, 32, 24, 0, Math.PI]} />
        <meshBasicMaterial
          color={southward ? "#fb7185" : "#38bdf8"}
          wireframe
          transparent
          opacity={0.45}
        />
      </mesh>
      <mesh position={[1.6 * scale, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.55 * scale, 0.95 * scale, 2.4 * scale, 16, 1, true]} />
        <meshBasicMaterial color="#64748b" wireframe transparent opacity={0.28} />
      </mesh>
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
  const speed = props.data?.solar_wind?.speed?.value ?? null;
  const density = props.data?.solar_wind?.density?.value ?? null;
  const bz = props.data?.imf?.bz?.value ?? null;
  const standoff = props.data?.magnetopause?.standoff_re ?? null;
  const sdoUnavailable = !frame?.url;
  const epicUrl = props.data?.earth_epic?.url ?? null;
  const starCount = mobile ? 280 : 1200;

  return (
    <>
      <color attach="background" args={["#020617"]} />
      <ambientLight intensity={0.35} />
      <pointLight position={[-6.2, 0, 0]} intensity={2.4} color="#fff7ed" distance={20} />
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
        />
      )}
      {props.showMagnetosphere && standoff != null && (
        <Magnetopause standoffRe={standoff} southward={bz != null && bz < 0} />
      )}
      <OrbitControls
        enablePan={false}
        minDistance={6}
        maxDistance={22}
        enableDamping={!mobile}
        rotateSpeed={mobile ? 0.7 : 1}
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
      camera={{ position: [0, 2.2, 12], fov: mobile ? 50 : 45 }}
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
