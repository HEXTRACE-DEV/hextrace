// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {HextraceHook} from "../src/HextraceHook.sol";
import {HextraceToken} from "../src/HextraceToken.sol";
import {HextraceTax} from "../src/libraries/HextraceTax.sol";
import {HextraceOpening} from "../src/libraries/HextraceOpening.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";

contract HextraceLaunchTest is HextraceBase {
    // ------------------------------------------------------------------ launch shape

    function test_LaunchNative_OpensAtTheStartAndLocksSupply() public {
        address token = _launchSimple(NATIVE);
        assertEq(launcher.creatorOf(token), creator);
        assertTrue(launcher.isHextrace(token));
        assertEq(launcher.coinCount(), 1);
        assertEq(launcher.coins(0), token);
        assertFalse(launcher.isHextrace(address(usdc)));
        assertEq(IERC20(token).totalSupply(), SUPPLY);
        assertEq(IERC20(token).balanceOf(address(launcher)), 0);
        assertEq(IERC20(token).balanceOf(address(manager)) + IERC20(token).balanceOf(BURN), SUPPLY);
        assertLt(IERC20(token).balanceOf(BURN), SUPPLY / 1e6);
        assertApproxEqRel(_mcap(token), 35 * OKB, 0.025e18);
        HextraceHook.PoolConfig memory c = hook.configOf(token);
        assertEq(c.quote, NATIVE);
        assertTrue(c.quoteIs0);
        assertEq(c.taxBps, 300);
        assertEq(c.platformBps, 0);
        assertFalse(c.dividend);
    }

    function test_PairChangesReachNewCoinsOnly() public {
        address first = _launchSimple(address(usdc));
        assertApproxEqRel(_mcap(first), 3_000 * USDC, 0.025e18);
        vm.startPrank(admin);
        launcher.setPair(NATIVE, uint128(59 * OKB), uint128(18 * OKB / 10));
        launcher.setPair(address(usdc), uint128(5_000 * USDC), uint128(153 * USDC));
        vm.stopPrank();
        assertApproxEqRel(_mcap(_launchSimple(NATIVE)), 59 * OKB, 0.025e18);
        assertApproxEqRel(_mcap(_launchSimple(address(usdc))), 5_000 * USDC, 0.025e18);
        assertApproxEqRel(_mcap(first), 3_000 * USDC, 0.025e18); // a coin that is live does not move
    }

    function test_Token_PlainFixedSupply() public {
        HextraceToken token = HextraceToken(_launchSimple(NATIVE));
        assertEq(token.name(), "Hextrace Test");
        assertEq(token.symbol(), "OTEST");
        assertEq(token.metadataURI(), "ipfs://meta");
        assertEq(token.launcher(), address(launcher));
        assertEq(token.decimals(), 18);
    }

    // ------------------------------------------------------------------ first buy

    function test_FirstBuy_TaxFreeAndWithinCap() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 1 * OKB;
        address token = _launch(creator, p);
        uint256 got = IERC20(token).balanceOf(creator);
        assertApproxEqRel(got, SUPPLY / 36, 0.03e18);
        assertEq(hook.creatorFees(token), 0);
        assertEq(_claims(NATIVE), 0);
        assertEq(address(launcher).balance, 0);
    }

    function test_FirstBuy_LimitFollowsThePair() public {
        vm.prank(admin);
        launcher.setPair(NATIVE, uint128(59 * OKB), uint128(18 * OKB / 10));
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 18 * OKB / 10;
        address token = _launch(creator, p);
        assertApproxEqRel(IERC20(token).balanceOf(creator), SUPPLY * 18 / 608, 0.03e18);
    }

    function test_FirstBuy_USDC() public {
        HextraceLauncher.LaunchParams memory p = _params(address(usdc));
        p.firstBuy = 85 * USDC;
        address token = _launch(creator, p);
        assertGt(IERC20(token).balanceOf(creator), 0);
        assertEq(usdc.balanceOf(address(launcher)), 0);
        assertEq(hook.creatorFees(token), 0);
    }

    function test_RevertWhen_FirstBuyAboveCap() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 1 * OKB + 1;
        vm.deal(creator, p.firstBuy);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.FirstBuyTooLarge.selector, p.firstBuy, 1 * OKB));
        launcher.launch{value: p.firstBuy}(p, _none());
    }

    function test_RevertWhen_ValueMismatch() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 0.5e18;
        vm.deal(creator, 1 * OKB);
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadValue.selector);
        launcher.launch{value: 0.4e18}(p, _none());

        p = _params(address(usdc));
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadValue.selector);
        launcher.launch{value: 1}(p, _none());
    }

    // ------------------------------------------------------------------ parameter checks

    function test_RevertWhen_BadParams() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        uint16[5] memory badTax = [uint16(50), 125, 350, 400, 500];
        for (uint256 i; i < badTax.length; ++i) {
            p.taxBps = badTax[i];
            vm.prank(creator);
            vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.BadTax.selector, badTax[i]));
            launcher.launch(p, _none());
        }
        p = _params(NATIVE);
        p.burnBps = 6_000;
        p.affiliate.bps = 4_001; // burn + affiliate above 100%
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 4_001, 4_000));
        launcher.launch(p, _none());

        p = _params(NATIVE);
        p.taxBps = 0;
        p.burnBps = 1_000; // no fee, nothing to share
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadSplit.selector);
        launcher.launch(p, _none());

        p = _params(NATIVE);
        p.holderBps = 8_000;
        p.burnBps = 2_001;
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadSplit.selector);
        launcher.launch(p, _none());

        p = _params(makeAddr("randomToken"));
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.PairClosed.selector, p.quote));
        launcher.launch(p, _none());

        p = _params(NATIVE);
        p.name = "123456789012345678901234567890123"; // 33 bytes
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadName.selector);
        launcher.launch(p, _none());

        p = _params(NATIVE);
        p.symbol = "";
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadSymbol.selector);
        launcher.launch(p, _none());
    }

    function test_Paused_BlocksLaunchNotTrading() public {
        address token = _launchSimple(NATIVE);
        vm.prank(admin);
        launcher.setLaunchesPaused(true);
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.Paused.selector);
        launcher.launch(_params(NATIVE), _none());
        _swap(token, alice, true, true, 1 * OKB);
        assertGt(IERC20(token).balanceOf(alice), 0);
    }

    function test_RevertWhen_NotLauncherRegistersOrInitialises() public {
        address token = _launchSimple(NATIVE);
        HextraceHook.PoolConfig memory c = hook.configOf(token);
        PoolKey memory key = hook.poolKeyOf(token);
        vm.expectRevert(HextraceHook.NotLauncher.selector);
        hook.registerPool(key, c);
    }

    // ------------------------------------------------------------------ tax

    function test_Tax_AllFourSwapShapes_Native() public {
        _taxShapes(NATIVE, 1 * OKB);
    }

    function test_Tax_AllFourSwapShapes_USDC() public {
        _taxShapes(address(usdc), 100 * USDC);
    }

    function _taxShapes(address quote, uint256 unit) internal {
        address token = _launchSimple(quote);
        uint256 booked;

        (uint256 paid,) = _swap(token, alice, true, true, unit);
        assertEq(paid, unit);
        booked += HextraceTax.taxOf(unit, 300);
        assertEq(hook.creatorFees(token), booked);

        uint256 before = hook.creatorFees(token);
        _swap(token, alice, true, false, 1_000_000e18);
        assertGt(hook.creatorFees(token), before);
        booked = hook.creatorFees(token);

        uint256 sellAmount = IERC20(token).balanceOf(alice) / 4;
        uint256 q0 = _balance(quote, alice);
        _swap(token, alice, false, true, sellAmount);
        uint256 net = _balance(quote, alice) - q0;
        uint256 taxSell = hook.creatorFees(token) - booked;
        assertApproxEqAbs(taxSell, HextraceTax.taxOf(net + taxSell, 300), 2);
        booked = hook.creatorFees(token);

        uint256 want = unit / 10;
        q0 = _balance(quote, alice);
        _swap(token, alice, false, false, want);
        assertEq(_balance(quote, alice) - q0, want);
        assertEq(hook.creatorFees(token) - booked, HextraceTax.taxOnNet(want, 300));

        assertEq(hook.platformFees(quote), 0);
        assertEq(_claims(quote), hook.creatorFees(token));
    }

    function test_Tax_CreatorClaimsAndRoleMoves() public {
        address token = _launchSimple(NATIVE);
        _swap(token, alice, true, true, 2 * OKB);
        uint256 fees = hook.creatorFees(token);
        assertEq(fees, 0.06e18);

        vm.prank(alice);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.claimCreatorFees(token);

        uint256 b0 = creator.balance;
        vm.prank(creator);
        assertEq(hook.claimCreatorFees(token), fees);
        assertEq(creator.balance - b0, fees);
        assertEq(hook.creatorFees(token), 0);
        assertEq(_claims(NATIVE), 0);

        vm.prank(alice);
        vm.expectRevert(HextraceLauncher.OnlyCreator.selector);
        launcher.setCreator(token, alice);
        vm.prank(creator);
        launcher.setCreator(token, bob);
        _swap(token, alice, true, true, 1 * OKB);
        vm.prank(bob);
        assertEq(hook.claimCreatorFees(token), 0.03e18);
    }

    function testFuzz_Tax_ClaimsAlwaysCoverBookedFees(uint96 buyIn, uint8 sellShare, uint16 taxPct) public {
        uint16 taxBps = [uint16(0), 100, 150, 200, 250, 300][uint256(taxPct) % 6];
        uint256 amount = bound(uint256(buyIn), 1e9, 30 * OKB);
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.taxBps = taxBps;
        address token = _launch(creator, p);
        _swap(token, alice, true, true, amount);
        uint256 bal = IERC20(token).balanceOf(alice);
        uint256 sell = bal * (uint256(sellShare) % 100 + 1) / 100;
        if (sell != 0) _swap(token, alice, false, true, sell);
        assertEq(_claims(NATIVE), hook.creatorFees(token) + hook.platformFees(NATIVE));
    }

    // ------------------------------------------------------------------ the HEXTRACE share

    function _setShare(uint16 bps) internal {
        vm.prank(admin);
        launcher.setShare(bps);
    }

    /// @dev What a coin launched right now locks in.
    function _lockedNow() internal returns (uint16) {
        return hook.configOf(_launchSimple(NATIVE)).platformBps;
    }

    function _assertShare(uint16 bps, uint16 nextBps, uint256 nextAt) internal view {
        (uint16 a, uint16 b, uint40 c) = launcher.hextraceShare();
        assertEq(a, bps, "share");
        assertEq(b, nextBps, "announced share");
        assertEq(c, nextAt, "starts at");
    }

    function test_Share_StartsAtZero_ARaiseWaits24Hours() public {
        _assertShare(0, 0, 0);
        address early = _launchSimple(NATIVE);
        uint256 start = vm.getBlockTimestamp() + 24 hours;
        vm.expectEmit(address(launcher));
        emit HextraceLauncher.ShareSet(0, 1_500, uint40(start));
        _setShare(1_500);
        _assertShare(0, 1_500, start);
        assertEq(_lockedNow(), 0);

        vm.warp(start - 1);
        assertEq(_lockedNow(), 0, "one second before");
        vm.warp(start);
        _assertShare(1_500, 0, 0);
        vm.expectEmit(address(launcher));
        emit HextraceLauncher.ShareSet(1_500, 0, 0);
        address late = _launchSimple(NATIVE);
        assertEq(hook.configOf(late).platformBps, 1_500);
        _assertShare(1_500, 0, 0);

        // Late coin: 15% of the fee to HEXTRACE. Early coin: still 100% to its creator.
        _swap(late, alice, true, true, 1 * OKB);
        assertEq(hook.platformFees(NATIVE), 0.0045e18);
        assertEq(hook.creatorFees(late), 0.0255e18);
        _swap(early, alice, true, true, 1 * OKB);
        assertEq(hook.creatorFees(early), 0.03e18);
        assertEq(hook.platformFees(NATIVE), 0.0045e18);

        uint256 t0 = treasury.balance;
        hook.claimPlatformFees(NATIVE);
        assertEq(treasury.balance - t0, 0.0045e18);
    }

    function test_Share_NeverAbove20Percent_AdminOnly() public {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.ShareTooHigh.selector, uint16(2_001)));
        launcher.setShare(2_001);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        launcher.setShare(100);
    }

    function test_Share_ACutWorksAtOnce_AndCallsOffARaise() public {
        _setShare(2_000);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        _setShare(500); // the 20% had started; now 5% at once
        _assertShare(500, 0, 0);
        assertEq(_lockedNow(), 500);
        _setShare(1_000); // announced
        _setShare(200); // at once, and the 10% is off
        _assertShare(200, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 72 hours);
        assertEq(_lockedNow(), 200);
    }

    function test_Share_SettingTheCurrentShareCallsOffARaise() public {
        _setShare(1_000);
        _setShare(0);
        _assertShare(0, 0, 0);
        vm.warp(vm.getBlockTimestamp() + 25 hours);
        assertEq(_lockedNow(), 0);
    }

    /// @dev A second announcement replaces the first and waits its own 24 hours, even when it is lower.
    function test_Share_ANewAnnouncementStartsTheClockAgain() public {
        _setShare(1_000);
        vm.warp(vm.getBlockTimestamp() + 23 hours);
        uint256 start = vm.getBlockTimestamp() + 24 hours;
        _setShare(800);
        vm.warp(start - 1);
        assertEq(_lockedNow(), 0);
        vm.warp(start);
        assertEq(_lockedNow(), 800);
    }

    /// @dev The creator signs for a share they saw. If a raise starts before the launch lands, the launch is refused.
    function test_Share_ALaunchIsRefusedAboveWhatTheCreatorAccepted() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.maxShareBps = 0;
        _launch(creator, p);
        _setShare(1_000);
        _launch(creator, p); // announced, not started
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.ShareAboveAccepted.selector, 1_000, 0));
        launcher.launch(p, _none());
        p.maxShareBps = 999;
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceLauncher.ShareAboveAccepted.selector, 1_000, 999));
        launcher.launch(p, _none());
        p.maxShareBps = 1_000;
        assertEq(hook.configOf(_launch(creator, p)).platformBps, 1_000);
    }

    /// @dev Any order of changes, waits and launches: a coin's share is what a plain model of the rules says, a
    ///      raise never reaches a coin less than 24 hours after its announcement, and no coin changes afterwards.
    function testFuzz_Share_NoRaiseWithoutADaysNotice(uint256 seed) public {
        uint16 share;
        uint16 nextShare;
        uint256 nextAt;
        address[] memory made = new address[](8);
        uint16[] memory locked = new uint16[](8);
        uint256 n;
        for (uint256 i; i < 24; ++i) {
            seed = uint256(keccak256(abi.encode(seed)));
            uint256 now_ = vm.getBlockTimestamp();
            if (nextAt != 0 && now_ >= nextAt) (share, nextShare, nextAt) = (nextShare, 0, 0);
            uint256 what = seed % 3;
            if (what == 0) {
                uint16 to = uint16((seed >> 8) % 2_001);
                _setShare(to);
                if (to > share) (nextShare, nextAt) = (to, now_ + 24 hours);
                else (share, nextShare, nextAt) = (to, 0, 0);
            } else if (what == 1) {
                vm.warp(now_ + (seed >> 8) % 30 hours);
            } else if (n < 8) {
                made[n] = _launchSimple(NATIVE);
                locked[n++] = share;
            }
        }
        for (uint256 i; i < n; ++i) {
            assertEq(hook.configOf(made[i]).platformBps, locked[i]);
            assertEq(launcher.coins(i), made[i]);
        }
        assertEq(launcher.coinCount(), n);
    }

    // ------------------------------------------------------------------ the opening position

    /// @dev For any market cap: the edge is at most one tick spacing (2.02%) off it on the right side, and the
    ///      position holds the supply without ever asking for more.
    function testFuzz_Opening_HoldsTheSupplyNextToTheStart(uint256 mcap, bool coinIs0) public pure {
        mcap = bound(mcap, 1e5, 1e30); // from 0.001 of an 8-decimal asset upwards
        HextraceOpening.Spot memory s = HextraceOpening.spot(mcap, SUPPLY, coinIs0);
        assertEq(s.edge % 200, 0);
        (int24 lower, int24 upper) = HextraceOpening.range(s.edge, coinIs0);
        assertLt(lower, upper);
        uint160 sqrtP = TickMath.getSqrtPriceAtTick(s.edge);
        uint256 q96 = 1 << 96;
        uint256 opens = coinIs0
            ? FullMath.mulDiv(FullMath.mulDiv(SUPPLY, sqrtP, q96), sqrtP, q96)
            : FullMath.mulDiv(FullMath.mulDiv(SUPPLY, q96, sqrtP), q96, sqrtP);
        assertApproxEqRel(opens, mcap, 0.0203e18);
        if (coinIs0) assertLe(opens, mcap + mcap / 1e5);
        else assertGe(opens + opens / 1e5 + 1, mcap);
        uint160 a = TickMath.getSqrtPriceAtTick(lower);
        uint160 b = TickMath.getSqrtPriceAtTick(upper);
        uint256 needs = coinIs0
            ? SqrtPriceMath.getAmount0Delta(a, b, s.liquidity, true)
            : SqrtPriceMath.getAmount1Delta(a, b, s.liquidity, true);
        assertLe(needs, SUPPLY);
        assertGt(needs, SUPPLY - SUPPLY / 1e6);
    }

    /// @dev An asset with 8 decimals: a start of 0.03 is only 3,000,000 raw units. Both sides of the pair open.
    function test_Opening_AnAssetWithEightDecimals() public {
        vm.prank(admin);
        launcher.setPair(address(usdc), 3e6, 0.001e8);
        bool first;
        bool last;
        for (uint256 i; i < 40 && !(first && last); ++i) {
            address token = _launchSimple(address(usdc));
            token < address(usdc) ? first = true : last = true;
            assertApproxEqRel(_mcap(token), 3e6, 0.025e18);
            _swap(token, alice, true, true, 1e5);
            assertGt(IERC20(token).balanceOf(alice), 0);
        }
        assertTrue(first && last, "both sides seen");
    }

    /// @dev The coin's address decides which side of the pair it is on; the start is the same either way.
    function test_Opening_BothSidesOfThePair() public {
        bool first;
        bool last;
        for (uint256 i; i < 40 && !(first && last); ++i) {
            address token = _launchSimple(address(usdc));
            token < address(usdc) ? first = true : last = true;
            assertApproxEqRel(_mcap(token), 3_000 * USDC, 0.025e18);
            assertLt(IERC20(token).balanceOf(BURN), SUPPLY / 1e6);
            assertEq(IERC20(token).balanceOf(address(launcher)), 0);
            HextraceLauncher.LaunchParams memory p = _params(address(usdc));
            p.firstBuy = 85 * USDC;
            address withBuy = _launch(creator, p);
            assertApproxEqRel(IERC20(withBuy).balanceOf(creator), SUPPLY * 85 / 3_085, 0.03e18);
        }
        assertTrue(first && last, "both sides seen");
        assertEq(usdc.balanceOf(address(launcher)), 0);
    }

    /// @dev The first buy is taken from the creator inside the launch: without the approval nothing happens at all.
    function test_FirstBuy_USDC_NeedsTheApproval() public {
        HextraceLauncher.LaunchParams memory p = _params(address(usdc));
        p.firstBuy = 85 * USDC;
        usdc.mint(creator, 85 * USDC);
        vm.prank(creator);
        vm.expectRevert();
        launcher.launch(p, _none());
        assertEq(launcher.coinCount(), 0);
        assertEq(usdc.balanceOf(creator), 85 * USDC);
    }

    // ------------------------------------------------------------------ anti-sniper

    function test_AntiSnipe_CapsOneTransactionInFirstTwoMinutes() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.antiSnipe = true;
        address token = _launch(creator, p);
        PoolKey memory key = hook.poolKeyOf(token);
        vm.deal(alice, 1 * OKB);
        vm.startPrank(alice);
        vm.expectRevert();
        router.swap{value: 0.5e18}(key, _buyParams(0.5e18), _settings(), "");
        vm.stopPrank();
        _swap(token, alice, true, true, 0.2e18);
        DoubleBuyer bot = new DoubleBuyer(router);
        vm.deal(address(bot), 1 * OKB);
        vm.expectRevert();
        bot.buyTwice(key, _buyParams(0.2e18));
        bot.buyOnce(key, _buyParams(0.2e18));
        assertGt(IERC20(token).balanceOf(address(bot)), 0);
    }

    function test_AntiSnipe_EndsAfterTwoMinutesAndOffSwitch() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.antiSnipe = true;
        address guarded = _launch(creator, p);
        vm.warp(block.timestamp + 2 minutes);
        _swap(guarded, alice, true, true, 2 * OKB);
        assertGt(IERC20(guarded).balanceOf(alice), SUPPLY / 100);

        address open = _launchSimple(NATIVE); // switch off
        _swap(open, bob, true, true, 2 * OKB);
        assertGt(IERC20(open).balanceOf(bob), SUPPLY / 100);
    }

    function test_AntiSnipe_FirstBuyExempt() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.antiSnipe = true;
        p.firstBuy = 1 * OKB; // ~2.78% of the supply
        address token = _launch(creator, p);
        assertGt(IERC20(token).balanceOf(creator), SUPPLY / 100);
    }

    function _buyParams(uint256 amount) internal pure returns (IPoolManager.SwapParams memory) {
        return IPoolManager.SwapParams({
            zeroForOne: true, amountSpecified: -int256(amount), sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
        });
    }

    function _settings() internal pure returns (PoolSwapTest.TestSettings memory) {
        return PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false});
    }
}

contract DoubleBuyer {
    PoolSwapTest internal immutable router;

    constructor(PoolSwapTest router_) {
        router = router_;
    }

    function buyTwice(PoolKey calldata key, IPoolManager.SwapParams calldata params) external {
        uint256 v = uint256(-params.amountSpecified);
        router.swap{value: v}(key, params, PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}), "");
        router.swap{value: v}(key, params, PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}), "");
    }

    function buyOnce(PoolKey calldata key, IPoolManager.SwapParams calldata params) external {
        uint256 v = uint256(-params.amountSpecified);
        router.swap{value: v}(key, params, PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}), "");
    }

    receive() external payable {}
}
