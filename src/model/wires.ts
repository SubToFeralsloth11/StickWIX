import { existingIds, partBlanks, ruleState, triggerBinds, type Blank, type RuleOwner, type RuleState } from './references';
import type { Project, Trigger, WireGraph, WireLink, WireNode } from './schema';

/** One plug on a box: wires leave from outputs and arrive at inputs. */
export interface Port {
  id: string;
  label: string;
}

const IN: Port[] = [{ id: 'in', label: '' }];

/** Input plugs of a box. Most have one; gates, counters and "both" have several. */
export function inPorts(n: WireNode): Port[] {
  switch (n.type) {
    case 'when':
    case 'note':
      return [];
    case 'gate':
      return [{ id: 'in', label: 'try' }, { id: 'open', label: 'open' }, { id: 'close', label: 'close' }, { id: 'toggle', label: 'flip' }];
    case 'both':
      return [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    case 'counter':
      return [{ id: 'in', label: 'count' }, { id: 'reset', label: 'reset' }];
    default:
      return IN;
  }
}

/** Output plugs of a box, top to bottom. */
export function outPorts(n: WireNode): Port[] {
  switch (n.type) {
    case 'when':
    case 'do':
      return [{ id: 'next', label: 'then' }];
    case 'check':
      return [{ id: 'yes', label: 'yes' }, { id: 'no', label: 'no' }];
    case 'repeat':
      return [{ id: 'each', label: 'each time' }, { id: 'done', label: 'after' }];
    case 'random':
    case 'cycle':
      return Array.from({ length: n.ways }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }));
    case 'once':
      return [{ id: 'first', label: 'first time' }, { id: 'again', label: 'after that' }];
    case 'cooldown':
      return [{ id: 'go', label: 'go' }, { id: 'early', label: 'too soon' }];
    case 'gate':
      return [{ id: 'out', label: 'passed' }, { id: 'shut', label: 'blocked' }];
    case 'both':
      return [{ id: 'out', label: 'both came' }];
    case 'counter':
      return [{ id: 'hit', label: 'every Nth' }, { id: 'miss', label: 'other times' }];
    case 'note':
      return [];
  }
}

/** A wire program with its owner, in dispatch order (game → scenes → Kinds). */
export interface LocatedGraph {
  graph: WireGraph;
  owner: RuleOwner;
  index: number;
}

export function allGraphs(p: Project): LocatedGraph[] {
  const out: LocatedGraph[] = [];
  p.graphs.forEach((graph, index) => out.push({ graph, owner: { type: 'game' }, index }));
  for (const s of p.scenes) s.graphs.forEach((graph, index) => out.push({ graph, owner: { type: 'scene', id: s.id }, index }));
  for (const k of p.kinds) k.graphs.forEach((graph, index) => out.push({ graph, owner: { type: 'kind', id: k.id }, index }));
  return out;
}

/** Wires leaving each box, keyed `boxId:port`, ordered top-to-bottom then left-to-right by the box they reach. */
export function wiresOut(g: WireGraph): Map<string, WireLink[]> {
  const pos = new Map(g.nodes.map((n) => [n.id, n] as const));
  const out = new Map<string, WireLink[]>();
  for (const l of g.links) {
    const k = `${l.from}:${l.out}`;
    const list = out.get(k) ?? [];
    list.push(l);
    out.set(k, list);
  }
  for (const list of out.values())
    list.sort((a, b) => {
      const na = pos.get(a.to)!;
      const nb = pos.get(b.to)!;
      return na.y - nb.y || na.x - nb.x;
    });
  return out;
}

/** Triggers of the "When" boxes whose flow can reach each box (a box no When reaches never runs). */
export function reachingTriggers(g: WireGraph): Map<string, Trigger[]> {
  const next = new Map<string, string[]>();
  for (const l of g.links) next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
  const out = new Map<string, Trigger[]>();
  for (const w of g.nodes) {
    if (w.type !== 'when') continue;
    const seen = new Set([w.id]);
    const todo = [w.id];
    while (todo.length) {
      const id = todo.pop()!;
      const list = out.get(id) ?? [];
      list.push(w.trigger);
      out.set(id, list);
      for (const to of next.get(id) ?? []) if (!seen.has(to)) {
        seen.add(to);
        todo.push(to);
      }
    }
  }
  return out;
}

/** The fillable parts of a box (everything except id, place and type). */
export function nodeParts(n: WireNode): Record<string, unknown> {
  const { id: _i, x: _x, y: _y, type: _t, ...rest } = n;
  return rest;
}

export interface NodeState {
  state: RuleState;
  blanks: Blank[];
  /** Some "When" box's flow can get here. */
  reached: boolean;
}

/** State of every box of every wire program: keyed by graph id, then box id. Only `ok` boxes run. */
export function graphStates(p: Project): Map<string, Map<string, NodeState>> {
  const ids = existingIds(p);
  const objectKinds = new Map(p.scenes.flatMap((s) => s.objects.map((o) => [o.id, o.kindId] as const)));
  const out = new Map<string, Map<string, NodeState>>();
  for (const { graph } of allGraphs(p)) {
    const reach = reachingTriggers(graph);
    const states = new Map<string, NodeState>();
    for (const n of graph.nodes) {
      const parts = nodeParts(n);
      const bound = new Set<string>();
      for (const t of n.type === 'when' ? [n.trigger] : reach.get(n.id) ?? []) for (const k of triggerBinds(t, objectKinds)) bound.add(k);
      const blanks = partBlanks(parts, ids, bound, Object.keys(parts).filter((k) => k !== 'trigger'));
      states.set(n.id, { state: ruleState(blanks), blanks, reached: reach.has(n.id) });
    }
    out.set(graph.id, states);
  }
  return out;
}

/** Overall state of a program: broken if any box is, else incomplete if any box is. */
export function graphState(states: Map<string, NodeState> | undefined): RuleState {
  let s: RuleState = 'ok';
  for (const n of states?.values() ?? []) {
    if (n.state === 'broken') return 'broken';
    if (n.state === 'incomplete') s = 'incomplete';
  }
  return s;
}
