// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @title HextraceDividendToken
/// @notice A coin whose holders are owed part of its trading fee. Supply and transfers behave as in HextraceToken;
///         on top of that the contract remembers how much each wallet has earned. It never touches the money: the
///         hook holds it, tells this contract how much came in, and asks how much a wallet may take out.
/// @dev Earnings are tracked with one running figure, "paid per coin so far", scaled by MAGNITUDE. A wallet's total is
///      its balance times that figure plus a personal correction. The correction moves with every transfer, so coins
///      bring no past earnings to a new holder and leave none behind.
///
///      Wallets in `isExcluded` are places, not holders: the pool, the hook, the launcher, the burn address.
///
///      Coins are EIP-1167 clones of one deployed copy. `initialize` works once per clone and only for the token
///      deployer, which calls it in the launch transaction. The deployed copy itself stays empty.
contract HextraceDividendToken is ERC20 {
    using SafeCast for uint256;

    /// @notice The launchpad this coin was launched on.
    string public constant LAUNCHPAD = "HEXTRACE";

    /// @notice Total supply, minted once when the coin is set up.
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint256 internal constant MAGNITUDE = 2 ** 128;
    /// @notice If holders have fewer coins than this between them, the money waits for the next trade. Otherwise the first
    ///         wallet with a few coins would take everything.
    uint256 public constant MIN_ELIGIBLE = 1_000e18;

    /// @notice The launcher that receives the whole supply of a new coin.
    address public immutable launcher;
    /// @notice The contract that creates coins. It sets each one up, once, as it creates it.
    address public immutable deployer;

    string internal _coinName;
    string internal _coinSymbol;
    /// @notice Where the picture, text and links given at launch can be read. Fixed.
    string public metadataURI;
    /// @notice The HEXTRACE hook: the only address that books distributions and payouts. Set once, at set-up.
    address public hook;

    /// @notice Addresses that hold no dividend shares. Fixed when the coin is set up.
    mapping(address account => bool) public isExcluded;
    /// @notice Coins that earn: the balances of every wallet that is not in `isExcluded`, added up.
    uint256 public eligibleSupply;
    /// @notice Money that came in while there was nobody to give it to. Goes out with the next amount.
    uint256 public undistributed;
    /// @notice Everything holders have been credited since launch.
    uint256 public totalDistributed;

    uint256 internal _magnifiedPerShare;
    mapping(address account => int256) internal _corrections;
    /// @notice What a wallet has taken out.
    mapping(address account => uint256) public withdrawn;

    event DividendsDistributed(uint256 amount, uint256 eligibleSupply);
    event DividendWithdrawn(address indexed account, uint256 amount);

    error NotHook();
    error NotDeployer();
    error AlreadySetUp();

    constructor(address launcher_) ERC20("", "") {
        launcher = launcher_;
        deployer = msg.sender;
    }

    /// @notice Names the coin, fixes its hook and the addresses without shares, and mints its whole supply to the
    ///         launcher. Once, by the deployer, at creation.
    function initialize(
        string calldata name_,
        string calldata symbol_,
        string calldata metadataURI_,
        address hook_,
        address[] calldata excluded
    ) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (totalSupply() != 0) revert AlreadySetUp();
        _coinName = name_;
        _coinSymbol = symbol_;
        metadataURI = metadataURI_;
        hook = hook_;
        isExcluded[launcher] = true;
        isExcluded[hook_] = true;
        for (uint256 i; i < excluded.length; ++i) {
            isExcluded[excluded[i]] = true;
        }
        _mint(launcher, TOTAL_SUPPLY);
    }

    function name() public view override returns (string memory) {
        return _coinName;
    }

    function symbol() public view override returns (string memory) {
        return _coinSymbol;
    }

    /// @notice The HEXTRACE launcher, under the name trackers look for. Same address as `launcher`.
    function factory() external view returns (address) {
        return launcher;
    }

    /// @notice The launch metadata under its standard name (ERC-7572). Same text as `metadataURI`.
    function contractURI() external view returns (string memory) {
        return metadataURI;
    }

    modifier onlyHook() {
        if (msg.sender != hook) revert NotHook();
        _;
    }

    /// @notice Credits `amount`, and whatever was waiting, to all earning coins in one step. The hook calls this in the
    ///         trade the money came from.
    function distribute(uint256 amount) external onlyHook {
        uint256 total = amount + undistributed;
        if (total == 0) return;
        uint256 base = eligibleSupply;
        if (base < MIN_ELIGIBLE) {
            undistributed = total;
            return;
        }
        undistributed = 0;
        _magnifiedPerShare += total * MAGNITUDE / base;
        totalDistributed += total;
        emit DividendsDistributed(total, base);
    }

    /// @notice Books everything `account` is owed as taken out. The hook sends the returned amount.
    function withdrawFor(address account) external onlyHook returns (uint256 amount) {
        amount = dividendOf(account);
        if (amount == 0) return 0;
        withdrawn[account] += amount;
        emit DividendWithdrawn(account, amount);
    }

    /// @notice What `account` has earned since launch, including what it already took.
    function accumulativeDividendOf(address account) public view returns (uint256) {
        if (isExcluded[account]) return 0;
        int256 magnified = (_magnifiedPerShare * balanceOf(account)).toInt256() + _corrections[account];
        return magnified <= 0 ? 0 : uint256(magnified) / MAGNITUDE;
    }

    /// @notice What `account` can take out right now.
    function dividendOf(address account) public view returns (uint256) {
        uint256 total = accumulativeDividendOf(account);
        uint256 paid = withdrawn[account];
        return total > paid ? total - paid : 0;
    }

    /// @dev A move of coins must not move earnings: both corrections absorb it. Also updates `eligibleSupply`.
    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        bool fromIn = from != address(0) && !isExcluded[from];
        bool toIn = to != address(0) && !isExcluded[to];
        if (!fromIn && !toIn) return;
        int256 magnified = (_magnifiedPerShare * value).toInt256();
        if (fromIn) _corrections[from] += magnified;
        if (toIn) _corrections[to] -= magnified;
        if (fromIn && !toIn) eligibleSupply -= value;
        else if (toIn && !fromIn) eligibleSupply += value;
    }
}
