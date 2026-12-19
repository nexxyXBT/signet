import { createClient } from '@supabase/supabase-js';
import type { SignetSession } from './signetClient';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type UserRole = 'employer' | 'employee';

export interface UserProfile {
  wallet_address: string;
  role: UserRole;
  display_name: string;
  avatar_url: string | null;
  onboarding_completed: boolean;
}

export interface EmployerProject {
  id: string;
  employer_wallet: string;
  name: string;
  default_tax_percent: number;
}

export async function fetchProfile(wallet: string): Promise<UserProfile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('wallet_address, role, display_name, avatar_url, onboarding_completed')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (error) throw error;
  return data as UserProfile | null;
}

export async function fetchProject(employerWallet: string): Promise<EmployerProject | null> {
  const { data, error } = await supabase
    .from('projects')
    .select('id, employer_wallet, name, default_tax_percent')
    .eq('employer_wallet', employerWallet.toLowerCase())
    .maybeSingle();

  if (error) throw error;
  return data as EmployerProject | null;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function saveSignedProfile(input: {
  session: SignetSession;
  role: UserRole;
  displayName: string;
  avatarFile?: File | null;
  projectName?: string;
  defaultTaxPercent?: number;
}): Promise<{ profile: UserProfile; project: EmployerProject | null }> {
  const wallet = input.session.address.toLowerCase();
  const displayName = input.displayName.trim();
  const timestamp = Date.now();

  const message = [
    'SignetVault Profile Authorization',
    `Wallet: ${wallet}`,
    `Role: ${input.role}`,
    `Name: ${displayName}`,
    `Timestamp: ${timestamp}`,
  ].join('\n');

  const signature = await input.session.walletClient.signMessage({
    account: input.session.address,
    message,
  });

  let avatar_base64: string | undefined;
  let avatar_mime: string | undefined;
  if (input.avatarFile) {
    avatar_base64 = await fileToBase64(input.avatarFile);
    avatar_mime = input.avatarFile.type;
  }

  const res = await fetch(`${supabaseUrl}/functions/v1/signet-profile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify({
      wallet_address: wallet,
      role: input.role,
      display_name: displayName,
      timestamp,
      signature,
      avatar_base64,
      avatar_mime,
      project_name: input.projectName?.trim(),
      default_tax_percent: input.defaultTaxPercent,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Profile authorization failed (${res.status})`);
  }

  return payload as { profile: UserProfile; project: EmployerProject | null };
}
