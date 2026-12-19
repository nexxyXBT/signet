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
  const [totalPaystubs, setTotalPaystubs] = useState<bigint>(0n);
  const [paystubs, setPaystubs] = useState<OnChainPaystub[]>([]);
  const [decryptedStubs, setDecryptedStubs] = useState<Record<string, DecryptedPaystub>>({});
  const [decrypting, setDecrypting] = useState(false);
  const [decryptingStubId, setDecryptingStubId] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  const refreshPay = useCallback(async () => {
    const [stubsRes, handleRes, idsRes] = await Promise.allSettled([
      readClient.readContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'nextPaystubId',
      }),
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

    if (stubsRes.status === 'fulfilled') {
      setTotalPaystubs(stubsRes.value as bigint);
    }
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
    const toastId = toast.loading('Step 1/2: Committing invite hash (anti-front-run)…');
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

      toast.loading('Step 2/2: Revealing secret & binding wallet…', { id: toastId });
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
        `Position "${inviteInfo?.positionTag || '#' + pendingInvite.inviteId}" activated on your wallet`,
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
    const toastId = toast.loading(`Decrypting Paystub #${key}…`);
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
    <div className="space-y-6">
      {pendingInvite && (
        <section className="panel p-6 border border-[var(--accent)]/50 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-mono-num uppercase tracking-wider text-[var(--accent)]">
                Address-Blind Position Invite · Slot #{pendingInvite.inviteId}
              </div>
              <h2 className="text-lg font-semibold text-[var(--text)]">
                {inviteInfo ? inviteInfo.positionTag : 'Confidential Payroll Slot'}
              </h2>
              <p className="text-sm text-[var(--text-muted)] max-w-[62ch]">
                Accepting binds your connected wallet to this encrypted salary stream and grants you FHE decryption rights. Tip: use a fresh payroll wallet to keep your main address unlinkable on-chain.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {inviteInfo && inviteInfo.status !== 0 ? (
                <span className="text-xs font-mono-num text-[var(--text-muted)] px-3 py-2 rounded-[var(--radius-md)] border border-[var(--line)]">
                  {inviteInfo.status === 1 ? 'Already claimed' : 'Invite revoked'}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={acceptingInvite}
                  onClick={handleAcceptInvite}
                  className="btn btn-primary"
                >
                  {acceptingInvite ? 'Activating stream…' : 'Accept position & bind wallet'}
                </button>
              )}
              <button
                type="button"
                onClick={onClearInvite}
                className="btn btn-secondary px-3 text-xs"
              >
                Dismiss
              </button>
            </div>
          </div>
        </section>
      )}

      {positionTag && (
        <div className="well px-4 py-2.5 flex items-center justify-between text-xs font-mono-num">
          <span className="text-[var(--text-muted)]">Active Position Tag</span>
          <span className="text-[var(--accent)] font-semibold">{positionTag}</span>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="panel p-6 lg:col-span-2 flex flex-col justify-between gap-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[var(--text)]">
                Confidential cUSDC Balance
              </h2>
              <p className="text-sm text-[var(--text-muted)]">
                Your private ERC-7984 wallet balance on BNB Chain.
              </p>
            </div>
            <button
              type="button"
              onClick={refreshPay}
              className="btn btn-secondary px-3"
              aria-label="Refresh balance handle"
            >
              <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className="well cipher-value inline-flex items-center gap-3 px-4 min-h-[52px]"
              data-transitioning={decrypting ? 'true' : 'false'}
            >
              {showClear ? (
                <UnlockIcon className="h-5 w-5 text-[var(--accent)]" />
              ) : (
                <LockIcon className="h-5 w-5 text-[var(--text-muted)]" />
              )}
              <span className="font-mono-num text-2xl font-semibold text-[var(--text)]">
                {showClear ? (
                  <NumberFlow
                    value={decryptedBalance}
                    format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                  />
                ) : (
                  '••••••••'
                )}
              </span>
              <span className="font-mono-num text-sm text-[var(--text-muted)]">cUSDC</span>
            </div>

            <button
              type="button"
              disabled={decrypting}
              onClick={handleDecryptBalance}
              className="btn btn-secondary"
            >
              <KeyIcon className="h-4 w-4 text-[var(--text-muted)]" />
              {decrypting ? 'Decrypting…' : 'Reveal balance'}
            </button>
          </div>

          <div className="text-xs font-mono-num text-[var(--text-muted)] truncate">
            Handle: {balanceHandle.slice(0, 14)}...{balanceHandle.slice(-8)}
          </div>
        </section>

        <section className="panel p-6 flex flex-col justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[var(--text)]">
              Accrued Payroll
            </h2>
            <p className="text-sm text-[var(--text-muted)]">
              Withdraws your net accrued salary in encrypted cUSDC and mints a private paystub.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-mono-num text-[var(--text-muted)]">
              <span>Vault paystubs</span>
              <span className="text-[var(--text)]">{totalPaystubs.toString()} minted</span>
            </div>
            <button
              type="button"
              disabled={claiming}
              onClick={handleClaimSalary}
              className="btn btn-primary w-full"
            >
              <DownloadIcon className="h-4 w-4" />
              {claiming ? 'Claiming…' : 'Claim accrued salary'}
            </button>
          </div>
        </section>
      </div>

      <section className="panel p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ReceiptIcon className="h-5 w-5 text-[var(--text-muted)]" />
            <h3 className="text-base font-semibold text-[var(--text)]">
              On-Chain Paystubs ({paystubs.length})
            </h3>
          </div>
          <span className="text-xs font-mono-num text-[var(--text-muted)]">
            {session ? 'Loaded from SignetVault' : 'Connect wallet to load'}
          </span>
        </div>

        {paystubs.length === 0 ? (
          <div className="well p-6 text-sm text-[var(--text-muted)]">
            {session
              ? 'No paystubs minted for this wallet yet.'
              : 'Connect your wallet to load and decrypt your on-chain paystubs.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {paystubs.map((stub) => {
              const key = stub.id.toString();
              const clear = !sealedAll ? decryptedStubs[key] : undefined;
              const isBusy = decryptingStubId === key;

              return (
                <div
                  key={key}
                  className="well p-4 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-[var(--text)]">
                        Paystub #{key}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {stub.isBonus ? 'Bonus' : 'Salary'}
                      </span>
                    </div>
                    <div className="text-[var(--text-muted)]">
                      {new Date(Number(stub.timestamp) * 1000).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-2 px-3 min-h-[44px] rounded-[var(--radius-md)] bg-[var(--surface)] border border-[var(--line)] text-[var(--text)]">
                      <LockIcon className="h-4 w-4 text-[var(--text-muted)]" />
                      {clear
                        ? `Net ${clear.net.toFixed(4)} cUSDC (Gross ${clear.gross.toFixed(4)} / Tax ${clear.tax.toFixed(4)})`
                        : 'Sealed amounts'}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecryptPaystub(stub)}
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
