import { useCallback, useEffect, useState } from 'react';
import { decodeAbiParameters, type Hex } from 'viem';
import { toast } from 'sonner';
import {
  ShieldIcon,
  AlertIcon,
  ClockIcon,
  RefreshIcon,
  ExternalIcon,
} from './Icons';
import { ADDRESSES, SIGNET_VAULT_ABI } from '../lib/contracts';
import { readClient, type SignetSession } from '../lib/signetClient';

interface SolvencyViewProps {
  session: SignetSession | null;
}

interface RunwayProofRecord {
  id: bigint;
  horizonSeconds: bigint;
  requestedAt: bigint;
  finalizedAt: bigint;
  solventHandle: Hex;
  verifiedSolvent: boolean;
  stage: number;
}

const HORIZON_PRESETS = [
  { label: '1 Hour', seconds: 3_600n },
  { label: '24 Hours', seconds: 86_400n },
  { label: '7 Days', seconds: 604_800n },
  { label: '30 Days', seconds: 2_592_000n },
] as const;

function formatHorizon(seconds: bigint): string {
  const s = Number(seconds);
  if (s >= 86_400 && s % 86_400 === 0) return `${s / 86_400} days`;
  if (s >= 3_600 && s % 3_600 === 0) return `${s / 3_600} hours`;
  return `${s}s`;
}

function formatTs(ts: bigint): string {
  if (ts === 0n) return '—';
  return new Date(Number(ts) * 1000).toLocaleString();
}

