"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import styles from "./LiveSunEarthObservatory.module.css";

/** HTML callout + leader line for the locked Sun–Earth diagram. */
export default function ObservatorySceneLabel({
  name,
  caption,
  position,
  anchor,
  anchorRef,
}: {
  name: string;
  caption: string;
  position: [number, number, number];
  anchor: [number, number, number];
  /** When set, the leader tip tracks this object’s live world position (e.g. billboarded flare). */
  anchorRef?: RefObject<THREE.Object3D | null>;
}) {
  const { gl, invalidate } = useThree();
  const label = useRef<HTMLSpanElement>(null);
  const projected = useMemo(() => new THREE.Vector3(), []);
  const tip = useMemo(() => new THREE.Vector3(), []);
  const start = useMemo(() => new THREE.Vector3(), []);
  const line = useMemo(() => {
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...position),
      new THREE.Vector3(...anchor),
    ]);
    const material = new THREE.LineBasicMaterial({
      color: "#b8c9df",
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    return new THREE.Line(geometry, material);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one reusable line; endpoints update in useFrame

  useEffect(() => () => {
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
  }, [line]);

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
    start.set(position[0], position[1], position[2]);
    if (anchorRef?.current) {
      anchorRef.current.getWorldPosition(tip);
    } else {
      tip.set(anchor[0], anchor[1], anchor[2]);
    }
    line.geometry.setFromPoints([start, tip]);

    if (!label.current) return;
    projected.copy(start).project(camera);
    label.current.hidden = projected.z < -1 || projected.z > 1
      || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
    const x = Math.round((projected.x + 1) * size.width / 2);
    const y = Math.round((1 - projected.y) * size.height / 2);
    label.current.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
  });

  return <primitive object={line} />;
}
