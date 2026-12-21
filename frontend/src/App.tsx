import { useEffect, useState } from 'react';
import type { Hex } from 'viem';
import { Toaster, toast } from 'sonner';
import { LandingGate } from './components/LandingGate';
import { OnboardingWizard } from './components/OnboardingWizard';
import { Shell, type NavTab } from './components/Shell';
import { TreasuryView } from './components/TreasuryView';
import { StreamsView } from './components/StreamsView';
import { MyPayView, type PendingInvite } from './components/MyPayView';
import { SolvencyView } from './components/SolvencyView';
import { clearAutoConnect, connectSignet, tryReconnectSignet, type SignetSession } from './lib/signetClient';
import {
  fetchProfile,
  fetchProject,
  type EmployerProject,
  type UserProfile,
} from './lib/supabase';

function parseInviteFromUrl(): PendingInvite | null {
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const inviteId = hashParams.get('invite') ?? searchParams.get('invite');
    const secret = hashParams.get('secret') ?? searchParams.get('secret');
    if (inviteId !== null && /^\d+$/.test(inviteId) && secret && /^0x[a-fA-F0-9]{64}$/.test(secret)) {
      return { inviteId, secret: secret as Hex };
    }
  } catch {
    // ignore
  }
  return null;
}

export default function App() {
  const initialInvite = parseInviteFromUrl();
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(initialInvite);
  const [enteredApp, setEnteredApp] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>(initialInvite ? 'mypay' : 'treasury');
  const [session, setSession] = useState<SignetSession | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [project, setProject] = useState<EmployerProject | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [sealedAll, setSealedAll] = useState(true);

  const [restoring, setRestoring] = useState(
    () => typeof window !== 'undefined' && window.localStorage.getItem('signet:autoconnect') === '1',
  );

  async function hydrateSession(next: SignetSession, silent = false) {
    const existingProfile = await fetchProfile(next.address);
    const existingProject =
      existingProfile?.onboarding_completed && existingProfile.role === 'employer'
        ? await fetchProject(next.address)
        : null;

    setSession(next);
    setProfile(existingProfile);
    setProject(existingProject);

    if (existingProfile?.onboarding_completed) {
      const savedTab =
        typeof window !== 'undefined'
          ? (window.sessionStorage.getItem('signet:active_tab') as NavTab | null)
          : null;

      if (existingProfile.role === 'employer') {
        setActiveTab(pendingInvite ? 'mypay' : savedTab || 'treasury');
      } else {
        setActiveTab(savedTab === 'solvency' ? 'solvency' : 'mypay');
      }
      setEnteredApp(true);
      if (!silent) toast.success(`Welcome back, ${existingProfile.display_name}`);
    } else {
      setEnteredApp(false);
      if (!silent) toast('Complete your profile setup to enter');
    }
  }

  useEffect(() => {
    if (enteredApp) {
      try {
        window.sessionStorage.setItem('signet:active_tab', activeTab);
      } catch {
        // ignore
      }
    }
  }, [activeTab, enteredApp]);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      if (!restoring) return;
      try {
        const next = await tryReconnectSignet();
        if (!cancelled && next) {
          await hydrateSession(next, true);
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    }
    restore();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (initialInvite) {
      toast('Position invite detected — connect your wallet to set up your profile');
    }
  }, []);

  function handleClearInvite() {
    setPendingInvite(null);
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // ignore
    }
  }

  async function handleConnect() {
    setConnecting(true);
    try {
      const next = await connectSignet();
      await hydrateSession(next, false);
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Wallet connection failed');
    } finally {
      setConnecting(false);
    }
  }

  function handleOnboardingComplete(nextProfile: UserProfile, nextProject: EmployerProject | null) {
    setProfile(nextProfile);
    setProject(nextProject);
    setActiveTab(nextProfile.role === 'employee' ? 'mypay' : 'streams');
    handleClearInvite();
    setEnteredApp(true);
  }

  function handleDisconnect() {
    clearAutoConnect();
    try {
      window.sessionStorage.removeItem('signet:active_tab');
    } catch {
      // ignore
    }
    setSession(null);
    setProfile(null);
    setProject(null);
    setSealedAll(true);
    setEnteredApp(false);
    toast('Session sealed and disconnected');
  }

  const needsOnboarding = Boolean(session && (!profile || !profile.onboarding_completed));

  return (
    <>
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#0E1522',
            border: '1px solid #223049',
            color: '#EDF2F7',
          },
        }}
      />

      {restoring ? (
        <div className="min-h-dvh bg-[var(--bg)] text-[var(--text-muted)] flex items-center justify-center font-mono-num text-xs">
          Restoring encrypted session…
        </div>
      ) : needsOnboarding && session ? (
        <OnboardingWizard
          session={session}
          initialInvite={pendingInvite}
          onComplete={handleOnboardingComplete}
          onDisconnect={handleDisconnect}
        />
      ) : !enteredApp ? (
        <LandingGate
          connecting={connecting}
          onConnect={handleConnect}
          onEnterReadOnly={() => setEnteredApp(true)}
        />
      ) : (
        <Shell
          activeTab={activeTab}
          onTabChange={setActiveTab}
          session={session}
          connecting={connecting}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          sealedAll={sealedAll}
          onToggleSealAll={() => setSealedAll((s) => !s)}
          role={profile?.role}
        >
          {profile && (
            <div className="well px-4 py-2.5 mb-5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                {profile.avatar_url ? (
                  <img
                    src={profile.avatar_url}
                    alt={profile.display_name}
                    className="h-7 w-7 rounded-full object-cover border border-[var(--line)]"
                  />
                ) : (
                  <div className="h-7 w-7 rounded-full bg-[var(--surface)] border border-[var(--line)] flex items-center justify-center font-semibold text-[var(--accent)]">
                    {profile.display_name[0]?.toUpperCase()}
                  </div>
                )}
                <div>
                  <span className="font-semibold text-[var(--text)]">{profile.display_name}</span>
                  <span className="text-[var(--text-muted)]"> · {profile.role === 'employer' ? (project?.name || 'Employer') : 'Employee'}</span>
                </div>
              </div>
              <span className="font-mono-num uppercase tracking-wider text-[var(--accent)]">
                {profile.role}
              </span>
            </div>
          )}

          {activeTab === 'treasury' && (
            <TreasuryView
              session={session}
              sealedAll={sealedAll}
              onRevealAll={() => setSealedAll(false)}
            />
          )}
          {activeTab === 'streams' && (
            <StreamsView session={session} sealedAll={sealedAll} defaultTaxPercent={project?.default_tax_percent} />
          )}
          {activeTab === 'mypay' && (
            <MyPayView
              session={session}
              sealedAll={sealedAll}
              onRevealAll={() => setSealedAll(false)}
              pendingInvite={pendingInvite}
              onClearInvite={handleClearInvite}
            />
          )}
          {activeTab === 'solvency' && <SolvencyView session={session} />}
        </Shell>
      )}
    </>
  );
}
