import React, { useState } from 'react';
import { Lock, LogIn, User, UserPlus } from 'lucide-react';
import { AuthUser } from '../game/types';
import {
  USERNAME_RE,
  isSupabaseConfigured,
  signInWithUsername,
  signUpWithUsername,
} from '../lib/supabase';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'signin' | 'signup' | null>(null);
  const [error, setError] = useState<string | null>(
    isSupabaseConfigured
      ? null
      : 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
  );

  const submit = async (action: 'signin' | 'signup') => {
    const trimmed = username.trim();
    if (!USERNAME_RE.test(trimmed)) {
      setError('Username must be 3–20 characters (letters, numbers, _ or -).');
      return;
    }
    if (action === 'signup' && (password.length < 6 || password.length > 64)) {
      setError('Password must be 6–64 characters.');
      return;
    }
    if (action === 'signin' && password.length === 0) {
      setError('Enter your password.');
      return;
    }

    setBusy(action);
    setError(null);
    try {
      const result =
        action === 'signup'
          ? await signUpWithUsername(trimmed, password)
          : await signInWithUsername(trimmed, password);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAuthenticated(result.user);
    } catch {
      setError('Could not reach authentication service. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submit('signin');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060a12]/72 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0c121b]/95 p-7 shadow-2xl">
        <div className="text-center mb-6">
          <h1
            className="text-3xl font-bold tracking-tight text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Apex Proving Grounds
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            Enter a username and password to play solo or multiplayer across 9 islands.
          </p>
        </div>

        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-username" className="block text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Pick or enter username"
                maxLength={20}
                className="w-full rounded-lg border border-white/15 bg-white/5 pl-10 pr-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min. 6 chars for sign up)"
                maxLength={64}
                className="w-full rounded-lg border border-white/15 bg-white/5 pl-10 pr-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void submit('signup')}
              className="cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 px-4 py-3 text-sm font-bold text-slate-950 transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>{busy === 'signup' ? 'Creating...' : 'Sign Up'}</span>
            </button>
            <button
              type="submit"
              disabled={busy !== null}
              className="cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-60 px-4 py-3 text-sm font-bold text-white transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>{busy === 'signin' ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
