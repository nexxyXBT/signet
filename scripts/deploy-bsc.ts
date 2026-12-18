import { readFileSync, writeFileSync } from 'node:fs';
import { network } from 'hardhat';
import { encodeDeployData, formatEther, formatGwei, type Address } from 'viem';

const CUSDC_BSC_TESTNET: Address = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const USDC_BSC_TESTNET: Address = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';

async function main() {
  const { viem } = await network.getOrCreate();
  const [deployer] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const taxEscrow =
    (process.env.TAX_ESCROW_ADDRESS as Address | undefined) ?? deployer.account.address;

  const artifact = JSON.parse(
    readFileSync('artifacts/contracts/SignetVault.sol/SignetVault.json', 'utf8'),
  );
  const args = [CUSDC_BSC_TESTNET, taxEscrow, deployer.account.address] as const;

  const deployData = encodeDeployData({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    args,
  });

  const [bal, rawGasPrice, estGas] = await Promise.all([
    publicClient.getBalance({ address: deployer.account.address }),
    publicClient.getGasPrice(),
    publicClient.estimateGas({ account: deployer.account.address, data: deployData }),
  ]);

  const gasPrice = (rawGasPrice * 12n) / 10n;
  const gas = (estGas * 12n) / 10n;

  console.log(
    `Deployer: ${deployer.account.address} | Bal: ${formatEther(bal)} tBNB | Gas: ${gas} @ ${formatGwei(gasPrice)} gwei`,
  );

  try {
    const hash = await deployer.deployContract({
      abi: artifact.abi,
      bytecode: artifact.bytecode,
      args,
      gas,
      gasPrice,
    });
    console.log('Tx submitted:', hash);

    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error('No contractAddress in receipt');

    const code = await publicClient.getBytecode({ address: receipt.contractAddress });
    const record = {
      network: 'bscTestnet',
      chainId: 97,
      signetVault: receipt.contractAddress,
      cUSDC: CUSDC_BSC_TESTNET,
      usdc: USDC_BSC_TESTNET,
      taxEscrow,
      owner: deployer.account.address,
      txHash: hash,
      blockNumber: Number(receipt.blockNumber),
      deployedAt: new Date().toISOString(),
    };
    writeFileSync('deployments/bscTestnet.json', JSON.stringify(record, null, 2) + '\n');

    console.log('=== DEPLOY RESULT ===');
    console.log('SignetVault:', receipt.contractAddress);
    console.log('TxHash:', hash);
    console.log('GasUsed:', receipt.gasUsed.toString());
    console.log('BytecodeOK:', Boolean(code && code !== '0x'));
  } catch (err: any) {
    console.error('DEPLOY FAILED:');
    console.error('shortMessage:', err?.shortMessage);
    console.error('details:', err?.details);
    console.error('cause:', err?.cause?.details || err?.cause?.shortMessage || err?.cause?.message);
    process.exitCode = 1;
  }
}

main();
