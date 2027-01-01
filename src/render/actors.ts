// Draws everything that moves: enemies, weapons, projectiles and monsters.
import * as Phaser from 'phaser';
import type { StyleName } from '../sim/ai.ts';
import type { Awake } from '../sim/enemies.ts';
import { clamp } from '../sim/geometry.ts';
import type { Seg } from '../sim/geometry.ts';
import type { Hazards } from '../sim/hazards.ts';
import { BOW, GUNS, THROW, isGun, isMelee } from '../sim/weapons.ts';
import type { WeaponId } from '../sim/weapons.ts';
import type { LootId } from '../world/zone.ts';
import type { Blast } from '../world/doom.ts';
import { METER_MAX, RADIUS, attackOf, parryWindow, isTold, phaseOf, weaponOf, weaponSeg } from '../sim/world.ts';
import type { Arrow, Fighter, Gadget } from '../sim/world.ts';

type Pen = Phaser.GameObjects.Graphics;

const STYLE_COLORS: Record<StyleName, number> = {
  aggressive: 0xc8473a, punisher: 0x8e5bb5, turtle: 0x4f8a5b, circler: 0x3d9aa8, duelist: 0xd0a63a,
  trickster: 0xd06aa0, opportunist: 0x7d8794, berserker: 0x8a2320, shambler: 0x7a9a5a, hunter: 0x7a7f88, grabber: 0x57305f,
};
const SKIN: Record<string, number> = { zombie: 0x7d9a62, mummy: 0xd8c9a0, wolf: 0x6f747c, direwolf: 0xe6edf2, knight: 0x7b858e, octopus: 0x57305f };

function drawWeapon(g: Pen, id: WeaponId, s: Seg, draw: number, hot = false) {
  const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const c = Math.cos(ang);
  const n = Math.sin(ang);
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  const line = (w: number, color: number, from: number, to: number) =>
    g.lineStyle(w, color).lineBetween(s.x1 + c * len * from, s.y1 + n * len * from, s.x1 + c * len * to, s.y1 + n * len * to);
  const steel = hot ? 0xffffff : 0xcfd6dc;
  if (id === 'fists') {
    g.fillStyle(hot ? 0xffffff : 0xd9a57c).fillCircle(s.x2, s.y2, 6).lineStyle(1.5, 0x120e0c).strokeCircle(s.x2, s.y2, 6);
  } else if (id === 'tentacle') {
    drawTentacle(g, s, 0, hot);
  } else if (id === 'thorn') {
    line(13, 0x2e2019, 0, 1);
    line(9, hot ? 0xf4ead7 : 0x4a3327, 0, 1);
    for (let i = 1; i < 8; i++) {
      const [x, y] = [s.x1 + c * len * i * 0.13, s.y1 + n * len * i * 0.13];
      const side = i % 2 ? 1 : -1;
      g.lineStyle(3, hot ? 0xffffff : 0x6b4a36).lineBetween(x, y, x - n * 13 * side + c * 7, y + c * 13 * side + n * 7);
    }
  } else if (isMelee(id)) {
    const grip = { dagger: 0.3, sword: 0.2, spear: 0.78 }[id];
    line(id === 'spear' ? 4 : 5, 0x7a4e2a, 0, grip);
    line({ dagger: 5, sword: 7, spear: 7 }[id], steel, grip, 1);
    if (id === 'sword') {
      const x = s.x1 + c * len * grip;
      const y = s.y1 + n * len * grip;
      g.lineStyle(4, 0xe0a13c).lineBetween(x - n * 7, y + c * 7, x + n * 7, y - c * 7);
    }
  } else if (id === 'bow') {
    const mx = (s.x1 + s.x2) / 2;
    const my = (s.y1 + s.y2) / 2;
    g.lineStyle(4, 0xa8713d).beginPath().arc(mx - c * 12, my - n * 12, 20, ang - 1.1, ang + 1.1).strokePath();
    const tip = (k: number) => [mx - c * 12 + Math.cos(ang + k) * 20, my - n * 12 + Math.sin(ang + k) * 20] as const;
    const [ax, ay] = tip(-1.1);
    const [bx, by] = tip(1.1);
    const nx = mx - c * (3 + draw * 16);
    const ny = my - n * (3 + draw * 16);
    g.lineStyle(1.5, 0xf4ead7).lineBetween(ax, ay, nx, ny).lineBetween(bx, by, nx, ny);
    if (draw > 0) g.lineStyle(3, draw >= 1 ? 0xffe28a : 0xe8d9b5).lineBetween(nx, ny, nx + c * 32, ny + n * 32);
  } else {
    const size = { pistol: 0.7, shotgun: 1, rifle: 1.35 }[id];
    line(7, 0x4b3524, 0, 0.35);
    line(id === 'shotgun' ? 8 : 5, 0x8d959c, 0.3, size);
  }
}

