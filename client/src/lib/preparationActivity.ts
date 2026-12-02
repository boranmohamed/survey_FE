import { useEffect, useRef } from "react";
import type { PreparationActivity } from "@shared/routes";

type Stage = "review_ms" | "editing_ms" | "approval_ms";
const idleLimitMs = 15_000;

export function createPreparationActivityClock() {
  const totals = { review_ms: 0, editing_ms: 0, approval_ms: 0 };
  let stage: Stage | undefined;
  let lastInteraction = -Infinity;
  let cursor = 0;

  function advance(now: number) {
    if (stage) totals[stage] += Math.max(0, Math.min(now, lastInteraction + idleLimitMs) - cursor);
    cursor = now;
  }

  return {
    interact(now: number) {
      if (!stage) return;
      advance(now);
      lastInteraction = now;
    },
    stop(now: number) { advance(now); lastInteraction = -Infinity; },
    setStage(now: number, next: Stage | undefined) {
      advance(now);
      if (!next) lastInteraction = -Infinity;
      stage = next;
    },
    read(now: number) {
      advance(now);
      return {
        review_ms: Math.floor(totals.review_ms),
        editing_ms: Math.floor(totals.editing_ms),
        approval_ms: Math.floor(totals.approval_ms),
      };
    },
  };
}

export function usePreparationActivity(threadId: string | undefined, version: number | undefined, stage: Stage | undefined) {
  const current = useRef<{ clock: ReturnType<typeof createPreparationActivityClock>; sessionId: string }>();
  useEffect(() => {
    const sessionId = globalThis.crypto?.randomUUID?.();
    if (!threadId || version == null || !sessionId) return;
    const clock = createPreparationActivityClock();
    current.current = { clock, sessionId };

    const interact = (event: Event) => {
      if (event.isTrusted && !document.hidden && document.hasFocus() && event.target instanceof Element &&
          event.target.closest("[data-preparation-activity]")) clock.interact(performance.now());
    };
    const stop = () => clock.stop(performance.now());
    const types = ["pointerdown", "keydown", "input", "wheel"] as const;
    for (const type of types) document.addEventListener(type, interact, { capture: true, passive: true });
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("blur", stop);
    return () => {
      for (const type of types) document.removeEventListener(type, interact, true);
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("blur", stop);
      current.current = undefined;
    };
  }, [threadId, version]);

  useEffect(() => {
    current.current?.clock.setStage(performance.now(), stage);
  }, [stage, threadId, version]);

  return {
    stop: () => current.current?.clock.stop(performance.now()),
    snapshot(): PreparationActivity | undefined {
      const session = current.current;
      if (!session) return;
      const times = session.clock.read(performance.now());
      if (Object.values(times).some(value => value > 0)) return { session_id: session.sessionId, ...times };
    },
  };
}
