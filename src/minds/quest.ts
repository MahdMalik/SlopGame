import type { Story } from '../data/types.ts';

/** How far the player's group has come on the way to the tower and out of here. Each step is over once the next one is possible. */
export const STEPS = ['key', 'gate', 'roof', 'study', 'hunt', 'fetch', 'rival', 'socket', 'grate', 'depths'] as const;
export type TowerStep = (typeof STEPS)[number];

/** `access`: they can unlock the tower. `ours`: the beacon is with the player or somebody who travels with them. `lies`: it lies around somewhere. */
export function towerStep(s: Pick<Story, 'gate' | 'entered' | 'studied' | 'marked' | 'ship' | 'opened'>, { access, ours, lies }: { access: boolean; ours: boolean; lies: boolean }): TowerStep {
  if (s.opened) return 'depths';
  if (s.ship) return 'grate';
  if (!ours && s.studied) return s.marked ? 'hunt' : lies ? 'fetch' : 'rival';
  if (!access) return 'key';
  if (!s.gate) return 'gate';
  return ours ? 'socket' : s.entered ? 'study' : 'roof';
}

const LOG = 'They have read the log of a signal keeper. The tower is an antenna that calls whatever lives in the clouds, and it only works with a beacon in the socket on its roof.';
/** What the group knows by then, what comes next, and how somebody might put it. */
export const TOWER: Record<TowerStep, { known: string; next: string; says: string }> = {
  key: { known: 'The tower is locked, and they don\'t have the key.', next: 'get hold of the key to the tower', says: 'I want to know what\'s at the top of that tower. If there\'s a way out, somebody made sure it was locked.' },
  gate: { known: 'They can unlock the tower, but a wall of light closes off downtown, where it stands.', next: 'find the switch that drops the wall around downtown', says: 'The key is no use as long as that wall of light is in the way. Something has to turn it off.' },
  roof: { known: 'They can unlock the tower, but they haven\'t seen its roof yet.', next: 'go into the tower, and all the way up to the roof', says: 'We can get into that tower now. So let\'s see what\'s at the top.' },
  study: { known: 'On the roof of the tower there is an empty socket, as if something belongs in it. A cable leads from there to one of the buildings downtown.', next: 'search the home with the antennas, where the cable from the tower leads', says: 'That cable on the roof leads somewhere. I want to know who lived at the other end.' },
  hunt: { known: `${LOG} One of the creatures carries the beacon around, and a dot on the map shows where it is.`, next: 'kill the marked creature, and take the beacon from it', says: 'We know which creature has the beacon, and we know where it is. So let\'s go and get it.' },
  fetch: { known: `${LOG} The creature that carried the beacon is dead. The beacon lies on the ground, and the map shows where.`, next: 'pick up the beacon', says: 'The beacon is just lying there. Somebody else is going to take it if we don\'t.' },
  rival: { known: `${LOG} The beacon isn't where it used to be. Somebody else must have taken it.`, next: 'find out who has the beacon for the tower', says: 'Somebody else has got that beacon. We should find out who.' },
  socket: { known: `${LOG} They have the beacon.`, next: 'put the beacon into the socket on the roof of the tower', says: 'We have the beacon. All that\'s left is to carry it up there.' },
  grate: { known: 'The beacon has been lit. Something enormous hangs in the clouds and shoots at the land. The way down into the depths, in the grasslands, is still closed by a grate.', next: 'stay alive until the way down into the depths opens', says: 'Whatever that is in the sky, it has to lead to something. We need to be ready when it does.' },
  depths: { known: 'The grate in the grasslands is open, and the way down into the depths is free.', next: 'go down into the depths, to the very bottom', says: 'The way down is open. I say we take it, before something closes it again.' },
};
