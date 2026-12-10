import React, { useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Cloud, KeyRound, LogOut, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { api } from '../services/api';
import { useToast } from './Toast';

interface Props {
  open: boolean;
  onClose: () => void;
  session: Session | null;
  realtimeStatus: string;
}

export const SupabaseAuthModal: React.FC<Props> = ({
  open,
  onClose,
  session,
  realtimeStatus,
}) => {
  const { pushToast } = useToast();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      pushToast('error', 'Supabase is not configured in frontend/.env');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        pushToast('success', 'Signed in to Supabase Operator Session.');
        onClose();
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        if (data.session) {
          pushToast('success', 'Operator account created and signed in.');
          onClose();
        } else {
          pushToast('info', 'Account created. Check your email if confirmation is enabled.');
        }
      }
    } catch (err: any) {
      pushToast('error', err.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    setBusy(true);
    try {
      await supabase.auth.signOut();
      pushToast('info', 'Signed out of Supabase Operator Session.');
    } catch (err: any) {
      pushToast('error', err.message || 'Failed to sign out');
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncSupabase(session?.access_token);
      if (res.synced) {
        pushToast('success', res.message);
      } else {
        pushToast('info', res.message);
      }
    } catch (err: any) {
      pushToast('error', err.message || 'Cloud sync failed');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Supabase Cloud & Operator Session"
    >
      <div className="w-full max-w-md rounded-md border border-[#272B33] bg-[#121417] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-[#272B33] pb-3">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-[#38B583]" />
            <h2 className="text-sm font-semibold text-[#ECEFF4]">
              Supabase Cloud & Operator Auth
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#8B929E] hover:bg-[#1A1D22] hover:text-[#ECEFF4]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 rounded border border-[#272B33] bg-[#0B0C0E] p-3 font-mono text-[11px] text-[#8B929E] space-y-1">
          <div className="flex items-center justify-between">
            <span>SDK Status:</span>
            <span className={isSupabaseConfigured ? 'text-[#38B583]' : 'text-[#E05252]'}>
              {isSupabaseConfigured ? 'CONFIGURED' : 'UNCONFIGURED'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Realtime Channel:</span>
            <span className="text-[#ECEFF4]">{realtimeStatus.toUpperCase()}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Auth Session:</span>
            <span className={session ? 'text-[#38B583]' : 'text-[#E5854B]'}>
              {session ? 'AUTHENTICATED' : 'READ-ONLY ANON'}
            </span>
          </div>
        </div>

        {session ? (
          <div className="space-y-4">
            <div className="rounded border border-[#38B583]/30 bg-[#38B583]/5 p-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-[#ECEFF4]">
                <ShieldCheck className="h-4 w-4 text-[#38B583]" />
                <span>{session.user.email || 'Authenticated Operator'}</span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-[#8B929E]">
                User ID: {session.user.id}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded bg-[#E5854B] px-3 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#ea9662] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync to Supabase'}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-2 text-xs text-[#ECEFF4] hover:border-[#E05252]/60"
              >
                <LogOut className="h-3.5 w-3.5 text-[#E05252]" />
                Sign Out
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex rounded border border-[#272B33] bg-[#0B0C0E] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`flex-1 rounded py-1.5 font-medium ${
                  mode === 'signin' ? 'bg-[#1A1D22] text-[#ECEFF4]' : 'text-[#8B929E]'
                }`}
              >
                Operator Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className={`flex-1 rounded py-1.5 font-medium ${
                  mode === 'signup' ? 'bg-[#1A1D22] text-[#ECEFF4]' : 'text-[#8B929E]'
                }`}
              >
                Create Account
              </button>
            </div>

            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                Operator Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@droneguard.local"
                className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-mono text-[10px] uppercase text-[#8B929E]">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded border border-[#272B33] bg-[#0B0C0E] px-3 py-1.5 text-xs text-[#ECEFF4] focus:border-[#E5854B] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy || !isSupabaseConfigured}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded bg-[#E5854B] px-3 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#ea9662] disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {busy
                ? 'Connecting...'
                : mode === 'signin'
                ? 'Sign In via Supabase Auth'
                : 'Register Operator'}
            </button>

            <p className="text-[11px] leading-relaxed text-[#8B929E]">
              Monitoring and Realtime streams stay active in read-only mode without sign-in. Sign
              in to unlock authenticated RLS writes to Supabase Postgres.
            </p>
          </form>
        )}
      </div>
    </div>
  );
};
