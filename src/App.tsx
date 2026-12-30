import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { GameHud } from './components/GameHud';
import { MultiplayerPanel } from './components/MultiplayerPanel';
import { GameEngine } from './game/engine';
import {
  AmusementRideId,
  AuthUser,
  HudSnapshot,
  MultiplayerMode,
  MultiplayerSnapshot,
  PropDisguiseKind,
  RemotePlayerView,
  RideSyncMap,
  TeamInfo,
  TeamInvite,
  TeammateAttackAlert,
  ZoneId,
} from './game/types';
import { UTILITIES } from './game/data';
import { getSupabaseClient, signOutSupabase } from './lib/supabase';

const INITIAL_HUD: HudSnapshot = {
  started: false,
  mode: 'foot',
  zone: 'freeway',
  speedMph: 0,
  maxSpeedMph: 30,
  altitudeFt: 0,
  headingDeg: 180,
  hp: 100,
  maxHp: 100,
  shieldActive: false,
  boostActive: false,
  score: 0,
  targetsDestroyed: 0,
  targetsTotal: 30,
  activeWeaponSlot: 1,
  activeUtilityIndex: 0,
  utilityCooldowns: UTILITIES.map(() => 0),
  selectedCharacterIndex: 0,
  selectedCarIndex: 7,
  selectedBikeIndex: 0,
  selectedBoatIndex: 0,
  selectedAircraftIndex: 0,
  nearbyInteractPrompt: null,
  hitMarkerTimer: 0,
  bombCooldown: 0,
  missileCooldown: 0,
  clusterCooldown: 0,
  napalmCooldown: 0,
  rocketCooldown: 0,
  laserCooldown: 0,
  aircraftGrounded: true,
  aircraftTakeoffMph: 185,
  aircraftIsHelicopter: false,
  parachuting: false,
  freefalling: false,
  isSprinting: false,
  isAiming: false,
  firstPerson: false,
  inWater: false,
  damageFlash: 0,
  killFeed: null,
  muted: false,
  dead: false,
  deathCause: null,
  deathLocation: '',
  deathAnimTimer: 0,
  deathAnimDuration: 5,
  ammoNote: 'LMB / F Fire',
  wantedStars: 0,
  wantedKills: 0,
  wantedDecayTimer: 0,
  playerX: 0,
  playerZ: 42,
  minimapCops: [],
  inLobby: false,
  lobbyMode: null,
  spectating: false,
  spectateTargetName: null,
  vehiclesEnabled: true,
};

