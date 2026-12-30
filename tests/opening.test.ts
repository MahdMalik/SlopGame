import test from 'node:test';
import assert from 'node:assert/strict';
import { copyOf, drawCast, isBlank, refresh, remember, unsaved, withWritings } from '../src/data/cast.ts';
import { fromFile, toFile } from '../src/data/transfer.ts';
import { SPECTATOR, newCharacter, newConfig, newOutsider } from '../src/data/types.ts';
import type { Config, Save, SavedCharacter } from '../src/data/types.ts';
import { openingLength, plainOpening, readOpening } from '../src/minds/opening.ts';
import { readSetup, writeLetter, writeSetup } from '../src/minds/letter.ts';
import { freshSociety } from '../src/minds/society.ts';

const person = (name: string): SavedCharacter => ({ ...newCharacter(), name, description: `${name} likes tea.`, updatedAt: 1 });
function cast(): Config {
  const c = newConfig();
  c.name = 'Test';
  c.contestants = ['Mara', 'Jonas', 'Ivy'].map((n) => copyOf(person(n)));
  c.others = [{ ...newOutsider('mastermind'), name: 'Tung' }, { ...newOutsider('friendly'), name: 'Elm' }];
  return c;
}
const society = (c: Config, player: string) => freshSociety(c, player, () => ({ x: 0, y: 0 }), [], null, 1);

test('a random cast has nobody twice and nobody who is taken', () => {
  const pool = Array.from({ length: 12 }, (_, i) => person(`P${i}`));
  for (let i = 0; i < 50; i++) {
    const got = drawCast(pool, 5, [pool[0].id]);
    assert.equal(new Set(got.map((c) => c.id)).size, 5);
    assert.ok(!got.some((c) => c.id === pool[0].id));
    assert.ok(!('updatedAt' in got[0]));
  }
  assert.equal(drawCast(pool, 20, []).length, 12);
  assert.equal(pool[0].name, 'P0'); // the collection keeps its order
  const seen = new Set(Array.from({ length: 200 }, () => drawCast(pool, 1, [])[0].name));
  assert.equal(seen.size, 12);
});

test('characters from configs are only offered once', () => {
  const [a, b] = [cast(), cast()]; // the same three people, with other ids
  assert.deepEqual(unsaved([a, b], []).map((c) => c.name), ['Mara', 'Jonas', 'Ivy', 'Tung', 'Elm']);
  assert.deepEqual(unsaved([a, b], [{ ...a.contestants[0], updatedAt: 1 }]).map((c) => c.name), ['Jonas', 'Ivy', 'Tung', 'Elm']);
  assert.ok(isBlank(newCharacter()) && !isBlank(person('X')));
});

test('a character survives a file round trip', () => {
  const c = person('Mara');
  const got = fromFile('character', toFile('character', c));
  assert.deepEqual([got.name, got.description, got.image], [c.name, c.description, null]);
  assert.notEqual(got.id, c.id);
  assert.throws(() => fromFile('config', toFile('character', c)), /This is a character/);
});

