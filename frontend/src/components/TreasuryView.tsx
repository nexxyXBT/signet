import { useCallback, useEffect, useState } from 'react';
import { formatUnits, parseUnits, type Hex } from 'viem';
import NumberFlow from '@number-flow/react';
import { toast } from 'sonner';
import {
  LockIcon,
  UnlockIcon,
  KeyIcon,
  CoinShieldIcon,
  VaultIcon,
  ShieldIcon,
  RefreshIcon,
  ExternalIcon,
} from './Icons';
import {
  ADDRESSES,
  CUSDC_ABI,
  SIGNET_VAULT_ABI,
  USDC_ABI,
} from '../lib/contracts';
import { decryptHandles, ZERO_HANDLE } from '../lib/decrypt';
import { readClient, type SignetSession } from '../lib/signetClient';

interface TreasuryViewProps {
  session: SignetSession | null;
  sealedAll: boolean;
  onRevealAll: () => void;
}

interface TreasuryHandles {
  vaultBalance: Hex;
  totalBurnRate: Hex;
  totalFunded: Hex;
  totalTaxWithheld: Hex;
}

interface DecryptedTreasury {
  vaultBalance: number;
  totalBurnRate: number;
  totalFunded: number;
  totalTaxWithheld: number;
}

const DECIMALS = 6;

function shortHandle(h: string) {
  return `${h.slice(0, 10)}...${h.slice(-6)}`;
}