export function SolvencyView({ session }: SolvencyViewProps) {
  const [proofs, setProofs] = useState<RunwayProofRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [horizonSeconds, setHorizonSeconds] = useState<bigint>(2_592_000n);
  const [requesting, setRequesting] = useState(false);
  const [finalizingId, setFinalizingId] = useState<string | null>(null);

  const loadProofs = useCallback(async () => {
    setLoading(true);
    try {
      let nextId = 0n;
      try {
        nextId = (await readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'nextRunwayProofId',
        })) as bigint;
      } catch {
        const p0 = (await readClient.readContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'getRunwayProof',
          args: [0n],
        })) as any;
        if (Number(p0.stage) > 0) nextId = 1n;
      }

      if (nextId === 0n) {
        setProofs([]);
        return;
      }

      const ids = Array.from({ length: Number(nextId) }, (_, i) => BigInt(i)).reverse();
      const results = await Promise.all(
        ids.map(async (id) => {
          const p = (await readClient.readContract({
            address: ADDRESSES.signetVault,
            abi: SIGNET_VAULT_ABI,
            functionName: 'getRunwayProof',
            args: [id],
          })) as any;

          return {
            id,
            horizonSeconds: BigInt(p.horizonSeconds),
            requestedAt: BigInt(p.requestedAt),
            finalizedAt: BigInt(p.finalizedAt),
            solventHandle: p.solventHandle as Hex,
            verifiedSolvent: Boolean(p.verifiedSolvent),
            stage: Number(p.stage),
          } satisfies RunwayProofRecord;
        }),
      );

      setProofs(results);
    } catch (err) {
      console.error('Failed to load runway proofs:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProofs();
  }, [loadProofs]);

  async function handleRequestProof() {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }

    setRequesting(true);
    const toastId = toast.loading(
      `Requesting ${formatHorizon(horizonSeconds)} FHE runway solvency proof…`,
    );
    try {
      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'requestRunwayProof',
        args: [horizonSeconds],
        account: session.address,
        chain: session.walletClient.chain,
      });

      await readClient.waitForTransactionReceipt({ hash });
      toast.success('Runway proof requested on-chain', { id: toastId });
      await loadProofs();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Request failed', {
        id: toastId,
      });
    } finally {
      setRequesting(false);
    }
  }

  async function handleFinalizeProof(proof: RunwayProofRecord) {
    if (!session) {
      toast.error('Connect your wallet first');
      return;
    }

    const key = proof.id.toString();
    setFinalizingId(key);
    const toastId = toast.loading(
      `Fetching KMS public decryption signature for Proof #${key}…`,
    );
    try {
      const pubDec = await session.sdk.relayer.decryptPublicValuesWithSignatures({
        encryptedValues: [proof.solventHandle],
      });

      const [clearSolvent] = decodeAbiParameters(
        [{ type: 'bool' }],
        pubDec.checkSignaturesArgs.abiEncodedCleartexts as Hex,
      );
      const decryptionProof = pubDec.checkSignaturesArgs.decryptionProof as Hex;

      toast.loading(`Verifying KMS signature on-chain for Proof #${key}…`, {
        id: toastId,
      });

      const hash = await session.walletClient.writeContract({
        address: ADDRESSES.signetVault,
        abi: SIGNET_VAULT_ABI,
        functionName: 'finalizeRunwayProof',
        args: [proof.id, clearSolvent, decryptionProof],
        account: session.address,
        chain: session.walletClient.chain,
      });

      const receipt = await readClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('finalizeRunwayProof reverted on-chain');
      }

      toast.success(
        `Proof #${key} finalized: ${clearSolvent ? 'Solvent' : 'Insolvent'}`,
        { id: toastId },
      );
      await loadProofs();
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Finalization failed', {
        id: toastId,
      });
    } finally {
      setFinalizingId(null);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <section className="panel p-4 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-semibold text-[var(--text)]">
              Runway solvency attestation
            </h2>
            <p className="text-sm text-[var(--text-muted)] max-w-[65ch] text-pretty">
              Proves whether the encrypted treasury covers all active encrypted salary streams over the selected horizon. Only the KMS-signed boolean verdict is revealed.
            </p>
          </div>
          <button
            type="button"
            onClick={loadProofs}
            disabled={loading}
            className="btn btn-secondary min-h-[44px] min-w-[44px] px-3 shrink-0 cursor-pointer"
            aria-label="Refresh proofs"
          >
            <RefreshIcon className="h-4 w-4 text-[var(--text-muted)]" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            {HORIZON_PRESETS.map((preset) => {
              const selected = horizonSeconds === preset.seconds;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setHorizonSeconds(preset.seconds)}
                  className={`btn font-mono-num tabular-nums text-xs min-h-[44px] px-3 whitespace-nowrap select-none cursor-pointer ${
                    selected
                      ? 'bg-[var(--surface-raised)] text-[var(--text)] border border-[var(--text-muted)]'
                      : 'btn-secondary text-[var(--text-muted)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={requesting}
            onClick={handleRequestProof}
            className="btn btn-primary min-h-[44px] w-full sm:w-auto whitespace-nowrap cursor-pointer"
          >
            <ShieldIcon className="h-4 w-4 shrink-0" />
            {requesting
              ? 'Requesting proof…'
              : `Request ${formatHorizon(horizonSeconds)} proof`}
          </button>
        </div>
      </section>

      <section className="panel p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[var(--text)] truncate">
            KMS attestation ledger ({proofs.length})
          </h3>
          <a
            href={`https://testnet.bscscan.com/address/${ADDRESSES.signetVault}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-mono-num text-[var(--text)] hover:text-[var(--accent)] min-h-[32px] shrink-0 whitespace-nowrap"
          >
            SignetVault
            <ExternalIcon className="h-3.5 w-3.5" />
          </a>
        </div>

        {proofs.length === 0 ? (
          <div className="well p-4 sm:p-6 text-sm text-[var(--text-muted)]">
            {loading
              ? 'Loading on-chain KMS attestations…'
              : 'No runway proofs found on-chain yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {proofs.map((proof) => {
              const idStr = proof.id.toString();
              const isFinalized = proof.stage === 2;
              const isPending = proof.stage === 1;
              const isBusy = finalizingId === idStr;

              return (
                <article
                  key={idStr}
                  className="well p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono-num tabular-nums text-sm font-semibold text-[var(--text)]">
                        Proof #{idStr}
                      </span>
                      <span className="font-mono-num tabular-nums text-xs text-[var(--text-muted)]">
                        Horizon {formatHorizon(proof.horizonSeconds)}
                      </span>

                      {isFinalized ? (
                        proof.verifiedSolvent ? (
                          <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-medium text-[var(--ok)]">
                            <ShieldIcon className="h-4 w-4 shrink-0" />
                            Verified solvent
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-medium text-[var(--danger)]">
                            <AlertIcon className="h-4 w-4 shrink-0" />
                            Insolvent
                          </span>
                        )
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-mono-num text-xs font-medium text-[var(--text)]">
                          <ClockIcon className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                          Pending KMS signature
                        </span>
                      )}
                    </div>

                    <div className="font-mono-num tabular-nums text-xs text-[var(--text-muted)] truncate">
                      Handle {proof.solventHandle}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono-num tabular-nums text-[var(--text-muted)]">
                      <span>Requested {formatTs(proof.requestedAt)}</span>
                      {isFinalized && (
                        <span>Finalized {formatTs(proof.finalizedAt)}</span>
                      )}
                    </div>
                  </div>

                  {isPending && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleFinalizeProof(proof)}
                      className="btn btn-primary min-h-[44px] w-full md:w-auto shrink-0 whitespace-nowrap cursor-pointer"
                    >
                      <ShieldIcon className="h-4 w-4 shrink-0" />
                      {isBusy ? 'Verifying KMS…' : 'Validate KMS signature'}
                    </button>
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
