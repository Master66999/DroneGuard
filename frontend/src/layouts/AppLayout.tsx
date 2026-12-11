import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Radio,
  Film,
  ShieldAlert,
  Search,
  Bot,
  Settings,
  Bell,
  Building2,
  Shield,
  BatteryCharging,
  ChevronRight,
  Cloud,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { api } from '../services/api';
import { isSupabaseConfigured, subscribeToDroneGuardRealtime, supabase } from '../lib/supabase';
import { SupabaseAuthModal } from '../components/SupabaseAuthModal';
import type { DroneStatus, SecurityAlert } from '../types';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/live', label: 'Live Feed', icon: Radio },
  { to: '/videos', label: 'Vision Lab', icon: Film },
  { to: '/alerts', label: 'Incidents', icon: ShieldAlert },
  { to: '/agent', label: 'AI Analyst', icon: Bot },
];

export const AppLayout: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [propertyName, setPropertyName] = useState('Apex Industrial Warehouse');
  const [drone, setDrone] = useState<DroneStatus | null>(null);
  const [openAlerts, setOpenAlerts] = useState<SecurityAlert[]>([]);
  const [openAlertCount, setOpenAlertCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [supabaseSession, setSupabaseSession] = useState<Session | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<string>(
    isSupabaseConfigured ? 'connecting' : 'offline'
  );
  const navigate = useNavigate();

  const refreshShell = async () => {
    try {
      const [settings, mon, alerts] = await Promise.all([
        api.getSettings(),
        api.getMonitoringStatus(),
        api.getAlerts({ status: 'open' }),
      ]);
      setPropertyName(settings.property_name);
      setDrone(mon.drone);
      setOpenAlertCount(alerts.length);
      setOpenAlerts(alerts.slice(0, 6));
    } catch {
      // keep existing state on transient error
    }
  };

  useEffect(() => {
    refreshShell();
    const timer = setInterval(refreshShell, 10000);

    let unsubAuth: (() => void) | undefined;
    if (supabase) {
      supabase.auth.getSession().then(({ data }) => {
        setSupabaseSession(data.session ?? null);
      });
      const { data: sub } = supabase.auth.onAuthStateChange((_evt, sess) => {
        setSupabaseSession(sess ?? null);
      });
      unsubAuth = () => sub.subscription.unsubscribe();
    }

    const unsubRealtime = subscribeToDroneGuardRealtime({
      onChange: () => {
        void refreshShell();
      },
      onStatus: (status) => setRealtimeStatus(status.toLowerCase()),
    });

    const handleAlertsRefresh = () => {
      void refreshShell();
    };
    window.addEventListener('droneguard:alerts-updated', handleAlertsRefresh);

    return () => {
      clearInterval(timer);
      window.removeEventListener('droneguard:alerts-updated', handleAlertsRefresh);
      unsubAuth?.();
      unsubRealtime();
    };
  }, []);

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    navigate(trimmed ? `/agent?q=${encodeURIComponent(trimmed)}` : '/agent');
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0C0E] text-[#ECEFF4]">
      {/* Top Command Deck */}
      <header className="sticky top-0 z-30 border-b border-[#272B33] bg-[#0B0C0E]/95 backdrop-blur">
        {/* Upper Utility & Identity Band */}
        <div className="flex h-12 items-center justify-between gap-4 border-b border-[#272B33]/80 px-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded border border-[#E5854B]/50 bg-[#E5854B]/10">
                <Shield className="h-3.5 w-3.5 text-[#E5854B]" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-[#ECEFF4]">
                DroneGuard
              </span>
              <span className="rounded border border-[#272B33] bg-[#121417] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#E5854B]">
                OPS
              </span>
            </div>

            <ChevronRight className="hidden sm:block h-3.5 w-3.5 text-[#5C6370]" />

            <div className="hidden sm:flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs">
              <Building2 className="h-3 w-3 text-[#8B929E]" />
              <select
                value={propertyName}
                onChange={(e) => setPropertyName(e.target.value)}
                className="bg-transparent font-medium text-[#ECEFF4] focus:outline-none"
                aria-label="Current property selector"
              >
                <option value={propertyName} className="bg-[#121417]">
                  {propertyName}
                </option>
                <option value="Apex Logistics Annex B" className="bg-[#121417]">
                  Apex Logistics Annex B
                </option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <form onSubmit={handleGlobalSearch} className="relative hidden md:block w-72">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C6370]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Query events, gates, IDs..."
                className="w-full rounded border border-[#272B33] bg-[#121417] py-1 pl-8 pr-3 text-xs text-[#ECEFF4] placeholder-[#5C6370] focus:border-[#E5854B] focus:outline-none"
              />
            </form>

            {/* Live Drone Pill */}
            <div className="hidden lg:flex items-center gap-2 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 font-mono text-[11px]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  drone?.status === 'patrolling' ? 'bg-[#38B583]' : 'bg-[#E5854B]'
                }`}
              />
              <span className="text-[#ECEFF4]">{drone?.drone_name.split(' ')[0] || 'Sentinel-01'}</span>
              <span className="text-[#5C6370]">|</span>
              <span className="text-[#38B583]">
                <BatteryCharging className="mr-0.5 inline h-3 w-3" />
                {drone ? `${drone.battery_level.toFixed(0)}%` : '--'}
              </span>
            </div>

            {/* Alert Drawer Trigger */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs text-[#8B929E] hover:border-[#E5854B]/60 hover:text-[#ECEFF4]"
                aria-label="Notifications"
              >
                <Bell className="h-3.5 w-3.5" />
                {openAlertCount > 0 && (
                  <span className="font-mono text-[10px] font-semibold text-[#E05252]">
                    {openAlertCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-md border border-[#272B33] bg-[#121417] p-3 shadow-2xl z-40">
                  <div className="mb-2 flex items-center justify-between border-b border-[#272B33] pb-2 text-xs font-semibold text-[#ECEFF4]">
                    <span>Active Security Queue</span>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        navigate('/alerts');
                      }}
                      className="font-mono text-[11px] text-[#E5854B] hover:underline"
                    >
                      Open Triage
                    </button>
                  </div>
                  {openAlerts.length === 0 ? (
                    <p className="py-3 text-xs text-[#8B929E]">All alerts resolved.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {openAlerts.map((a) => (
                        <button
                          key={a.id}
                          onClick={() => {
                            setNotifOpen(false);
                            navigate('/alerts');
                          }}
                          className="w-full rounded border border-[#272B33] bg-[#1A1D22] p-2 text-left hover:border-[#E5854B]/50"
                        >
                          <div className="text-xs font-medium text-[#ECEFF4] truncate">{a.title}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-[#8B929E]">
                            {a.location || 'Perimeter'} · {a.severity.toUpperCase()}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-2.5 py-1 text-xs hover:border-[#E5854B]/60"
              title="Supabase Cloud & Operator Session"
            >
              <Cloud
                className={`h-3.5 w-3.5 ${
                  realtimeStatus === 'subscribed' || isSupabaseConfigured
                    ? 'text-[#38B583]'
                    : 'text-[#8B929E]'
                }`}
              />
              <span className="hidden sm:inline font-mono text-[10px] text-[#ECEFF4]">
                {supabaseSession
                  ? supabaseSession.user.email?.split('@')[0] || 'SIGNED IN'
                  : isSupabaseConfigured
                  ? 'SUPABASE'
                  : 'LOCAL'}
              </span>
            </button>

            <NavLink
              to="/settings"
              title="Settings & Policy"
              aria-label="Settings"
              className={({ isActive }) =>
                `flex items-center justify-center rounded border px-2 py-1 text-xs transition-colors ${
                  isActive
                    ? 'border-[#E5854B]/60 bg-[#1A1D22] text-[#E5854B]'
                    : 'border-[#272B33] bg-[#121417] text-[#8B929E] hover:border-[#E5854B]/60 hover:text-[#ECEFF4]'
                }`
              }
            >
              <Settings className="h-3.5 w-3.5" />
            </NavLink>

            <div className="flex items-center gap-1.5 rounded border border-[#272B33] bg-[#121417] px-2 py-1 text-xs">
              <span className="font-mono text-[10px] font-semibold text-[#E5854B]">OPS</span>
              <span className="hidden sm:inline text-[#8B929E]">Lead</span>
            </div>
          </div>
        </div>

        {/* Horizontal Mission Navigation Ribbon */}
        <nav className="flex items-center gap-1 overflow-x-auto px-5 py-1.5 bg-[#121417]">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `inline-flex shrink-0 items-center gap-2 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-[#1A1D22] text-[#ECEFF4] border border-[#E5854B]/50'
                    : 'text-[#8B929E] hover:bg-[#1A1D22]/60 hover:text-[#ECEFF4] border border-transparent'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className={`h-3.5 w-3.5 ${isActive ? 'text-[#E5854B]' : 'text-[#5C6370]'}`} />
                  <span>{label}</span>
                  {label === 'Incidents' && openAlertCount > 0 && (
                    <span className="rounded bg-[#E05252]/20 px-1 py-0.2 font-mono text-[10px] font-semibold text-[#E05252]">
                      {openAlertCount}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-5 py-5">
        <Outlet />
      </main>

      {/* Precision Telemetry Status Strip */}
      <footer className="sticky bottom-0 z-20 flex h-7 items-center justify-between border-t border-[#272B33] bg-[#08090B] px-5 font-mono text-[10px] text-[#8B929E]">
        <div className="flex items-center gap-4 truncate">
          <span className="flex items-center gap-1.5 text-[#38B583]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#38B583]" />
            SYSTEM NOMINAL
          </span>
          <span className="hidden sm:inline text-[#5C6370]">|</span>
          <span className="hidden sm:inline truncate">SITE: {propertyName}</span>
          <span className="hidden md:inline text-[#5C6370]">|</span>
          <span className="hidden md:inline">
            POS: {drone ? `${drone.latitude.toFixed(4)}, ${drone.longitude.toFixed(4)}` : '--'}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {isSupabaseConfigured && (
            <>
              <span className="hidden md:inline text-[#38B583]">
                SUPABASE: {realtimeStatus.toUpperCase()}
              </span>
              <span className="hidden md:inline text-[#5C6370]">|</span>
            </>
          )}
          <span>STATUS: {(drone?.status || 'standby').toUpperCase()}</span>
          <span className="text-[#5C6370]">|</span>
          <span className="text-[#E5854B]">DRONEGUARD ENGINE v1.0</span>
        </div>
      </footer>

      <SupabaseAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        session={supabaseSession}
        realtimeStatus={realtimeStatus}
      />
    </div>
  );
};
