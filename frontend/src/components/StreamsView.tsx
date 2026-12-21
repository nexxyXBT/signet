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
import { EnclaveStepper, type EnclaveStage } from './EnclaveStepper';
import { ADDRESSES, SIGNET_VAULT_ABI } from '../lib/contracts';
import { decryptHandles } from '../lib/decrypt';
import { readClient, type SignetSession } from '../lib/signetClient';

interface StreamsViewProps {
  session: SignetSession | null;
  sealedAll: boolean;
  defaultTaxPercent?: number;
}

interface OnChainStream {
  employee: Address;
  updatedAt: bigint;
  ratePerSecond: Hex;
  maxCap: Hex;
  totalClaimed: Hex;
  isActive: Hex;
}

interface DecryptedStream {
  ratePerSecond: bigint;
  maxCap: number;
  totalClaimed: number;
  isActive: boolean;
}

interface PositionSlot {
  id: bigint;
  positionTag: string;
  createdAt: bigint;
  claimedAt: bigint;
  status: number;
  ratePerSecond: Hex;
  maxCap: Hex;
  isActive: Hex;
}

interface DecryptedSlot {
  ratePerSecond: bigint;
  maxCap: number;
  isActive: boolean;
}

interface PendingInviteTx {
  mode: 'invite';
  tag: string;
  nextId: bigint;
  secret: Hex;
  secretHash: Hex;
  handles: [Hex, Hex, Hex, Hex];
  inputProof: Hex;
}

interface PendingDirectTx {
  mode: 'direct';
  employee: Address;
  label: string;
  handles: [Hex, Hex, Hex, Hex];
  inputProof: Hex;
}

type PendingEncryptedTx = PendingInviteTx | PendingDirectTx;

const DECIMALS = 6;
const WEEK_SECONDS = 7 * 86_400;
const MONTH_SECONDS = 30 * 86_400;
const STATUS_LABELS = ['Pending', 'Claimed', 'Revoked'] as const;

const ENCRYPT_STAGES: readonly EnclaveStage[] = [
  { label: 'ZK-FHE proof', detail: 'Encrypting salary terms locally…' },
  { label: 'Wallet sign', detail: 'Confirm the transaction in your wallet.' },
  { label: 'BSC finality', detail: 'Waiting for BNB Chain confirmation…' },
];

