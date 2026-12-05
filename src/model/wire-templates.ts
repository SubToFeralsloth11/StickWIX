import type { Template } from './rule-templates';
import type { WireNode } from './schema';

/** The parts of a box that are not its id or place. */
export type BoxFields = WireNode extends infer N ? (N extends WireNode ? Omit<N, 'id' | 'x' | 'y'> : never) : never;

/** Wire boxes that steer the flow or remember things (When, Check and Do boxes come from the rule menus). */
export const FLOW_BOXES: Record<Exclude<WireNode['type'], 'when' | 'check' | 'do'>, Template<BoxFields>> = {
  repeat: {
    group: 'Flow',
    label: 'repeat … times',
    help: 'Sends the flow out of "each time" again and again (optionally a gap apart), then out of "after".',
    make: () => ({ type: 'repeat', times: { lit: 3 }, gap: { lit: 0 } }),
  },
  random: {
    group: 'Flow',
    label: 'pick a way at random',
    help: 'Sends the flow out of one of its outputs, chosen at random each time.',
    make: () => ({ type: 'random', ways: 2 }),
  },
  cycle: {
    group: 'Flow',
    label: 'take turns',
    help: 'First time out of 1, next time out of 2, and so on, then back to 1.',
    make: () => ({ type: 'cycle', ways: 2 }),
  },
  while: {
    group: 'Flow',
    label: 'repeat while…',
    help: 'Checks again and again (every frame, or a gap apart): while true the flow goes out of "while true", once false out of "after". Like "repeat until" turned around.',
    make: () => ({ type: 'while', join: 'all', conds: [{ type: 'keyHeld', key: { unset: true } }], gap: { lit: 0 } }),
  },
  switch: {
    group: 'Flow',
    label: 'switch on a number',
    help: 'Compares a number (a value, a reading, maths…) to a list and goes out of the first one that matches, or "other".',
    make: () => ({ type: 'switch', value: { unset: true }, mode: 'eq', cases: [1, 2, 3] }),
  },
  frame: {
    group: 'Flow',
    label: 'wait one frame',
    help: 'Goes on at the next frame (1/60 s). Put it in a wire loop to run something every frame.',
    make: () => ({ type: 'frame' }),
  },
  relay: {
    group: 'Flow',
    label: 'wire dot (reroute)',
    help: 'Just passes the flow on. Use it to tidy long wires or gather many wires into one.',
    make: () => ({ type: 'relay' }),
  },
  stop: {
    group: 'Flow',
    label: 'stop waiting flows',
    help: 'Cancels every wait, repeat and loop of this program still going (for this object when the program belongs to a Kind), then goes on.',
    make: () => ({ type: 'stop', forget: false }),
  },
  forEach: {
    group: 'Objects',
    label: 'for each object of a Kind',
    help: 'Runs "each one" once for every object of a Kind; boxes after it can say "that [Kind]" to mean the current one. Then "after".',
    make: () => ({ type: 'forEach', kindId: { unset: true } }),
  },
  pick: {
    group: 'Objects',
    label: 'pick one object',
    help: 'Finds the nearest, farthest, a random, the oldest or the newest object of a Kind; boxes after "found" can say "that [Kind]".',
    make: () => ({ type: 'pick', kindId: { unset: true }, mode: 'nearest', from: { t: 'unset' } }),
  },
  func: {
    group: 'Functions',
    label: 'function (define)',
    help: 'Starts a named flow that "call" boxes in this program run. It keeps the caller\'s "this object" and "that [Kind]".',
    make: () => ({ type: 'func', name: 'My function' }),
  },
  call: {
    group: 'Functions',
    label: 'call a function',
    help: 'Runs every "function" box with this name right now, then goes on.',
    make: () => ({ type: 'call', name: 'My function' }),
  },
  both: {
    group: 'Flow',
    label: 'wait for both',
    help: 'Goes on only once the flow has arrived at A and at B (in any order), then starts over.',
    make: () => ({ type: 'both' }),
  },
  once: {
    group: 'Memory',
    label: 'only the first time',
    help: 'The first flow goes out of "first time", every later one out of "after that". Each object remembers on its own.',
    make: () => ({ type: 'once' }),
  },
  cooldown: {
    group: 'Memory',
    label: 'cooldown',
    help: 'Lets the flow through at most once every few seconds; the rest goes out of "too soon".',
    make: () => ({ type: 'cooldown', seconds: { lit: 0.5 } }),
  },
  gate: {
    group: 'Memory',
    label: 'gate (on/off switch)',
    help: 'Wires into "open", "close" or "flip" switch it; flow arriving at "try" passes only while it is open.',
    make: () => ({ type: 'gate', open: true }),
  },
  counter: {
    group: 'Memory',
    label: 'every Nth time',
    help: 'Counts arrivals; every Nth one goes out of "every Nth", the others out of "other times". "reset" starts the count again.',
    make: () => ({ type: 'counter', every: { lit: 3 } }),
  },
  note: {
    group: 'Notes',
    label: 'sticky note',
    help: 'A note to explain your wiring. It does nothing in the game.',
    make: () => ({ type: 'note', text: 'What does this part do?' }),
  },
};
