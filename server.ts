import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import express, { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

type PlayMode = 'foot' | 'car' | 'bike' | 'boat' | 'aircraft';
type MultiplayerMode = 'foa' | 'battle_royale' | 'last_man_standing' | 'sniper_wars' | 'prop_hunt' | 'infection';
type PropDisguiseKind = 'crate' | 'barrel' | 'rock' | 'tree' | 'cone' | 'car_prop';
type AmusementRideId = 'ferris' | 'kiddie' | 'coaster' | 'mega' | 'skytower';

const RIDE_IDS: AmusementRideId[] = ['ferris', 'kiddie', 'coaster', 'mega', 'skytower'];
const VALID_RIDES = new Set<AmusementRideId>(RIDE_IDS);
const RIDE_DURATIONS_MS: Record<AmusementRideId, number> = {
  ferris: 21000,
  kiddie: 32000,
  coaster: 28000,
  mega: 20000,
  skytower: 12000,
};
const RIDE_MAX_SEATS: Record<AmusementRideId, number> = {
  ferris: 12,
  kiddie: 12,
  coaster: 12,
  mega: 12,
  skytower: 8,
};
const RIDE_IDLE_NPC_MS = 120000;

interface RideServerState {
  state: 'idle' | 'running';
  startedAt: number;
  lastIdleAt: number;
  isNpcRun: boolean;
  riders: string[];
}

function createInitialRides(now = Date.now()): Record<AmusementRideId, RideServerState> {
  return {
    ferris: { state: 'idle', startedAt: 0, lastIdleAt: now, isNpcRun: false, riders: [] },
    kiddie: { state: 'idle', startedAt: 0, lastIdleAt: now, isNpcRun: false, riders: [] },
    coaster: { state: 'idle', startedAt: 0, lastIdleAt: now, isNpcRun: false, riders: [] },
    mega: { state: 'idle', startedAt: 0, lastIdleAt: now, isNpcRun: false, riders: [] },
    skytower: { state: 'idle', startedAt: 0, lastIdleAt: now, isNpcRun: false, riders: [] },
  };
}

function isRideAtBottomServer(id: AmusementRideId, ride: RideServerState, now: number): boolean {
  if (ride.state === 'idle') return true;
  const elapsedSec = Math.max(0, (now - ride.startedAt) / 1000);
  if (id === 'ferris') return elapsedSec <= 2.2 || elapsedSec >= 18.8;
  if (id === 'kiddie') return elapsedSec <= 2.4 || elapsedSec >= 29.6;
  if (id === 'coaster') return elapsedSec <= 1.8 || elapsedSec >= 26.2;
  if (id === 'mega') return elapsedSec <= 1.4 || elapsedSec >= 18.6;
  return elapsedSec <= 1.2 || elapsedSec >= 9.6;
}

const VALID_MODES = new Set<MultiplayerMode>([
  'foa',
  'battle_royale',
  'last_man_standing',
  'sniper_wars',
  'prop_hunt',
  'infection',
]);
const VALID_PROPS = new Set<PropDisguiseKind>(['crate', 'barrel', 'rock', 'tree', 'cone', 'car_prop']);
const PROP_LIST: PropDisguiseKind[] = ['crate', 'barrel', 'rock', 'tree', 'cone', 'car_prop'];
const PLAYER_COLORS = ['#38bdf8', '#f59e0b', '#10b981', '#f43f5e', '#a855f7', '#06b6d4', '#fb923c', '#84cc16'];
const USERNAME_RE = /^[a-zA-Z0-9_-]{3,20}$/;

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_PUBLISHABLE_KEY = (
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

const supabaseServer: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

interface SessionInfo {
  userId: string;
  username: string;
}

const TEAM_CREATE_COST = 100000;
const MIN_LOBBY_PLAYERS = 3;
const PROP_HUNT_HIDE_SEC = 120;
const PROP_HUNT_SEARCH_SEC = 300;

// Off-map lobby room spawn positions (must match LOBBY_ROOMS in src/game/data.ts)
const LOBBY_SPAWNS: Record<MultiplayerMode, { x: number; y: number; z: number }> = {
  battle_royale: { x: 15500, y: 320, z: 15508 },
  last_man_standing: { x: -15500, y: 320, z: 15508 },
  sniper_wars: { x: 15500, y: 320, z: -15492 },
  prop_hunt: { x: -15500, y: 320, z: -15492 },
  infection: { x: 0, y: 320, z: 16508 },
  foa: { x: 0, y: 320, z: -16492 },
};

// Widely separated spawn points across the 9 islands so players never die off-spawn in non-FFA modes
const MATCH_SPAWNS: Array<{ zone: string; x: number; z: number }> = [
  { zone: 'freeway', x: 0, z: 180 },
  { zone: 'freeway', x: 180, z: -160 },
  { zone: 'baseplate', x: -650, z: -4950 },
  { zone: 'baseplate', x: 700, z: -4750 },
  { zone: 'city', x: 4700, z: -600 },
  { zone: 'city', x: 5250, z: 750 },
  { zone: 'airport', x: -550, z: 4850 },
  { zone: 'airport', x: 650, z: 5050 },
  { zone: 'desert', x: -4900, z: -550 },
  { zone: 'desert', x: -5200, z: 520 },
  { zone: 'glacier', x: -6700, z: -5550 },
  { zone: 'volcano', x: 6750, z: -5550 },
  { zone: 'jungle', x: -6750, z: 5550 },
  { zone: 'cyber', x: 6750, z: 5550 },
];

interface TeamRecord {
  id: string;
  name: string;
  leaderId: string;
  memberIds: Set<string>;
}

interface RoomPlayer {
  id: string;
  userId: string;
  ws: WebSocket;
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
  isDisguised: boolean;
  kills: number;
  deaths: number;
  color: string;
  score: number;
  wantedStars: number;
  teamId: string | null;
  vehicleKind: 'car' | 'bike' | 'boat' | 'aircraft' | null;
  vehicleIndex: number;
  vehicleYaw: number;
  vehiclePitch: number;
  vehicleRoll: number;
  vehicleSpeedMph: number;
  ridingWithId: string | null;
  rideId: AmusementRideId | null;
  lastHitAt: number;
  lastRamAt: number;
  pvpLockUntil: number;
  stunUntil: number;
  lastAttackAlertAt: number;
  respawnTimer: number;
  stormTickAccum: number;
}

interface RoomState {
  key: string;
  mode: MultiplayerMode;
  roomId: string;
  status: 'lobby' | 'active' | 'ended';
  roundTimer: number;
  winner: string | null;
  restartTimer: number;
  stormX: number;
  stormZ: number;
  stormRadius: number;
  peakPlayers: number;
  propHuntPhase: 'hiding' | 'searching';
  players: Map<string, RoomPlayer>;
  teams: Map<string, TeamRecord>;
  rides: Record<AmusementRideId, RideServerState>;
}

// ---------- Supabase Access Token Verification (no secret keys required) ----------
function createUserScopedClient(token: string): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
}

async function verifySupabaseAccessToken(token: string | null | undefined): Promise<SessionInfo | null> {
  if (!supabaseServer || !token || typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 4096) return null;

  try {
    const { data, error } = await supabaseServer.auth.getUser(trimmed);
    if (error || !data.user) return null;

    let displayName: string | null = null;
    const scoped = createUserScopedClient(trimmed);
    if (scoped) {
      const { data: profile } = await scoped
        .from('profiles')
        .select('username')
        .eq('id', data.user.id)
        .maybeSingle();
      if (profile?.username) {
        displayName = sanitizeUsername(profile.username);
      }
    }

    if (!displayName) {
      displayName = sanitizeUsername(data.user.user_metadata?.username);
    }
    if (!displayName) {
      return null;
    }

    return {
      userId: data.user.id,
      username: displayName,
    };
  } catch {
    return null;
  }
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function sanitizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!USERNAME_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeRoomId(raw: unknown): string {
  if (typeof raw !== 'string') return 'main';
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
  return cleaned || 'main';
}

// ---------- Multiplayer Rooms ----------
const rooms = new Map<string, RoomState>();
const wsToPlayer = new WeakMap<WebSocket, { roomKey: string; playerId: string }>();
const authedSockets = new Set<WebSocket>();

function buildRoomCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const room of rooms.values()) {
    counts[room.key] = room.players.size;
  }
  return counts;
}

