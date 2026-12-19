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
  }
}

export interface SignetSession {
  address: Address;
  publicClient: PublicClient;
  walletClient: WalletClient;
  sdk: ZamaSDK;
}

const PUBLICNODE_BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com';

export const readClient = createPublicClient({
  chain: viemBscTestnet,
  transport: fallback([
    http(PUBLICNODE_BSC_TESTNET_RPC),
    http(BSC_TESTNET_RPC),
    http('https://data-seed-prebsc-2-s1.bnbchain.org:8545'),
  ]),
});

function getProvider(): any {
  const eth = window.ethereum;
  if (!eth) throw new Error('No EVM wallet detected. Install MetaMask or Rabby.');
  if (Array.isArray(eth.providers) && eth.providers.length > 0) {
    return eth.providers.find((p: any) => p.isMetaMask) ?? eth.providers[0];
  }
  return eth;
}

function getErrCode(err: any): number | string | undefined {
  return err?.code ?? err?.data?.originalError?.code ?? err?.cause?.code;
}

function formatErr(step: string, err: any): Error {
  const code = getErrCode(err);
  const msg = err?.shortMessage || err?.message || String(err);
  return new Error(code !== undefined ? `[${step}] (${code}) ${msg}` : `[${step}] ${msg}`);
}

export async function ensureBscTestnet(): Promise<void> {
  const provider = getProvider();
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
    if (code === 4902 || code === -32603) {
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

export async function connectSignet(): Promise<SignetSession> {
  const provider = getProvider();

  let accounts: Address[];
  try {
    accounts = await provider.request({ method: 'eth_requestAccounts' });
  } catch (err: any) {
    throw formatErr('accounts', err);
  }

  const address = accounts?.[0];
  if (!address) throw new Error('No wallet account authorized.');

  await ensureBscTestnet();

  const walletClient = createWalletClient({
    account: address,
    chain: viemBscTestnet,
    transport: custom(provider),
  });

  let sdk: ZamaSDK;
  try {
    sdk = new ZamaSDK(
      createConfig({
        chains: [fheBscTestnet],
        walletClient,
        publicClient: readClient,
        storage: new MemoryStorage(),
        relayers: { [fheBscTestnet.id]: web() },
      }),
    );
  } catch (err: any) {
    throw formatErr('fhe-sdk', err);
  }

  return { address, publicClient: readClient, walletClient, sdk };
}