/** Dark, with a paler stripe, like the ones that come out of the sky. */
function drawTentacle(g: Pen, s: Seg, time: number, hot = false) {
  const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  let [px, py] = [s.x1, s.y1];
  const n = 9;
  for (let k = 1; k <= n; k++) {
    const d = (len * k) / n;
    const off = Math.sin(k * 1.1 + time * 5) * 7 * Math.sin((k / n) * Math.PI);
    const x = s.x1 + Math.cos(ang) * d - Math.sin(ang) * off;
    const y = s.y1 + Math.sin(ang) * d + Math.cos(ang) * off;
    g.lineStyle(17 - k * 1.2, hot ? 0x7d3f8a : 0x2a1230).lineBetween(px, py, x, y).lineStyle(Math.max(2, 6 - k * 0.4), 0x9a55a8).lineBetween(px, py, x, y);
    [px, py] = [x, y];
  }
  g.fillStyle(0x2a1230).fillCircle(px, py, 6);
}

export function drawGadget(g: Pen, d: Gadget, time: number) {
  const { x, y } = d;
  if (d.kind === 'grenade') {
    const up = d.t < THROW.flight ? Math.sin((d.t / THROW.flight) * Math.PI) * 46 : 0;
    g.fillStyle(0x000000, 0.3).fillEllipse(x, y + 6, 16, 6).fillStyle(0x3f5a3a).fillCircle(x, y - up, 8).fillStyle(0x9aa39a).fillRect(x - 3, y - up - 12, 6, 5);
    if (Math.sin(d.t * 30) > 0) g.fillStyle(0xff4a3d).fillCircle(x, y - up, 3);
  } else if (d.kind === 'mine') {
    g.fillStyle(0x000000, 0.3).fillEllipse(x, y + 5, 30, 10).fillStyle(0x41463f).fillEllipse(x, y, 28, 19).fillStyle(0x666d62).fillEllipse(x, y - 2, 17, 10);
    if (Math.sin(time * 4) > 0.4) g.fillStyle(0xff4a3d).fillCircle(x, y - 3, 3);
  } else {
    g.fillStyle(0x000000, 0.25).fillEllipse(x, y + 4, 40, 14).lineStyle(4, 0x8a8f94).strokeEllipse(x, y, 36, 22);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; g.fillStyle(0xc9ced3).fillTriangle(x + Math.cos(a) * 18 - 3, y + Math.sin(a) * 11, x + Math.cos(a) * 18 + 3, y + Math.sin(a) * 11, x + Math.cos(a) * 11, y + Math.sin(a) * 6 - 3); }
    g.fillStyle(0x5a4632).fillCircle(x, y, 4);
  }
}

export function drawBoom(g: Pen, b: { x: number; y: number; r: number; t: number }) {
  const k = 1 - clamp(b.t / 0.4, 0, 1);
  g.fillStyle(0xff9a3d, k * 0.45).fillCircle(b.x, b.y, b.r * (1.05 - k * 0.35)).fillStyle(0xffe28a, k * 0.8).fillCircle(b.x, b.y, b.r * 0.6 * (1.1 - k * 0.4)).lineStyle(6 * k + 1, 0xffffff, k).strokeCircle(b.x, b.y, b.r * (1.1 - k * 0.4));
}

/** Shows who holds a base. */
export function drawBanner(g: Pen, x: number, y: number, color: number | null, time: number) {
  g.lineStyle(5, 0x4a3524).lineBetween(x, y, x, y - 92);
  const w = (k: number) => Math.sin(time * 3 + k) * 4;
  g.fillStyle(color ?? 0x5a5650).fillPoints([{ x, y: y - 90 }, { x: x + 28, y: y - 88 + w(0) }, { x: x + 56, y: y - 84 + w(1) }, { x: x + 44, y: y - 66 + w(1) }, { x: x + 54, y: y - 48 + w(2) }, { x: x + 28, y: y - 48 + w(1) }, { x, y: y - 50 }] as Phaser.Math.Vector2[], true);
}

/** The one with the beacon. */
export function drawMark(g: Pen, x: number, y: number, time: number) {
  const k = 0.5 + 0.5 * Math.sin(time * 4);
  g.lineStyle(3, 0xffd56b, 0.35 + k * 0.6).strokeCircle(x, y, 32 + k * 6);
  g.fillStyle(0xffd56b).fillTriangle(x - 9, y - 56 - k * 5, x + 9, y - 56 - k * 5, x, y - 42 - k * 5);
}

