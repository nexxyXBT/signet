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

export const readClient = createPublicClient({
  chain: viemBscTestnet,
  transport: fallback([
    http('https://bsc-testnet-rpc.publicnode.com'),
    http(BSC_TESTNET_RPC),
    http('https://data-seed-prebsc-2-s1.bnbchain.org:8545'),
  ]),
});

export async function ensureBscTestnet(): Promise<void> {
  if (!window.ethereum) throw new Error('No EVM wallet detected. Install MetaMask or Rabby.');
  const chainHex = `0x${BSC_TESTNET_CHAIN_ID.toString(16)}`;
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chainHex }],
    });
  } catch (err: any) {
    if (err?.code === 4902) {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: chainHex,
            chainName: 'BNB Smart Chain Testnet',
            nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
            rpcUrls: [BSC_TESTNET_RPC],
            blockExplorerUrls: ['https://testnet.bscscan.com'],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function connectSignet(): Promise<SignetSession> {
  await ensureBscTestnet();

  const accounts: Address[] = await window.ethereum.request({
    method: 'eth_requestAccounts',
  });
  const address = accounts[0];
  if (!address) throw new Error('No wallet account authorized.');

  const walletClient = createWalletClient({
    account: address,
    chain: viemBscTestnet,
    transport: custom(window.ethereum),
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
