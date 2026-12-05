import type { Project, Rule, Trigger, TriggerType, WireLink, WireNode } from '../../model/schema';
import { allRules, ruleStates, type RuleOwner } from '../../model/references';
import { allGraphs, graphStates, wiresOut } from '../../model/wires';
import type { RuntimeEvent } from '../types';
import { runAction, type Busy } from './actions';
import { checkCondition, checkConditions } from './conditions';
import { centerOf, evalNum, resolveTarget, type Binding, type RuleHost } from './host';
import { Scheduler } from './scheduler';
import { matchTrigger, triggerTypesFor } from './triggers';

/** Nested trigger dispatches allowed within one moment before a chain is cut (FR-022). */
export const MAX_DEPTH = 64;
/** Boxes one wire program may pass through in one moment before it is cut as runaway. */
export const MAX_WIRE_STEPS = 10_000;
/** Boxes nested inside each other (a wire loop with no wait) before the flow is cut. */
const MAX_WIRE_NESTING = 400;

/** A wire program ready to run: its boxes, wires by `box:port`, and which boxes are filled in. */
interface WireProg {
  id: string;
  nodes: Map<string, WireNode>;
  out: Map<string, WireLink[]>;
  ok: Set<string>;
  /** Function boxes by name, for "call" boxes. */
  funcs: Map<string, string[]>;
  steps: number;
}

/** A wait so short it ends at the next step ("wait one frame"). */
const NEXT_FRAME = 1e-6;

interface Live {
  /** Rule id, or wire program id. */
  id: string;
  trigger: Trigger;
  owner: RuleOwner;
  /** Position in dispatch order (game → scene → Kind rules, then wire programs in the same owner order). */
  order: number;
  rule?: Rule;
  /** A wire program's "When" box. */
  wire?: { prog: WireProg; node: string };
}

/**
 * Runs sentence rules and wire programs straight from the document. Dispatch order is game →
 * scene → Kind rules, each in list order (FR-021). Only enabled rules whose
 * state is `ok` run; incomplete and broken ones are skipped (FR-023).
 */
export class Interpreter {
  private byType = new Map<TriggerType, Live[]>();
  private timers: Live[] = [];
  /** "becomes true" / "while true" rules, checked once per step; `last` remembers each binding's previous answer. */
  private pollers: { live: Live; last: Map<string, boolean> }[] = [];
  private depth = 0;
  private stack: string[] = [];
  private reported = new Set<string>();
  readonly scheduler = new Scheduler();
  /** Rule runs paused on "wait until …" or "wait for the steps above to finish", checked every step. */
  private waiters: { ready: () => boolean; resume: () => void }[] = [];
  private progs: WireProg[] = [];
  /** What memory boxes (once, take turns, cooldown, gate, both, counter) remember, per program, box and object. */
  private memory = new Map<string, unknown>();
  /** Bumped by a "stop" box: waits started before it (per program and object) are dropped. */
  private gens = new Map<string, number>();
  private nesting = 0;

  constructor(project: Project, sceneId: string, private readonly host: RuleHost) {
    const states = ruleStates(project);
    let order = 0;
    for (const { rule, owner } of allRules(project)) {
      order++;
      if (!rule.enabled || states.get(rule.id)?.state !== 'ok') continue;
      if (owner.type === 'scene' && owner.id !== sceneId) continue;
      this.listen({ id: rule.id, trigger: rule.trigger, rule, owner, order });
    }
    const wireStates = graphStates(project);
    for (const { graph, owner } of allGraphs(project)) {
      if (!graph.enabled || (owner.type === 'scene' && owner.id !== sceneId)) continue;
      const st = wireStates.get(graph.id)!;
      const prog: WireProg = {
        id: graph.id,
        nodes: new Map(graph.nodes.map((n) => [n.id, n])),
        out: wiresOut(graph),
        ok: new Set(graph.nodes.filter((n) => st.get(n.id)?.state === 'ok').map((n) => n.id)),
        funcs: new Map(),
        steps: 0,
      };
      for (const n of graph.nodes) if (n.type === 'func') prog.funcs.set(n.name, [...(prog.funcs.get(n.name) ?? []), n.id]);
      this.progs.push(prog);
      // "When" boxes start flows in top-to-bottom order.
      const starts = graph.nodes.filter((n) => n.type === 'when' && prog.ok.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x);
      for (const n of starts) if (n.type === 'when') this.listen({ id: graph.id, trigger: n.trigger, owner, order: ++order, wire: { prog, node: n.id } });
    }
  }

  private listen(live: Live) {
    const t = live.trigger.type;
    if (t === 'every' || t === 'after') this.timers.push(live);
    else if (t === 'becomes' || t === 'whileTrue') this.pollers.push({ live, last: new Map() });
    else {
      const list = this.byType.get(t) ?? [];
      list.push(live);
      this.byType.set(t, list);
    }
  }

