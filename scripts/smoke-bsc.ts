import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, type Address, type Hex } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK, MemoryStorage } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as fheBscTestnet } from '@zama-fhe/sdk/chains';

const ONE_DAY = 86_400n;

async function txOpts(publicClient: ReturnType<typeof createPublicClient>, gas = 4_500_000n) {
  const rawPrice = await publicClient.getGasPrice();
  const gasPrice = (rawPrice * 12n) / 10n > 100_000_000n ? (rawPrice * 12n) / 10n : 120_000_000n;
  return { gas, gasPrice };
}

async function main() {
  const mnemonic = process.env.MNEMONIC;
  if (!mnemonic) throw new Error('MNEMONIC missing in env');

  const deployment = JSON.parse(readFileSync('deployments/bscTestnet.json', 'utf8'));
  const vaultAddress = deployment.signetVault as Address;

  const rpcUrl = process.env.BSC_TESTNET_RPC_URL ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
  const account = mnemonicToAccount(mnemonic.toLowerCase(), { addressIndex: 0 });

  const publicClient = createPublicClient({ chain: viemBscTestnet, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: viemBscTestnet, transport: http(rpcUrl) });

  const vaultArtifact = JSON.parse(
    readFileSync('artifacts/contracts/SignetVault.sol/SignetVault.json', 'utf8'),
  );

  const sdk = new ZamaSDK(
    createConfig({
      chains: [fheBscTestnet],
      walletClient,
      publicClient,
      storage: new MemoryStorage(),
      relayers: { [fheBscTestnet.id]: node() },
    }),
  );

  try {
    console.log('Owner / Test Employee:', account.address);
    console.log('SignetVault:', vaultAddress);

    // 3. Encrypt & fund treasury with 25_000_000 (25 cUSDC)
    const encFund = await sdk.encrypt({
      values: [{ type: 'euint64', value: 25_000_000n }],
      contractAddress: vaultAddress,
      userAddress: account.address,
    });

    const fundHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'fundTreasury',
      args: [encFund.encryptedValues[0] as Hex, encFund.inputProof as Hex],
      ...(await txOpts(publicClient, 4_500_000n)),
    });
    await publicClient.waitForTransactionReceipt({ hash: fundHash });
    console.log('3. Funded SignetVault treasury (25 cUSDC):', fundHash);

    // 4. Configure stream (1,000/sec, 2,000 bps = 20% tax, 10_000_000 cap, active = true)
    const encStream = await sdk.encrypt({
      values: [
        { type: 'euint64', value: 1_000n },
        { type: 'euint64', value: 2_000n },
        { type: 'euint64', value: 10_000_000n },
        { type: 'ebool', value: true },
      ],
      contractAddress: vaultAddress,
      userAddress: account.address,
    });

    const streamHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'setStream',
      args: [
        account.address,
        encStream.encryptedValues[0] as Hex,
        encStream.encryptedValues[1] as Hex,
        encStream.encryptedValues[2] as Hex,
        encStream.encryptedValues[3] as Hex,
        encStream.inputProof as Hex,
      ],
      ...(await txOpts(publicClient, 4_500_000n)),
    });
    await publicClient.waitForTransactionReceipt({ hash: streamHash });
    console.log('4. Configured encrypted salary stream:', streamHash);

    // 5. Wait ~4s for accrual, then claim salary
    await new Promise((r) => setTimeout(r, 4_000));
    const claimHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'claimSalary',
      args: [],
      ...(await txOpts(publicClient, 4_500_000n)),
    });
    await publicClient.waitForTransactionReceipt({ hash: claimHash });
    const nextStubId = (await publicClient.readContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'nextPaystubId',
    })) as bigint;
    console.log('5. Claimed salary -> Paystub count:', nextStubId.toString(), '| Tx:', claimHash);

    // 6. Request & finalize 30-day runway solvency proof via KMS
    const reqHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'requestRunwayProof',
      args: [30n * ONE_DAY],
      ...(await txOpts(publicClient, 4_500_000n)),
    });
    await publicClient.waitForTransactionReceipt({ hash: reqHash });

    const nextProofId = ((await publicClient.readContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'nextRunwayProofId',
    })) as bigint) - 1n;

    const proofStruct = (await publicClient.readContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'getRunwayProof',
      args: [nextProofId],
    })) as { solventHandle: Hex };

    console.log('6a. Runway proof requested:', { proofId: nextProofId.toString(), handle: proofStruct.solventHandle, tx: reqHash });

    const pubDec: any = await (sdk.relayer as any).decryptPublicValuesWithSignatures({
      encryptedValues: [proofStruct.solventHandle],
    });
    const clearSolvent = Boolean(
      pubDec.clearValues?.[proofStruct.solventHandle] ??
        pubDec.values?.[0] ??
        pubDec.clearValues?.[0],
    );
    const decryptionProof = (pubDec.decryptionProof ?? pubDec.checkSignaturesArgs?.decryptionProof) as Hex;

    const finHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'finalizeRunwayProof',
      args: [nextProofId, clearSolvent, decryptionProof],
      ...(await txOpts(publicClient, 4_500_000n)),
    });
    await publicClient.waitForTransactionReceipt({ hash: finHash });

    const finalized = (await publicClient.readContract({
      address: vaultAddress,
      abi: vaultArtifact.abi,
      functionName: 'getRunwayProof',
      args: [nextProofId],
    })) as { verifiedSolvent: boolean; stage: number };

    console.log('6b. Runway proof finalized:', {
      proofId: nextProofId.toString(),
      verifiedSolvent: finalized.verifiedSolvent,
      stage: finalized.stage,
      tx: finHash,
    });
  } finally {
    await (sdk as any).dispose?.();
  }
}

main().catch((err) => {
  console.error("SMOKE FAILED:", err?.message);
  console.error("CAUSE:", err?.cause);
  console.error("INNER:", err?.cause?.cause);
  process.exitCode = 1;
});
