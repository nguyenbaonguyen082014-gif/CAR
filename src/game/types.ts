export type ZoneId = 'freeway' | 'baseplate' | 'city' | 'airport' | 'desert';

export type PlayMode = 'foot' | 'car' | 'aircraft';

export type WeaponId =
  | 'fist'
  | 'pistol'
  | 'rpg'
  | 'shotgun'
  | 'grenade'
  | 'sniper'
  | 'assault_rifle'
  | 'laser_gun'
  | 'flamethrower';

export type UtilityId =
  | 'speed_surge'
  | 'medkit'
  | 'jump_pack'
  | 'shield_dome'
  | 'emp_blast'
  | 'target_flare'
  | 'grappling_hook';

export type AircraftStyle =
  | 'raptor'
  | 'striker'
  | 'stealth'
  | 'viper'
  | 'prop'
  | 'blackbird'
  | 'cargo'
  | 'delta'
  | 'heli_rescue'
  | 'heli_apache'
  | 'heli_blackhawk'
  | 'heli_executive'
  | 'heli_chinook';

export type CarStyle =
  | 'sedan'
  | 'muscle'
  | 'supercar'
  | 'track'
  | 'dragster'
  | 'wedge'
  | 'rocket'
  | 'warp';

export type CharacterAccessory =
  | 'visor'
  | 'crown'
  | 'cape'
  | 'horns'
  | 'wings'
  | 'backpack'
  | 'hat_cowboy'
  | 'hat_police'
  | 'hat_wizard'
  | 'scarf'
  | 'halo'
  | 'fins'
  | 'tank'
  | 'helmet_pilot'
  | 'antenna'
  | 'shoulder_pads';

export interface ZoneDef {
  id: ZoneId;
  name: string;
  subtitle: string;
  spawn: [number, number, number];
  yaw: number;
  accent: string;
}

export interface CharacterDef {
  id: string;
  name: string;
  role: string;
  skin: number;
  primary: number;
  secondary: number;
  accent: number;
  hair: number;
  heightScale: number;
  buildScale: number;
  accessory: CharacterAccessory;
  glow?: number;
}

export interface CarDef {
  id: string;
  name: string;
  topSpeedMph: number;
  accel: number;
  handling: number;
  primary: number;
  secondary: number;
  accent: number;
  style: CarStyle;
  tierLabel: string;
}

export interface AircraftDef {
  id: string;
  name: string;
  kind?: 'plane' | 'helicopter';
  style: AircraftStyle;
  topSpeedMph: number;
  takeoffSpeedMph: number;
  color: number;
  accent: number;
  spawnOffset: [number, number, number];
  yaw: number;
}

export interface WeaponDef {
  slot: number;
  id: WeaponId;
  name: string;
  shortName: string;
  fireRate: number;
  damage: number;
  color: string;
  hex: number;
  auto: boolean;
}

export interface UtilityDef {
  id: UtilityId;
  name: string;
  shortName: string;
  cooldown: number;
  color: string;
  description: string;
}

export interface HudSnapshot {
  started: boolean;
  mode: PlayMode;
  zone: ZoneId;
  speedMph: number;
  maxSpeedMph: number;
  altitudeFt: number;
  headingDeg: number;
  hp: number;
  maxHp: number;
  shieldActive: boolean;
  boostActive: boolean;
  score: number;
  targetsDestroyed: number;
  targetsTotal: number;
  activeWeaponSlot: number;
  activeUtilityIndex: number;
  utilityCooldowns: number[];
  selectedCharacterIndex: number;
  selectedCarIndex: number;
  selectedAircraftIndex: number;
  nearbyInteractPrompt: string | null;
  hitMarkerTimer: number;
  bombCooldown: number;
  missileCooldown: number;
  clusterCooldown: number;
  napalmCooldown: number;
  rocketCooldown: number;
  laserCooldown: number;
  aircraftGrounded: boolean;
  aircraftTakeoffMph: number;
  aircraftIsHelicopter: boolean;
  parachuting: boolean;
  freefalling: boolean;
  isSprinting: boolean;
  isAiming: boolean;
  firstPerson: boolean;
  damageFlash: number;
  killFeed: string | null;
  muted: boolean;
  ammoNote: string;
}

export type DrawerTab = 'none' | 'characters' | 'cars' | 'aircraft' | 'zones';
