"use client";

import styles from "./LiveSunEarthObservatory.module.css";

type Props = {
  playing: boolean;
  onPlayingChange: (next: boolean) => void;
  reducedMotion: boolean;
  onReducedMotionChange: (next: boolean) => void;
  showMagnetosphere: boolean;
  onShowMagnetosphereChange: (next: boolean) => void;
  showSolarWind: boolean;
  onShowSolarWindChange: (next: boolean) => void;
  zoomZimbabwe: boolean;
  onZoomZimbabwe: () => void;
  onFullscreen: () => void;
};

export default function ObservatoryControls({
  playing,
  onPlayingChange,
  reducedMotion,
  onReducedMotionChange,
  showMagnetosphere,
  onShowMagnetosphereChange,
  showSolarWind,
  onShowSolarWindChange,
  zoomZimbabwe,
  onZoomZimbabwe,
  onFullscreen,
}: Props) {
  return (
    <div className={styles.controls} role="toolbar" aria-label="Observatory controls">
      <button type="button" className={styles.controlBtn} onClick={() => onPlayingChange(!playing)}>
        {playing ? "Pause" : "Play"}
      </button>
      <button
        type="button"
        className={`${styles.controlBtn} ${reducedMotion ? styles.controlActive : ""}`}
        aria-pressed={reducedMotion}
        onClick={() => onReducedMotionChange(!reducedMotion)}
      >
        Reduced motion
      </button>
      <button
        type="button"
        className={`${styles.controlBtn} ${showSolarWind ? styles.controlActive : ""}`}
        aria-pressed={showSolarWind}
        onClick={() => onShowSolarWindChange(!showSolarWind)}
      >
        Solar wind
      </button>
      <button
        type="button"
        className={`${styles.controlBtn} ${showMagnetosphere ? styles.controlActive : ""}`}
        aria-pressed={showMagnetosphere}
        onClick={() => onShowMagnetosphereChange(!showMagnetosphere)}
      >
        Magnetosphere
      </button>
      <button type="button" className={styles.controlBtn} onClick={onZoomZimbabwe}>
        {zoomZimbabwe ? "Reset view" : "Zoom to Zimbabwe"}
      </button>
      <button type="button" className={styles.controlBtn} onClick={onFullscreen}>
        Fullscreen
      </button>
    </div>
  );
}
