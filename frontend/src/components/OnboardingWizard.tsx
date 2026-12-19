import { useState } from 'react';
import { encodePacked, keccak256, type Hex } from 'viem';
import { toast } from 'sonner';
import { ADDRESSES, SIGNET_VAULT_ABI } from '../lib/contracts';
import { readClient, type SignetSession } from '../lib/signetClient';
import {
  saveSignedProfile,
  type EmployerProject,
  type UserProfile,
  type UserRole,
} from '../lib/supabase';
import type { PendingInvite } from './MyPayView';

interface OnboardingWizardProps {
  session: SignetSession;
  initialInvite: PendingInvite | null;
  onComplete: (profile: UserProfile, project: EmployerProject | null) => void;
  onDisconnect: () => void;
}

function parseClaimLink(raw: string): PendingInvite | null {
  try {
    const trimmed = raw.trim();
    const url = trimmed.startsWith('http')
      ? new URL(trimmed)
      : new URL(trimmed, window.location.origin);
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    const inviteId = hashParams.get('invite') ?? url.searchParams.get('invite');
    const secret = hashParams.get('secret') ?? url.searchParams.get('secret');
    if (inviteId !== null && /^\d+$/.test(inviteId) && secret && /^0x[a-fA-F0-9]{64}$/.test(secret)) {
      return { inviteId, secret: secret as Hex };
    }
  } catch {
    // ignore
  }
  return null;
}