const INITIAL_MP: MultiplayerSnapshot = {
  connected: false,
  inMatch: false,
  mode: 'foa',
  roomId: 'freeway',
  status: 'lobby',
  roundTimer: 180,
  winner: null,
  stormX: 0,
  stormZ: 0,
  stormRadius: 9000,
  myRole: 'fighter',
  myPropKind: 'crate',
  myPropDisguised: false,
  propHuntPhase: 'hiding',
  myId: null,
  myTeam: null,
  pendingInvite: null,
  attackAlerts: [],
  pvpLockUntil: 0,
  ridingWithId: null,
  ridingDriverName: null,
  ridingVehicleName: null,
  players: [],
  counts: {},
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const myIdRef = useRef<string | null>(null);
  const inMatchRef = useRef(false);
  const mpModeRef = useRef<MultiplayerMode>('foa');
  const lastJoinRef = useRef<{ userId: string; mode: MultiplayerMode; roomId: string } | null>(null);
  const intentionalCloseRef = useRef(false);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const authUserId = authUser?.id ?? null;
  const authUsername = authUser?.username ?? null;
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mpOpen, setMpOpen] = useState(false);
  const [mp, setMp] = useState<MultiplayerSnapshot>(INITIAL_MP);

  useEffect(() => {
    authTokenRef.current = authUser?.token ?? null;
  }, [authUser?.token]);

  // Keep in-memory Supabase access token fresh without reconnecting the multiplayer socket
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        authTokenRef.current = session.access_token;
        setAuthUser((prev) => (prev ? { ...prev, token: session.access_token } : prev));
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'token_refresh', token: session.access_token }));
        }
      } else if (event === 'SIGNED_OUT') {
        lastJoinRef.current = null;
        authTokenRef.current = null;
        setAuthUser(null);
      }
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  const clearEngineMultiplayer = useCallback(() => {
    engineRef.current?.setWeaponLock(null);
    engineRef.current?.setMultiplayerContext('solo', null);
    engineRef.current?.syncMultiplayerRides(null, Date.now(), null);
    engineRef.current?.setRemotePlayers(
      [],
      { active: false, x: 0, z: 0, radius: 9000 },
      'fighter',
      null
    );
  }, []);

  // Mount Three.js engine once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new GameEngine(el, (snap) => {
      setHud(snap);
    });
    engine.setOnRemoteHit((targetId, damage, weapon) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current) {
        ws.send(JSON.stringify({ type: 'hit', targetId, damage, weapon }));
      }
    });
    engine.setOnRemoteRam((targetId, damage, impulseX, impulseZ, kind) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current) {
        ws.send(JSON.stringify({ type: 'ram', targetId, damage, impulseX, impulseZ, kind }));
      }
    });
    engine.setOnPunchInvite((targetId) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current) {
        ws.send(JSON.stringify({ type: 'team_invite', targetId }));
      }
    });
    engine.setOnLocalDeath((cause) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current) {
        ws.send(JSON.stringify({ type: 'died', cause }));
      }
    });
    engine.setOnRideAction((action, rideId) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current) {
        if (action === 'board' && rideId) {
          ws.send(JSON.stringify({ type: 'ride_board', rideId }));
        } else if (action === 'leave') {
          ws.send(JSON.stringify({ type: 'ride_leave' }));
        }
      }
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Open authenticated WebSocket when signed in (Supabase access token kept in React memory only)
  useEffect(() => {
    if (!authUserId || !authUsername || !authTokenRef.current) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      myIdRef.current = null;
      inMatchRef.current = false;
      lastJoinRef.current = null;
      setMp(INITIAL_MP);
      clearEngineMultiplayer();
      return;
    }

    // Open authenticated WebSocket with AFK-safe keepalive & seamless auto-reconnect
    intentionalCloseRef.current = false;
    let activeWs: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connectWs = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      activeWs = ws;
      wsRef.current = ws;

      ws.onopen = () => {
        const token = authTokenRef.current;
        if (token) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = String(msg.type || '');
        if (type === 'keepalive' || type === 'heartbeat_ack') {
          return;
        }
        if (type === 'auth_error') {
          engineRef.current?.showNotice(String(msg.error || 'Session expired. Please sign in again.'));
          intentionalCloseRef.current = true;
          lastJoinRef.current = null;
          void signOutSupabase();
          setMpOpen(false);
          setAuthUser(null);
          return;
        }
        if (type === 'authed') {
          setMp((prev) => ({ ...prev, connected: true }));
          // If we reconnected after a proxy blip while AFK, seamlessly rejoin only this same account's last room
          if (lastJoinRef.current && ws.readyState === WebSocket.OPEN) {
            if (lastJoinRef.current.userId === authUserId) {
              ws.send(JSON.stringify({ type: 'join', mode: lastJoinRef.current.mode, roomId: lastJoinRef.current.roomId }));
            } else {
              lastJoinRef.current = null;
            }
          }
        } else if (type === 'counts') {
          const counts = msg.counts && typeof msg.counts === 'object' ? (msg.counts as Record<string, number>) : {};
          setMp((prev) => ({ ...prev, counts }));
        } else if (type === 'notice') {
          const text = String(msg.text || '');
          if (text) engineRef.current?.showNotice(text);
        } else if (type === 'score_deduct') {
          const amount = Number(msg.amount || 0);
          const reason = typeof msg.reason === 'string' ? msg.reason : undefined;
          if (amount > 0) engineRef.current?.deductScore(amount, reason);
        } else if (type === 'team_invite') {
          const invite: TeamInvite = {
            teamId: String(msg.teamId || ''),
            teamName: String(msg.teamName || 'Team'),
            fromId: String(msg.fromId || ''),
            fromUsername: String(msg.fromUsername || 'Player'),
          };
          setMp((prev) => ({ ...prev, pendingInvite: invite }));
          engineRef.current?.showNotice(`${invite.fromUsername} punched you to join "${invite.teamName}"!`);
        } else if (type === 'team_wiped') {
          engineRef.current?.triggerTeamWipe(String(msg.teammate || 'Teammate'), String(msg.cause || 'Killed while wanted'));
        } else if (type === 'pvp_lock') {
          const sec = Math.max(0, Number(msg.remainingSec || 0));
          const until = sec > 0 ? Date.now() + sec * 1000 : 0;
          setMp((prev) => ({ ...prev, pvpLockUntil: until }));
        } else if (type === 'teammate_attacked') {
          const victimId = String(msg.victimId || '');
          const victimName = String(msg.victimName || 'Teammate');
          const attackerName = String(msg.attackerName || 'Another player');
          const now = Date.now();
          const alert: TeammateAttackAlert = {
            id: `${victimId}_${now}`,
            victimId,
            victimName,
            attackerName,
            createdAt: now,
          };
          setMp((prev) => ({
            ...prev,
            attackAlerts: [
              alert,
              ...prev.attackAlerts.filter((a) => a.victimId !== victimId),
            ].slice(0, 3),
          }));
          engineRef.current?.showNotice(`${victimName} is under attack by ${attackerName}!`);
        } else if (type === 'team_tp_execute') {
          engineRef.current?.teleportToTeammate(
            Number(msg.x || 0),
            Number(msg.y || 0),
            Number(msg.z || 0),
            String(msg.targetName || 'Teammate')
          );
          const targetId = String(msg.targetId || '');
          if (targetId) {
            setMp((prev) => ({
              ...prev,
              attackAlerts: prev.attackAlerts.filter((a) => a.victimId !== targetId),
            }));
          }
        } else if (type === 'rammed') {
          engineRef.current?.applyRamImpulse(
            Number(msg.impulseX || 0),
            Number(msg.impulseZ || 0),
            Number(msg.damage || 20),
            String(msg.cause || 'Rammed by Vehicle')
          );
        } else if (type === 'infected') {
          const byName = String(msg.by || 'Infected');
          engineRef.current?.becomeInfected(byName);
          engineRef.current?.setMultiplayerContext('infection', null, 'infected');
          setMp((prev) => ({ ...prev, myRole: 'infected' }));
        } else if (type === 'stunned') {
          const sec = Math.max(1, Number(msg.durationSec || 10));
          const byName = String(msg.by || 'Survivor');
          engineRef.current?.triggerInfectionStun(sec, byName);
        } else if (type === 'joined') {
          const id = String(msg.id || '');
          const mode = String(msg.mode || 'foa') as MultiplayerMode;
          const roomId = String(msg.roomId || (mode === 'foa' ? 'freeway' : 'lobby'));
          const status = (msg.status as 'lobby' | 'active' | 'ended') || (mode === 'foa' ? 'active' : 'lobby');
          const prevJoin = lastJoinRef.current;
          const isSameReconnect =
            prevJoin !== null &&
            prevJoin.userId === authUserId &&
            prevJoin.mode === mode &&
            prevJoin.roomId === roomId;
          myIdRef.current = id;
          inMatchRef.current = true;
          mpModeRef.current = mode;
          lastJoinRef.current = { userId: authUserId, mode, roomId };
          if (!isSameReconnect) {
            engineRef.current?.resetScore();
          }
          const joinedRole = (msg.role as 'fighter' | 'hunter' | 'prop' | 'survivor' | 'infected') || 'fighter';
          engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
          engineRef.current?.setMultiplayerContext(mode, null, joinedRole);
          if (status === 'lobby') {
            engineRef.current?.enterLobby(mode);
          }
          setMp((prev) => ({
            ...prev,
            inMatch: true,
            myId: id,
            mode,
            status,
            myTeam: null,
            pendingInvite: null,
            attackAlerts: [],
            pvpLockUntil: 0,
            roomId,
            myRole: joinedRole,
            myPropKind: (msg.propKind as PropDisguiseKind) || 'crate',
          }));
        } else if (type === 'match_started') {
          const mode = String(msg.mode || 'foa') as MultiplayerMode;
          const startedRole = (msg.role as 'fighter' | 'hunter' | 'prop' | 'survivor' | 'infected') || 'fighter';
          const propHuntPhase = (msg.propHuntPhase as 'hiding' | 'searching') || 'hiding';
          const isDisguised = Boolean(msg.isDisguised);
          mpModeRef.current = mode;
          engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
          engineRef.current?.setPropHuntState(propHuntPhase, isDisguised);
          engineRef.current?.setMultiplayerContext(mode, null, startedRole);
          if (msg.inHoldingLobby) {
            engineRef.current?.enterLobby(mode);
          } else if (typeof msg.spawnX === 'number' && typeof msg.spawnZ === 'number') {
            engineRef.current?.spawnAt(msg.spawnX, msg.spawnZ, typeof msg.spawnZone === 'string' ? (msg.spawnZone as ZoneId) : undefined);
          } else {
            engineRef.current?.exitLobby('freeway');
            engineRef.current?.startGame();
          }
          if (mode === 'infection') {
            engineRef.current?.showNotice(
              startedRole === 'infected'
                ? '☠ YOU ARE THE INFECTED! Hunt survivors (only the ocean can kill you)!'
                : '🛡 SURVIVOR: Survive 5:00! Vehicles enabled · Shoot infected to stun 10s!'
            );
          } else if (mode === 'prop_hunt') {
            engineRef.current?.showNotice(
              startedRole === 'hunter'
                ? 'You are the SEEKER! Hiders have 2:00 to hide before you are released.'
                : 'You are a HIDER (Human)! Press H to choose a prop · Utilities ready · 2:00 to hide!'
            );
          }
          setMp((prev) => ({
            ...prev,
            mode,
            status: 'active',
            myRole: startedRole,
            myPropKind: (msg.propKind as PropDisguiseKind) || prev.myPropKind,
            myPropDisguised: isDisguised,
            propHuntPhase,
          }));
        } else if (type === 'prop_hunt_seek_start') {
          engineRef.current?.setPropHuntState('searching', false);
          if (typeof msg.spawnX === 'number' && typeof msg.spawnZ === 'number') {
            engineRef.current?.spawnAt(msg.spawnX, msg.spawnZ, typeof msg.spawnZone === 'string' ? (msg.spawnZone as ZoneId) : undefined);
          }
          engineRef.current?.showNotice('SEEKER RELEASED! 5:00 to find all hiders!');
          setMp((prev) => ({
            ...prev,
            propHuntPhase: 'searching',
          }));
        } else if (type === 'lobby_return') {
          const mode = String(msg.mode || 'battle_royale') as MultiplayerMode;
          const returnedRole = (msg.role as 'fighter' | 'hunter' | 'prop' | 'survivor' | 'infected') || 'fighter';
          mpModeRef.current = mode;
          engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
          engineRef.current?.setPropHuntState('hiding', false);
          engineRef.current?.setMultiplayerContext(mode, null, returnedRole);
          engineRef.current?.enterLobby(mode);
          setMp((prev) => ({
            ...prev,
            mode,
            status: 'lobby',
            winner: null,
            myRole: returnedRole,
            myPropKind: (msg.propKind as PropDisguiseKind) || prev.myPropKind,
            myPropDisguised: false,
            propHuntPhase: 'hiding',
          }));
        } else if (type === 'left') {
          myIdRef.current = null;
          inMatchRef.current = false;
          lastJoinRef.current = null;
          engineRef.current?.exitLobby();
          setMp((prev) => ({
            ...prev,
            inMatch: false,
            myId: null,
            myTeam: null,
            pendingInvite: null,
            attackAlerts: [],
            pvpLockUntil: 0,
            ridingWithId: null,
            ridingDriverName: null,
            ridingVehicleName: null,
            players: [],
            winner: null,
            status: 'lobby',
          }));
          clearEngineMultiplayer();
        } else if (type === 'state') {
          const players = (Array.isArray(msg.players) ? msg.players : []) as RemotePlayerView[];
          const teams = (Array.isArray(msg.teams) ? msg.teams : []) as TeamInfo[];
          const me = players.find((p) => p.id === myIdRef.current);
          const mode = String(msg.mode || 'foa') as MultiplayerMode;
          const status = (msg.status as 'lobby' | 'active' | 'ended') || 'lobby';
          const stormX = Number(msg.stormX || 0);
          const stormZ = Number(msg.stormZ || 0);
          const stormRadius = Number(msg.stormRadius || 9000);
          const myRole = me?.role ?? 'fighter';
          const myPropKind = me?.propKind ?? 'crate';
          const myPropDisguised = Boolean(me?.isDisguised);
          const propHuntPhase = (msg.propHuntPhase as 'hiding' | 'searching') || 'hiding';
          const myTeam = me?.teamId ? teams.find((t) => t.id === me.teamId) ?? null : null;
          const ridingId = engineRef.current?.getRidingWithId() ?? null;
          const driver = ridingId ? players.find((p) => p.id === ridingId) : null;
          mpModeRef.current = mode;

          const infectedCount = Number(msg.infectedCount || 0);
          const survivorCount = Number(msg.survivorCount || 0);
          const roundTimer = Number(msg.roundTimer || 0);

          const serverPvpSec = me?.pvpLockSec ?? 0;
          setMp((prev) => ({
            ...prev,
            inMatch: inMatchRef.current,
            mode,
            roomId: String(msg.roomId || prev.roomId),
            status,
            roundTimer,
            winner: typeof msg.winner === 'string' ? msg.winner : null,
            stormX,
            stormZ,
            stormRadius,
            myRole,
            myPropKind,
            myPropDisguised,
            propHuntPhase,
            infectedCount,
            survivorCount,
            myTeam,
            pvpLockUntil: serverPvpSec > 0 ? Math.max(prev.pvpLockUntil, Date.now() + serverPvpSec * 1000) : 0,
            ridingWithId: ridingId,
            ridingDriverName: driver?.username ?? null,
            ridingVehicleName: driver?.vehicleKind ?? null,
            players,
          }));

          const others = players.filter((p) => p.id !== myIdRef.current);
          engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
          if (mode === 'prop_hunt') {
            engineRef.current?.setPropHuntState(propHuntPhase, myPropDisguised);
          }
          engineRef.current?.setMultiplayerContext(mode, myTeam?.id ?? null, myRole);
          if (mode === 'infection') {
            engineRef.current?.setInfectionStats(infectedCount, survivorCount, roundTimer);
          }
          engineRef.current?.setRemotePlayers(
            others,
            { active: mode === 'battle_royale' && status === 'active', x: stormX, z: stormZ, radius: stormRadius },
            myRole,
            myRole === 'prop' && myPropDisguised ? myPropKind : null
          );
          if (msg.rides && typeof msg.rides === 'object') {
            engineRef.current?.syncMultiplayerRides(
              msg.rides as RideSyncMap,
              Number(msg.serverTime || Date.now()),
              myIdRef.current
            );
          }
        } else if (type === 'ride_finished') {
          const rideId = String(msg.rideId || '') as AmusementRideId;
          if (rideId) engineRef.current?.finishActiveRideFromServer(rideId);
        } else if (type === 'damaged') {
          const amount = Number(msg.amount || 0);
          const cause = String(msg.cause || 'Multiplayer Hit');
          const fromInfected = Boolean(msg.fromInfected);
          engineRef.current?.applyExternalDamage(amount, cause, fromInfected);
        } else if (type === 'respawn') {
          engineRef.current?.respawnPlayer(false);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        myIdRef.current = null;
        inMatchRef.current = false;
        setMp((prev) => ({ ...prev, connected: false }));
        if (!intentionalCloseRef.current && !disposed) {
          // Transparent reconnect so AFK players stay in their room across proxy blips
          reconnectTimer = window.setTimeout(connectWs, 1500);
        } else {
          setMp((prev) => ({
            ...prev,
            inMatch: false,
            myId: null,
            myTeam: null,
            pendingInvite: null,
            attackAlerts: [],
            pvpLockUntil: 0,
            players: [],
            counts: {},
          }));
          clearEngineMultiplayer();
        }
      };
    };

    connectWs();

    const syncTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && inMatchRef.current && engineRef.current) {
        const st = engineRef.current.getPlayerSyncState();
        ws.send(JSON.stringify({ type: 'sync', ...st }));
      }
    }, 66);

    // Lightweight heartbeat every 10s (even when AFK / tab hidden) so server & proxy never drop the player
    const heartbeatTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'heartbeat', afk: document.hidden }));
      }
    }, 10000);

    return () => {
      disposed = true;
      intentionalCloseRef.current = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(syncTimer);
      window.clearInterval(heartbeatTimer);
      if (activeWs) activeWs.close();
    };
  }, [authUserId, authUsername, clearEngineMultiplayer]);

  const handleSignOut = async () => {
    lastJoinRef.current = null;
    const token = authTokenRef.current;
    if (token) {
      await fetch('/api/auth/signout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    await signOutSupabase();
    authTokenRef.current = null;
    setMpOpen(false);
    setAuthUser(null);
  };

  const handleJoinRoom = (mode: MultiplayerMode, roomId: string, teleportZone?: ZoneId) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'join', mode, roomId }));
    }
    if (teleportZone) {
      engineRef.current?.teleportToZone(teleportZone);
    }
  };

  const handleLeaveRoom = () => {
    lastJoinRef.current = null;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'leave' }));
    } else {
      engineRef.current?.exitLobby();
    }
  };

  const handleStartMatch = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'start_match' }));
    }
  };

  const handleSelectProp = (propKind: PropDisguiseKind | 'human') => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'prop_change', propKind }));
    }
  };

  const handleCreateTeam = (name: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'team_create', name }));
    }
  };

  const handleLeaveTeam = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'team_leave' }));
    }
  };

  const handleRespondTeamInvite = (teamId: string, accept: boolean) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'team_respond', teamId, accept }));
    }
    setMp((prev) => ({ ...prev, pendingInvite: null }));
  };

  const handleTeleportToTeammate = (targetId: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'team_tp', targetId }));
    }
  };

  const handleDismissAttackAlert = (alertId: string) => {
    setMp((prev) => ({
      ...prev,
      attackAlerts: prev.attackAlerts.filter((a) => a.id !== alertId),
    }));
  };

  // Start screen flow actions
  const handleStartSingleplayer = (zone: ZoneId) => {
    if (inMatchRef.current) {
      handleLeaveRoom();
    }
    engineRef.current?.startGame();
    engineRef.current?.teleportToZone(zone);
  };

  const handleSelectMultiplayerMode = (mode: MultiplayerMode) => {
    // Non-FFA games place everyone who chose that game into its own off-map lobby room
    engineRef.current?.enterLobby(mode);
    handleJoinRoom(mode, 'lobby');
  };

  const handleJoinFfaMap = (zone: ZoneId) => {
    // Each FFA map acts as its own server — teleport straight there with others who chose that map
    engineRef.current?.startGame();
    handleJoinRoom('foa', zone, zone);
  };

  const handleTeleportInGame = (zone: ZoneId) => {
    engineRef.current?.teleportToZone(zone);
    // Keep FFA players synced with the server for the map they travel to
    if (inMatchRef.current && mpModeRef.current === 'foa') {
      handleJoinRoom('foa', zone);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0b1017]">
      <div ref={mountRef} className="w-full h-full" />
      {!authUser ? (
        <AuthScreen onAuthenticated={(user) => setAuthUser(user)} />
      ) : (
        <>
          <GameHud
            hud={hud}
            onStart={() => engineRef.current?.startGame()}
            onTeleport={handleTeleportInGame}
            onSelectCharacter={(i) => engineRef.current?.selectCharacter(i)}
            onSelectCar={(i) => engineRef.current?.selectCar(i, true)}
            onSelectBike={(i) => engineRef.current?.selectBike(i, true)}
            onSelectBoat={(i) => engineRef.current?.selectBoat(i, true)}
            onSelectAircraft={(i) => engineRef.current?.summonAndEnterAircraft(i)}
            onEquipWeapon={(slot) => engineRef.current?.equipWeapon(slot)}
            onCycleUtility={() => engineRef.current?.cycleUtility(1)}
            onTriggerUtility={() => engineRef.current?.triggerUtility()}
            onToggleVehicle={() => engineRef.current?.toggleEnterExitVehicle()}
            onAircraftAction={(a) => engineRef.current?.triggerAircraftAction(a)}
            onToggleFirstPerson={() => engineRef.current?.toggleFirstPerson()}
            onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
            onRespawn={(atHub) => engineRef.current?.respawnPlayer(atHub)}
            onSkipDeathAnim={() => engineRef.current?.skipDeathAnim()}
            username={authUser.username}
            onSignOut={() => void handleSignOut()}
            multiplayer={mp}
            onToggleMultiplayer={() => setMpOpen((v) => !v)}
            onStartSingleplayer={handleStartSingleplayer}
            onSelectMultiplayerMode={handleSelectMultiplayerMode}
            onJoinFfaMap={handleJoinFfaMap}
            onStartLobbyMatch={handleStartMatch}
            onLeaveLobby={handleLeaveRoom}
            onCreateTeam={handleCreateTeam}
            onLeaveTeam={handleLeaveTeam}
            onRespondTeamInvite={handleRespondTeamInvite}
            onTeleportToTeammate={handleTeleportToTeammate}
            onDismissAttackAlert={handleDismissAttackAlert}
            onCycleSpectate={() => engineRef.current?.cycleSpectateTarget()}
            onSelectProp={handleSelectProp}
            onPropMenuToggle={(open) => engineRef.current?.setPropMenuOpen(open)}
          />
          {mpOpen && hud.started && !hud.inLobby && (
            <MultiplayerPanel
              snapshot={mp}
              currentZone={hud.zone}
              onClose={() => setMpOpen(false)}
              onJoin={handleJoinRoom}
              onLeave={handleLeaveRoom}
              onStartMatch={handleStartMatch}
              onSelectProp={handleSelectProp}
            />
          )}
        </>
      )}
    </div>
  );
}
