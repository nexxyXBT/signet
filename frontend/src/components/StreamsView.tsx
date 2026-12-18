import { useCallback, useEffect, useState } from 'react';
import { formatUnits, isAddress, parseUnits, type Address, type Hex } from 'viem';
import { toast } from 'sonner';
import {
  StreamsIcon,
  LockIcon,
  KeyIcon,
  UserIcon,
  RefreshIcon,
} from './Icons';
import { ADDRESSES, SIGNET_VAULT_ABI } from '../lib/contracts';
import { decryptHandles } from '../lib/decrypt';
import { readClient, type SignetSession } from '../lib/signetClient';

interface StreamsViewProps {
  session: SignetSession | null;
  sealedAll: boolean;
}

interface OnChainStream {
  employee: Address;
  exists: boolean;
  lastClaimed: bigint;
  updatedAt: bigint;
  ratePerSecond: Hex;
  taxBps: Hex;
  maxCap: Hex;
  totalClaimed: Hex;
  isActive: Hex;
}

interface DecryptedStream {
  ratePerSecond: bigint;
  taxPct: number;
  maxCap: number;
  totalClaimed: number;
  isActive: boolean;
}

const LABELS_KEY = 'signet_stream_labels_v1';
const DECIMALS = 6;

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function StreamsView({ session, sealedAll }: StreamsViewProps) {
  const [streams, setStreams] = useState<OnChainStream[]>([]);
  const [loading, setLoading] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, DecryptedStream>>({});
  const [decryptingAddr, setDecryptingAddr] = useState<string | null>(null);

  const [labels, setLabels] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(LABELS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const [employee, setEmployee] = useState('');
  const [label, setLabel] = useState('Core Engineer');
  const [rateMicro, setRateMicro] = useState('1000');
  const [taxPercent, setTaxPercent] = useState('20');
  const [maxCapUsdc, setMaxCapUsdc] = useState('5000');
  const [active, setActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadStreams = useCallback(async () => {
    setLoading(true);
    try {
      const emps = (await readClient.readContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'getEmployees',
      })) as readonly Address[];

      const list = await Promise.all(
        emps.map(async (emp) => {
          const s = (await readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'getStream',
            args: [emp],
          })) as any;

          return {
            employee: emp,
            exists: Boolean(s.exists),
            lastClaimed: BigInt(s.lastClaimed),
            updatedAt: BigInt(s.updatedAt),
            ratePerSecond: s.ratePerSecond as Hex,
            taxBps: s.taxBps as Hex,
            maxCap: s.maxCap as Hex,
            totalClaimed: s.totalClaimed as Hex,
            isActive: s.isActive as Hex,
          } satisfies OnChainStream;
        }),
      );

      setStreams(list.filter((s) => s.exists));
    } catch (err) {
      console.error('Failed to load streams:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStreams();
  }, [loadStreams]);

  const monthlyEstimate = ((Number(rateMicro) || 0) * 2_592_000) / 1_000_000;

  async function handleDecryptStream(s: OnChainStream) {
    if (!session) {
      toast.error('Connect your wallet first to sign an EIP-712 decrypt permit');
      return;
    }
    const key = s.employee.toLowerCase();
    setDecryptingAddr(key);
    const toastId = toast.loading(`Decrypting stream for ${shortAddr(s.employee)}…`);
    try {
      const clear = await decryptHandles(session, [
        { handle: s.ratePerSecond, contractAddress: ADDRESSES.signetVault },
        { handle: s.taxBps, contractAddress: ADDRESSES.signetVault },
        { handle: s.maxCap, contractAddress: ADDRESSES.signetVault },
        { handle: s.totalClaimed, contractAddress: ADDRESSES.signetVault },
        { handle: s.isActive, contractAddress: ADDRESSES.signetVault },
      ]);

      setDecryptedMap((prev) => ({
        ...prev,
        [key]: {
          ratePerSecond: clear[s.ratePerSecond] ?? 0n,
          taxPct: Number(clear[s.taxBps] ?? 0n) / 100,
          maxCap: Number(formatUnits(clear[s.maxCap] ?? 0n, DECIMALS)),
          totalClaimed: Number(formatUnits(clear[s.totalClaimed] ?? 0n, DECIMALS)),
          isActive: (clear[s.isActive] ?? 0n) !== 0n,
        },
      }));
      toast.success('Stream parameters decrypted locally', { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', {
        id: toastId,
      });
    } finally {
      setDecryptingAddr(null);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    if (!isAddress(employee)) {
      toast.error('Enter a valid 0x employee address');
      return;
    }

    const rateBig = BigInt(Math.max(0, Math.floor(Number(rateMicro) || 0)));
    const taxBps = BigInt(
      Math.min(10_000, Math.max(0, Math.round((Number(taxPercent) || 0) * 100))),
    );
    const capBig = parseUnits(maxCapUsdc || '0', DECIMALS);

    setSubmitting(true);
    const toastId = toast.loading('Encrypting salary parameters via FHE relayer…');
    try {
      const enc = await session.sdk.encrypt({
        values: [
          { type: 'euint64', value: rateBig },
          { type: 'euint64', value: taxBps },
          { type: 'euint64', value: capBig },
          { type: 'ebool', value: active },
        ],
        contractAddress: ADDRESSES.signetVault,
        userAddress: session.address,
      });

      toast.loading('Writing encrypted stream to SignetVault…', { id: toastId });

      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'setStream',
        args: [
          employee as Address,
          enc.encryptedValues[0] as Hex,
          enc.encryptedValues[1] as Hex,
          enc.encryptedValues[2] as Hex,
          enc.encryptedValues[3] as Hex,
          enc.inputProof as Hex,
        ],
        account: session.address,
        chain: session.walletClient.chain,
      });

      await readClient.waitForTransactionReceipt({ hash });

      if (label.trim()) {
        const nextLabels = { ...labels, [employee.toLowerCase()]: label.trim() };
        setLabels(nextLabels);
        try {
          localStorage.setItem(LABELS_KEY, JSON.stringify(nextLabels));
        } catch {
          // ignore
        }
      }

      toast.success(`Encrypted stream saved for ${shortAddr(employee)}`, {
        id: toastId,
      });
      await loadStreams();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'setStream failed', {
        id: toastId,
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleFormSubmit} className="panel p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--text)]">
              Configure Confidential Salary Stream
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-[60ch]">
              Salary rate, tax withholding, cap, and active status are encrypted client-side before touching BSC Testnet.
            </p>
          </div>
          {session && (
            <button
              type="button"
              onClick={() => setEmployee(session.address)}
              className="btn btn-secondary text-xs px-3"
            >
              <UserIcon className="h-4 w-4 text-[var(--text-muted)]" />
              Use my wallet
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="emp-address" className="block text-xs text-[var(--text-muted)]">
              Employee address
            </label>
            <input
              id="emp-address"
              type="text"
              value={employee}
              onChange={(e) => setEmployee(e.target.value.trim())}
              placeholder="0x..."
              className="field font-mono-num w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="emp-role" className="block text-xs text-[var(--text-muted)]">
              Role label (stored locally)
            </label>
            <input
              id="emp-role"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Lead Cryptographer"
              className="field w-full"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="emp-rate" className="text-[var(--text-muted)]">
                Rate (micro-cUSDC per second)
              </label>
              <span className="font-mono-num text-[var(--text-muted)]">
                ~{monthlyEstimate.toLocaleString(undefined, { maximumFractionDigits: 2 })} cUSDC / 30d
              </span>
            </div>
            <input
              id="emp-rate"
              type="number"
              min="1"
              step="1"
              value={rateMicro}
              onChange={(e) => setRateMicro(e.target.value)}
              className="field font-mono-num w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="emp-tax" className="block text-xs text-[var(--text-muted)]">
                Tax withholding (%)
              </label>
              <input
                id="emp-tax"
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={taxPercent}
                onChange={(e) => setTaxPercent(e.target.value)}
                className="field font-mono-num w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="emp-cap" className="block text-xs text-[var(--text-muted)]">
                Max cap (cUSDC)
              </label>
              <input
                id="emp-cap"
                type="number"
                min="1"
                step="1"
                value={maxCapUsdc}
                onChange={(e) => setMaxCapUsdc(e.target.value)}
                className="field font-mono-num w-full"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <label className="inline-flex items-center gap-2.5 text-sm text-[var(--text-muted)] cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="accent-[#38BDF8] h-4 w-4 rounded"
            />
            Start accruing immediately
          </label>

          <button type="submit" disabled={submitting} className="btn btn-primary">
            <StreamsIcon className="h-4 w-4" />
            {submitting ? 'Encrypting stream…' : 'Encrypt and set stream'}
          </button>
        </div>
      </form>

      <section className="panel p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[var(--text)]">
            On-Chain Streams ({streams.length})
          </h3>
          <button
            type="button"
            onClick={loadStreams}
            disabled={loading}
            className="btn btn-secondary px-3"
            aria-label="Refresh streams"
          >
            <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
          </button>
        </div>

        {streams.length === 0 ? (
          <div className="well p-6 text-sm text-[var(--text-muted)]">
            {loading ? 'Loading streams from BSC Testnet…' : 'No active streams found on SignetVault.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {streams.map((s) => {
              const key = s.employee.toLowerCase();
              const clear = !sealedAll ? decryptedMap[key] : undefined;
              const isBusy = decryptingAddr === key;

              return (
                <div
                  key={s.employee}
                  className="well p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-[var(--text)]">
                        {labels[key] || shortAddr(s.employee)}
                      </span>
                      {clear && (
                        <span
                          className={`font-mono-num text-xs ${
                            clear.isActive ? 'text-[var(--ok)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {clear.isActive ? 'Accruing' : 'Paused'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono-num text-[var(--text-muted)]">
                      {shortAddr(s.employee)} · Updated{' '}
                      {new Date(Number(s.updatedAt) * 1000).toLocaleDateString()}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono-num">
                    <span className="inline-flex items-center gap-2 px-3 min-h-[44px] rounded-[var(--radius-md)] bg-[var(--surface)] border border-[var(--line)] text-[var(--text)]">
                      <LockIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {clear
                        ? `${clear.ratePerSecond.toLocaleString()} µ/s (${clear.taxPct}% tax · cap ${clear.maxCap.toFixed(0)})`
                        : 'Encrypted stream'}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecryptStream(s)}
                      className="btn btn-secondary px-3"
                    >
                      <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {isBusy ? 'Decrypting…' : 'Decrypt'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
