import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

type PlayMode = 'foot' | 'car' | 'bike' | 'boat' | 'aircraft';
type MultiplayerMode = 'foa' | 'battle_royale' | 'last_man_standing' | 'sniper_wars' | 'prop_hunt';
type PropDisguiseKind = 'crate' | 'barrel' | 'rock' | 'tree' | 'cone' | 'car_prop';

const VALID_MODES = new Set<MultiplayerMode>([
  'foa',
  'battle_royale',
  'last_man_standing',
  'sniper_wars',
  'prop_hunt',
]);
const VALID_PROPS = new Set<PropDisguiseKind>(['crate', 'barrel', 'rock', 'tree', 'cone', 'car_prop']);
const PROP_LIST: PropDisguiseKind[] = ['crate', 'barrel', 'rock', 'tree', 'cone', 'car_prop'];
const PLAYER_COLORS = ['#38bdf8', '#f59e0b', '#10b981', '#f43f5e', '#a855f7', '#06b6d4', '#fb923c', '#84cc16'];
const USERNAME_RE = /^[a-zA-Z0-9_-]{3,20}$/;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_FILE = path.resolve(DATA_DIR, 'users.json');

interface StoredUser {
  username: string;
  salt: string;
  hash: string;
  createdAt: string;
}

interface SessionInfo {
  username: string;
  createdAt: number;
}

interface RoomPlayer {
  id: string;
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
  role: 'fighter' | 'hunter' | 'prop';
  propKind: PropDisguiseKind;
  kills: number;
  deaths: number;
  color: string;
  lastHitAt: number;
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
  players: Map<string, RoomPlayer>;
}

// ---------- Persistent User Store (salted scrypt hashes only) ----------
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadUsers(): Record<string, StoredUser> {
  try {
    ensureDataDir();
    if (!fs.existsSync(USERS_FILE)) return {};
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, StoredUser>;
    }
    return {};
  } catch {
    return {};
  }
}

