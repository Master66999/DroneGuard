import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
const supabaseUrl = metaEnv?.VITE_SUPABASE_URL?.trim() || '';
const supabaseKey = metaEnv?.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 5,
        },
      },
    })
  : null;

export interface RealtimeChangeHandlers {
  onChange?: (table: string, eventType: string) => void;
  onStatus?: (status: string) => void;
}

let channelSeq = 0;

/**
 * Subscribe to live Postgres changes on DroneGuard operational tables
 * published via the `supabase_realtime` publication.
 */
export function subscribeToDroneGuardRealtime(handlers: RealtimeChangeHandlers): () => void {
  if (!supabase) return () => {};

  const channelName = `droneguard-live-ops-${++channelSeq}`;
  const channel: RealtimeChannel = supabase
    .channel(channelName)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, (payload) => {
      handlers.onChange?.('events', payload.eventType);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'alerts' }, (payload) => {
      handlers.onChange?.('alerts', payload.eventType);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'drones' }, (payload) => {
      handlers.onChange?.('drones', payload.eventType);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'telemetry' }, (payload) => {
      handlers.onChange?.('telemetry', payload.eventType);
    })
    .subscribe((status) => {
      handlers.onStatus?.(status);
    });

  return () => {
    void supabase.removeChannel(channel);
  };
}
