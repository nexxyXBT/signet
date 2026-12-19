import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { encodePacked, keccak256, type Address, type Hex } from 'viem';

const BPS_DENOM = 10_000n;
const ONE_DAY = 86_400n;

void describe('SignetVault', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const [owner, employee, taxEscrow, auditor, stranger] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();

  async function deployFixture() {
    const nowSec = BigInt(Math.floor(Date.now() / 1000)) + 120n;
    const latest = await publicClient.getBlock();
    if (latest.timestamp < nowSec) {
      await testClient.setNextBlockTimestamp({ timestamp: nowSec });
      await testClient.mine({ blocks: 1 });
    }
    const token = await viem.deployContract('MockConfidentialUSDC');
    const vault = await viem.deployContract('SignetVault', [
      token.address,
      taxEscrow.account.address,
      owner.account.address,
    ]);

    const block = await publicClient.getBlock();
    const farFuture = Number(block.timestamp) + 10 * 365 * 86_400;
    await token.write.setOperator([vault.address, farFuture], { account: owner.account });

    return { token, vault };
  }

  async function fund(
    vault: Awaited<ReturnType<typeof deployFixture>>['vault'],
    amount: bigint,
  ) {
    const enc = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.fundTreasury([enc.externalEuint64, enc.inputProof], {
      account: owner.account,
    });
  }

  async function configureStream(
    vault: Awaited<ReturnType<typeof deployFixture>>['vault'],
    emp: Address,
    ratePerSecond: bigint,
    taxBps: bigint,
    maxCap: bigint,
    isActive: boolean,
  ) {
    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint64', value: ratePerSecond },
        { type: 'euint64', value: taxBps },
        { type: 'euint64', value: maxCap },
        { type: 'ebool', value: isActive },
      ],
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });

    await vault.write.setStream(
      [
        emp,
        enc.encryptedValues[0],
        enc.encryptedValues[1],
        enc.encryptedValues[2],
        enc.encryptedValues[3],
        enc.inputProof,
      ],
      { account: owner.account },
    );
  }

  async function decryptTokenBal(
    token: Awaited<ReturnType<typeof deployFixture>>['token'],
    holder: Address,
    reader: Address,
  ): Promise<bigint> {
    const handle = await token.read.confidentialBalanceOf([holder]);
    return fhevm.helpers.decryptUint64({
      euint64: handle as Hex,
      contractAddress: token.address,
      userAddress: reader,
    });
  }

  void it('custodies real ERC-7984 tokens and credits 0 branchlessly on over-balance funding', async function () {
    const { token, vault } = await deployFixture();

    await token.write.mintPlaintext([owner.account.address, 5_000_000n]);
    await fund(vault, 3_000_000n);

    // Attempt to fund 10M when owner only has 2M left -> ERC-7984 moves 0 instead of reverting
    await fund(vault, 10_000_000n);

    const [vaultBalHandle, , totalFundedHandle] = await vault.read.getTreasuryHandles();
    const vaultBal = await fhevm.helpers.decryptUint64({
      euint64: vaultBalHandle as Hex,
      contractAddress: token.address,
      userAddress: owner.account.address,
    });
    const totalFunded = await fhevm.helpers.decryptUint64({
      euint64: totalFundedHandle as Hex,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });

    assert.equal(vaultBal, 3_000_000n);
    assert.equal(totalFunded, 3_000_000n);
  });

  void it('streams salary per second, splits tax via FHE.mulDiv, and settles net + tax paystubs', async function () {
    const { token, vault } = await deployFixture();

    await token.write.mintPlaintext([owner.account.address, 20_000_000n]);
    await fund(vault, 20_000_000n);

    // 10,000 units/sec (0.01 cUSDC/s), 25% tax (2500 bps), 10M cap
    const rate = 10_000n;
    const taxBps = 2_500n;
    const cap = 10_000_000n;
    await configureStream(vault, employee.account.address, rate, taxBps, cap, true);

    const streamBefore = await vault.read.getStream([employee.account.address]);
    const elapsed = 120n;
    await testClient.setNextBlockTimestamp({ timestamp: streamBefore.lastClaimed + elapsed });

    await vault.write.claimSalary({ account: employee.account });

    const expectedGross = rate * elapsed; // 1,200,000
    const expectedTax = (expectedGross * taxBps) / BPS_DENOM; // 300,000
    const expectedNet = expectedGross - expectedTax; // 900,000

    const stubIds = await vault.read.getEmployeePaystubIds([employee.account.address]);
    assert.equal(stubIds.length, 1);

    const stub = await vault.read.getPaystub([stubIds[0]]);
    assert.equal(stub.isBonus, false);

    const decGross = await fhevm.helpers.decryptUint64({
      euint64: stub.grossAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });
    const decTax = await fhevm.helpers.decryptUint64({
      euint64: stub.taxAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });
    const decNet = await fhevm.helpers.decryptUint64({
      euint64: stub.netAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });

    assert.equal(decGross, expectedGross);
    assert.equal(decTax, expectedTax);
    assert.equal(decNet, expectedNet);

    assert.equal(await decryptTokenBal(token, employee.account.address, employee.account.address), expectedNet);
    assert.equal(await decryptTokenBal(token, taxEscrow.account.address, taxEscrow.account.address), expectedTax);
    assert.equal(
      await decryptTokenBal(token, vault.address, owner.account.address),
      20_000_000n - expectedGross,
    );
  });

  void it('snapshots accrual on pause/raise, updates totalBurnRate, and clamps to maxCap', async function () {
    const { token, vault } = await deployFixture();

    await token.write.mintPlaintext([owner.account.address, 50_000_000n]);
    await fund(vault, 50_000_000n);

    // Start at 1,000/s, 10% tax, 150,000 cap
    await configureStream(vault, employee.account.address, 1_000n, 1_000n, 150_000n, true);
    let stream = await vault.read.getStream([employee.account.address]);

    // Accrue 50s -> 50,000 snapshotted when paused
    await testClient.setNextBlockTimestamp({ timestamp: stream.lastClaimed + 50n });
    const encPause = await fhevm.helpers.encryptBool({
      value: false,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.setStreamActive(
      [employee.account.address, encPause.externalEbool, encPause.inputProof],
      { account: owner.account },
    );

    const [, burnWhilePaused] = await vault.read.getTreasuryHandles();
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: burnWhilePaused as Hex,
        contractAddress: vault.address,
        userAddress: owner.account.address,
      }),
      0n,
    );

    // 200s pass while paused -> zero extra accrual
    stream = await vault.read.getStream([employee.account.address]);
    await testClient.setNextBlockTimestamp({ timestamp: stream.lastClaimed + 200n });

    // Resume with raise to 2,000/s, same 150,000 cap
    await configureStream(vault, employee.account.address, 2_000n, 1_000n, 150_000n, true);
    const [, burnAfterRaise] = await vault.read.getTreasuryHandles();
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: burnAfterRaise as Hex,
        contractAddress: vault.address,
        userAddress: owner.account.address,
      }),
      2_000n,
    );

    // Advance 100s -> 50,000 snapshotted + 200,000 new = 250,000 raw -> clamped to 150,000 maxCap
    stream = await vault.read.getStream([employee.account.address]);
    await testClient.setNextBlockTimestamp({ timestamp: stream.lastClaimed + 100n });
    await vault.write.claimSalary({ account: employee.account });

    const stub = await vault.read.getPaystub([0n]);
    const decGross = await fhevm.helpers.decryptUint64({
      euint64: stub.grossAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });
    assert.equal(decGross, 150_000n);
  });

  void it('preserves unpaid wages in accruedUnclaimed when vault is underfunded and pays after top-up', async function () {
    const { token, vault } = await deployFixture();

    // Fund only 100,000 while employee will accrue 500,000
    await token.write.mintPlaintext([owner.account.address, 2_000_000n]);
    await fund(vault, 100_000n);

    await configureStream(vault, employee.account.address, 5_000n, 2_000n, 5_000_000n, true);
    let stream = await vault.read.getStream([employee.account.address]);

    // 100s -> 500,000 owed > 100,000 balance -> branchless 0 payout, 500,000 carried over
    await testClient.setNextBlockTimestamp({ timestamp: stream.lastClaimed + 100n });
    await vault.write.claimSalary({ account: employee.account });

    const firstStub = await vault.read.getPaystub([0n]);
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: firstStub.grossAmount as Hex,
        contractAddress: vault.address,
        userAddress: employee.account.address,
      }),
      0n,
    );

    stream = await vault.read.getStream([employee.account.address]);
    assert.equal(
      await fhevm.helpers.decryptUint64({
        euint64: stream.accruedUnclaimed as Hex,
        contractAddress: vault.address,
        userAddress: employee.account.address,
      }),
      500_000n,
    );

    // Employer tops up treasury by 1,000,000
    await fund(vault, 1_000_000n);

    // 20s later -> 500,000 carried over + 100,000 fresh = 600,000 gross
    stream = await vault.read.getStream([employee.account.address]);
    await testClient.setNextBlockTimestamp({ timestamp: stream.lastClaimed + 20n });
    await vault.write.claimSalary({ account: employee.account });

    const secondStub = await vault.read.getPaystub([1n]);
    const decGross = await fhevm.helpers.decryptUint64({
      euint64: secondStub.grossAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });
    const decTax = await fhevm.helpers.decryptUint64({
      euint64: secondStub.taxAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });
    const decNet = await fhevm.helpers.decryptUint64({
      euint64: secondStub.netAmount as Hex,
      contractAddress: vault.address,
      userAddress: employee.account.address,
    });

    assert.equal(decGross, 600_000n);
    assert.equal(decTax, 120_000n);
    assert.equal(decNet, 480_000n);
  });

  void it('settles confidential spot bonuses and enforces selective auditor ACL isolation', async function () {
    const { token, vault } = await deployFixture();

    await token.write.mintPlaintext([owner.account.address, 10_000_000n]);
    await fund(vault, 10_000_000n);
    await configureStream(vault, employee.account.address, 1_000n, 1_500n, 50_000_000n, true);

    const encBonus = await fhevm.helpers.encryptUint64({
      value: 2_000_000n,
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });
    await vault.write.payBonus([employee.account.address, encBonus.externalEuint64, encBonus.inputProof], {
      account: owner.account,
    });

    const stub = await vault.read.getPaystub([0n]);
    assert.equal(stub.isBonus, true);

    // Before ACL grant: auditor cannot decrypt
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: stub.netAmount as Hex,
        contractAddress: vault.address,
        userAddress: auditor.account.address,
      }),
    );

    // Employee grants auditor read access to stub #0
    await vault.write.grantPaystubAccess([0n, auditor.account.address], { account: employee.account });

    const auditorGross = await fhevm.helpers.decryptUint64({
      euint64: stub.grossAmount as Hex,
      contractAddress: vault.address,
      userAddress: auditor.account.address,
    });
    const auditorTax = await fhevm.helpers.decryptUint64({
      euint64: stub.taxAmount as Hex,
      contractAddress: vault.address,
      userAddress: auditor.account.address,
    });
    const auditorNet = await fhevm.helpers.decryptUint64({
      euint64: stub.netAmount as Hex,
      contractAddress: vault.address,
      userAddress: auditor.account.address,
    });

    assert.equal(auditorGross, 2_000_000n);
    assert.equal(auditorTax, 300_000n);
    assert.equal(auditorNet, 1_700_000n);

    // Stranger still blocked
    await assert.rejects(
      fhevm.helpers.decryptUint64({
        euint64: stub.netAmount as Hex,
        contractAddress: vault.address,
        userAddress: stranger.account.address,
      }),
    );
  });

  void it('verifies KMS-signed runway solvency proofs and rejects forged values and replays', async function () {
    const { token, vault } = await deployFixture();

    // Burn rate = 100/sec -> 30 days = 259,200,000 units
    const burnRate = 100n;
    const thirtyDays = 30n * ONE_DAY;
    const funded = 300_000_000n;

    await token.write.mintPlaintext([owner.account.address, funded]);
    await fund(vault, funded);
    await configureStream(vault, employee.account.address, burnRate, 2_000n, 1_000_000_000n, true);

    // 1. Solvent case (30 days required: 259.2M <= 300M)
    await vault.write.requestRunwayProof([thirtyDays], { account: owner.account });
    const pendingProof = await vault.read.getRunwayProof([0n]);
    assert.equal(pendingProof.stage, 1); // Pending

    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: pendingProof.solventHandle as Hex,
    });
    assert.equal(clearValue, true);

    // Forged clear value (false instead of true) must revert
    await assert.rejects(
      vault.write.finalizeRunwayProof([0n, false, checkSignaturesArgs.decryptionProof], {
        account: stranger.account,
      }),
    );

    // Legitimate finalization succeeds (permissionless once KMS proof exists)
    await vault.write.finalizeRunwayProof([0n, clearValue, checkSignaturesArgs.decryptionProof], {
      account: stranger.account,
    });
    const finalized = await vault.read.getRunwayProof([0n]);
    assert.equal(finalized.stage, 2); // Finalized
    assert.equal(finalized.verifiedSolvent, true);

    // Replay on already-finalized proof must revert
    await assert.rejects(
      vault.write.finalizeRunwayProof([0n, clearValue, checkSignaturesArgs.decryptionProof], {
        account: stranger.account,
      }),
    );

    // 2. Insolvent case (90 days required: 777.6M > 300M)
    await vault.write.requestRunwayProof([90n * ONE_DAY], { account: owner.account });
    const insolventPending = await vault.read.getRunwayProof([1n]);
    const insolventDec = await fhevm.helpers.decryptPublicBoolWithSignatures({
      ebool: insolventPending.solventHandle as Hex,
    });
    assert.equal(insolventDec.clearValue, false);

    await vault.write.finalizeRunwayProof([1n, false, insolventDec.checkSignaturesArgs.decryptionProof], {
      account: owner.account,
    });
    const insolventFinal = await vault.read.getRunwayProof([1n]);
    assert.equal(insolventFinal.stage, 2);
    assert.equal(insolventFinal.verifiedSolvent, false);
  });

  void it('supports commit-reveal position invite links, blocks front-running, and paginates slots', async function () {
    const { token, vault } = await deployFixture();
    await token.write.mintPlaintext([owner.account.address, 500_000_000n]);
    await fund(vault, 500_000_000n);

    const secret = ('0x' + 'ab'.repeat(32)) as Hex;
    const secretHash = keccak256(secret);
    const wrongSecret = ('0x' + 'cd'.repeat(32)) as Hex;

    const enc = await fhevm.client.encryptValues({
      values: [
        { type: 'euint64', value: 100n },
        { type: 'euint64', value: 2000n },
        { type: 'euint64', value: 100_000_000n },
        { type: 'ebool', value: true },
      ],
      contractAddress: vault.address,
      userAddress: owner.account.address,
    });

    await vault.write.createPositionInvite(
      [
        'Protocol Engineer',
        secretHash,
        enc.encryptedValues[0],
        enc.encryptedValues[1],
        enc.encryptedValues[2],
        enc.encryptedValues[3],
        enc.inputProof,
      ],
      { account: owner.account },
    );

    const [pageBefore, totalBefore] = await vault.read.getPositionSlotsPage([0n, 10n]);
    assert.equal(totalBefore, 1n);
    assert.equal(pageBefore.length, 1);
    assert.equal(pageBefore[0].positionTag, 'Protocol Engineer');
    assert.equal(pageBefore[0].status, 0); // Pending

    // Accepting without committing first must revert (anti-front-run)
    await assert.rejects(
      vault.write.acceptPositionInvite([0n, secret], { account: employee.account }),
    );

    // Employee commits keccak256(abi.encodePacked(employee, secret))
    const empCommit = keccak256(
      encodePacked(['address', 'bytes32'], [employee.account.address, secret]),
    );
    await vault.write.commitPositionInvite([0n, empCommit], { account: employee.account });
    await testClient.mine({ blocks: 1 });

    // Front-runner (stranger) copying secret without their own commit must revert
    await assert.rejects(
      vault.write.acceptPositionInvite([0n, secret], { account: stranger.account }),
    );

    // Wrong secret from committed employee must revert
    await assert.rejects(
      vault.write.acceptPositionInvite([0n, wrongSecret], { account: employee.account }),
    );

    // Employee reveals valid secret and binds wallet
    await vault.write.acceptPositionInvite([0n, secret], { account: employee.account });

    const slotsAfter = await vault.read.getPositionSlots();
    assert.equal(slotsAfter[0].status, 1); // Claimed
    assert.equal(await vault.read.getEmployeePositionTag([employee.account.address]), 'Protocol Engineer');

    // Advance time and claim salary
    const blk = await publicClient.getBlock();
    await testClient.setNextBlockTimestamp({ timestamp: blk.timestamp + 100n });
    await testClient.mine({ blocks: 1 });

    await vault.write.claimSalary({ account: employee.account });
    const stubIds = await vault.read.getEmployeePaystubIds([employee.account.address]);
    assert.equal(stubIds.length, 1);

    // Create and revoke a second invite + verify paginated read
    await vault.write.createPositionInvite(
      [
        'Design Lead',
        keccak256(wrongSecret),
        enc.encryptedValues[0],
        enc.encryptedValues[1],
        enc.encryptedValues[2],
        enc.encryptedValues[3],
        enc.inputProof,
      ],
      { account: owner.account },
    );
    await vault.write.revokePositionInvite([1n], { account: owner.account });
    const [page2, total2] = await vault.read.getPositionSlotsPage([1n, 1n]);
    assert.equal(total2, 2n);
    assert.equal(page2.length, 1);
    assert.equal(page2[0].status, 2); // Revoked
  });
});