  /** Schedules timer rules relative to the scene start (time 0). */
  startTimers() {
    for (const live of this.timers) this.armTimer(live, 0);
  }

  private armTimer(live: Live, from: number) {
    const tr = live.trigger;
    if (tr.type !== 'every' && tr.type !== 'after') return;
    const secs = evalNum(tr.seconds, { that: new Map() }, this.host);
    // Zero/negative "every" would fire forever in one moment; treat as not set.
    if (secs === null || secs <= 0) return;
    this.scheduler.at(from + secs, () => {
      this.host.recordTimer(live.id, from + secs);
      for (const b of this.bindingsFor(live, null)) this.run(live, b);
      if (tr.type === 'every') this.armTimer(live, from + secs);
    }, live.order);
  }

  /**
   * Bindings to run a rule with. A Kind rule binds "this object" to the
   * trigger's subject of its own Kind (once per event, FR-019); only when the
   * event has no such subject (keys, timers, game values, other Kinds) does it
   * run once for every object of the Kind.
   */
  private bindingsFor(live: Live, b: Binding | null): Binding[] {
    if (live.owner.type !== 'kind' || b?.self) return [b ?? { that: new Map() }];
    const kindId = live.owner.id!;
    const own = b?.subjects?.find((id) => this.host.world.instances.get(id)?.kindId === kindId);
    if (own) return [{ ...b!, self: own }];
    return this.host.world.byKind(kindId).map((i) => ({ self: i.id, that: new Map(b?.that ?? []), subjects: b?.subjects }));
  }

  /** Feeds an event to every matching rule, depth-first. */
  dispatch(e: RuntimeEvent) {
    const types = triggerTypesFor(e);
    // No rule listens (e.g. touches between unrelated objects): nothing to do, no allocation.
    if (!types.some((t) => this.byType.has(t))) return;
    if (this.depth >= MAX_DEPTH) {
      const culprit = this.stack[this.stack.length - 1];
      if (culprit && !this.reported.has(culprit)) {
        this.reported.add(culprit);
        this.host.diagnostic({ type: 'runaway', ruleId: culprit });
      }
      return;
    }
    this.depth++;
    try {
      const lookup = (id: string) => this.host.world.instances.get(id);
      // One event can satisfy several trigger types ("changes" and "reaches"); keep list order across them.
      const lists = types.map((t) => this.byType.get(t) ?? []);
      const candidates = lists.length === 1 ? lists[0]! : lists.flat().sort((a, b) => a.order - b.order);
      for (const live of candidates) {
        if (this.host.sceneChanging) return;
        const ownerKind = live.owner.type === 'kind' ? live.owner.id : undefined;
        const b = matchTrigger(live.trigger, e, ownerKind, this.host, lookup);
        if (!b) continue;
        for (const bb of this.bindingsFor(live, b)) this.run(live, bb);
      }
    } finally {
      this.depth--;
    }
  }

  private run(live: Live, b: Binding) {
    if (live.wire) this.fire(live.wire.prog, live.wire.node, 'next', b, { until: this.host.time, anims: [] });
    else this.runRule(live, b);
  }

  private runRule(live: Live, b: Binding) {
    if (this.host.sceneChanging) return;
    const rule = live.rule!;
    if (!checkConditions(rule.conditions, b, this.host)) return;
    // "at the same time" splits the actions into lanes that all start now and wait independently.
    const actions = rule.actions;
    let start = 0;
    for (let i = 0; i <= actions.length; i++) {
      if (i < actions.length && actions[i]!.type !== 'together') continue;
      if (i > start) this.runFrom(live, b, start, i, { until: this.host.time, anims: [] });
      start = i + 1;
    }
  }

  /** Runs actions [start, end) of one lane; `busy` tracks what the lane's earlier steps are still doing. */
  private runFrom(live: Live, b: Binding, start: number, end: number, busy: Busy) {
    this.stack.push(live.id);
    try {
      const actions = live.rule!.actions;
      for (let i = start; i < end; i++) {
        if (this.host.sceneChanging) return;
        const a = actions[i]!;
        const resume = () => {
          // Skipped if an object the rule was about is gone.
          if (!this.gone(b)) this.runFrom(live, b, i + 1, end, busy);
        };
        if (a.type === 'waitUntil' || a.type === 'waitDone') {
          const ready = a.type === 'waitUntil' ? () => checkCondition(a.cond, b, this.host) : () => this.idle(busy);
          if (ready()) continue;
          this.waiters.push({ ready, resume });
          return;
        }
        const wait = runAction(a, b, this.host, busy);
        if (wait !== null) {
          this.scheduler.at(this.host.time + wait, resume, live.order);
          return;
        }
      }
    } finally {
      this.stack.pop();
    }
  }