function drawCure(g: Pen, x: number, y: number) {
  g.fillStyle(0xdfe9ee).fillRect(x - 5, y - 14, 10, 6).fillStyle(0x6fcf7c).fillRoundedRect(x - 9, y - 9, 18, 20, 5);
  g.fillStyle(0xffffff).fillRect(x - 2, y - 5, 4, 12).fillRect(x - 6, y - 1, 12, 4);
}

function drawMedkit(g: Pen, x: number, y: number) {
  g.lineStyle(3, 0x8f2a22).strokeRoundedRect(x - 6, y - 14, 12, 8, 3);
  g.fillStyle(0xf2efe6).fillRoundedRect(x - 14, y - 10, 28, 20, 4).fillStyle(0xc8473a).fillRect(x - 2.5, y - 7, 5, 14).fillRect(x - 7, y - 2.5, 14, 5);
}

/** Anything that can lie on the ground. */
export function drawItem(g: Pen, item: LootId, x: number, y: number) {
  const box = (c: number, w: number, h: number, r = 3) => g.fillStyle(c).fillRoundedRect(x - w / 2, y - h / 2, w, h, r);
  if (item === 'cure') drawCure(g, x, y);
  else if (item === 'medkit') drawMedkit(g, x, y);
  else if (item === 'grenade' || item === 'mine' || item === 'beartrap') drawGadget(g, { kind: item, x, y, t: 9, zone: '', owner: null, by: 0, team: 0, vx: 0, vy: 0 }, 0);
  else if (item === 'propeller') { g.lineStyle(9, 0x9b7a4a).lineBetween(x - 24, y - 8, x + 24, y + 8).lineStyle(3, 0xd0ad74).lineBetween(x - 22, y - 9, x + 22, y + 5).fillStyle(0x4a4f55).fillCircle(x, y, 7); }
  else if (item === 'fuel') { box(0xc8473a, 26, 30, 3); box(0x8f2a22, 16, 12, 2); g.fillStyle(0x2b2b2b).fillRect(x + 3, y - 20, 7, 6); }
  else if (item === 'battery') { box(0x2d3238, 32, 22, 2); g.fillStyle(0xe0b93a).fillRect(x - 16, y - 5, 32, 6).fillStyle(0xc8473a).fillRect(x - 12, y - 15, 6, 5).fillStyle(0x7fb4d6).fillRect(x + 6, y - 15, 6, 5); }
  else if (item === 'beacon') { g.fillStyle(0x7fe0ff, 0.25).fillCircle(x, y, 24).fillStyle(0x3a424a).fillTriangle(x - 13, y + 12, x + 13, y + 12, x, y - 6).fillStyle(0x7fe0ff).fillCircle(x, y - 9, 7).fillStyle(0xffffff).fillCircle(x - 2, y - 11, 2.5); }
  else if (item === 'apple') g.fillStyle(0xc8473a).fillCircle(x, y, 9).fillStyle(0xe88a78).fillCircle(x - 3, y - 3, 3).lineStyle(3, 0x5a3d24).lineBetween(x, y - 8, x + 3, y - 14);
  else if (item === 'bread') { box(0xb87a3d, 28, 16, 7); for (const k of [-7, 0, 7]) g.lineStyle(2, 0xe8bd80).lineBetween(x + k - 2, y - 5, x + k + 2, y + 3); } else if (item === 'jerky') { box(0x7a3324, 26, 11, 3); g.lineStyle(2, 0xb0604a).lineBetween(x - 10, y - 2, x + 9, y + 2); } else if (item === 'beans') { box(0xa9b2b8, 17, 22, 3); g.fillStyle(0xc8473a).fillRect(x - 8, y - 5, 17, 11); } else if (item === 'soda') { box(0x3f8fd0, 14, 22, 3); g.fillStyle(0xffffff).fillRect(x - 7, y - 3, 14, 5).fillStyle(0xd8dde0).fillRect(x - 5, y - 12, 10, 3); } else if (item === 'canteen') { g.fillStyle(0x4f6b4a).fillCircle(x, y + 1, 11).fillStyle(0x89a583).fillCircle(x, y + 1, 6).fillStyle(0x2b2b2b).fillRect(x - 3, y - 14, 6, 6); } else if (item === 'torch') { g.lineStyle(5, 0x7a4e2a).lineBetween(x - 13, y + 8, x + 8, y - 5).fillStyle(0x3a332c).fillCircle(x + 11, y - 7, 6); } else if (item === 'key') { g.lineStyle(4, 0xffd56b).strokeCircle(x - 9, y, 6).lineBetween(x - 3, y, x + 14, y).lineBetween(x + 8, y, x + 8, y + 7).lineBetween(x + 14, y, x + 14, y + 7); } else drawWeapon(g, item, { x1: x - 16, y1: y, x2: x + 18, y2: y }, 0);
}

