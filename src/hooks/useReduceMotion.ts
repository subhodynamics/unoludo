import { useCallback, useEffect, useState } from 'react';

const REDUCE_MOTION_KEY = 'fourfold_reduce_motion_v1';

function readInitialReduceMotion(): boolean {
  try {
    const saved = localStorage.getItem(REDUCE_MOTION_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return false;
}

export function useReduceMotion() {
  const [reduceMotion, setReduceMotion] = useState<boolean>(readInitialReduceMotion);

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false';
  }, [reduceMotion]);

  const toggleReduceMotion = useCallback(() => {
    setReduceMotion((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(REDUCE_MOTION_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  return { reduceMotion, toggleReduceMotion };
}
