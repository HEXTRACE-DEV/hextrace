// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceBoost, IHextraceFactory} from "../src/HextraceBoost.sol";

contract HextraceBoostTest is HextraceBase {
    HextraceBoost spot;
    address a;
    address b;
    address c;
    address d;
    uint256 constant ANY = type(uint256).max;

    function setUp() public override {
        super.setUp();
        HextraceBoost.Package[3] memory list = [
            HextraceBoost.Package({duration: 1 hours, price: uint128(0.1e18)}),
            HextraceBoost.Package({duration: 6 hours, price: uint128(0.4e18)}),
            HextraceBoost.Package({duration: 24 hours, price: uint128(1e18)})
        ];
        spot = new HextraceBoost(IHextraceFactory(address(launcher)), admin, list);
        (a, b, c, d) =
        (_launchSimple(NATIVE), _launchSimple(NATIVE), _launchSimple(address(usdc)), _launchSimple(NATIVE));
        vm.deal(alice, 1_000 * OKB);
    }

    function _buy(address token, uint256 id) internal returns (uint256 from, uint256 until) {
        (, uint128 price) = spot.packages(id);
        vm.prank(alice);
        return spot.buy{value: price}(token, id, ANY);
    }

    function _seatOf(address token) internal view returns (uint256 seat) {
        (uint8 s,,) = spot.stayOf(token);
        return s;
    }

    function test_ThreeCoinsShareTheSpotlight_TheFourthWaits() public {
        uint256 t0 = treasury.balance;
        uint256 now_ = vm.getBlockTimestamp();
        (uint256 from, uint256 until) = _buy(a, 0);
        assertEq(from, now_);
        assertEq(until, now_ + 1 hours);
        _buy(b, 1);
        _buy(c, 2);
        assertEq(treasury.balance - t0, 1.5e18);
        assertEq(address(spot).balance, 0);
        assertTrue(_seatOf(a) != _seatOf(b) && _seatOf(b) != _seatOf(c) && _seatOf(a) != _seatOf(c));

        // All seats are taken: the fourth coin waits for the one that frees up first (the 1 h one).
        (uint256 seat, uint256 when) = spot.nextStart(d);
        assertEq(seat, _seatOf(a));
        assertEq(when, now_ + 1 hours);
        (from, until) = _buy(d, 0);
        assertEq(from, now_ + 1 hours);
        assertEq(until, now_ + 2 hours);
    }

    /// @dev More time for a coin that still has some goes to the same seat, so two seats stay open for others.
    function test_OneCoinNeverTakesTwoSeats() public {
        uint256 now_ = vm.getBlockTimestamp();
        for (uint256 i; i < 5; ++i) {
            (uint256 from,) = _buy(a, 0);
            assertEq(from, now_ + i * 1 hours);
        }
        (uint256 seat, uint256 when) = spot.nextStart(b);
        assertTrue(seat != _seatOf(a));
        assertEq(when, now_);
        _buy(b, 2);
        (, when) = spot.nextStart(c);
        assertEq(when, now_);

        // Behind another coin's time in the same seat: it queues there, it does not overlap.
        _buy(c, 2);
        _buy(d, 0); // after a's five hours
        assertEq(_seatOf(d), _seatOf(a));
        (uint256 again,) = _buy(a, 0);
        assertEq(again, now_ + 6 hours);

        // Once its time is over the coin is free to take any seat.
        vm.warp(now_ + 8 hours);
        (, when) = spot.nextStart(a);
        assertEq(when, now_ + 8 hours);
    }

    function test_TheBuyerNamesTheLatestStart() public {
        uint256 now_ = vm.getBlockTimestamp();
        _buy(a, 2);
        _buy(b, 2);
        vm.prank(alice);
        spot.buy{value: 0.1e18}(c, 0, now_); // the last free seat, right now
        uint256 before = alice.balance;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.StartsLater.selector, now_ + 1 hours));
        spot.buy{value: 0.1e18}(d, 0, now_ + 1 hours - 1);
        assertEq(alice.balance, before);
        vm.prank(alice);
        spot.buy{value: 0.1e18}(d, 0, now_ + 1 hours);
    }

    function test_RevertWhen_BadPurchase() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.NotHextrace.selector, address(usdc)));
        spot.buy{value: 0.1e18}(address(usdc), 0, ANY);
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.BadValue.selector, 0.2e18, 0.1e18));
        spot.buy{value: 0.2e18}(a, 0, ANY);
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.BadPackage.selector, 3));
        spot.buy{value: 0.1e18}(a, 3, ANY);
        vm.stopPrank();
    }

    function test_AdminChangesPackages() public {
        vm.startPrank(admin);
        spot.setPackage(0, 1 hours, 0.05e18);
        spot.setPackage(2, 0, 0); // switched off
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.BadPackage.selector, 3));
        spot.setPackage(3, 1 hours, 1);
        vm.stopPrank();
        vm.startPrank(alice);
        spot.buy{value: 0.05e18}(a, 0, ANY);
        vm.expectRevert(abi.encodeWithSelector(HextraceBoost.BadPackage.selector, 2));
        spot.buy(a, 2, ANY);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        spot.setPackage(0, 1, 1);
        vm.stopPrank();
    }

    /// @dev Any order of purchases and waits: two stays in one seat never overlap, what was bought is served in
    ///      full, and a coin is never in two seats at the same moment.
    function testFuzz_StaysNeverOverlap(uint256 seed) public {
        address[4] memory all = [a, b, c, d];
        uint256[20] memory from;
        uint256[20] memory until;
        uint256[20] memory seat;
        uint256[20] memory coin;
        uint256[3] memory hours_ = [uint256(1 hours), 6 hours, 24 hours];
        for (uint256 i; i < 20; ++i) {
            seed = uint256(keccak256(abi.encode(seed)));
            vm.warp(vm.getBlockTimestamp() + (seed >> 16) % 5 hours);
            coin[i] = seed % 4;
            uint256 id = (seed >> 8) % 3;
            (from[i], until[i]) = _buy(all[coin[i]], id);
            seat[i] = _seatOf(all[coin[i]]);
            assertEq(until[i] - from[i], hours_[id]);
            assertGe(from[i], vm.getBlockTimestamp());
            for (uint256 j; j < i; ++j) {
                bool apart = from[i] >= until[j] || from[j] >= until[i];
                if (seat[i] == seat[j]) assertTrue(apart, "seat overlap");
                if (coin[i] == coin[j]) assertTrue(apart, "coin in two seats");
            }
        }
    }
}
