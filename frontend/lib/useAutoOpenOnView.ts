"use client";

import { useEffect, type RefObject } from "react";

/**
 * Opens a chart explanation the first time the panel scrolls into view.
 * Callers keep their own open/close toggle after that.
 */
export function useAutoOpenOnView(
  ref: RefObject<Element | null>,
  open: boolean,
  setOpen: (next: boolean) => void,
  {
    enabled = true,
    threshold = 0.35,
    rootMargin = "0px 0px -8% 0px",
  }: {
    enabled?: boolean;
    threshold?: number;
    rootMargin?: string;
  } = {},
) {
  useEffect(() => {
    if (!enabled || open) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    let opened = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || opened) return;
        opened = true;
        setOpen(true);
        observer.disconnect();
      },
      { threshold, rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, open, ref, rootMargin, setOpen, threshold]);
}
