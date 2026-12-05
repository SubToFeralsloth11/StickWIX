import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { RuleOwner, RuleState } from '@/model/references';
import { ACTIONS, CONDITIONS, TRIGGERS, type Template } from '@/model/rule-templates';
import type { Project, Rule, Trigger, WireGraph, WireLink, WireNode } from '@/model/schema';
import { ruleSegments, type Segment } from '@/model/sentence';
import { FLOW_BOXES, type BoxFields } from '@/model/wire-templates';
import { boxBinds, graphState, graphStates, inPorts, outPorts, reachingTriggers, type NodeState } from '@/model/wires';
import type { Library } from '../assets/library';
import { editorStore } from '../store';
import * as W from '../store/wire-ops';
import { useUI } from '../ui-state';
import { BlankPicker } from './BlankPicker';
import { TemplateMenu } from './TemplateMenu';
import '../features.css';
import './wires.css';

type Pt = { x: number; y: number };
type View = { x: number; y: number; z: number };

const ownerKey = (o: RuleOwner) => `${o.type}:${o.id ?? ''}`;
const linkKey = (l: WireLink) => `${l.from}:${l.out}>${l.to}:${l.in}`;
/** "At the same time" is what fanning a wire out to several boxes does, so it isn't offered as a box. */
const DO_ACTIONS = Object.fromEntries(Object.entries(ACTIONS).filter(([k]) => k !== 'together')) as typeof ACTIONS;
const PAL_TONE: Record<string, string> = { Notes: 'note', Objects: 'obj', Functions: 'func' };

const TAG: Record<WireNode['type'], string> = {
  when: 'WHEN', check: 'CHECK', do: 'DO', repeat: 'REPEAT', random: 'RANDOM', cycle: 'TAKE TURNS', once: 'ONCE',
  cooldown: 'COOLDOWN', gate: 'GATE', both: 'WAIT FOR BOTH', counter: 'EVERY NTH', note: 'NOTE', forEach: 'FOR EACH', pick: 'PICK',
  while: 'REPEAT WHILE', switch: 'SWITCH', frame: 'NEXT FRAME', stop: 'STOP', func: 'FUNCTION', call: 'CALL', relay: '•',
};

function graphsOf(p: Project, o: RuleOwner): WireGraph[] {
  if (o.type === 'game') return p.graphs;
  if (o.type === 'scene') return p.scenes.find((s) => s.id === o.id)?.graphs ?? [];
  return p.kinds.find((k) => k.id === o.id)?.graphs ?? [];
}

/**
 * A box shown as a one-part rule so the sentence pickers work on it: `rule`
 * holds the box's parts where a rule keeps them, `toBox` maps a rule path back
 * to the path inside the box. Non-When boxes borrow the trigger of a When box
 * that reaches them, so "that [Kind]" offers the right Kinds.
 */
function asRule(n: WireNode, trigger: Trigger): { rule: Rule; toBox: (path: (string | number)[]) => (string | number)[] } {
  const rule: Rule = { id: n.id, enabled: true, trigger, conditions: { join: 'all', items: [] }, actions: [] };
  const wait = (seconds: unknown) => ({ type: 'wait', seconds }) as Rule['actions'][number];
  const kindAction = (kindId: unknown) => ({ type: 'create', kindId, place: { at: { x: { lit: 0 }, y: { lit: 0 } } } }) as Rule['actions'][number];
  switch (n.type) {
    case 'when':
      return { rule: { ...rule, trigger: n.trigger }, toBox: (p) => p };
    case 'check':
      return { rule: { ...rule, conditions: { join: n.join, items: n.conds } }, toBox: (p) => (p[1] === 'join' ? ['join'] : ['conds', ...p.slice(2)]) };
    case 'do':
      return { rule: { ...rule, actions: [n.action] }, toBox: (p) => ['action', ...p.slice(2)] };
    case 'repeat':
      return { rule: { ...rule, actions: [wait(n.times), wait(n.gap)] }, toBox: (p) => [p[1] === 0 ? 'times' : 'gap', ...p.slice(3)] };
    case 'cooldown':
      return { rule: { ...rule, actions: [wait(n.seconds)] }, toBox: (p) => ['seconds', ...p.slice(3)] };
    case 'counter':
      return { rule: { ...rule, actions: [wait(n.every)] }, toBox: (p) => ['every', ...p.slice(3)] };
    case 'switch':
      return { rule: { ...rule, actions: [wait(n.value)] }, toBox: (p) => ['value', ...p.slice(3)] };
    case 'while':
      return {
        rule: { ...rule, conditions: { join: n.join, items: n.conds }, actions: [wait(n.gap)] },
        toBox: (p) => (p[0] === 'actions' ? ['gap', ...p.slice(3)] : p[1] === 'join' ? ['join'] : ['conds', ...p.slice(2)]),
      };
    case 'forEach':
      return { rule: { ...rule, actions: [kindAction(n.kindId)] }, toBox: (p) => ['kindId', ...p.slice(3)] };
    case 'pick': {
      const from = { type: 'destroy', target: n.from ?? { t: 'unset' } } as Rule['actions'][number];
      return { rule: { ...rule, actions: [kindAction(n.kindId), from] }, toBox: (p) => [p[1] === 0 ? 'kindId' : 'from', ...p.slice(3)] };
    }
    default:
      return { rule, toBox: (p) => p };
  }
}

