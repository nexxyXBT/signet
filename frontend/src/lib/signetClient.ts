import {
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  http,
  type Address,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK, MemoryStorage } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import { bscTestnet as fheBscTestnet } from '@zama-fhe/sdk/chains';
import { BSC_TESTNET_CHAIN_ID, BSC_TESTNET_RPC } from './contracts';

declare global {
  interface Window {
    ethereum?: any;
    okxwallet?: any;
    phantom?: { ethereum?: any };
    bitkeep?: { ethereum?: any };
    trustwallet?: any;
  }
}

export interface SignetSession {
  address: Address;
  publicClient: PublicClient;
  walletClient: WalletClient;
  sdk: ZamaSDK;
}

export interface DiscoveredWallet {
  id: string;
  name: string;
  rdns: string;
  icon?: string;
  provider: any;
}

const PUBLICNODE_BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com';
const AUTOCONNECT_KEY = 'signet:autoconnect';
const LAST_WALLET_KEY = 'signet:last_wallet';

export const readClient = createPublicClient({
  chain: viemBscTestnet,
  transport: fallback([
    http(PUBLICNODE_BSC_TESTNET_RPC),
    http(BSC_TESTNET_RPC),
    http('https://data-seed-prebsc-2-s1.bnbchain.org:8545'),
  ]),
});

// --- EIP-6963 multi-extension discovery (Mises, Kiwi, Desktop Chromium) ---
const discoveredWallets = new Map<string, DiscoveredWallet>();
let eip6963Initialized = false;

function initEip6963(): void {
  if (typeof window === 'undefined' || eip6963Initialized) return;
  eip6963Initialized = true;

  window.addEventListener('eip6963:announceProvider', (event: Event) => {
    const detail = (event as CustomEvent)?.detail;
    if (!detail?.provider || !detail?.info) return;
    const id = String(detail.info.uuid || detail.info.rdns || detail.info.name);
    discoveredWallets.set(id, {
      id,
      name: String(detail.info.name || 'Injected Wallet'),
      rdns: String(detail.info.rdns || ''),
      icon: detail.info.icon,
      provider: detail.provider,
    });
  });

  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

initEip6963();

export function getAvailableWallets(): DiscoveredWallet[] {
  initEip6963();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }

  const list = Array.from(discoveredWallets.values());
  if (list.length > 0) return list;

  if (typeof window === 'undefined') return [];

  const fallbacks: DiscoveredWallet[] = [];
  const eth = window.ethereum;

  if (Array.isArray(eth?.providers) && eth.providers.length > 0) {
    eth.providers.forEach((p: any, idx: number) => {
      const name = p.isRabby
        ? 'Rabby'
        : p.isOkxWallet || p.isOKExWallet
        ? 'OKX Wallet'
        : p.isPhantom
        ? 'Phantom'
        : p.isMetaMask
        ? 'MetaMask'
        : `Wallet ${idx + 1}`;
      fallbacks.push({ id: `injected-${idx}`, name, rdns: name.toLowerCase(), provider: p });
    });
    return fallbacks;
  }

  const single =
    eth ||
    window.okxwallet ||
    window.phantom?.ethereum ||
    window.bitkeep?.ethereum ||
    window.trustwallet;

  if (single) {
    fallbacks.push({ id: 'injected-default', name: 'Browser Wallet', rdns: 'injected', provider: single });
  }

  return fallbacks;
}

async function resolveWallet(selectedProvider?: any): Promise<{ provider: any; key: string }> {
  if (selectedProvider) {
    const match = getAvailableWallets().find((w) => w.provider === selectedProvider);
    return { provider: selectedProvider, key: match?.rdns || match?.name || '' };
  }

  let wallets = getAvailableWallets();

  if (wallets.length === 0 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    await new Promise((r) => setTimeout(r, 300));
    wallets = getAvailableWallets();
  }

  if (wallets.length === 0) {
    throw new Error('No EVM wallet detected. Open in a wallet browser or enable an EVM extension.');
  }

  const lastKey = typeof window !== 'undefined' ? window.localStorage.getItem(LAST_WALLET_KEY) : null;
  const preferred =
    (lastKey && wallets.find((w) => w.rdns === lastKey || w.name === lastKey)) ||
    wallets.find((w) => /rabby/i.test(w.rdns) || /rabby/i.test(w.name)) ||
    wallets.find((w) => /metamask/i.test(w.rdns) || /metamask/i.test(w.name)) ||
    wallets.find((w) => /okx/i.test(w.rdns) || /okx/i.test(w.name)) ||
    wallets[0];

  return { provider: preferred.provider, key: preferred.rdns || preferred.name };
}

