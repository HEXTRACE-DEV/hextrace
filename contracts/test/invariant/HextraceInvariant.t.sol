// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {HextraceLauncher} from "../../src/HextraceLauncher.sol";
import {HextraceHook} from "../../src/HextraceHook.sol";
import {HextraceDividendToken} from "../../src/HextraceDividendToken.sol";
import {HextraceSplit} from "../../src/HextraceSplit.sol";
import {AffiliateTerms} from "../../src/interfaces/IHextraceAffiliate.sol";
import {Payee} from "../../src/interfaces/IHextraceSplit.sol";

/// @notice Random buys (exact in / exact out, with and without a referrer), sells, transfers, claims, buybacks,
///         affiliate offers (opened, changed, lowered, closed, run out) and team-split moves on five coins: OKB standard with a team (platform 0%), OKB dividend (platform
///         15%), USDC standard with a team, USDC dividend, and an OKB coin with no fee.
contract HextraceHandler is CommonBase, StdCheats, StdUtils {
    HextraceHook public hook;
    HextraceSplit public split;
    PoolSwapTest public router;
    MockUSDC public usdc;
    address public keeper;
    address[] public coins;
    address[] public actors;
    mapping(address => address) public creatorOf;
    uint256 public calls;

    constructor(
        HextraceHook hook_,
        HextraceSplit split_,
        PoolSwapTest router_,
        MockUSDC usdc_,
        address keeper_,
        address[] memory coins_,
        address[] memory actors_,
        address[] memory creators_
    ) {
        hook = hook_;
        split = split_;
        router = router_;
        usdc = usdc_;
        keeper = keeper_;
        coins = coins_;
        actors = actors_;
        for (uint256 i; i < coins_.length; ++i) creatorOf[coins_[i]] = creators_[i];
    }

    function coinCount() external view returns (uint256) {
        return coins.length;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _coin(uint256 i) internal view returns (address) {
        return coins[i % coins.length];
    }

    function _actor(uint256 i) internal view returns (address) {
        return actors[i % actors.length];
    }

    /// @notice True once `who` has signed the link (`token`, `ref`): the only way to be tied.
    mapping(address token => mapping(address who => mapping(address ref => bool))) public signed;

    /// @dev The key behind an actor of this test (they are all `makeAddr` wallets).
    function _keyOf(address who) internal pure returns (uint256 key) {
        for (uint256 i; i < 5; ++i) {
            key = uint256(keccak256(abi.encodePacked(string.concat("actor", vm.toString(i)))));
            if (vm.addr(key) == who) return key;
            key = uint256(keccak256(abi.encodePacked(string.concat("creator", vm.toString(i)))));
            if (vm.addr(key) == who) return key;
        }
        revert("no key");
    }

    /// @dev What a router might put in hookData: nothing, a referrer, the old "referrer and trader" pair, a
    ///      referrer with the trader's own signature of the link, the same with somebody else's signature,
    ///      a signature for another coin, or other bytes.
    function _hookData(uint256 seed, address token, address who) internal returns (bytes memory) {
        uint256 kind = seed % 7;
        address ref = _actor(seed / 7);
        if (kind == 0) return "";
        if (kind == 1) return abi.encode(ref);
        if (kind == 2) return abi.encode(ref, who);
        if (kind == 6) return hex"c0ffee";
        address signer = kind == 4 ? _actor(seed / 49) : who;
        address forToken = kind == 5 ? _coin(seed / 49) : token;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(_keyOf(signer), hook.linkDigest(forToken, ref));
        signed[forToken][signer][ref] = true;
        return abi.encode(ref, v, r, s);
    }

    function _swap(address token, address who, bool isBuy, bool exactIn, uint256 amount) internal {
        _swap(token, who, isBuy, exactIn, amount, "");
    }

    function _swap(address token, address who, bool isBuy, bool exactIn, uint256 amount, bytes memory hookData)
        internal
    {
        PoolKey memory key = hook.poolKeyOf(token);
        HextraceHook.PoolConfig memory c = hook.configOf(token);
        bool zeroForOne = isBuy == c.quoteIs0;
        uint256 value;
        if (isBuy && c.quote == address(0)) {
            value = exactIn ? amount : 1_000 ether;
            vm.deal(who, who.balance + value);
        } else if (isBuy) {
            usdc.mint(who, exactIn ? amount : 100_000_000e6);
        }
        vm.startPrank(who, who);
        if (c.quote != address(0)) usdc.approve(address(router), type(uint256).max);
        IERC20(token).approve(address(router), type(uint256).max);
        try router.swap{value: value}(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: exactIn ? -int256(amount) : int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            hookData
        ) {}
            catch {}
        vm.stopPrank();
        ++calls;
    }

    function buy(uint256 coinSeed, uint256 actorSeed, uint256 amount, bool exactIn, uint256 refSeed) external {
        address token = _coin(coinSeed);
        bool native = hook.configOf(token).quote == address(0);
        if (exactIn) {
            amount = native ? bound(amount, 1e12, 20 ether) : bound(amount, 1e4, 2_000e6);
        } else {
            amount = bound(amount, 1e18, 20_000_000e18); // coins out
        }
        address who = _actor(actorSeed);
        _swap(token, who, true, exactIn, amount, _hookData(refSeed, token, who));
    }

    function sell(uint256 coinSeed, uint256 actorSeed, uint256 pct, bool exactIn) external {
        address token = _coin(coinSeed);
        address who = _actor(actorSeed);
        uint256 bal = IERC20(token).balanceOf(who);
        if (bal < 1e15) return;
        // A sell names a referrer too: that must never tie the seller to them.
        if (exactIn) {
            _swap(token, who, false, true, bal * bound(pct, 1, 100) / 100, _hookData(pct, token, who));
        } else {
            bool native = hook.configOf(token).quote == address(0);
            _swap(
                token,
                who,
                false,
                false,
                native ? bound(pct, 1e9, 0.05 ether) : bound(pct, 1, 5e6),
                _hookData(pct, token, who)
            );
        }
    }

    function transfer(uint256 coinSeed, uint256 fromSeed, uint256 toSeed, uint256 pct) external {
        address token = _coin(coinSeed);
        address from = _actor(fromSeed);
        uint256 amount = IERC20(token).balanceOf(from) * bound(pct, 0, 100) / 100;
        vm.prank(from);
        IERC20(token).transfer(_actor(toSeed), amount);
        ++calls;
    }

    function claimDividends(uint256 coinSeed, uint256 actorSeed) external {
        address token = _coin(coinSeed);
        if (!hook.configOf(token).dividend) return;
        vm.prank(_actor(actorSeed));
        hook.claimDividends(token);
        ++calls;
    }

    function claimCreator(uint256 coinSeed) external {
        address token = _coin(coinSeed);
        if (split.leadOf(token) != address(0)) {
            split.sync(token);
        } else {
            vm.prank(creatorOf[token]);
            hook.claimCreatorFees(token);
        }
        ++calls;
    }

    function claimReferral(uint256 actorSeed, bool native) external {
        hook.claimReferral(_actor(actorSeed), native ? address(0) : address(usdc));
        ++calls;
    }

    // ---- team split: every wallet comes from `actors`, so the test can add up what is owed.

    function splitAccept(uint256 coinSeed, uint256 seatSeed) external {
        address token = _coin(coinSeed);
        if (split.leadOf(token) == address(0)) return;
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        HextraceSplit.Seat memory seat = seats[seatSeed % seats.length];
        if (seat.accepted) return;
        vm.prank(seat.wallet);
        split.accept(token);
        ++calls;
    }

    function splitClaim(uint256 coinSeed, uint256 actorSeed) external {
        address token = _coin(coinSeed);
        if (split.leadOf(token) == address(0)) return;
        vm.prank(_actor(actorSeed));
        split.claim(token);
        ++calls;
    }

    function splitMove(uint256 coinSeed, uint256 seatSeed, uint256 toSeed) external {
        address token = _coin(coinSeed);
        if (split.leadOf(token) == address(0)) return;
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        address to = _actor(toSeed);
        vm.prank(seats[seatSeed % seats.length].wallet);
        try split.offerSeat(token, to) {} catch {}
        vm.prank(to);
        try split.takeSeat(token, seats[seatSeed % seats.length].wallet) {} catch {}
        ++calls;
    }

    /// @dev A new list from the lead, approved by every accepted seat in the same step.
    function splitChange(uint256 coinSeed, uint256 seed) external {
        address token = _coin(coinSeed);
        address lead = split.leadOf(token);
        if (lead == address(0)) return;
        uint256 n = seed % 3 + 1;
        Payee[] memory team = new Payee[](n);
        for (uint256 i; i < n; ++i) {
            team[i] = Payee({wallet: _actor(seed / 3 + i), bps: uint16(bound(seed >> (16 * i), 1, 3_000))});
        }
        vm.prank(lead);
        try split.propose(token, team) {}
        catch {
            return;
        }
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        for (uint256 i; i < seats.length; ++i) {
            if (split.proposalOf(token) == bytes32(0)) break;
            if (!seats[i].accepted) continue;
            vm.prank(seats[i].wallet);
            try split.approve(token, team) {} catch {}
        }
        ++calls;
    }

    // ---- affiliate offers

    /// @dev Opens or replaces an offer: a single creator does it alone, a team with every accepted seat's approval.
    function openAffiliate(uint256 coinSeed, uint256 bps, uint256 duration, uint256 target) external {
        address token = _coin(coinSeed);
        bool native = hook.configOf(token).quote == address(0);
        AffiliateTerms memory t = AffiliateTerms({
            bps: uint16(bound(bps, 400, 8_100)),
            duration: duration % 3 == 0 ? 0 : uint40(bound(duration, 1, 5 days)),
            mcapTarget: target % 3 == 0
                ? 0
                : uint128(native ? bound(target, 30 ether, 2_000 ether) : bound(target, 2_000e6, 200_000e6))
        });
        address lead = split.leadOf(token);
        ++calls;
        if (lead == address(0)) {
            vm.prank(creatorOf[token]);
            try hook.openAffiliate(token, t) {} catch {}
            return;
        }
        vm.prank(lead);
        try split.openAffiliate(token, t) {}
        catch {
            return;
        }
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        for (uint256 i; i < seats.length; ++i) {
            if (!seats[i].accepted) continue;
            vm.prank(seats[i].wallet);
            try split.approveAffiliate(token, t) {} catch {}
        }
    }

    function lowerAffiliate(uint256 coinSeed, uint256 bps) external {
        address token = _coin(coinSeed);
        address lead = split.leadOf(token);
        uint16 to = uint16(bound(bps, 500, 8_000));
        vm.prank(lead == address(0) ? creatorOf[token] : lead);
        if (lead == address(0)) try hook.lowerAffiliate(token, to) {} catch {}
        else try split.lowerAffiliate(token, to) {} catch {}
        ++calls;
    }

    function closeAffiliate(uint256 coinSeed) external {
        address token = _coin(coinSeed);
        address lead = split.leadOf(token);
        vm.prank(lead == address(0) ? creatorOf[token] : lead);
        if (lead == address(0)) try hook.closeAffiliate(token) {} catch {}
        else try split.closeAffiliate(token) {} catch {}
        ++calls;
    }

    function claimPlatform(bool native) external {
        hook.claimPlatformFees(native ? address(0) : address(usdc));
        ++calls;
    }

    function buyback(uint256 coinSeed, uint256 pct) external {
        address token = _coin(coinSeed);
        uint256 reserve = hook.burnReserve(token);
        uint256 amount = reserve * bound(pct, 1, 100) / 100;
        if (amount == 0) return;
        vm.prank(keeper);
        hook.buybackAndBurn(token, amount, 0);
        ++calls;
    }

    function wait(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 3 days));
    }
}