export function OnboardingWizard({
  session,
  initialInvite,
  onComplete,
  onDisconnect,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(initialInvite ? 2 : 1);
  const [role, setRole] = useState<UserRole>(initialInvite ? 'employee' : 'employer');
  const [displayName, setDisplayName] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);

  // Employer step 3
  const [projectName, setProjectName] = useState('');
  const [defaultTax, setDefaultTax] = useState('20');

  // Employee step 3
  const [claimLinkInput, setClaimLinkInput] = useState(
    initialInvite
      ? `${window.location.origin}/#invite=${initialInvite.inviteId}&secret=${initialInvite.secret}`
      : '',
  );
  const [saving, setSaving] = useState(false);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Profile picture must be under 2 MB');
      return;
    }
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

  async function saveProfileAndProceed(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) {
      toast.error('Enter your display name');
      return;
    }
    setStep(3);
  }

  async function handleFinishEmployer(e: React.FormEvent) {
    e.preventDefault();
    if (!projectName.trim()) {
      toast.error('Enter your project or company name');
      return;
    }

    setSaving(true);
    const toastId = toast.loading('Sign message in wallet to authorize workspace…');
    try {
      const { profile, project } = await saveSignedProfile({
        session,
        role: 'employer',
        displayName,
        avatarFile,
        projectName,
        defaultTaxPercent: Math.min(100, Math.max(0, Number(defaultTax) || 0)),
      });

      toast.success(`Workspace "${project?.name || projectName.trim()}" ready`, { id: toastId });
      onComplete(profile, project);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save workspace', { id: toastId });
    } finally {
      setSaving(false);
    }
  }

  async function handleFinishEmployee(skipClaim: boolean) {
    setSaving(true);
    const toastId = toast.loading('Preparing your employee profile…');
    try {

      if (!skipClaim && claimLinkInput.trim()) {
        const parsed = parseClaimLink(claimLinkInput);
        if (!parsed) {
          toast.error('Invalid claim link format. Paste the full #invite=...&secret=... URL.', {
            id: toastId,
          });
          setSaving(false);
          return;
        }

        toast.loading('Step 1/2: Committing invite hash (anti-front-run)…', { id: toastId });
        const commitment = keccak256(
          encodePacked(['address', 'bytes32'], [session.address, parsed.secret]),
        );
        const commitHash = await session.walletClient.writeContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'commitPositionInvite',
          args: [BigInt(parsed.inviteId), commitment],
          account: session.address,
          chain: session.walletClient.chain,
        });
        await readClient.waitForTransactionReceipt({ hash: commitHash, confirmations: 2 });

        toast.loading('Step 2/2: Revealing secret & binding wallet…', { id: toastId });
        const hash = await session.walletClient.writeContract({
          address: ADDRESSES.signetVault,
          abi: SIGNET_VAULT_ABI,
          functionName: 'acceptPositionInvite',
          args: [BigInt(parsed.inviteId), parsed.secret],
          account: session.address,
          chain: session.walletClient.chain,
        });
        await readClient.waitForTransactionReceipt({ hash });
      }

      toast.loading('Sign message in wallet to save profile…', { id: toastId });
      const { profile } = await saveSignedProfile({
        session,
        role: 'employee',
        displayName,
        avatarFile,
      });

      toast.success('Employee profile ready', { id: toastId });
      onComplete(profile, null);
    } catch (err: any) {
      toast.error(err?.shortMessage || err?.message || 'Onboarding failed', { id: toastId });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)] text-[var(--text)]">
      <div className="w-full max-w-lg panel p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono-num uppercase tracking-wider text-[var(--accent)]">
            Step {step} of 3 · Signet Setup
          </span>
          <button
            type="button"
            onClick={onDisconnect}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            Disconnect
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold">How are you using SignetVault?</h1>
              <p className="text-sm text-[var(--text-muted)]">
                Choose your role to tailor your confidential payroll workspace.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setRole('employer');
                  setStep(2);
                }}
                className="well p-5 text-left space-y-1.5 hover:border-[var(--accent)] transition-colors border border-[var(--line)]"
              >
                <div className="text-base font-semibold text-[var(--text)]">Employer</div>
                <p className="text-xs text-[var(--text-muted)]">
                  Fund treasury, set up your project, and issue address-blind salary invites.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRole('employee');
                  setStep(2);
                }}
                className="well p-5 text-left space-y-1.5 hover:border-[var(--accent)] transition-colors border border-[var(--line)]"
              >
                <div className="text-base font-semibold text-[var(--text)]">Employee</div>
                <p className="text-xs text-[var(--text-muted)]">
                  Paste your one-time claim link, decrypt your cUSDC balance, and claim paystubs.
                </p>
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <form onSubmit={saveProfileAndProceed} className="space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold">Set up your profile</h1>
              <p className="text-sm text-[var(--text-muted)]">
                Role: <span className="text-[var(--accent)] capitalize">{role}</span>
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-full overflow-hidden border border-[var(--line)] bg-[var(--surface)] flex items-center justify-center shrink-0">
                {avatarPreview ? (
                  <img src={avatarPreview} alt="Avatar preview" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-lg font-semibold text-[var(--text-muted)]">
                    {displayName.trim() ? displayName.trim()[0].toUpperCase() : '?'}
                  </span>
                )}
              </div>
              <div className="space-y-1">
                <label className="btn btn-secondary text-xs px-3 py-2 cursor-pointer inline-flex">
                  Upload photo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                <p className="text-xs text-[var(--text-muted)]">Optional · PNG or JPG under 2 MB</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onboard-name" className="block text-xs text-[var(--text-muted)]">
                Display name
              </label>
              <input
                id="onboard-name"
                type="text"
                maxLength={64}
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={role === 'employer' ? 'e.g. Alex · Founder' : 'e.g. Jordan'}
                className="field w-full"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <button type="button" onClick={() => setStep(1)} className="btn btn-secondary">
                Back
              </button>
              <button type="submit" className="btn btn-primary">
                Continue
              </button>
            </div>
          </form>
        )}

        {step === 3 && role === 'employer' && (
          <form onSubmit={handleFinishEmployer} className="space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold">Set up your project</h1>
              <p className="text-sm text-[var(--text-muted)]">
                Configure your organization defaults. Individual salaries remain FHE-encrypted on-chain.
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="proj-name" className="block text-xs text-[var(--text-muted)]">
                  Project / Company name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  maxLength={80}
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g. Obsidian Labs"
                  className="field w-full"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="proj-tax" className="block text-xs text-[var(--text-muted)]">
                  Default tax withholding (%)
                </label>
                <input
                  id="proj-tax"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={defaultTax}
                  onChange={(e) => setDefaultTax(e.target.value)}
                  className="field font-mono-num w-full"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button type="button" onClick={() => setStep(2)} className="btn btn-secondary">
                Back
              </button>
              <button type="submit" disabled={saving} className="btn btn-primary">
                {saving ? 'Creating workspace…' : 'Launch employer dashboard'}
              </button>
            </div>
          </form>
        )}

        {step === 3 && role === 'employee' && (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold">Link your payroll position</h1>
              <p className="text-sm text-[var(--text-muted)]">
                Paste the one-time claim link from your employer to bind your wallet privately.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="claim-link" className="block text-xs text-[var(--text-muted)]">
                Position claim link
              </label>
              <input
                id="claim-link"
                type="text"
                value={claimLinkInput}
                onChange={(e) => setClaimLinkInput(e.target.value)}
                placeholder="https://.../#invite=0&secret=0x..."
                className="field font-mono-num w-full text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button type="button" onClick={() => setStep(2)} className="btn btn-secondary">
                Back
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleFinishEmployee(true)}
                  className="btn btn-secondary text-xs"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  disabled={saving || !claimLinkInput.trim()}
                  onClick={() => handleFinishEmployee(false)}
                  className="btn btn-primary"
                >
                  {saving ? 'Binding wallet…' : 'Accept & enter My Pay'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
