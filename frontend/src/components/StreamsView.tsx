import { useCallback, useEffect, useState } from 'react';
import {
  formatUnits,
  isAddress,
  keccak256,
  parseUnits,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { toast } from 'sonner';
import {
  KeyIcon,
  LockIcon,
  RefreshIcon,
  StreamsIcon,
  UserIcon,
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

interface PositionSlot {
  id: bigint;
  positionTag: string;
  createdAt: bigint;
  claimedAt: bigint;
  status: number; // 0 Pending, 1 Claimed, 2 Revoked
  ratePerSecond: Hex;
  taxBps: Hex;
  maxCap: Hex;
  isActive: Hex;
}

interface DecryptedSlot {
  ratePerSecond: bigint;
  taxPct: number;
  maxCap: number;
  isActive: boolean;
}

const DECIMALS = 6;
const LABELS_KEY = 'signet_role_labels_v1';
const STATUS_LABELS = ['Pending', 'Claimed', 'Revoked'] as const;

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function generateSecretHex(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export function StreamsView({ session, sealedAll }: StreamsViewProps) {
  const [mode, setMode] = useState<'invite' | 'direct'>('invite');
  const [positionTag, setPositionTag] = useState('');
  const [employee, setEmployee] = useState('');
  const [label, setLabel] = useState('');
  const [rateMicro, setRateMicro] = useState('1000');
  const [taxPercent, setTaxPercent] = useState('20');
  const [maxCapUsdc, setMaxCapUsdc] = useState('10000');
  const [active, setActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [generatedLink, setGeneratedLink] = useState<{ tag: string; url: string } | null>(null);
  const [slots, setSlots] = useState<PositionSlot[]>([]);
  const [decryptedSlots, setDecryptedSlots] = useState<Record<string, DecryptedSlot>>({});
  const [decryptingSlotId, setDecryptingSlotId] = useState<string | null>(null);
  const [slotActionId, setSlotActionId] = useState<string | null>(null);

  const [streams, setStreams] = useState<OnChainStream[]>([]);
  const [loading, setLoading] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, DecryptedStream>>({});
  const [decryptingAddr, setDecryptingAddr] = useState<string | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(LABELS_KEY) || '{}');
    } catch {
      return {};
    }
  });

  const monthlyEstimate = ((Number(rateMicro) || 0) * 30 * 86400) / 1e6;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rawSlots, emps] = await Promise.all([
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getPositionSlots',
        }) as Promise<any[]>,
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getEmployees',
        }) as Promise<Address[]>,
      ]);

      setSlots(
        [...rawSlots].reverse().map((s) => ({
          id: BigInt(s.id),
          positionTag: String(s.positionTag),
          createdAt: BigInt(s.createdAt),
          claimedAt: BigInt(s.claimedAt),
          status: Number(s.status),
          ratePerSecond: s.ratePerSecond as Hex,
          taxBps: s.taxBps as Hex,
          maxCap: s.maxCap as Hex,
          isActive: s.isActive as Hex,
        })),
      );

      const loadedStreams = await Promise.all(
        emps.map(async (emp) => {
          const s = (await readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'getStream',
            args: [emp],
          })) as any;
          return {
            employee: emp,
            updatedAt: BigInt(s.updatedAt),
            ratePerSecond: s.ratePerSecond as Hex,
            taxBps: s.taxBps as Hex,
            maxCap: s.maxCap as Hex,
            totalClaimed: s.totalClaimed as Hex,
            isActive: s.isActive as Hex,
          } satisfies OnChainStream;
        }),
      );
      setStreams(loadedStreams);
    } catch {
      // ignore initial read errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleDecryptSlot(slot: PositionSlot) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    const key = slot.id.toString();
    setDecryptingSlotId(key);
    const toastId = toast.loading(`Decrypting ${slot.positionTag} terms…`);
    try {
      const clear = await decryptHandles(session, [
        { handle: slot.ratePerSecond, contractAddress: ADDRESSES.signetVault },
        { handle: slot.taxBps, contractAddress: ADDRESSES.signetVault },
        { handle: slot.maxCap, contractAddress: ADDRESSES.signetVault },
        { handle: slot.isActive, contractAddress: ADDRESSES.signetVault },
      ]);
      setDecryptedSlots((prev) => ({
        ...prev,
        [key]: {
          ratePerSecond: clear[slot.ratePerSecond] ?? 0n,
          taxPct: Number(clear[slot.taxBps] ?? 0n) / 100,
          maxCap: Number(formatUnits(clear[slot.maxCap] ?? 0n, DECIMALS)),
          isActive: (clear[slot.isActive] ?? 0n) !== 0n,
        },
      }));
      toast.success('Position terms decrypted locally', { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', { id: toastId });
    } finally {
      setDecryptingSlotId(null);
    }
  }

  async function handleRevokeSlot(slot: PositionSlot) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    const key = slot.id.toString();
    setSlotActionId(key);
    const toastId = toast.loading(`Revoking ${slot.positionTag} invite…`);
    try {
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'revokePositionInvite',
        args: [slot.id],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash });
      toast.success(`Invite #${key} revoked`, { id: toastId });
      await loadData();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Revoke failed', { id: toastId });
    } finally {
      setSlotActionId(null);
    }
  }

  async function handleToggleSlotActive(slot: PositionSlot, nextActive: boolean) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    const key = slot.id.toString();
    setSlotActionId(key);
    const toastId = toast.loading(nextActive ? 'Resuming position stream…' : 'Pausing position stream…');
    try {
      const enc = await session.sdk.encrypt({
        values: [{ type: 'ebool', value: nextActive }],
        contractAddress: ADDRESSES.signetVault,
        userAddress: session.address,
      });
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'setPositionActive',
        args: [slot.id, enc.encryptedValues[0] as Hex, enc.inputProof as Hex],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash });
      toast.success(nextActive ? 'Position stream resumed' : 'Position stream paused', { id: toastId });
      await loadData();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Update failed', { id: toastId });
    } finally {
      setSlotActionId(null);
    }
  }

  async function handleDecryptStream(s: OnChainStream) {
    if (!session) {
      toast.error('Connect your wallet first');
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
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', { id: toastId });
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

    const rateBig = BigInt(Math.max(0, Math.floor(Number(rateMicro) || 0)));
    const taxBps = BigInt(
      Math.min(10_000, Math.max(0, Math.round((Number(taxPercent) || 0) * 100))),
    );
    const capBig = parseUnits(maxCapUsdc || '0', DECIMALS);

    if (mode === 'invite') {
      const tag = positionTag.trim();
      if (!tag || tag.length > 64) {
        toast.error('Enter a position tag (1–64 characters)');
        return;
      }

      setSubmitting(true);
      const toastId = toast.loading('Encrypting position terms via FHE relayer…');
      try {
        const nextId = (await readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'nextPositionInviteId',
        })) as bigint;

        const secret = generateSecretHex();
        const secretHash = keccak256(secret);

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

        toast.loading('Creating address-blind position slot on-chain…', { id: toastId });

        const hash = await session.walletClient.writeContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'createPositionInvite',
          args: [
            tag,
            secretHash,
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

        const inviteUrl = `${window.location.origin}/?invite=${nextId.toString()}&secret=${secret}`;
        setGeneratedLink({ tag, url: inviteUrl });
        setPositionTag('');
        toast.success(`Position invite created for "${tag}"`, { id: toastId });
        await loadData();
      } catch (err: any) {
        toast.error(err?.shortMessage || err?.message || 'createPositionInvite failed', {
          id: toastId,
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!isAddress(employee)) {
      toast.error('Enter a valid 0x employee address');
      return;
    }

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

      toast.success(`Encrypted stream saved for ${shortAddr(employee)}`, { id: toastId });
      await loadData();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'setStream failed', { id: toastId });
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
              {mode === 'invite'
                ? 'Create Address-Blind Position Invite'
                : 'Configure Direct Wallet Stream'}
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-[62ch]">
              {mode === 'invite'
                ? 'Set a role tag and encrypted salary terms. Share the one-time link so the employee binds their wallet privately—you never see or handle their address.'
                : 'Salary rate, tax withholding, cap, and active status are encrypted client-side before touching the chain.'}
            </p>
          </div>

          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] p-1">
            <button
              type="button"
              onClick={() => setMode('invite')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[calc(var(--radius-md)-2px)] transition-colors ${
                mode === 'invite'
                  ? 'bg-[var(--accent)] text-[#06101B]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Position Link
            </button>
            <button
              type="button"
              onClick={() => setMode('direct')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[calc(var(--radius-md)-2px)] transition-colors ${
                mode === 'direct'
                  ? 'bg-[var(--accent)] text-[#06101B]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Direct 0x
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {mode === 'invite' ? (
            <div className="space-y-1.5 md:col-span-2">
              <label htmlFor="pos-tag" className="block text-xs text-[var(--text-muted)]">
                Position tag (visible on roster — replaces wallet address)
              </label>
              <input
                id="pos-tag"
                type="text"
                maxLength={64}
                value={positionTag}
                onChange={(e) => setPositionTag(e.target.value)}
                placeholder="e.g. Protocol Engineer, Design Lead, Security Researcher"
                className="field w-full"
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="emp-address" className="block text-xs text-[var(--text-muted)]">
                    Employee address
                  </label>
                  {session && (
                    <button
                      type="button"
                      onClick={() => setEmployee(session.address)}
                      className="text-xs text-[var(--accent)] hover:underline inline-flex items-center gap-1"
                    >
                      <UserIcon className="h-3.5 w-3.5" />
                      Use mine
                    </button>
                  )}
                </div>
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
            </>
          )}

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
            Start accruing immediately upon claim
          </label>

          <button type="submit" disabled={submitting} className="btn btn-primary">
            <StreamsIcon className="h-4 w-4" />
            {submitting
              ? 'Encrypting…'
              : mode === 'invite'
              ? 'Generate one-time invite link'
              : 'Encrypt and set stream'}
          </button>
        </div>

        {generatedLink && (
          <div className="well p-4 border border-[var(--accent)]/40 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--accent)]">
                One-time invite link ready for {generatedLink.tag}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedLink.url);
                  toast.success('Invite link copied to clipboard');
                }}
                className="btn btn-primary text-xs px-3 py-1.5 min-h-0"
              >
                Copy Invite Link
              </button>
            </div>
            <div className="text-xs font-mono-num text-[var(--text-muted)] break-all select-all">
              {generatedLink.url}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Save or send this link now—the secret is never stored on-chain and cannot be recovered later.
            </p>
          </div>
        )}
      </form>

      <section className="panel p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-base font-semibold text-[var(--text)]">
              Address-Blind Position Slots ({slots.length})
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Indexed by role tag only—employee wallet addresses are never displayed here.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="btn btn-secondary px-3"
            aria-label="Refresh position slots"
          >
            <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
          </button>
        </div>

        {slots.length === 0 ? (
          <div className="well p-6 text-sm text-[var(--text-muted)]">
            {loading
              ? 'Loading position slots…'
              : 'No position invites created yet. Generate one above to onboard an employee without asking for their wallet.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {slots.map((slot) => {
              const key = slot.id.toString();
              const clear = !sealedAll ? decryptedSlots[key] : undefined;
              const isBusy = decryptingSlotId === key || slotActionId === key;
              const statusLabel = STATUS_LABELS[slot.status] ?? 'Unknown';

              return (
                <div
                  key={key}
                  className="well p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-[var(--text)]">
                        {slot.positionTag}
                      </span>
                      <span
                        className={`font-mono-num text-xs px-2 py-0.5 rounded-full border ${
                          slot.status === 1
                            ? 'border-[var(--ok)]/40 text-[var(--ok)]'
                            : slot.status === 0
                            ? 'border-[var(--accent)]/40 text-[var(--accent)]'
                            : 'border-[var(--line)] text-[var(--text-muted)]'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div className="text-xs font-mono-num text-[var(--text-muted)]">
                      Slot #{key} · Wallet hidden · Created{' '}
                      {new Date(Number(slot.createdAt) * 1000).toLocaleDateString()}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num">
                    <span className="inline-flex items-center gap-2 px-3 min-h-[40px] rounded-[var(--radius-md)] bg-[var(--surface)] border border-[var(--line)] text-[var(--text)]">
                      <LockIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {clear
                        ? `${clear.ratePerSecond.toLocaleString()} µ/s (${clear.taxPct}% tax · cap ${clear.maxCap.toFixed(0)} · ${clear.isActive ? 'Active' : 'Paused'})`
                        : 'Encrypted terms'}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecryptSlot(slot)}
                      className="btn btn-secondary px-3"
                    >
                      <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {decryptingSlotId === key ? 'Decrypting…' : 'Decrypt'}
                    </button>

                    {slot.status === 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRevokeSlot(slot)}
                        className="btn btn-secondary px-3 text-rose-400"
                      >
                        Revoke
                      </button>
                    )}

                    {slot.status === 1 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleSlotActive(slot, !(clear?.isActive ?? true))}
                        className="btn btn-secondary px-3"
                      >
                        {clear?.isActive === false ? 'Resume' : 'Pause'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {streams.length > 0 && (
        <section className="panel p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[var(--text)]">
              Direct Wallet Streams ({streams.length})
            </h3>
          </div>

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
        </section>
      )}
    </div>
  );
}