function broadcastCounts() {
  const msg = JSON.stringify({ type: 'counts', counts: buildRoomCounts() });
  for (const sock of authedSockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(msg);
    }
  }
}

function getOrCreateRoom(mode: MultiplayerMode, roomId: string): RoomState {
  const key = `${mode}:${roomId}`;
  let room = rooms.get(key);
  if (!room) {
    room = {
      key,
      mode,
      roomId,
      // FFA drops straight into active map servers; all other games wait in a shared lobby first.
      status: mode === 'foa' ? 'active' : 'lobby',
      roundTimer: mode === 'infection' ? 300 : mode === 'prop_hunt' ? PROP_HUNT_HIDE_SEC : mode === 'battle_royale' ? 240 : 180,
      winner: null,
      restartTimer: 0,
      stormX: 0,
      stormZ: 0,
      stormRadius: 9000,
      peakPlayers: 0,
      propHuntPhase: 'hiding',
      players: new Map(),
      teams: new Map(),
      rides: createInitialRides(Date.now()),
    };
    rooms.set(key, room);
  }
  return room;
}

function removePlayerFromAllRides(room: RoomState, playerId: string) {
  const player = room.players.get(playerId);
  if (player) player.rideId = null;
  for (const id of RIDE_IDS) {
    const ride = room.rides[id];
    const idx = ride.riders.indexOf(playerId);
    if (idx !== -1) {
      ride.riders.splice(idx, 1);
    }
  }
}

function serializeRides(room: RoomState) {
  const out = {} as Record<AmusementRideId, { state: 'idle' | 'running'; startedAt: number; isNpcRun: boolean; riders: string[] }>;
  for (const id of RIDE_IDS) {
    const r = room.rides[id];
    out[id] = {
      state: r.state,
      startedAt: r.startedAt,
      isNpcRun: r.isNpcRun,
      riders: r.riders.slice(),
    };
  }
  return out;
}

function sanitizeTeamName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, ' ').slice(0, 16);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function removePlayerFromTeam(room: RoomState, player: RoomPlayer) {
  if (!player.teamId) return;
  const team = room.teams.get(player.teamId);
  const oldTeamId = player.teamId;
  player.teamId = null;
  // Detach from any former teammate's vehicle
  if (player.ridingWithId) {
    const driver = room.players.get(player.ridingWithId);
    if (driver && driver.teamId === oldTeamId) {
      player.ridingWithId = null;
    }
  }
  for (const other of room.players.values()) {
    if (other.ridingWithId === player.id && other.teamId === oldTeamId) {
      other.ridingWithId = null;
    }
  }
  if (!team) return;
  team.memberIds.delete(player.id);
  if (team.memberIds.size === 0) {
    room.teams.delete(team.id);
  } else if (team.leaderId === player.id) {
    const nextLeader = team.memberIds.values().next().value;
    if (nextLeader) team.leaderId = nextLeader;
  }
}

function triggerWantedTeamWipe(room: RoomState, victim: RoomPlayer, cause: string) {
  if (!victim.teamId || victim.wantedStars <= 0) return;
  const team = room.teams.get(victim.teamId);
  if (!team) return;
  for (const memberId of team.memberIds) {
    if (memberId === victim.id) continue;
    const mate = room.players.get(memberId);
    if (!mate || !mate.alive) continue;
    mate.alive = false;
    mate.hp = 0;
    mate.deaths++;
    mate.respawnTimer = 3.0;
    sendJson(mate.ws, {
      type: 'team_wiped',
      teammate: victim.username,
      cause,
    });
  }
}

const PVP_LOCK_MS = 30_000;
const ATTACK_ALERT_THROTTLE_MS = 3_500;

function markPlayerAttacked(room: RoomState, victim: RoomPlayer, attackerName: string) {
  const now = Date.now();
  victim.pvpLockUntil = now + PVP_LOCK_MS;
  sendJson(victim.ws, {
    type: 'pvp_lock',
    remainingSec: Math.ceil(PVP_LOCK_MS / 1000),
  });
  if (!victim.teamId) return;
  if (now - victim.lastAttackAlertAt < ATTACK_ALERT_THROTTLE_MS) return;
  victim.lastAttackAlertAt = now;
  const team = room.teams.get(victim.teamId);
  if (!team) return;
  for (const memberId of team.memberIds) {
    if (memberId === victim.id) continue;
    const mate = room.players.get(memberId);
    if (!mate) continue;
    sendJson(mate.ws, {
      type: 'teammate_attacked',
      victimId: victim.id,
      victimName: victim.username,
      attackerName,
      at: now,
    });
  }
}

function isOceanCause(cause: string): boolean {
  return /ocean|drown|sank/i.test(cause);
}

