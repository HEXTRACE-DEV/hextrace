// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {HextraceHook} from "../src/HextraceHook.sol";
import {HextraceTax} from "../src/libraries/HextraceTax.sol";

/// @notice The fee choices of a coin (0%, 1% to 3% in half steps), the burn part on a standard coin, and the
///         referrer part of a buy.
contract HextraceFeesTest is HextraceBase {
    address dave = makeAddr("dave");

    event Referred(address indexed token, address indexed referrer, uint256 amount);

    function _coin(address quote, uint16 taxBps, uint16 burnBps, uint16 refBps) internal returns (address) {
        HextraceLauncher.LaunchParams memory p = _params(quote);
        p.taxBps = taxBps;
        p.burnBps = burnBps;
        p.affiliate.bps = refBps;
        return _launch(creator, p);
    }

    /// @dev Everything the hook has booked for one coin and one referrer, in the coin's quote asset.
    function _booked(address token, address quote, address referrer) internal view returns (uint256) {
        return hook.creatorFees(token) + hook.burnReserve(token) + hook.holderReserve(token)
            + hook.platformFees(quote) + hook.referralFees(referrer, quote);
    }

    // ------------------------------------------------------------------ fee choices

    function test_EveryFeeChoiceLaunchesAndCharges() public {
        uint16[6] memory choices = [uint16(0), 100, 150, 200, 250, 300];
        for (uint256 i; i < choices.length; ++i) {
            address token = _coin(NATIVE, choices[i], 0, 0);
            assertEq(hook.configOf(token).taxBps, choices[i]);
            _swap(token, alice, true, true, 2 * OKB);
            assertEq(hook.creatorFees(token), 2 * OKB * choices[i] / 10_000);
        }
    }

    function test_NoFeeCoin_NothingIsEverTaken() public {
        address token = _coin(NATIVE, 0, 0, 0);
        (uint256 paid,) = _swap(token, alice, true, true, 1 * OKB);
        assertEq(paid, 1 * OKB);
        _swap(token, alice, true, false, 1_000_000e18);
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(bob));
        _swap(token, alice, false, true, IERC20(token).balanceOf(alice) / 3);
        uint256 before = alice.balance;
        _swap(token, alice, false, false, 0.1e18);
        assertEq(alice.balance - before, 0.1e18);
        assertEq(hook.creatorFees(token), 0);
        assertEq(hook.referralFees(bob, NATIVE), 0);
        assertEq(_claims(NATIVE), 0);
        // Claims with nothing behind them pay nothing and do not fail.
        vm.prank(creator);
        assertEq(hook.claimCreatorFees(token), 0);
    }

    function test_NoFeeCoin_CannotCarryASplit() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.taxBps = 0;
        p.affiliate.bps = 1_000;
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 1_000, 0));
        launcher.launch(p, _none());
        p.affiliate.bps = 0;
        p.holderBps = 5_000;
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadSplit.selector);
        launcher.launch(p, _none());
    }

    // ------------------------------------------------------------------ burn on a standard coin

    function test_StandardCoin_BurnPartIsBoughtBackAndBurned() public {
        address token = _coin(NATIVE, 300, 2_500, 0);
        assertFalse(hook.configOf(token).dividend);
        _swap(token, alice, true, true, 4 * OKB);
        uint256 tax = 0.12e18;
        assertEq(hook.burnReserve(token), tax / 4);
        assertEq(hook.creatorFees(token), tax - tax / 4);

        vm.expectRevert(HextraceHook.NotAllowed.selector);
        hook.buybackAndBurn(token, tax / 4, 0);

        uint256 supplyBefore = IERC20(token).totalSupply();
        // The burn address already holds the rounding dust of the launch.
        uint256 burnedBefore = IERC20(token).balanceOf(BURN);
        vm.prank(keeper);
        uint256 burned = hook.buybackAndBurn(token, tax / 4, 1);
        assertGt(burned, 0);
        assertEq(IERC20(token).balanceOf(BURN) - burnedBefore, burned);
        assertEq(hook.burnReserve(token), 0);
        assertEq(IERC20(token).totalSupply(), supplyBefore);
        // The buyback itself pays no fee: only the creator part is left in the hook.
        assertEq(_claims(NATIVE), hook.creatorFees(token));
        assertEq(hook.creatorFees(token), tax - tax / 4);
    }

    function test_AllOfTheFeeCanGoToBurn() public {
        address token = _coin(NATIVE, 100, 10_000, 0);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(hook.burnReserve(token), 0.01e18);
        assertEq(hook.creatorFees(token), 0);
    }

    // ------------------------------------------------------------------ referrer of a buy

    function test_Referral_ExactInBuy() public {
        address token = _coin(NATIVE, 300, 2_000, 2_500);
        uint256 tax = 0.03e18;

        // The swap helper sends approvals first, so the event is looked up in the recorded logs.
        vm.recordLogs();
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(bob));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(hook) || logs[i].topics[0] != Referred.selector) continue;
            assertEq(logs[i].topics[1], bytes32(uint256(uint160(token))));
            assertEq(logs[i].topics[2], bytes32(uint256(uint160(bob))));
            assertEq(abi.decode(logs[i].data, (uint256)), tax / 4);
            ++seen;
        }
        assertEq(seen, 1);
        assertEq(hook.referralFees(bob, NATIVE), tax / 4);
        assertEq(hook.burnReserve(token), tax / 5);
        assertEq(hook.creatorFees(token), tax - tax / 4 - tax / 5);

        // Naming only the referrer ties nobody: the next buy may name somebody else.
        assertEq(hook.broughtBy(token, alice), address(0));
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(dave));
        assertEq(hook.referralFees(dave, NATIVE), tax / 4);
        assertEq(hook.referralFees(bob, NATIVE), tax / 4);
        assertEq(_claims(NATIVE), _booked(token, NATIVE, bob) + hook.referralFees(dave, NATIVE));
    }

    function test_Referral_ExactOutBuy() public {
        address token = _coin(NATIVE, 300, 0, 5_000);
        _swapWith(token, alice, true, false, 2_000_000e18, abi.encode(bob));
        uint256 ref = hook.referralFees(bob, NATIVE);
        assertGt(ref, 0);
        // Half of the fee each, the creator keeps the odd wei.
        assertApproxEqAbs(ref, hook.creatorFees(token), 1);
        assertGe(hook.creatorFees(token), ref);
        assertEq(_claims(NATIVE), ref + hook.creatorFees(token));
    }

    function test_Referral_ASellCannotNameAnybody() public {
        address token = _coin(NATIVE, 300, 0, 5_000);
        _swap(token, alice, true, true, 2 * OKB);
        uint256 creatorBefore = hook.creatorFees(token);
        _swapWith(token, alice, false, true, IERC20(token).balanceOf(alice) / 2, abi.encode(bob));
        _swapWith(token, alice, false, false, 0.05e18, abi.encode(bob, alice));
        assertEq(hook.broughtBy(token, alice), address(0));
        assertEq(hook.referralFees(bob, NATIVE), 0);
        assertGt(hook.creatorFees(token), creatorBefore);
        assertEq(_claims(NATIVE), hook.creatorFees(token));
    }

    function test_Referral_NobodyNamed_PartStaysWithCreator() public {
        address token = _coin(NATIVE, 300, 0, 5_000);
        _swap(token, alice, true, true, 1 * OKB);
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(address(0)));
        assertEq(hook.creatorFees(token), 0.06e18);
    }

    /// Other data a router might send never makes a swap fail, and never names a referrer.
    function test_Referral_OtherHookDataIsIgnored() public {
        address token = _coin(NATIVE, 300, 0, 5_000);
        _swapWith(token, alice, true, true, 1 * OKB, hex"c0ffee");
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(bob, alice, uint256(1)));
        _swapWith(token, alice, true, true, 1 * OKB, abi.encodePacked(bob));
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(alice, alice));
        _swapWith(token, alice, true, true, 1 * OKB, new bytes(31));
        _swapWith(token, alice, true, false, 1_000_000e18, new bytes(33));
        assertEq(hook.referralFees(bob, NATIVE), 0);
        assertEq(_claims(NATIVE), hook.creatorFees(token));
    }

    function testFuzz_Referral_AnyHookDataNeverBreaksATrade(bytes calldata hookData, bool buy, bool exactIn) public {
        address token = _coin(NATIVE, 250, 1_000, 3_000);
        _swap(token, alice, true, true, 3 * OKB);
        uint256 amount = buy ? (exactIn ? 0.5e18 : 1_000_000e18) : (exactIn ? 5_000_000e18 : 0.01e18);
        _swapWith(token, alice, buy, exactIn, amount, hookData);
        // Whatever was booked for a referrer is backed by claims.
        assertGe(_claims(NATIVE), hook.creatorFees(token) + hook.burnReserve(token));
    }

    function test_Referral_CoinWithoutReferralPart() public {
        address token = _coin(NATIVE, 300, 0, 0);
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(bob));
        assertEq(hook.referralFees(bob, NATIVE), 0);
        assertEq(hook.creatorFees(token), 0.03e18);
    }

    function test_Referral_ClaimGoesOnlyToTheReferrer() public {
        address token = _coin(NATIVE, 300, 0, 5_000);
        _swapWith(token, alice, true, true, 2 * OKB, abi.encode(bob));
        uint256 owed = hook.referralFees(bob, NATIVE);
        assertEq(owed, 0.03e18);
        uint256 before = bob.balance;
        // Anyone may trigger it; the money still lands with the referrer.
        vm.prank(carol);
        assertEq(hook.claimReferral(bob, NATIVE), owed);
        assertEq(bob.balance - before, owed);
        assertEq(carol.balance, 0);
        assertEq(hook.referralFees(bob, NATIVE), 0);
        assertEq(hook.claimReferral(bob, NATIVE), 0);
        assertEq(_claims(NATIVE), hook.creatorFees(token));
    }

    function test_Referral_UsdcCoin_OneClaimForAllCoins() public {
        address a = _coin(address(usdc), 300, 0, 5_000);
        address b = _coin(address(usdc), 200, 0, 2_500);
        _swapWith(a, alice, true, true, 100 * USDC, abi.encode(bob));
        _swapWith(b, alice, true, true, 100 * USDC, abi.encode(bob));
        // 3% of 100 halved, plus a quarter of 2% of 100.
        assertEq(hook.referralFees(bob, address(usdc)), 1.5e6 + 0.5e6);
        hook.claimReferral(bob, address(usdc));
        assertEq(usdc.balanceOf(bob), 2e6);
        assertEq(_claims(address(usdc)), hook.creatorFees(a) + hook.creatorFees(b));
    }

    function test_Referral_PlatformShareComesOffFirst() public {
        vm.prank(admin);
        launcher.setShare(2_000);
        vm.warp(block.timestamp + 24 hours);
        address token = _coin(NATIVE, 300, 2_000, 3_000);
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(bob));
        uint256 tax = 0.03e18;
        uint256 rest = tax - tax / 5;
        assertEq(hook.platformFees(NATIVE), tax / 5);
        assertEq(hook.burnReserve(token), rest * 2_000 / 10_000);
        assertEq(hook.referralFees(bob, NATIVE), rest * 3_000 / 10_000);
        assertEq(hook.creatorFees(token), rest - rest * 2_000 / 10_000 - rest * 3_000 / 10_000);
        assertEq(_claims(NATIVE), tax);
    }

    function test_Referral_FirstBuyOfTheLaunchIsFeeFree() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.affiliate.bps = 5_000;
        p.firstBuy = 1 * OKB;
        address token = _launch(creator, p);
        assertGt(IERC20(token).balanceOf(creator), 0);
        assertEq(_claims(NATIVE), 0);
    }

    function testFuzz_Split_PartsAlwaysSumToTheFee(uint96 tax, uint16 platform, uint16 holders, uint16 burn, uint16 ref)
        public
        pure
    {
        platform = uint16(bound(platform, 0, 2_000));
        holders = uint16(bound(holders, 0, 10_000));
        burn = uint16(bound(burn, 0, 10_000 - holders));
        ref = uint16(bound(ref, 0, 10_000 - holders - burn));
        (uint256 p, uint256 h, uint256 b, uint256 r, uint256 c) = HextraceTax.split(tax, platform, holders, burn, ref);
        assertEq(p + h + b + r + c, tax);
    }
}
