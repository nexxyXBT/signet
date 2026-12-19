import type { ReactNode } from 'react';
import {
  SignetMark,
  VaultIcon,
  StreamsIcon,
  PayIcon,
  ShieldIcon,
  LockIcon,
  UnlockIcon,
  EnclaveIcon,
} from './Icons';
import type { SignetSession } from '../lib/signetClient';
import type { UserRole } from '../lib/supabase';
import { ADDRESSES } from '../lib/contracts';

export type NavTab = 'treasury' | 'streams' | 'mypay' | 'solvency';

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  mobileTitle: string;
  desktopTitle: string;
  icon: typeof VaultIcon;
}[] = [
  { id: 'treasury', label: 'Treasury', mobileTitle: 'Treasury', desktopTitle: 'Treasury', icon: VaultIcon },
  { id: 'streams', label: 'Streams', mobileTitle: 'Streams', desktopTitle: 'Salary Streams', icon: StreamsIcon },
  { id: 'mypay', label: 'My Pay', mobileTitle: 'My Pay', desktopTitle: 'My Pay', icon: PayIcon },
  { id: 'solvency', label: 'Solvency', mobileTitle: 'Solvency', desktopTitle: 'Runway Solvency', icon: ShieldIcon },
];

interface ShellProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  session: SignetSession | null;
  connecting: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  sealedAll: boolean;
  onToggleSealAll: () => void;
  role?: UserRole;
  children: ReactNode;
}

function shortAddr(addr: string, compact = false) {
  return compact ? `${addr.slice(0, 5)}…${addr.slice(-4)}` : `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function Shell({
  activeTab,
  onTabChange,
  session,
  connecting,
  onConnect,
  onDisconnect,
  sealedAll,
  onToggleSealAll,
  role,
  children,
}: ShellProps) {
  const visibleItems =
    role === 'employee'
      ? NAV_ITEMS.filter((item) => item.id === 'mypay' || item.id === 'solvency')
      : NAV_ITEMS;

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)] flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:justify-between border-r border-[var(--line)] bg-[var(--surface)] px-4 py-6 shrink-0">
        <div>
          <div className="flex items-center gap-3 px-2 pb-6">
            <SignetMark className="h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <div className="text-base font-semibold tracking-tight text-[var(--text)]">
                Signet
              </div>
              <div className="text-xs font-mono-num text-[var(--text-muted)]">
                Confidential vault
              </div>
            </div>
          </div>

          <nav aria-label="Primary" className="space-y-1.5">
            {visibleItems.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onTabChange(id)}
                  className={`btn w-full justify-start px-3 min-h-[44px] select-none cursor-pointer ${
                    active
                      ? 'bg-[var(--surface-raised)] text-[var(--text)] border border-[var(--line)]'
                      : 'bg-transparent text-[var(--text-muted)] border border-transparent hover:text-[var(--text)]'
                  }`}
                >
                  <Icon
                    className={`h-5 w-5 shrink-0 ${
                      active ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Enclave Status */}
        <div className="well p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 font-medium text-[var(--text)]">
              <EnclaveIcon className="h-4 w-4 text-[var(--text-muted)]" />
              FHE enclave
            </span>
            <span className="font-mono-num text-[var(--ok)]">Online</span>
          </div>
          <div className="font-mono-num tabular-nums text-[var(--text-muted)] space-y-1">
            <div className="flex justify-between gap-2">
              <span>Vault</span>
              <span className="text-[var(--text)]">{shortAddr(ADDRESSES.signetVault)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Wallet</span>
              <span className="text-[var(--text)]">
                {session ? shortAddr(session.address) : 'Read-only'}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 pb-24 md:pb-0">
        <header className="sticky top-0 z-20 bg-[var(--bg)] border-b border-[var(--line)] px-4 md:px-8 py-3">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <SignetMark className="h-7 w-7 md:hidden shrink-0" />
              <h1 className="text-base sm:text-xl font-semibold tracking-tight text-[var(--text)] whitespace-nowrap truncate min-w-0">
                <span className="sm:hidden">{currentNav.mobileTitle}</span>
                <span className="hidden sm:inline">{currentNav.desktopTitle}</span>
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleSealAll}
                className="btn btn-secondary min-h-[44px] min-w-[44px] px-3 select-none cursor-pointer"
                aria-pressed={!sealedAll}
                aria-label={sealedAll ? 'Amounts sealed — tap to allow reveal' : 'Amounts revealed — tap to seal all'}
              >
                {sealedAll ? (
                  <LockIcon className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <UnlockIcon className="h-4 w-4 text-[var(--text)] shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {sealedAll ? 'Sealed' : 'Revealed'}
                </span>
              </button>

              {session ? (
                <button
                  type="button"
                  onClick={onDisconnect}
                  title="Disconnect wallet"
                  className="btn btn-secondary font-mono-num tabular-nums text-xs min-h-[44px] px-3 whitespace-nowrap select-none cursor-pointer"
                >
                  <span className="sm:hidden">{shortAddr(session.address, true)}</span>
                  <span className="hidden sm:inline">{shortAddr(session.address)}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={connecting}
                  onClick={onConnect}
                  className="btn btn-primary min-h-[44px] px-3.5 whitespace-nowrap select-none cursor-pointer"
                >
                  {connecting ? 'Connecting…' : 'Connect wallet'}
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 md:px-8 py-5 sm:py-6 max-w-5xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--line)] bg-[var(--surface)] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div className={`grid ${visibleItems.length === 2 ? 'grid-cols-2' : 'grid-cols-4'} gap-1`}>
          {visibleItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onTabChange(id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[48px] rounded-[var(--radius-md)] text-xs font-medium select-none cursor-pointer ${
                  active
                    ? 'text-[var(--text)] bg-[var(--surface-raised)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Icon
                  className={`h-5 w-5 ${
                    active ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