/** A page on the ground. It turns grey once you have read it. */
export function drawNote(g: Pen, x: number, y: number, read: boolean, time: number) {
  if (!read) g.fillStyle(0xffe9a8, 0.14 + 0.08 * Math.sin(time * 2.5)).fillCircle(x, y, 26);
  g.fillStyle(0x000000, 0.25).fillEllipse(x, y + 9, 26, 8).fillStyle(read ? 0x9a9284 : 0xefe3c4).fillPoints([{ x: x - 9, y: y - 11 }, { x: x + 8, y: y - 13 }, { x: x + 11, y: y + 9 }, { x: x - 7, y: y + 11 }] as Phaser.Math.Vector2[], true);
  for (let i = 0; i < 4; i++) g.lineStyle(1.5, 0x5a4c3a, 0.8).lineBetween(x - 5 + i * 0.5, y - 6 + i * 4, x + (i === 3 ? 1 : 6) + i * 0.5, y - 7 + i * 4);
}

export function drawSkull(g: Pen, x: number, y: number) {
  g.fillStyle(0x000000, 0.25).fillEllipse(x, y + 13, 26, 7).fillStyle(0xe8e2d2).fillCircle(x, y, 12).fillRoundedRect(x - 7, y + 6, 14, 9, 3);
  g.fillStyle(0x1a1512).fillCircle(x - 4.5, y + 1, 3.4).fillCircle(x + 4.5, y + 1, 3.4).fillTriangle(x, y + 5, x - 1.8, y + 8, x + 1.8, y + 8);
  for (const k of [-3.5, 0, 3.5]) g.lineStyle(1.2, 0x1a1512, 0.8).lineBetween(x + k, y + 10.5, x + k, y + 15);
}

/** Blood on somebody's clothes. More people's blood, more of it. */
export function drawBlood(g: Pen, f: { x: number; y: number }, amount: number) {
  for (let i = 0; i < Math.min(7, 2 + amount * 2); i++) g.fillStyle(0x8f1a16, 0.9).fillCircle(f.x - 9 + ((i * 11) % 19), f.y + 2 + ((i * 7) % 15), 2 + (i % 3));
}

export function drawFlame(g: Pen, x: number, y: number, time: number, size = 1) {
  const f = Math.sin(time * 13) * 2;
  g.fillStyle(0xffa63d, 0.18).fillCircle(x, y, 26 * size).fillStyle(0xe0752c).fillEllipse(x, y, 13 * size, (18 + f) * size).fillStyle(0xffd56b).fillEllipse(x, y + 2, 7 * size, (10 + f) * size);
}

/** A shot from the ship: a thin line that warns you, then the real thing. */
export function drawBlast(g: Pen, b: Blast, x: number, y: number, scale = 1) {
  const p = clamp(b.t / b.warn, 0, 1);
  if (p < 1) {
    g.lineStyle(2 * scale, 0xff4a3d, 0.35 + p * 0.5).strokeCircle(x, y, (170 - 85 * p) * scale).lineBetween(x, y - 1600, x, y);
    return;
  }
  const k = 1 - clamp((b.t - b.warn) / 0.5, 0, 1);
  for (const [w, c, a] of [[170, 0xff4a3d, 0.35], [110, 0xff9a70, 0.6], [55, 0xffffff, 1]]) g.lineStyle(w * scale * k + 1, c, a * k).lineBetween(x, y - 1600, x, y);
  g.fillStyle(0xffd0b0, k * 0.7).fillCircle(x, y, 150 * scale * (1.3 - k * 0.3));
}

export function drawShip(g: Pen, x: number, y: number, time: number) {
  const bob = Math.sin(time * 0.8) * 8;
  g.fillStyle(0x15171c, 0.95).fillEllipse(x, y + bob, 520, 120).fillStyle(0x2f353d).fillEllipse(x, y - 12 + bob, 440, 84).fillStyle(0x59636e).fillEllipse(x, y - 34 + bob, 180, 62);
  for (let i = -4; i <= 4; i++) g.fillStyle(0xff4a3d, 0.5 + 0.5 * Math.sin(time * 4 + i)).fillCircle(x + i * 52, y + 24 + bob - Math.abs(i) * 5, 7);
}