test('what Claude wrote stays with a character for the next game', () => {
  const c = cast();
  const [me, jonas, ivy] = c.contestants.map((x) => x.id);
  const wrote = { iq: 120, morality: 30, weapons: ['bow'], lines: { creature: 'What is THAT?' }, scenes: { attacking: { says: 'Hah!', options: [] } } };
  const reply = readSetup(JSON.stringify({ setup: true, characters: { c2: wrote } }), society(c, me), c, me);
  const pool: SavedCharacter[] = [{ ...c.contestants[1], id: 'other', updatedAt: 5 }]; // the same person, saved from another config
  const [kept, ...none] = remember(reply.people, c.contestants, pool, true);
  assert.deepEqual([kept.id, none.length], ['other', 0]);
  assert.equal(remember(reply.people, c.contestants, [], true)[0].id, jonas);
  assert.deepEqual(remember(reply.people, c.contestants, [kept], false), [], 'a watched game has less in it');
  assert.deepEqual(remember(reply.people, c.contestants, [{ ...kept, id: jonas, description: 'New.' }], true), []);
  assert.equal(fromFile('character', toFile('character', kept)).writing!.lines.creature, 'What is THAT?');

  const next = { ...c, contestants: withWritings(c.contestants, [kept]) };
  assert.deepEqual(next.contestants.map((x) => !!x.writing), [false, true, false]);
  const w = next.contestants[1].writing!;
  const some = writeSetup(society(next, me), next, me, undefined, [], true, { [jonas]: w });
  assert.match(some, /exactly these characters: c3\./);
  assert.match(some, /WHO IS WRITTEN ALREADY[^]*c2 Jonas[^]*What is THAT/);
  const rest = writeSetup(society(next, me), next, me, undefined, ['forest'], true, { [jonas]: w, [ivy]: w });
  assert.match(rest, /THE OPENING SCENE[^]*c2, c3 are done already/);
  assert.doesNotMatch(rest, /"characters":|"curiosity"|WHEN SOMEBODY'S MIND|undefined|false/);
  const only = readSetup(JSON.stringify({ setup: true, notes: [{ title: 'N', text: 'Rain.', place: 'forest' }] }), society(next, me), next, me);
  assert.deepEqual([Object.keys(only.people), only.notes.length], [[], 1]);

  const changed = refresh([c, cast()], { ...c.contestants[2], description: 'Hates tea.' });
  assert.deepEqual([changed.length, c.contestants[2].description], [1, 'Hates tea.']);
});

test('the setup asks for the opening scene once, and reads it', () => {
  const c = cast();
  const [me, jonas, ivy] = c.contestants.map((x) => x.id);
  const state = society(c, me);
  const prompt = writeSetup(state, c, me, undefined, [], true);
  assert.match(prompt, /THE OPENING SCENE/);
  assert.match(prompt, /h1 Tung/);
  assert.doesNotMatch(prompt, /Elm/); // whoever only pretends to be harmless isn't given away
  assert.match(prompt, /The player is c1 Mara: Mara likes tea/);
  assert.doesNotMatch(prompt, /undefined/);
  assert.doesNotMatch(writeSetup(state, c, me), /OPENING SCENE|"intro"/);
  const reply = {
    setup: true,
    intro: { memory: 'They met.', scene: {
      start: { lines: [[null, 'Grass.'], ['c2', 'Hello?'], ['h1', 'Welcome.'], ['c1', 'I never say this.'], ['h2', 'Nor I.']], options: [{ say: 'Hi.', to: 'end' }] },
      end: { lines: [['c3', 'Bye.']], then: [{ do: 'leave', who: 'c3' }, { do: 'leave', who: 'c1' }, { do: 'kill', who: 'c2', by: 'c3' }, { do: 'bond', who: 'c2', to: 'c1', effect: { trust: 9 } }, { do: 'recall', text: 'Ivy went alone.' }] },
    } },
    characters: { c2: { lines: { hero: 'Stop!' }, scenes: {} } },
  };
  const { intro } = readSetup(JSON.stringify(reply), state, c, me);
  assert.deepEqual(intro!.scene.start.lines.map((l) => l.who), [null, jonas, c.others[0].id]);
  assert.deepEqual(intro!.scene.end.then.map((t) => [t.do, t.do === 'recall' ? null : t.who]), [['leave', ivy], ['bond', jonas], ['recall', null]]);
  const old = readSetup(JSON.stringify({ ...reply, intro: undefined }), state, c, me);
  assert.equal(old.intro, null);
  assert.ok(old.people[jonas]);

  // It waits in the save until it has been played.
  const save: Save = { id: 's', name: 'S', config: c, playerId: me, seed: 1, seenIntro: false, intro: intro!, now: null, dayStart: null, updatedAt: 0 };
  assert.deepEqual(fromFile('save', toFile('save', save)).intro, intro);
  assert.equal(fromFile('save', toFile('save', { ...save, seenIntro: true })).intro, undefined);
});

test('the opening is somewhat longer than a campfire, and the built-in one always works', () => {
  assert.deepEqual([openingLength(1), openingLength(8), openingLength(19)], [[28, 40], [84, 110], [84, 110]]);
  for (const n of [1, 2, 3]) {
    const c = cast();
    c.contestants.length = n;
    for (const player of [c.contestants[0].id, null]) {
      const camp = plainOpening(c, player);
      const ids = [...c.contestants, c.others[0]].map((x) => x.id);
      for (const node of Object.values(camp.scene)) {
        assert.ok(node.lines.every((l) => l.who === null || (l.who !== player && ids.includes(l.who))));
        assert.ok(node.options.every((o) => o.to && camp.scene[o.to]));
        assert.ok(!node.then.some((t) => t.who === player));
      }
      if (!player) assert.deepEqual(Object.keys(camp.scene), ['start']);
    }
  }
  const c = cast();
  const watched = writeSetup(society(c, SPECTATOR), c, null, undefined, [], true);
  assert.match(watched, /Nobody plays, somebody only watches/);
  assert.equal(readOpening({ scene: { start: { lines: [] } } }, c, null), null);
});

test('the first plan builds on what was said in the opening', () => {
  const c = cast();
  const state = society(c, c.contestants[0].id);
  assert.doesNotMatch(writeLetter(state, c, c.contestants[0].id, 1), /just heard this/);
  for (const m of state.minds) m.past.push({ day: 1, at: 480, text: 'Ivy went alone.', weight: 8 });
  const letter = writeLetter(state, c, c.contestants[0].id, 1);
  assert.match(letter, /just heard this/);
  assert.match(letter, /Day 1, 8:00 AM: Ivy went alone\./);
});