contract HextraceInvariantTest is Test {
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;
    uint256 constant SUPPLY = 1_000_000_000e18;
    address constant BURN = 0x000000000000000000000000000000000000dEaD;

    IPoolManager manager;
    MockUSDC usdc;
    HextraceLauncher launcher;
    HextraceHook hook;
    HextraceSplit split;
    HextraceHandler handler;
    address[] coins;
    address[] actors;
    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    address keeper = makeAddr("keeper");

    function setUp() public {
        manager = new PoolManager(address(this));
        usdc = new MockUSDC();
        launcher = new HextraceLauncher(manager, admin, treasury);
        address hookAddr =
            address(uint160(uint256(keccak256("hextrace.inv.hook"))) & ~uint160(Hooks.ALL_HOOK_MASK) | HOOK_FLAGS);
        deployCodeTo("HextraceHook.sol:HextraceHook", abi.encode(manager, address(launcher)), hookAddr);
        hook = HextraceHook(hookAddr);
        split = new HextraceSplit(address(launcher), hook);
        vm.startPrank(admin);
        launcher.initialize(hook, address(split));
        launcher.setPair(address(0), 35 ether, 1 ether);
        launcher.setPair(address(usdc), 3_000e6, 85e6);
        launcher.setKeeper(keeper);
        vm.stopPrank();

        address[] memory creators = new address[](5);
        for (uint256 i; i < 5; ++i) creators[i] = makeAddr(string.concat("creator", vm.toString(i)));
        for (uint256 i; i < 5; ++i) actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        for (uint256 i; i < 5; ++i) actors.push(creators[i]);

        Payee[] memory none = new Payee[](0);
        Payee[] memory two = new Payee[](2);
        two[0] = Payee({wallet: actors[0], bps: 3_000});
        two[1] = Payee({wallet: actors[1], bps: 1_500});
        Payee[] memory three = new Payee[](3);
        three[0] = Payee({wallet: actors[2], bps: 5_000});
        three[1] = Payee({wallet: actors[3], bps: 2_500});
        three[2] = Payee({wallet: actors[4], bps: 2_500});

        coins.push(_launch(creators[0], address(0), 300, 0, 2_500, 2_000, 0, two));
        vm.prank(admin);
        launcher.setShare(1_500);
        vm.warp(block.timestamp + 24 hours);
        coins.push(_launch(creators[1], address(0), 300, 5_000, 2_000, 1_000, 0.5 ether, none));
        coins.push(_launch(creators[2], address(usdc), 150, 0, 0, 3_000, 0, three));
        coins.push(_launch(creators[3], address(usdc), 300, 6_000, 1_000, 0, 50e6, none));
        coins.push(_launch(creators[4], address(0), 0, 0, 0, 0, 0, none));

        PoolSwapTest router = new PoolSwapTest(manager);
        handler = new HextraceHandler(hook, split, router, usdc, keeper, coins, actors, creators);
        targetContract(address(handler));
    }

    function _launch(
        address who,
        address quote,
        uint16 taxBps,
        uint16 holderBps,
        uint16 burnBps,
        uint16 refBps,
        uint256 firstBuy,
        Payee[] memory team
    ) internal returns (address token) {
        HextraceLauncher.LaunchParams memory p = HextraceLauncher.LaunchParams({
            name: "Invariant",
            symbol: "INV",
            metadataURI: "",
            quote: quote,
            taxBps: taxBps,
            maxShareBps: 1_500,
            holderBps: holderBps,
            burnBps: burnBps,
            affiliate: AffiliateTerms({bps: refBps, duration: 0, mcapTarget: 0}),
            antiSnipe: false,
            firstBuy: firstBuy
        });
        uint256 value;
        if (quote == address(0)) {
            value = firstBuy;
            vm.deal(who, firstBuy);
        } else if (firstBuy != 0) {
            usdc.mint(who, firstBuy);
            vm.prank(who);
            usdc.approve(address(launcher), firstBuy);
        }
        vm.prank(who);
        (token,) = launcher.launch{value: value}(p, team);
    }

    function _booked(address quote) internal view returns (uint256 sum) {
        sum = hook.platformFees(quote);
        for (uint256 i; i < coins.length; ++i) {
            if (hook.configOf(coins[i]).quote != quote) continue;
            sum += hook.creatorFees(coins[i]) + hook.holderReserve(coins[i]) + hook.burnReserve(coins[i]);
        }
        // Every referrer the handler can name is one of the actors.
        for (uint256 j; j < actors.length; ++j) {
            sum += hook.referralFees(actors[j], quote);
        }
    }

    /// @dev Everything the split contract owes in `quote`: every wallet it can know is one of the actors.
    function _splitOwed(address quote) internal view returns (uint256 sum) {
        for (uint256 i; i < coins.length; ++i) {
            if (split.leadOf(coins[i]) == address(0) || hook.configOf(coins[i]).quote != quote) continue;
            for (uint256 j; j < actors.length; ++j) {
                sum += split.owed(coins[i], actors[j]);
            }
        }
    }

    /// The split contract holds exactly what it has booked and not yet paid, per quote asset.
    function invariant_SplitHoldsWhatItOwes() public view {
        assertEq(address(split).balance, _splitOwed(address(0)));
        assertEq(usdc.balanceOf(address(split)), _splitOwed(address(usdc)));
    }

    /// The parts of a team never pass 100%, and a coin with no fee books nothing.
    function invariant_SplitPartsAndNoFeeCoin() public view {
        for (uint256 i; i < coins.length; ++i) {
            if (split.leadOf(coins[i]) == address(0)) continue;
            HextraceSplit.Seat[] memory seats = split.seatsOf(coins[i]);
            uint256 sum;
            for (uint256 j; j < seats.length; ++j) {
                sum += seats[j].bps;
            }
            assertLe(sum, 10_000);
            assertLe(seats.length, split.MAX_SEATS());
        }
        assertEq(hook.creatorFees(coins[4]), 0);
        assertEq(hook.burnReserve(coins[4]), 0);
    }

    function invariant_ClaimsEqualBooked() public view {
        assertEq(manager.balanceOf(address(hook), Currency.wrap(address(0)).toId()), _booked(address(0)));
        assertEq(manager.balanceOf(address(hook), Currency.wrap(address(usdc)).toId()), _booked(address(usdc)));
    }

    function invariant_ClaimsBacked() public view {
        assertGe(address(manager).balance, _booked(address(0)));
        assertGe(usdc.balanceOf(address(manager)), _booked(address(usdc)));
    }

    function invariant_DividendLedger() public view {
        for (uint256 i; i < coins.length; ++i) {
            if (!hook.configOf(coins[i]).dividend) continue;
            HextraceDividendToken t = HextraceDividendToken(coins[i]);
            uint256 owed;
            uint256 eligible;
            for (uint256 j; j < actors.length; ++j) {
                owed += t.dividendOf(actors[j]);
                eligible += t.balanceOf(actors[j]);
            }
            assertLe(owed, hook.holderReserve(coins[i]));
            assertEq(t.eligibleSupply(), eligible);
            assertEq(
                t.eligibleSupply(),
                SUPPLY - t.balanceOf(address(manager)) - t.balanceOf(BURN) - t.balanceOf(address(hook))
                    - t.balanceOf(address(launcher))
            );
        }
    }

    function invariant_SupplyFixed() public view {
        for (uint256 i; i < coins.length; ++i) {
            assertEq(IERC20(coins[i]).totalSupply(), SUPPLY);
            assertEq(IERC20(coins[i]).balanceOf(address(launcher)), 0);
        }
    }

    /// An offer never eats into what holders and burn were promised, never leaves its limits, never runs on a coin
    /// without a fee, nobody is ever brought by themselves, and a wallet is tied to somebody only when it signed
    /// that very link itself.
    function invariant_AffiliateStaysWithinItsLimits() public view {
        for (uint256 i; i < coins.length; ++i) {
            HextraceHook.PoolConfig memory c = hook.configOf(coins[i]);
            uint256 bps = hook.affiliateBps(coins[i]);
            assertLe(bps + c.holderBps + c.burnBps, 10_000);
            assertLe(bps, 8_000);
            assertTrue(bps == 0 || bps >= 500);
            for (uint256 j; j < actors.length; ++j) {
                address by = hook.broughtBy(coins[i], actors[j]);
                assertTrue(by != actors[j]);
                assertTrue(by == address(0) || handler.signed(coins[i], actors[j], by));
            }
        }
        assertEq(hook.affiliateBps(coins[4]), 0);
    }

    function invariant_TermsFixed() public view {
        assertEq(hook.configOf(coins[0]).platformBps, 0);
        assertEq(hook.configOf(coins[1]).platformBps, 1_500);
        assertEq(hook.configOf(coins[1]).holderBps, 5_000);
        assertEq(hook.configOf(coins[3]).taxBps, 300);
        assertEq(hook.configOf(coins[0]).burnBps, 2_500);
        assertEq(hook.configOf(coins[2]).taxBps, 150);
        assertEq(launcher.creatorOf(coins[0]), address(split));
        assertEq(launcher.creatorOf(coins[2]), address(split));
    }
}
