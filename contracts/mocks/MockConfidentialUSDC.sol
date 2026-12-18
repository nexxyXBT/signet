// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaMultiChainConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { ERC7984 } from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @notice Local Hardhat test mock for ERC-7984 cUSDC. Production uses BSC Testnet cUSDCMock.
contract MockConfidentialUSDC is ZamaMultiChainConfig, ERC7984 {
    constructor() ERC7984("Confidential USDC Mock", "cUSDCMock", "") {}

    function mintPlaintext(address to, uint64 amount) external {
        euint64 encAmount = FHE.asEuint64(amount);
        _mint(to, encAmount);
    }
}
