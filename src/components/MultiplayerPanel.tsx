import React, { useState } from 'react';
import {
  Crosshair,
  Crown,
  Eye,
  Flame,
  Play,
  ShieldAlert,
  Swords,
  Users,
  X,
} from 'lucide-react';
import { MultiplayerMode, MultiplayerSnapshot, PropDisguiseKind } from '../game/types';

interface MultiplayerPanelProps {
  snapshot: MultiplayerSnapshot;
  onClose: () => void;
  onJoin: (mode: MultiplayerMode, roomId: string) => void;
  onLeave: () => void;
  onStartMatch: () => void;
  onSelectProp: (prop: PropDisguiseKind) => void;
}

const MODES: Array<{
  id: MultiplayerMode;
  name: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
  color: string;
}> = [
  { id: 'foa', name: 'FOA', desc: 'Free-for-all chaos · instant respawn', icon: Flame, color: 'text-amber-400' },
  { id: 'battle_royale', name: 'Battle Royale', desc: 'Shrinking storm circle · 1 life', icon: ShieldAlert, color: 'text-purple-400' },
  { id: 'last_man_standing', name: 'Last Man Standing', desc: 'No storm · last survivor wins', icon: Crown, color: 'text-emerald-400' },
  { id: 'sniper_wars', name: 'Sniper Wars', desc: 'Sniper rifles locked · high damage', icon: Crosshair, color: 'text-sky-400' },
  { id: 'prop_hunt', name: 'Prop Hunt', desc: 'Props disguise · hunters track them', icon: Eye, color: 'text-rose-400' },
];

const PROPS: Array<{ id: PropDisguiseKind; label: string }> = [
  { id: 'crate', label: 'Crate' },
  { id: 'barrel', label: 'Barrel' },
  { id: 'rock', label: 'Rock' },
  { id: 'tree', label: 'Tree' },
  { id: 'cone', label: 'Cone' },
  { id: 'car_prop', label: 'Car' },
];

export const MultiplayerPanel: React.FC<MultiplayerPanelProps> = ({
  snapshot,
  onClose,
  onJoin,
  onLeave,
  onStartMatch,
  onSelectProp,
}) => {
  const [selectedMode, setSelectedMode] = useState<MultiplayerMode>(snapshot.mode);
  const [roomInput, setRoomInput] = useState(snapshot.roomId || 'main');

  const sortedPlayers = [...snapshot.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const aliveCount = snapshot.players.filter((p) => p.alive).length;

  return (
    <div className="pointer-events-auto fixed top-24 right-4 z-40 w-[min(420px,92vw)] max-h-[75vh] overflow-y-auto hud-scroll rounded-2xl border border-white/15 bg-[#0c121b]/95 p-4 shadow-2xl">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Swords className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
            Multiplayer Modes
          </h2>
        </div>
        <button
          onClick={onClose}
          className="cursor-pointer rounded-md p-1 text-slate-400 hover:text-white hover:bg-white/10"
          aria-label="Close multiplayer panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Selection */}
      <div className="grid grid-cols-1 gap-1.5 mb-3">
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = (snapshot.inMatch ? snapshot.mode : selectedMode) === m.id;
          return (
            <button
              key={m.id}
              onClick={() => setSelectedMode(m.id)}
              className={`cursor-pointer flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                active
                  ? 'border-amber-400 bg-amber-500/18 text-white'
                  : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${m.color}`} />
              <div className="min-w-0">
                <div className="text-xs font-bold">{m.name}</div>
                <div className="text-[11px] text-slate-400 truncate">{m.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Room Controls */}
      <div className="flex items-center gap-2 mb-3">
        <input
          type="text"
          value={roomInput}
          onChange={(e) => setRoomInput(e.target.value)}
          placeholder="Room (e.g. main)"
          maxLength={20}
          className="flex-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
        />
        <button
          onClick={() => onJoin(selectedMode, roomInput.trim() || 'main')}
          className="cursor-pointer rounded-lg bg-amber-500 hover:bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 whitespace-nowrap"
        >
          {snapshot.inMatch ? 'Switch' : 'Join'}
        </button>
        {snapshot.inMatch && (
          <button
            onClick={onLeave}
            className="cursor-pointer rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-2 text-xs font-semibold text-rose-200"
          >
            Leave
          </button>
        )}
      </div>

      {/* Active Room Info */}
      {snapshot.inMatch && (
        <div className="space-y-3 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-sky-400" />
              Room <span className="font-mono text-white">{snapshot.roomId}</span> · {aliveCount}/{snapshot.players.length} alive
            </span>
            <span className="font-mono tabular-nums text-amber-300">
              {snapshot.status === 'active'
                ? `${snapshot.roundTimer}s`
                : snapshot.status === 'ended'
                ? `Winner: ${snapshot.winner ?? '—'}`
                : 'Lobby'}
            </span>
          </div>

          {snapshot.status === 'lobby' && (
            <button
              onClick={onStartMatch}
              className="w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 py-2 text-xs font-bold text-slate-950"
            >
              <Play className="w-3.5 h-3.5" />
              Start Match
            </button>
          )}

          {snapshot.mode === 'prop_hunt' && snapshot.myRole === 'prop' && (
            <div className="rounded-lg border border-purple-500/35 bg-purple-500/10 p-2.5">
              <div className="text-[11px] font-semibold text-purple-200 mb-1.5">Choose Prop Disguise</div>
              <div className="grid grid-cols-3 gap-1.5">
                {PROPS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => onSelectProp(p.id)}
                    className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium ${
                      snapshot.myPropKind === p.id
                        ? 'border-purple-400 bg-purple-500/35 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg border border-white/10 bg-white/5 overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 px-2.5 py-1.5 text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/10">
              <span>Player</span>
              <span>Role</span>
              <span>K/D</span>
              <span>HP</span>
            </div>
            <div className="divide-y divide-white/5 max-h-40 overflow-y-auto hud-scroll">
              {sortedPlayers.map((p) => (
                <div
                  key={p.id}
                  className={`grid grid-cols-[1fr_auto_auto_auto] gap-2 items-center px-2.5 py-1.5 text-xs ${
                    p.id === snapshot.myId ? 'bg-amber-500/10' : ''
                  }`}
                >
                  <span className="truncate flex items-center gap-1.5 text-white">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                    {p.username}
                  </span>
                  <span className="text-[10px] uppercase text-slate-300">
                    {p.role === 'fighter' ? (p.alive ? 'alive' : 'out') : p.role}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-amber-300">
                    {p.kills}/{p.deaths}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-emerald-300">
                    {p.alive ? p.hp : 0}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
