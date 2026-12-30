// What two contestants say when one walks up to the other, for the days Claude didn't write it. The first line belongs to whoever came over.
import type { Step } from './mind.ts';

interface Mood { day: number; line: string; reply: string; yes: boolean; cold: boolean; victim: string | null; weapon: string | null; pick: <T>(list: readonly T[]) => T }

interface Doubt { name: string; weapon: string | null; known: boolean; honest: boolean; fair: boolean; sure: boolean; attack: boolean; pick: <T>(list: readonly T[]) => T }

/** Three lines: the question, the answer, and what they make of it. */
export function confrontation({ name, weapon, known, honest, fair, sure, attack, pick }: Doubt): string[] {
  return [
    known ? pick([`I know you killed ${name}. I want to hear why.`, `You killed ${name}. Don't tell me you didn't.`])
      : weapon ? `Hold on. ${name} was killed with a ${weapon}, and you're carrying one. Was it you?` : pick([`Hold on. ${name} is dead, and you were close by. Was it you?`, `I need to ask you something. Did you kill ${name}?`]),
    honest ? (fair ? pick([`${name} came at me first. I didn't have a choice.`, 'Yes. But I didn\'t start it.']) : pick(['Yes. It was me.', `I did. I can't take it back.`]))
      : pick(['No. I had nothing to do with it.', `What? No! I didn't touch ${name}.`, 'It wasn\'t me. I don\'t know who it was.']),
    attack ? pick(['Then you leave me no choice.', 'I\'ve heard enough.'])
      : sure ? (honest ? pick(['Okay. Thank you for telling me the truth.', 'I might have done the same.']) : pick(['Alright. I believe you. I had to ask.', 'Okay. I\'m sorry. I had to know.']))
        : honest ? pick(['Stay away from us.', 'I don\'t want you anywhere near me.']) : pick(['I don\'t believe you. Keep your distance.', 'I\'ll be watching you.']),
  ];
}

/** Lines that take turns, starting with the one who walked up. */
export function chatter(about: Step['about'], t: Mood): string[] {
  const { pick, yes, cold } = t;
  if (about === 'murder') {
    const who = t.victim ?? 'Somebody';
    return [t.line || `${who} is dead. I want to know who did it.`, pick([`${who}? When?`, 'I heard. I was hoping it wasn\'t true.']),
      t.weapon ? `It was done with a ${t.weapon}. Do you know anybody who carries one?` : 'Where were you when it happened?',
      t.reply || (yes ? pick(['Not near it. But I\'ll keep my eyes open.', 'Nowhere close. I\'d tell you if I knew more.']) : pick(['Are you accusing me?', 'I don\'t have to explain myself to you.'])),
      yes ? 'Alright. Be careful who you turn your back on.' : 'That\'s not an answer. I\'ll remember that.'];
  }
  if (about === 'item') {
    return [t.line || 'I haven\'t eaten in a while. Could you spare anything?', t.reply || (yes ? pick(['Here. Don\'t make me regret it.', 'Take some. I\'ve got enough for today.']) : pick(['I barely have enough for myself.', 'No. Go and look for your own.'])),
      yes ? 'I owe you for this.' : cold ? 'You\'ll wish you\'d been nicer.' : 'Right. I had to ask.'];
  }
  if (about === 'ally') {
    return [t.line || pick(['We\'re both still alive. I\'d like it to stay that way.', 'Going alone is going to get one of us killed.']), pick(['What are you suggesting?', 'And why should I trust you?']),
      pick(['We stick together. We watch each other\'s backs.', 'You sleep, I watch. Then the other way around.']),
      t.reply || (yes ? pick(['Alright. Together, then.', 'Fine. But I\'m watching you too.']) : pick(['Only four get out. You do the math.', 'I\'m better off on my own.'])),
      yes ? 'You won\'t regret it.' : 'Suit yourself.'];
  }
  if (about === 'key') return [t.line || 'I need the key to the tower. Do you have it?', t.reply, yes ? 'Thank you. I mean that.' : 'If you say so.'];
  return [t.line || (t.day <= 2 ? pick(['Do you have any idea where we are?', 'Wait! I just want to talk.']) : pick(['You look like you haven\'t slept.', 'How many of us do you think are left?'])),
    t.day <= 2 ? pick(['No. I woke up here, like everybody else.', 'If I knew that, I\'d be gone.']) : pick(['Fewer every day.', 'I stopped counting. It doesn\'t help.']),
    t.day <= 2 ? 'They can\'t really expect us to kill each other.' : pick(['Somebody out there is enjoying this.', 'I keep thinking it could be any of us next.']),
    t.reply || (yes ? pick(['Just keep breathing. That\'s the whole plan.', 'Look after yourself.']) : pick(['Keep your distance from me.', 'I don\'t have time for this.']))];
}
