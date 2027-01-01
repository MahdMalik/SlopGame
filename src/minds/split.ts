// A group breaks in two: who goes with whom once two people claim to lead it.

/** What the choice needs to know. `favoured` is the leader that people stay with out of habit. */
export interface Rift {
  a: string;
  b: string;
  favoured: string;
  /** Whether somebody would be in a group with this leader and these people, and whether the leader would have them. */
  joins: (id: string, lead: string, others: string[]) => boolean;
  /** How much somebody likes a leader. Below 0 is dislike. */
  likes: (id: string, lead: string) => number;
  shuffle: <T>(list: T[]) => T[];
}
export const HABIT = 6; // how much being used to a leader counts

/**
 * Everybody decides one after another, in random order, and each decision can change what the others think of a side.
 * So whenever somebody has made up their mind, it starts over. First come those who would only go with one of the two,
 * then those who like only one of them, then those who like one of them more. Whoever is still left goes with nobody.
 */
export function takeSides(r: Rift, fence: string[], settled: Record<string, string> = {}): { sides: Record<string, string[]>; alone: string[] } {
  const sides: Record<string, string[]> = { [r.a]: [], [r.b]: [] };
  for (const [id, lead] of Object.entries(settled)) sides[lead]?.push(id);
  let left = fence.filter((id) => id !== r.a && id !== r.b && !(id in settled));
  const like = (id: string, lead: string) => r.likes(id, lead) + (lead === r.favoured ? HABIT : 0);
  const passes: ((id: string) => string | null)[] = [
    (id) => {
      const [a, b] = [r.a, r.b].map((lead) => r.joins(id, lead, sides[lead]));
      return a === b ? null : a ? r.a : r.b;
    },
    (id) => {
      const [a, b] = [like(id, r.a) > 0, like(id, r.b) > 0];
      return a === b ? null : a ? r.a : r.b;
    },
    (id) => {
      const [a, b] = [like(id, r.a), like(id, r.b)];
      return a === b || Math.max(a, b) <= 0 ? null : a > b ? r.a : r.b;
    },
  ];
  while (left.length) {
    const order = r.shuffle([...left]);
    const next = passes.flatMap((pass) => order.flatMap((id) => { const to = pass(id); return to ? [{ id, to }] : []; }).slice(0, 1))[0];
    if (!next) break;
    sides[next.to].push(next.id);
    left = left.filter((id) => id !== next.id);
  }
  return { sides, alone: left };
}