/** The weapon, swing arc, guard and stun stars. */
export function drawFighter(g: Pen, f: Fighter, time: number) {
  if (f.lowered && f.state === 'idle') {
    const w = weaponOf(f);
    if (w !== 'fists') drawWeapon(g, w, { x1: f.x + 15, y1: f.y + 2, x2: f.x + 21, y2: f.y + 31 }, 0);
    return;
  }
  const seg = weaponSeg(f);
  const phase = phaseOf(f);
  const a = attackOf(f);
  const beast = f.species === 'wolf' || f.species === 'direwolf';
  const arms = f.species === 'octopus';
  if (phase === 'active' && f.kind === 'slash' && a) {
    const p = clamp((f.t - a.windup) / a.active, 0, 1);
    g.fillStyle(0xffffff, 0.22).slice(f.x, f.y, a.range, f.facing - a.arc / 2, f.facing + a.arc * (p - 0.5), false).fillPath();
  }
  if (phase === 'windup' && a && isTold(f)) {
    // Shows where it is going to land, and fills up until it does.
    const p = clamp(f.t / a.windup, 0, 1);
    const half = f.kind === 'slash' ? a.arc / 2 : 0.13;
    const color = p > 0.75 ? 0xffffff : 0xff5a43;
    g.fillStyle(0xff5a43, 0.13).slice(f.x, f.y, a.range, f.facing - half, f.facing + half, false).fillPath();
    g.fillStyle(color, 0.28).slice(f.x, f.y, a.range * p, f.facing - half, f.facing + half, false).fillPath();
  }
  if (f.state === 'block') g.lineStyle(9, f.guardT <= parryWindow(f) && weaponOf(f) !== 'fists' ? 0xffe28a : 0x7fb4d6, 0.45).lineBetween(seg.x1, seg.y1, seg.x2, seg.y2);
  if (arms) { if (phase) drawTentacle(g, seg, time, phase === 'active'); } else if (!beast) drawWeapon(g, weaponOf(f), seg, f.state === 'draw' ? clamp(f.t / BOW.drawTime, 0, 1) : 0, phase === 'active');
  else if (phase === 'active') {
    // Teeth for a bite, claws for a scratch.
    for (const k of [-5, 0, 5]) g.lineStyle(3, 0xffffff).lineBetween(seg.x2 - Math.sin(f.facing) * k, seg.y2 + Math.cos(f.facing) * k, seg.x2 - Math.sin(f.facing) * k - Math.cos(f.facing) * 11, seg.y2 + Math.cos(f.facing) * k - Math.sin(f.facing) * 11);
  }
  if (f.state === 'stun' && f.stun === 'snared') drawGadget(g, { kind: 'beartrap', x: f.x, y: f.y + 14, t: 9, zone: '', owner: null, by: 0, team: 0, vx: 0, vy: 0 }, 0);
  if (f.state === 'stun' && f.stun !== 'hit' && f.stun !== 'rebound') {
    for (let i = 0; i < 3; i++) {
      const t = time * 6 + (i * Math.PI * 2) / 3;
      g.fillStyle(0xffe28a).fillCircle(f.x + Math.cos(t) * 15, f.y - 22 + Math.sin(t) * 5, 3);
    }
  }
}

/** Rings on the surface around somebody in water. */
export function drawRipples(g: Pen, f: Fighter, time: number) {
  if (!f.depth) return;
  const t = (time * 1.4 + f.id * 0.3) % 1;
  g.lineStyle(2, 0xffffff, 0.5 * (1 - t)).strokeEllipse(f.x, f.y + 8, 34 + t * 34, 18 + t * 20);
  if (f.depth === 2) g.fillStyle(0x1f5f86, 0.62).fillEllipse(f.x, f.y + 13, 42, 24);
}

/** Scraped into the ground with something sharp, by somebody who hoped that anybody would come. */
export function drawHelp(g: Pen, x: number, y: number) {
  const strokes = [[0, 0, 0, 30], [16, 0, 16, 30], [0, 15, 16, 14], [28, 0, 28, 30], [28, 0, 44, 1], [28, 15, 40, 14], [28, 30, 44, 29], [56, 0, 56, 30], [56, 30, 71, 29], [83, 0, 83, 30], [83, 0, 97, 2], [97, 2, 97, 14], [97, 14, 83, 16]];
  for (const [a, b, c, d] of strokes) {
    g.lineStyle(7, 0x1a120c, 0.55).lineBetween(x - 48 + a, y - 15 + b, x - 48 + c, y - 15 + d);
    g.lineStyle(3, 0xe9dcc0, 0.75).lineBetween(x - 47 + a, y - 16 + b, x - 47 + c, y - 16 + d);
  }
}