function saveUsers(users: Record<string, StoredUser>) {
  ensureDataDir();
  const tmpFile = path.resolve(DATA_DIR, `users.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(users, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, USERS_FILE);
}

const usersDb: Record<string, StoredUser> = loadUsers();
const sessions = new Map<string, SessionInfo>();
const SESSION_TTL_MS = 1000 * 60 * 60 * 24;

function hashPassword(password: string, saltHex: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, saltHex, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived.toString('hex'));
    });
  });
}

function createSession(username: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username, createdAt: Date.now() });
  return token;
}

function getSessionFromToken(token: string | null | undefined): SessionInfo | null {
  if (!token || typeof token !== 'string') return null;
  const info = sessions.get(token);
  if (!info) return null;
  if (Date.now() - info.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  return info;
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

function getOrCreateRoom(mode: MultiplayerMode, roomId: string): RoomState {
  const key = `${mode}:${roomId}`;
  let room = rooms.get(key);
  if (!room) {
    room = {
      key,
      mode,
      roomId,
      status: mode === 'foa' || mode === 'sniper_wars' ? 'active' : 'lobby',
      roundTimer: mode === 'prop_hunt' ? 150 : mode === 'battle_royale' ? 240 : 180,
      winner: null,
      restartTimer: 0,
      stormX: 0,
      stormZ: 0,
      stormRadius: 9000,
      players: new Map(),
    };
    rooms.set(key, room);
  }
  return room;
}

function startRound(room: RoomState) {
  room.status = 'active';
  room.winner = null;
  room.restartTimer = 0;
  room.roundTimer = room.mode === 'prop_hunt' ? 150 : room.mode === 'battle_royale' ? 240 : 180;
  room.stormX = (Math.random() - 0.5) * 800;
  room.stormZ = (Math.random() - 0.5) * 800;
  room.stormRadius = 9000;

  const list = Array.from(room.players.values());
  list.forEach((p, idx) => {
    p.alive = true;
    p.hp = 100;
    p.respawnTimer = 0;
    p.stormTickAccum = 0;
    if (room.mode === 'prop_hunt') {
      p.role = idx % 2 === 0 ? 'prop' : 'hunter';
      if (p.role === 'prop') {
        p.propKind = PROP_LIST[Math.floor(Math.random() * PROP_LIST.length)];
      }
    } else {
      p.role = 'fighter';
    }
  });
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: RoomState) {
  const players = Array.from(room.players.values()).map((p) => ({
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
    kills: p.kills,
    deaths: p.deaths,
    color: p.color,
  }));

  const msg = JSON.stringify({
    type: 'state',
    mode: room.mode,
    roomId: room.roomId,
    status: room.status,
    roundTimer: Math.max(0, Math.ceil(room.roundTimer)),
    winner: room.winner,
    stormX: Math.round(room.stormX),
    stormZ: Math.round(room.stormZ),
    stormRadius: Math.round(room.stormRadius),
    players,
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
    room.players.delete(info.playerId);
    if (room.players.size === 0) {
      rooms.delete(info.roomKey);
    } else {
      broadcastRoom(room);
    }
  }
  wsToPlayer.delete(ws);
}

function checkWinConditions(room: RoomState) {
  if (room.status !== 'active') return;
  const list = Array.from(room.players.values());
  if (list.length < 2) return;

  if (room.mode === 'battle_royale' || room.mode === 'last_man_standing') {
    const alive = list.filter((p) => p.alive);
    if (alive.length <= 1) {
      room.status = 'ended';
      room.winner = alive.length === 1 ? alive[0].username : 'Draw';
      room.restartTimer = 6;
    }
  } else if (room.mode === 'prop_hunt') {
    const propsAlive = list.filter((p) => p.role === 'prop' && p.alive);
    const huntersAlive = list.filter((p) => p.role === 'hunter' && p.alive);
    if (propsAlive.length === 0) {
      room.status = 'ended';
      room.winner = 'Hunters';
      room.restartTimer = 6;
    } else if (huntersAlive.length === 0) {
      room.status = 'ended';
      room.winner = 'Props';
      room.restartTimer = 6;
    } else if (room.roundTimer <= 0) {
      room.status = 'ended';
      room.winner = 'Props (Survived)';
      room.restartTimer = 6;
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
        startRound(room);
      }
      broadcastRoom(room);
      continue;
    }

    if (room.status === 'active') {
      if (room.mode === 'prop_hunt') {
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

      // Instant-respawn modes
      if (room.mode === 'foa' || room.mode === 'sniper_wars') {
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

    broadcastRoom(room);
  }
}, TICK_MS);

// ---------- Express App + HTTP + WebSocket Server ----------
async function main() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Auth: Sign Up (brand new username + password)
  app.post('/api/auth/signup', async (req: Request, res: Response) => {
    try {
      const username = sanitizeUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!username) {
        res.status(400).json({ error: 'Username must be 3–20 characters (letters, numbers, _ or -).' });
        return;
      }
      if (password.length < 4 || password.length > 64) {
        res.status(400).json({ error: 'Password must be 4–64 characters.' });
        return;
      }
      const key = username.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(usersDb, key)) {
        res.status(409).json({ error: 'That username is already taken. Try Sign In or pick a new username.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await hashPassword(password, salt);
      usersDb[key] = {
        username,
        salt,
        hash,
        createdAt: new Date().toISOString(),
      };
      saveUsers(usersDb);
      const token = createSession(username);
      res.status(201).json({ username, token });
    } catch {
      res.status(500).json({ error: 'Could not create account.' });
    }
  });

  // Auth: Sign In (existing username + password)
  app.post('/api/auth/signin', async (req: Request, res: Response) => {
    try {
      const username = sanitizeUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!username || !password) {
        res.status(400).json({ error: 'Enter your username and password.' });
        return;
      }
      const key = username.toLowerCase();
      const user = Object.prototype.hasOwnProperty.call(usersDb, key) ? usersDb[key] : null;
      if (!user) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      const candidateHex = await hashPassword(password, user.salt);
      const a = Buffer.from(candidateHex, 'hex');
      const b = Buffer.from(user.hash, 'hex');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      const token = createSession(user.username);
      res.json({ username: user.username, token });
    } catch {
      res.status(500).json({ error: 'Could not sign in.' });
    }
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const info = getSessionFromToken(readBearer(req));
    if (!info) {
      res.status(401).json({ error: 'Not authenticated.' });
      return;
    }
    res.json({ username: info.username });
  });

  app.post('/api/auth/signout', (req: Request, res: Response) => {
    const token = readBearer(req);
    if (token) sessions.delete(token);
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let authedUser: SessionInfo | null = null;

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'auth') {
        const info = getSessionFromToken(typeof msg.token === 'string' ? msg.token : null);
        if (!info) {
          sendJson(ws, { type: 'error', error: 'Invalid session token.' });
          return;
        }
        authedUser = info;
        sendJson(ws, { type: 'authed', username: info.username });
        return;
      }

      if (!authedUser) {
        sendJson(ws, { type: 'error', error: 'Authenticate first.' });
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
            : 'fighter';

        const player: RoomPlayer = {
          id: playerId,
          ws,
          username: authedUser.username,
          x: 0,
          y: 0,
          z: 42,
          yaw: Math.PI,
          pitch: 0,
          hp: 100,
          alive: true,
          mode: 'foot',
          role,
          propKind: PROP_LIST[Math.floor(Math.random() * PROP_LIST.length)],
          kills: 0,
          deaths: 0,
          color,
          lastHitAt: 0,
          respawnTimer: 0,
          stormTickAccum: 0,
        };
        room.players.set(playerId, player);
        wsToPlayer.set(ws, { roomKey: room.key, playerId });

        sendJson(ws, {
          type: 'joined',
          id: playerId,
          mode: room.mode,
          roomId: room.roomId,
          role: player.role,
          propKind: player.propKind,
        });
        broadcastRoom(room);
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
        startRound(room);
        broadcastRoom(room);
        return;
      }

      if (type === 'prop_change' && room.mode === 'prop_hunt' && player.role === 'prop') {
        const nextProp = String(msg.propKind || '') as PropDisguiseKind;
        if (VALID_PROPS.has(nextProp)) {
          player.propKind = nextProp;
          broadcastRoom(room);
        }
        return;
      }

      if (type === 'sync') {
        const num = (v: unknown, fallback: number, min: number, max: number) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
        player.x = num(msg.x, player.x, -12500, 12500);
        player.y = num(msg.y, player.y, -20, 4000);
        player.z = num(msg.z, player.z, -12500, 12500);
        player.yaw = num(msg.yaw, player.yaw, -Math.PI * 8, Math.PI * 8);
        player.pitch = num(msg.pitch, player.pitch, -Math.PI, Math.PI);
        const modeVal = String(msg.mode || player.mode);
        if (['foot', 'car', 'bike', 'boat', 'aircraft'].includes(modeVal)) {
          player.mode = modeVal as PlayMode;
        }
        return;
      }

      if (type === 'hit') {
        if (room.status !== 'active' || !player.alive) return;
        const targetId = String(msg.targetId || '');
        const target = room.players.get(targetId);
        if (!target || target.id === player.id || !target.alive) return;
        const now = Date.now();
        if (now - target.lastHitAt < 90) return;

        // Prop Hunt: only hunters damage props
        if (room.mode === 'prop_hunt' && !(player.role === 'hunter' && target.role === 'prop')) {
          return;
        }

        const rawDmg = typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? msg.damage : 15;
        const dmg = Math.max(5, Math.min(room.mode === 'sniper_wars' ? 100 : 60, Math.round(rawDmg)));
        target.lastHitAt = now;
        target.hp = Math.max(0, target.hp - dmg);
        const weapon = typeof msg.weapon === 'string' ? msg.weapon.slice(0, 32) : 'Weapon';

        sendJson(target.ws, {
          type: 'damaged',
          amount: dmg,
          cause: `${player.username} (${weapon})`,
          hp: target.hp,
        });

        if (target.hp <= 0) {
          target.alive = false;
          target.deaths++;
          player.kills++;
          if (room.mode === 'foa' || room.mode === 'sniper_wars') {
            target.respawnTimer = 3.0;
          }
          checkWinConditions(room);
        }
        broadcastRoom(room);
      }
    });

    ws.on('close', () => {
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
