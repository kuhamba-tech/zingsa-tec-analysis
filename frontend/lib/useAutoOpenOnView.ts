"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Opens a chart explanation while the panel is in view, and closes it when
 * the panel scrolls out of view (passed through). Manual toggles still work
 * while the panel remains visible.
 */
export function useAutoOpenOnView(
  ref: RefObject<Element | null>,
  open: boolean,
  setOpen: (next: boolean) => void,
  {
    enabled = true,
    threshold = 0.28,
    rootMargin = "0px 0px -12% 0px",
  }: {
    enabled?: boolean;
    threshold?: number;
    rootMargin?: string;
  } = {},
) {
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!enabled) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (!openRef.current) setOpen(true);
          return;
        }
        if (openRef.current) setOpen(false);
      },
      { threshold, rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, ref, rootMargin, setOpen, threshold]);
}
