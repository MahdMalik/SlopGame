// What people say when something is going on, and what they mutter about the place they woke up in.
// Claude can write all of this for a character. These are the versions everyone falls back on.
import type { BiomeId } from '../world/biomes.ts';
import type { Bond, Choice, Mind, Talk } from './mind.ts';

/** Where a conversation opens when it isn't an ordinary one. Claude writes these as extra nodes with the same names. */
export const SCENES = ['first_creature', 'attacking', 'attacked', 'you_attacked', 'attacking_you', 'stepping_in', 'after_fight', 'scared_off', 'dead_zone', 'ship', 'grate_open', 'grate_open_killer'] as const;
export type SceneId = (typeof SCENES)[number];

const say = (text: string, to: string | null = null, effect: Choice['effect'] = {}, more: Partial<Choice> = {}): Choice => ({ say: text, to, effect, act: null, found: null, ...more });

/** `nerve` runs from 0 to 100. `why` is what they hold against the person they are attacking. */
export function sceneOf(id: SceneId, nerve: number, why?: Bond): Talk {
  const timid = nerve < 40;
  if (id === 'first_creature') {
    return {
      first_creature: { says: timid ? 'D-did you see that? The {creature}? That\'s not\u2026 things like that don\'t exist. Tell me you saw it too.' : nerve > 65 ? 'I just saw a {creature}. A real one, trying to kill me. What IS this place?' : 'There was a {creature}. I keep telling myself it was a costume. It wasn\'t, was it?', options: [
        say('I saw one too. You\'re not crazy.', 'real', { trust: 10, attachment: 8 }),
        say('Get used to it. There are worse things here.', 'worse', { trust: 3 }),
        say('You\'re imagining things.', 'doubted', { trust: -10 }),
      ] },
      real: { says: 'I don\'t know if that makes it better or worse. Yesterday I was doing laundry.', options: [
        say('We\'ll figure out where we are.', null, { attachment: 6, trust: 5 }), say('Just stay away from them.', null, { trust: 4 }),
      ] },
      worse: { says: timid ? 'Worse? No. No, no, no. I want to go home.' : 'Then this isn\'t Earth. Or it isn\'t anymore.', options: [say('Keep moving. That\'s all we can do.', null, { trust: 4 })] },
      doubted: { says: 'I know what I saw. Go and look for yourself, if you\'re so sure.', options: [say('Alright, I believe you.', null, { trust: 6 }), say('Sure.', null, { trust: -4 })] },
    };
  }
  if (id === 'you_attacked' || id === 'attacking_you') {
    const mine = id === 'you_attacked'; // the player started it
    const close = !!why && (why.attachment >= 40 || why.relation === 'ally');
    const says = mine
      ? close ? 'After everything? Why are you doing this?!' : timid ? 'Please, stop! What do you want from me?!' : 'You want to fight? Fine.'
      : why && why.guilt > 60 ? 'Don\'t say a word. I know what you did.' : close ? 'I\'m sorry. I really am. Only so many of us walk out of here.' : timid ? 'S-stay still! It\'s you or me!' : 'Nothing personal. You were just closest.';
    return {
      [id]: { says, options: [
        say(mine ? 'Wait, this is a misunderstanding!' : 'Whoa, chill! We don\'t have to do this!', 'calm', {}, { act: 'calm', found: 'no' }),
        say('You really want to find out how this ends for you?', 'scared', {}, { act: 'scare', found: 'brave' }),
        say('Ready to meet your maker?', 'maker', { aggression: 6 }),
        say(mine ? 'You were in my way.' : 'What did I ever do to you?', 'reason'),
      ] },
      calm: { says: timid ? 'O-okay. Okay. Just\u2026 stay over there.' : close ? 'I never wanted this. Put it down, and I will too.' : 'Alright. Walk away. Slowly.', options: [say('Thank you.', null, { trust: 4 })] },
      no: { says: mine ? 'A misunderstanding? You hit me! Get your story straight!' : 'Yes. We do.', options: [say('Have it your way.')] },
      scared: { says: 'No. No, forget it, this isn\'t worth dying for!', options: [say('Run.')] },
      brave: { says: timid ? 'I-I\'m not scared of you!' : 'Was that supposed to frighten me?', options: [say('It was worth a try.')] },
      maker: { says: timid ? 'Who even says that?!' : 'You practised that one, didn\'t you?', options: [say('Maybe.')] },
      reason: { says: mine ? 'That\'s it? That\'s your reason?' : 'You\'re alive. In here, that\'s enough.', options: [say('Enough talking.')] },
    };
  }
  if (id === 'stepping_in') {
    return {
      stepping_in: { says: timid ? 'S-stop! Please! Leave {other} alone!' : 'That\'s enough! Leave {other} alone!', options: [
        say('Fine. I\'m done.', 'good', {}, { act: 'back_down', found: null }),
        say('{other} had it coming.', 'why', { trust: -4 }),
        say('Walk away, or you\'re next.', 'next', { trust: -20, aggression: 15 }),
      ] },
      good: { says: 'Thank you. There\'s enough death in this place without us helping.', options: [say('Yeah.')] },
      why: { says: 'Maybe. You still don\'t get to decide that.', options: [say('Alright. I\'ll stop.', 'good', {}, { act: 'back_down', found: null }), say('Watch me.')] },
      next: { says: 'Then I guess I\'m next.', options: [say('So be it.')] },
    };
  }
  if (id === 'scared_off') {
    return {
      scared_off: { says: timid ? 'N-no! Don\'t come any closer! Please!' : 'That\'s far enough. I heard you the first time. What more do you want?', options: [
        say('I went too far. I\'m sorry.', 'forgiven', {}, { act: 'make_up', found: 'never' }),
        say('I only want to talk.', 'talk'),
        say('Keep running.', null, { trust: -8, aggression: 6 }),
      ] },
      forgiven: { says: 'You scared me half to death. \u2026Fine. But I\'m keeping my distance.', options: [say('That\'s fair.', null, { trust: 3 })] },
      never: { says: timid ? 'You\'re sorry? You were going to kill me!' : 'Sorry? You looked me in the eye and meant every word.', options: [say('(Let them go)')] },
      talk: { says: 'We\'re done talking.', options: [say('(Let them go)')] },
    };
  }
  if (id === 'after_fight') {
    return {
      after_fight: { says: timid ? 'Are you\u2026 are we done? Please say we\'re done.' : 'Hands where I can see them. I haven\'t forgotten what just happened.', options: [
        say('I don\'t want to fight anymore. Truce?', 'forgiven', {}, { act: 'make_up', found: 'never' }),
        say('You\'d do the same to me.', 'same'),
        say('This isn\'t over.', null, { trust: -10, aggression: 12 }),
      ] },
      forgiven: { says: 'Truce. Break it, and there won\'t be a second one.', options: [say('Understood.', null, { trust: 4 })] },
      never: { says: 'I\'m still bleeding, and you want to shake hands? No. Get out of my sight.', options: [say('(Leave)')] },
      same: { says: 'Maybe. That doesn\'t mean I have to stand here and chat about it.', options: [say('(Leave)')] },
    };
  }
  if (id === 'dead_zone') {
    return {
      dead_zone: { says: timid ? 'The ground is\u2026 it\'s just gone. It\'s all white, and it\'s getting bigger. It\'s getting bigger!' : 'Have you seen the middle of the map? It\'s turning white. Everything it touches just stops being there.', options: [
        say('Then we keep to the edges and keep moving.', 'edges', { trust: 6, attachment: 4 }),
        say('He warned us about the seventh day.', 'warned', { trust: 4 }),
        say('Save yourself. I have my own problems.', null, { trust: -8, attachment: -5 }),
      ] },
      edges: { says: 'And when there are no edges left? \u2026No. You\'re right. One step at a time.', options: [say('One step at a time.', null, { attachment: 5 })] },
      warned: { says: 'So this is what happens when too many of us are still breathing. He\'s not even going to do it himself.', options: [say('We\'re not dead yet.', null, { trust: 4 }), say('Maybe fewer of us should be breathing, then.', null, { trust: -12, guilt: 14 })] },
    };
  }
  if (id === 'ship') {
    return {
      ship: { says: timid ? 'What is that thing?! It\'s shooting at us! It\'s shooting at everything!' : 'Something in the sky is blowing this place to pieces. Tell me you see it too.', options: [
        say('I see it. Don\'t stand still.', 'move', { trust: 6, attachment: 4 }),
        say('Maybe it\'s here to get us out.', 'hope', { trust: 2 }),
        say('Every one it hits is one less for me.', null, { trust: -18, guilt: 16 }),
      ] },
      move: { says: 'Not planning to. If you find a hole deep enough to hide in, save me a spot.', options: [say('Watch the lights on the ground.', null, { trust: 5 })] },
      hope: { says: 'Get us out? Look at those craters. It isn\'t looking for survivors. It\'s making sure there are none.', options: [say('Then we go where it can\'t reach.', null, { trust: 4 })] },
    };
  }
  if (id === 'grate_open') {
    return {
      grate_open: { says: timid ? 'It\'s open. The grate, it\'s really open. Is it over? Can we go?' : 'You heard it too. The way down is open. So we\'re the last ones.', options: [
        say('Let\'s go down together.', 'together', { trust: 12, attachment: 10 }, { act: 'ally' }),
        say('Do you trust what\'s down there?', 'doubt', { trust: 5 }),
        say('You first.', 'first', { trust: -6 }),
      ] },
      together: { says: 'Together. After all this, I don\'t think I could walk down there alone.', options: [say('Stay close.', null, { attachment: 5 })] },
      doubt: { says: 'Not for a second. But I know what\'s up here, and I\'m done with it.', options: [say('Fair enough.', null, { trust: 4 })] },
      first: { says: 'So you can stand behind me? No. We walk side by side, or not at all.', options: [say('Side by side, then.', null, { trust: 8 }), say('Then not at all.', null, { trust: -8 })] },
    };
  }
  if (id === 'grate_open_killer') {
    return {
      grate_open_killer: { says: timid ? 'Stay over there. It\'s open now, you don\'t need to\u2026 you don\'t need to do that anymore. Right?' : 'It\'s open. Congratulations. I know what you did to get us here, and I won\'t pretend I don\'t.', options: [
        say('I did what I had to.', 'had', { trust: -4 }),
        say('I\'m sorry. For all of it.', 'sorry', { trust: 6, guilt: -8 }),
        say('And I\'m not finished.', 'more', { trust: -25, aggression: 30 }),
      ] },
      had: { says: 'Did you? They probably thought so too, right up until you showed up.', options: [say('It\'s over now.', null, {}), say('Say what you like. You\'re alive because of it.', null, { aggression: 8 })] },
      sorry: { says: 'Don\'t say it to me. Say it to them, if there\'s anything left to say it to. I\'m walking down there, and you\'re staying where I can see you.', options: [say('That\'s fair.', null, { trust: 6 })] },
      more: { says: 'Then I guess neither of us walks away from this just yet.', options: [say('(Attack)', null, { aggression: 40 }, { act: 'fight' }), say('\u2026No. Go.', null, { trust: 3 })] },
    };
  }
  if (id === 'attacking') {
    const says = why && why.guilt > 60 ? 'Stay out of this! {other} is a killer, and I\'m ending it!'
      : timid ? 'I have to! It\'s {other} or me, don\'t you get it?!' : 'Back off! This is between me and {other}!';
    return {
      attacking: { says, options: [
        say('Stand down. Nobody has to die here.', 'calm', {}, { act: 'stand_down', found: 'no' }),
        say('I\'m with you. Let\'s finish {other}.', 'joined', {}, { act: 'side', found: 'alone' }),
        say('This isn\'t my fight.'),
      ] },
      calm: { says: 'What am I even doing? Yesterday I\'d never have\u2026 Fine. {other} can go.', options: [say('Good. Breathe.', null, { trust: 4 })] },
      no: { says: 'You don\'t get to decide that. Move!', options: [say('Your funeral.')] },
      joined: { says: 'Then stop talking and help!', options: [say('Right behind you.')] },
      alone: { says: 'You? I\'d be watching my back the whole time. No.', options: [say('Suit yourself.')] },
    };
  }
  return {
    attacked: { says: timid ? 'Help! {other} just came at me! I didn\'t do anything!' : '{other} started this! Are you going to stand there, or help?', options: [
      say('I\'m on your side. Let\'s take {other} together.', 'joined', {}, { act: 'side', found: 'alone' }),
      say('What did you do to them?', 'why', { trust: -4 }),
      say('You\'re on your own.', null, { trust: -15, attachment: -8 }),
    ] },
    joined: { says: 'Thank you. I won\'t forget this. Now watch out!', options: [say('Go!')] },
    alone: { says: 'How do I know you\'re not next in line to stab me? Stay back!', options: [say('Fine.')] },
    why: { says: 'Nothing! This place is making everyone lose their minds!', options: [
      say('Alright. I\'m with you.', 'joined', {}, { act: 'side', found: 'alone' }), say('I don\'t believe you.', null, { trust: -10 }),
    ] },
  };
}