/** Open the board on this owner (null keeps it closed). */
export function WireBoard({ open, onOpenChange, project, lib, readOnly, startOwner }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  project: Project;
  lib: Library;
  readOnly: boolean;
  startOwner: RuleOwner;
}) {
  const [owner, setOwner] = useState<RuleOwner>(startOwner);
  const [graphId, setGraphId] = useState<string | null>(null);
  useEffect(() => {
    if (open) setOwner(startOwner);
    // Only re-aim when the board opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const states = useMemo(() => graphStates(project), [project]);
  const { lastRun } = useUI();
  const runaway = new Set(lastRun.flatMap((d) => (d.type === 'runaway' ? [d.ruleId] : [])));
  const owners: { owner: RuleOwner; label: string }[] = [
    { owner: { type: 'game' }, label: 'Whole game' },
    ...project.scenes.map((s) => ({ owner: { type: 'scene', id: s.id } as RuleOwner, label: `Scene: ${s.name}` })),
    ...project.kinds.map((k) => ({ owner: { type: 'kind', id: k.id } as RuleOwner, label: `Every ${k.name}` })),
  ];
  const graphs = graphsOf(project, owner);
  const graph = graphs.find((g) => g.id === graphId) ?? graphs[0] ?? null;
  const { edit } = editorStore.getState();

  const create = (example: boolean) => {
    let id = '';
    edit(example ? 'Add example wire program' : 'New wire program', (d) => void (id = example ? W.addExampleGraph(d, owner) : W.addGraph(d, owner)));
    setGraphId(id);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-bg" />
        <Dialog.Content className="board wireboard" aria-describedby={undefined} data-testid="wire-board">
          <header className="board-head wb-head">
            <Dialog.Title className="board-title">⚡ Wire code</Dialog.Title>
            <select
              className="field"
              value={ownerKey(owner)}
              aria-label="Whose wire programs"
              onChange={(e) => {
                const o = owners.find((x) => ownerKey(x.owner) === e.target.value);
                if (o) {
                  setOwner(o.owner);
                  setGraphId(null);
                }
              }}
            >
              {owners.map((o) => {
                const n = graphsOf(project, o.owner).length;
                return (
                  <option key={ownerKey(o.owner)} value={ownerKey(o.owner)}>
                    {o.label}
                    {n ? ` (${n})` : ''}
                  </option>
                );
              })}
            </select>
            <nav className="wb-tabs" aria-label="Wire programs">
              {graphs.map((g) => (
                <button key={g.id} className={`wb-tab ${g.id === graph?.id ? 'on' : ''} ${g.enabled ? '' : 'off'} ${graphState(states.get(g.id))}`} onClick={() => setGraphId(g.id)} data-testid="wire-tab">
                  {g.name}
                </button>
              ))}
              {!readOnly && (
                <button className="wb-tab add" onClick={() => create(false)} title="Start a new, empty wire program" data-testid="new-wire-program">
                  ＋ New
                </button>
              )}
            </nav>
            <span className="grow" />
            <Dialog.Close asChild>
              <button className="btn" aria-label="Close wire code">
                Done
              </button>
            </Dialog.Close>
          </header>
          {graph ? (
            <GraphEditor
              key={graph.id}
              graph={graph}
              owner={owner}
              project={project}
              lib={lib}
              readOnly={readOnly}
              states={states.get(graph.id) ?? new Map()}
              runaway={runaway.has(graph.id)}
              onGone={() => setGraphId(null)}
              onSelect={setGraphId}
            />
          ) : (
            <div className="wb-empty">
              <div className="wb-empty-card">
                <h3>Wire code</h3>
                <p>
                  Build logic from boxes joined by wires. A <b className="c-when">When</b> box starts a flow; it runs along the wires through{' '}
                  <b className="c-check">Checks</b> (yes / no), <b className="c-do">Do</b> boxes, repeats, random picks, gates, counters and more.
                  One output can feed many boxes, and many wires can arrive at one box.
                </p>
                {!readOnly && (
                  <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                    <button className="btn primary" onClick={() => create(false)}>
                      ＋ New wire program
                    </button>
                    <button className="btn" onClick={() => create(true)} data-testid="wire-example">
                      Start from an example
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Drag =
  | { kind: 'pan'; start: Pt; view: View; moved: boolean }
  | { kind: 'move'; start: Pt; ids: string[]; moved: boolean }
  | { kind: 'wire'; from: { node: string; port: string; side: 'out' | 'in' } };

function GraphEditor({ graph, owner, project, lib, readOnly, states, runaway, onGone, onSelect }: {
  graph: WireGraph;
  owner: RuleOwner;
  project: Project;
  lib: Library;
  readOnly: boolean;
  states: Map<string, NodeState>;
  runaway: boolean;
  onGone: () => void;
  onSelect: (id: string) => void;
}) {
  const { edit } = editorStore.getState();
  const canvas = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 40, y: 40, z: 1 });
  const [selected, setSelected] = useState<string[]>([]);
  const [selLink, setSelLink] = useState<string | null>(null);
  const [offset, setOffset] = useState<Pt>({ x: 0, y: 0 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [ports, setPorts] = useState<Record<string, Pt>>({});
  const drag = useRef<Drag | null>(null);
  const [wiring, setWiring] = useState<Extract<Drag, { kind: 'wire' }>['from'] | null>(null);
  const reach = useMemo(() => reachingTriggers(graph), [graph]);
  const binds = useMemo(() => boxBinds(graph), [graph]);
  const state: RuleState = graphState(states);

  // Port dots are measured after every layout, so wires follow wrapping text, picker changes and dragging.
  // Runs on every render on purpose; it only sets state when a dot actually moved.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const w = world.current;
    if (!w) return;
    const base = w.getBoundingClientRect();
    const next: Record<string, Pt> = {};
    for (const el of w.querySelectorAll<HTMLElement>('[data-port]')) {
      const r = el.getBoundingClientRect();
      next[el.dataset.port!] = { x: (r.left + r.width / 2 - base.left) / view.z, y: (r.top + r.height / 2 - base.top) / view.z };
    }
    if (JSON.stringify(next) !== JSON.stringify(ports)) setPorts(next);
  });

  const toWorld = (clientX: number, clientY: number): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.z, y: (clientY - r.top - view.y) / view.z };
  };
  const centre = (): Pt => {
    const r = canvas.current?.getBoundingClientRect();
    return r ? toWorld(r.left + r.width / 2 - 120, r.top + r.height / 2 - 60) : { x: 100, y: 100 };
  };

  /** Adds a box; with one box selected it goes to the right of it and gets wired after it. */
  const add = (fields: BoxFields) => {
    const after = selected.length === 1 ? graph.nodes.find((n) => n.id === selected[0]) : undefined;
    const outs = after ? outPorts(after) : [];
    const spot = after && outs.length ? { x: after.x + 320, y: after.y } : centre();
    // Step down past boxes already sitting there, so a new box never hides another.
    while (graph.nodes.some((n) => Math.abs(n.x - spot.x) < 260 && Math.abs(n.y - spot.y) < 210)) spot.y += 220;
    let id = '';
    edit('Add box', (d) => {
      id = W.addNode(d, graph.id, fields, spot.x, spot.y);
      const into = inPorts({ ...fields, id, x: 0, y: 0 } as WireNode)[0];
      if (after && outs.length && into) W.connect(d, graph.id, { from: after.id, out: outs[0]!.id, to: id, in: into.id });
    });
    setSelected([id]);
  };

  const removeSelected = () => {
    if (readOnly) return;
    if (selected.length) {
      edit(selected.length > 1 ? 'Delete boxes' : 'Delete box', (d) => W.deleteNodes(d, graph.id, selected));
      setSelected([]);
    } else if (selLink) {
      const l = graph.links.find((x) => linkKey(x) === selLink);
      if (l) edit('Delete wire', (d) => W.disconnect(d, graph.id, l));
      setSelLink(null);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelected();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selected.length && !readOnly) {
      e.preventDefault();
      let ids: string[] = [];
      edit('Duplicate boxes', (d) => void (ids = W.duplicateNodes(d, graph.id, selected)));
      setSelected(ids);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelected(graph.nodes.map((n) => n.id));
    } else if (e.key === 'Escape' && (selected.length || selLink)) {
      e.stopPropagation();
      setSelected([]);
      setSelLink(null);
    }
  };

  const fit = () => {
    const r = canvas.current?.getBoundingClientRect();
    if (!r || !graph.nodes.length) return setView({ x: 40, y: 40, z: 1 });
    const xs = graph.nodes.map((n) => n.x);
    const ys = graph.nodes.map((n) => n.y);
    const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 300, Math.max(...ys) + 160];
    const z = Math.max(0.3, Math.min(1.2, Math.min(r.width / (x1 - x0 + 80), r.height / (y1 - y0 + 80))));
    setView({ z, x: (r.width - (x1 - x0) * z) / 2 - x0 * z, y: (r.height - (y1 - y0) * z) / 2 - y0 * z });
  };
  const zoomAt = (factor: number, cx?: number, cy?: number) =>
    setView((v) => {
      const r = canvas.current!.getBoundingClientRect();
      const px = (cx ?? r.left + r.width / 2) - r.left;
      const py = (cy ?? r.top + r.height / 2) - r.top;
      const z = Math.max(0.25, Math.min(2, v.z * factor));
      return { z, x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z };
    });

  // Open with every box in view.
  useLayoutEffect(() => {
    if (graph.nodes.length) fit();
    // Only when this program is first shown (the editor is keyed by program).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wheel zooming must be non-passive to stop the page from scrolling.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.pop')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // zoomAt only reads refs and the state setter.
  }, []);

  const startWire = (e: RPointerEvent, node: string, port: string, side: 'out' | 'in') => {
    if (readOnly) return;
    e.stopPropagation();
    e.preventDefault();
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { kind: 'wire', from: { node, port, side } };
    setWiring({ node, port, side });
    setCursor(toWorld(e.clientX, e.clientY));
  };

  const startMove = (e: RPointerEvent, id: string) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0 || !e.currentTarget.contains(t) || t.closest('button, input, textarea, select, [data-port], a')) return;
    e.stopPropagation();
    const ids = e.shiftKey ? (selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]) : selected.includes(id) ? selected : [id];
    setSelected(ids);
    setSelLink(null);
    if (readOnly) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { kind: 'move', start: { x: e.clientX, y: e.clientY }, ids, moved: false };
  };

  const onDown = (e: RPointerEvent) => {
    if (!e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest('.wbox, .wb-hit')) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = { kind: 'pan', start: { x: e.clientX, y: e.clientY }, view, moved: false };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') {
      const dx = e.clientX - d.start.x;
      const dy = e.clientY - d.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
    } else if (d.kind === 'move') {
      const dx = (e.clientX - d.start.x) / view.z;
      const dy = (e.clientY - d.start.y) / view.z;
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      if (d.moved) setOffset({ x: dx, y: dy });
    } else setCursor(toWorld(e.clientX, e.clientY));
  };
  const onUp = (e: RPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'pan' && !d.moved) {
      setSelected([]);
      setSelLink(null);
    } else if (d.kind === 'move' && d.moved) {
      const moves = graph.nodes.filter((n) => d.ids.includes(n.id)).map((n) => ({ id: n.id, x: n.x + offset.x, y: n.y + offset.y }));
      edit(moves.length > 1 ? 'Move boxes' : 'Move box', (dr) => W.moveNodes(dr, graph.id, moves));
    } else if (d.kind === 'wire') {
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-port]')?.dataset.port;
      if (hit) {
        const [node, side, port] = hit.split('|') as [string, 'in' | 'out', string];
        if (side !== d.from.side) {
          const link = d.from.side === 'out' ? { from: d.from.node, out: d.from.port, to: node, in: port } : { from: node, out: port, to: d.from.node, in: d.from.port };
          edit('Connect wire', (dr) => W.connect(dr, graph.id, link));
        }
      }
      setWiring(null);
      setCursor(null);
    }
    setOffset({ x: 0, y: 0 });
  };

  const moving = drag.current?.kind === 'move' ? drag.current.ids : [];
  const shift = (id: string, p: Pt | undefined): Pt | undefined => (p && moving.includes(id) ? { x: p.x + offset.x, y: p.y + offset.y } : p);
  const curve = (a: Pt, b: Pt) => {
    const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  const byId = new Map(graph.nodes.map((n) => [n.id, n] as const));
  const wireClass = (l: WireLink) => {
    const n = byId.get(l.from);
    if (n?.type === 'check') return l.out === 'yes' ? 'yes' : 'no';
    if (n?.type === 'when') return 'when';
    if (n?.type === 'do') return 'do';
    return 'flow';
  };
  const tempWire = wiring && cursor && (() => {
    const p = ports[`${wiring.node}|${wiring.side}|${wiring.port}`];
    if (!p) return null;
    return wiring.side === 'out' ? curve(p, cursor) : curve(cursor, p);
  })();

  const g = graph;
  const problems = [...states.values()].filter((s) => s.state !== 'ok').length;
  const unreached = g.nodes.filter((n) => n.type !== 'when' && n.type !== 'note' && !states.get(n.id)?.reached).length;

  return (
    <div className="wb-main" onKeyDown={onKey} tabIndex={-1}>
      <aside className="wb-palette" aria-label="Add a box">
        <div className="wb-prog">
          <input
            className="field"
            value={g.name}
            disabled={readOnly}
            aria-label="Program name"
            onChange={(e) => e.target.value.trim() && edit('Rename wire program', (d) => W.setGraph(d, g.id, { name: e.target.value.slice(0, 40) }))}
          />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <label className="row" style={{ gap: 4, fontSize: 12 }} title="Turned-off programs don't run">
              <input type="checkbox" checked={g.enabled} disabled={readOnly} onChange={() => edit(g.enabled ? 'Turn wire program off' : 'Turn wire program on', (d) => W.setGraph(d, g.id, { enabled: !g.enabled }))} />
              on
            </label>
            <span className="grow" />
            {!readOnly && (
              <>
                <button className="btn small ghost" title="Duplicate program" aria-label="Duplicate program" onClick={() => {
                  let id: string | null = null;
                  edit('Duplicate wire program', (d) => void (id = W.duplicateGraph(d, g.id)));
                  if (id) onSelect(id);
                }}>
                  ⧉
                </button>
                <button className="btn small ghost danger" title="Delete program" aria-label="Delete program" onClick={() => {
                  if (g.nodes.length && !confirm(`Delete the wire program "${g.name}"?`)) return;
                  edit('Delete wire program', (d) => W.deleteGraph(d, g.id));
                  onGone();
                }}>
                  ✕
                </button>
              </>
            )}
          </div>
        </div>
        {!readOnly && (
          <>
            <h6>{selected.length === 1 ? 'Add after the selected box' : 'Add a box'}</h6>
            <PaletteMenu tone="when" label="When…" sub="starts a flow" templates={TRIGGERS} title="When…" onPick={(k) => add({ type: 'when', trigger: TRIGGERS[k as keyof typeof TRIGGERS].make() })} />
            <PaletteMenu tone="check" label="Check" sub="yes / no split" templates={CONDITIONS} title="Check if…" onPick={(k) => add({ type: 'check', join: 'all', conds: [CONDITIONS[k as keyof typeof CONDITIONS].make()] })} />
            <PaletteMenu tone="do" label="Do" sub="an action" templates={DO_ACTIONS} title="Do…" onPick={(k) => add({ type: 'do', action: ACTIONS[k as keyof typeof ACTIONS].make() })} />
            {(['Flow', 'Objects', 'Functions', 'Memory', 'Notes'] as const).map((grp) => (
              <section key={grp}>
                <h6>{grp}</h6>
                {Object.entries(FLOW_BOXES)
                  .filter(([, t]) => t.group === grp)
                  .map(([k, t]) => (
                    <button key={k} className={`wb-pal ${PAL_TONE[grp] ?? 'flow'}`} onClick={() => add(t.make())} title={t.help} data-testid={`wire-add-${k}`}>
                      {t.label}
                    </button>
                  ))}
              </section>
            ))}
          </>
        )}
        <details className="wb-help">
          <summary>How wires work</summary>
          <ul>
            <li>Drag from a dot on the right of a box to a dot on the left of another to wire them. Drag from an input dot works too.</li>
            <li>One output can go to many boxes: they all run, top box first. Waits on one wire don't hold up the others.</li>
            <li>Click a wire, then press Delete (or ✕) to cut it. Wires can loop back to make a forever loop; put a wait in it.</li>
            <li>Select a box and add another: it is placed and wired after it.</li>
            <li>Shift-click to select several, ⌘/Ctrl D duplicates, Delete removes, ⌘/Ctrl A selects all.</li>
            <li>Scroll to move around, pinch or ⌘/Ctrl + scroll to zoom.</li>
            <li>Memory boxes (once, cooldown, gate, counter, take turns) remember separately for each object when the program belongs to a Kind.</li>
            <li>“For each” and “pick” boxes let the boxes after them say “that [Kind]” for the object they found: use them to act on many objects, or on the nearest one.</li>
            <li>A “function” box starts a flow with a name; “call” boxes run it and then go on, keeping their “this object” and “that [Kind]”. Functions can call each other.</li>
            <li>“Repeat while”, “wait one frame” and wires that loop back make loops; “stop” cancels the waits and loops still going.</li>
          </ul>
        </details>
      </aside>
      <div className="wb-stage">
        <div className="wb-status">
          {runaway && <span className="state broken" style={{ textTransform: 'none', letterSpacing: 0 }}>⚠ Last Play this program looped too many times in one moment and was stopped. Put a wait in the loop.</span>}
          {problems > 0 && <span className={`state ${state}`}>{problems} box{problems === 1 ? '' : 'es'} to fix: {state === 'broken' ? 'something they use was deleted' : 'fill in the yellow blanks'}. They are skipped until then.</span>}
          {unreached > 0 && <span className="dim">{unreached} box{unreached === 1 ? '' : 'es'} not wired to any When yet.</span>}
          <span className="grow" />
          {selLink && !readOnly && (
            <button className="btn small danger" onClick={removeSelected}>
              ✕ Cut wire
            </button>
          )}
          <button className="btn small ghost" onClick={() => zoomAt(1 / 1.2)} aria-label="Zoom out">
            −
          </button>
          <span className="set-val" style={{ minWidth: 40 }}>{Math.round(view.z * 100)}%</span>
          <button className="btn small ghost" onClick={() => zoomAt(1.2)} aria-label="Zoom in">
            ＋
          </button>
          <button className="btn small ghost" onClick={fit} title="Show every box">
            Fit
          </button>
        </div>
        <div
          ref={canvas}
          className={`wb-canvas ${g.enabled ? '' : 'off'}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.z}px ${24 * view.z}px` }}
          data-testid="wire-canvas"
        >
          <div ref={world} className="wb-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
            <svg className="wb-wires" aria-hidden>
              {g.links.map((l) => {
                const a = shift(l.from, ports[`${l.from}|out|${l.out}`]);
                const b = shift(l.to, ports[`${l.to}|in|${l.in}`]);
                if (!a || !b) return null;
                const d = curve(a, b);
                const k = linkKey(l);
                return (
                  <g key={k} className={`wb-wire ${wireClass(l)} ${selLink === k ? 'sel' : ''}`}>
                    <path className="wb-glow" d={d} />
                    <path className="wb-flow" d={d} />
                    <path
                      className="wb-hit"
                      d={d}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelLink(k);
                        setSelected([]);
                      }}
                      onDoubleClick={() => !readOnly && edit('Delete wire', (dr) => W.disconnect(dr, g.id, l))}
                    />
                  </g>
                );
              })}
              {tempWire && <path className="wb-temp" d={tempWire} />}
            </svg>
            {g.nodes.map((n) => {
              const p = shift(n.id, { x: n.x, y: n.y })!;
              return (
                <Box
                  key={n.id}
                  node={n}
                  pos={p}
                  graph={g}
                  owner={owner}
                  project={project}
                  lib={lib}
                  readOnly={readOnly}
                  st={states.get(n.id)}
                  trigger={reach.get(n.id)?.[0] ?? { type: 'sceneStart' }}
                  bound={[...(binds.get(n.id) ?? [])]}
                  selected={selected.includes(n.id)}
                  wiring={wiring}
                  onDown={(e) => startMove(e, n.id)}
                  onPort={startWire}
                />
              );
            })}
          </div>
          {g.nodes.length === 0 && (
            <div className="wb-hint">
              Add a <b className="c-when">When…</b> box from the left to start. Then select it and add more boxes: they get wired after it.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PaletteMenu<T>({ tone, label, sub, templates, title, onPick }: { tone: string; label: string; sub: string; templates: Record<string, Template<T>>; title: string; onPick: (k: string) => void }) {
  return (
    <TemplateMenu
      title={title}
      templates={templates}
      onPick={onPick}
      trigger={
        <button className={`wb-pal ${tone}`} data-testid={`wire-add-${tone}`}>
          {label}
          <small>{sub}</small>
        </button>
      }
    />
  );
}

/** One wire box: input dots on the left, its sentence in the middle, output dots on the right. */
function Box({ node: n, pos, graph, owner, project, lib, readOnly, st, trigger, bound, selected, wiring, onDown, onPort }: {
  node: WireNode;
  pos: Pt;
  graph: WireGraph;
  owner: RuleOwner;
  project: Project;
  lib: Library;
  readOnly: boolean;
  st: NodeState | undefined;
  trigger: Trigger;
  /** Kinds "for each" / "pick" boxes before this one bind. */
  bound: string[];
  selected: boolean;
  wiring: { node: string; port: string; side: 'out' | 'in' } | null;
  onDown: (e: RPointerEvent) => void;
  onPort: (e: RPointerEvent, node: string, port: string, side: 'out' | 'in') => void;
}) {
  const { edit } = editorStore.getState();
  const { rule, toBox } = asRule(n, trigger);
  const segs = rule.trigger === trigger && !rule.conditions.items.length && !rule.actions.length ? [] : ruleSegments(rule, project, { asset: lib.name }, bound);
  const set = (label: string, path: (string | number)[], v: unknown) => edit(label, (d) => W.setNodeAt(d, graph.id, n.id, path, v));
  const chip = (s: Segment, i: number): ReactNode => {
    if (!('blank' in s)) return <span key={i} className={/^[,.%)]|^'s/.test(s.text) ? 'w punct' : 'w'}>{s.text}</span>;
    return (
      <BlankPicker
        key={i}
        project={project}
        lib={lib}
        rule={rule}
        owner={owner}
        path={s.path}
        kind={s.blank}
        disabled={readOnly}
        bound={bound}
        className={`blank ${s.status !== 'ok' ? s.status : ''}`}
        onPick={(v, at) => set('Fill in box', toBox(at ?? s.path), v)}
      >
        {s.text}
      </BlankPicker>
    );
  };
  const partSegs = (kind: 'trigger' | 'condition' | 'action', index = 0) =>
    segs.filter((s) => s.part?.kind === kind && (kind === 'trigger' || ('index' in s.part! && s.part.index === index)));
  /** Blank chips of synthetic action `index`; `kind` keeps only blanks of that sort (the Kind of a "for each", not its dummy place). */
  const blanksOf = (index: number, kind?: string) => partSegs('action', index).filter((s) => 'blank' in s && (!kind || s.blank === kind));
  const ways = (delta: number) => (n.type === 'random' || n.type === 'cycle') && set('Change ways', ['ways'], Math.max(2, Math.min(8, n.ways + delta)));

  const tag =
    n.type === 'when' && !readOnly ? (
      <TemplateMenu title="Change what starts this flow" templates={TRIGGERS} onPick={(k) => set('Change trigger', ['trigger'], TRIGGERS[k as keyof typeof TRIGGERS].make())} trigger={<button className="wbox-tag" title="Change what starts this flow">WHEN ▾</button>} />
    ) : n.type === 'do' && !readOnly ? (
      <TemplateMenu title="Change the action" templates={DO_ACTIONS} onPick={(k) => set('Change action', ['action'], ACTIONS[k as keyof typeof ACTIONS].make())} trigger={<button className="wbox-tag" title="Change the action">DO ▾</button>} />
    ) : (
      <span className="wbox-tag">{TAG[n.type]}</span>
    );

  /** The checks of a Check or Repeat-while box, joined by and/or, each with flip and remove. */
  const condList = (c: { join: 'all' | 'any'; conds: Rule['conditions']['items'] }) => (
    <>
      {c.conds.map((cond, i) => (
        <div key={i} className="wbox-cond">
          {i > 0 && (
            <button className="wbox-join" disabled={readOnly} onClick={() => set('Change and/or', ['join'], c.join === 'all' ? 'any' : 'all')} title="Switch between needing all checks or just one">
              {c.join === 'all' ? 'and' : 'or'}
            </button>
          )}
          {partSegs('condition', i).map(chip)}
          {!readOnly && (
            <>
              <button className="wbox-mini" style={{ color: cond.not ? 'var(--rose)' : undefined }} onClick={() => set('Flip check', ['conds', i, 'not'], cond.not ? undefined : true)} title="Flip: true when this is NOT true" aria-label="Flip this check (NOT)">
                ¬
              </button>
              {c.conds.length > 1 && (
                <button className="wbox-mini" onClick={() => set('Remove check', ['conds'], c.conds.filter((_, j) => j !== i))} aria-label="Remove this check">
                  ✕
                </button>
              )}
            </>
          )}
        </div>
      ))}
      {!readOnly && c.conds.length < 8 && (
        <TemplateMenu title="Also check…" templates={CONDITIONS} onPick={(k) => set('Add check', ['conds'], [...c.conds, CONDITIONS[k as keyof typeof CONDITIONS].make()])} trigger={<button className="wbox-addcond">＋ check</button>} />
      )}
    </>
  );
  const funcNames = [...new Set(graph.nodes.flatMap((x) => (x.type === 'func' ? [x.name] : [])))];
  const nameField = (label: string) =>
    (n.type === 'func' || n.type === 'call') && (
      <>
        <span className="w">{label}</span>
        <input
          key={n.name}
          className="field wbox-name"
          defaultValue={n.name}
          readOnly={readOnly}
          maxLength={40}
          list={`wb-funcs-${graph.id}`}
          aria-label="Function name"
          onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== n.name && set('Rename function', ['name'], e.target.value.trim())}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <datalist id={`wb-funcs-${graph.id}`}>
          {funcNames.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </>
    );

  let body: ReactNode;
  switch (n.type) {
    case 'when':
      body = partSegs('trigger').slice(1).map(chip);
      break;
    case 'do':
      body = partSegs('action').map(chip);
      break;
    case 'check':
      body = condList(n);
      break;
    case 'repeat':
      body = (
        <>
          <span className="w">repeat</span> {blanksOf(0).map(chip)} <span className="w">times,</span> {blanksOf(1).map((s, i) => chip(s, 100 + i))} <span className="w">seconds apart</span>
        </>
      );
      break;
    case 'cooldown':
      body = (
        <>
          <span className="w">at most once every</span> {blanksOf(0).map(chip)} <span className="w">seconds</span>
        </>
      );
      break;
    case 'counter':
      body = (
        <>
          <span className="w">every</span> {blanksOf(0).map(chip)}
          <span className="w">th time</span>
        </>
      );
      break;
    case 'random':
    case 'cycle':
      body = (
        <span className="wbox-ways">
          <span className="w">{n.type === 'random' ? 'pick one of' : 'take turns between'}</span>
          <button className="wbox-mini" disabled={readOnly || n.ways <= 2} onClick={() => ways(-1)} aria-label="Fewer ways">
            −
          </button>
          <b>{n.ways}</b>
          <button className="wbox-mini" disabled={readOnly || n.ways >= 8} onClick={() => ways(1)} aria-label="More ways">
            ＋
          </button>
          <span className="w">ways</span>
        </span>
      );
      break;
    case 'once':
      body = <span className="w dim">lets the first flow through once{owner.type === 'kind' ? ' per object' : ''}</span>;
      break;
    case 'gate':
      body = (
        <>
          <span className="w">starts</span>
          <button className="blank" disabled={readOnly} onClick={() => set('Change gate', ['open'], !n.open)}>
            {n.open ? 'open' : 'closed'}
          </button>
        </>
      );
      break;
    case 'while':
      body = (
        <>
          {condList(n)}
          <div>
            <span className="w dim">check every</span> {blanksOf(0).map(chip)} <span className="w dim">seconds (0 = every frame)</span>
          </div>
        </>
      );
      break;
    case 'switch':
      body = (
        <>
          <div>
            <span className="w">compare</span> {blanksOf(0).map(chip)}
            <select className="field wbox-sel" value={n.mode} disabled={readOnly} onChange={(e) => set('Change switch', ['mode'], e.target.value)} aria-label="How to compare">
              <option value="eq">is exactly…</option>
              <option value="atLeast">is at least… (first match)</option>
            </select>
          </div>
          <div className="wbox-cases">
            {n.cases.map((c, i) => (
              <input
                key={`${i}:${c}`}
                type="number"
                className="field wbox-case"
                defaultValue={c}
                readOnly={readOnly}
                aria-label={`Case ${i + 1}`}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (e.target.value !== '' && Number.isFinite(v) && v !== c) set('Change case', ['cases', i], v);
                }}
              />
            ))}
            {!readOnly && n.cases.length > 1 && (
              <button className="wbox-mini" onClick={() => set('Remove case', ['cases'], n.cases.slice(0, -1))} aria-label="Remove last case">
                −
              </button>
            )}
            {!readOnly && n.cases.length < 8 && (
              <button className="wbox-mini" onClick={() => set('Add case', ['cases'], [...n.cases, (n.cases[n.cases.length - 1] ?? 0) + 1])} aria-label="Add a case">
                ＋
              </button>
            )}
          </div>
        </>
      );
      break;
    case 'forEach':
      body = (
        <>
          <span className="w">for each</span> {blanksOf(0, 'kind').map(chip)}
          <div className="w dim">after it, “that …” means the current one</div>
        </>
      );
      break;
    case 'pick': {
      const near = n.mode === 'nearest' || n.mode === 'farthest';
      body = (
        <>
          <span className="w">pick the</span>
          <select
            className="field wbox-sel"
            value={n.mode}
            disabled={readOnly}
            aria-label="Which one"
            onChange={(e) => {
              const mode = e.target.value;
              const wantsFrom = mode === 'nearest' || mode === 'farthest';
              edit('Change pick', (d) => {
                W.setNodeAt(d, graph.id, n.id, ['mode'], mode);
                if (wantsFrom !== near) W.setNodeAt(d, graph.id, n.id, ['from'], wantsFrom ? (owner.type === 'kind' ? { t: 'self' } : { t: 'unset' }) : undefined);
              });
            }}
          >
            <option value="nearest">nearest</option>
            <option value="farthest">farthest</option>
            <option value="random">random</option>
            <option value="oldest">oldest</option>
            <option value="newest">newest</option>
          </select>
          {blanksOf(0, 'kind').map(chip)}
          {near && (
            <>
              <span className="w">to</span> {blanksOf(1).map((x, i) => chip(x, 100 + i))}
            </>
          )}
        </>
      );
      break;
    }
    case 'frame':
      body = <span className="w dim">goes on at the next frame</span>;
      break;
    case 'relay':
      body = null;
      break;
    case 'stop':
      body = (
        <>
          <span className="w dim">cancels this program's waits and loops{owner.type === 'kind' ? ' for this object' : ''}</span>
          <label className="row" style={{ gap: 4, fontSize: 12 }}>
            <input type="checkbox" checked={n.forget} disabled={readOnly} onChange={() => set('Change stop', ['forget'], !n.forget)} />
            also forget what memory boxes remember
          </label>
        </>
      );
      break;
    case 'func':
      body = nameField('');
      break;
    case 'call':
      body = (
        <>
          {nameField('run')}
          {!funcNames.includes(n.name) && <div className="w" style={{ color: 'var(--sun)' }}>no function with this name yet</div>}
        </>
      );
      break;
    case 'both':
      body = <span className="w dim">goes on once A and B have both arrived</span>;
      break;
    case 'note':
      body = (
        <textarea
          className="wbox-note"
          defaultValue={n.text}
          readOnly={readOnly}
          maxLength={300}
          aria-label="Note"
          onBlur={(e) => e.target.value !== n.text && set('Edit note', ['text'], e.target.value)}
        />
      );
      break;
  }

  const ins = inPorts(n);
  const outs = outPorts(n);
  const dot = (side: 'in' | 'out', p: { id: string; label: string }) => {
    const hot = wiring && wiring.side !== side && !(wiring.node === n.id && wiring.port === p.id);
    return (
      <div key={p.id} className={`wbox-port ${side}`}>
        {side === 'out' && p.label && <span className="wbox-plabel">{p.label}</span>}
        <span
          className={`wbox-dot ${side} ${side === 'out' ? `p-${n.type === 'check' ? p.id : n.type}` : ''} ${hot ? 'hot' : ''}`}
          data-port={`${n.id}|${side}|${p.id}`}
          onPointerDown={(e) => onPort(e, n.id, p.id, side)}
          title={side === 'out' ? `Drag to wire "${p.label || 'out'}" to another box` : `Drag to wire into "${p.label || 'in'}"`}
        />
        {side === 'in' && p.label && <span className="wbox-plabel">{p.label}</span>}
      </div>
    );
  };

  const cls =
    n.type === 'when' || n.type === 'check' || n.type === 'do' || n.type === 'note' || n.type === 'relay'
      ? n.type
      : n.type === 'forEach' || n.type === 'pick'
        ? 'obj'
        : n.type === 'func' || n.type === 'call'
          ? 'func'
          : 'flow';
  return (
    <div
      className={`wbox ${cls} ${selected ? 'sel' : ''} ${st && st.state !== 'ok' ? st.state : ''} ${st && !st.reached && n.type !== 'when' && n.type !== 'note' ? 'unreached' : ''}`}
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={onDown}
      data-testid="wire-box"
      data-box={n.type}
    >
      <div className="wbox-head">
        {tag}
        <span className="grow" />
        {st && st.state !== 'ok' && <span className={`wbox-flag ${st.state}`} title={st.state === 'incomplete' ? 'Fill in the yellow blanks' : 'Something it uses was deleted'}>!</span>}
        {!readOnly && (
          <button className="wbox-mini" onClick={() => edit('Delete box', (d) => W.deleteNodes(d, graph.id, [n.id]))} aria-label="Delete box" title="Delete box">
            ✕
          </button>
        )}
      </div>
      <div className="wbox-row">
        {ins.length > 0 && <div className="wbox-ins">{ins.map((p) => dot('in', p))}</div>}
        <div className="wbox-body">{body}</div>
        {outs.length > 0 && <div className="wbox-outs">{outs.map((p) => dot('out', p))}</div>}
      </div>
    </div>
  );
}
