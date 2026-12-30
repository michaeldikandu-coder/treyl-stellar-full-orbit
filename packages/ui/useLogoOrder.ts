"use client";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

type Gesture = {
  pointer: number;
  start: number;
  from: number;
  to: number;
  step: number;
  moving: boolean;
};

export function useLogoOrder(owner: string, ids: string[]) {
  const key = "treyl.logoOrder.v1." + owner;
  const [order, setOrder] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        Array.isArray(saved) &&
        new Set(saved).size === saved.length &&
        saved.every((id) => ids.includes(id))
      )
        return [...saved, ...ids.filter((id) => !saved.includes(id))];
    } catch {
      /* Storage can be unavailable. */
    }
    return ids;
  });
  const gesture = useRef<Gesture | null>(null);
  const suppress = useRef(false);
  const [drag, setDrag] = useState<{
    from: number;
    to: number;
    x: number;
    step: number;
  }>();
  const [message, announce] = useState("");
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close().catch(() => {});
      audio.current = null;
    },
    [],
  );
  function enableSound() {
    try {
      const ctx = (audio.current ??= new AudioContext());
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    } catch {
      /* Reordering works without Web Audio. */
    }
  }
  function tick() {
    const ctx = audio.current;
    if (!ctx || ctx.state === "closed") return;
    const buffer = ctx.createBuffer(
      1,
      Math.ceil(ctx.sampleRate * 0.018),
      ctx.sampleRate,
    );
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] =
        (Math.random() - 0.5) * 0.25 * Math.exp((-6 * i) / samples.length);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  }
  function move(from: number, to: number, button: HTMLButtonElement) {
    if (from === to) return;
    const next = order.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
    announce(
      button.title.split(" · ")[0] +
        ", position " +
        (to + 1) +
        " of " +
        order.length,
    );
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Session only. */
    }
    if (document.activeElement === button)
      requestAnimationFrame(() => button.focus({ preventScroll: true }));
  }
  function props(index: number) {
    const active = drag?.from === index;
    let shift = 0;
    if (drag) {
      if (active) shift = drag.x;
      else if (index > drag.from && index <= drag.to) shift = -drag.step;
      else if (index < drag.from && index >= drag.to) shift = drag.step;
    }
    function finish(e: PointerEvent<HTMLButtonElement>, commit: boolean) {
      const g = gesture.current;
      if (!g || g.pointer !== e.pointerId) return;
      gesture.current = null;
      setDrag(undefined);
      if (commit && g.moving) move(g.from, g.to, e.currentTarget);
    }
    return {
      style: drag ? { transform: "translateX(" + shift + "px)" } : undefined,
      "data-moving": active || undefined,
      "aria-keyshortcuts": "Alt+ArrowLeft Alt+ArrowRight",
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (!e.isPrimary || e.button !== 0 || gesture.current) return;
        suppress.current = false;
        enableSound();
        const button = e.currentTarget;
        button.setPointerCapture(e.pointerId);
        gesture.current = {
          pointer: e.pointerId,
          start: e.clientX,
          from: index,
          to: index,
          step:
            button.parentElement!.getBoundingClientRect().width / order.length,
          moving: false,
        };
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const g = gesture.current;
        if (!g || g.pointer !== e.pointerId) return;
        const delta = e.clientX - g.start;
        if (!g.moving && Math.abs(delta) < 6) return;
        g.moving = true;
        suppress.current = true;
        const x = Math.max(
          -g.from * g.step,
          Math.min(delta, (order.length - 1 - g.from) * g.step),
        );
        const to = g.from + Math.round(x / g.step);
        if (to !== g.to) {
          tick();
          g.to = to;
        }
        setDrag({ from: g.from, to, x, step: g.step });
      },
      onPointerUp: (e: PointerEvent<HTMLButtonElement>) => finish(e, true),
      onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => finish(e, false),
      onLostPointerCapture: (e: PointerEvent<HTMLButtonElement>) =>
        finish(e, false),
      onClickCapture(e: MouseEvent<HTMLButtonElement>) {
        if (suppress.current && e.detail) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        if (
          !e.altKey ||
          !["ArrowLeft", "ArrowRight"].includes(e.key) ||
          gesture.current
        )
          return;
        e.preventDefault();
        const to = index + (e.key === "ArrowLeft" ? -1 : 1);
        if (to < 0 || to >= order.length) return;
        enableSound();
        tick();
        move(index, to, e.currentTarget);
      },
    };
  }
  return { order, props, message, dragging: !!drag, enableSound, tick };
}
