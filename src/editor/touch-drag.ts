import { useEffect, type RefObject } from 'react';

/**
 * Drag and drop for touch screens, where HTML drag and drop does not exist.
 * Press and hold a tile, then drag it: a copy follows the finger and, on
 * release, the element under it marked `data-touchdrop` gets a TOUCH_DROP
 * event (see useTouchDrop). A quick tap calls `onTap` instead. Mouse and pen
 * keep the normal HTML drag and drop.
 */

export const TOUCH_DROP = 'stickwix-touchdrop';

export interface TouchDropDetail<T = unknown> {
  payload: T;
  clientX: number;
  clientY: number;
}

/** Hold this long without moving to pick a tile up. */
const HOLD_MS = 260;
/** Moving further than this before the hold ends means the finger is scrolling the list. */
const SLOP = 10;

let active: (() => void) | null = null;

function startTouchDrag(e: React.PointerEvent<HTMLElement>, payload: unknown, onTap?: () => void) {
  active?.();
  const source = e.currentTarget;
  const doc = source.ownerDocument;
  const sx = e.clientX;
  const sy = e.clientY;
  const t0 = performance.now();
  let ghost: HTMLElement | null = null;
  let moved = false;

  const place = (x: number, y: number) => ghost && (ghost.style.transform = `translate(${x - 36}px, ${y - 36}px)`);
  const begin = () => {
    ghost = source.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-testid');
    ghost.classList.add('touch-ghost');
    doc.body.appendChild(ghost);
    doc.body.classList.add('touch-dragging');
    place(sx, sy);
    navigator.vibrate?.(12);
  };
  const timer = setTimeout(begin, HOLD_MS);

  const onMove = (te: TouchEvent) => {
    const t = te.touches[0];
    if (!t) return;
    if (ghost) {
      te.preventDefault();
      place(t.clientX, t.clientY);
    } else if (Math.hypot(t.clientX - sx, t.clientY - sy) > SLOP) {
      moved = true;
      clearTimeout(timer);
    }
  };
  const onEnd = (te: TouchEvent) => {
    const t = te.changedTouches[0];
    const dropped = !!ghost;
    finish();
    if (te.type !== 'touchend' || !t) return;
    if (!dropped) {
      if (!moved && performance.now() - t0 < HOLD_MS) onTap?.();
      return;
    }
    const target = doc.elementFromPoint(t.clientX, t.clientY)?.closest('[data-touchdrop]');
    const detail: TouchDropDetail = { payload, clientX: t.clientX, clientY: t.clientY };
    target?.dispatchEvent(new CustomEvent(TOUCH_DROP, { detail }));
  };
  const finish = () => {
    clearTimeout(timer);
    ghost?.remove();
    doc.body.classList.remove('touch-dragging');
    window.removeEventListener('touchmove', onMove);
    window.removeEventListener('touchend', onEnd);
    window.removeEventListener('touchcancel', onEnd);
    active = null;
  };
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onEnd);
  window.addEventListener('touchcancel', onEnd);
  active = finish;
}

/** Props for a draggable tile: hold-and-drag on touch screens, `onTap` for a quick tap. */
export function touchDragProps(payload: unknown, onTap?: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => e.pointerType === 'touch' && startTouchDrag(e, payload, onTap),
    // A long press must pick the tile up, not open the browser's menu.
    onContextMenu: (e: React.MouseEvent) => (e.nativeEvent as PointerEvent).pointerType === 'touch' && e.preventDefault(),
  };
}

/**
 * Calls `onDrop` when a touch drag is released over `ref` (which must carry `data-touchdrop`).
 * Re-attaches after every render, so it follows an element that comes and goes.
 */
export function useTouchDrop<T>(ref: RefObject<HTMLElement | null>, onDrop: (d: TouchDropDetail<T>) => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = (e: Event) => onDrop((e as CustomEvent<TouchDropDetail<T>>).detail);
    el.addEventListener(TOUCH_DROP, on);
    return () => el.removeEventListener(TOUCH_DROP, on);
  });
}
