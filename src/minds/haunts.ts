// Once in a while somebody can be found alone with their thoughts, at a place that means something to them.
import type { Vec } from '../sim/geometry.ts';
import { dist } from '../sim/geometry.ts';
import type { ZoneEnv } from '../world/env.ts';
import type { Overworld } from '../world/overworld.ts';
import { holesAt } from '../world/overworld.ts';
import type { Rng } from '../world/rng.ts';
import type { Body, Mind, Talk, TalkNode } from './mind.ts';

export const HAUNTS = ['body', 'hole', 'sea', 'bar', 'tower'] as const;
export interface Haunt extends Vec { kind: (typeof HAUNTS)[number]; about: string | null; until: number }
export const HAUNT_CHANCE = 0.05;
export const HAUNT_END = 840; // by then they have had enough of it

export const HAUNT_TEXT: Record<Haunt['kind'], (about: string | null) => string> = {
  body: (a) => `beside the body of ${a ?? 'somebody they knew'}`, hole: () => 'at the edge of the hole in the middle of the white', sea: () => 'by the sea', bar: () => 'outside a bar', tower: () => 'at the foot of the tower',
};

export function readHaunt(v: unknown): Haunt | null {
  const h = v as Partial<Haunt> | null;
  if (!h || !HAUNTS.includes(h.kind!) || ![h.x, h.y, h.until].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return { kind: h.kind!, x: h.x!, y: h.y!, until: h.until!, about: typeof h.about === 'string' ? h.about : null };
}

/** Where somebody would go to be left alone with it. What hurts comes first. */
export function hauntFor(m: Mind, rng: Rng, over: Overworld, env: ZoneEnv, day: number, bodies: Body[], open: (p: Vec) => boolean): Haunt | null {
  const near = (at: Vec, lo: number, hi: number): Vec | null => {
    for (let i = 0; i < 40; i++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(lo, hi);
      const p = { x: Math.round(at.x + Math.cos(a) * d), y: Math.round(at.y + Math.sin(a) * d) };
      if (env.standable(p.x, p.y) && env.depth(p.x, p.y) === 0 && open(p)) return p;
    }
    return null;
  };
  const make = (kind: Haunt['kind'], p: Vec | null, about: string | null = null): Haunt | null => p && { kind, ...p, about, until: HAUNT_END };
  const dear = bodies.filter((b) => m.dead.includes(b.id) && b.zone === 'over' && !b.bones && (m.lost[b.id] || m.past.some((n) => n.weight >= 8 && n.text.length > 0 && b.found.includes(m.id))));
  if (dear.length) {
    const b = dear[dear.length - 1];
    const at = make('body', near(b, 45, 80), b.id);
    if (at) return at;
  }
  const doors = (kind: string) => over.portals.filter((p) => over.buildings.get(p.zone.split(':')[1])?.kind === kind && p.zone.startsWith('in:'));
  const nearest = <T extends Vec>(list: T[]) => [...list].sort((a, b) => dist(a, m) - dist(b, m))[0];
  for (const kind of rng.shuffle(['hole', 'sea', 'bar', 'tower'] as Haunt['kind'][])) {
    let p: Vec | null = null;
    if (kind === 'hole') {
      const h = nearest(holesAt(over, day, HAUNT_END + 60));
      if (h && h.r < over.hexes.inner * 0.75) p = near(h, h.r + 90, h.r + 150);
    } else if (kind === 'sea') {
      const q = nearest(over.hexes.hexes.filter((x) => x.biome === 'ocean'));
      // The shore: dry, with water within a few steps.
      for (let i = 0; q && !p && i < 400; i++) {
        const a = rng.range(0, Math.PI * 2);
        const d = rng.range(0, over.hexes.inner);
        const c = { x: Math.round(q.x + Math.cos(a) * d), y: Math.round(q.y + Math.sin(a) * d) };
        if (env.standable(c.x, c.y) && env.depth(c.x, c.y) === 0 && open(c) && [0, 1, 2, 3].some((k) => env.depth(c.x + Math.cos(k * 1.57) * 110, c.y + Math.sin(k * 1.57) * 110) > 0)) p = c;
      }
    } else {
      const door = nearest(doors(kind));
      if (door) p = near(door, 60, 130);
    }
    const out = make(kind, p);
    if (out) return out;
  }
  return null;
}

/** What they say there, when Claude hasn't written anything for it. */
export function hauntTalk(h: Haunt, m: Mind, name: (id: string) => string): Talk {
  const say = (says: string, options: TalkNode['options'] = []): TalkNode => ({ says, options });
  const opt = (text: string, to: string | null, effect: TalkNode['options'][number]['effect'] = {}): TalkNode['options'][number] => ({ say: text, to, effect, act: null, found: null });
  const dead = h.about ? name(h.about) : 'They';
  const tired = m.deep < 50;
  const out = {
    body: {
      start: say(`I come back here and I don't know why. ${dead} isn't going to say anything.`, [opt('Do you want to be alone?', 'alone', { trust: 6 }), opt(`What was ${dead} like?`, 'like', { attachment: 9, trust: 6 }), opt('You can\'t stay here. It isn\'t safe.', 'safe', { trust: -2 })]),
      alone: say('No. Stay a minute. You don\'t have to talk.', [opt('[Stand next to them]', 'quiet', { attachment: 10, trust: 7 })]),
      like: say(`Louder than me. I only knew ${dead} here, in this place. I keep thinking that there must have been a whole life before it, and that I never asked.`, [opt('Then ask somebody else. While they are still here.', 'ask', { attachment: 6, trust: 8 }), opt('You were there. That counts.', 'quiet', { attachment: 9, trust: 5 })]),
      safe: say('Nowhere is. At least here I know what happened.', [opt('...Alright. One minute.', 'quiet', { attachment: 4, trust: 4 })]),
      ask: say('That\'s a good thought. It\'s a horrible one, but it\'s good. So. What did you do, before all of this?', [opt('[Tell them]', 'quiet', { attachment: 12, trust: 8 })]),
      quiet: say('Alright. I think I can go now. Thank you.'),
    },
    hole: {
      start: say('Listen. You can\'t hear it land. I\'ve been throwing stones in for an hour.', [opt('What do you think is down there?', 'down', { attachment: 6, trust: 4 }), opt('Step back from the edge. Please.', 'back', { trust: 7, attachment: 4 }), opt('[Throw a stone in]', 'throw', { attachment: 9 })]),
      down: say(tired ? 'Nothing. That\'s what I like about it. Everything else here wants something from me.' : 'Whoever built this, I hope. I\'d like to hit one of them with a stone.', [opt(tired ? 'I\'d miss you, you know.' : 'Keep throwing, then.', 'end', { attachment: 9, trust: 7 })]),
      back: say('I\'m not going to jump. I only wanted to look at something that isn\'t pretending to be a forest.', [opt('I know. Step back anyway.', 'end', { trust: 6, attachment: 5 })]),
      throw: say('One... two... three... No. Nothing. You see?', [opt('Again?', 'end', { attachment: 7, trust: 3 })]),
      end: say('It gets bigger every night. Did you notice? Come on. Let\'s not be here when it does.'),
    },
    sea: {
      start: say('If you only look at the water, it could be anywhere. I\'ve been practising not turning around.', [opt('Where is it today?', 'where', { attachment: 9, trust: 5 }), opt('You know what lives in there?', 'deep', { trust: 3 }), opt('[Sit down next to them]', 'sit', { attachment: 10, trust: 4 })]),
      where: say('The place we went to every summer. The ice cream was terrible. My whole family is right behind me, arguing about the umbrella.', [opt('Then don\'t turn around yet.', 'end', { attachment: 12, trust: 6 })]),
      deep: say('Yes. I saw an arm come out of it, as long as a bus. I\'m sitting exactly this far away for a reason.', [opt('Good distance.', 'end', { trust: 5, attachment: 4 })]),
      sit: say('...Thanks. You\'re the first person here who didn\'t start with a question.', [opt('[Say nothing]', 'end', { attachment: 9, trust: 8 })]),
      end: say('Right. I\'ve turned around now. It\'s still here. Of course it is.'),
    },
    bar: {
      start: say('They\'re closed. They\'ve been closed for about a hundred years, I think. I ordered anyway.', [opt('What are we having?', 'order', { attachment: 10, trust: 4 }), opt('How much have you had?', 'much', { trust: 2 }), opt('What are we drinking to?', 'toast', { attachment: 7, trust: 5 })]),
      order: say('Dust. On the rocks. The service is awful, but nobody in there has tried to kill me.', [opt('I\'ll have the same.', 'end', { attachment: 10, trust: 5 })]),
      much: say('Nothing! That\'s the sad part. I\'m completely sober, and I\'m talking to a door.', [opt('The door is a good listener.', 'end', { attachment: 9 }), opt('Talk to me instead.', 'toast', { attachment: 6, trust: 7 })]),
      toast: say('To everybody who was there on the first day. I tried to count them in my head just now, and I got a different number each time.', [opt('To all of them.', 'end', { attachment: 9, trust: 8 })]),
      end: say('Alright. That\'s enough of that. Tell nobody that you saw me smile.'),
    },
    tower: {
      start: say('They\'re up there. Every night in that dream, they stand up there and look down at us. I wanted to see how it feels from this side.', [opt('And how does it feel?', 'feel', { attachment: 6, trust: 6 }), opt('What would you say to them?', 'them', { attachment: 7, trust: 4 }), opt('Is there a way in?', 'in', { trust: 3 })]),
      feel: say(m.moral > 45 ? 'Small. Then angry. Angry is better.' : 'Like they picked the right people for it. That\'s what scares me.', [opt('Hold on to that.', 'end', { trust: 7, attachment: 4 }), opt('They picked wrong.', 'end', { attachment: 9, trust: 4 })]),
      them: say('I had a whole speech. Now I\'d only ask why it had to be me. Isn\'t that pathetic? Out of everything, that\'s the question.', [opt('I\'d ask the same.', 'end', { attachment: 11, trust: 6 })]),
      in: say('There is a door, and it\'s locked, and somebody has the key or is lying next to it. That\'s all I know.', [opt('Then we look for the key.', 'end', { trust: 8 })]),
      end: say('I\'ve looked at it long enough. I don\'t want them to think that I\'m impressed.'),
    },
  } satisfies Record<Haunt['kind'], Talk>;
  return out[h.kind];
}