const INFECTED_STUN_MS = 10_000;

function startRound(room: RoomState) {
  room.status = 'active';
  room.winner = null;
  room.restartTimer = 0;
  room.roundTimer = room.mode === 'infection' ? 300 : room.mode === 'prop_hunt' ? PROP_HUNT_HIDE_SEC : room.mode === 'battle_royale' ? 240 : 180;
  room.propHuntPhase = 'hiding';
  room.stormX = (Math.random() - 0.5) * 800;
  room.stormZ = (Math.random() - 0.5) * 800;
  room.stormRadius = 9000;
  room.peakPlayers = room.players.size;
  room.rides = createInitialRides(Date.now());

  const list = Array.from(room.players.values());
  const initialInfectedIdx = room.mode === 'infection' && list.length > 0
    ? Math.floor(Math.random() * list.length)
    : -1;
  const seekerIdx = room.mode === 'prop_hunt' && list.length > 0
    ? Math.floor(Math.random() * list.length)
    : -1;
  // Shuffle spread-out spawn points across the 9 islands so nobody spawns right on top of someone else
  const shuffledSpawns = MATCH_SPAWNS.slice();
  for (let i = shuffledSpawns.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledSpawns[i], shuffledSpawns[j]] = [shuffledSpawns[j], shuffledSpawns[i]];
  }

  list.forEach((p, idx) => {
    p.alive = true;
    p.hp = 100;
    p.wantedStars = 0;
    p.stunUntil = 0;
    p.respawnTimer = 0;
    p.stormTickAccum = 0;
    p.vehicleKind = null;
    p.vehicleIndex = -1;
    p.ridingWithId = null;
    p.rideId = null;
    p.mode = 'foot';
    p.isDisguised = false;

    const sp = shuffledSpawns[idx % shuffledSpawns.length];
    const extraRing = Math.floor(idx / shuffledSpawns.length);
    const ox = extraRing > 0 ? Math.cos(idx * 2.1) * (45 + extraRing * 30) : (Math.random() - 0.5) * 14;
    const oz = extraRing > 0 ? Math.sin(idx * 2.1) * (45 + extraRing * 30) : (Math.random() - 0.5) * 14;
    let spawnX = sp.x + ox;
    let spawnY = 0;
    let spawnZ = sp.z + oz;

    if (room.mode === 'prop_hunt') {
      p.role = idx === seekerIdx ? 'hunter' : 'prop';
      p.isDisguised = false;
      if (p.role === 'hunter') {
        const lobbyOrigin = LOBBY_SPAWNS.prop_hunt;
        spawnX = lobbyOrigin.x + (Math.random() - 0.5) * 8;
        spawnY = lobbyOrigin.y;
        spawnZ = lobbyOrigin.z + (Math.random() - 0.5) * 8;
      }
    } else if (room.mode === 'infection') {
      p.role = idx === initialInfectedIdx ? 'infected' : 'survivor';
    } else {
      p.role = 'fighter';
    }
    p.x = spawnX;
    p.y = spawnY;
    p.z = spawnZ;
    sendJson(p.ws, {
      type: 'match_started',
      mode: room.mode,
      roomId: room.roomId,
      role: p.role,
      propKind: p.propKind,
      isDisguised: p.isDisguised,
      propHuntPhase: room.propHuntPhase,
      spawnZone: sp.zone,
      spawnX: p.x,
      spawnZ: p.z,
      inHoldingLobby: room.mode === 'prop_hunt' && p.role === 'hunter',
    });
  });
}

function returnRoomToLobby(room: RoomState) {
  room.status = 'lobby';
  room.winner = null;
  room.restartTimer = 0;
  room.propHuntPhase = 'hiding';
  room.peakPlayers = room.players.size;
  room.rides = createInitialRides(Date.now());
  const lobbyOrigin = LOBBY_SPAWNS[room.mode];
  const list = Array.from(room.players.values());
  list.forEach((p, idx) => {
    p.alive = true;
    p.hp = 100;
    p.wantedStars = 0;
    p.stunUntil = 0;
    p.respawnTimer = 0;
    p.stormTickAccum = 0;
    p.vehicleKind = null;
    p.vehicleIndex = -1;
    p.ridingWithId = null;
    p.rideId = null;
    p.mode = 'foot';
    p.isDisguised = false;
    p.x = lobbyOrigin.x + (Math.random() - 0.5) * 10;
    p.y = lobbyOrigin.y;
    p.z = lobbyOrigin.z + (Math.random() - 0.5) * 10;
    p.role =
      room.mode === 'prop_hunt'
        ? idx === 0
          ? 'hunter'
          : 'prop'
        : room.mode === 'infection'
          ? 'survivor'
          : 'fighter';
    sendJson(p.ws, {
      type: 'lobby_return',
      mode: room.mode,
      roomId: room.roomId,
      role: p.role,
      propKind: p.propKind,
      isDisguised: false,
      propHuntPhase: room.propHuntPhase,
    });
  });
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: RoomState) {
  const players = Array.from(room.players.values()).map((p) => {
    const team = p.teamId ? room.teams.get(p.teamId) : null;
    return {
      id: p.id,
      username: p.username,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      pitch: p.pitch,
      hp: p.hp,
      alive: p.alive,
      mode: p.mode,
      role: p.role,
      propKind: p.propKind,
      isDisguised: p.isDisguised,
      kills: p.kills,
      deaths: p.deaths,
      color: p.color,
      wantedStars: p.wantedStars,
      teamId: p.teamId,
      teamName: team ? team.name : null,
      vehicleKind: p.vehicleKind,
      vehicleIndex: p.vehicleIndex,
      vehicleYaw: p.vehicleYaw,
      vehiclePitch: p.vehiclePitch,
      vehicleRoll: p.vehicleRoll,
      vehicleSpeedMph: p.vehicleSpeedMph,
      ridingWithId: p.ridingWithId,
      rideId: p.rideId,
      pvpLockSec: Math.max(0, Math.ceil((p.pvpLockUntil - Date.now()) / 1000)),
      stunSec: Math.max(0, Math.ceil((p.stunUntil - Date.now()) / 1000)),
    };
  });

  const teams = Array.from(room.teams.values()).map((t) => ({
    id: t.id,
    name: t.name,
    leaderId: t.leaderId,
    members: Array.from(t.memberIds)
      .map((mid) => room.players.get(mid))
      .filter((m): m is RoomPlayer => Boolean(m))
      .map((m) => ({
        id: m.id,
        username: m.username,
        wantedStars: m.wantedStars,
        alive: m.alive,
      })),
  }));

  const infectedCount = room.mode === 'infection'
    ? players.filter((p) => p.role === 'infected' && p.alive).length
    : 0;
  const survivorCount = room.mode === 'infection'
    ? players.filter((p) => p.role === 'survivor' && p.alive).length
    : 0;

  const msg = JSON.stringify({
    type: 'state',
    serverTime: Date.now(),
    mode: room.mode,
    roomId: room.roomId,
    status: room.status,
    roundTimer: Math.max(0, Math.ceil(room.roundTimer)),
    winner: room.winner,
    stormX: Math.round(room.stormX),
    stormZ: Math.round(room.stormZ),
    stormRadius: Math.round(room.stormRadius),
    propHuntPhase: room.propHuntPhase,
    infectedCount,
    survivorCount,
    players,
    teams,
    rides: serializeRides(room),
  });

  for (const p of room.players.values()) {
    if (p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(msg);
    }
  }
}