function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function monthlyFromMicro(ratePerSec: bigint | number) {
  return (Number(ratePerSec) * MONTH_SECONDS) / 1e6;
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
  const [salaryAmount, setSalaryAmount] = useState('3000');
  const [payPeriod, setPayPeriod] = useState<'week' | 'month'>('month');
  const [maxCapUsdc, setMaxCapUsdc] = useState('10000');
  const [active, setActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState(0);
  const [pendingTx, setPendingTx] = useState<PendingEncryptedTx | null>(null);

  const [generatedLink, setGeneratedLink] = useState<{ tag: string; url: string } | null>(null);
  const [slots, setSlots] = useState<PositionSlot[]>([]);
  const [decryptedSlots, setDecryptedSlots] = useState<Record<string, DecryptedSlot>>({});
  const [decryptingSlotId, setDecryptingSlotId] = useState<string | null>(null);
  const [slotActionId, setSlotActionId] = useState<string | null>(null);

  const [streams, setStreams] = useState<OnChainStream[]>([]);
  const [loading, setLoading] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, DecryptedStream>>({});
  const [decryptingAddr, setDecryptingAddr] = useState<string | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});

  const numericSalary = Math.max(0, Number(salaryAmount) || 0);
  const periodSeconds = payPeriod === 'week' ? WEEK_SECONDS : MONTH_SECONDS;
  const rateMicroPerSec =
    numericSalary > 0 ? Math.max(1, Math.round((numericSalary * 1_000_000) / periodSeconds)) : 0;

  const equivalentLabel = payPeriod === 'week' ? 'Est. per month (30d)' : 'Est. per week (7d)';
  const equivalentAmount =
    payPeriod === 'week' ? (numericSalary / 7) * 30 : (numericSalary / 30) * 7;

  useEffect(() => {
    setDecryptedSlots({});
    setDecryptedMap({});
  }, [session?.address]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [[rawSlots], [emps]] = await Promise.all([
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getPositionSlotsPage',
          args: [0n, 50n],
        }) as Promise<[any[], bigint]>,
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getEmployeesPage',
          args: [0n, 50n],
        }) as Promise<[Address[], bigint]>,
      ]);

      setSlots(
        [...rawSlots].reverse().map((s) => ({
          id: BigInt(s.id),
          positionTag: String(s.positionTag),
          createdAt: BigInt(s.createdAt),
          claimedAt: BigInt(s.claimedAt),
          status: Number(s.status),
          ratePerSecond: s.ratePerSecond as Hex,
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
        { handle: slot.maxCap, contractAddress: ADDRESSES.signetVault },
        { handle: slot.isActive, contractAddress: ADDRESSES.signetVault },
      ]);
      setDecryptedSlots((prev) => ({
        ...prev,
        [key]: {
          ratePerSecond: clear[slot.ratePerSecond] ?? 0n,
          maxCap: Number(formatUnits(clear[slot.maxCap] ?? 0n, DECIMALS)),
          isActive: (clear[slot.isActive] ?? 0n) !== 0n,
        },
      }));
      toast.success('Position terms decrypted', { id: toastId });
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
    const toastId = toast.loading(`Revoking ${slot.positionTag}…`);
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
    const toastId = toast.loading(nextActive ? 'Resuming stream…' : 'Pausing stream…');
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
      toast.success(nextActive ? 'Stream resumed' : 'Stream paused', { id: toastId });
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
    const toastId = toast.loading(`Decrypting ${shortAddr(s.employee)}…`);
    try {
      const clear = await decryptHandles(session, [
        { handle: s.ratePerSecond, contractAddress: ADDRESSES.signetVault },
        { handle: s.maxCap, contractAddress: ADDRESSES.signetVault },
        { handle: s.totalClaimed, contractAddress: ADDRESSES.signetVault },
        { handle: s.isActive, contractAddress: ADDRESSES.signetVault },
      ]);

      setDecryptedMap((prev) => ({
        ...prev,
        [key]: {
          ratePerSecond: clear[s.ratePerSecond] ?? 0n,
          maxCap: Number(formatUnits(clear[s.maxCap] ?? 0n, DECIMALS)),
          totalClaimed: Number(formatUnits(clear[s.totalClaimed] ?? 0n, DECIMALS)),
          isActive: (clear[s.isActive] ?? 0n) !== 0n,
        },
      }));
      toast.success('Stream decrypted', { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', { id: toastId });
    } finally {
      setDecryptingAddr(null);
    }
  }

  async function broadcastPendingTx(tx: PendingEncryptedTx) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    setSubmitting(true);
    setSubmitStage(1);
    const toastId = toast.loading('Confirm transaction in wallet…');
    try {
      const hash =
        tx.mode === 'invite'
          ? await session.walletClient.writeContract({
              address: ADDRESSES.signetVault,
              abi: SIGNET_VAULT_ABI,
              functionName: 'createPositionInvite',
              args: [
                tx.tag,
                tx.secretHash,
                tx.handles[0],
                tx.handles[1],
                tx.handles[2],
                tx.handles[3],
                tx.inputProof,
              ],
              account: session.address,
              chain: session.walletClient.chain,
            })
          : await session.walletClient.writeContract({
              address: ADDRESSES.signetVault,
              abi: SIGNET_VAULT_ABI,
              functionName: 'setStream',
              args: [
                tx.employee,
                tx.handles[0],
                tx.handles[1],
                tx.handles[2],
                tx.handles[3],
                tx.inputProof,
              ],
              account: session.address,
              chain: session.walletClient.chain,
            });

      setSubmitStage(2);
      toast.loading('Confirming on BNB Chain…', { id: toastId });
      await readClient.waitForTransactionReceipt({ hash });

      if (tx.mode === 'invite') {
        const inviteUrl = `${window.location.origin}/#invite=${tx.nextId.toString()}&secret=${tx.secret}`;
        setGeneratedLink({ tag: tx.tag, url: inviteUrl });
        setPositionTag('');
        toast.success(`Invite created for "${tx.tag}"`, { id: toastId });
      } else {
        if (tx.label) {
          setLabels((prev) => ({ ...prev, [tx.employee.toLowerCase()]: tx.label }));
        }
        toast.success(`Stream saved for ${shortAddr(tx.employee)}`, { id: toastId });
      }

      setPendingTx(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Transaction failed', { id: toastId });
    } finally {
      setSubmitting(false);
      setSubmitStage(0);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }

    if (rateMicroPerSec <= 0) {
      toast.error('Enter a salary amount greater than 0');
      return;
    }

    const rateBig = BigInt(rateMicroPerSec);
    // Deployed SignetVault V1 expects taxBps; send 0n so 100% streams directly to the recipient.
    const taxBps = 0n;
    const capBig = parseUnits(maxCapUsdc || '0', DECIMALS);

    if (mode === 'invite') {
      const tag = positionTag.trim();
      if (!tag || tag.length > 64) {
        toast.error('Enter a position tag (1–64 characters)');
        return;
      }

      setSubmitting(true);
      setSubmitStage(0);
      setPendingTx(null);
      const toastId = toast.loading('Encrypting salary terms…');
      try {
        const secret = generateSecretHex();
        const secretHash = keccak256(secret);

        const [nextId, enc] = await Promise.all([
          readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'nextPositionInviteId',
          }) as Promise<bigint>,
          session.sdk.encrypt({
            values: [
              { type: 'euint64', value: rateBig },
              { type: 'euint64', value: taxBps },
              { type: 'euint64', value: capBig },
              { type: 'ebool', value: active },
            ],
            contractAddress: ADDRESSES.signetVault,
            userAddress: session.address,
          }),
        ]);

        const prepared: PendingInviteTx = {
          mode: 'invite',
          tag,
          nextId,
          secret,
          secretHash,
          handles: [
            enc.encryptedValues[0] as Hex,
            enc.encryptedValues[1] as Hex,
            enc.encryptedValues[2] as Hex,
            enc.encryptedValues[3] as Hex,
          ],
          inputProof: enc.inputProof as Hex,
        };
        setPendingTx(prepared);
        toast.dismiss(toastId);
        await broadcastPendingTx(prepared);
      } catch (err: any) {
        toast.error(err?.shortMessage || err?.message || 'Encryption failed', { id: toastId });
        setSubmitting(false);
        setSubmitStage(0);
      }
      return;
    }

    if (!isAddress(employee)) {
      toast.error('Enter a valid 0x address');
      return;
    }

    setSubmitting(true);
    setSubmitStage(0);
    setPendingTx(null);
    const toastId = toast.loading('Encrypting salary terms…');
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

      const prepared: PendingDirectTx = {
        mode: 'direct',
        employee: employee as Address,
        label: label.trim(),
        handles: [
          enc.encryptedValues[0] as Hex,
          enc.encryptedValues[1] as Hex,
          enc.encryptedValues[2] as Hex,
          enc.encryptedValues[3] as Hex,
        ],
        inputProof: enc.inputProof as Hex,
      };
      setPendingTx(prepared);
      toast.dismiss(toastId);
      await broadcastPendingTx(prepared);
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Encryption failed', { id: toastId });
      setSubmitting(false);
      setSubmitStage(0);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <form onSubmit={handleFormSubmit} className="panel p-4 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[var(--text)]">
            {mode === 'invite' ? 'New position invite' : 'Direct wallet stream'}
          </h2>

          <div className="seg-track-2 w-full sm:w-56 shrink-0" role="tablist" aria-label="Onboarding mode">
            <div
              className="seg-pill-2"
              style={{ transform: `translateX(${mode === 'invite' ? 0 : 100}%)` }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'invite'}
              data-active={mode === 'invite'}
              onClick={() => setMode('invite')}
              className="seg-btn min-h-[40px]"
            >
              Position link
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'direct'}
              data-active={mode === 'direct'}
              onClick={() => setMode('direct')}
              className="seg-btn min-h-[40px]"
            >
              Direct 0x
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {mode === 'invite' ? (
            <div className="space-y-1.5 md:col-span-2">
              <label htmlFor="pos-tag" className="block text-xs text-[var(--text-muted)]">
                Position tag
              </label>
              <input
                id="pos-tag"
                type="text"
                maxLength={64}
                value={positionTag}
                onChange={(e) => setPositionTag(e.target.value)}
                placeholder="Protocol Engineer"
                className="field w-full min-h-[44px]"
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="emp-address" className="block text-xs text-[var(--text-muted)]">
                    Employee address
                  </label>
                  {session && (
                    <button
                      type="button"
                      onClick={() => setEmployee(session.address)}
                      className="text-xs text-[var(--text)] hover:underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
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
                  className="field font-mono-num w-full min-h-[44px]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="emp-role" className="block text-xs text-[var(--text-muted)]">
                  Role label
                </label>
                <input
                  id="emp-role"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Lead Cryptographer"
                  className="field w-full min-h-[44px]"
                />
              </div>
            </>
          )}

          <div className="space-y-1.5 md:col-span-2">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <label htmlFor="emp-salary" className="text-[var(--text-muted)]">
                Salary (cUSDC)
              </label>
              <span className="font-mono-num tabular-nums text-[var(--text-muted)]">
                {rateMicroPerSec.toLocaleString()} µ/s
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="emp-salary"
                type="number"
                inputMode="decimal"
                min="1"
                step="any"
                value={salaryAmount}
                onChange={(e) => setSalaryAmount(e.target.value)}
                placeholder="3000"
                className="field font-mono-num tabular-nums flex-1 min-w-0 min-h-[44px]"
              />
              <div className="seg-track-2 w-full sm:w-52 shrink-0" role="tablist" aria-label="Pay period">
                <div
                  className="seg-pill-2"
                  style={{ transform: `translateX(${payPeriod === 'week' ? 0 : 100}%)` }}
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={payPeriod === 'week'}
                  data-active={payPeriod === 'week'}
                  onClick={() => setPayPeriod('week')}
                  className="seg-btn min-h-[40px]"
                >
                  Per week
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={payPeriod === 'month'}
                  data-active={payPeriod === 'month'}
                  onClick={() => setPayPeriod('month')}
                  className="seg-btn min-h-[40px]"
                >
                  Per month
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="emp-cap" className="block text-xs text-[var(--text-muted)]">
              Max cap (cUSDC)
            </label>
            <input
              id="emp-cap"
              type="number"
              inputMode="decimal"
              min="1"
              step="1"
              value={maxCapUsdc}
              onChange={(e) => setMaxCapUsdc(e.target.value)}
              className="field font-mono-num tabular-nums w-full min-h-[44px]"
            />
          </div>
        </div>

        {/* Live Salary Equivalence Summary */}
        <div className="well p-3.5 grid grid-cols-2 gap-3 font-mono-num tabular-nums">
          <div className="min-w-0">
            <div className="text-xs text-[var(--text-muted)]">
              {payPeriod === 'week' ? 'Per week' : 'Per month'}
            </div>
            <div className="text-sm sm:text-base font-semibold text-[var(--text)] truncate">
              ${numericSalary.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-[var(--text-muted)]">{equivalentLabel}</div>
            <div className="text-sm sm:text-base font-semibold text-[var(--ok)] truncate">
              ~${equivalentAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        {submitting && (
          <div className="space-y-2">
            <EnclaveStepper
              stages={ENCRYPT_STAGES}
              activeIndex={submitStage}
              title={mode === 'invite' ? 'Encrypting position invite' : 'Encrypting salary stream'}
            />
            {pendingTx && submitStage === 1 && (
              <button
                type="button"
                onClick={() => broadcastPendingTx(pendingTx)}
                className="btn btn-secondary min-h-[44px] w-full text-xs cursor-pointer"
              >
                Wallet prompt didn't open? Tap to sign now
              </button>
            )}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2.5 text-sm text-[var(--text-muted)] cursor-pointer min-h-[44px] select-none">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="accent-[var(--accent)] h-4 w-4 rounded shrink-0"
            />
            Start accruing immediately
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary min-h-[44px] w-full sm:w-auto whitespace-nowrap cursor-pointer"
          >
            <StreamsIcon className="h-4 w-4 shrink-0" />
            {submitting
              ? submitStage === 0
                ? 'Encrypting…'
                : submitStage === 1
                ? 'Waiting for wallet…'
                : 'Confirming…'
              : mode === 'invite'
              ? 'Generate invite link'
              : 'Set encrypted stream'}
          </button>
        </div>

        {generatedLink && (
          <div className="well p-4 border border-[var(--line)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--text)]">
                Invite link for {generatedLink.tag}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedLink.url);
                  toast.success('Invite link copied');
                }}
                className="btn btn-secondary min-h-[44px] px-3.5 text-xs whitespace-nowrap cursor-pointer"
              >
                Copy link
              </button>
            </div>
            <div className="text-xs font-mono-num text-[var(--text-muted)] break-all select-all">
              {generatedLink.url}
            </div>
          </div>
        )}
      </form>

      <section className="panel p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-[var(--text)]">
            Position slots ({slots.length})
          </h3>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="btn btn-secondary min-h-[44px] min-w-[44px] px-3 shrink-0 cursor-pointer"
            aria-label="Refresh position slots"
          >
            <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
          </button>
        </div>

        {slots.length === 0 ? (
          <div className="well p-4 text-sm text-[var(--text-muted)]">
            {loading ? 'Loading slots…' : 'No position invites yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {slots.map((slot) => {
              const key = slot.id.toString();
              const clear = !sealedAll ? decryptedSlots[key] : undefined;
              const isBusy = decryptingSlotId === key || slotActionId === key;
              const statusLabel = STATUS_LABELS[slot.status] ?? 'Unknown';

              return (
                <article key={key} className="well p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text)] truncate">
                          {slot.positionTag}
                        </span>
                        <span
                          className={`font-mono-num text-xs px-2 py-0.5 rounded-[var(--radius-md)] border ${
                            slot.status === 1
                              ? 'border-[var(--ok)]/40 text-[var(--ok)]'
                              : 'border-[var(--line)] text-[var(--text-muted)]'
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono-num tabular-nums text-[var(--text-muted)]">
                        <span>Slot #{key}</span>
                        <span>{new Date(Number(slot.createdAt) * 1000).toLocaleDateString()}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDecryptSlot(slot)}
                        className="btn btn-secondary min-h-[44px] px-3 text-xs whitespace-nowrap cursor-pointer"
                      >
                        <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
                        {decryptingSlotId === key ? 'Decrypting…' : clear ? 'Re-decrypt' : 'Decrypt'}
                      </button>

                      {slot.status === 0 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRevokeSlot(slot)}
                          className="btn btn-secondary min-h-[44px] px-3 text-xs text-[var(--danger)] whitespace-nowrap cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}

                      {slot.status === 1 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleSlotActive(slot, !(clear?.isActive ?? true))}
                          className="btn btn-secondary min-h-[44px] px-3 text-xs whitespace-nowrap cursor-pointer"
                        >
                          {clear?.isActive === false ? 'Resume' : 'Pause'}
                        </button>
                      )}
                    </div>
                  </div>

                  {clear ? (
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--line)] font-mono-num tabular-nums">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Rate / 30d</div>
                        <div className="text-sm font-semibold text-[var(--text)] truncate">
                          ~${monthlyFromMicro(clear.ratePerSecond).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Cap</div>
                        <div className="text-sm text-[var(--text)] truncate">
                          {clear.maxCap.toFixed(0)} cUSDC
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--line)]">
                      <LockIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>Terms sealed on-chain</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {streams.length > 0 && (
        <section className="panel p-4 sm:p-6 space-y-4">
          <h3 className="text-base font-semibold text-[var(--text)]">
            Direct streams ({streams.length})
          </h3>

          <div className="space-y-3">
            {streams.map((s) => {
              const key = s.employee.toLowerCase();
              const clear = !sealedAll ? decryptedMap[key] : undefined;
              const isBusy = decryptingAddr === key;

              return (
                <article key={s.employee} className="well p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text)] truncate">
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
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono-num tabular-nums text-[var(--text-muted)]">
                        <span>{shortAddr(s.employee)}</span>
                        <span>{new Date(Number(s.updatedAt) * 1000).toLocaleDateString()}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecryptStream(s)}
                      className="btn btn-secondary min-h-[44px] px-3 text-xs whitespace-nowrap cursor-pointer"
                    >
                      <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {isBusy ? 'Decrypting…' : clear ? 'Re-decrypt' : 'Decrypt'}
                    </button>
                  </div>

                  {clear ? (
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--line)] font-mono-num tabular-nums">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Rate / 30d</div>
                        <div className="text-sm font-semibold text-[var(--text)] truncate">
                          ~${monthlyFromMicro(clear.ratePerSecond).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Cap</div>
                        <div className="text-sm text-[var(--text)] truncate">
                          {clear.maxCap.toFixed(0)} cUSDC
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--line)]">
                      <LockIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>Terms sealed on-chain</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