function getErrCode(err: any): number | string | undefined {
  return err?.code ?? err?.data?.originalError?.code ?? err?.cause?.code;
}

function formatErr(step: string, err: any): Error {
  const code = getErrCode(err);
  const msg = err?.shortMessage || err?.message || String(err);
  return new Error(code !== undefined ? `[${step}] (${code}) ${msg}` : `[${step}] ${msg}`);
}

function buildSession(address: Address, provider: any): SignetSession {
  const walletClient = createWalletClient({
    account: address,
    chain: viemBscTestnet,
    transport: custom(provider),
  });

  const sdk = new ZamaSDK(
    createConfig({
      chains: [fheBscTestnet],
      walletClient,
      publicClient: readClient,
      storage: new MemoryStorage(),
      relayers: { [fheBscTestnet.id]: web() },
    }),
  );

  return { address, publicClient: readClient, walletClient, sdk };
}

export function clearAutoConnect(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(AUTOCONNECT_KEY);
}

export async function ensureBscTestnet(explicitProvider?: any): Promise<void> {
  const { provider } = await resolveWallet(explicitProvider);
  const chainHex = `0x${BSC_TESTNET_CHAIN_ID.toString(16)}`;

  try {
    const currentChain = (await provider.request({ method: 'eth_chainId' })) as string | undefined;
    if (currentChain && currentChain.toLowerCase() === chainHex.toLowerCase()) {
      return;
    }
  } catch {
    // Fall through to switch request
  }

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chainHex }],
    });
  } catch (err: any) {
    const code = getErrCode(err);
    const msg = String(err?.shortMessage || err?.message || '');
    const needsAdd =
      code === 4902 ||
      code === '4902' ||
      code === -32603 ||
      /unrecognized chain|unknown chain|not added|has not been added/i.test(msg);

    if (needsAdd) {
      try {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: chainHex,
              chainName: 'BNB Smart Chain Testnet',
              nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
              rpcUrls: [PUBLICNODE_BSC_TESTNET_RPC],
              blockExplorerUrls: ['https://testnet.bscscan.com'],
            },
          ],
        });
      } catch (addErr: any) {
        throw formatErr('add-chain', addErr);
      }
    } else {
      throw formatErr('switch-chain', err);
    }
  }
}

export async function connectSignet(selectedProvider?: any): Promise<SignetSession> {
  const { provider, key } = await resolveWallet(selectedProvider);

  let accounts: Address[];
  try {
    accounts = await provider.request({ method: 'eth_requestAccounts' });
  } catch (err: any) {
    throw formatErr('accounts', err);
  }

  const address = accounts?.[0];
  if (!address) throw new Error('No wallet account authorized.');

  await ensureBscTestnet(provider);

  try {
    const session = buildSession(address, provider);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(AUTOCONNECT_KEY, '1');
      if (key) window.localStorage.setItem(LAST_WALLET_KEY, key);
    }
    return session;
  } catch (err: any) {
    throw formatErr('fhe-sdk', err);
  }
}

export async function tryReconnectSignet(): Promise<SignetSession | null> {
  if (typeof window === 'undefined') return null;
  if (window.localStorage.getItem(AUTOCONNECT_KEY) !== '1') return null;

  try {
    const { provider } = await resolveWallet();
    const accounts = (await provider.request({ method: 'eth_accounts' })) as Address[];
    const address = accounts?.[0];
    if (!address) return null;
    return buildSession(address, provider);
  } catch {
    return null;
  }
}
