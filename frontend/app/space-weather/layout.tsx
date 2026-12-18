import type { Metadata } from "next";

const DESCRIPTION = "Live Zimbabwe Space Weather platform";

export const metadata: Metadata = {
  title: "Space Weather — ZGIIS",
  description: DESCRIPTION,
  openGraph: {
    title: "Space Weather — ZGIIS",
    description: DESCRIPTION,
  },
  twitter: {
    title: "Space Weather — ZGIIS",
    description: DESCRIPTION,
  },
};

export default function SpaceWeatherLayout({ children }: { children: React.ReactNode }) {
  return children;
}
