// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary, toBeforeSwapDelta} from "v4-core/src/types/BeforeSwapDelta.sol";
import {AffiliateTerms} from "./interfaces/IHextraceAffiliate.sol";
import {HextraceTax} from "./libraries/HextraceTax.sol";

interface IHextraceLauncherView {
    function creatorOf(address token) external view returns (address);
    function treasury() external view returns (address);
    function keeper() external view returns (address);
}

interface IHextraceDividend {
    function distribute(uint256 amount) external;
    function withdrawFor(address account) external returns (uint256);
}

/// @title HextraceHook
/// @notice Every HEXTRACE pool calls this contract on every trade. It works out the coin's fee, takes it in the asset
///         the coin is priced in, and divides it on the spot. Four receivers are possible:
///
///         1. HEXTRACE, with the share that was locked into the coin when it launched (at most a fifth of the fee).
///         2. The burn reserve and, for coins of that kind, the holders. Both shares are fixed at launch.
///         3. An affiliate, if the creator has an offer open and somebody brought this trader.
///         4. The creator side, with all that is left: one wallet, or the split contract of a team.
///
///         An affiliate offer is the only part that can change after launch. It is cut from number 4, so a trader pays
///         the same with and without one. It can close by itself, at a time or at a market cap.
///
///         A trader belongs to whoever brought them first, coin by coin. The record is kept while an offer is closed
///         and pays again once one is open.
///
///         Coins launched with a slow start limit each transaction to 1% of the supply for their first two minutes.
/// @dev How the fee is held: as ERC-6909 claims on the PoolManager. No token moves during a trade, which means no token
///      can make a trade fail. Claims become money when somebody takes their part out.
///      Where it is taken: in beforeSwap if the trader fixed the amount on the pair-asset side, else in afterSwap. The
///      launcher's own first buy passes without a fee.
///
///      Naming an affiliate, in `hookData` of a buy:
///      - abi.encode(affiliate): paid for this trade;
///      - abi.encode(affiliate, v, r, s): paid for this trade and remembered for the next ones. The signature is the
///        buyer's own, over AffiliateLink(coin, affiliate), see linkDigest().
///      Other data means no affiliate. It is never an error.
///
///      Why a signature: the hook is called by a router and can only tell people apart by tx.origin. Some senders carry
///      trades for thousands of people. If one buy were enough to be remembered, whoever got to such a sender first
///      would be paid for all of them. They do not sign, so they cannot be claimed. tx.origin is used to find out who
///      gets a commission and for nothing else.
contract HextraceHook is IHooks, IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    /// @notice What a coin was launched with. Written once.
    struct PoolConfig {
        address token;
        address quote; // address(0) = native OKB
        bool quoteIs0;
        bool dividend;
        bool antiSnipe;
        uint16 taxBps;
        uint16 platformBps;
        uint16 holderBps;
        uint16 burnBps;
        uint40 launchedAt;
    }

    /// @notice A coin's running affiliate offer (one storage slot).
    struct Affiliate {
        uint16 bps; // 0 = closed
        uint40 openedAt;
        uint40 endsAt; // 0 = no time limit
        uint160 sqrtTarget; // pool price at the market-cap target; 0 = none
    }

    enum CloseReason {
        CREATOR,
        TARGET
    }

    enum Action {
        PAY,
        BUYBACK
    }

    uint256 public constant SNIPE_WINDOW = 2 minutes;
    uint256 public constant SNIPE_MAX_TOKENS = 10_000_000e18; // 1% of all coins
    /// @notice Smallest and largest affiliate part. The top leaves the creator something of every trade, so a
    ///         trader using a link of their own never trades (almost) without a fee.
    uint16 public constant MIN_AFFILIATE_BPS = 500;
    uint16 public constant MAX_AFFILIATE_BPS = 8_000;
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    /// @notice What a buyer signs to be tied to an affiliate for one coin (EIP-712, domain "HEXTRACE" version "1").
    bytes32 public constant LINK_TYPEHASH = keccak256("AffiliateLink(address coin,address affiliate)");
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint24 public constant LP_FEE = 0;
    int24 public constant TICK_SPACING = 200;
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable poolManager;
    address public immutable launcher;

    mapping(PoolId => PoolConfig) internal _pools;
    /// @notice Pool of each HEXTRACE coin.
    mapping(address token => PoolId) public poolOf;
    /// @notice Waiting for a coin's creator side, in the asset the coin is priced in.
    mapping(address token => uint256) public creatorFees;
    /// @notice Set aside for the holders of a coin that pays them.
    mapping(address token => uint256) public holderReserve;
    /// @notice Burn part of the fee per coin, waiting to be used for buyback-and-burn.
    mapping(address token => uint256) public burnReserve;
    /// @notice Waiting for HEXTRACE, all coins together, per pair asset.
    mapping(address quote => uint256) public platformFees;
    mapping(address token => Affiliate) internal _affiliates;
    /// @notice Who brought `trader` to `token` (address(0) = nobody). Written once, by the trader's first buy through
    ///         a link that carries the trader's own signature of that link.
    mapping(address token => mapping(address trader => address)) public broughtBy;
    /// @notice Unclaimed affiliate fees per referrer and quote asset (all coins).
    mapping(address referrer => mapping(address quote => uint256)) public referralFees;

    event PoolRegistered(address indexed token, PoolId indexed poolId, address indexed quote);
    /// @notice A trade. `quoteAmount` is what the pool took or gave. The trader's own figure has the fee on top of it (a buy)
    ///         or taken from it (a sell). `sender` is the router that was used, not the person.
    event Swapped(
        address indexed token, address indexed sender, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 tax
    );
    event CreatorFeesClaimed(address indexed token, address indexed creator, uint256 amount);
    event PlatformFeesClaimed(address indexed quote, address indexed treasury, uint256 amount);
    event DividendClaimed(address indexed token, address indexed account, uint256 amount);
    event BuybackBurned(address indexed token, uint256 quoteSpent, uint256 tokensBurned);
    /// @notice `endsAt` 0 = no time limit, `mcapTarget` 0 = no market-cap stop.
    event AffiliateOpened(address indexed token, uint16 bps, uint40 endsAt, uint128 mcapTarget);
    event AffiliateLowered(address indexed token, uint16 bps);
    /// @notice An offer that ran out of time ends without an event: compare `endsAt`.
    event AffiliateClosed(address indexed token, CloseReason reason);
    /// @notice `trader` made a first buy through a link of `referrer`.
    event Brought(address indexed token, address indexed trader, address indexed referrer);
    /// @notice A trade that pays `referrer`: `amount` of the coin's fee (in its quote asset) was booked for them.
    event Referred(address indexed token, address indexed referrer, uint256 amount);
    event ReferralClaimed(address indexed quote, address indexed referrer, uint256 amount);

    error NotPoolManager();
    error NotLauncher();
    error NotRegistered();
    error AlreadyRegistered();
    error BadPoolKey();
    error OnlyCreator();
    error NotAllowed();
    error NotDividendCoin();
    error BadAffiliate(uint256 bps, uint256 max);
    error AffiliateIsClosed();
    error TargetReached();
    error SnipeLimit(uint256 bought, uint256 max);
    error AmountTooLarge();
    error Slippage(uint256 out, uint256 minOut);
    error HookNotImplemented();

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    /// @dev Uniswap reads a hook's permissions from its address, so the salt has to be searched for before deploying.
    constructor(IPoolManager pm, address launcher_) {
        poolManager = pm;
        launcher = launcher_;
        Hooks.validateHookPermissions(IHooks(address(this)), getHookPermissions());
    }

    /// @notice The five callbacks this hook needs. Everything else is off.
    function getHookPermissions() public pure returns (Hooks.Permissions memory p) {
        p.beforeInitialize = true;
        p.beforeSwap = true;
        p.afterSwap = true;
        p.beforeSwapReturnDelta = true;
        p.afterSwapReturnDelta = true;
    }

    /// @notice Stores a new coin's terms. The launcher calls it one step before it creates the pool.
    function registerPool(PoolKey calldata key, PoolConfig calldata cfg) external {
        if (msg.sender != launcher) revert NotLauncher();
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        bool shape = address(key.hooks) == address(this) && key.fee == LP_FEE && key.tickSpacing == TICK_SPACING
            && ((c0 == cfg.quote && c1 == cfg.token) || (c0 == cfg.token && c1 == cfg.quote));
        if (!shape || cfg.quoteIs0 != (c0 == cfg.quote)) revert BadPoolKey();
        PoolId id = key.toId();
        if (_pools[id].token != address(0)) revert AlreadyRegistered();
        _pools[id] = cfg;
        poolOf[cfg.token] = id;
        emit PoolRegistered(cfg.token, id, cfg.quote);
    }

    /// @notice Terms of a pool.
    function poolConfig(PoolId id) external view returns (PoolConfig memory) {
        return _pools[id];
    }

    /// @notice Terms of a coin.
    function configOf(address token) external view returns (PoolConfig memory) {
        return _pools[poolOf[token]];
    }

    /// @notice What a router needs to find the coin's pool.
    function poolKeyOf(address token) public view returns (PoolKey memory) {
        PoolConfig memory c = _pools[poolOf[token]];
        if (c.token == address(0)) revert NotRegistered();
        return _keyOf(c);
    }

    // ------------------------------------------------------------------ hook callbacks

    /// @inheritdoc IHooks
    function beforeInitialize(address sender, PoolKey calldata key, uint160)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        if (sender != launcher) revert NotLauncher();
        if (_pools[key.toId()].token == address(0)) revert NotRegistered();
        return IHooks.beforeInitialize.selector;
    }

    /// @inheritdoc IHooks
    function beforeSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        bytes calldata hookData
    ) external onlyPoolManager returns (bytes4, BeforeSwapDelta, uint24) {
        PoolConfig memory c = _pools[key.toId()];
        bool exactIn = params.amountSpecified < 0;
        // No fee on the buy inside the launch, and nothing to do here when the coin side is the fixed one.
        if (sender == launcher || (exactIn == params.zeroForOne) != c.quoteIs0) {
            return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
        }
        // The trader fixed the pair-asset side: "spend exactly this" or "receive exactly this".
        uint256 amount = exactIn ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
        uint256 tax = exactIn ? HextraceTax.taxOf(amount, c.taxBps) : HextraceTax.taxOnNet(amount, c.taxBps);
        // Here the quote is the specified side, so an exact-in swap is a buy.
        _collect(c, tax, exactIn, hookData);
        return (IHooks.beforeSwap.selector, toBeforeSwapDelta(_i128(tax), 0), 0);
    }

    /// @inheritdoc IHooks
    function afterSwap(
        address sender,
        PoolKey calldata key,
        IPoolManager.SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external onlyPoolManager returns (bytes4, int128 hookDelta) {
        PoolId id = key.toId();
        PoolConfig memory c = _pools[id];
        bool isBuy = params.zeroForOne == c.quoteIs0;
        int128 q = c.quoteIs0 ? delta.amount0() : delta.amount1();
        int128 t = c.quoteIs0 ? delta.amount1() : delta.amount0();
        uint256 tax;
        if (sender != launcher) {
            bool exactIn = params.amountSpecified < 0;
            if ((exactIn == params.zeroForOne) == c.quoteIs0) {
                // beforeSwap has taken this one. Worked out again only to report it.
                uint256 amount = exactIn ? uint256(-params.amountSpecified) : uint256(params.amountSpecified);
                tax = exactIn ? HextraceTax.taxOf(amount, c.taxBps) : HextraceTax.taxOnNet(amount, c.taxBps);
            } else if (exactIn ? q > 0 : q < 0) {
                // The trader fixed the coin side, so the pair-asset amount is known only now.
                tax = exactIn ? HextraceTax.taxOf(_abs(q), c.taxBps) : HextraceTax.taxOnNet(_abs(q), c.taxBps);
                _collect(c, tax, isBuy, hookData);
                hookDelta = _i128(tax);
            }
            if (isBuy && c.antiSnipe && block.timestamp < uint256(c.launchedAt) + SNIPE_WINDOW) {
                _checkSnipe(id, _abs(t));
            }
        }
        emit Swapped(c.token, sender, isBuy, _abs(q), _abs(t), tax);
        // Last, so the trade that reaches the target is still paid at the terms it started with.
        if (isBuy) _checkTarget(id, c.token, c.quoteIs0);
        return (IHooks.afterSwap.selector, hookDelta);
    }

    /// @dev Slow start. Several buys in one transaction count as one: the running total lives in transient storage and is
    ///      gone when the transaction ends.
    function _checkSnipe(PoolId id, uint256 bought) internal {
        bytes32 slot = keccak256(abi.encode(PoolId.unwrap(id), "hextrace.snipe"));
        uint256 total;
        assembly ("memory-safe") {
            total := tload(slot)
        }
        total += bought;
        if (total > SNIPE_MAX_TOKENS) revert SnipeLimit(total, SNIPE_MAX_TOKENS);
        assembly ("memory-safe") {
            tstore(slot, total)
        }
    }

    /// @dev Who earns a part of this trade's fee, and how much of it (0 = nobody). A trader who was brought pays
    ///      the same referrer on every buy and sell; one who was not can be brought by a buy that names somebody.
    function _affiliateOn(address token, bool isBuy, bytes calldata hookData)
        internal
        returns (address referrer, uint256 bps)
    {
        bps = affiliateBps(token);
        if (bps == 0) return (address(0), 0);
        referrer = broughtBy[token][tx.origin];
        if (referrer != address(0)) return (referrer, bps);
        if (!isBuy || (hookData.length != 32 && hookData.length != 128)) return (address(0), 0);
        referrer = address(uint160(uint256(bytes32(hookData[:32]))));
        // Nobody is brought by themselves.
        if (referrer == address(0) || referrer == tx.origin) return (address(0), 0);
        if (hookData.length == 128 && _signedBySender(token, referrer, hookData[32:])) {
            broughtBy[token][tx.origin] = referrer;
            emit Brought(token, tx.origin, referrer);
        }
    }

    /// @notice The EIP-712 digest a wallet signs to be tied to `referrer` for `token`.
    function linkDigest(address token, address referrer) public view returns (bytes32) {
        bytes32 domain =
            keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("HEXTRACE"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked(hex"1901", domain, keccak256(abi.encode(LINK_TYPEHASH, token, referrer))));
    }

    /// @dev True when `sig` (v, r, s as three words) is the transaction sender's own signature of the link. A
    ///      wrong, foreign or malformed signature is simply "no": the trade goes on and pays per trade.
    function _signedBySender(address token, address referrer, bytes calldata sig) internal view returns (bool) {
        uint256 v = uint256(bytes32(sig[:32]));
        if (v != 27 && v != 28) return false;
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(linkDigest(token, referrer), uint8(v), bytes32(sig[32:64]), bytes32(sig[64:96]));
        return err == ECDSA.RecoverError.NoError && signer == tx.origin;
    }

    /// @dev Mints the fee to the hook as ERC-6909 claims (balanced by the +fee hook delta) and books the split.
    ///      Without a referrer the affiliate part stays with the creator.
    function _collect(PoolConfig memory c, uint256 tax, bool isBuy, bytes calldata hookData) internal {
        if (tax == 0) return;
        (address referrer, uint256 refBps) = _affiliateOn(c.token, isBuy, hookData);
        (uint256 platform, uint256 holders, uint256 burn, uint256 ref, uint256 creator) =
            HextraceTax.split(tax, c.platformBps, c.holderBps, c.burnBps, refBps);
        if (platform != 0) platformFees[c.quote] += platform;
        if (creator != 0) creatorFees[c.token] += creator;
        if (burn != 0) burnReserve[c.token] += burn;
        if (ref != 0) {
            referralFees[referrer][c.quote] += ref;
            emit Referred(c.token, referrer, ref);
        }
        poolManager.mint(address(this), Currency.wrap(c.quote).toId(), tax);
        if (holders != 0) {
            holderReserve[c.token] += holders;
            IHextraceDividend(c.token).distribute(holders);
        }
    }

    // ------------------------------------------------------------------ affiliate offer

    /// @notice The running offer of a coin, as stored. It may have run out of time: see `affiliateBps`.
    function affiliateOf(address token) external view returns (Affiliate memory) {
        return _affiliates[token];
    }

    /// @notice The affiliate part a trade of `token` pays right now (0 = no open offer).
    function affiliateBps(address token) public view returns (uint256) {
        Affiliate memory a = _affiliates[token];
        return a.endsAt != 0 && block.timestamp >= a.endsAt ? 0 : a.bps;
    }

    /// @notice Opens an affiliate offer, or replaces the running one, from now on. Only the coin's creator (the
    ///         launcher does it for them inside a launch).
    function openAffiliate(address token, AffiliateTerms calldata terms) external {
        PoolId id = poolOf[token];
        PoolConfig memory c = _pools[id];
        if (c.token == address(0)) revert NotRegistered();
        if (msg.sender != launcher) _onlyCreator(token);
        // Holders and burn keep their parts: the offer comes out of the creator's side only.
        uint256 max = c.taxBps == 0 ? 0 : Math.min(MAX_AFFILIATE_BPS, 10_000 - c.holderBps - c.burnBps);
        if (terms.bps < MIN_AFFILIATE_BPS || terms.bps > max) revert BadAffiliate(terms.bps, max);
        uint160 target = terms.mcapTarget == 0 ? 0 : _sqrtAt(terms.mcapTarget, c.quoteIs0);
        if (target != 0 && _reached(id, target, c.quoteIs0)) revert TargetReached();
        uint40 endsAt = terms.duration == 0 ? 0 : SafeCast.toUint40(block.timestamp + terms.duration);
        _affiliates[token] =
            Affiliate({bps: terms.bps, openedAt: uint40(block.timestamp), endsAt: endsAt, sqrtTarget: target});
        emit AffiliateOpened(token, terms.bps, endsAt, terms.mcapTarget);
    }

    /// @notice Lowers the part of the running offer and leaves its stops as they are. Only the coin's creator.
    function lowerAffiliate(address token, uint16 bps) external {
        _onlyCreator(token);
        uint256 now_ = affiliateBps(token);
        if (now_ == 0) revert AffiliateIsClosed();
        if (bps < MIN_AFFILIATE_BPS || bps >= now_) revert BadAffiliate(bps, now_);
        _affiliates[token].bps = bps;
        emit AffiliateLowered(token, bps);
    }

    /// @notice Ends the offer at once. What was booked stays claimable, and who brought whom is kept for a next
    ///         offer. Only the coin's creator.
    function closeAffiliate(address token) external {
        _onlyCreator(token);
        if (affiliateBps(token) == 0) revert AffiliateIsClosed();
        delete _affiliates[token];
        emit AffiliateClosed(token, CloseReason.CREATOR);
    }

    function _onlyCreator(address token) internal view {
        if (msg.sender != IHextraceLauncherView(launcher).creatorOf(token)) revert OnlyCreator();
    }

    /// @dev Ends an offer whose market-cap target the pool price has reached. It stays ended if the price falls.
    function _checkTarget(PoolId id, address token, bool quoteIs0) internal {
        uint160 target = _affiliates[token].sqrtTarget;
        if (target == 0 || !_reached(id, target, quoteIs0)) return;
        bool live = affiliateBps(token) != 0;
        delete _affiliates[token];
        if (live) emit AffiliateClosed(token, CloseReason.TARGET);
    }

    /// @dev The pool price is currency1 per currency0: it rises with the market cap when the coin is currency0.
    function _reached(PoolId id, uint160 target, bool quoteIs0) internal view returns (bool) {
        (uint160 sqrtPrice,,,) = poolManager.getSlot0(id);
        return quoteIs0 ? sqrtPrice <= target : sqrtPrice >= target;
    }

    /// @dev Pool price at which the whole supply is worth `mcap` quote units.
    function _sqrtAt(uint256 mcap, bool quoteIs0) internal pure returns (uint160) {
        uint256 ratioX192 = quoteIs0
            ? FullMath.mulDiv(TOTAL_SUPPLY, 1 << 192, mcap)
            : FullMath.mulDiv(mcap, 1 << 192, TOTAL_SUPPLY);
        return SafeCast.toUint160(Math.sqrt(ratioX192));
    }

    function _abs(int128 x) internal pure returns (uint256) {
        return x < 0 ? uint256(-int256(x)) : uint256(int256(x));
    }

    function _i128(uint256 x) internal pure returns (int128) {
        return SafeCast.toInt128(SafeCast.toInt256(x));
    }

    function _keyOf(PoolConfig memory c) internal view returns (PoolKey memory key) {
        (address c0, address c1) = c.quoteIs0 ? (c.quote, c.token) : (c.token, c.quote);
        key = PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: LP_FEE,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(this))
        });
    }

    // ------------------------------------------------------------------ payouts

    /// @notice Pays a coin's accrued creator fee to its current creator. Only that creator.
    function claimCreatorFees(address token) external returns (uint256 amount) {
        PoolConfig memory c = _pools[poolOf[token]];
        if (c.token == address(0)) revert NotRegistered();
        address creator = IHextraceLauncherView(launcher).creatorOf(token);
        if (msg.sender != creator) revert OnlyCreator();
        amount = creatorFees[token];
        if (amount == 0) return 0;
        creatorFees[token] = 0;
        _pay(c.quote, creator, amount);
        emit CreatorFeesClaimed(token, creator, amount);
    }

    /// @notice Pays the accrued platform fee in `quote` to the HEXTRACE treasury. Anyone can trigger it.
    function claimPlatformFees(address quote) external returns (uint256 amount) {
        amount = platformFees[quote];
        if (amount == 0) return 0;
        platformFees[quote] = 0;
        address to = IHextraceLauncherView(launcher).treasury();
        _pay(quote, to, amount);
        emit PlatformFeesClaimed(quote, to, amount);
    }

    /// @notice Pays `referrer` what their links earned in `quote`. Anyone can trigger it; the money only ever goes
    ///         to the referrer.
    function claimReferral(address referrer, address quote) external returns (uint256 amount) {
        amount = referralFees[referrer][quote];
        if (amount == 0) return 0;
        referralFees[referrer][quote] = 0;
        _pay(quote, referrer, amount);
        emit ReferralClaimed(quote, referrer, amount);
    }

    /// @notice Sends the caller what the coin owes them as a holder.
    /// @dev The coin rounds per wallet, the reserve is counted in whole units. The two can differ by a unit at the very end,
    ///      so the reserve has the last word.
    function claimDividends(address token) external returns (uint256 amount) {
        PoolConfig memory c = _pools[poolOf[token]];
        if (c.token == address(0)) revert NotRegistered();
        if (!c.dividend) revert NotDividendCoin();
        amount = IHextraceDividend(token).withdrawFor(msg.sender);
        uint256 reserve = holderReserve[token];
        if (amount > reserve) amount = reserve;
        if (amount == 0) return 0;
        holderReserve[token] = reserve - amount;
        _pay(c.quote, msg.sender, amount);
        emit DividendClaimed(token, msg.sender, amount);
    }

    /// @notice Turns part of a coin's burn reserve into coins that nobody can use again. Reserved for the keeper, who
    ///         also states the least it accepts. If creators could call this, they could wrap their own trades around it.
    function buybackAndBurn(address token, uint256 amount, uint256 minOut) external returns (uint256 burned) {
        PoolId id = poolOf[token];
        PoolConfig memory c = _pools[id];
        if (c.token == address(0)) revert NotRegistered();
        if (msg.sender != IHextraceLauncherView(launcher).keeper()) revert NotAllowed();
        uint256 reserve = burnReserve[token];
        if (amount == 0 || amount > reserve) revert AmountTooLarge();
        burnReserve[token] = reserve - amount;
        burned = abi.decode(poolManager.unlock(abi.encode(Action.BUYBACK, id, c.quote, BURN, amount)), (uint256));
        if (burned < minOut) revert Slippage(burned, minOut);
    }

    function _pay(address quote, address to, uint256 amount) internal {
        poolManager.unlock(abi.encode(Action.PAY, PoolId.wrap(bytes32(0)), quote, to, amount));
    }

    /// @inheritdoc IUnlockCallback
    /// @dev Two jobs arrive here, both started by this contract. PAY turns claims into the asset and sends it. BUYBACK
    ///      spends claims on the coin and sends the coins to the burn address. Uniswap does not call a hook about its own
    ///      trades, so a buyback pays no fee.
    function unlockCallback(bytes calldata data) external onlyPoolManager returns (bytes memory) {
        (Action action, PoolId id, address quote, address to, uint256 amount) =
            abi.decode(data, (Action, PoolId, address, address, uint256));
        Currency q = Currency.wrap(quote);
        if (action == Action.PAY) {
            poolManager.burn(address(this), q.toId(), amount);
            poolManager.take(q, to, amount);
            return "";
        }
        PoolConfig memory c = _pools[id];
        poolManager.burn(address(this), q.toId(), amount);
        BalanceDelta d = poolManager.swap(
            _keyOf(c),
            IPoolManager.SwapParams({
                zeroForOne: c.quoteIs0,
                amountSpecified: -int256(amount),
                sqrtPriceLimitX96: c.quoteIs0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (int128 quoteDelta, int128 tokenDelta) = c.quoteIs0 ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        uint256 used = _abs(quoteDelta);
        if (used < amount) {
            // The pool could not take the full amount. What is left goes back to where it came from.
            poolManager.mint(address(this), q.toId(), amount - used);
            burnReserve[c.token] += amount - used;
        }
        uint256 burned = _abs(tokenDelta);
        if (burned != 0) poolManager.take(Currency.wrap(c.token), to, burned);
        emit BuybackBurned(c.token, used, burned);
        // The hook's own swap runs no callbacks, but it moves the price like any buy.
        _checkTarget(id, c.token, c.quoteIs0);
        return abi.encode(burned);
    }

    // ------------------------------------------------------------------ unused hook points

    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, IPoolManager.ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        bytes calldata
    ) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        IPoolManager.ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        revert HookNotImplemented();
    }
}