/** The ropes around somebody who can't go anywhere. */
export function drawRopes(g: Pen, x: number, y: number) {
  g.fillStyle(0x4a3120).fillRect(x - 5, y - 46, 10, 74);
  for (const k of [-8, 4, 16]) g.lineStyle(5, 0xb99a6b).lineBetween(x - 24, y + k, x + 24, y + k + 5);
}

export function drawEnemy(under: Pen, over: Pen, e: Awake, time: number) {
  const f = e.me;
  const { x, y, facing } = f;
  const c = Math.cos(facing);
  const s = Math.sin(facing);
  if (e.antlion) return drawAntlion(under, over, e);
  const person = f.species === 'contestant' || f.species === 'mastermind'; // the scene draws their picture
  if (person) {
    under.fillStyle(0x000000, 0.3).fillEllipse(x, y + 22, 40, 13);
    if (e.brain) drawFighter(over, f, time);
    aimLine(over, e);
    bars(over, f);
    return;
  }
  const hurt = f.state === 'stun' && f.stun === 'hit';
  const color = hurt ? 0xffffff : SKIN[f.species] ?? STYLE_COLORS[e.brain!.styleName];
  under.fillStyle(0x000000, 0.3).fillEllipse(x, y + 14, 34, 12);
  if (f.big) {
    under.lineStyle(4, 0xffd56b, 0.8).strokeCircle(x, y, RADIUS + 7);
    over.fillStyle(0xffd56b).fillPoints([[-12, 0], [-12, -11], [-6, -5], [0, -13], [6, -5], [12, -11], [12, 0]].map(([a, b]) => ({ x: x + a, y: y - 36 + b })) as Phaser.Math.Vector2[], true);
  }
  if (f.species === 'wolf' || f.species === 'direwolf') {
    const step = Math.hypot(f.vx, f.vy) > 10 ? Math.sin(time * 16) * 4 : 0;
    for (const [a, b] of [[9, 9], [9, -9], [-12, 9], [-12, -9]]) under.fillStyle(0x2f3338).fillCircle(x + c * (a + step) - s * b, y + s * (a + step) + c * b, 4);
    under.lineStyle(5, color).lineBetween(x - c * 14, y - s * 14, x - c * 27 - s * step, y - s * 27 + c * step);
    under.lineStyle(20, color).lineBetween(x - c * 11, y - s * 11, x + c * 7, y + s * 7);
    under.fillStyle(color).fillCircle(x - c * 11, y - s * 11, 10).fillCircle(x + c * 7, y + s * 7, 10).fillCircle(x + c * 16, y + s * 16, 9);
    for (const k of [-6, 6]) under.fillStyle(0x2f3338).fillCircle(x + c * 11 - s * k, y + s * 11 + c * k, 3.5).fillStyle(0xffd56b).fillCircle(x + c * 19 - s * k * 0.6, y + s * 19 + c * k * 0.6, 2);
  } else if (f.species === 'octopus') {
    for (let i = 0; i < 8; i++) {
      const a = facing + ((i + 0.5) / 8) * Math.PI * 2;
      const r = 34 + Math.sin(time * 3 + i * 1.7) * 6;
      drawTentacle(under, { x1: x + Math.cos(a) * 9, y1: y + Math.sin(a) * 9, x2: x + Math.cos(a + 0.25) * r, y2: y + Math.sin(a + 0.25) * r }, time + i);
    }
    under.fillStyle(hurt ? 0xffffff : 0x2a1230).fillCircle(x, y, RADIUS + 3).fillStyle(color).fillCircle(x - c * 3, y - s * 3, RADIUS - 4);
    for (const k of [-0.5, 0.5]) under.fillStyle(0xffe28a).fillCircle(x + Math.cos(facing + k) * 11, y + Math.sin(facing + k) * 11, 4.2).fillStyle(0x14110f).fillRect(x + Math.cos(facing + k) * 11 - 3, y + Math.sin(facing + k) * 11 - 1, 6, 2);
  } else if (f.species === 'crow') {
    // A long skirt that drags behind, a pale scarred back, and the black head with its beak.
    const sway = Math.sin(time * 5) * 4;
    under.fillStyle(0x000000, 0.3).fillEllipse(x, y + 18, 52, 18);
    under.fillStyle(0x4b4a4c).fillTriangle(x - s * 17 - c * 4, y + c * 17 - s * 4, x + s * 17 - c * 4, y - c * 17 - s * 4, x - c * 42 - s * sway, y - s * 42 + c * sway);
    under.fillStyle(hurt ? 0xffffff : 0xd9d2c4).fillEllipse(x, y, 40, 40).lineStyle(2, 0x120e0c).strokeEllipse(x, y, 40, 40);
    for (const k of [-9, 0, 8]) under.lineStyle(2, 0x9c6a5e).lineBetween(x - c * 13 - s * k, y - s * 13 + c * k, x - c * 4 - s * (k + 5), y - s * 4 + c * (k + 5));
    over.fillStyle(0x0c0c0f).fillCircle(x + c * 6, y + s * 6, 12).fillTriangle(x + c * 10 - s * 8, y + s * 10 + c * 8, x + c * 10 + s * 8, y + s * 10 - c * 8, x + c * 42, y + s * 42);
    for (const k of [-0.7, 0.7]) over.fillStyle(0xe8e2d0).fillCircle(x + c * 6 + Math.cos(facing + k) * 9, y + s * 6 + Math.sin(facing + k) * 9, 2.4);
  } else {
    under.fillStyle(color).fillCircle(x, y, RADIUS).lineStyle(2, 0x120e0c).strokeCircle(x, y, RADIUS);
    if (f.species === 'zombie' || f.species === 'mummy') {
      for (const k of [-10, 10]) under.lineStyle(6, color).lineBetween(x - s * k, y + c * k, x + c * 21 - s * k * 0.8, y + s * 21 + c * k * 0.8);
      if (f.species === 'mummy') for (const k of [-8, 0, 8]) under.lineStyle(2, 0x9a8a62).lineBetween(x - 13, y + k - 3, x + 13, y + k + 3);
      else under.fillStyle(0x6b2a24).fillCircle(x - c * 5 + s * 5, y - s * 5 - c * 5, 4);
    }
    if (f.species === 'knight') under.lineStyle(4, 0xa7b0b8).strokeCircle(x, y, RADIUS - 5).lineStyle(4, 0x120e0c).lineBetween(x + c * 9 - s * 8, y + s * 9 + c * 8, x + c * 9 + s * 8, y + s * 9 - c * 8);
    if (f.species === 'modern') under.lineStyle(4, 0x2d3238).beginPath().arc(x, y, RADIUS - 3, facing + 2, facing - 2).strokePath();
    for (const k of [-0.45, 0.45]) under.fillStyle(f.species === 'knight' ? 0xff5a43 : 0xfff4d6).fillCircle(x + Math.cos(facing + k) * 9, y + Math.sin(facing + k) * 9, 3.2);
  }
  drawRipples(under, f, time);
  drawFighter(over, f, time);
  bars(over, f);
  aimLine(over, e);
}

