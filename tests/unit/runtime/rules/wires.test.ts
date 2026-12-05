import { describe, expect, it } from 'vitest';
import { WireGraph } from '@/model/schema';
import type { Game } from '@/runtime/game';
import { graphStates } from '@/model/wires';
import { game, lit, project, type Spec } from '../../../fixtures/build';

type Box = Record<string, unknown> & { id: string; type: string };
const VALUES = ['A', 'B', 'C', 'D'].map((id) => ({ id, name: id, start: 0 }));

/** A wire program from boxes (placed top-to-bottom in list order unless `y` is given) and wires `from.out>to.in`. */
function prog(boxes: Box[], wires: string[], extra: Record<string, unknown> = {}): WireGraph {
  return WireGraph.parse({
    id: 'g1',
    name: 'Test',
    nodes: boxes.map((b, i) => ({ x: 0, y: i * 100, ...b })),
    links: wires.map((w) => {
      const [a, b] = w.split('>') as [string, string];
      const [from, out] = a.split('.') as [string, string];
      const [to, inPort = 'in'] = b.split('.') as [string, string?];
      return { from, out, to, in: inPort };
    }),
    ...extra,
  });
}

function play(graph: WireGraph, spec: Spec = {}, kindId?: string) {
  const p = project({ values: VALUES, ...spec });
  (kindId ? p.kinds.find((k) => k.id === kindId)!.graphs : p.graphs).push(graph);
  return game(p);
}

const add = (id: string, valueId: string, amount: number | string = 1, op = 'add'): Box => ({ id, type: 'do', action: { type: 'changeValue', value: { valueId }, op, amount: lit(amount) } });
const when = (id: string, trigger: unknown): Box => ({ id, type: 'when', trigger });
const start = when('w', { type: 'sceneStart' });
const frame = when('w', { type: 'everyFrame' });
const vals = (g: Game) => ['A', 'B', 'C', 'D'].map((v) => g.values.game.get(v));
function press(g: Game, code: string) {
  g.input.keyDown(code);
  g.run(1);
  g.input.keyUp(code);
  g.run(1);
}

