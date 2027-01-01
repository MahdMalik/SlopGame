// What people learn about the dead from what others say, without anybody having to spell it out for the game.

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** People go by their full name, their first name or their last name. */
const named = (name: string) => `(?<![A-Za-z])(?:${[...new Set([name.trim(), name.trim().split(/\s+/)[0], name.trim().split(/\s+/).at(-1)!])].filter(Boolean).map(literal).join('|')})(?![A-Za-z])`;

/** Whether a text says that somebody is dead, and whether it names who did it. `own` is set when the killer is the one talking. */
export function tells(text: string, victim: string, killer: string | null, own = false): { dead: boolean; killer: boolean } {
  const v = named(victim);
  // Plans, attempts, doubts and questions don't make anybody dead.
  const doubt = '(?<!\\b(?:not|never|nobody|if|would|could|might|to|will|almost|nearly|have|n\'t|n\\u2019t)\\s)(?<!(?:would|could|might|not|never|n\'t|n\\u2019t) have )';
  const kill = new RegExp(`${doubt}\\b(?:[Kk]illed|[Mm]urdered)\\s+${v}|\\b[Bb]eaten\\s+${v}\\s+to\\s+death|\\b[Bb]eat\\s+${v}\\s+to\\s+death|(?<!\\b(?:of|about|from|than|by|at)\\s)\\b[Kk]illing\\s+${v}\\s+(?:had\\s+|has\\s+)?(?:felt|was|wasn|is|isn|haunts|made)`);
  const passive = new RegExp(`${v}(?:\\s+was|\\s+got|\\s+has been|\\s+had been)\\s+(?:killed|murdered|beaten to death)`);
  const gone = new RegExp(`${v}(?:'s|\\u2019s|\\s+is|\\s+was|\\s+being)\\s+(?:already\\s+)?dead\\b|${v}\\s+(?:had\\s+|has\\s+)?died\\b|${v}(?:'s|\\u2019s)\\s+(?:dead\\s+)?(?:body|corpse|death|grave|killer|murder(?:er)?)\\b|\\b(?:body|corpse|death|grave|murder|killer)\\s+of\\s+${v}|\\b[Bb]uried\\s+${v}|${doubt}\\b(?:[Ff]inding|[Ff]ound)\\s+${v}\\s+dead\\b`);
  const who = killer ? new RegExp(named(killer)) : null;
  const out = { dead: new RegExp(`\\bdead[.,:]?\\s+(?:[Ii]t's|[Ii]t\u2019s|[Ii]t is|[Ii]t was)\\s+${v}`).test(text), killer: false };
  for (const s of text.match(/[^.!?\u2026\n]+[.!?\u2026\n]*/g) ?? []) {
    if (s.includes('?') || /\b(?:if|unless|before)\b[^,]*$/i.test(s.split(new RegExp(v))[0] ?? '')) continue;
    const a = kill.exec(s);
    const b = passive.exec(s);
    if (!a && !b && !gone.test(s)) continue;
    out.dead = true;
    if ((a && (who?.test(s.slice(0, a.index + 1)) || (own && /\bI\b/.test(s.slice(0, a.index + 1))))) || (b && who?.test(s.slice(b.index + b[0].length)))) out.killer = true;
  }
  return out;
}