/** Somebody is about to shoot along this line. */
function aimLine(g: Pen, { me: f, brain }: Awake) {
  const w = weaponOf(f);
  if (!brain || brain.aiming === null || f.state === 'dead' || !isGun(w)) return;
  g.lineStyle(1.5, 0xff5a43, 0.6).lineBetween(f.x, f.y, f.x + Math.cos(brain.aiming) * GUNS[w].range, f.y + Math.sin(brain.aiming) * GUNS[w].range);
}

function bars(g: Pen, f: Fighter) {
  if (f.hp < f.maxHp) g.fillStyle(0x000000, 0.6).fillRect(f.x - 20, f.y - 29, 40, 5).fillStyle(0xc8473a).fillRect(f.x - 20, f.y - 29, 40 * (f.hp / f.maxHp), 5);
  if (f.meter > 0) g.fillStyle(0x7fb4d6).fillRect(f.x - 20, f.y - 23, 40 * Math.min(1, f.meter / METER_MAX), 3);
}

function drawAntlion(under: Pen, over: Pen, e: Awake) {
  const f = e.me;
  const up = e.antlion!.up;
  if (up <= 0) return;
  const c = Math.cos(f.facing);
  const s = Math.sin(f.facing);
  const k = 0.4 + up * 0.6;
  under.fillStyle(0x8a6d36).fillEllipse(f.x, f.y + 6, 60 * k, 36 * k);
  under.fillStyle(f.state === 'stun' ? 0xffffff : 0x8a4a2c).fillCircle(f.x, f.y, 20 * k).fillStyle(0xb5693f).fillCircle(f.x + c * 8 * k, f.y + s * 8 * k, 13 * k);
  for (const j of [-0.5, 0.5]) {
    over.lineStyle(5 * k, 0x3a1f12).lineBetween(f.x + Math.cos(f.facing + j) * 16 * k, f.y + Math.sin(f.facing + j) * 16 * k, f.x + Math.cos(f.facing + j * 0.4) * 33 * k, f.y + Math.sin(f.facing + j * 0.4) * 33 * k);
    over.fillStyle(0xffd56b).fillCircle(f.x + Math.cos(f.facing + j * 1.5) * 12 * k, f.y + Math.sin(f.facing + j * 1.5) * 12 * k, 3 * k);
  }
  bars(over, f);
}

