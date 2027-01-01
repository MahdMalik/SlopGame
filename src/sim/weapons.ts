// All combat tuning lives here. Times are seconds, distances are pixels from the body centre.
type MeleeId = 'fists' | 'dagger' | 'sword' | 'spear' | 'tentacle' | 'thorn';
type GunId = 'pistol' | 'shotgun' | 'rifle';
export type WeaponId = MeleeId | 'bow' | GunId;
export type AttackKind = 'thrust' | 'slash';

export interface MeleeAttack {
  windup: number;
  active: number;
  recover: number;
  range: number;
  arc: number;
  damage: number;
  knockback: number;
}

interface Gun {
  damage: number;
  pellets: number;
  spread: number;
  range: number;
  ammo: number;
  cooldown: number;
}

export const MELEE: Record<MeleeId, Record<AttackKind, MeleeAttack>> = {
  // As quick as the dagger, but shorter and weaker. Fists can't parry, and blocking with them costs chip damage.
  fists: {
    thrust: { windup: 0.07, active: 0.06, recover: 0.09, range: 52, arc: 0, damage: 9, knockback: 170 },
    slash: { windup: 0.09, active: 0.08, recover: 0.1, range: 44, arc: 1.7, damage: 7, knockback: 140 },
  },
  dagger: {
    thrust: { windup: 0.07, active: 0.06, recover: 0.09, range: 60, arc: 0, damage: 15, knockback: 200 },
    slash: { windup: 0.09, active: 0.08, recover: 0.1, range: 50, arc: 1.9, damage: 12, knockback: 160 },
  },
  sword: {
    thrust: { windup: 0.15, active: 0.09, recover: 0.2, range: 90, arc: 0, damage: 19, knockback: 270 },
    slash: { windup: 0.17, active: 0.12, recover: 0.21, range: 74, arc: 2.1, damage: 26, knockback: 330 },
  },
  spear: {
    thrust: { windup: 0.2, active: 0.1, recover: 0.26, range: 124, arc: 0, damage: 22, knockback: 330 },
    slash: { windup: 0.23, active: 0.14, recover: 0.27, range: 100, arc: 2, damage: 9, knockback: 240 },
  },
  // Only for what grew them. The thrust grabs whoever it touches (see GRASP), the slash swats them away.
  tentacle: {
    thrust: { windup: 0.42, active: 0.16, recover: 0.5, range: 185, arc: 0, damage: 5, knockback: 0 },
    slash: { windup: 0.26, active: 0.16, recover: 0.34, range: 96, arc: 2.4, damage: 13, knockback: 380 },
  },
  // The Crow Mauler's arm.
  thorn: {
    thrust: { windup: 0.24, active: 0.12, recover: 0.26, range: 128, arc: 0, damage: 24, knockback: 300 },
    slash: { windup: 0.26, active: 0.16, recover: 0.28, range: 104, arc: 2.7, damage: 28, knockback: 420 },
  },
};

/** Being pulled in by a tentacle. Hurting whatever holds you lets you go. */
export const GRASP = { pull: 390, near: 46, time: 0.95, bite: 22 };

/** Things you throw or leave on the ground. */
export type GearId = 'grenade' | 'mine' | 'beartrap';
export const GEAR_IDS: GearId[] = ['grenade', 'mine', 'beartrap'];
export const GEAR_NAMES: Record<GearId, string> = { grenade: 'grenade', mine: 'mine', beartrap: 'bear trap' };
export const THROW = { range: 400, flight: 0.6, fuse: 1.35 };
export const BLASTS = { grenade: { r: 135, damage: 80 }, mine: { r: 105, damage: 70 } };
export const TRAP = { damage: 24, arm: 0.7 };

/**
 * Attacks that could reach the player announce themselves: this is the shortest wind-up they get, so there is time to
 * block, parry or step away. Fists and daggers stay quick, except during and right after a dash, which always gets the long one.
 */
export const TELL = { quick: 0.2, full: 0.45 };
export const windupOf = (w: MeleeId, kind: AttackKind, told: boolean, dashed = false) =>
  Math.max(MELEE[w][kind].windup, told ? (dashed || (w !== 'fists' && w !== 'dagger') ? TELL.full : TELL.quick) : 0);

export const CHIP = 0.3; // share of the damage that gets through a bare-handed block

export const BOW = { drawTime: 0.55, damage: 20, speed: 640, knockback: 170, life: 1.6 };

/** What ant lions shoot. Slow enough to dodge. */
export const SPIT = { damage: 12, speed: 340, life: 1.8 };

export const GUNS: Record<GunId, Gun> = {
  pistol: { damage: 30, pellets: 1, spread: 0, range: 900, ammo: 6, cooldown: 0.4 },
  shotgun: { damage: 11, pellets: 5, spread: 0.32, range: 280, ammo: 3, cooldown: 0.9 },
  rifle: { damage: 55, pellets: 1, spread: 0, range: 1400, ammo: 3, cooldown: 1.1 },
};

/** Everything that can lie on the ground. Fists can't. */
export const ALL_WEAPONS: WeaponId[] = ['dagger', 'sword', 'spear', 'bow', 'pistol', 'shotgun', 'rifle'];

export const isMelee = (w: WeaponId): w is MeleeId => w in MELEE;
export const isGun = (w: WeaponId): w is GunId => w in GUNS;
export const totalTime = (a: MeleeAttack) => a.windup + a.active + a.recover;
