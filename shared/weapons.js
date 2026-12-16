// Shared weapon definitions — used by both server (authoritative) and client (HUD/sprites).
export const WEAPONS = {
  machete: {
    id: 'machete', slot: 1, name: 'Rusty Machete', short: 'MACHETE',
    dmg: 38, pellets: 1, fireRate: 2.2, auto: true, speed: 0, range: 78,
    spread: 0, ammo: Infinity, perPickup: Infinity, maxReserve: Infinity,
    knock: 420, melee: true, arc: 1.25,
    tracer: '#d9c9a3', desc: 'Default blade. Silent, deadly up close.',
  },
  blowgun: {
    id: 'blowgun', slot: 2, name: 'Poison Blowgun', short: 'BLOWGUN',
    dmg: 8, pellets: 1, fireRate: 6, auto: true, speed: 920, range: 640,
    spread: 0.02, ammo: 90, perPickup: 90, maxReserve: 270,
    knock: 40, tracer: '#9fe870', desc: 'Rapid quiet darts. Great harass.',
  },
  flintlock: {
    id: 'flintlock', slot: 3, name: 'Flintlock Pistol', short: 'FLINTLOCK',
    dmg: 36, pellets: 1, fireRate: 1.5, auto: false, speed: 1450, range: 980,
    spread: 0.008, ammo: 16, perPickup: 16, maxReserve: 48,
    knock: 260, tracer: '#ffd28a', desc: 'Heavy slug. Accurate at range.',
  },
  blunderbuss: {
    id: 'blunderbuss', slot: 4, name: 'Blunderbuss', short: 'BLUNDERBUSS',
    dmg: 9, pellets: 7, fireRate: 0.95, auto: false, speed: 980, range: 430,
    spread: 0.17, ammo: 22, perPickup: 22, maxReserve: 66,
    knock: 180, tracer: '#ffb26b', falloff: 0.35, desc: '7 pellets. Deletes people indoors.',
  },
  crossbow: {
    id: 'crossbow', slot: 5, name: 'Serpent Crossbow', short: 'CROSSBOW',
    dmg: 60, pellets: 1, fireRate: 0.8, auto: false, speed: 1320, range: 1150,
    spread: 0.003, ammo: 12, perPickup: 12, maxReserve: 36,
    knock: 320, pierce: true, tracer: '#7ee0ff', desc: 'Piercing bolt. Lines up kills.',
  },
  smg: {
    id: 'smg', slot: 6, name: 'Golden SMG', short: 'GOLDEN SMG',
    dmg: 9, pellets: 1, fireRate: 10, auto: true, speed: 1250, range: 740,
    spread: 0.07, ammo: 110, perPickup: 110, maxReserve: 330,
    knock: 70, tracer: '#ffe066', falloff: 0.55, desc: 'Spray & pray. Melts up close.',
  },
  sunrifle: {
    id: 'sunrifle', slot: 7, name: 'Sunfire Rifle', short: 'SUNFIRE',
    dmg: 30, pellets: 1, fireRate: 2.6, auto: true, speed: 960, range: 920,
    spread: 0.012, ammo: 20, perPickup: 20, maxReserve: 40,
    knock: 300, explosive: true, splash: 118, splashDmg: 52,
    tracer: '#ff9d3c', desc: 'Explosive sunshots. Temple prize.',
  },
};

export const WEAPON_ORDER = ['machete','blowgun','flintlock','blunderbuss','crossbow','smg','sunrifle'];
export const weaponBySlot = (n) => WEAPONS[WEAPON_ORDER[n - 1]];
