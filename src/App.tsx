import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { GameHud } from './components/GameHud';
import { MultiplayerPanel } from './components/MultiplayerPanel';
import { GameEngine } from './game/engine';
import {
  AuthUser,
  HudSnapshot,
  MultiplayerMode,
  MultiplayerSnapshot,
  PropDisguiseKind,
  RemotePlayerView,
} from './game/types';
import { UTILITIES } from './game/data';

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
};

const INITIAL_MP: MultiplayerSnapshot = {
  connected: false,
  inMatch: false,
  mode: 'foa',
  roomId: 'main',
  status: 'lobby',
  roundTimer: 180,
  winner: null,
  stormX: 0,
  stormZ: 0,
  stormRadius: 9000,
  myRole: 'fighter',
  myPropKind: 'crate',
  myId: null,
  players: [],
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const myIdRef = useRef<string | null>(null);
  const inMatchRef = useRef(false);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [mpOpen, setMpOpen] = useState(false);
  const [mp, setMp] = useState<MultiplayerSnapshot>(INITIAL_MP);

  const clearEngineMultiplayer = useCallback(() => {
    engineRef.current?.setWeaponLock(null);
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
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Open authenticated WebSocket when signed in (token kept in React memory only)
  useEffect(() => {
    if (!authUser) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      myIdRef.current = null;
      inMatchRef.current = false;
      setMp(INITIAL_MP);
      clearEngineMultiplayer();
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: authUser.token }));
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const type = String(msg.type || '');
      if (type === 'authed') {
        setMp((prev) => ({ ...prev, connected: true }));
      } else if (type === 'joined') {
        const id = String(msg.id || '');
        const mode = String(msg.mode || 'foa') as MultiplayerMode;
        myIdRef.current = id;
        inMatchRef.current = true;
        engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
        setMp((prev) => ({
          ...prev,
          inMatch: true,
          myId: id,
          mode,
          roomId: String(msg.roomId || 'main'),
          myRole: (msg.role as 'fighter' | 'hunter' | 'prop') || 'fighter',
          myPropKind: (msg.propKind as PropDisguiseKind) || 'crate',
        }));
      } else if (type === 'left') {
        myIdRef.current = null;
        inMatchRef.current = false;
        setMp((prev) => ({ ...prev, inMatch: false, myId: null, players: [], winner: null }));
        clearEngineMultiplayer();
      } else if (type === 'state') {
        const players = (Array.isArray(msg.players) ? msg.players : []) as RemotePlayerView[];
        const me = players.find((p) => p.id === myIdRef.current);
        const mode = String(msg.mode || 'foa') as MultiplayerMode;
        const status = (msg.status as 'lobby' | 'active' | 'ended') || 'lobby';
        const stormX = Number(msg.stormX || 0);
        const stormZ = Number(msg.stormZ || 0);
        const stormRadius = Number(msg.stormRadius || 9000);
        const myRole = me?.role ?? 'fighter';
        const myPropKind = me?.propKind ?? 'crate';

        setMp((prev) => ({
          ...prev,
          inMatch: inMatchRef.current,
          mode,
          roomId: String(msg.roomId || prev.roomId),
          status,
          roundTimer: Number(msg.roundTimer || 0),
          winner: typeof msg.winner === 'string' ? msg.winner : null,
          stormX,
          stormZ,
          stormRadius,
          myRole,
          myPropKind,
          players,
        }));

        const others = players.filter((p) => p.id !== myIdRef.current);
        engineRef.current?.setWeaponLock(mode === 'sniper_wars' ? 6 : null);
        engineRef.current?.setRemotePlayers(
          others,
          { active: mode === 'battle_royale' && status === 'active', x: stormX, z: stormZ, radius: stormRadius },
          myRole,
          myRole === 'prop' ? myPropKind : null
        );
      } else if (type === 'damaged') {
        const amount = Number(msg.amount || 0);
        const cause = String(msg.cause || 'Multiplayer Hit');
        engineRef.current?.applyExternalDamage(amount, cause);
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
      setMp((prev) => ({ ...prev, connected: false, inMatch: false, myId: null, players: [] }));
      clearEngineMultiplayer();
    };

    const syncTimer = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN && inMatchRef.current && engineRef.current) {
        const st = engineRef.current.getPlayerSyncState();
        ws.send(JSON.stringify({ type: 'sync', ...st }));
      }
    }, 66);

    return () => {
      window.clearInterval(syncTimer);
      ws.close();
    };
  }, [authUser, clearEngineMultiplayer]);

  const handleSignOut = async () => {
    const token = authUser?.token;
    if (token) {
      await fetch('/api/auth/signout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setMpOpen(false);
    setAuthUser(null);
  };

  const handleJoinRoom = (mode: MultiplayerMode, roomId: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'join', mode, roomId }));
    }
  };

  const handleLeaveRoom = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'leave' }));
    }
  };

  const handleStartMatch = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'start_match' }));
    }
  };

  const handleSelectProp = (propKind: PropDisguiseKind) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'prop_change', propKind }));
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
            onTeleport={(z) => engineRef.current?.teleportToZone(z)}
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
          />
          {mpOpen && (
            <MultiplayerPanel
              snapshot={mp}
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
