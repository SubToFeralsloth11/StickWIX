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
