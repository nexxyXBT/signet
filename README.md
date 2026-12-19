# SignetVault — Confidential Onchain Payroll on BNB Smart Chain

SignetVault is a confidential payroll and treasury protocol built on **BNB Smart Chain Testnet** using **Zama Protocol (fhEVM)** and **ERC-7984 (cUSDC)**. Employers stream per-second salaries, withhold taxes homomorphically, issue spot bonuses, and prove runway solvency via KMS-signed proofs—without exposing salaries, tax rates, treasury balances, or employee wallet addresses on-chain.

## Live BSC Testnet Deployment

| Contract | Address | Network |
| :--- | :--- | :--- |
| **SignetVault** | 0x5c527bc1d57e730ba9b1b058d00e5c96b565e105 | BSC Testnet (Chain ID 97) |
| **cUSDCMock (ERC-7984)** | 0xbD875FBC6048461f703691793049Da082CeF9e78 | BSC Testnet (Chain ID 97) |
| **USDCMock (ERC-20)** | 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC | BSC Testnet (Chain ID 97) |

## What Stays Encrypted & Who Can Decrypt It

| Data Field | On-Chain Type | Encrypted? | Who Can Decrypt (FHE ACL) |
| :--- | :--- | :---: | :--- |
| **Salary Rate / Second** | euint64 | Yes | Employer (owner) & bound Employee |
| **Tax Withholding (BPS)** | euint64 | Yes | Employer (owner) & bound Employee |
| **Max Salary Cap & Accrued Unclaimed** | euint64 | Yes | Employer (owner) & bound Employee |
| **Stream Active / Paused Status** | ebool | Yes | Employer (owner) & bound Employee |
| **Paystub Gross, Tax, & Net Amounts** | euint64 | Yes | Employee, Employer, & selectively granted Auditor |
| **Treasury & Employee cUSDC Balances** | euint64 (ERC-7984) | Yes | Respective token holder (via EIP-712 user decrypt) |
| **Runway Solvency Result** | ebool -> KMS Proof | Yes -> Public Bool | Publicly verifiable **only** as a boolean (true/false) via KMS signatures; underlying treasury balance & burn rate stay encrypted |
| **Position Tag & Invite Status** | string / enum | No | Public roster metadata (replaces wallet addresses) |

### Privacy Boundary
* **Zero plaintext financial data in Supabase or on-chain:** Supabase only stores optional display names, avatars, roles, and project names. All financial parameters are encrypted client-side via @fhevm/sdk before submission.
* **Hash-fragment invite secrets:** One-time Position Invite links pass the 32-byte secret in the URL hash (/#invite=<id>&secret=0x...) so browsers never leak it to web servers or Referer headers.
* **On-chain metadata:** acceptPositionInvite and claimSalary transactions still reveal msg.sender and timestamps on BscScan; employees are prompted to bind a fresh payroll wallet for maximum unlinkability.

## Core Features
1. **Branchless ERC-7984 Treasury Custody:** Over-balance funding and underfunded claims settle branchlessly without reverting or leaking vault liquidity.
2. **Homomorphic Streaming & Tax Splitting:** Per-second accrual, FHE.mulDiv tax withholding, and maxCap clamping execute entirely on ciphertexts.
3. **Address-Blind Position Invite Links:** Employers create encrypted role slots (Protocol Engineer, Design Lead) and share one-time links without ever collecting employee wallet addresses.
4. **KMS-Verified Runway Solvency Proofs:** Employers prove treasuryBalance >= totalBurnRate * horizonDays without revealing either number.
5. **Role-Based Onboarding (Supabase):** First-time users choose **Employer** or **Employee**, configure their profile/project, or paste a claim link to enter their dedicated workspace.

## Security & Audit Hardening
* **Anti-Front-Running Commit-Reveal (Live):** `commitPositionInvite(inviteId, keccak256(abi.encodePacked(msg.sender, secret)))` enforces a block-delay commitment before `acceptPositionInvite` can reveal the secret.
* **Paginated On-Chain Getters (Live):** `getPositionSlotsPage(offset, limit)` and `getEmployeesPage(offset, limit)` prevent unbounded RPC gas/size DoS.
* **Hash-Fragment Secrets (Live):** Invite secrets travel in `#invite=...` so browsers never leak them to servers or `Referer` headers.
* **EIP-191 Signed Supabase Auth (Live):** Open anon writes are disabled via RLS; `profiles`, `projects`, and `avatars` mutations execute through the `signet-profile` Edge Function after `viem` `verifyMessage` signature and 5-minute timestamp validation.

## Local Development

```bash
# 1. Install & compile contracts
npm install
npx hardhat compile
npx hardhat test

# 2. Run frontend
cd frontend
npm install
npm run dev
```
