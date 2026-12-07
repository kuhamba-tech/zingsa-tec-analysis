"use client";

import { Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import styles from "./LiveSunEarthObservatory.module.css";

/** HTML callout + leader line for the locked Sun–Earth diagram. */
export default function ObservatorySceneLabel({
  name,
  caption,
  position,
  anchor,
}: {
  name: string;
  caption: string;
  position: [number, number, number];
  anchor: [number, number, number];
}) {
  const { gl, invalidate } = useThree();
  const label = useRef<HTMLSpanElement>(null);
  const projected = useMemo(() => new THREE.Vector3(), []);
  const leader = useMemo(
    () => [new THREE.Vector3(...position), new THREE.Vector3(...anchor)],
    [position, anchor],
  );

  useEffect(() => {
    const container = gl.domElement.parentElement;
    if (!container) return;
    const callout = document.createElement("span");
    const title = document.createElement("strong");
    const description = document.createElement("span");
    callout.className = styles.sceneCallout;
    callout.hidden = true;
    title.textContent = name;
    description.textContent = caption;
    callout.append(title, description);
    container.append(callout);
    label.current = callout;
    invalidate();
    return () => {
      label.current = null;
      callout.remove();
    };
  }, [caption, gl, invalidate, name]);

  useFrame(({ camera, size }) => {
    if (!label.current) return;
    projected.copy(leader[0]).project(camera);
    label.current.hidden = projected.z < -1 || projected.z > 1
      || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
    const x = Math.round((projected.x + 1) * size.width / 2);
    const y = Math.round((1 - projected.y) * size.height / 2);
    label.current.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
  });

  return <Line points={leader} color="#b8c9df" lineWidth={1} transparent opacity={0.72} depthWrite={false} />;
}
