import { describe, expect, it } from 'vitest';
import { Input } from '@/runtime/input';
import { attachTouchControls, padDirs, touchLayout } from '@/runtime/touch-controls';
import { project } from '../../fixtures/build';

const keyRule = (key: string) => ({ id: `r-${key}`, trigger: { type: 'key', key, mode: 'pressed' }, actions: [{ type: 'changeValue', value: { unset: true }, op: 'add', amount: { lit: 1 } }] });

function pointer(type: string, pointerId: number) {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId, pointerType: 'touch', clientX: 0, clientY: 0 });
}

describe('touchLayout', () => {
  it('gives a platformer left/right and a Jump button that presses Space', () => {
    const l = touchLayout(project({ kinds: [{ id: 'hero', stickers: [{ type: 'platformer' }] }] }))!;
    expect(l.dirs.left).toEqual(['ArrowLeft', 'KeyA']);
    expect(l.dirs.right).toEqual(['ArrowRight', 'KeyD']);
    expect(l.dirs.up).toEqual([]);
    expect(l.buttons).toEqual([{ codes: ['Space'], label: 'Jump' }]);
  });

  it('gives a WASD top-down game all four directions with only the WASD codes', () => {
    const l = touchLayout(project({ kinds: [{ id: 'hero', stickers: [{ type: 'topdown', settings: { keys: 'wasd' } }] }] }))!;
    expect(l.dirs).toEqual({ left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'] });
    expect(l.buttons).toEqual([]);
  });

  it('turns keys read by rules into buttons and arrow keys in rules into the pad', () => {
    const l = touchLayout(project({ kinds: [{ id: 'hero', rules: [keyRule('KeyZ')] }], sceneRules: [keyRule('ArrowUp'), keyRule('AnyKey')] }))!;
    expect(l.dirs.up).toEqual(['ArrowUp']);
    expect(l.buttons).toEqual([
      { codes: ['KeyZ'], label: 'Z' },
      { codes: ['Enter'], label: 'Go' },
    ]);
  });

  it('adds the shooter fire key, but not when it fires with a click', () => {
    const keyed = touchLayout(project({ kinds: [{ id: 'gun', stickers: [{ type: 'shooter', settings: { key: 'KeyF' } }] }] }))!;
    expect(keyed.buttons).toEqual([{ codes: ['KeyF'], label: 'F' }]);
    expect(touchLayout(project({ kinds: [{ id: 'gun', stickers: [{ type: 'shooter', settings: { fireWith: 'click' } }] }] }))).toBeNull();
  });

  it('is null for a game that never reads the keyboard', () => {
    expect(touchLayout(project({ kinds: [{ id: 'coin', stickers: [{ type: 'clickable' }] }] }))).toBeNull();
  });
});

describe('padDirs', () => {
  it('ignores a finger near the centre and gives diagonals between the axes', () => {
    expect([...padDirs(5, 5, 100, false)]).toEqual([]);
    expect([...padDirs(80, 0, 100, false)]).toEqual(['right']);
    expect([...padDirs(-60, -60, 100, false)].sort()).toEqual(['left', 'up']);
    expect([...padDirs(10, 80, 100, false)]).toEqual(['down']);
  });

  it('only reads sideways movement on a left/right pad', () => {
    expect([...padDirs(-40, -90, 100, true)]).toEqual(['left']);
  });
});

describe('attachTouchControls', () => {
  it('holds the key while a button is pressed and releases it on lift and on detach', () => {
    const input = new Input();
    const p = project({ kinds: [{ id: 'hero', rules: [keyRule('KeyZ'), keyRule('KeyX')] }] });
    const detach = attachTouchControls(input, p, document.body);
    const [z, x] = [...document.querySelectorAll<HTMLElement>('.swx-btn')];
    z!.dispatchEvent(pointer('pointerdown', 1));
    expect(input.state.held.has('KeyZ')).toBe(true);
    z!.dispatchEvent(pointer('pointerup', 1));
    expect(input.state.held.has('KeyZ')).toBe(false);
    x!.dispatchEvent(pointer('pointerdown', 2));
    detach();
    expect(input.state.held.size).toBe(0);
    expect(document.querySelector('.swx-touch')).toBeNull();
  });

  it('keeps a key held while a second finger is still on the button', () => {
    const input = new Input();
    const detach = attachTouchControls(input, project({ kinds: [{ id: 'hero', rules: [keyRule('KeyZ')] }] }), document.body);
    const z = document.querySelector<HTMLElement>('.swx-btn')!;
    z.dispatchEvent(pointer('pointerdown', 1));
    z.dispatchEvent(pointer('pointerdown', 2));
    z.dispatchEvent(pointer('pointerup', 1));
    expect(input.state.held.has('KeyZ')).toBe(true);
    z.dispatchEvent(pointer('pointerup', 2));
    expect(input.state.held.has('KeyZ')).toBe(false);
    detach();
  });
});