describe('wire programs', () => {
  it('runs every box an output is wired to, top box first, and splits checks into yes and no', () => {
    const { game: g } = play(
      prog(
        [
          start,
          { id: 'c', type: 'check', conds: [{ type: 'numCompare', a: lit(1), op: 'gt', b: lit(2) }] },
          add('set', 'A', 2, 'set'),
          add('inc', 'A', 1),
          add('yes', 'B'),
          add('no', 'C'),
        ],
        ['w.next>set', 'w.next>inc', 'w.next>c', 'c.yes>yes', 'c.no>no'],
      ),
    );
    g.run(1);
    // "set to 2" sits above "add 1", so it runs first: 2 + 1.
    expect(vals(g)).toEqual([3, 0, 1, 0]);
  });

  it('many wires can arrive at one box', () => {
    const { game: g } = play(prog([start, add('a', 'A'), add('b', 'A'), add('sum', 'B')], ['w.next>a', 'w.next>b', 'a.next>sum', 'b.next>sum']));
    g.run(1);
    expect(vals(g)).toEqual([2, 2, 0, 0]);
  });

  it('a wait box holds only its own wire; the flow goes on after it', () => {
    const { game: g } = play(
      prog([start, { id: 'wait', type: 'do', action: { type: 'wait', seconds: lit(1) } }, add('late', 'A'), add('now', 'B')], ['w.next>wait', 'wait.next>late', 'w.next>now']),
    );
    g.run(30);
    expect(vals(g)).toEqual([0, 1, 0, 0]);
    g.run(40);
    expect(vals(g)).toEqual([1, 1, 0, 0]);
  });

  it('repeat sends "each time" the given number of times, a gap apart, then "after"', () => {
    const { game: g } = play(prog([start, { id: 'r', type: 'repeat', times: lit(3), gap: lit(0.5) }, add('each', 'A'), add('after', 'B')], ['w.next>r', 'r.each>each', 'r.done>after']));
    g.run(1);
    expect(vals(g)).toEqual([1, 0, 0, 0]);
    g.run(63);
    expect(vals(g)).toEqual([3, 0, 0, 0]);
    g.run(30);
    expect(vals(g)).toEqual([3, 1, 0, 0]);
  });

  it('repeat with no gap runs all at once', () => {
    const { game: g } = play(prog([start, { id: 'r', type: 'repeat', times: lit(5), gap: lit(0) }, add('each', 'A'), add('after', 'B')], ['w.next>r', 'r.each>each', 'r.done>after']));
    g.run(1);
    expect(vals(g)).toEqual([5, 1, 0, 0]);
  });

  it('take turns goes 1, 2, 3, 1…; pick at random uses every way', () => {
    const turns = play(prog([frame, { id: 't', type: 'cycle', ways: 3 }, add('1', 'A'), add('2', 'B'), add('3', 'C')], ['w.next>t', 't.1>1', 't.2>2', 't.3>3'])).game;
    turns.run(9);
    expect(vals(turns)).toEqual([3, 3, 3, 0]);
    const rnd = play(prog([frame, { id: 'r', type: 'random', ways: 2 }, add('1', 'A'), add('2', 'B')], ['w.next>r', 'r.1>1', 'r.2>2'])).game;
    rnd.run(200);
    const [a = 0, b = 0] = vals(rnd) as number[];
    expect(a + b).toBe(200);
    expect(Math.min(a, b)).toBeGreaterThan(60);
  });

  it('once, cooldown and every-Nth remember between runs', () => {
    const { game: g } = play(
      prog(
        [
          frame,
          { id: 'o', type: 'once' },
          add('first', 'A'),
          add('again', 'B'),
          { id: 'cd', type: 'cooldown', seconds: lit(0.5) },
          add('go', 'C'),
          { id: 'n', type: 'counter', every: lit(3) },
          add('hit', 'D'),
        ],
        ['w.next>o', 'o.first>first', 'o.again>again', 'w.next>cd', 'cd.go>go', 'w.next>n', 'n.hit>hit'],
      ),
    );
    g.run(30);
    expect(vals(g)).toEqual([1, 29, 1, 10]);
    g.run(5);
    expect(vals(g)[2]).toBe(2);
  });

  it('a gate passes only while open; open, close and flip switch it', () => {
    const { game: g } = play(
      prog(
        [
          when('t', { type: 'key', key: 'KeyT', mode: 'pressed' }),
          when('o', { type: 'key', key: 'KeyO', mode: 'pressed' }),
          when('c', { type: 'key', key: 'KeyC', mode: 'pressed' }),
          when('f', { type: 'key', key: 'KeyF', mode: 'pressed' }),
          { id: 'gate', type: 'gate', open: false },
          add('pass', 'A'),
          add('shut', 'B'),
        ],
        ['t.next>gate.in', 'o.next>gate.open', 'c.next>gate.close', 'f.next>gate.toggle', 'gate.out>pass', 'gate.shut>shut'],
      ),
    );
    press(g, 'KeyT');
    press(g, 'KeyO');
    press(g, 'KeyT');
    press(g, 'KeyC');
    press(g, 'KeyT');
    press(g, 'KeyF');
    press(g, 'KeyT');
    expect(vals(g)).toEqual([2, 2, 0, 0]);
  });

  it('"wait for both" goes on once A and B have both arrived, then starts over', () => {
    const { game: g } = play(
      prog(
        [when('a', { type: 'key', key: 'KeyA', mode: 'pressed' }), when('b', { type: 'key', key: 'KeyB', mode: 'pressed' }), { id: 'both', type: 'both' }, add('out', 'A')],
        ['a.next>both.a', 'b.next>both.b', 'both.out>out'],
      ),
    );
    press(g, 'KeyA');
    press(g, 'KeyA');
    expect(vals(g)[0]).toBe(0);
    press(g, 'KeyB');
    expect(vals(g)[0]).toBe(1);
    press(g, 'KeyB');
    expect(vals(g)[0]).toBe(1);
    press(g, 'KeyA');
    expect(vals(g)[0]).toBe(2);
  });

  it('a loop with no wait is cut and reported; the game keeps running', () => {
    const { game: g } = play(prog([start, add('loop', 'A')], ['w.next>loop', 'loop.next>loop']));
    g.run(2);
    expect(g.diagnostics).toContainEqual({ type: 'runaway', ruleId: 'g1' });
    expect(vals(g)[0]).toBeGreaterThan(0);
  });

  it('a loop with a wait in it runs forever, once per wait', () => {
    const { game: g } = play(prog([start, add('inc', 'A'), { id: 'wait', type: 'do', action: { type: 'wait', seconds: lit(0.5) } }], ['w.next>inc', 'inc.next>wait', 'wait.next>inc']));
    g.run(61);
    expect(vals(g)[0]).toBe(3);
    expect(g.diagnostics).toEqual([]);
  });

  it('skips boxes with empty blanks and turned-off programs', () => {
    const blank = { id: 'blank', type: 'do', action: { type: 'changeValue', value: { unset: true }, op: 'add', amount: lit(1) } };
    const { game: g } = play(prog([start, blank, add('after', 'A'), add('ok', 'B')], ['w.next>blank', 'blank.next>after', 'w.next>ok']));
    g.run(1);
    expect(vals(g)).toEqual([0, 1, 0, 0]);
    const off = play(prog([start, add('a', 'A')], ['w.next>a'], { enabled: false })).game;
    off.run(1);
    expect(vals(off)[0]).toBe(0);
  });

  it('a Kind\'s program runs for each object, and memory boxes remember per object', () => {
    const { game: g } = play(prog([when('w', { type: 'key', key: 'Space', mode: 'pressed' }), { id: 'o', type: 'once' }, add('first', 'A'), add('again', 'B')], ['w.next>o', 'o.first>first', 'o.again>again']), {
      kinds: [{ id: 'coin' }],
      objects: [
        { id: 'c1', kind: 'coin', x: 0, y: 0 },
        { id: 'c2', kind: 'coin', x: 100, y: 0 },
      ],
    }, 'coin');
    press(g, 'Space');
    press(g, 'Space');
    expect(vals(g)).toEqual([2, 2, 0, 0]);
  });
});