const EARLY = {
  timid: ['This has to be a dream. Wake up. Wake up!', 'I want to go home.', 'There\'s no signal. Of course there\'s no signal.', 'Somebody must be looking for us. Right?'],
  steady: ['I was in my own bed last night.', 'I had work today. Somebody is going to wonder where I am.', 'The sun looks wrong. I can\'t explain it, it just does.', 'Somebody told us to kill each other, and we all just stood there.'],
  bold: ['Kidnapped and dropped in a nightmare. Nobody is ever going to believe this.', 'Whoever set this up is going to regret it.', 'So who built all this? And why us?', 'This isn\'t Earth. It can\'t be.'],
};
const LATE = {
  timid: ['I\'m forgetting what my street sounded like.', 'I heard something out there again last night.', 'I just want one normal morning.'],
  steady: ['I\'ve stopped counting the things that make no sense.', 'Do you think it\'s still a normal week back home?', 'I got used to this place. That scares me most.'],
  bold: ['A few more days. Then I\'m getting answers.', 'This place wants us like this. I can feel it.', 'I used to complain about traffic.'],
};
const PLACES: Partial<Record<BiomeId, string[]>> = {
  grass: ['The grass is real. So why does it all feel fake?'],
  oldtown: ['Who lived here? Where did they all go?', 'These houses are hundreds of years old. The kettle is still warm.'],
  newtown: ['It looks just like my neighbourhood. That makes it worse.', 'Streetlights, but no people. Not one.'],
  downtown: ['A whole city, and nobody in it.', 'What could do this to a skyscraper?'],
  ocean: ['Does this ocean even go anywhere?', 'Something big moved down there. I\'m not going in.'],
  desert: ['The forest was right there. How is this a desert?', 'You can\'t walk from grass to desert in a minute. You can\'t.'],
  forest: ['No birds. Have you noticed? Not a single one.', 'Those trees weren\'t that close before.'],
  tundra: ['Snow? It was warm two minutes ago!', 'This is impossible. Weather doesn\'t have borders.'],
};

