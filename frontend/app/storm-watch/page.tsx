"use client";

import Link from "next/link";
import styles from "@/components/spaceWeather/EarlyWarningCentre.module.css";
import AlertsCentrePrimacy from "@/components/spaceWeather/AlertsCentrePrimacy";
import EarlyWarningCentre from "@/components/spaceWeather/EarlyWarningCentre";
import StormWatchGuidePanel from "@/components/spaceWeather/StormWatchGuidePanel";
import { useStormWatchFeed } from "@/lib/useStormWatchFeed";

export default function StormWatchPage() {
  const {
    alerts,
    setAlerts,
    sw,
    stormStatus,
    ekf,
    solar,
    solarError,
    earlyWarning,
    now,
    loading,
  } = useStormWatchFeed(168);

  return (
    <div className="alerts-centre-page">
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.eyebrow}>ZINGSA / Operational triage</span>
          <h1>Alerts Centre</h1>
          <p>
            What is firing now — observed storm thresholds, feed watches, and EKF residuals.
            Charts stay on Live Space Weather; formal sector products stay on Advisory Centre.
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link className={styles.contextLink} href="/space-weather/advisory-centre/">
            Advisory Centre <span aria-hidden="true">{"\u2197"}</span>
          </Link>
          <Link className={styles.contextLink} href="/space-weather/">
            Live Space Weather <span aria-hidden="true">{"\u2197"}</span>
          </Link>
        </div>
      </header>

      <AlertsCentrePrimacy
        sw={sw}
        ekf={ekf}
        ekfAlerts={alerts}
        snapshot={earlyWarning}
      />

      <EarlyWarningCentre
        snapshot={earlyWarning}
        loading={loading}
        sw={sw}
        solar={solar}
        solarError={solarError}
        now={now}
        stormStatus={stormStatus}
        ekf={ekf}
        ekfAlerts={alerts}
        onEkfAlertsChange={setAlerts}
      />

      <StormWatchGuidePanel />
    </div>
  );
}
