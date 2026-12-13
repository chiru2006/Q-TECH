import { useCallback, useEffect, useState } from "react";

/** Counts down from `start` seconds to 0. Call restart(n) to begin again. */
export function useCountdown(start: number): [number, (n: number) => void] {
  const [left, setLeft] = useState(start);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  const restart = useCallback((n: number) => setLeft(n), []);
  return [left, restart];
}
