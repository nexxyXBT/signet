import { createClient } from '@supabase/supabase-js';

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

export async function upsertProfile(profile: UserProfile): Promise<UserProfile> {
  const payload = {
    ...profile,
    wallet_address: profile.wallet_address.toLowerCase(),
  };
  const { data, error } = await supabase
    .from('profiles')
    .upsert(payload, { onConflict: 'wallet_address' })
    .select('wallet_address, role, display_name, avatar_url, onboarding_completed')
    .single();

  if (error) throw error;
  return data as UserProfile;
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

export async function upsertProject(input: {
  employer_wallet: string;
  name: string;
  default_tax_percent: number;
}): Promise<EmployerProject> {
  const { data, error } = await supabase
    .from('projects')
    .upsert(
      {
        employer_wallet: input.employer_wallet.toLowerCase(),
        name: input.name.trim(),
        default_tax_percent: input.default_tax_percent,
      },
      { onConflict: 'employer_wallet' },
    )
    .select('id, employer_wallet, name, default_tax_percent')
    .single();

  if (error) throw error;
  return data as EmployerProject;
}

export async function uploadAvatar(wallet: string, file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
  const path = `${wallet.toLowerCase()}/avatar-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from('avatars')
    .upload(path, file, { upsert: true, contentType: file.type });

  if (error) throw error;

  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}
