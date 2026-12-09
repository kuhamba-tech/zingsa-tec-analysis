"use client";

import { useCallback, useEffect, useState } from "react";

export type SpaceWeatherAudience = "public" | "engineers";

const STORAGE_KEY = "zgiis.sw.audience";

function readStored(): SpaceWeatherAudience {
  if (typeof window === "undefined") return "public";
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "engineers" ? "engineers" : "public";
  } catch {
    return "public";
  }
}

/** Shared Public / Engineers reading mode for Space Weather (and News). */
export function useSpaceWeatherAudience(): {
  audience: SpaceWeatherAudience;
  setAudience: (next: SpaceWeatherAudience) => void;
  isPublic: boolean;
  isEngineer: boolean;
} {
  const [audience, setAudienceState] = useState<SpaceWeatherAudience>("public");

  useEffect(() => {
    setAudienceState(readStored());
  }, []);

  const setAudience = useCallback((next: SpaceWeatherAudience) => {
    setAudienceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore quota / private mode */
    }
  }, []);

  return {
    audience,
    setAudience,
    isPublic: audience === "public",
    isEngineer: audience === "engineers",
  };
}