describe('wire programs: objects, loops and functions', () => {
  const coins = {
    kinds: [{ id: 'hero' }, { id: 'coin' }],
    objects: [
      { id: 'h', kind: 'hero', x: 0, y: 0 },
      { id: 'near', kind: 'coin', x: 100, y: 0 },
      { id: 'far', kind: 'coin', x: 500, y: 0 },
      { id: 'mid', kind: 'coin', x: 300, y: 0 },
    ],
  };
  const destroyThat = (id: string): Box => ({ id, type: 'do', action: { type: 'destroy', target: { t: 'that', kindId: 'coin' } } });

  it('"for each" runs once per object with "that [Kind]" bound to it, then "after"', () => {
    const { game: g } = play(
      prog(
        [start, { id: 'each', type: 'forEach', kindId: 'coin' }, { id: 'far?', type: 'check', conds: [{ type: 'distance', a: { t: 'that', kindId: 'coin' }, b: { t: 'object', id: 'h' }, op: 'gt', amount: lit(200) }] }, destroyThat('kill'), add('after', 'A')],
        ['w.next>each', 'each.each>far?', 'far?.yes>kill', 'each.done>after'],
      ),
      coins,
    );
    g.run(1);
    expect(g.scene.world.byKind('coin').map((i) => i.id)).toEqual(['near']);
    expect(vals(g)[0]).toBe(1);
  });

  it('"pick" finds the nearest / farthest object, and says "none" when there is nothing', () => {
    const pick = (mode: string) =>
      play(prog([start, { id: 'p', type: 'pick', kindId: 'coin', mode, from: { t: 'object', id: 'h' } }, destroyThat('kill'), add('none', 'A')], ['w.next>p', 'p.found>kill', 'p.none>none']), coins).game;
    const near = pick('nearest');
    near.run(1);
    expect(near.scene.world.get('near')).toBeUndefined();
    expect(near.scene.world.byKind('coin')).toHaveLength(2);
    const far = pick('farthest');
    far.run(1);
    expect(far.scene.world.get('far')).toBeUndefined();
    const empty = play(prog([start, { id: 'p', type: 'pick', kindId: 'coin', mode: 'random' }, add('none', 'A')], ['w.next>p', 'p.none>none']), { kinds: [{ id: 'coin' }] }).game;
    empty.run(1);
    expect(vals(empty)[0]).toBe(1);
  });

  it('"repeat while" runs every frame while its check holds, then "after"', () => {
    const { game: g } = play(
      prog([start, { id: 'loop', type: 'while', conds: [{ type: 'compare', value: { valueId: 'A' }, op: 'lt', to: lit(5) }], gap: lit(0) }, add('inc', 'A'), add('after', 'B')], ['w.next>loop', 'loop.each>inc', 'loop.done>after']),
    );
    // The scene-start flow runs before the first step, then once per step.
    g.run(3);
    expect(vals(g)).toEqual([4, 0, 0, 0]);
    g.run(10);
    expect(vals(g)).toEqual([5, 1, 0, 0]);
  });

  it('"switch" goes out of the matching case, the first it is at least, or "other"', () => {
    const run = (mode: string, v: number) => {
      const { game: g } = play(prog([start, { id: 's', type: 'switch', value: lit(v), mode, cases: [10, 5, 1] }, add('a', 'A'), add('b', 'B'), add('c', 'C'), add('d', 'D')], ['w.next>s', 's.c1>a', 's.c2>b', 's.c3>c', 's.else>d']));
      g.run(1);
      return vals(g);
    };
    expect(run('eq', 5)).toEqual([0, 1, 0, 0]);
    expect(run('eq', 7)).toEqual([0, 0, 0, 1]);
    expect(run('atLeast', 7)).toEqual([0, 1, 0, 0]);
    expect(run('atLeast', 0)).toEqual([0, 0, 0, 1]);
  });

  it('"wait one frame" in a loop runs once per frame; "stop" ends it', () => {
    const { game: g } = play(
      prog(
        [start, add('inc', 'A'), { id: 'f', type: 'frame' }, when('k', { type: 'key', key: 'KeyS', mode: 'pressed' }), { id: 'stop', type: 'stop', forget: false }, { id: 'dot', type: 'relay' }],
        ['w.next>dot', 'dot.next>inc', 'inc.next>f', 'f.next>inc', 'k.next>stop'],
      ),
    );
    g.run(10);
    expect(vals(g)[0]).toBe(11);
    press(g, 'KeyS');
    const at = vals(g)[0];
    g.run(10);
    expect(vals(g)[0]).toBe(at);
    expect(g.diagnostics).toEqual([]);
  });

  it('"call" runs the named function with the caller\'s objects, then goes on; recursion is cut', () => {
    const { game: g } = play(
      prog(
        [start, { id: 'p', type: 'pick', kindId: 'coin', mode: 'nearest', from: { t: 'object', id: 'h' } }, { id: 'call', type: 'call', name: 'Take' }, add('then', 'B'), { id: 'fn', type: 'func', name: 'Take' }, destroyThat('kill'), add('count', 'A')],
        ['w.next>p', 'p.found>call', 'call.next>then', 'fn.next>kill', 'kill.next>count'],
      ),
      coins,
    );
    g.run(1);
    expect(g.scene.world.get('near')).toBeUndefined();
    expect(vals(g)).toEqual([1, 1, 0, 0]);
    const rec = play(prog([start, { id: 'call', type: 'call', name: 'F' }, { id: 'fn', type: 'func', name: 'F' }, { id: 'again', type: 'call', name: 'F' }], ['w.next>call', 'fn.next>again'])).game;
    rec.run(1);
    expect(rec.diagnostics).toContainEqual({ type: 'runaway', ruleId: 'g1' });
  });

  it('"move forward" follows the rotation and "launch" sets a speed at an angle', () => {
    const { game: g } = play(
      prog(
        [
          start,
          { id: 'turn', type: 'do', action: { type: 'setProp', target: { t: 'object', id: 'h' }, p: 'rotation', op: 'set', amount: lit(90) } },
          { id: 'fwd', type: 'do', action: { type: 'moveForward', target: { t: 'object', id: 'h' }, distance: lit(50) } },
          { id: 'go', type: 'do', action: { type: 'launch', target: { t: 'object', id: 'c' }, angle: lit(180), speed: lit(120) } },
        ],
        ['w.next>turn', 'turn.next>fwd', 'w.next>go'],
      ),
      { kinds: [{ id: 'hero' }, { id: 'coin' }], objects: [{ id: 'h', kind: 'hero', x: 0, y: 0 }, { id: 'c', kind: 'coin', x: 300, y: 300 }] },
    );
    g.run(1);
    const h = g.scene.world.get('h')!;
    expect([Math.round(h.x), Math.round(h.y)]).toEqual([0, 50]);
    const c = g.scene.world.get('c')!;
    expect([Math.round(c.vx), Math.round(c.vy)]).toEqual([-120, 0]);
  });
});

describe('wire program checks', () => {
  it('"that [Kind]" is fine where a When that binds the Kind reaches, broken elsewhere', () => {
    const p = project({ kinds: [{ id: 'hero' }, { id: 'coin' }] });
    p.graphs.push(
      prog(
        [
          when('touch', { type: 'touches', a: { t: 'any', kindId: 'hero' }, b: { t: 'any', kindId: 'coin' } }),
          { id: 'take', type: 'do', action: { type: 'destroy', target: { t: 'that', kindId: 'coin' } } },
          start,
          { id: 'bad', type: 'do', action: { type: 'destroy', target: { t: 'that', kindId: 'coin' } } },
        ],
        ['touch.next>take', 'w.next>bad'],
      ),
    );
    const st = graphStates(p).get('g1')!;
    expect(st.get('take')!.state).toBe('ok');
    expect(st.get('bad')!.state).toBe('broken');
  });

  it('refuses wires to boxes that do not exist', () => {
    expect(() => prog([start], ['w.next>ghost'])).toThrow();
  });
});