export function drawArrow(g: Pen, a: Arrow) {
  if (a.spit) {
    g.fillStyle(0x9fbf3f).fillCircle(a.x, a.y, 8).fillStyle(0xdff08a).fillCircle(a.x - 2, a.y - 2, 3);
    return;
  }
  const ang = Math.atan2(a.vy, a.vx);
  g.lineStyle(3, 0xe8d9b5).lineBetween(a.x - Math.cos(ang) * 22, a.y - Math.sin(ang) * 22, a.x, a.y);
}

/** Shadows go under everybody; tentacles come down over everybody. */
export function drawHazards(under: Pen, over: Pen, h: Hazards, time: number) {
  if (h.shadow) {
    const { x, y, level } = h.shadow;
    const alpha = 0.12 + level * 0.75;
    under.fillStyle(0x04131d, alpha * 0.6).fillEllipse(x, y, 160 + level * 90, 110 + level * 60);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.sin(time * 0.6 + i) * 0.25;
      let [px, py] = [x, y];
      for (let k = 1; k <= 6; k++) {
        const bend = a + Math.sin(time * 1.7 + i * 2 + k * 0.8) * 0.12 * k;
        const nx = x + Math.cos(bend) * k * (18 + level * 15);
        const ny = y + Math.sin(bend) * k * (13 + level * 11);
        under.lineStyle((22 - k * 3) * (0.5 + level * 0.5), 0x04131d, alpha).lineBetween(px, py, nx, ny);
        [px, py] = [nx, ny];
      }
    }
  }
  for (const s of h.strikes) {
    const p = clamp(s.t / s.warn, 0, 1);
    under.fillStyle(0x000000, 0.15 + p * 0.45).fillEllipse(s.x, s.y, s.r * 2 * (0.4 + p * 0.6), s.r * 1.5 * (0.4 + p * 0.6));
    const fall = clamp((s.t - s.warn + 0.16) / 0.16, 0, 1) * (1 - clamp((s.t - s.warn - 0.25) / 0.35, 0, 1));
    if (fall <= 0) continue;
    const top = s.y - 1000;
    if (s.kind === 'icicle') {
      const y = s.y - (1 - clamp((s.t - s.warn + 0.16) / 0.16, 0, 1)) * 500;
      over.fillStyle(0xbfe6f5, fall).fillTriangle(s.x - 13, y - 64, s.x + 13, y - 64, s.x, y);
    } else {
      let [px, py] = [s.x + Math.sin(time) * 60, top];
      const tip = top + (s.y - top) * fall;
      for (let k = 1; k <= 12; k++) {
        const ny = top + ((tip - top) * k) / 12;
        const nx = s.x + Math.sin(k * 0.8 + time * 3) * 26 * (1 - k / 12);
        over.lineStyle(52 - k * 2.2, 0x2a1230).lineBetween(px, py, nx, ny).lineStyle(20 - k, 0x57305f).lineBetween(px + 8, py, nx + 8, ny);
        [px, py] = [nx, ny];
      }
      over.fillStyle(0x2a1230).fillCircle(px, py, 27);
    }
  }
}

/** Lures hang in the dark. Drawn above the darkness, because they are the only light there is. */
export function drawAnglers(g: Pen, h: Hazards, target: { x: number; y: number }, time: number) {
  h.anglers.forEach((a, i) => {
    const k = a.lunge === null ? 0 : clamp(a.lunge / 0.16, 0, 1);
    const x = a.x + (target.x - a.x) * k + Math.sin(time * 1.3 + i) * 3;
    const y = a.y + (target.y - a.y) * k + Math.sin(time * 1.9 + i * 2) * 4;
    g.lineStyle(2, 0x5a5a48, 0.5).lineBetween(x, y - 26, x, y - 6);
    for (const [r, alpha] of [[34, 0.05], [20, 0.12], [11, 0.3]]) g.fillStyle(0xffe9a0, alpha).fillCircle(x, y, r);
    g.fillStyle(0xfff6d0).fillCircle(x, y, 5);
    if (k > 0) {
      g.fillStyle(0x1a1416).fillCircle(x, y + 30, 30 + k * 60);
      for (let t = -4; t <= 4; t++) g.fillStyle(0xf4ead7).fillTriangle(x + t * 12 - 6, y + 14, x + t * 12 + 6, y + 14, x + t * 12, y + 40);
    }
  });
}