function leaveCurrentRoom(ws: WebSocket) {
  const info = wsToPlayer.get(ws);
  if (!info) return;
  const room = rooms.get(info.roomKey);
  if (room) {
    const leaving = room.players.get(info.playerId);
    if (leaving) {
      removePlayerFromTeam(room, leaving);
    }
    removePlayerFromAllRides(room, info.playerId);
    for (const other of room.players.values()) {
      if (other.ridingWithId === info.playerId) {
        other.ridingWithId = null;
      }
    }
    room.players.delete(info.playerId);
    if (room.players.size === 0) {
      rooms.delete(info.roomKey);
    } else {
      checkWinConditions(room);
      broadcastRoom(room);
    }
  }
  wsToPlayer.delete(ws);
  broadcastCounts();
}

function finishRound(room: RoomState, winner: string) {
  room.status = 'ended';
  room.winner = winner;
  room.restartTimer = 6;
  for (const p of room.players.values()) {
    sendJson(p.ws, { type: 'notice', text: `Match Over! Winner: ${winner}` });
  }
}

function checkWinConditions(room: RoomState) {
  if (room.status !== 'active') return;
  const list = Array.from(room.players.values());
  const alive = list.filter((p) => p.alive);

  if (room.mode === 'foa') {
    if (room.peakPlayers >= 2 && alive.length <= 1) {
      finishRound(room, alive.length === 1 ? alive[0].username : 'Draw');
    }
    return;
  }

  if (alive.length <= 1) {
    finishRound(room, alive.length === 1 ? alive[0].username : 'Draw');
    return;
  }

  if (room.mode === 'prop_hunt') {
    const propsAlive = list.filter((p) => p.role === 'prop' && p.alive);
    const huntersAlive = list.filter((p) => p.role === 'hunter' && p.alive);
    if (propsAlive.length === 0) {
      finishRound(room, 'Seeker');
    } else if (huntersAlive.length === 0) {
      finishRound(room, 'Hiders');
    } else if (room.propHuntPhase === 'searching' && room.roundTimer <= 0) {
      finishRound(room, 'Hiders (Survived 5:00!)');
    }
  } else if (room.mode === 'infection') {
    const survivorsAlive = list.filter((p) => p.role === 'survivor' && p.alive);
    const infectedAlive = list.filter((p) => p.role === 'infected' && p.alive);
    if (survivorsAlive.length === 0) {
      finishRound(room, 'Infected');
    } else if (infectedAlive.length === 0) {
      finishRound(room, 'Survivors (All Infected Drowned)');
    } else if (room.roundTimer <= 0) {
      finishRound(room, 'Survivors (Survived 5:00!)');
    }
  }
}

// Server simulation tick at ~15 Hz
const TICK_MS = 66;
setInterval(() => {
  const dt = TICK_MS / 1000;
  for (const room of rooms.values()) {
    if (room.players.size === 0) continue;

    if (room.status === 'ended') {
      room.restartTimer -= dt;
      if (room.restartTimer <= 0) {
        if (room.mode !== 'foa' && room.players.size < MIN_LOBBY_PLAYERS) {
          returnRoomToLobby(room);
        } else {
          startRound(room);
        }
      }
      broadcastRoom(room);
      continue;
    }

    if (room.status === 'active') {
      if (room.mode === 'prop_hunt') {
        room.roundTimer = Math.max(0, room.roundTimer - dt);
        if (room.propHuntPhase === 'hiding' && room.roundTimer <= 0) {
          room.propHuntPhase = 'searching';
          room.roundTimer = PROP_HUNT_SEARCH_SEC;
          for (const p of room.players.values()) {
            if (p.role === 'hunter' && p.alive) {
              const sp = MATCH_SPAWNS[Math.floor(Math.random() * MATCH_SPAWNS.length)];
              p.x = sp.x + (Math.random() - 0.5) * 14;
              p.y = 0;
              p.z = sp.z + (Math.random() - 0.5) * 14;
              sendJson(p.ws, {
                type: 'prop_hunt_seek_start',
                spawnZone: sp.zone,
                spawnX: p.x,
                spawnZ: p.z,
              });
            } else {
              sendJson(p.ws, {
                type: 'prop_hunt_seek_start',
              });
            }
            sendJson(p.ws, {
              type: 'notice',
              text: 'SEEKER RELEASED! 5:00 to find all hiders!',
            });
          }
        }
        checkWinConditions(room);
      } else if (room.mode === 'infection') {
        room.roundTimer = Math.max(0, room.roundTimer - dt);
        checkWinConditions(room);
      } else if (room.mode === 'battle_royale') {
        room.roundTimer = Math.max(0, room.roundTimer - dt);
        room.stormRadius = Math.max(120, room.stormRadius - 36 * dt);
        for (const p of room.players.values()) {
          if (!p.alive) continue;
          const dist = Math.hypot(p.x - room.stormX, p.z - room.stormZ);
          if (dist > room.stormRadius) {
            p.stormTickAccum += dt;
            if (p.stormTickAccum >= 1.0) {
              p.stormTickAccum = 0;
              p.hp = Math.max(0, p.hp - 6);
              sendJson(p.ws, { type: 'damaged', amount: 6, cause: 'Battle Royale Storm', hp: p.hp });
              if (p.hp <= 0) {
                p.alive = false;
                p.deaths++;
                checkWinConditions(room);
              }
            }
          } else {
            p.stormTickAccum = 0;
          }
        }
      }

      // Instant-respawn only in FFA; all non-FFA modes put dead players into ghost spectator mode
      if (room.mode === 'foa') {
        for (const p of room.players.values()) {
          if (!p.alive) {
            p.respawnTimer -= dt;
            if (p.respawnTimer <= 0) {
              p.alive = true;
              p.hp = 100;
              sendJson(p.ws, { type: 'respawn' });
            }
          }
        }
      }
    }

    // Authoritative amusement park ride completion & 2-minute idle NPC auto-start
    const nowMs = Date.now();
    for (const id of RIDE_IDS) {
      const ride = room.rides[id];
      if (ride.state === 'running') {
        if (nowMs - ride.startedAt >= RIDE_DURATIONS_MS[id]) {
          const finishedRiders = ride.riders.slice();
          ride.state = 'idle';
          ride.startedAt = 0;
          ride.lastIdleAt = nowMs;
          ride.isNpcRun = false;
          ride.riders = [];
          for (const rid of finishedRiders) {
            const rp = room.players.get(rid);
            if (rp) {
              rp.rideId = null;
              sendJson(rp.ws, { type: 'ride_finished', rideId: id });
            }
          }
        }
      } else if (room.status === 'active' && nowMs - ride.lastIdleAt >= RIDE_IDLE_NPC_MS) {
        ride.state = 'running';
        ride.startedAt = nowMs;
        ride.isNpcRun = true;
        ride.riders = [];
      }
    }

    broadcastRoom(room);
  }
}, TICK_MS);