/** Things to mutter here and now. */
export function musings(day: number, nerve: number, biome: BiomeId | null): string[] {
  const kind = nerve < 40 ? 'timid' : nerve > 62 ? 'bold' : 'steady';
  return [...(biome && PLACES[biome]) ?? [], ...(day <= 2 ? EARLY : LATE)[kind]];
}

/** Splits a speech into pages for the dialogue box. Breaks between paragraphs if it can, then sentences, then words. */
export function pagesOf(text: string, size = 420): string[] {
  const pages: string[] = [];
  let page = '';
  const add = (part: string, glue: string) => {
    if (page && page.length + glue.length + part.length > size) {
      pages.push(page);
      page = '';
    }
    page += (page ? glue : '') + part;
  };
  for (const paragraph of text.split(/\n\s*/).map((t) => t.trim()).filter(Boolean)) {
    if (paragraph.length <= size) {
      add(paragraph, '\n\n');
      continue;
    }
    let glue = '\n\n';
    for (const sentence of paragraph.split(/(?<=[.!?\u2026]["'\u201d\u2019)]*)\s+/)) {
      // A sentence that can't fit on any page goes in word by word, and a word that can't gets cut.
      const parts = sentence.length <= size ? [sentence] : sentence.split(/\s+/).flatMap((w) => w.match(new RegExp(`.{1,${size}}`, 'gu')) ?? []);
      for (const part of parts) {
        add(part, glue);
        glue = ' ';
      }
    }
  }
  if (page) pages.push(page);
  return pages.length ? pages : [text];
}

/** "a wolf", "an ant lion" */
export const a = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;

/** Puts names in for {other} and {creature}, which are only known once it happens. */
export const fill = (text: string, other: string | null, m: Mind) =>
  text.replaceAll('{other}', other ?? 'them').replaceAll('{creature}', m.shaken ?? m.met[0] ?? 'thing');