export function TreasuryView({
  session,
  sealedAll,
  onRevealAll,
}: TreasuryViewProps) {
  const [handles, setHandles] = useState<TreasuryHandles>({
    vaultBalance: ZERO_HANDLE,
    totalBurnRate: ZERO_HANDLE,
    totalFunded: ZERO_HANDLE,
    totalTaxWithheld: ZERO_HANDLE,
  });
  const [usdcBalance, setUsdcBalance] = useState<bigint>(0n);
  const [isOperator, setIsOperator] = useState<boolean>(false);
  const [paystubCount, setPaystubCount] = useState<bigint>(0n);
  const [proofCount, setProofCount] = useState<bigint>(0n);
  const [employeeCount, setEmployeeCount] = useState<number>(0);
  const [refreshing, setRefreshing] = useState(false);

  const [decrypted, setDecrypted] = useState<DecryptedTreasury | null>(null);
  const [decrypting, setDecrypting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [wrapAmount, setWrapAmount] = useState('50');
  const [fundAmount, setFundAmount] = useState('25');

  const refreshState = useCallback(async () => {
    setRefreshing(true);
    try {
      const [handlesRes, stubsRes, proofsRes, empsRes] = await Promise.allSettled([
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getTreasuryHandles',
        }),
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'nextPaystubId',
        }),
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'nextRunwayProofId',
        }),
        readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getEmployees',
        }),
      ]);

      if (handlesRes.status === 'fulfilled') {
        const [vaultBalance, totalBurnRate, totalFunded, totalTaxWithheld] =
          handlesRes.value as readonly [Hex, Hex, Hex, Hex];
        setHandles({ vaultBalance, totalBurnRate, totalFunded, totalTaxWithheld });
      }
      if (stubsRes.status === 'fulfilled') {
        setPaystubCount(stubsRes.value as bigint);
      }
      if (proofsRes.status === 'fulfilled') {
        setProofCount(proofsRes.value as bigint);
      }
      if (empsRes.status === 'fulfilled') {
        setEmployeeCount((empsRes.value as readonly string[]).length);
      }

      if (session) {
        const [balRes, opRes] = await Promise.allSettled([
          readClient.readContract({
            address: ADDRESSES.usdcMock,
            abi: USDC_ABI,
            functionName: 'balanceOf',
            args: [session.address],
          }),
          readClient.readContract({
            address: ADDRESSES.cUsdcMock,
            abi: CUSDC_ABI,
            functionName: 'isOperator',
            args: [session.address, ADDRESSES.signetVault],
          }),
        ]);
        if (balRes.status === 'fulfilled') setUsdcBalance(balRes.value as bigint);
        if (opRes.status === 'fulfilled') setIsOperator(Boolean(opRes.value));
      }
    } finally {
      setRefreshing(false);
    }
  }, [session]);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  async function handleDecryptTreasury() {
    if (!session) {
      toast.error('Connect your wallet first to sign an EIP-712 decrypt permit');
      return;
    }

    setDecrypting(true);
    const toastId = toast.loading('Signing EIP-712 permit for treasury handles…');
    try {
      const clear = await decryptHandles(session, [
        { handle: handles.vaultBalance, contractAddress: ADDRESSES.signetVault },
        { handle: handles.totalBurnRate, contractAddress: ADDRESSES.signetVault },
        { handle: handles.totalFunded, contractAddress: ADDRESSES.signetVault },
        { handle: handles.totalTaxWithheld, contractAddress: ADDRESSES.signetVault },
      ]);

      setDecrypted({
        vaultBalance: Number(formatUnits(clear[handles.vaultBalance] ?? 0n, DECIMALS)),
        totalBurnRate: Number(clear[handles.totalBurnRate] ?? 0n),
        totalFunded: Number(formatUnits(clear[handles.totalFunded] ?? 0n, DECIMALS)),
        totalTaxWithheld: Number(formatUnits(clear[handles.totalTaxWithheld] ?? 0n, DECIMALS)),
      });
      onRevealAll();
      toast.success('Treasury figures decrypted locally', { id: toastId });
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Decryption failed', {
        id: toastId,
      });
    } finally {
      setDecrypting(false);
    }
  }

  async function handleMintAndWrap() {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    const parsed = parseUnits(wrapAmount || '0', DECIMALS);
    if (parsed <= 0n) {
      toast.error('Enter an amount greater than 0');
      return;
    }

    setBusyAction('wrap');
    const toastId = toast.loading('Shielding USDC into confidential cUSDC…');
    try {
      if (usdcBalance < parsed) {
        const mintHash = await session.walletClient.writeContract({
          address: ADDRESSES.usdcMock,
          abi: USDC_ABI,
          functionName: 'mint',
          args: [session.address, parsed],
          account: session.address,
          chain: session.walletClient.chain,
        });
        await readClient.waitForTransactionReceipt({ hash: mintHash });
      }

      const approveHash = await session.walletClient.writeContract({
        address: ADDRESSES.usdcMock,
        abi: USDC_ABI,
        functionName: 'approve',
        args: [ADDRESSES.cUsdcMock, parsed],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash: approveHash });

      const wrapHash = await session.walletClient.writeContract({
        address: ADDRESSES.cUsdcMock,
        abi: CUSDC_ABI,
        functionName: 'wrap',
        args: [session.address, parsed],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash: wrapHash });

      toast.success(`Shielded ${wrapAmount} USDC into cUSDC`, { id: toastId });
      await refreshState();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Wrap failed', { id: toastId });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSetOperator() {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    setBusyAction('operator');
    const toastId = toast.loading('Authorizing SignetVault as cUSDC operator…');
    try {
      const until = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.cUsdcMock,
        abi: CUSDC_ABI,
        functionName: 'setOperator',
        args: [ADDRESSES.signetVault, until],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash });
      toast.success('SignetVault authorized for confidential transfers', { id: toastId });
      await refreshState();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Operator approval failed', {
        id: toastId,
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleFundTreasury() {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }
    if (!isOperator) {
      toast.error('Authorize SignetVault as operator first');
      return;
    }
    const parsed = parseUnits(fundAmount || '0', DECIMALS);
    if (parsed <= 0n) {
      toast.error('Enter an amount greater than 0');
      return;
    }

    setBusyAction('fund');
    const toastId = toast.loading('Encrypting deposit via FHE relayer…');
    try {
      const enc = await session.sdk.encrypt({
        values: [{ type: 'euint64', value: parsed }],
        contractAddress: ADDRESSES.signetVault,
        userAddress: session.address,
      });

      toast.loading('Submitting encrypted deposit to BSC Testnet…', { id: toastId });

      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'fundTreasury',
        args: [enc.encryptedValues[0] as Hex, enc.inputProof as Hex],
        account: session.address,
        chain: session.walletClient.chain,
      });
      await readClient.waitForTransactionReceipt({ hash });

      toast.success(`Funded vault with ${fundAmount} encrypted cUSDC`, { id: toastId });
      setDecrypted(null);
      await refreshState();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Fund treasury failed', {
        id: toastId,
      });
    } finally {
      setBusyAction(null);
    }
  }

  const showClear = !sealedAll && decrypted !== null;

  return (
    <div className="space-y-6">
      <section className="panel p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--text)]">
              Confidential Treasury Reserve
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-[60ch]">
              Encrypted payroll liquidity held by SignetVault on BSC Testnet. Sign an EIP-712 permit to reveal live reserve and burn figures locally.
            </p>
          </div>
          <button
            type="button"
            onClick={refreshState}
            disabled={refreshing}
            className="btn btn-secondary px-3"
            aria-label="Refresh on-chain state"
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
                  value={decrypted.vaultBalance}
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
            onClick={handleDecryptTreasury}
            className={`btn ${session ? 'btn-primary' : 'btn-secondary'}`}
          >
            <KeyIcon className="h-4 w-4" />
            {decrypting ? 'Signing permit…' : 'Decrypt vault'}
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2">
          <div className="well p-3">
            <div className="text-xs text-[var(--text-muted)]">Total funded</div>
            <div className="mt-1 font-mono-num text-sm font-medium text-[var(--text)] truncate">
              {showClear
                ? `${decrypted.totalFunded.toFixed(2)} cUSDC`
                : shortHandle(handles.totalFunded)}
            </div>
          </div>
          <div className="well p-3">
            <div className="text-xs text-[var(--text-muted)]">Burn rate</div>
            <div className="mt-1 font-mono-num text-sm font-medium text-[var(--text)] truncate">
              {showClear
                ? `${decrypted.totalBurnRate.toLocaleString()} µ/s`
                : shortHandle(handles.totalBurnRate)}
            </div>
          </div>
          <div className="well p-3">
            <div className="text-xs text-[var(--text-muted)]">Employees & paystubs</div>
            <div className="mt-1 font-mono-num text-sm font-medium text-[var(--text)]">
              {employeeCount} streams / {paystubCount.toString()} stubs
            </div>
          </div>
          <div className="well p-3">
            <div className="text-xs text-[var(--text-muted)]">KMS runway proofs</div>
            <div className="mt-1 font-mono-num text-sm font-medium text-[var(--text)]">
              {proofCount.toString()} attested
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num text-[var(--text-muted)]">
          <span>
            Vault handle: {shortHandle(handles.vaultBalance)} · Wallet:{' '}
            {Number(formatUnits(usdcBalance, DECIMALS)).toFixed(2)} USDC
          </span>
          <a
            href={`https://testnet.bscscan.com/address/${ADDRESSES.signetVault}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[var(--text)] hover:text-[var(--accent)]"
          >
            Inspect contract on BscScan
            <ExternalIcon className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="panel p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <CoinShieldIcon className="h-5 w-5 text-[var(--text-muted)]" />
            <h3 className="text-base font-semibold text-[var(--text)]">
              Shield USDC to cUSDC
            </h3>
          </div>
          <p className="text-sm text-[var(--text-muted)]">
            Mints testnet USDC if needed and wraps it into confidential ERC-7984 cUSDC.
          </p>
          <div className="space-y-2">
            <label htmlFor="wrap-amount" className="block text-xs text-[var(--text-muted)]">
              Amount (USDC)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="wrap-amount"
                type="number"
                min="1"
                step="1"
                value={wrapAmount}
                onChange={(e) => setWrapAmount(e.target.value)}
                className="field font-mono-num flex-1 min-w-0"
                placeholder="50"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleMintAndWrap}
                className="btn btn-secondary shrink-0"
              >
                {busyAction === 'wrap' ? 'Shielding…' : 'Wrap USDC'}
              </button>
            </div>
          </div>
        </section>

        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <VaultIcon className="h-5 w-5 text-[var(--text-muted)]" />
              <h3 className="text-base font-semibold text-[var(--text)]">
                Fund Signet Treasury
              </h3>
            </div>
            {session && !isOperator && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleSetOperator}
                className="btn btn-secondary text-xs px-3 min-h-[36px]"
              >
                <ShieldIcon className="h-4 w-4 text-[var(--accent)]" />
                {busyAction === 'operator' ? 'Approving…' : 'Authorize vault'}
              </button>
            )}
          </div>
          <p className="text-sm text-[var(--text-muted)]">
            Encrypts your deposit client-side with FHE and transfers cUSDC into the vault.
          </p>
          <div className="space-y-2">
            <label htmlFor="fund-amount" className="block text-xs text-[var(--text-muted)]">
              Deposit (cUSDC)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="fund-amount"
                type="number"
                min="1"
                step="1"
                value={fundAmount}
                onChange={(e) => setFundAmount(e.target.value)}
                className="field font-mono-num flex-1 min-w-0"
                placeholder="25"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleFundTreasury}
                className="btn btn-secondary shrink-0"
              >
                {busyAction === 'fund' ? 'Encrypting…' : 'Fund vault'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
