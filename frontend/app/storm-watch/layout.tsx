import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Alerts Centre — ZGIIS",
  description:
    "Operational triage for Zimbabwe space weather: observed Kp/Dst storm thresholds, early-warning feeds, and Extended Kalman Filter residual events. Charts stay on Live Space Weather; formal sector products stay on Advisory Centre.",
};

export default function StormWatchLayout({ children }: { children: React.ReactNode }) {
  return children;
}
