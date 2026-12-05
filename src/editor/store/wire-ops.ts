import { current, type Draft } from 'immer';
import { newId, uniqueName } from '@/model/ids';
import type { RuleOwner } from '@/model/references';
import type { Project, WireGraph, WireLink, WireNode } from '@/model/schema';
import type { BoxFields } from '@/model/wire-templates';
import { inPorts, outPorts } from '@/model/wires';

type P = Draft<Project>;
type G = Draft<WireGraph>;

/** The wire programs owned by game, a scene or a Kind. */
export function ownerGraphs(p: P, owner: RuleOwner): G[] {
  if (owner.type === 'game') return p.graphs;
  const holder = owner.type === 'scene' ? p.scenes.find((s) => s.id === owner.id) : p.kinds.find((k) => k.id === owner.id);
  if (!holder) throw new Error(`No such ${owner.type}`);
  return holder.graphs;
}

function allGraphLists(p: P): G[][] {
  return [p.graphs, ...p.scenes.map((s) => s.graphs), ...p.kinds.map((k) => k.graphs)];
}

export function findGraph(p: P, graphId: string): { list: G[]; index: number } | null {
  for (const list of allGraphLists(p)) {
    const index = list.findIndex((g) => g.id === graphId);
    if (index >= 0) return { list, index };
  }
  return null;
}

function graph(p: P, graphId: string): G | undefined {
  const f = findGraph(p, graphId);
  return f?.list[f.index];
}

export function addGraph(p: P, owner: RuleOwner, name = 'Wire program'): string {
  const list = ownerGraphs(p, owner);
  const id = newId('w');
  list.push({ id, name: uniqueName(name, list.map((g) => g.name), 40), enabled: true, nodes: [], links: [] });
  return id;
}

export function deleteGraph(p: P, graphId: string) {
  const f = findGraph(p, graphId);
  if (f) f.list.splice(f.index, 1);
}

export function duplicateGraph(p: P, graphId: string): string | null {
  const f = findGraph(p, graphId);
  if (!f) return null;
  const copy = structuredClone(current(f.list[f.index]!));
  copy.id = newId('w');
  copy.name = uniqueName(`${copy.name} copy`, f.list.map((g) => g.name), 40);
  f.list.splice(f.index + 1, 0, copy);
  return copy.id;
}

export function setGraph(p: P, graphId: string, patch: Partial<Pick<WireGraph, 'name' | 'enabled'>>) {
  const g = graph(p, graphId);
  if (g) Object.assign(g, patch);
}

/** Adds a box with these parts at (x, y). Returns the new box id. */
export function addNode(p: P, graphId: string, fields: BoxFields, x: number, y: number): string {
  const g = graph(p, graphId);
  if (!g) return '';
  const id = newId('n');
  g.nodes.push({ ...fields, id, x: Math.round(x), y: Math.round(y) } as WireNode);
  return id;
}

export function moveNodes(p: P, graphId: string, moves: { id: string; x: number; y: number }[]) {
  const g = graph(p, graphId);
  if (!g) return;
  for (const m of moves) {
    const n = g.nodes.find((x) => x.id === m.id);
    if (n) {
      n.x = Math.round(m.x);
      n.y = Math.round(m.y);
    }
  }
}

/** Deletes boxes and every wire touching them. */
export function deleteNodes(p: P, graphId: string, ids: readonly string[]) {
  const g = graph(p, graphId);
  if (!g) return;
  const gone = new Set(ids);
  g.nodes = g.nodes.filter((n) => !gone.has(n.id));
  g.links = g.links.filter((l) => !gone.has(l.from) && !gone.has(l.to));
}

/** Copies boxes (and the wires between them) 30 px down-right. Returns the copies' ids. */
export function duplicateNodes(p: P, graphId: string, ids: readonly string[]): string[] {
  const g = graph(p, graphId);
  if (!g) return [];
  const remap = new Map<string, string>();
  for (const n of g.nodes.filter((x) => ids.includes(x.id))) {
    const copy = structuredClone(current(n));
    copy.id = newId('n');
    copy.x += 30;
    copy.y += 30;
    remap.set(n.id, copy.id);
    g.nodes.push(copy);
  }
  for (const l of current(g).links.filter((x) => remap.has(x.from) && remap.has(x.to)))
    g.links.push({ ...l, from: remap.get(l.from)!, to: remap.get(l.to)! });
  return [...remap.values()];
}

