// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint64, ebool, externalEuint64, externalEbool } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaMultiChainConfig } from "@fhevm/solidity/config/ZamaConfig.sol";
import { IERC7984 } from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title SignetVault
/// @notice Confidential streaming payroll, homomorphic tax withholding, and KMS-proven
///         runway solvency vault built on Zama FHEVM and ERC-7984 confidential stablecoins.
contract SignetVault is ZamaMultiChainConfig, Ownable, ReentrancyGuard {
    uint64 public constant BPS_DENOMINATOR = 10_000;

    enum InviteStatus {
        Pending,
        Claimed,
        Revoked
    }

    struct PositionInvite {
        uint256 id;
        string positionTag;
        bytes32 secretHash;
        uint64 createdAt;
        uint64 claimedAt;
        InviteStatus status;
        euint64 ratePerSecond;
        euint64 taxBps;
        euint64 maxCap;
        ebool isActive;
    }

    struct PositionSlotView {
        uint256 id;
        string positionTag;
        uint64 createdAt;
        uint64 claimedAt;
        InviteStatus status;
        euint64 ratePerSecond;
        euint64 taxBps;
        euint64 maxCap;
        ebool isActive;
    }

    enum ProofStage {
        None,
        Pending,
        Finalized
    }

    struct Stream {
        bool exists;
        uint64 lastClaimed;
        uint64 updatedAt;
        euint64 ratePerSecond;
        euint64 taxBps;
        euint64 maxCap;
        euint64 totalClaimed;
        euint64 accruedUnclaimed;
        ebool isActive;
    }

    struct Paystub {
        uint256 id;
        address employee;
        uint64 timestamp;
        bool isBonus;
        euint64 grossAmount;
        euint64 taxAmount;
        euint64 netAmount;
    }

    struct RunwayProof {
        uint256 id;
        uint64 horizonSeconds;
        uint64 requestedAt;
        uint64 finalizedAt;
        ProofStage stage;
        bool verifiedSolvent;
        ebool solventHandle;
    }

    IERC7984 public immutable token;
    address public taxEscrow;

    euint64 private _totalBurnRate;
    euint64 private _totalFunded;
    euint64 private _totalTaxWithheld;

    address[] private _employees;
    mapping(address => Stream) private _streams;

    uint256 public nextPaystubId;
    mapping(uint256 => Paystub) private _paystubs;
    mapping(address => uint256[]) private _employeePaystubs;

    uint256 public nextRunwayProofId;
    mapping(uint256 => RunwayProof) private _runwayProofs;

    uint256 public nextPositionInviteId;
    mapping(uint256 => PositionInvite) private _positionInvites;
    uint256 public constant INVITE_COMMIT_DELAY = 1;

    struct InviteCommit {
        bytes32 commitment;
        uint64 blockNumber;
    }

    mapping(uint256 => mapping(address => InviteCommit)) private _inviteCommits;
    mapping(uint256 => address) private _inviteEmployee;
    mapping(address => string) private _employeePositionTag;

    event PositionInviteCreated(uint256 indexed inviteId, string positionTag, uint64 timestamp);
    event PositionInviteCommitted(uint256 indexed inviteId, uint64 blockNumber);
    event PositionInviteClaimed(uint256 indexed inviteId, string positionTag, uint64 timestamp);
    event PositionInviteRevoked(uint256 indexed inviteId, uint64 timestamp);
    event PositionStatusUpdated(uint256 indexed inviteId, uint64 timestamp);

    event TreasuryFunded(address indexed funder, bytes32 movedHandle);
    event TreasuryWithdrawn(address indexed to, bytes32 movedHandle);
    event TaxEscrowUpdated(address indexed newTaxEscrow);
    event StreamConfigured(address indexed employee, bool isNew, uint64 timestamp);
    event StreamStatusUpdated(address indexed employee, uint64 timestamp);
    event PaystubIssued(uint256 indexed paystubId, address indexed employee, bool isBonus, uint64 timestamp);
    event PaystubAccessGranted(uint256 indexed paystubId, address indexed auditor, address indexed grantedBy);
    event StreamAuditAccessGranted(address indexed employee, address indexed auditor);
    event TreasuryAuditAccessGranted(address indexed auditor);
    event RunwayProofRequested(uint256 indexed proofId, uint64 horizonSeconds, bytes32 solventHandle);
    event RunwayProofFinalized(uint256 indexed proofId, uint64 horizonSeconds, bool isSolvent);

    error ZeroAddress();
    error StreamNotFound();
    error Unauthorized();
    error InvalidHorizon();
    error ProofNotPending();
    error InvalidPositionTag();
    error InvalidInviteSecret();
    error InviteCommitRequired();
    error InviteCommitTooRecent();
    error InviteCommitMismatch();
    error InviteNotFound();
    error InviteNotPending();
    error InviteNotClaimed();
    error StreamAlreadyExists();

    constructor(address token_, address taxEscrow_, address initialOwner) Ownable(initialOwner) {
        if (token_ == address(0) || taxEscrow_ == address(0)) revert ZeroAddress();
        token = IERC7984(token_);
        taxEscrow = taxEscrow_;

        _totalBurnRate = FHE.asEuint64(0);
        _totalFunded = FHE.asEuint64(0);
        _totalTaxWithheld = FHE.asEuint64(0);

        FHE.allowThis(_totalBurnRate);
        FHE.allow(_totalBurnRate, initialOwner);
        FHE.allowThis(_totalFunded);
        FHE.allow(_totalFunded, initialOwner);
        FHE.allowThis(_totalTaxWithheld);
        FHE.allow(_totalTaxWithheld, initialOwner);
        FHE.allow(_totalTaxWithheld, taxEscrow_);
    }

    // -------------------------------------------------------------------------
    // Treasury Custody (ERC-7984)
    // -------------------------------------------------------------------------

    /// @notice Employer pulls cUSDC into SignetVault. Requires `token.setOperator(vault, until)` first.
    /// @dev Credits the actual returned transfer handle, never the requested input.
    function fundTreasury(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, address(token));

        euint64 moved = token.confidentialTransferFrom(msg.sender, address(this), requested);
        _totalFunded = FHE.add(_totalFunded, moved);

        FHE.allowThis(_totalFunded);
        FHE.allow(_totalFunded, owner());
        FHE.allowThis(moved);
        FHE.allow(moved, owner());
        _syncVaultBalanceAcl(owner());

        emit TreasuryFunded(msg.sender, euint64.unwrap(moved));
    }

    /// @notice Employer withdraws surplus cUSDC from SignetVault.
    function withdrawTreasury(externalEuint64 encAmount, bytes calldata inputProof) external onlyOwner nonReentrant {
        euint64 requested = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(requested, address(token));

        euint64 moved = token.confidentialTransfer(owner(), requested);
        FHE.allowThis(moved);
        FHE.allow(moved, owner());
        _syncVaultBalanceAcl(owner());

        emit TreasuryWithdrawn(owner(), euint64.unwrap(moved));
    }

    /// @notice Grants owner read access to the vault's latest cUSDC balance handle (e.g. after direct transfers).
    function syncTreasuryBalanceAccess() external onlyOwner {
        _syncVaultBalanceAcl(owner());
    }

    function setTaxEscrow(address newTaxEscrow) external onlyOwner {
        if (newTaxEscrow == address(0)) revert ZeroAddress();
        taxEscrow = newTaxEscrow;
        FHE.allow(_totalTaxWithheld, newTaxEscrow);
        emit TaxEscrowUpdated(newTaxEscrow);
    }

    // -------------------------------------------------------------------------
    // Encrypted Stream Configuration
    // -------------------------------------------------------------------------

    /// @notice Create or update an employee's encrypted salary stream and update encrypted total burn rate.
    function setStream(
        address employee,
        externalEuint64 encRatePerSecond,
        externalEuint64 encTaxBps,
        externalEuint64 encMaxCap,
        externalEbool encIsActive,
        bytes calldata inputProof
    ) external onlyOwner {
        if (employee == address(0)) revert ZeroAddress();

        euint64 newRate = FHE.fromExternal(encRatePerSecond, inputProof);
        euint64 newTaxBps = FHE.min(FHE.fromExternal(encTaxBps, inputProof), FHE.asEuint64(BPS_DENOMINATOR));
        euint64 newCap = FHE.fromExternal(encMaxCap, inputProof);
        ebool newActive = FHE.fromExternal(encIsActive, inputProof);

        _upsertStream(employee, newRate, newTaxBps, newCap, newActive);
    }

    /// @notice Pause or resume an employee's stream without revealing status on-chain.
    function setStreamActive(
        address employee,
        externalEbool encIsActive,
        bytes calldata inputProof
    ) external onlyOwner {
        Stream storage s = _streams[employee];
        if (!s.exists) revert StreamNotFound();

        _snapshotAccrual(s);

        ebool newActive = FHE.fromExternal(encIsActive, inputProof);
        euint64 zero = FHE.asEuint64(0);
        euint64 oldEffectiveRate = FHE.select(s.isActive, s.ratePerSecond, zero);
        euint64 newEffectiveRate = FHE.select(newActive, s.ratePerSecond, zero);

        _totalBurnRate = FHE.add(FHE.sub(_totalBurnRate, oldEffectiveRate), newEffectiveRate);
        s.isActive = newActive;
        s.updatedAt = uint64(block.timestamp);

        _grantStreamAcls(s, employee);
        FHE.allowThis(_totalBurnRate);
        FHE.allow(_totalBurnRate, owner());

        emit StreamStatusUpdated(employee, uint64(block.timestamp));
    }

    // -------------------------------------------------------------------------
    // Address-Blind Position Invite Onboarding
    // -------------------------------------------------------------------------

    /// @notice Employer creates an encrypted payroll slot tied to a position tag and secret hash (no wallet address needed).
    function createPositionInvite(
        string calldata positionTag,
        bytes32 secretHash,
        externalEuint64 encRatePerSecond,
        externalEuint64 encTaxBps,
        externalEuint64 encMaxCap,
        externalEbool encIsActive,
        bytes calldata inputProof
    ) external onlyOwner returns (uint256 inviteId) {
        if (bytes(positionTag).length == 0 || bytes(positionTag).length > 64) revert InvalidPositionTag();
        if (secretHash == bytes32(0)) revert InvalidInviteSecret();

        inviteId = nextPositionInviteId++;
        PositionInvite storage inv = _positionInvites[inviteId];
        inv.id = inviteId;
        inv.positionTag = positionTag;
        inv.secretHash = secretHash;
        inv.createdAt = uint64(block.timestamp);
        inv.status = InviteStatus.Pending;

        inv.ratePerSecond = FHE.fromExternal(encRatePerSecond, inputProof);
        inv.taxBps = FHE.min(FHE.fromExternal(encTaxBps, inputProof), FHE.asEuint64(BPS_DENOMINATOR));
        inv.maxCap = FHE.fromExternal(encMaxCap, inputProof);
        inv.isActive = FHE.fromExternal(encIsActive, inputProof);

        _grantInviteAcls(inv);

        emit PositionInviteCreated(inviteId, positionTag, uint64(block.timestamp));
    }

    function _grantInviteAcls(PositionInvite storage inv) internal {
        address employer = owner();
        FHE.allowThis(inv.ratePerSecond);
        FHE.allow(inv.ratePerSecond, employer);
        FHE.allowThis(inv.taxBps);
        FHE.allow(inv.taxBps, employer);
        FHE.allowThis(inv.maxCap);
        FHE.allow(inv.maxCap, employer);
        FHE.allowThis(inv.isActive);
        FHE.allow(inv.isActive, employer);
    }

    /// @notice Employer revokes a pending position invite before it is claimed.
    function revokePositionInvite(uint256 inviteId) external onlyOwner {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        PositionInvite storage inv = _positionInvites[inviteId];
        if (inv.status != InviteStatus.Pending) revert InviteNotPending();

        inv.status = InviteStatus.Revoked;
        emit PositionInviteRevoked(inviteId, uint64(block.timestamp));
    }

    /// @notice Step 1 of anti-front-running invite acceptance: commit keccak256(abi.encodePacked(msg.sender, secret)).
    function commitPositionInvite(uint256 inviteId, bytes32 commitment) external {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        if (_positionInvites[inviteId].status != InviteStatus.Pending) revert InviteNotPending();
        if (commitment == bytes32(0)) revert InviteCommitMismatch();

        _inviteCommits[inviteId][msg.sender] = InviteCommit({
            commitment: commitment,
            blockNumber: uint64(block.number)
        });
        emit PositionInviteCommitted(inviteId, uint64(block.number));
    }

    /// @notice Step 2: Employee reveals secret after INVITE_COMMIT_DELAY blocks to bind wallet and receive FHE ACL rights.
    function acceptPositionInvite(uint256 inviteId, bytes32 secret) external nonReentrant {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        PositionInvite storage inv = _positionInvites[inviteId];
        if (inv.status != InviteStatus.Pending) revert InviteNotPending();

        InviteCommit memory c = _inviteCommits[inviteId][msg.sender];
        if (c.commitment == bytes32(0)) revert InviteCommitRequired();
        if (block.number < uint256(c.blockNumber) + INVITE_COMMIT_DELAY) revert InviteCommitTooRecent();
        if (c.commitment != keccak256(abi.encodePacked(msg.sender, secret))) revert InviteCommitMismatch();

        if (keccak256(abi.encodePacked(secret)) != inv.secretHash) revert InvalidInviteSecret();
        if (_streams[msg.sender].exists) revert StreamAlreadyExists();

        delete _inviteCommits[inviteId][msg.sender];
        inv.status = InviteStatus.Claimed;
        inv.claimedAt = uint64(block.timestamp);
        _inviteEmployee[inviteId] = msg.sender;
        _employeePositionTag[msg.sender] = inv.positionTag;

        _upsertStream(msg.sender, inv.ratePerSecond, inv.taxBps, inv.maxCap, inv.isActive);

        emit PositionInviteClaimed(inviteId, inv.positionTag, uint64(block.timestamp));
    }

    /// @notice Employer pauses or resumes a claimed position by inviteId without needing the employee address.
    function setPositionActive(
        uint256 inviteId,
        externalEbool encIsActive,
        bytes calldata inputProof
    ) external onlyOwner {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        address employee = _inviteEmployee[inviteId];
        if (employee == address(0)) revert InviteNotClaimed();

        Stream storage s = _streams[employee];
        if (!s.exists) revert StreamNotFound();

        _snapshotAccrual(s);

        ebool newActive = FHE.fromExternal(encIsActive, inputProof);
        euint64 zero = FHE.asEuint64(0);
        euint64 oldEffectiveRate = FHE.select(s.isActive, s.ratePerSecond, zero);
        euint64 newEffectiveRate = FHE.select(newActive, s.ratePerSecond, zero);

        _totalBurnRate = FHE.add(FHE.sub(_totalBurnRate, oldEffectiveRate), newEffectiveRate);
        s.isActive = newActive;
        s.updatedAt = uint64(block.timestamp);

        PositionInvite storage inv = _positionInvites[inviteId];
        inv.isActive = newActive;
        FHE.allowThis(inv.isActive);
        FHE.allow(inv.isActive, owner());

        _grantStreamAcls(s, employee);
        FHE.allowThis(_totalBurnRate);
        FHE.allow(_totalBurnRate, owner());

        emit PositionStatusUpdated(inviteId, uint64(block.timestamp));
    }

    /// @notice Employer pays an encrypted spot bonus to a claimed position by inviteId without seeing the wallet address.
    function payPositionBonus(
        uint256 inviteId,
        externalEuint64 encGrossBonus,
        bytes calldata inputProof
    ) external onlyOwner nonReentrant returns (uint256 paystubId) {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        address employee = _inviteEmployee[inviteId];
        if (employee == address(0)) revert InviteNotClaimed();

        Stream storage s = _streams[employee];
        euint64 requestedBonus = FHE.fromExternal(encGrossBonus, inputProof);
        ebool canPay = FHE.ge(_vaultBalance(), requestedBonus);
        euint64 payableBonus = FHE.select(canPay, requestedBonus, FHE.asEuint64(0));
        euint64 taxRate = s.exists ? s.taxBps : FHE.asEuint64(0);

        (euint64 actualGross, euint64 taxMoved, euint64 netMoved) = _settleSplit(employee, payableBonus, taxRate);
        _syncVaultBalanceAcl(owner());

        paystubId = _recordPaystub(employee, true, actualGross, taxMoved, netMoved);
    }

    // -------------------------------------------------------------------------
    // Salary Claims & Confidential Spot Bonuses
    // -------------------------------------------------------------------------

    /// @notice Employee claims accrued salary. Splits gross into net + tax homomorphically via FHE.mulDiv.
    /// @dev If the vault is underfunded, transfers settle 0 branchlessly and unpaid wages remain accrued.
    function claimSalary() external nonReentrant returns (uint256 paystubId) {
        Stream storage s = _streams[msg.sender];
        if (!s.exists) revert StreamNotFound();

        euint64 payableGross = _prepareClaimGross(s);
        (euint64 actualGross, euint64 taxMoved, euint64 netMoved) = _settleSplit(msg.sender, payableGross, s.taxBps);

        s.totalClaimed = FHE.add(s.totalClaimed, actualGross);
        _grantStreamAcls(s, msg.sender);
        _syncVaultBalanceAcl(owner());

        paystubId = _recordPaystub(msg.sender, false, actualGross, taxMoved, netMoved);
    }

    /// @notice Employer pays an encrypted one-off bonus or milestone payout using the employee's tax rate.
    function payBonus(
        address employee,
        externalEuint64 encGrossBonus,
        bytes calldata inputProof
    ) external onlyOwner nonReentrant returns (uint256 paystubId) {
        if (employee == address(0)) revert ZeroAddress();
        Stream storage s = _streams[employee];

        euint64 requestedBonus = FHE.fromExternal(encGrossBonus, inputProof);
        ebool canPay = FHE.ge(_vaultBalance(), requestedBonus);
        euint64 payableBonus = FHE.select(canPay, requestedBonus, FHE.asEuint64(0));
        euint64 taxRate = s.exists ? s.taxBps : FHE.asEuint64(0);

        (euint64 actualGross, euint64 taxMoved, euint64 netMoved) = _settleSplit(employee, payableBonus, taxRate);
        _syncVaultBalanceAcl(owner());

        paystubId = _recordPaystub(employee, true, actualGross, taxMoved, netMoved);
    }

    // -------------------------------------------------------------------------
    // KMS-Proven On-Chain Runway Solvency Attestation
    // -------------------------------------------------------------------------

    /// @notice Evaluates `vaultBalance >= totalBurnRate * horizonSeconds` and marks ONLY the boolean publicly decryptable.
    function requestRunwayProof(uint64 horizonSeconds) external onlyOwner returns (uint256 proofId) {
        if (horizonSeconds == 0) revert InvalidHorizon();

        euint64 required = FHE.mul(_totalBurnRate, horizonSeconds);
        ebool isSolvent = FHE.ge(_vaultBalance(), required);

        FHE.allowThis(isSolvent);
        FHE.allow(isSolvent, owner());
        FHE.makePubliclyDecryptable(isSolvent);

        proofId = nextRunwayProofId++;
        _runwayProofs[proofId] = RunwayProof({
            id: proofId,
            horizonSeconds: horizonSeconds,
            requestedAt: uint64(block.timestamp),
            finalizedAt: 0,
            stage: ProofStage.Pending,
            verifiedSolvent: false,
            solventHandle: isSolvent
        });

        emit RunwayProofRequested(proofId, horizonSeconds, ebool.unwrap(isSolvent));
    }

    /// @notice Verifies KMS signatures against the stored runway handle and records the immutable attestation once.
    function finalizeRunwayProof(
        uint256 proofId,
        bool clearSolvent,
        bytes calldata decryptionProof
    ) external {
        RunwayProof storage p = _runwayProofs[proofId];
        if (p.stage != ProofStage.Pending) revert ProofNotPending();

        bytes32[] memory handlesList = new bytes32[](1);
        handlesList[0] = ebool.unwrap(p.solventHandle);

        FHE.checkSignatures(handlesList, abi.encode(clearSolvent), decryptionProof);

        p.stage = ProofStage.Finalized;
        p.verifiedSolvent = clearSolvent;
        p.finalizedAt = uint64(block.timestamp);

        emit RunwayProofFinalized(proofId, p.horizonSeconds, clearSolvent);
    }

    // -------------------------------------------------------------------------
    // Compliance / Selective Read-Only Auditor Access (Zero Custody Rights)
    // -------------------------------------------------------------------------

    /// @notice Employer or employee grants an auditor read-only decryption access to a specific paystub.
    function grantPaystubAccess(uint256 paystubId, address auditor) external {
        if (auditor == address(0)) revert ZeroAddress();
        Paystub storage stub = _paystubs[paystubId];
        if (stub.employee == address(0)) revert StreamNotFound();
        if (msg.sender != owner() && msg.sender != stub.employee) revert Unauthorized();

        FHE.allow(stub.grossAmount, auditor);
        FHE.allow(stub.taxAmount, auditor);
        FHE.allow(stub.netAmount, auditor);

        emit PaystubAccessGranted(paystubId, auditor, msg.sender);
    }

    /// @notice Employer grants an auditor read-only decryption access to an employee's stream terms.
    function grantStreamAuditAccess(address employee, address auditor) external onlyOwner {
        if (auditor == address(0)) revert ZeroAddress();
        Stream storage s = _streams[employee];
        if (!s.exists) revert StreamNotFound();

        FHE.allow(s.ratePerSecond, auditor);
        FHE.allow(s.taxBps, auditor);
        FHE.allow(s.maxCap, auditor);
        FHE.allow(s.totalClaimed, auditor);
        FHE.allow(s.accruedUnclaimed, auditor);
        FHE.allow(s.isActive, auditor);

        emit StreamAuditAccessGranted(employee, auditor);
    }

    /// @notice Employer grants an auditor read-only decryption access to aggregate treasury handles.
    function grantTreasuryAuditAccess(address auditor) external onlyOwner {
        if (auditor == address(0)) revert ZeroAddress();

        FHE.allow(_totalBurnRate, auditor);
        FHE.allow(_totalFunded, auditor);
        FHE.allow(_totalTaxWithheld, auditor);
        _syncVaultBalanceAcl(auditor);

        emit TreasuryAuditAccessGranted(auditor);
    }

    // -------------------------------------------------------------------------
    // View Functions (Return Ciphertext Handles)
    // -------------------------------------------------------------------------

    function getStream(address employee) external view returns (Stream memory) {
        return _streams[employee];
    }

    function getPaystub(uint256 paystubId) external view returns (Paystub memory) {
        return _paystubs[paystubId];
    }

    function getEmployeePaystubIds(address employee) external view returns (uint256[] memory) {
        return _employeePaystubs[employee];
    }

    function getEmployees() external view returns (address[] memory) {
        return _employees;
    }

    function getEmployeesPage(uint256 offset, uint256 limit)
        external
        view
        returns (address[] memory page, uint256 total)
    {
        total = _employees.length;
        if (offset >= total || limit == 0) return (new address[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        uint256 size = end - offset;
        page = new address[](size);
        for (uint256 i = 0; i < size; i++) {
            page[i] = _employees[offset + i];
        }
    }

    function getPositionSlotsPage(uint256 offset, uint256 limit)
        external
        view
        returns (PositionSlotView[] memory page, uint256 total)
    {
        total = nextPositionInviteId;
        if (offset >= total || limit == 0) return (new PositionSlotView[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        uint256 size = end - offset;
        page = new PositionSlotView[](size);
        for (uint256 i = 0; i < size; i++) {
            PositionInvite storage inv = _positionInvites[offset + i];
            page[i] = PositionSlotView({
                id: inv.id,
                positionTag: inv.positionTag,
                createdAt: inv.createdAt,
                claimedAt: inv.claimedAt,
                status: inv.status,
                ratePerSecond: inv.ratePerSecond,
                taxBps: inv.taxBps,
                maxCap: inv.maxCap,
                isActive: inv.isActive
            });
        }
    }

    function getRunwayProof(uint256 proofId) external view returns (RunwayProof memory) {
        return _runwayProofs[proofId];
    }

    function getPositionSlot(uint256 inviteId) external view returns (PositionSlotView memory) {
        if (inviteId >= nextPositionInviteId) revert InviteNotFound();
        PositionInvite storage inv = _positionInvites[inviteId];
        return PositionSlotView({
            id: inv.id,
            positionTag: inv.positionTag,
            createdAt: inv.createdAt,
            claimedAt: inv.claimedAt,
            status: inv.status,
            ratePerSecond: inv.ratePerSecond,
            taxBps: inv.taxBps,
            maxCap: inv.maxCap,
            isActive: inv.isActive
        });
    }

    function getPositionSlots() external view returns (PositionSlotView[] memory slots) {
        uint256 count = nextPositionInviteId;
        slots = new PositionSlotView[](count);
        for (uint256 i = 0; i < count; i++) {
            PositionInvite storage inv = _positionInvites[i];
            slots[i] = PositionSlotView({
                id: inv.id,
                positionTag: inv.positionTag,
                createdAt: inv.createdAt,
                claimedAt: inv.claimedAt,
                status: inv.status,
                ratePerSecond: inv.ratePerSecond,
                taxBps: inv.taxBps,
                maxCap: inv.maxCap,
                isActive: inv.isActive
            });
        }
    }

    function getEmployeePositionTag(address employee) external view returns (string memory) {
        return _employeePositionTag[employee];
    }

    function getTreasuryHandles()
        external
        view
        returns (euint64 vaultBalance, euint64 totalBurnRate, euint64 totalFunded, euint64 totalTaxWithheld)
    {
        return (token.confidentialBalanceOf(address(this)), _totalBurnRate, _totalFunded, _totalTaxWithheld);
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _upsertStream(
        address employee,
        euint64 newRate,
        euint64 newTaxBps,
        euint64 newCap,
        ebool newActive
    ) internal {
        Stream storage s = _streams[employee];
        bool isNew = !s.exists;
        euint64 zero = FHE.asEuint64(0);
        euint64 newEffectiveRate = FHE.select(newActive, newRate, zero);

        if (isNew) {
            s.exists = true;
            s.lastClaimed = uint64(block.timestamp);
            s.totalClaimed = zero;
            s.accruedUnclaimed = zero;
            _employees.push(employee);
            _totalBurnRate = FHE.add(_totalBurnRate, newEffectiveRate);
        } else {
            _snapshotAccrual(s);
            euint64 oldEffectiveRate = FHE.select(s.isActive, s.ratePerSecond, zero);
            _totalBurnRate = FHE.add(FHE.sub(_totalBurnRate, oldEffectiveRate), newEffectiveRate);
        }

        s.updatedAt = uint64(block.timestamp);
        s.ratePerSecond = newRate;
        s.taxBps = newTaxBps;
        s.maxCap = newCap;
        s.isActive = newActive;

        _grantStreamAcls(s, employee);
        FHE.allowThis(_totalBurnRate);
        FHE.allow(_totalBurnRate, owner());

        emit StreamConfigured(employee, isNew, uint64(block.timestamp));
    }

    function _prepareClaimGross(Stream storage s) internal returns (euint64 payableGross) {
        euint64 zero = FHE.asEuint64(0);
        uint64 elapsed = uint64(block.timestamp) - s.lastClaimed;
        s.lastClaimed = uint64(block.timestamp);

        euint64 rawGross = FHE.add(
            s.accruedUnclaimed,
            FHE.select(s.isActive, FHE.mul(s.ratePerSecond, elapsed), zero)
        );
        euint64 remainingCap = FHE.select(
            FHE.gt(s.maxCap, s.totalClaimed),
            FHE.sub(s.maxCap, s.totalClaimed),
            zero
        );
        euint64 targetGross = FHE.min(rawGross, remainingCap);

        ebool canPay = FHE.ge(_vaultBalance(), targetGross);
        payableGross = FHE.select(canPay, targetGross, zero);
        s.accruedUnclaimed = FHE.select(canPay, zero, targetGross);
    }

    function _vaultBalance() internal returns (euint64) {
        euint64 bal = token.confidentialBalanceOf(address(this));
        return FHE.isInitialized(bal) ? bal : FHE.asEuint64(0);
    }

    function _syncVaultBalanceAcl(address reader) internal {
        euint64 bal = token.confidentialBalanceOf(address(this));
        if (FHE.isInitialized(bal)) {
            FHE.allow(bal, reader);
        }
    }

    function _snapshotAccrual(Stream storage s) internal {
        uint64 elapsed = uint64(block.timestamp) - s.lastClaimed;
        s.lastClaimed = uint64(block.timestamp);
        if (elapsed == 0) return;

        euint64 delta = FHE.select(s.isActive, FHE.mul(s.ratePerSecond, elapsed), FHE.asEuint64(0));
        s.accruedUnclaimed = FHE.add(s.accruedUnclaimed, delta);
    }

    function _settleSplit(
        address employee,
        euint64 payableGross,
        euint64 taxBps
    ) internal returns (euint64 actualGross, euint64 taxMoved, euint64 netMoved) {
        euint64 taxDue = FHE.mulDiv(payableGross, taxBps, BPS_DENOMINATOR);
        euint64 netDue = FHE.sub(payableGross, taxDue);

        FHE.allowTransient(netDue, address(token));
        netMoved = token.confidentialTransfer(employee, netDue);

        FHE.allowTransient(taxDue, address(token));
        taxMoved = token.confidentialTransfer(taxEscrow, taxDue);

        actualGross = FHE.add(netMoved, taxMoved);
        _totalTaxWithheld = FHE.add(_totalTaxWithheld, taxMoved);

        FHE.allowThis(_totalTaxWithheld);
        FHE.allow(_totalTaxWithheld, owner());
        FHE.allow(_totalTaxWithheld, taxEscrow);
    }

    function _recordPaystub(
        address employee,
        bool isBonus,
        euint64 grossAmount,
        euint64 taxAmount,
        euint64 netAmount
    ) internal returns (uint256 paystubId) {
        paystubId = nextPaystubId++;
        _paystubs[paystubId] = Paystub({
            id: paystubId,
            employee: employee,
            timestamp: uint64(block.timestamp),
            isBonus: isBonus,
            grossAmount: grossAmount,
            taxAmount: taxAmount,
            netAmount: netAmount
        });
        _employeePaystubs[employee].push(paystubId);

        FHE.allowThis(grossAmount);
        FHE.allow(grossAmount, owner());
        FHE.allow(grossAmount, employee);

        FHE.allowThis(taxAmount);
        FHE.allow(taxAmount, owner());
        FHE.allow(taxAmount, employee);
        FHE.allow(taxAmount, taxEscrow);

        FHE.allowThis(netAmount);
        FHE.allow(netAmount, owner());
        FHE.allow(netAmount, employee);

        emit PaystubIssued(paystubId, employee, isBonus, uint64(block.timestamp));
    }

    function _grantStreamAcls(Stream storage s, address employee) internal {
        address employer = owner();

        FHE.allowThis(s.ratePerSecond);
        FHE.allow(s.ratePerSecond, employer);
        FHE.allow(s.ratePerSecond, employee);

        FHE.allowThis(s.taxBps);
        FHE.allow(s.taxBps, employer);
        FHE.allow(s.taxBps, employee);

        FHE.allowThis(s.maxCap);
        FHE.allow(s.maxCap, employer);
        FHE.allow(s.maxCap, employee);

        FHE.allowThis(s.totalClaimed);
        FHE.allow(s.totalClaimed, employer);
        FHE.allow(s.totalClaimed, employee);

        FHE.allowThis(s.accruedUnclaimed);
        FHE.allow(s.accruedUnclaimed, employer);
        FHE.allow(s.accruedUnclaimed, employee);

        FHE.allowThis(s.isActive);
        FHE.allow(s.isActive, employer);
        FHE.allow(s.isActive, employee);
    }
}
