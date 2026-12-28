// All combat tuning lives here. Times are seconds, distances are pixels from the body centre.
export type MeleeId = 'dagger' | 'sword' | 'spear';
export type GunId = 'pistol' | 'shotgun' | 'rifle';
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

export interface Gun {
  damage: number;
  pellets: number;
  spread: number;
  range: number;
  ammo: number;
  cooldown: number;
}

export const MELEE: Record<MeleeId, Record<AttackKind, MeleeAttack>> = {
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
};

export const BOW = { drawTime: 0.55, damage: 20, speed: 640, knockback: 170, life: 1.6 };

export const GUNS: Record<GunId, Gun> = {
  pistol: { damage: 30, pellets: 1, spread: 0, range: 900, ammo: 6, cooldown: 0.4 },
  shotgun: { damage: 11, pellets: 5, spread: 0.32, range: 280, ammo: 3, cooldown: 0.9 },
  rifle: { damage: 55, pellets: 1, spread: 0, range: 1400, ammo: 3, cooldown: 1.1 },
};

export const ALL_WEAPONS: WeaponId[] = ['dagger', 'sword', 'spear', 'bow', 'pistol', 'shotgun', 'rifle'];

export const isMelee = (w: WeaponId): w is MeleeId => w in MELEE;
export const isGun = (w: WeaponId): w is GunId => w in GUNS;
export const totalTime = (a: MeleeAttack) => a.windup + a.active + a.recover;