/** Sets the value at a JSON path inside a box (a blank chosen on it). */
export function setNodeAt(p: P, graphId: string, nodeId: string, path: readonly (string | number)[], value: unknown) {
  const n = graph(p, graphId)?.nodes.find((x) => x.id === nodeId);
  if (!n || !path.length) return;
  let node = n as unknown as Record<string | number, unknown>;
  for (const k of path.slice(0, -1)) node = node[k] as Record<string | number, unknown>;
  if (value === undefined) delete node[path[path.length - 1]!];
  else node[path[path.length - 1]!] = value;
  dropDeadWires(graph(p, graphId)!);
}

/** Wires whose port no longer exists (fewer random ways, a changed box) are removed. */
function dropDeadWires(g: G) {
  const byId = new Map(g.nodes.map((n) => [n.id, n] as const));
  g.links = g.links.filter((l) => {
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    return a && b && outPorts(a).some((x) => x.id === l.out) && inPorts(b).some((x) => x.id === l.in);
  });
}

/** Joins an output port to an input port. The same wire twice is ignored. */
export function connect(p: P, graphId: string, link: WireLink) {
  const g = graph(p, graphId);
  if (!g) return;
  if (g.links.some((l) => l.from === link.from && l.out === link.out && l.to === link.to && l.in === link.in)) return;
  g.links.push(link);
}

export function disconnect(p: P, graphId: string, link: WireLink) {
  const g = graph(p, graphId);
  if (g) g.links = g.links.filter((l) => !(l.from === link.from && l.out === link.out && l.to === link.to && l.in === link.in));
}

/**
 * A small finished program that shows the main ideas: a countdown made with
 * "repeat", one output wired to two boxes, a chained flow, and a random yes/no
 * check. It uses nothing from the project, so it works in any game.
 */
export function addExampleGraph(p: P, owner: RuleOwner): string {
  const id = addGraph(p, owner, 'Example: countdown');
  const g = graph(p, id)!;
  const lit = (n: number) => ({ lit: n });
  const nodes: WireNode[] = [
    { id: 'start', type: 'when', x: 0, y: 40, trigger: { type: 'sceneStart' } },
    { id: 'count', type: 'repeat', x: 320, y: 40, times: lit(3), gap: lit(0.6) },
    { id: 'ready', type: 'do', x: 660, y: -20, action: { type: 'showText', text: 'Get ready…', seconds: lit(0.5) } },
    { id: 'shake', type: 'do', x: 660, y: 110, action: { type: 'shakeCamera', seconds: lit(0.2) } },
    { id: 'flash', type: 'do', x: 660, y: 240, action: { type: 'flashScreen', color: '#ffffff', seconds: lit(0.2) } },
    { id: 'go', type: 'do', x: 980, y: 240, action: { type: 'showText', text: 'GO!', seconds: lit(1) } },
    { id: 'tick', type: 'when', x: 0, y: 420, trigger: { type: 'every', seconds: lit(2) } },
    { id: 'coin', type: 'check', x: 320, y: 420, join: 'all', conds: [{ type: 'chance', percent: lit(50) }] },
    { id: 'heads', type: 'do', x: 660, y: 380, action: { type: 'burst', place: { atMouse: { snap: lit(0) } }, color: '#ffd166', count: lit(12) } },
    { id: 'tails', type: 'do', x: 660, y: 520, action: { type: 'showText', text: 'Tails!', seconds: lit(0.6) } },
    { id: 'tip', type: 'note', x: 0, y: 220, text: 'Top: a countdown. "each time" feeds two boxes at once.\nBottom: every 2 seconds, a coin flip picks a way.' },
  ];
  g.nodes = nodes.map((n) => ({ ...n, id: `${id}-${n.id}` }));
  const wire = (from: string, out: string, to: string, inPort = 'in') => g.links.push({ from: `${id}-${from}`, out, to: `${id}-${to}`, in: inPort });
  wire('start', 'next', 'count');
  wire('count', 'each', 'ready');
  wire('count', 'each', 'shake');
  wire('count', 'done', 'flash');
  wire('flash', 'next', 'go');
  wire('tick', 'next', 'coin');
  wire('coin', 'yes', 'heads');
  wire('coin', 'no', 'tails');
  return id;
}
