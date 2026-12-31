// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {HextraceHook} from "./HextraceHook.sol";
import {HextraceTokenDeployer} from "./HextraceTokenDeployer.sol";
import {HextraceOpening} from "./libraries/HextraceOpening.sol";
import {AffiliateTerms} from "./interfaces/IHextraceAffiliate.sol";
import {IHextraceSplit, Payee} from "./interfaces/IHextraceSplit.sol";

/// @title HextraceLauncher
/// @notice The HEXTRACE factory on X Layer. One transaction creates a coin with a fixed supply of 1,000,000,000,
///         puts all of it into one Uniswap v4 position against a pair asset (native OKB or a token the admin has
///         opened) and lets the creator make a fee-free first buy up to the pair's limit. The position is locked
///         forever: this contract has no way to take liquidity out. Launching is free.
///
///         What a coin charges is chosen at launch and can never change: no fee, or 1% to 3% of each trade in half
///         steps, and how that fee is shared between holders, burn and the creator side. The creator side can be
///         one wallet or a team (HextraceSplit) and can pay the people who bring traders (HextraceHook).
///
///         HEXTRACE's own share of the fee, and what protects creators from it:
///         - it is read at launch and locked into the coin, so a coin that is live is never affected;
///         - it can never be above 20% of the fee;
///         - a raise is announced on chain 24 hours before it starts, and only for coins launched after that; a
///           cut works at once;
///         - every launch names the highest share its creator accepts, and is refused if the share is above it.
contract HextraceLauncher is IUnlockCallback, ReentrancyGuardTransient, Ownable2Step {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    /// @dev A pair asset. How a coin opens against it is worked out once, when the admin opens the pair: one spot
    ///      for a coin that sorts before the asset (currency0), one for a coin that sorts after it.
    struct Pair {
        uint128 startMcap; // in the asset's own units; 0 = closed
        uint128 maxFirstBuy;
        HextraceOpening.Spot coinFirst;
        HextraceOpening.Spot coinLast;
    }

    /// @dev HEXTRACE's share of the fee (bps of it) and an announced raise (at 0 = none).
    struct Share {
        uint16 bps;
        uint16 nextBps;
        uint40 nextAt;
    }

    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        /// address(0) = native OKB.
        address quote;
        /// 0, 100, 150, 200, 250 or 300 (no fee, or 1% to 3% in half steps).
        uint16 taxBps;
        /// The highest HEXTRACE share of the fee (bps of it) the creator accepts for this coin.
        uint16 maxShareBps;
        /// Parts of the fee left after the HEXTRACE share (bps of it); together at most 10,000, the creator keeps
        /// the rest. A part for holders makes the coin a dividend coin. Burn: buyback-and-burn.
        uint16 holderBps;
        uint16 burnBps;
        bool antiSnipe;
        /// Affiliate offer to open with the coin (bps 0 = none; the creator can open one later).
        AffiliateTerms affiliate;
        /// Optional fee-free first buy in the pair asset (native: send it as msg.value).
        uint256 firstBuy;
    }

    /// @dev What the pool manager callback needs to open a coin.
    struct Opening {
        PoolKey key;
        bool coinIs0;
        int24 edge;
        uint128 liquidity;
        address buyer;
        uint256 firstBuy;
    }

    /// @notice The launchpad this contract belongs to. Every coin it creates carries the same word.
    string public constant LAUNCHPAD = "HEXTRACE";
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint16 public constant MAX_TAX_BPS = 300;
    /// @notice HEXTRACE can never take more than this part of a fee (bps of it).
    uint16 public constant MAX_SHARE_BPS = 2_000;
    /// @notice How long before it starts a raise of the HEXTRACE share is announced.
    uint40 public constant SHARE_NOTICE = 24 hours;
    uint256 public constant MAX_NAME_BYTES = 32;
    uint256 public constant MAX_SYMBOL_BYTES = 10;
    uint256 public constant MAX_URI_BYTES = 256;
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable poolManager;
    HextraceTokenDeployer public immutable tokenDeployer;

    /// @notice The hook of every pool made here. It needs this contract's address first, so it is set afterwards, once.
    HextraceHook public hook;
    /// @notice The team split contract (set once, with the hook). It becomes the creator of every coin that shares
    ///         its creator fee between several wallets.
    address public split;
    /// @notice Receiver of the HEXTRACE share.
    address public treasury;
    /// @notice The wallet that may spend burn reserves. It can do nothing else.
    address public keeper;
    /// @notice Stops new launches while true. It has no effect on coins that are live.
    bool public launchesPaused;

    Share internal _share;
    mapping(address quote => Pair) internal _pairs;
    /// @notice Every coin launched here, in order of launch.
    address[] public coins;
    /// @notice Who receives a coin's creator fee. Zero for anything that was not launched here.
    mapping(address token => address) public creatorOf;

    event CoinLaunched(
        address indexed token,
        address indexed creator,
        bytes32 indexed poolId,
        address quote,
        uint256 startMcap,
        uint256 firstBuy,
        string name,
        string symbol,
        string metadataURI
    );
    /// @notice What the coin charges, for good. `shareBps` is the HEXTRACE share locked into it.
    event CoinTerms(
        address indexed token, uint16 taxBps, uint16 shareBps, uint16 holderBps, uint16 burnBps, bool antiSnipe
    );
    event CreatorChanged(address indexed token, address indexed previous, address indexed next);
    /// @notice The HEXTRACE share for new coins after a change: what holds now, and an announced raise (at 0 = none).
    event ShareSet(uint16 bps, uint16 nextBps, uint40 nextAt);
    event PairSet(address indexed quote, uint128 startMcap, uint128 maxFirstBuy);
    event TreasurySet(address treasury);
    event KeeperSet(address keeper);
    event LaunchesPausedSet(bool paused);

    error AlreadyInitialised();
    error NotInitialised();
    error NotPoolManager();
    error ZeroAddress();
    error Paused();
    error BadName();
    error BadSymbol();
    error BadURI();
    error PairClosed(address quote);
    error BadTax(uint16 taxBps);
    error BadSplit();
    error BadValue();
    error FirstBuyTooLarge(uint256 amount, uint256 max);
    error FirstBuyNotFilled();
    error ShareTooHigh(uint16 bps);
    error ShareAboveAccepted(uint16 bps, uint16 accepted);
    error OnlyCreator();

    constructor(IPoolManager pm, address owner_, address treasury_) Ownable(owner_) {
        if (address(pm) == address(0) || treasury_ == address(0)) revert ZeroAddress();
        poolManager = pm;
        treasury = treasury_;
        tokenDeployer = new HextraceTokenDeployer();
        emit TreasurySet(treasury_);
    }

    /// @notice One-time wiring: the hook and the split contract are deployed after this contract.
    function initialize(HextraceHook hook_, address split_) external onlyOwner {
        if (address(hook) != address(0)) revert AlreadyInitialised();
        if (address(hook_) == address(0) || split_ == address(0)) revert ZeroAddress();
        hook = hook_;
        split = split_;
    }

    // ------------------------------------------------------------------ views

    /// @notice How many coins were launched here; list them with `coins(i)`.
    function coinCount() external view returns (uint256) {
        return coins.length;
    }

    /// @notice Did this contract launch `token`? The answer to trust when a coin says it is from HEXTRACE.
    function isHextrace(address token) external view returns (bool) {
        return creatorOf[token] != address(0);
    }

    /// @notice The market cap a coin with this pair asset starts at and the largest first buy, in the asset's own
    ///         units. A start of 0 means the pair is closed for new coins.
    function pairOf(address quote) external view returns (uint128 startMcap, uint128 maxFirstBuy) {
        Pair storage pair = _pairs[quote];
        return (pair.startMcap, pair.maxFirstBuy);
    }

    /// @notice HEXTRACE's share of the fee (bps of it) that a coin launched right now would lock in, and the raise
    ///         that has been announced: how much, and from when (0 = none).
    function hextraceShare() public view returns (uint16 bps, uint16 nextBps, uint40 nextAt) {
        Share memory s = _share;
        if (s.nextAt != 0 && block.timestamp >= s.nextAt) return (s.nextBps, 0, 0);
        return (s.bps, s.nextBps, s.nextAt);
    }

    // ------------------------------------------------------------------ launch

    /// @notice Launches a coin; the caller becomes its creator. With a `team` (1 to 7 wallets and their parts) the
    ///         creator fee is shared through the split contract instead: see HextraceSplit. Pass an empty `team`
    ///         for a single creator wallet.
    function launch(LaunchParams calldata p, Payee[] calldata team)
        external
        payable
        nonReentrant
        returns (address token, bytes32 poolId)
    {
        if (address(hook) == address(0)) revert NotInitialised();
        if (launchesPaused) revert Paused();
        _checkWords(p);
        _checkFee(p);
        Pair storage pair = _pairs[p.quote];
        _checkFirstBuy(p, pair);
        uint16 shareBps = _lockShare(p.maxShareBps);

        token = _create(p, team.length != 0);
        bool coinIs0 = token < p.quote;
        Opening memory o;
        {
            HextraceOpening.Spot memory at = coinIs0 ? pair.coinFirst : pair.coinLast;
            o = Opening(_keyOf(token, p.quote, coinIs0), coinIs0, at.edge, at.liquidity, msg.sender, p.firstBuy);
        }
        hook.registerPool(
            o.key,
            HextraceHook.PoolConfig({
                token: token,
                quote: p.quote,
                quoteIs0: !coinIs0,
                dividend: p.holderBps != 0,
                antiSnipe: p.antiSnipe,
                taxBps: p.taxBps,
                platformBps: shareBps,
                holderBps: p.holderBps,
                burnBps: p.burnBps,
                launchedAt: uint40(block.timestamp)
            })
        );
        poolManager.initialize(o.key, TickMath.getSqrtPriceAtTick(o.edge));

        // Announced before anything can be traded or earned, so whoever reads the chain meets the coin first, then
        // its team, then its affiliate offer (which a first buy may already end by reaching the target).
        poolId = PoolId.unwrap(o.key.toId());
        emit CoinLaunched(
            token, msg.sender, poolId, p.quote, pair.startMcap, p.firstBuy, p.name, p.symbol, p.metadataURI
        );
        emit CoinTerms(token, p.taxBps, shareBps, p.holderBps, p.burnBps, p.antiSnipe);
        if (team.length != 0) IHextraceSplit(split).open(token, msg.sender, team);
        if (p.affiliate.bps != 0) hook.openAffiliate(token, p.affiliate);

        // The supply goes in and the first buy comes out in one visit to the pool manager.
        poolManager.unlock(abi.encode(o));
        // What rounding left over is burned, never kept.
        uint256 dust = IERC20(token).balanceOf(address(this));
        if (dust != 0) IERC20(token).safeTransfer(BURN, dust);
    }

    /// @notice Moves the creator role (and future creator-fee claims) of `token` to `next`. Only the creator. A coin
    ///         whose creator is the split contract stays there: its wallets change inside that contract.
    function setCreator(address token, address next) external {
        if (next == address(0)) revert ZeroAddress();
        _handOver(token, next);
    }

    /// @notice Starts sharing the creator fee of a coin that has a single creator wallet. Only that creator, who
    ///         becomes the lead of the team. This cannot be undone: from here the wallets and parts change only by
    ///         the rules of the split contract.
    function shareCreatorFee(address token, Payee[] calldata team) external nonReentrant {
        if (team.length == 0) revert BadSplit();
        _handOver(token, split);
        // Fees still waiting in the hook go to the lead: a seat earns only from the moment it accepts.
        IHextraceSplit(split).open(token, msg.sender, team);
    }

    function _handOver(address token, address next) internal {
        if (msg.sender != creatorOf[token]) revert OnlyCreator();
        creatorOf[token] = next;
        emit CreatorChanged(token, msg.sender, next);
    }

    /// @dev Creates the coin (its whole supply is minted to this contract) and enters it in the list.
    function _create(LaunchParams calldata p, bool shared) internal returns (address token) {
        if (p.holderBps == 0) {
            token = tokenDeployer.deployStandard(p.name, p.symbol, p.metadataURI);
        } else {
            // No dividends for coins that belong to nobody (the coin itself leaves out this contract and the hook).
            address[] memory nobody = new address[](2);
            (nobody[0], nobody[1]) = (address(poolManager), BURN);
            token = tokenDeployer.deployDividend(p.name, p.symbol, p.metadataURI, address(hook), nobody);
        }
        creatorOf[token] = shared ? split : msg.sender;
        coins.push(token);
    }

    function _keyOf(address token, address quote, bool coinIs0) internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(coinIs0 ? token : quote),
            currency1: Currency.wrap(coinIs0 ? quote : token),
            fee: 0, // the coin's fee is taken by the hook, in the pair asset
            tickSpacing: HextraceOpening.SPACING,
            hooks: IHooks(address(hook))
        });
    }

    // ------------------------------------------------------------------ launch checks

    function _checkWords(LaunchParams calldata p) internal pure {
        uint256 length = bytes(p.name).length;
        if (length == 0 || length > MAX_NAME_BYTES) revert BadName();
        length = bytes(p.symbol).length;
        if (length == 0 || length > MAX_SYMBOL_BYTES) revert BadSymbol();
        if (bytes(p.metadataURI).length > MAX_URI_BYTES) revert BadURI();
    }

    function _checkFee(LaunchParams calldata p) internal pure {
        if (p.taxBps > MAX_TAX_BPS || p.taxBps % 50 != 0 || p.taxBps == 50) revert BadTax(p.taxBps);
        // With no fee there is nothing to share.
        if (uint256(p.holderBps) + p.burnBps > (p.taxBps == 0 ? 0 : 10_000)) revert BadSplit();
    }

    function _checkFirstBuy(LaunchParams calldata p, Pair storage pair) internal view {
        if (pair.startMcap == 0) revert PairClosed(p.quote);
        if (p.firstBuy > pair.maxFirstBuy) revert FirstBuyTooLarge(p.firstBuy, pair.maxFirstBuy);
        if (msg.value != (p.quote == address(0) ? p.firstBuy : 0)) revert BadValue();
    }

    /// @dev The share this coin locks in. Refused when it is above what its creator accepted.
    function _lockShare(uint16 accepted) internal returns (uint16 bps) {
        bps = _startAnnouncedShare();
        if (bps > accepted) revert ShareAboveAccepted(bps, accepted);
    }

    // ------------------------------------------------------------------ pool manager callback

    /// @inheritdoc IUnlockCallback
    /// @dev Only reachable from `launch`: the pool manager calls back whoever unlocked it, and nothing else here does.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        Opening memory o = abi.decode(data, (Opening));
        (Currency coin, Currency quote) =
            o.coinIs0 ? (o.key.currency0, o.key.currency1) : (o.key.currency1, o.key.currency0);

        // 1. The whole supply, locked: no function of this contract ever lowers this position.
        (int24 lower, int24 upper) = HextraceOpening.range(o.edge, o.coinIs0);
        (BalanceDelta placed,) = poolManager.modifyLiquidity(
            o.key,
            IPoolManager.ModifyLiquidityParams({
                tickLower: lower, tickUpper: upper, liquidityDelta: int256(uint256(o.liquidity)), salt: bytes32(0)
            }),
            ""
        );
        poolManager.sync(coin);
        IERC20(Currency.unwrap(coin))
            .safeTransfer(address(poolManager), _owed(o.coinIs0 ? placed.amount0() : placed.amount1()));
        poolManager.settle();
        if (o.firstBuy == 0) return "";

        // 2. The creator's first buy, before anyone else can trade: no fee and no slow start for this contract (see
        //    the hook), up to the pair's limit. All of it is spent, or the launch is refused.
        BalanceDelta bought = poolManager.swap(
            o.key,
            IPoolManager.SwapParams({
                zeroForOne: !o.coinIs0,
                amountSpecified: -int256(o.firstBuy),
                sqrtPriceLimitX96: o.coinIs0 ? TickMath.MAX_SQRT_PRICE - 1 : TickMath.MIN_SQRT_PRICE + 1
            }),
            ""
        );
        (int128 paid, int128 got) =
            o.coinIs0 ? (bought.amount1(), bought.amount0()) : (bought.amount0(), bought.amount1());
        if (_owed(paid) != o.firstBuy) revert FirstBuyNotFilled();
        poolManager.sync(quote);
        if (quote.isAddressZero()) {
            poolManager.settle{value: o.firstBuy}();
        } else {
            IERC20(Currency.unwrap(quote)).safeTransferFrom(o.buyer, address(poolManager), o.firstBuy);
            poolManager.settle();
        }
        poolManager.take(coin, o.buyer, uint256(uint128(got)));
        return "";
    }

    /// @dev What this contract owes the pool manager after a change (a negative delta).
    function _owed(int128 delta) internal pure returns (uint256) {
        return delta < 0 ? uint256(-int256(delta)) : 0;
    }

    // ------------------------------------------------------------------ the HEXTRACE share (admin, new coins only)

    /// @notice Sets HEXTRACE's share of the fee for coins launched from now on (bps of the fee, at most 2,000 = 20%).
    ///         A raise starts 24 hours after this call and replaces an earlier announcement; a cut works at once.
    ///         Setting the share that already holds calls off an announced raise.
    function setShare(uint16 bps) external onlyOwner {
        if (bps > MAX_SHARE_BPS) revert ShareTooHigh(bps);
        uint16 current = _startAnnouncedShare();
        _write(bps > current ? Share(current, bps, uint40(block.timestamp) + SHARE_NOTICE) : Share(bps, 0, 0));
    }

    /// @dev Puts an announced raise into effect once its time has come. Returns the share that holds now.
    function _startAnnouncedShare() internal returns (uint16 bps) {
        uint40 nextAt;
        (bps,, nextAt) = hextraceShare();
        if (nextAt == 0 && _share.nextAt != 0) _write(Share(bps, 0, 0));
    }

    function _write(Share memory s) internal {
        _share = s;
        emit ShareSet(s.bps, s.nextBps, s.nextAt);
    }

    // ------------------------------------------------------------------ other admin settings (new coins only)

    /// @notice Opens a pair asset for new coins, or changes it: the market cap they start at and the largest first
    ///         buy, both in the asset's own units. A start of 0 closes the pair. Coins already launched keep theirs.
    function setPair(address quote, uint128 startMcap, uint128 maxFirstBuy) external onlyOwner {
        if (startMcap == 0) {
            delete _pairs[quote];
            maxFirstBuy = 0;
        } else {
            _pairs[quote] = Pair({
                startMcap: startMcap,
                maxFirstBuy: maxFirstBuy,
                coinFirst: HextraceOpening.spot(startMcap, TOTAL_SUPPLY, true),
                coinLast: HextraceOpening.spot(startMcap, TOTAL_SUPPLY, false)
            });
        }
        emit PairSet(quote, startMcap, maxFirstBuy);
    }

    function setTreasury(address treasury_) external onlyOwner {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    function setKeeper(address keeper_) external onlyOwner {
        keeper = keeper_;
        emit KeeperSet(keeper_);
    }

    function setLaunchesPaused(bool paused) external onlyOwner {
        launchesPaused = paused;
        emit LaunchesPausedSet(paused);
    }
}