  /** True when an object a run is about (this object, that [Kind]) no longer exists. */
  private gone(b: Binding) {
    return [b.self, ...b.that.values()].some((id) => id !== undefined && !this.host.world.get(id));
  }

  /** Sends the flow out of a box's output port along every wire, top-to-bottom; each extra wire gets its own copy of `busy`. */
  private fire(prog: WireProg, from: string, port: string, b: Binding, busy: Busy) {
    const links = prog.out.get(`${from}:${port}`);
    if (!links) return;
    for (let i = 0; i < links.length; i++) {
      if (this.host.sceneChanging) return;
      const l = links[i]!;
      this.enter(prog, l.to, l.in, b, i === links.length - 1 ? busy : { until: busy.until, anims: [...busy.anims] });
    }
  }

  private cut(prog: WireProg) {
    if (!this.reported.has(prog.id)) {
      this.reported.add(prog.id);
      this.host.diagnostic({ type: 'runaway', ruleId: prog.id });
    }
  }

  /** Runs one box reached through input `port`, then passes the flow on. */
  private enter(prog: WireProg, id: string, port: string, b: Binding, busy: Busy) {
    if (this.host.sceneChanging || !prog.ok.has(id)) return;
    if (++prog.steps > MAX_WIRE_STEPS || this.nesting >= MAX_WIRE_NESTING) return this.cut(prog);
    const n = prog.nodes.get(id)!;
    const host = this.host;
    const key = `${prog.id}:${id}:${b.self ?? ''}`;
    const genKey = `${prog.id}:${b.self ?? ''}`;
    const gen = this.gens.get(genKey) ?? 0;
    /** Still the same run: no "stop" box since, and the objects it is about still exist. */
    const live = () => (this.gens.get(genKey) ?? 0) === gen && !this.gone(b);
    const later = (secs: number, then: () => void) =>
      this.scheduler.at(host.time + secs, () => {
        if (live()) then();
      });
    const out = (p: string, bz = busy, bb = b) => this.fire(prog, id, p, bb, bz);
    const copy = () => ({ until: busy.until, anims: [...busy.anims] });
    this.nesting++;
    this.stack.push(prog.id);
    try {
      switch (n.type) {
        case 'when':
          return out('next');
        case 'check':
          return out(checkConditions({ join: n.join, items: n.conds }, b, host) ? 'yes' : 'no');
        case 'do': {
          const a = n.action;
          if (a.type === 'waitUntil' || a.type === 'waitDone') {
            const ready = a.type === 'waitUntil' ? () => checkCondition(a.cond, b, host) : () => this.idle(busy);
            if (ready()) return out('next');
            this.waiters.push({ ready, resume: () => live() && out('next') });
            return;
          }
          if (a.type === 'together') return out('next');
          const wait = runAction(a, b, host, busy);
          if (wait === null) return out('next');
          return void later(wait, () => out('next'));
        }
        case 'repeat': {
          const times = Math.max(0, Math.min(MAX_WIRE_STEPS, Math.floor(evalNum(n.times, b, host) ?? 0)));
          const gap = evalNum(n.gap, b, host) ?? 0;
          if (gap <= 0) {
            for (let i = 0; i < times && !host.sceneChanging; i++) out('each', copy());
            return out('done');
          }
          const step = (i: number) => {
            if (i >= times) return out('done');
            out('each', copy());
            later(gap, () => step(i + 1));
          };
          return step(0);
        }
        case 'random':
          return out(String(Math.min(n.ways, Math.floor(host.rng() * n.ways) + 1)));
        case 'cycle': {
          const c = (this.memory.get(key) as number | undefined) ?? 0;
          this.memory.set(key, c + 1);
          return out(String((c % n.ways) + 1));
        }
        case 'once': {
          const seen = this.memory.has(key);
          this.memory.set(key, true);
          return out(seen ? 'again' : 'first');
        }
        case 'cooldown': {
          const last = this.memory.get(key) as number | undefined;
          const secs = evalNum(n.seconds, b, host) ?? 0;
          if (last !== undefined && host.time + 1e-9 < last + secs) return out('early');
          this.memory.set(key, host.time);
          return out('go');
        }
        case 'gate': {
          const open = (this.memory.get(key) as boolean | undefined) ?? n.open;
          if (port === 'open' || port === 'close' || port === 'toggle') return void this.memory.set(key, port === 'toggle' ? !open : port === 'open');
          return out(open ? 'out' : 'shut');
        }
        case 'both': {
          const got = (this.memory.get(key) as Set<string> | undefined) ?? new Set<string>();
          got.add(port);
          if (got.size < 2) return void this.memory.set(key, got);
          this.memory.delete(key);
          return out('out');
        }
        case 'counter': {
          if (port === 'reset') return void this.memory.set(key, 0);
          const c = ((this.memory.get(key) as number | undefined) ?? 0) + 1;
          this.memory.set(key, c);
          const every = Math.floor(evalNum(n.every, b, host) ?? 0);
          return out(every > 0 && c % every === 0 ? 'hit' : 'miss');
        }
        case 'note':
          return;
        case 'relay':
        case 'func':
          return out('next');
        case 'frame':
          return void later(NEXT_FRAME, () => out('next'));
        case 'call': {
          for (const f of prog.funcs.get(n.name) ?? []) {
            if (host.sceneChanging) return;
            this.enter(prog, f, 'in', b, copy());
          }
          return out('next');
        }
        case 'stop': {
          this.gens.set(genKey, gen + 1);
          if (n.forget) {
            const self = `:${b.self ?? ''}`;
            for (const k of [...this.memory.keys()]) if (k.startsWith(`${prog.id}:`) && k.endsWith(self)) this.memory.delete(k);
          }
          return out('next');
        }
        case 'forEach': {
          const kindId = n.kindId as string;
          for (const inst of host.world.byKind(kindId).slice()) {
            if (host.sceneChanging) return;
            if (host.world.get(inst.id) !== inst) continue;
            out('each', copy(), { ...b, that: new Map(b.that).set(kindId, inst.id) });
          }
          return out('done');
        }
        case 'pick': {
          const kindId = n.kindId as string;
          let list = host.world.byKind(kindId);
          let found = list[0];
          if (n.mode === 'newest') found = list[list.length - 1];
          else if (n.mode === 'random') found = list[Math.floor(host.rng() * list.length)];
          else if (n.mode === 'nearest' || n.mode === 'farthest') {
            const from = n.from ? resolveTarget(n.from, b, host)[0] : undefined;
            if (!from) return out('none');
            list = list.filter((i) => i !== from);
            const c = centerOf(from);
            const dist = (i: (typeof list)[number]) => {
              const p = centerOf(i);
              return (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
            };
            found = undefined;
            for (const i of list) if (!found || (n.mode === 'nearest' ? dist(i) < dist(found) : dist(i) > dist(found))) found = i;
          }
          return found ? out('found', busy, { ...b, that: new Map(b.that).set(kindId, found.id) }) : out('none');
        }
        case 'while': {
          const gap = Math.max(NEXT_FRAME, evalNum(n.gap, b, host) ?? 0);
          const step = () => {
            if (!checkConditions({ join: n.join, items: n.conds }, b, host)) return out('done');
            out('each', copy());
            later(gap, step);
          };
          return step();
        }
        case 'switch': {
          const v = evalNum(n.value, b, host);
          const i = v === null ? -1 : n.cases.findIndex((c) => (n.mode === 'eq' ? Math.abs(v - c) < 1e-9 : v + 1e-9 >= c));
          return out(i < 0 ? 'else' : `c${i + 1}`);
        }
      }
    } finally {
      this.stack.pop();
      this.nesting--;
    }
  }

  /** True once a lane's glides, bubbles, screen effects and once-only animations have all ended. */
  private idle(busy: Busy) {
    if (this.host.time + 1e-9 < busy.until) return false;
    busy.anims = busy.anims.filter((i) => this.host.world.get(i.id) === i && i.anim !== null && !i.anim.loop && !i.anim.done);
    return busy.anims.length === 0;
  }

  /** True when some rule listens for this trigger type (lets the game skip building events nobody wants). */
  listens(t: TriggerType) {
    return this.byType.has(t);
  }

  /** Runs timers and resumed waits due at the host's current time, then the "becomes / while true" checks. */
  tick() {
    this.depth = 0;
    for (const p of this.progs) p.steps = 0;
    this.scheduler.runDue(this.host.time);
    if (this.waiters.length) {
      const due = this.waiters;
      this.waiters = [];
      for (const w of due) {
        if (this.host.sceneChanging) return;
        if (w.ready()) w.resume();
        else this.waiters.push(w);
      }
    }
    for (const p of this.pollers) {
      const tr = p.live.trigger;
      if (tr.type !== 'becomes' && tr.type !== 'whileTrue') continue;
      for (const b of this.bindingsFor(p.live, null)) {
        if (this.host.sceneChanging) return;
        const key = b.self ?? '';
        const now = checkCondition(tr.cond, b, this.host);
        const before = p.last.get(key) ?? false;
        p.last.set(key, now);
        if (now && (tr.type === 'whileTrue' || !before)) this.run(p.live, b);
      }
    }
  }
}
