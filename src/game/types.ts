export type ZoneId =
  | 'freeway'
  | 'baseplate'
  | 'city'
  | 'airport'
  | 'desert'
  | 'glacier'
  | 'volcano'
  | 'jungle'
  | 'cyber'
  | 'amusement';

export type MultiplayerMode =
  | 'foa'
  | 'battle_royale'
  | 'last_man_standing'
  | 'sniper_wars'
  | 'prop_hunt'
  | 'infection';

export type PropDisguiseKind = 'crate' | 'barrel' | 'rock' | 'tree' | 'cone' | 'car_prop';

export type AmusementRideId = 'ferris' | 'kiddie' | 'coaster' | 'mega' | 'skytower';

export interface RideSyncItem {
  state: 'idle' | 'running';
  startedAt: number;
  isNpcRun: boolean;
  riders: string[];
}

export type RideSyncMap = Record<AmusementRideId, RideSyncItem>;

export interface AuthUser {
  id: string;
  username: string;
  token: string;
}

export interface TeamMemberInfo {
  id: string;
  username: string;
  wantedStars: number;
  alive: boolean;
}

export interface TeamInfo {
  id: string;
  name: string;
  leaderId: string;
  members: TeamMemberInfo[];
}

export interface TeamInvite {
  teamId: string;
  teamName: string;
  fromId: string;
  fromUsername: string;
}

export interface TeammateAttackAlert {
  id: string;
  victimId: string;
  victimName: string;
  attackerName: string;
  createdAt: number;
}

export interface RemotePlayerView {
  id: string;
  username: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  mode: PlayMode;
  role: 'fighter' | 'hunter' | 'prop' | 'survivor' | 'infected';
  propKind: PropDisguiseKind;
  isDisguised?: boolean;
  kills: number;
  deaths: number;
  color: string;
  wantedStars: number;
  teamId: string | null;
  teamName: string | null;
  vehicleKind: 'car' | 'bike' | 'boat' | 'aircraft' | null;
  vehicleIndex: number;
  vehicleYaw: number;
  vehiclePitch: number;
  vehicleRoll: number;
  vehicleSpeedMph: number;
  ridingWithId: string | null;
  rideId?: AmusementRideId | null;
  pvpLockSec?: number;
  stunSec?: number;
}

export interface MultiplayerSnapshot {
  connected: boolean;
  inMatch: boolean;
  mode: MultiplayerMode;
  roomId: string;
  status: 'lobby' | 'active' | 'ended';
  roundTimer: number;
  winner: string | null;
  stormX: number;
  stormZ: number;
  stormRadius: number;
  myRole: 'fighter' | 'hunter' | 'prop' | 'survivor' | 'infected';
  myPropKind: PropDisguiseKind;
  myPropDisguised?: boolean;
  propHuntPhase?: 'hiding' | 'searching';
  infectedCount?: number;
  survivorCount?: number;
  myId: string | null;
  myTeam: TeamInfo | null;
  pendingInvite: TeamInvite | null;
  attackAlerts: TeammateAttackAlert[];
  pvpLockUntil: number;
  ridingWithId: string | null;
  ridingDriverName: string | null;
  ridingVehicleName: string | null;
  players: RemotePlayerView[];
  counts: Record<string, number>;
}

export type PlayMode = 'foot' | 'car' | 'bike' | 'boat' | 'aircraft';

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

export type BikeStyle =
  | 'sport'
  | 'superbike'
  | 'cafe'
  | 'cyber'
  | 'dirt'
  | 'cruiser'
  | 'drag'
  | 'tron'
  | 'rocket';

export type BoatStyle =
  | 'speedcraft'
  | 'catamaran'
  | 'hydrofoil'
  | 'offshore'
  | 'turbine';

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

export interface BikeDef {
  id: string;
  name: string;
  topSpeedMph: number;
  accel: number;
  handling: number;
  primary: number;
  secondary: number;
  accent: number;
  style: BikeStyle;
  tierLabel: string;
}

export interface BoatDef {
  id: string;
  name: string;
  topSpeedMph: number;
  accel: number;
  handling: number;
  primary: number;
  secondary: number;
  accent: number;
  style: BoatStyle;
  tierLabel: string;
  spawnPos: [number, number];
  yaw: number;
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
  selectedBikeIndex: number;
  selectedBoatIndex: number;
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
  inWater: boolean;
  damageFlash: number;
  killFeed: string | null;
  muted: boolean;
  dead: boolean;
  deathCause: string | null;
  deathLocation: string;
  deathAnimTimer: number;
  deathAnimDuration: number;
  ammoNote: string;
  wantedStars: number;
  wantedKills: number;
  wantedDecayTimer: number;
  playerX: number;
  playerZ: number;
  minimapCops: MinimapBlip[];
  inLobby: boolean;
  lobbyMode: MultiplayerMode | null;
  spectating: boolean;
  spectateTargetName: string | null;
  vehiclesEnabled: boolean;
  infectionRole?: 'survivor' | 'infected' | null;
  infectionStunSec?: number;
}

export type PoliceUnitKind = 'car' | 'boat' | 'heli' | 'jet';

export interface MinimapBlip {
  x: number;
  z: number;
  kind: PoliceUnitKind;
}

export type DrawerTab = 'none' | 'characters' | 'cars' | 'bikes' | 'boats' | 'aircraft' | 'zones';
