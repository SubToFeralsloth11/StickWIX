import type { Project } from '../model/schema';
import { keyName } from '../model/sentence';
import type { Input } from './input';
import { KEYS } from './stickers/define';

type Dir = keyof typeof KEYS;
const DIRS: Dir[] = ['left', 'right', 'up', 'down'];
/** Direction of every arrow/WASD code. */
const DIR_OF: Record<string, Dir> = {};
for (const d of DIRS) for (const c of [...KEYS[d].arrows, ...KEYS[d].wasd]) DIR_OF[c] = d;

/** Most action buttons shown at once; a phone has room for about this many. */
const MAX_BUTTONS = 6;

export interface TouchButton {
  /** Key codes pressed together while the button is held. */
  codes: string[];
  label: string;
}

/** On-screen controls a game needs on a touch screen: a direction pad and action buttons. */
export interface TouchLayout {
  /** Key codes each pad direction presses; an empty list means the game never reads that direction. */
  dirs: Record<Dir, string[]>;
  buttons: TouchButton[];
}

/** Every `{ type: 'key' | 'keyHeld', key }` in the rules (triggers and checks, at any depth). */
function ruleKeys(node: unknown, out: Set<string>) {
  if (Array.isArray(node)) {
    for (const x of node) ruleKeys(x, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const o = node as Record<string, unknown>;
  if ((o.type === 'key' || o.type === 'keyHeld') && typeof o.key === 'string' && o.key) out.add(o.key);
  for (const v of Object.values(o)) if (v && typeof v === 'object') ruleKeys(v, out);
}

/**
 * Works out which keys the game reads (controller stickers, shooter fire keys,
 * key rules, the pause key) and turns them into a touch layout. Null when the
 * game never reads the keyboard, so tap-only games get no clutter.
 */
export function touchLayout(project: Project): TouchLayout | null {
  const codes = new Set<string>();
  let jump = false;
  const stickers = [
    ...project.kinds.flatMap((k) => k.stickers),
    ...project.scenes.flatMap((s) => s.objects.flatMap((o) => o.overrides.addStickers ?? [])),
  ];
  for (const st of stickers) {
    const s = st.settings as Record<string, unknown>;
    const scheme = (s.keys ?? 'both') as 'both' | 'arrows' | 'wasd';
    const pick = (d: Dir) => (scheme === 'both' ? [...KEYS[d].arrows, ...KEYS[d].wasd] : KEYS[d][scheme]);
    if (st.type === 'platformer') {
      for (const c of [...pick('left'), ...pick('right')]) codes.add(c);
      jump = true;
    } else if (st.type === 'topdown') {
      for (const d of DIRS) for (const c of pick(d)) codes.add(c);
    } else if (st.type === 'shooter' && s.fireWith === 'key' && typeof s.key === 'string') codes.add(s.key);
  }
  ruleKeys(project.rules, codes);
  for (const k of project.kinds) ruleKeys(k.rules, codes);
  for (const s of project.scenes) ruleKeys(s.rules, codes);
  if (project.settings.pauseKey) codes.add(project.settings.pauseKey);

  const dirs: Record<Dir, string[]> = { left: [], right: [], up: [], down: [] };
  const buttons: TouchButton[] = [];
  if (jump) buttons.push({ codes: ['Space'], label: 'Jump' });
  for (const c of codes) {
    const d = DIR_OF[c];
    if (d) dirs[d].push(c);
    else if (c === 'Space' && jump) continue;
    else if (c === 'AnyKey') buttons.push({ codes: ['Enter'], label: 'Go' });
    else if (c === project.settings.pauseKey) buttons.push({ codes: [c], label: 'Pause' });
    else buttons.push({ codes: [c], label: keyName(c) });
  }
  if (!DIRS.some((d) => dirs[d].length) && !buttons.length) return null;
  return { dirs, buttons: buttons.slice(0, MAX_BUTTONS) };
}

const STYLE_ID = 'stickwix-touch-style';
const CSS = `
.swx-touch{position:absolute;inset:0;pointer-events:none;z-index:20;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;font:800 15px/1 ui-rounded,system-ui,sans-serif;color:#fff}
.swx-touch[hidden]{display:none}
.swx-touch>*{pointer-events:auto;touch-action:none;position:absolute;bottom:calc(18px + env(safe-area-inset-bottom,0px))}
.swx-pad{left:calc(18px + env(safe-area-inset-left,0px));width:136px;height:136px;border-radius:50%;background:#ffffff1f;border:2px solid #ffffff40;box-shadow:0 6px 24px #0006;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.swx-pad.h{width:176px;height:76px;border-radius:38px}
.swx-arrow{position:absolute;font-size:15px;opacity:.75;transform:translate(-50%,-50%)}
.swx-arrow.on{opacity:1;color:#ffd166}
.swx-knob{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:#ffffff59;border:2px solid #ffffffaa;transition:transform .06s}
.swx-btns{right:calc(18px + env(safe-area-inset-right,0px));display:flex;flex-wrap:wrap-reverse;flex-direction:row-reverse;gap:12px;max-width:min(240px,46vw);justify-content:flex-start}
.swx-btn{min-width:68px;height:68px;padding:0 12px;border-radius:34px;display:grid;place-items:center;background:#ffffff26;border:2px solid #ffffff59;box-shadow:0 6px 24px #0006;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);white-space:nowrap;text-shadow:0 1px 2px #0008}
.swx-btn.on{background:#ffd16688;border-color:#ffd166}
`;

function ensureStyle(doc: Document) {
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  doc.head.appendChild(s);
}

/** Share of the pad radius the finger must move before a direction counts. */
const DEAD = 0.25;
/** sin(22.5°): a direction is on within 67.5° of its axis, which gives 8 even sectors. */
const SECTOR = 0.38;

/** Directions under a finger at (dx, dy) from the pad centre, `r` = pad radius. */
export function padDirs(dx: number, dy: number, r: number, horizontalOnly: boolean): Set<Dir> {
  const on = new Set<Dir>();
  if (horizontalOnly) {
    if (Math.abs(dx) < r * DEAD * 0.5) return on;
    on.add(dx < 0 ? 'left' : 'right');
    return on;
  }
  const len = Math.hypot(dx, dy);
  if (len < r * DEAD) return on;
  const nx = dx / len;
  const ny = dy / len;
  if (nx > SECTOR) on.add('right');
  if (nx < -SECTOR) on.add('left');
  if (ny > SECTOR) on.add('down');
  if (ny < -SECTOR) on.add('up');
  return on;
}

/**
 * Puts touch controls over a running game: a pad bottom-left, buttons bottom-right.
 * They press the same key codes the keyboard would, so stickers and rules need no
 * changes. Shown on touch screens (and after any touch), hidden again when a real
 * key is pressed. Returns a detach function that releases everything it held.
 */
export function attachTouchControls(input: Input, project: Project, host: HTMLElement): () => void {
  const layout = touchLayout(project);
  if (!layout) return () => {};
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  ensureStyle(doc);
  const layer = doc.createElement('div');
  layer.className = 'swx-touch';
  layer.dataset.testid = 'touch-controls';
  layer.hidden = !win.matchMedia?.('(pointer: coarse)').matches;
  host.appendChild(layer);

  // Our own count per code, so two controls sharing a code never release each other.
  const holds = new Map<string, number>();
  const press = (codes: string[]) => {
    for (const c of codes) {
      const n = holds.get(c) ?? 0;
      holds.set(c, n + 1);
      if (n === 0) input.keyDown(c);
    }
  };
  const release = (codes: string[]) => {
    for (const c of codes) {
      const n = holds.get(c) ?? 0;
      if (n <= 1) {
        holds.delete(c);
        if (n === 1) input.keyUp(c);
      } else holds.set(c, n - 1);
    }
  };
  const swallow = (e: Event) => {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  };
  // The layer itself ignores the pointer, so these only come from the controls: keep them from the
  // window listeners that move the game's mouse, and from the long-press menu.
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) layer.addEventListener(t, (e) => e.stopPropagation());
  layer.addEventListener('contextmenu', swallow);

  const hasPad = DIRS.some((d) => layout.dirs[d].length);
  if (hasPad) {
    const horizontalOnly = !layout.dirs.up.length && !layout.dirs.down.length;
    const pad = doc.createElement('div');
    pad.className = `swx-pad${horizontalOnly ? ' h' : ''}`;
    pad.setAttribute('aria-hidden', 'true');
    const arrows = new Map<Dir, HTMLElement>();
    const SYMBOL: Record<Dir, string> = { left: '◀', right: '▶', up: '▲', down: '▼' };
    const POS: Record<Dir, [string, string]> = horizontalOnly
      ? { left: ['22%', '50%'], right: ['78%', '50%'], up: ['50%', '0'], down: ['50%', '100%'] }
      : { left: ['14%', '50%'], right: ['86%', '50%'], up: ['50%', '14%'], down: ['50%', '86%'] };
    for (const d of DIRS) {
      if (!layout.dirs[d].length) continue;
      const a = doc.createElement('span');
      a.className = 'swx-arrow';
      a.textContent = SYMBOL[d];
      a.style.left = POS[d][0];
      a.style.top = POS[d][1];
      pad.appendChild(a);
      arrows.set(d, a);
    }
    const knob = doc.createElement('span');
    knob.className = 'swx-knob';
    pad.appendChild(knob);
    layer.appendChild(pad);

    let finger: number | null = null;
    let held = new Set<Dir>();
    const set = (next: Set<Dir>) => {
      for (const d of held) if (!next.has(d)) release(layout.dirs[d]);
      for (const d of next) if (!held.has(d)) press(layout.dirs[d]);
      held = next;
      for (const [d, el] of arrows) el.classList.toggle('on', held.has(d));
    };
    const track = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      const rad = Math.min(r.width, r.height) / 2 || 1;
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const max = horizontalOnly ? r.width / 2 - 26 : rad - 26;
      const len = Math.hypot(dx, horizontalOnly ? 0 : dy) || 1;
      const k = Math.min(1, max / len);
      knob.style.transform = `translate(${dx * k}px, ${horizontalOnly ? 0 : dy * k}px)`;
      set(new Set([...padDirs(dx, dy, rad, horizontalOnly)].filter((d) => layout.dirs[d].length)));
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      finger = null;
      knob.style.transform = '';
      set(new Set());
    };
    pad.addEventListener('pointerdown', (e) => {
      swallow(e);
      if (finger !== null) return;
      finger = e.pointerId;
      pad.setPointerCapture?.(e.pointerId);
      track(e);
    });
    pad.addEventListener('pointermove', (e) => e.pointerId === finger && track(e));
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    pad.addEventListener('lostpointercapture', end);
  }

  if (layout.buttons.length) {
    const box = doc.createElement('div');
    box.className = 'swx-btns';
    for (const b of layout.buttons) {
      const el = doc.createElement('div');
      el.className = 'swx-btn';
      el.textContent = b.label;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', b.label);
      const fingers = new Set<number>();
      el.addEventListener('pointerdown', (e) => {
        swallow(e);
        el.setPointerCapture?.(e.pointerId);
        if (!fingers.size) press(b.codes);
        fingers.add(e.pointerId);
        el.classList.add('on');
      });
      const up = (e: PointerEvent) => {
        if (!fingers.delete(e.pointerId) || fingers.size) return;
        release(b.codes);
        el.classList.remove('on');
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      box.appendChild(el);
    }
    layer.appendChild(box);
  }

  // Show on any touch, hide when someone uses a real keyboard.
  const onAnyPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch') layer.hidden = false;
  };
  const onKey = (e: KeyboardEvent) => {
    if (!e.repeat) layer.hidden = true;
  };
  win.addEventListener('pointerdown', onAnyPointer, true);
  win.addEventListener('keydown', onKey, true);
  return () => {
    win.removeEventListener('pointerdown', onAnyPointer, true);
    win.removeEventListener('keydown', onKey, true);
    for (const [c] of holds) input.keyUp(c);
    holds.clear();
    layer.remove();
  };
}