// ---------- Express App + HTTP + WebSocket Server ----------
async function main() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Auth status endpoint verified against Supabase Auth & profiles
  app.get('/api/auth/me', async (req: Request, res: Response) => {
    if (!supabaseServer) {
      res.status(503).json({ error: 'Supabase authentication is not configured on the server.' });
      return;
    }
    const info = await verifySupabaseAccessToken(readBearer(req));
    if (!info) {
      res.status(401).json({ error: 'Not authenticated.' });
      return;
    }
    res.json({ id: info.userId, username: info.username });
  });

  app.post('/api/auth/signout', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let authedUser: SessionInfo | null = null;
    let socketClosed = false;
    // Serialize message handling so async Supabase token verification finishes before subsequent join/sync frames
    let messageChain: Promise<void> = Promise.resolve();

    // Gentle proxy keepalive every 15s so AFK players never get silently dropped by reverse proxies.
    // We intentionally never terminate idle sockets so players can stay AFK as long as they want.
    const keepaliveTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
          ws.send(JSON.stringify({ type: 'keepalive', t: Date.now() }));
        } catch {
          // Ignore transient send errors; close handler will clean up if truly gone
        }
      }
    }, 15000);

    const handleMessage = async (raw: unknown) => {
      if (socketClosed || ws.readyState !== WebSocket.OPEN) return;

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'heartbeat') {
        sendJson(ws, { type: 'heartbeat_ack', t: Date.now() });
        return;
      }

      if (type === 'auth') {
        if (!supabaseServer) {
          sendJson(ws, {
            type: 'auth_error',
            error: 'Server Supabase configuration is missing. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.',
          });
          return;
        }
        const info = await verifySupabaseAccessToken(typeof msg.token === 'string' ? msg.token : null);
        if (socketClosed || ws.readyState !== WebSocket.OPEN) return;
        if (!info) {
          sendJson(ws, { type: 'auth_error', error: 'Invalid or expired session token. Please sign in again.' });
          return;
        }
        authedUser = info;
        authedSockets.add(ws);
        sendJson(ws, { type: 'authed', id: info.userId, username: info.username });
        sendJson(ws, { type: 'counts', counts: buildRoomCounts() });
        return;
      }

      if (!authedUser) {
        sendJson(ws, { type: 'error', error: 'Authenticate first.' });
        return;
      }

      if (type === 'token_refresh') {
        const info = await verifySupabaseAccessToken(typeof msg.token === 'string' ? msg.token : null);
        if (socketClosed || ws.readyState !== WebSocket.OPEN) return;
        if (!info || info.userId !== authedUser.userId) {
          sendJson(ws, { type: 'auth_error', error: 'Session expired. Please sign in again.' });
          return;
        }
        authedUser = info;
        return;
      }

      if (type === 'join') {
        const mode = String(msg.mode || 'foa') as MultiplayerMode;
        if (!VALID_MODES.has(mode)) return;
        const roomId = sanitizeRoomId(msg.roomId);

        leaveCurrentRoom(ws);
        const room = getOrCreateRoom(mode, roomId);
        const playerId = crypto.randomBytes(6).toString('hex');
        const color = PLAYER_COLORS[room.players.size % PLAYER_COLORS.length];
        const role: RoomPlayer['role'] =
          mode === 'prop_hunt'
            ? room.players.size % 2 === 0
              ? 'prop'
              : 'hunter'
            : mode === 'infection'
              ? 'survivor'
              : 'fighter';

        const isLobbySpawn = room.status === 'lobby';
        const lobbyOrigin = LOBBY_SPAWNS[mode];
        const spawnX = isLobbySpawn ? lobbyOrigin.x + (Math.random() - 0.5) * 10 : 0;
        const spawnY = isLobbySpawn ? lobbyOrigin.y : 0;
        const spawnZ = isLobbySpawn ? lobbyOrigin.z + (Math.random() - 0.5) * 10 : 42;

        const player: RoomPlayer = {
          id: playerId,
          userId: authedUser.userId,
          ws,
          username: authedUser.username,
          x: spawnX,
          y: spawnY,
          z: spawnZ,
          yaw: Math.PI,
          pitch: 0,
          hp: 100,
          alive: true,
          mode: 'foot',
          role,
          propKind: PROP_LIST[Math.floor(Math.random() * PROP_LIST.length)],
          isDisguised: false,
          kills: 0,
          deaths: 0,
          color,
          score: 0,
          wantedStars: 0,
          teamId: null,
          vehicleKind: null,
          vehicleIndex: -1,
          vehicleYaw: 0,
          vehiclePitch: 0,
          vehicleRoll: 0,
          vehicleSpeedMph: 0,
          ridingWithId: null,
          rideId: null,
          lastHitAt: 0,
          lastRamAt: 0,
          pvpLockUntil: 0,
          stunUntil: 0,
          lastAttackAlertAt: 0,
          respawnTimer: 0,
          stormTickAccum: 0,
        };
        room.players.set(playerId, player);
        room.peakPlayers = Math.max(room.peakPlayers, room.players.size);
        wsToPlayer.set(ws, { roomKey: room.key, playerId });

        sendJson(ws, {
          type: 'joined',
          id: playerId,
          mode: room.mode,
          roomId: room.roomId,
          status: room.status,
          role: player.role,
          propKind: player.propKind,
        });
        broadcastRoom(room);
        broadcastCounts();
        return;
      }

      if (type === 'leave') {
        leaveCurrentRoom(ws);
        sendJson(ws, { type: 'left' });
        return;
      }

      const info = wsToPlayer.get(ws);
      if (!info) return;
      const room = rooms.get(info.roomKey);
      if (!room) return;
      const player = room.players.get(info.playerId);
      if (!player) return;

      if (type === 'start_match') {
        if (room.status === 'active') return;
        if (room.mode !== 'foa' && room.players.size < MIN_LOBBY_PLAYERS) {
          sendJson(ws, {
            type: 'notice',
            text: `Need at least ${MIN_LOBBY_PLAYERS} players to start (${room.players.size}/${MIN_LOBBY_PLAYERS}).`,
          });
          return;
        }
        startRound(room);
        broadcastRoom(room);
        return;
      }

      if (type === 'prop_change' && room.mode === 'prop_hunt' && player.role === 'prop') {
        const rawProp = String(msg.propKind || '');
        if (rawProp === 'human' || msg.disguised === false) {
          player.isDisguised = false;
          broadcastRoom(room);
        } else {
          const nextProp = rawProp as PropDisguiseKind;
          if (VALID_PROPS.has(nextProp)) {
            player.propKind = nextProp;
            player.isDisguised = true;
            broadcastRoom(room);
          }
        }
        return;
      }

      if (type === 'ride_board') {
        if (!player.alive || room.status === 'lobby') return;
        const rawRide = String(msg.rideId || '') as AmusementRideId;
        if (!VALID_RIDES.has(rawRide)) return;
        const nowMs = Date.now();
        const ride = room.rides[rawRide];
        if (!isRideAtBottomServer(rawRide, ride, nowMs)) {
          sendJson(ws, { type: 'notice', text: 'Wait for that ride to return to the bottom!' });
          return;
        }
        if (ride.riders.length >= RIDE_MAX_SEATS[rawRide]) {
          sendJson(ws, { type: 'notice', text: 'That ride is full!' });
          return;
        }
        removePlayerFromAllRides(room, player.id);
        player.ridingWithId = null;
        player.vehicleKind = null;
        player.vehicleIndex = -1;
        player.mode = 'foot';
        if (ride.state === 'idle') {
          ride.state = 'running';
          ride.startedAt = nowMs;
          ride.isNpcRun = false;
        }
        if (!ride.riders.includes(player.id)) {
          ride.riders.push(player.id);
        }
        player.rideId = rawRide;
        broadcastRoom(room);
        return;
      }

      if (type === 'ride_leave') {
        if (player.rideId) {
          removePlayerFromAllRides(room, player.id);
          broadcastRoom(room);
        }
        return;
      }

      if (type === 'sync') {
        const num = (v: unknown, fallback: number, min: number, max: number) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
        player.x = num(msg.x, player.x, -22000, 22000);
        player.y = num(msg.y, player.y, -20, 4000);
        player.z = num(msg.z, player.z, -22000, 22000);
        player.yaw = num(msg.yaw, player.yaw, -Math.PI * 8, Math.PI * 8);
        player.pitch = num(msg.pitch, player.pitch, -Math.PI, Math.PI);
        const modeVal = String(msg.mode || player.mode);
        if (['foot', 'car', 'bike', 'boat', 'aircraft'].includes(modeVal)) {
          player.mode = modeVal as PlayMode;
        }
        if (typeof msg.score === 'number' && Number.isFinite(msg.score)) {
          player.score = Math.max(0, Math.min(1000000000, Math.floor(msg.score)));
        }
        const prevWanted = player.wantedStars;
        if (room.mode === 'foa') {
          if (typeof msg.wantedStars === 'number' && Number.isFinite(msg.wantedStars)) {
            player.wantedStars = Math.max(0, Math.min(5, Math.floor(msg.wantedStars)));
          }
        } else {
          player.wantedStars = 0;
        }
        if (room.mode === 'foa' && player.teamId && prevWanted === 0 && player.wantedStars > 0) {
          const team = room.teams.get(player.teamId);
          if (team) {
            for (const mid of team.memberIds) {
              if (mid === player.id) continue;
              const mate = room.players.get(mid);
              if (mate) {
                sendJson(mate.ws, {
                  type: 'notice',
                  text: `⚠ ${player.username} is WANTED (★${player.wantedStars})! Protect them or your whole team dies!`,
                });
              }
            }
          }
        }

        const allowVehicles =
          room.mode === 'foa' ||
          room.mode === 'last_man_standing' ||
          (room.mode === 'infection' && player.role === 'survivor');
        const vKind = allowVehicles ? msg.vehicleKind : null;
        if (vKind === 'car' || vKind === 'bike' || vKind === 'boat' || vKind === 'aircraft') {
          player.vehicleKind = vKind;
          player.vehicleIndex = Math.max(0, Math.min(32, Math.floor(num(msg.vehicleIndex, 0, 0, 32))));
          player.vehicleYaw = num(msg.vehicleYaw, 0, -Math.PI * 8, Math.PI * 8);
          player.vehiclePitch = num(msg.vehiclePitch, 0, -Math.PI * 4, Math.PI * 4);
          player.vehicleRoll = num(msg.vehicleRoll, 0, -Math.PI * 4, Math.PI * 4);
          player.vehicleSpeedMph = num(msg.vehicleSpeedMph, 0, -1000, 5000);
        } else {
          player.vehicleKind = null;
          player.vehicleIndex = -1;
          player.vehicleSpeedMph = 0;
          if (!allowVehicles && player.mode !== 'foot') player.mode = 'foot';
        }

        if (typeof msg.ridingWithId === 'string' && msg.ridingWithId.length > 0) {
          const driver = room.players.get(msg.ridingWithId);
          if (driver && driver.id !== player.id && player.teamId && driver.teamId === player.teamId && driver.vehicleKind) {
            player.ridingWithId = driver.id;
          } else {
            player.ridingWithId = null;
          }
        } else {
          player.ridingWithId = null;
        }

        if (typeof msg.hp === 'number' && Number.isFinite(msg.hp)) {
          player.hp = Math.max(0, Math.min(100, Math.round(msg.hp)));
        }
        return;
      }

      if (type === 'team_create') {
        if (room.mode !== 'foa') {
          sendJson(ws, { type: 'notice', text: 'Teams are available in FFA mode.' });
          return;
        }
        if (player.teamId) {
          sendJson(ws, { type: 'notice', text: 'Leave your current team first.' });
          return;
        }
        if (player.score < TEAM_CREATE_COST) {
          sendJson(ws, {
            type: 'notice',
            text: `Creating a team costs $100,000 Score (you have $${player.score.toLocaleString()}).`,
          });
          return;
        }
        player.score -= TEAM_CREATE_COST;
        const teamId = `t_${crypto.randomBytes(4).toString('hex')}`;
        const teamName = sanitizeTeamName(msg.name, `${player.username.slice(0, 10)}'s Team`);
        const team: TeamRecord = {
          id: teamId,
          name: teamName,
          leaderId: player.id,
          memberIds: new Set([player.id]),
        };
        room.teams.set(teamId, team);
        player.teamId = teamId;
        sendJson(ws, { type: 'score_deduct', amount: TEAM_CREATE_COST, reason: `Created team "${teamName}"` });
        sendJson(ws, { type: 'notice', text: `Team "${teamName}" created (-$100,000)! Punch players to invite them.` });
        broadcastRoom(room);
        return;
      }

      if (type === 'team_invite') {
        if (room.mode !== 'foa') return;
        const targetId = String(msg.targetId || '');
        const target = room.players.get(targetId);
        if (!target || target.id === player.id) return;
        if (player.teamId && player.teamId === target.teamId) {
          // Punching a teammate does nothing!
          return;
        }
        if (!player.teamId) {
          sendJson(ws, { type: 'notice', text: 'Create a team ($100,000) first to invite players!' });
          return;
        }
        const team = room.teams.get(player.teamId);
        if (!team) return;
        sendJson(target.ws, {
          type: 'team_invite',
          teamId: team.id,
          teamName: team.name,
          fromId: player.id,
          fromUsername: player.username,
        });
        sendJson(ws, { type: 'notice', text: `Sent team invite to ${target.username}!` });
        return;
      }

      if (type === 'team_respond') {
        if (room.mode !== 'foa') return;
        const teamId = String(msg.teamId || '');
        const accept = Boolean(msg.accept);
        const team = room.teams.get(teamId);
        if (!accept) return;
        if (!team) {
          sendJson(ws, { type: 'notice', text: 'That team no longer exists.' });
          return;
        }
        removePlayerFromTeam(room, player);
        team.memberIds.add(player.id);
        player.teamId = team.id;
        for (const mid of team.memberIds) {
          const mate = room.players.get(mid);
          if (mate) {
            sendJson(mate.ws, { type: 'notice', text: `${player.username} joined team "${team.name}"!` });
          }
        }
        broadcastRoom(room);
        return;
      }

      if (type === 'team_leave') {
        if (!player.teamId) return;
        const oldTeam = room.teams.get(player.teamId);
        const oldName = oldTeam?.name ?? 'team';
        removePlayerFromTeam(room, player);
        sendJson(ws, { type: 'notice', text: `You left "${oldName}".` });
        if (oldTeam && oldTeam.memberIds.size > 0) {
          for (const mid of oldTeam.memberIds) {
            const mate = room.players.get(mid);
            if (mate) sendJson(mate.ws, { type: 'notice', text: `${player.username} left "${oldName}".` });
          }
        }
        broadcastRoom(room);
        return;
      }

      if (type === 'team_tp') {
        if (room.mode !== 'foa' || room.status !== 'active') return;
        if (!player.alive) {
          sendJson(ws, { type: 'notice', text: 'Cannot teleport while dead.' });
          return;
        }
        if (!player.teamId) {
          sendJson(ws, { type: 'notice', text: 'You must be on a team to teleport to teammates.' });
          return;
        }
        const now = Date.now();
        if (now < player.pvpLockUntil) {
          const leftSec = Math.ceil((player.pvpLockUntil - now) / 1000);
          sendJson(ws, {
            type: 'notice',
            text: `In PvP combat! Wait ${leftSec}s before teleporting.`,
          });
          return;
        }
        const targetId = String(msg.targetId || '');
        const target = room.players.get(targetId);
        if (!target || target.id === player.id || target.teamId !== player.teamId) {
          sendJson(ws, { type: 'notice', text: 'Teammate not found.' });
          return;
        }
        if (!target.alive) {
          sendJson(ws, { type: 'notice', text: `${target.username} is currently down.` });
          return;
        }
        sendJson(ws, {
          type: 'team_tp_execute',
          targetId: target.id,
          targetName: target.username,
          x: target.x,
          y: target.y,
          z: target.z,
        });
        sendJson(target.ws, {
          type: 'notice',
          text: `${player.username} teleported to you!`,
        });
        return;
      }

      if (type === 'died') {
        if (!player.alive) return;
        const cause = typeof msg.cause === 'string' ? msg.cause.slice(0, 64) : 'Eliminated';
        if (room.mode === 'infection' && player.role === 'infected' && !isOceanCause(cause)) {
          // Infected are invincible to everything except the ocean — stun for 10s instead of dying
          const now = Date.now();
          player.hp = 100;
          if (now >= player.stunUntil) {
            player.stunUntil = now + INFECTED_STUN_MS;
            sendJson(player.ws, { type: 'stunned', durationSec: 10, by: cause });
          }
          broadcastRoom(room);
          return;
        }
        player.alive = false;
        player.hp = 0;
        player.score = 0;
        player.deaths++;
        player.ridingWithId = null;
        removePlayerFromAllRides(room, player.id);
        if (room.mode === 'foa') {
          player.respawnTimer = 3.0;
        }
        if (room.mode === 'foa' && player.teamId && player.wantedStars > 0) {
          triggerWantedTeamWipe(room, player, cause);
        }
        checkWinConditions(room);
        broadcastRoom(room);
        return;
      }

      if (type === 'ram') {
        if (room.status !== 'active' || !player.alive) return;
        const targetId = String(msg.targetId || '');
        const target = room.players.get(targetId);
        if (!target || target.id === player.id || !target.alive) return;
        // Friendly fire immunity: cannot hurt teammates!
        if (player.teamId && player.teamId === target.teamId) return;
        // Prop Hunt rules: only the seeker during searching can damage hiders
        if (room.mode === 'prop_hunt') {
          if (room.propHuntPhase !== 'searching' || player.role !== 'hunter' || target.role !== 'prop') {
            return;
          }
        }
        // Infection rules: same-team immunity & infected cannot drive vehicles
        if (room.mode === 'infection') {
          if (player.role === target.role || player.role === 'infected') return;
        }
        const now = Date.now();
        if (now - target.lastRamAt < 220) return;
        target.lastRamAt = now;
        const rawDmg = typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? msg.damage : 25;
        const dmg = Math.max(8, Math.min(100, Math.round(rawDmg)));
        const ix = Math.max(-180, Math.min(180, typeof msg.impulseX === 'number' && Number.isFinite(msg.impulseX) ? msg.impulseX : 0));
        const iz = Math.max(-180, Math.min(180, typeof msg.impulseZ === 'number' && Number.isFinite(msg.impulseZ) ? msg.impulseZ : 0));
        const kind = msg.kind === 'runover' ? 'runover' : 'vehicle';
        const cause = kind === 'runover' ? `Run over by ${player.username}` : `Rammed by ${player.username}`;

        if (room.mode === 'infection' && target.role === 'infected') {
          target.hp = Math.max(0, target.hp - dmg);
          if (target.hp <= 0) {
            target.hp = 100;
            if (now >= target.stunUntil) {
              target.stunUntil = now + INFECTED_STUN_MS;
              sendJson(target.ws, { type: 'stunned', durationSec: 10, by: player.username });
              sendJson(player.ws, { type: 'notice', text: `STUNNED ${target.username} for 10s!` });
            }
          }
          sendJson(target.ws, { type: 'rammed', damage: 0, impulseX: ix, impulseZ: iz, cause });
          broadcastRoom(room);
          return;
        }

        target.hp = Math.max(0, target.hp - dmg);
        markPlayerAttacked(room, target, player.username);
        sendJson(target.ws, {
          type: 'rammed',
          damage: dmg,
          impulseX: ix,
          impulseZ: iz,
          cause,
        });

        if (target.hp <= 0) {
          target.alive = false;
          target.score = 0;
          target.deaths++;
          player.kills++;
          removePlayerFromAllRides(room, target.id);
          if (room.mode === 'foa') {
            target.respawnTimer = 3.0;
          }
          if (room.mode === 'foa' && target.teamId && target.wantedStars > 0) {
            triggerWantedTeamWipe(room, target, cause);
          }
          checkWinConditions(room);
        }
        broadcastRoom(room);
        return;
      }

      if (type === 'hit') {
        if (room.status !== 'active' || !player.alive) return;
        const now = Date.now();
        if (room.mode === 'infection' && player.role === 'infected' && now < player.stunUntil) {
          return;
        }
        const targetId = String(msg.targetId || '');
        const target = room.players.get(targetId);
        if (!target || target.id === player.id || !target.alive) return;
        // Friendly fire immunity: cannot hurt teammates!
        if (player.teamId && player.teamId === target.teamId) return;
        if (now - target.lastHitAt < 90) return;

        // Prop Hunt: only the seeker during searching can damage hiders
        if (room.mode === 'prop_hunt' && (room.propHuntPhase !== 'searching' || player.role !== 'hunter' || target.role !== 'prop')) {
          return;
        }
        // Infection: no friendly fire between survivors or between infected
        if (room.mode === 'infection' && player.role === target.role) {
          return;
        }

        const rawDmg = typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? msg.damage : 15;
        const dmg = Math.max(5, Math.min(room.mode === 'sniper_wars' ? 100 : 60, Math.round(rawDmg)));
        target.lastHitAt = now;
        const weapon = typeof msg.weapon === 'string' ? msg.weapon.slice(0, 32) : 'Weapon';
        const cause = `${player.username} (${weapon})`;

        if (room.mode === 'infection' && target.role === 'infected') {
          // Infected are invincible to weapons — a normally fatal hit stuns them for 10 seconds!
          target.hp = Math.max(0, target.hp - dmg);
          if (target.hp <= 0) {
            target.hp = 100;
            if (now >= target.stunUntil) {
              target.stunUntil = now + INFECTED_STUN_MS;
              sendJson(target.ws, { type: 'stunned', durationSec: 10, by: player.username });
              sendJson(player.ws, { type: 'notice', text: `STUNNED ${target.username} for 10s!` });
            }
          } else {
            sendJson(target.ws, { type: 'damaged', amount: dmg, cause, hp: target.hp, fromInfected: false });
          }
          broadcastRoom(room);
          return;
        }

        if (room.mode === 'infection' && player.role === 'infected' && target.role === 'survivor') {
          target.hp = Math.max(0, target.hp - dmg);
          if (target.hp <= 0) {
            // Convert killed survivor into an infected!
            player.kills++;
            target.deaths++;
            target.role = 'infected';
            target.alive = true;
            target.hp = 100;
            target.stunUntil = 0;
            target.vehicleKind = null;
            target.vehicleIndex = -1;
            target.ridingWithId = null;
            removePlayerFromAllRides(room, target.id);
            target.mode = 'foot';
            sendJson(target.ws, { type: 'infected', by: player.username, cause });
            for (const other of room.players.values()) {
              sendJson(other.ws, { type: 'notice', text: `☠ ${target.username} was INFECTED by ${player.username}!` });
            }
            checkWinConditions(room);
          } else {
            sendJson(target.ws, { type: 'damaged', amount: dmg, cause, hp: target.hp, fromInfected: true });
          }
          broadcastRoom(room);
          return;
        }

        target.hp = Math.max(0, target.hp - dmg);
        markPlayerAttacked(room, target, player.username);

        sendJson(target.ws, {
          type: 'damaged',
          amount: dmg,
          cause,
          hp: target.hp,
        });

        if (target.hp <= 0) {
          target.alive = false;
          target.score = 0;
          target.deaths++;
          player.kills++;
          removePlayerFromAllRides(room, target.id);
          if (room.mode === 'foa') {
            target.respawnTimer = 3.0;
          }
          if (room.mode === 'foa' && target.teamId && target.wantedStars > 0) {
            triggerWantedTeamWipe(room, target, cause);
          }
          checkWinConditions(room);
        }
        broadcastRoom(room);
      }
    };

    ws.on('message', (raw) => {
      messageChain = messageChain
        .then(() => handleMessage(raw))
        .catch(() => {
          // Swallow unexpected handler errors so the socket queue never stalls
        });
    });

    ws.on('close', () => {
      socketClosed = true;
      clearInterval(keepaliveTimer);
      authedSockets.delete(ws);
      leaveCurrentRoom(ws);
    });
  });

  // Vite middleware in dev, static dist in prod
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Apex Proving Grounds server listening on http://0.0.0.0:${port}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
