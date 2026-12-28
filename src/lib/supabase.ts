import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthUser } from '../game/types';

export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,20}$/;

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const supabasePublishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    // Keep session tokens in JS/React memory only (never localStorage/sessionStorage).
    client = createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

/**
 * Deterministically maps a case-insensitive username to a synthetic email
 * so players register and sign in with username + password while using Supabase Auth.
 */
export function usernameToSyntheticEmail(username: string): string {
  const normalized = username.trim().toLowerCase();
  return `u.${normalized}.p@players.example.com`;
}

export type AuthActionResult =
  | { ok: true; user: AuthUser }
  | { ok: false; error: string };

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /relation .*profiles.* does not exist|could not find the table/i.test(err.message ?? '')
  );
}

function isMissingFunctionError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42883' ||
    err.code === 'PGRST202' ||
    /could not find the function/i.test(err.message ?? '')
  );
}

function isDuplicateError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '23505' ||
    err.code === 'user_already_exists' ||
    /already registered|already exists|duplicate key|unique constraint/i.test(err.message ?? '')
  );
}

async function checkUsernameTaken(supabase: SupabaseClient, username: string): Promise<'taken' | 'available' | 'missing_rpc'> {
  const { data, error } = await supabase.rpc('is_username_taken', {
    p_username: username.trim(),
  });
  if (error) {
    if (isMissingFunctionError(error)) return 'missing_rpc';
    // Do not block signup on a transient RPC check; the unique DB constraint still enforces uniqueness.
    return 'available';
  }
  return data === true ? 'taken' : 'available';
}

export async function signUpWithUsername(rawUsername: string, password: string): Promise<AuthActionResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }

  const trimmed = rawUsername.trim();
  if (!USERNAME_RE.test(trimmed)) {
    return {
      ok: false,
      error: 'Username must be 3–20 characters (letters, numbers, _ or -).',
    };
  }
  if (password.length < 6 || password.length > 64) {
    return {
      ok: false,
      error: 'Password must be 6–64 characters.',
    };
  }

  // Case-insensitive duplicate check before creating the Auth user
  const availability = await checkUsernameTaken(supabase, trimmed);
  if (availability === 'taken') {
    return {
      ok: false,
      error: 'That username is already taken (ignoring capitalization). Try Sign In or pick another.',
    };
  }

  const email = usernameToSyntheticEmail(trimmed);
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { username: trimmed },
    },
  });

  if (error) {
    if (isDuplicateError(error)) {
      return {
        ok: false,
        error: 'That username is already taken (ignoring capitalization). Try Sign In or pick another.',
      };
    }
    if (/database error saving new user/i.test(error.message)) {
      const recheck = await checkUsernameTaken(supabase, trimmed);
      if (recheck === 'taken') {
        return {
          ok: false,
          error: 'That username is already taken (ignoring capitalization). Try Sign In or pick another.',
        };
      }
      return {
        ok: false,
        error: 'Could not save user profile in Supabase. Make sure supabase/schema.sql has been run.',
      };
    }
    return { ok: false, error: error.message || 'Could not create account.' };
  }

  if (!data.user || !data.session) {
    return {
      ok: false,
      error:
        'Account created, but no session was returned. Disable "Confirm email" in Supabase Authentication → Providers → Email so username sign-up works immediately.',
    };
  }

  // Ensure the profile row exists even if the database trigger was not yet run
  const { data: existingProfile, error: selectErr } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', data.user.id)
    .maybeSingle();

  if (selectErr && isMissingTableError(selectErr)) {
    await supabase.auth.signOut().catch(() => {});
    return {
      ok: false,
      error: 'Supabase profiles table is missing. Run supabase/schema.sql in your Supabase SQL Editor first.',
    };
  }

  let finalUsername = existingProfile?.username ?? trimmed;
  if (!existingProfile) {
    const { data: inserted, error: insertErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: data.user.id,
          username: trimmed,
          username_lower: trimmed.toLowerCase(),
        },
        { onConflict: 'id' }
      )
      .select('username')
      .single();

    if (insertErr) {
      await supabase.auth.signOut().catch(() => {});
      if (isDuplicateError(insertErr)) {
        return {
          ok: false,
          error: 'That username is already taken (ignoring capitalization). Try Sign In or pick another.',
        };
      }
      return {
        ok: false,
        error: 'Account created, but failed to link your username profile. Check supabase/schema.sql.',
      };
    }
    finalUsername = inserted.username;
  }

  return {
    ok: true,
    user: {
      id: data.user.id,
      username: finalUsername,
      token: data.session.access_token,
    },
  };
}

export async function signInWithUsername(rawUsername: string, password: string): Promise<AuthActionResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }

  const trimmed = rawUsername.trim();
  if (!USERNAME_RE.test(trimmed) || !password) {
    return {
      ok: false,
      error: 'Enter a valid username (3–20 characters) and password.',
    };
  }

  const email = usernameToSyntheticEmail(trimmed);
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user || !data.session) {
    if (error && /email not confirmed/i.test(error.message)) {
      return {
        ok: false,
        error:
          'Email confirmation is enabled in Supabase. Disable "Confirm email" in Authentication → Providers → Email.',
      };
    }
    return { ok: false, error: 'Invalid username or password.' };
  }

  // Load the canonical display username from the user's Supabase profile
  const { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', data.user.id)
    .maybeSingle();

  let displayUsername =
    profile?.username ||
    (typeof data.user.user_metadata?.username === 'string' && USERNAME_RE.test(data.user.user_metadata.username)
      ? data.user.user_metadata.username
      : trimmed);

  // If the table exists but the row was never created, link it now
  if (!profileErr && !profile) {
    const { data: created } = await supabase
      .from('profiles')
      .insert({
        id: data.user.id,
        username: displayUsername,
        username_lower: displayUsername.toLowerCase(),
      })
      .select('username')
      .maybeSingle();
    if (created?.username) {
      displayUsername = created.username;
    }
  }

  return {
    ok: true,
    user: {
      id: data.user.id,
      username: displayUsername,
      token: data.session.access_token,
    },
  };
}

export async function signOutSupabase(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  await supabase.auth.signOut().catch(() => {});
}
