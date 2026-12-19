import { useCallback, useEffect, useState } from 'react';
import { encodePacked, formatUnits, keccak256, type Hex } from 'viem';
import NumberFlow from '@number-flow/react';
import { toast } from 'sonner';
import {
  LockIcon,
  UnlockIcon,
  KeyIcon,
  DownloadIcon,
  ReceiptIcon,
  RefreshIcon,
} from './Icons';
import { ADDRESSES, CUSDC_ABI, SIGNET_VAULT_ABI } from '../lib/contracts';
import { decryptHandles, ZERO_HANDLE } from '../lib/decrypt';
import { readClient, type SignetSession } from '../lib/signetClient';

export interface PendingInvite {
  inviteId: string;
  secret: Hex;
}

interface MyPayViewProps {
  session: SignetSession | null;
  sealedAll: boolean;
  onRevealAll: () => void;
  pendingInvite?: PendingInvite | null;
  onClearInvite?: () => void;
}

interface OnChainPaystub {
  id: bigint;
  timestamp: bigint;
  isBonus: boolean;
  grossAmount: Hex;
  taxAmount: Hex;
  netAmount: Hex;
}

interface DecryptedPaystub {
  gross: number;
  tax: number;
  net: number;
}

const DECIMALS = 6;

export function MyPayView({
  session,
  sealedAll,
  onRevealAll,
  pendingInvite,
  onClearInvite,
}: MyPayViewProps) {
  const [inviteInfo, setInviteInfo] = useState<{ positionTag: string; status: number } | null>(null);
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [positionTag, setPositionTag] = useState<string>('');
  const [balanceHandle, setBalanceHandle] = useState<Hex>(ZERO_HANDLE);
  const [decryptedBalance, setDecryptedBalance] = useState<number | null>(null);
  const [paystubs, setPaystubs] = useState<OnChainPaystub[]>([]);
  const [decryptedStubs, setDecryptedStubs] = useState<Record<string, DecryptedPaystub>>({});
  const [decrypting, setDecrypting] = useState(false);
  const [decryptingStubId, setDecryptingStubId] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  // Clear local decrypted state whenever the connected wallet changes
  useEffect(() => {
    setDecryptedBalance(null);
    setDecryptedStubs({});
    setPositionTag('');
  }, [session?.address]);

  const refreshPay = useCallback(async () => {
    const [handleRes, idsRes] = await Promise.allSettled([
      session
        ? readClient.readContract({
            address: ADDRESSES.cUsdcMock,
            abi: CUSDC_ABI,
            functionName: 'confidentialBalanceOf',
            args: [session.address],
          })
        : Promise.resolve(ZERO_HANDLE),
      session
        ? readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'getEmployeePaystubIds',
            args: [session.address],
          })
        : Promise.resolve([] as bigint[]),
    ]);

    if (handleRes.status === 'fulfilled') {
      setBalanceHandle(handleRes.value as Hex);
    }
    if (idsRes.status === 'fulfilled') {
      const ids = [...(idsRes.value as readonly bigint[])].reverse();
      const loaded = await Promise.all(
        ids.map(async (id) => {
          const p = (await readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'getPaystub',
            args: [id],
          })) as any;
          return {
            id: BigInt(p.id),
            timestamp: BigInt(p.timestamp),
            isBonus: Boolean(p.isBonus),
            grossAmount: p.grossAmount as Hex,
            taxAmount: p.taxAmount as Hex,
            netAmount: p.netAmount as Hex,
          } satisfies OnChainPaystub;
        }),
      );
      setPaystubs(loaded);
    }
  }, [session]);

  useEffect(() => {
    refreshPay();
  }, [refreshPay]);

  useEffect(() => {
    if (!session) {
      setPositionTag('');
      return;
    }
    readClient
      .readContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'getEmployeePositionTag',
        args: [session.address],
      })
      .then((tag) => setPositionTag(String(tag || '')))
      .catch(() => setPositionTag(''));
  }, [session, paystubs.length]);

  useEffect(() => {
    if (!pendingInvite) {
      setInviteInfo(null);
      return;
    }
    readClient
      .readContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'getPositionSlot',
        args: [BigInt(pendingInvite.inviteId)],
      })
      .then((slot: any) =>
        setInviteInfo({
          positionTag: String(slot.positionTag),
          status: Number(slot.status),
        }),
      )
      .catch(() => setInviteInfo(null));
  }, [pendingInvite]);

  async function handleAcceptInvite() {
    if (!pendingInvite) return;
    if (!session) {
      toast.error('Connect your wallet first to accept this position');
      return;
    }
    setAcceptingInvite(true);
    const toastId = toast.loading('Step 1/2: Committing invite hash…');
    try {
      const commitment = keccak256(
        encodePacked(['address', 'bytes32'], [session.address, pendingInvite.secret]),
      );
      const commitHash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'commitPositionInvite',
        args: [BigInt(pendingInvite.inviteId), commitment],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash: commitHash, confirmations: 2 });

      toast.loading('Step 2/2: Revealing secret and binding wallet…', { id: toastId });
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'acceptPositionInvite',
        args: [BigInt(pendingInvite.inviteId), pendingInvite.secret],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash });
      toast.success(
        `Position "${inviteInfo?.positionTag || '#' + pendingInvite.inviteId}" activated`,
        { id: toastId },
      );
      if (inviteInfo?.positionTag) setPositionTag(inviteInfo.positionTag);
      onClearInvite?.();
      await refreshPay();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Failed to accept invite', { id: toastId });
    } finally {
      setAcceptingInvite(false);
    }
  }

  async function handleDecryptBalance() {
    if (!session) {
      toast.error('Connect your wallet to decrypt your cUSDC balance');
      return;
    }

    setDecrypting(true);
    const toastId = toast.loading('Signing EIP-712 permit for cUSDC balance…');
    try {
      const clear = await decryptHandles(session, [
        { handle: balanceHandle, contractAddress: ADDRESSES.cUsdcMock },
      ]);
      setDecryptedBalance(Number(formatUnits(clear[balanceHandle] ?? 0n, DECIMALS)));
      onRevealAll();
      toast.success('Confidential cUSDC balance revealed', { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', {
        id: toastId,
      });
    } finally {
      setDecrypting(false);
    }
  }

  async function handleDecryptPaystub(stub: OnChainPaystub) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    const key = stub.id.toString();
    setDecryptingStubId(key);
    const toastId = toast.loading(`Decrypting paystub #${key}…`);
    try {
      const clear = await decryptHandles(session, [
        { handle: stub.grossAmount, contractAddress: ADDRESSES.signetVault },
        { handle: stub.taxAmount, contractAddress: ADDRESSES.signetVault },
        { handle: stub.netAmount, contractAddress: ADDRESSES.signetVault },
      ]);

      setDecryptedStubs((prev) => ({
        ...prev,
        [key]: {
          gross: Number(formatUnits(clear[stub.grossAmount] ?? 0n, DECIMALS)),
          tax: Number(formatUnits(clear[stub.taxAmount] ?? 0n, DECIMALS)),
          net: Number(formatUnits(clear[stub.netAmount] ?? 0n, DECIMALS)),
        },
      }));
      onRevealAll();
      toast.success(`Paystub #${key} decrypted`, { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Paystub decryption failed', {
        id: toastId,
      });
    } finally {
      setDecryptingStubId(null);
    }
  }

  async function handleClaimSalary() {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }

    setClaiming(true);
    const toastId = toast.loading('Claiming accrued confidential salary…');
    try {
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'claimSalary',
        args: [],
        account: session.address,
        chain: session.walletClient.chain,
      });

      await readClient.waitForTransactionReceipt({ hash });
      setDecryptedBalance(null);
      toast.success('Salary claimed and encrypted paystub minted', { id: toastId });
      await refreshPay();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Claim failed', {
        id: toastId,
      });
    } finally {
      setClaiming(false);
    }
  }

  const showClear = !sealedAll && decryptedBalance !== null;

  return (
    <div className="space-y-4 sm:space-y-6">
      {pendingInvite && (
        <section className="panel p-4 sm:p-6 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-[var(--text)] text-balance">
              {inviteInfo
                ? `${inviteInfo.positionTag} (Slot #${pendingInvite.inviteId})`
                : `Confidential payroll invite #${pendingInvite.inviteId}`}
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-[62ch] text-pretty">
              Accepting binds your connected wallet to this encrypted salary stream via a two-step commit-reveal and grants you local FHE decryption rights.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {inviteInfo && inviteInfo.status !== 0 ? (
              <span className="text-xs font-mono-num text-[var(--text-muted)] px-3 py-2.5 rounded-[var(--radius-md)] border border-[var(--line)]">
                {inviteInfo.status === 1 ? 'Already claimed' : 'Invite revoked'}
              </span>
            ) : (
              <button
                type="button"
                disabled={acceptingInvite}
                onClick={handleAcceptInvite}
                className="btn btn-primary min-h-[44px] flex-1 sm:flex-none whitespace-nowrap cursor-pointer"
              >
                {acceptingInvite ? 'Activating stream…' : 'Accept position'}
              </button>
            )}
            <button
              type="button"
              onClick={onClearInvite}
              className="btn btn-secondary min-h-[44px] px-4 text-sm cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {positionTag && (
        <div className="well px-4 py-3 flex items-center justify-between gap-3 text-sm">
          <span className="text-[var(--text-muted)] shrink-0">Active position</span>
          <span className="text-[var(--text)] font-medium truncate min-w-0">
            {positionTag}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="panel p-4 sm:p-6 lg:col-span-2 flex flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold text-[var(--text)]">
                Confidential cUSDC balance
              </h2>
              <p className="text-sm text-[var(--text-muted)] text-pretty">
                Private ERC-7984 balance held by your wallet on BNB Chain.
              </p>
            </div>
            <button
              type="button"
              onClick={refreshPay}
              className="btn btn-secondary min-h-[44px] min-w-[44px] px-3 shrink-0 cursor-pointer"
              aria-label="Refresh balance handle"
            >
              <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div
              className="well cipher-value flex items-center justify-between sm:justify-start gap-3 px-4 min-h-[52px] w-full sm:w-auto"
              data-transitioning={decrypting ? 'true' : 'false'}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {showClear ? (
                  <UnlockIcon className="h-5 w-5 text-[var(--text)] shrink-0" />
                ) : (
                  <LockIcon className="h-5 w-5 text-[var(--text-muted)] shrink-0" />
                )}
                <span className="font-mono-num tabular-nums text-2xl font-semibold text-[var(--text)] truncate">
                  {showClear ? (
                    <NumberFlow
                      value={decryptedBalance}
                      format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                    />
                  ) : (
                    '••••••••'
                  )}
                </span>
              </div>
              <span className="font-mono-num text-sm text-[var(--text-muted)] shrink-0">
                cUSDC
              </span>
            </div>

            <button
              type="button"
              disabled={decrypting}
              onClick={handleDecryptBalance}
              className="btn btn-secondary min-h-[44px] w-full sm:w-auto whitespace-nowrap cursor-pointer"
            >
              <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
              {decrypting ? 'Decrypting…' : showClear ? 'Refresh balance' : 'Reveal balance'}
            </button>
          </div>

          <div className="text-xs font-mono-num text-[var(--text-muted)] truncate">
            Handle {balanceHandle.slice(0, 14)}...{balanceHandle.slice(-8)}
          </div>
        </section>

        <section className="panel p-4 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[var(--text)]">
              Accrued payroll
            </h2>
            <p className="text-sm text-[var(--text-muted)] text-pretty">
              Withdraws your net accrued salary in encrypted cUSDC and mints a private paystub.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-mono-num tabular-nums text-[var(--text-muted)]">
              <span>Your paystubs</span>
              <span className="text-[var(--text)]">{paystubs.length} minted</span>
            </div>
            <button
              type="button"
              disabled={claiming}
              onClick={handleClaimSalary}
              className="btn btn-primary min-h-[44px] w-full whitespace-nowrap cursor-pointer"
            >
              <DownloadIcon className="h-4 w-4" />
              {claiming ? 'Claiming…' : 'Claim salary'}
            </button>
          </div>
        </section>
      </div>

      <section className="panel p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <ReceiptIcon className="h-5 w-5 text-[var(--text-muted)] shrink-0" />
            <h3 className="text-base font-semibold text-[var(--text)] truncate">
              Paystubs ({paystubs.length})
            </h3>
          </div>
          {!session && (
            <span className="text-xs text-[var(--text-muted)] shrink-0">
              Connect wallet
            </span>
          )}
        </div>

        {paystubs.length === 0 ? (
          <div className="well p-4 sm:p-6 text-sm text-[var(--text-muted)]">
            {session
              ? 'No paystubs minted for this wallet yet.'
              : 'Connect your wallet to load and decrypt your on-chain paystubs.'}
          </div>
        ) : (
          <div className="space-y-3">
            {paystubs.map((stub) => {
              const key = stub.id.toString();
              const clear = !sealedAll ? decryptedStubs[key] : undefined;
              const isBusy = decryptingStubId === key;

              return (
                <article
                  key={key}
                  className="well p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text)] font-mono-num tabular-nums">
                          Paystub #{key}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          {stub.isBonus ? 'Bonus' : 'Salary'}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-muted)] font-mono-num tabular-nums truncate">
                        {new Date(Number(stub.timestamp) * 1000).toLocaleString()}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecryptPaystub(stub)}
                      className="btn btn-secondary min-h-[44px] px-3.5 shrink-0 whitespace-nowrap cursor-pointer"
                    >
                      <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {isBusy ? 'Decrypting…' : clear ? 'Re-decrypt' : 'Decrypt'}
                    </button>
                  </div>

                  {clear ? (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--line)] font-mono-num tabular-nums">
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Net</div>
                        <div className="text-sm font-semibold text-[var(--text)] truncate">
                          {clear.net.toFixed(2)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Gross</div>
                        <div className="text-sm text-[var(--text)] truncate">
                          {clear.gross.toFixed(2)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-[var(--text-muted)]">Tax</div>
                        <div className="text-sm text-[var(--text)] truncate">
                          {clear.tax.toFixed(2)}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--line)]">
                      <LockIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>Gross, tax, and net amounts sealed on-chain</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
