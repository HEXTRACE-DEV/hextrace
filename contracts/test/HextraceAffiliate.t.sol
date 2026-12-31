// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {HextraceHook} from "../src/HextraceHook.sol";
import {HextraceSplit} from "../src/HextraceSplit.sol";
import {AffiliateTerms} from "../src/interfaces/IHextraceAffiliate.sol";
import {Payee} from "../src/interfaces/IHextraceSplit.sol";

/// @notice The affiliate offer: opened after launch, paid on buys and sells of everybody who was brought, stopped
///         by the creator, by time or at a market cap. Fee 2% unless a test says otherwise.
contract HextraceAffiliateTest is HextraceBase {
    address fajar = makeAddr("fajar"); // shares links
    address dewi = makeAddr("dewi"); // shares links too
    address mate = makeAddr("mate"); // team seat

    event AffiliateClosed(address indexed token, HextraceHook.CloseReason reason);
    event ProposalDropped(address indexed token);

    function _coin(address quote) internal returns (address) {
        HextraceLauncher.LaunchParams memory p = _params(quote);
        p.taxBps = 200;
        return _launch(creator, p);
    }

    function _t(uint16 bps, uint40 duration, uint128 target) internal pure returns (AffiliateTerms memory) {
        return AffiliateTerms({bps: bps, duration: duration, mcapTarget: target});
    }

    function _open(address token, uint16 bps, uint40 duration, uint128 target) internal {
        vm.prank(creator);
        hook.openAffiliate(token, _t(bps, duration, target));
    }

    /// @dev What the web sends: the referrer and the buyer's own signature of that link.
    function _buyVia(address token, address who, uint256 amount, address by) internal {
        _swapWith(token, who, true, true, amount, _link(token, who, by));
    }

    function _earned(address who) internal view returns (uint256) {
        return hook.referralFees(who, NATIVE);
    }

    // ------------------------------------------------------------------ opening after launch

    function test_ClosedUntilTheCreatorOpensIt_AndNeverLooksBack() public {
        address token = _coin(NATIVE);
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0);
        assertEq(hook.broughtBy(token, alice), address(0)); // a link of a closed offer ties nobody
        assertEq(hook.creatorFees(token), 0.02e18);

        vm.warp(block.timestamp + 5 days);
        _open(token, 4_000, 0, 0);
        assertEq(_earned(fajar), 0); // nothing is counted again
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0.008e18);
        assertEq(hook.creatorFees(token), 0.032e18);
        assertEq(_claims(NATIVE), 0.04e18);
    }

    function test_BroughtOnce_PaysOnEveryBuyAndSell() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(hook.broughtBy(token, alice), fajar);
        assertEq(_earned(fajar), 0.01e18);

        // No link any more, from any router: still Fajar's.
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.02e18);
        _swap(token, alice, true, false, 1_000_000e18);
        uint256 e = _earned(fajar);
        assertGt(e, 0.02e18);
        (, uint256 got) = _swap(token, alice, false, true, IERC20(token).balanceOf(alice) / 2);
        // The seller receives 98% of the trade; Fajar half of the other 2%.
        assertApproxEqAbs(_earned(fajar) - e, got * 100 / 9_800, 2);
        e = _earned(fajar);
        _swap(token, alice, false, false, 0.098e18);
        assertApproxEqAbs(_earned(fajar) - e, 0.001e18, 1);
        assertEq(_claims(NATIVE), _earned(fajar) + hook.creatorFees(token));
    }

    function test_TheFirstLinkWins_PerCoin() public {
        address a = _coin(NATIVE);
        address b = _coin(NATIVE);
        _open(a, 5_000, 0, 0);
        _open(b, 5_000, 0, 0);
        _buyVia(a, alice, 1 * OKB, fajar);
        _buyVia(a, alice, 1 * OKB, dewi); // too late
        assertEq(_earned(dewi), 0);
        assertEq(_earned(fajar), 0.02e18);
        _buyVia(b, alice, 1 * OKB, dewi); // another coin, another first link
        assertEq(hook.broughtBy(b, alice), dewi);
        assertEq(_earned(dewi), 0.01e18);
    }

    function test_NobodyIsBroughtByThemselves() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        _buyVia(token, alice, 1 * OKB, alice);
        assertEq(_earned(alice), 0);
        assertEq(hook.broughtBy(token, alice), address(0));
        _buyVia(token, alice, 1 * OKB, address(0));
        assertEq(hook.creatorFees(token), 0.04e18);
    }

    /// A sender that carries many people's trades (a bridge's filler, a bundler) can be tied by nobody: not by
    /// naming it, not with a signature of somebody else. Each trade it carries pays whoever that trade names.
    function test_ASharedSenderCannotBeTied_AndPaysEachTradeItsOwnLink() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        address relayer = makeAddr("relayer");
        address mallory = makeAddr("mallory");
        // Mallory orders small buys through the relayer and tries every way to make it "hers".
        _swapWith(token, relayer, true, true, 0.01 ether, abi.encode(mallory, relayer)); // the old way: names it
        _swapWith(token, relayer, true, true, 0.01 ether, _link(token, mallory, mallory)); // her own signature
        _swapWith(token, relayer, true, true, 0.01 ether, _link(token, alice, mallory)); // somebody else's
        _swapWith(token, relayer, true, true, 0.01 ether, abi.encode(mallory, uint256(27), relayer, relayer));
        assertEq(hook.broughtBy(token, relayer), address(0));
        uint256 hers = _earned(mallory); // her own orders paid her for those trades only
        // Alice's order comes through the same relayer with Fajar's link.
        _swapWith(token, relayer, true, true, 1 * OKB, abi.encode(fajar));
        assertEq(_earned(fajar), 0.01e18);
        assertEq(_earned(mallory), hers);
        // Somebody's order without a link pays nobody.
        _swap(token, relayer, true, true, 1 * OKB);
        _swap(token, relayer, false, true, 1_000_000e18);
        assertEq(_earned(fajar), 0.01e18);
        assertEq(_earned(mallory), hers);
        assertEq(hook.broughtBy(token, relayer), address(0));
        assertEq(hook.broughtBy(token, alice), address(0));
    }

    /// A signature ties only the wallet that made it, only to the affiliate it names, only for the coin it names.
    function test_ASignatureTiesOnlyItsSigner_ItsAffiliate_ItsCoin() public {
        address a = _coin(NATIVE);
        address b = _coin(NATIVE);
        _open(a, 5_000, 0, 0);
        _open(b, 5_000, 0, 0);
        bytes memory aliceForFajar = _link(a, alice, fajar);
        // Bob sends Alice's signature: Bob is not tied, Fajar is paid for this one trade.
        _swapWith(a, bob, true, true, 1 * OKB, aliceForFajar);
        assertEq(hook.broughtBy(a, bob), address(0));
        assertEq(_earned(fajar), 0.01e18);
        _swap(a, bob, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.01e18);
        // Alice's signature names Fajar; the same signature behind Dewi's name ties nobody.
        (, uint8 v, bytes32 r, bytes32 s) = abi.decode(aliceForFajar, (address, uint8, bytes32, bytes32));
        _swapWith(a, alice, true, true, 1 * OKB, abi.encode(dewi, v, r, s));
        assertEq(hook.broughtBy(a, alice), address(0));
        assertEq(_earned(dewi), 0.01e18);
        // Her signature for coin A does nothing on coin B.
        _swapWith(b, alice, true, true, 1 * OKB, aliceForFajar);
        assertEq(hook.broughtBy(b, alice), address(0));
        // Sent by herself, for the coin and the affiliate it names: tied.
        _swapWith(a, alice, true, true, 1 * OKB, aliceForFajar);
        assertEq(hook.broughtBy(a, alice), fajar);
        // Anybody may replay it later; nothing changes and nobody else gets tied.
        _swapWith(a, carol, true, true, 1 * OKB, aliceForFajar);
        assertEq(hook.broughtBy(a, carol), address(0));
        assertEq(hook.broughtBy(a, alice), fajar);
    }

    /// A broken or twisted signature is simply "no tie": the buy still goes through and pays for this trade.
    function test_AMalformedSignatureTiesNobody_AndNeverStopsTheTrade() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        (, uint8 v, bytes32 r, bytes32 s) =
            abi.decode(_link(token, alice, fajar), (address, uint8, bytes32, bytes32));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // the curve's order
        bytes32 twin = bytes32(n - uint256(s)); // the same signature, mirrored
        bytes[7] memory bad = [
            abi.encode(fajar, uint256(v == 27 ? 28 : 27), r, twin),
            abi.encode(fajar, uint256(v) - 27, r, s),
            abi.encode(fajar, uint256(v) + 256, r, s),
            abi.encode(fajar, uint256(v), bytes32(0), s),
            abi.encode(fajar, uint256(v), r, bytes32(0)),
            abi.encode(fajar, uint256(v == 27 ? 28 : 27), r, s),
            abi.encode(fajar, uint256(v), s, r)
        ];
        for (uint256 i; i < bad.length; ++i) {
            _swapWith(token, alice, true, true, 1 * OKB, bad[i]);
            assertEq(hook.broughtBy(token, alice), address(0));
        }
        assertEq(_earned(fajar), 0.07e18);
        // Lengths the hook does not know are read as "nobody", as before.
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(fajar, alice));
        _swapWith(token, alice, true, true, 1 * OKB, abi.encodePacked(abi.encode(fajar, uint256(v), r, s), uint8(1)));
        assertEq(_earned(fajar), 0.07e18);
        assertEq(hook.broughtBy(token, alice), address(0));
    }

    /// The signature is for this hook on this chain: the hook's own digest is the EIP-712 one, and a signature made
    /// for another chain or another hook ties nobody here.
    function test_TheLinkIsBoundToThisHookAndThisChain() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        assertEq(hook.linkDigest(token, fajar), _linkDigest(token, fajar));
        assertTrue(hook.linkDigest(token, fajar) != hook.linkDigest(token, dewi));
        bytes memory here = _link(token, alice, fajar);
        // asked from the test engine: with via_ir the compiler may re-read `block.chainid` wherever it is used,
        // so a copy of it would follow vm.chainId instead of remembering where we started
        uint256 home = vm.getChainId();
        vm.chainId(home + 1);
        _swapWith(token, alice, true, true, 1 * OKB, here);
        assertEq(hook.broughtBy(token, alice), address(0));
        vm.chainId(home);
        // the same words signed for another contract's address
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HEXTRACE"),
                keccak256("1"),
                home,
                address(launcher)
            )
        );
        bytes32 link = keccak256(abi.encode(hook.LINK_TYPEHASH(), token, fajar));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(_keyOf(alice), keccak256(abi.encodePacked(hex"1901", domain, link)));
        _swapWith(token, alice, true, true, 1 * OKB, abi.encode(fajar, v, r, s));
        assertEq(hook.broughtBy(token, alice), address(0));
        _swapWith(token, alice, true, true, 1 * OKB, here);
        assertEq(hook.broughtBy(token, alice), fajar);
    }

    /// Whatever key signs and whoever sends: a wallet ends up tied only when it is both.
    function testFuzz_OnlyTheSignerItselfIsEverTied(uint256 key, address sender, bool own) public {
        key = bound(key, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        address signer = vm.addr(key);
        if (own) sender = signer;
        vm.assume(uint160(sender) > 0xffff && sender.code.length == 0 && sender != fajar && sender != BURN);
        vm.assume(sender != address(manager) && sender != address(hook) && sender != address(router));
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, _linkDigest(token, fajar));
        _swapWith(token, sender, true, true, 1 * OKB, abi.encode(fajar, v, r, s));
        assertEq(hook.broughtBy(token, sender), sender == signer ? fajar : address(0));
        assertEq(_earned(fajar), 0.01e18);
    }

    /// The offer moves money between the creator and the affiliate; the trader's result is the same to the wei.
    function testFuzz_TheTraderNeverPaysMore(uint96 amount, uint16 bps) public {
        uint256 buy = bound(amount, 1e12, 50 * OKB);
        bps = uint16(bound(bps, 500, 8_000));
        address a = _coin(NATIVE);
        address b = _coin(NATIVE);
        _open(b, bps, 0, 0);
        _swap(a, alice, true, true, buy);
        _buyVia(b, alice, buy, fajar);
        uint256 have = IERC20(a).balanceOf(alice);
        assertEq(IERC20(b).balanceOf(alice), have);
        (, uint256 gotA) = _swap(a, alice, false, true, have);
        (, uint256 gotB) = _swap(b, alice, false, true, have);
        assertEq(gotA, gotB);
        assertEq(hook.creatorFees(a), hook.creatorFees(b) + _earned(fajar));
    }

    // ------------------------------------------------------------------ the creator's full control

    function test_CreatorChangesLowersAndClosesAtOnce() public {
        address token = _coin(NATIVE);
        _open(token, 2_000, 0, 0);
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0.004e18);
        _open(token, 5_000, 0, 0); // raise
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.014e18);
        vm.prank(creator);
        hook.lowerAffiliate(token, 1_000);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.016e18);
        vm.prank(creator);
        hook.closeAffiliate(token);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.016e18);

        // What was booked is still Fajar's.
        uint256 before = fajar.balance;
        hook.claimReferral(fajar, NATIVE);
        assertEq(fajar.balance - before, 0.016e18);
        // Open again: everybody Fajar brought counts again, without a link.
        _open(token, 5_000, 0, 0);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.01e18);
    }

    function test_OnlyTheCreatorDecides_AndTheRoleMoves() public {
        address token = _coin(NATIVE);
        vm.startPrank(alice);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.openAffiliate(token, _t(2_000, 0, 0));
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.lowerAffiliate(token, 500);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.closeAffiliate(token);
        vm.stopPrank();
        vm.prank(creator);
        launcher.setCreator(token, bob);
        vm.prank(creator);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.openAffiliate(token, _t(2_000, 0, 0));
        vm.prank(bob);
        hook.openAffiliate(token, _t(2_000, 0, 0));
        assertEq(hook.affiliateBps(token), 2_000);
        vm.prank(bob);
        vm.expectRevert(HextraceHook.NotRegistered.selector);
        hook.openAffiliate(address(0xdead), _t(2_000, 0, 0));
    }

    function test_Limits() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.burnBps = 3_000;
        address burning = _launch(creator, p);
        address plain = _coin(NATIVE);
        vm.startPrank(creator);
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 499, 8_000));
        hook.openAffiliate(plain, _t(499, 0, 0));
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 8_001, 8_000));
        hook.openAffiliate(plain, _t(8_001, 0, 0));
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 7_001, 7_000));
        hook.openAffiliate(burning, _t(7_001, 0, 0));
        hook.openAffiliate(burning, _t(7_000, 0, 0));
        vm.expectRevert(HextraceHook.AffiliateIsClosed.selector);
        hook.closeAffiliate(plain);
        vm.expectRevert(HextraceHook.AffiliateIsClosed.selector);
        hook.lowerAffiliate(plain, 500);
        hook.openAffiliate(plain, _t(8_000, 0, 0));
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 8_000, 8_000));
        hook.lowerAffiliate(plain, 8_000); // not lower
        vm.expectRevert(abi.encodeWithSelector(HextraceHook.BadAffiliate.selector, 499, 8_000));
        hook.lowerAffiliate(plain, 499);
        vm.stopPrank();
        _buyVia(burning, alice, 1 * OKB, fajar);
        assertEq(hook.burnReserve(burning), 0.009e18); // the burn part is untouched
        assertEq(_earned(fajar), 0.021e18);
        assertEq(hook.creatorFees(burning), 0);
    }

    // ------------------------------------------------------------------ stop: time

    function test_ThreeHours_ThenItEndsByItself() public {
        address token = _coin(NATIVE);
        uint256 start = block.timestamp;
        _open(token, 5_000, 3 hours, 0);
        assertEq(hook.affiliateOf(token).endsAt, start + 3 hours);
        vm.warp(start + 3 hours - 1);
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0.01e18);
        vm.warp(start + 3 hours);
        assertEq(hook.affiliateBps(token), 0);
        _swap(token, alice, true, true, 1 * OKB);
        _buyVia(token, bob, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0.01e18);
        assertEq(hook.broughtBy(token, bob), address(0));
        vm.startPrank(creator);
        vm.expectRevert(HextraceHook.AffiliateIsClosed.selector);
        hook.closeAffiliate(token);
        vm.expectRevert(HextraceHook.AffiliateIsClosed.selector);
        hook.lowerAffiliate(token, 1_000);
        vm.stopPrank();
        _open(token, 5_000, 1 hours, 0);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.02e18);
    }

    function test_LoweringKeepsTheStops() public {
        address token = _coin(NATIVE);
        uint256 start = block.timestamp;
        _open(token, 5_000, 3 hours, uint128(70 * OKB));
        HextraceHook.Affiliate memory a = hook.affiliateOf(token);
        vm.warp(start + 1 hours);
        vm.prank(creator);
        hook.lowerAffiliate(token, 1_000);
        HextraceHook.Affiliate memory b = hook.affiliateOf(token);
        assertEq(b.bps, 1_000);
        assertEq(b.endsAt, a.endsAt);
        assertEq(b.sqrtTarget, a.sqrtTarget);
    }

    // ------------------------------------------------------------------ stop: market cap

    /// 35 OKB start. The trade that reaches the target is still paid; after it the offer is over, also when the
    /// price falls back.
    function test_MarketCapTarget_EndsTheOffer_ForGood() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, uint128(70 * OKB));
        _buyVia(token, alice, 5 * OKB, fajar);
        assertLt(_mcap(token), 70 * OKB);
        assertEq(hook.affiliateBps(token), 5_000);
        assertEq(_earned(fajar), 0.05e18);

        vm.expectEmit(true, false, false, true, address(hook));
        emit AffiliateClosed(token, HextraceHook.CloseReason.TARGET);
        this.buyExt(token, alice, 15 * OKB);
        assertGt(_mcap(token), 70 * OKB);
        assertEq(_earned(fajar), 0.2e18);
        assertEq(hook.affiliateBps(token), 0);

        _swap(token, alice, false, true, IERC20(token).balanceOf(alice));
        assertLt(_mcap(token), 40 * OKB);
        assertEq(_earned(fajar), 0.2e18);
        _swap(token, alice, true, true, 1 * OKB);
        assertEq(_earned(fajar), 0.2e18);
    }

    function buyExt(address token, address who, uint256 amount) external {
        _swap(token, who, true, true, amount);
    }

    /// The pool can hold the coin on either side of the quote asset; the target works the same on both.
    function test_MarketCapTarget_BothPoolOrders_AndExactOut() public {
        bool[2] memory seen;
        for (uint256 i; i < 40 && !(seen[0] && seen[1]); ++i) {
            address token = _coin(address(usdc));
            uint256 side = hook.configOf(token).quoteIs0 ? 0 : 1;
            if (seen[side]) continue;
            seen[side] = true;
            _open(token, 5_000, 0, uint128(6_000 * USDC));
            _swapWith(token, alice, true, true, 400 * USDC, _link(token, alice, fajar));
            assertEq(hook.affiliateBps(token), 5_000);
            uint256 before = hook.referralFees(fajar, address(usdc));
            _swap(token, alice, true, false, 250_000_000e18); // coins out
            assertGt(_mcap(token), 6_000 * USDC);
            assertGt(hook.referralFees(fajar, address(usdc)), before);
            assertEq(hook.affiliateBps(token), 0);
        }
        assertTrue(seen[0] && seen[1]);
    }

    /// The offer ends exactly when the market cap passes the target, wherever the target is.
    function testFuzz_MarketCapTarget_EndsAtTheTarget(uint96 target, uint96 buyIn) public {
        address token = _coin(NATIVE);
        uint256 t = bound(target, 36 * OKB, 5_000 * OKB);
        _open(token, 5_000, 0, uint128(t));
        _swap(token, alice, true, true, bound(buyIn, 1e12, 500 * OKB));
        uint256 m = _mcap(token);
        // A billionth of slack: the test reads the market cap back from a rounded price.
        if (m > t + t / 1e9) assertEq(hook.affiliateBps(token), 0);
        else if (m + t / 1e9 < t) assertEq(hook.affiliateBps(token), 5_000);
    }

    function test_BothStops_WhicheverComesFirst() public {
        address byTime = _coin(NATIVE);
        address byCap = _coin(NATIVE);
        _open(byTime, 5_000, 3 hours, uint128(70 * OKB));
        _open(byCap, 5_000, 3 hours, uint128(70 * OKB));
        _swap(byCap, alice, true, true, 20 * OKB);
        assertEq(hook.affiliateBps(byCap), 0);
        assertEq(hook.affiliateBps(byTime), 5_000);
        vm.warp(block.timestamp + 3 hours);
        assertEq(hook.affiliateBps(byTime), 0);
    }

    function test_RevertWhen_TheTargetIsAlreadyReached() public {
        address token = _coin(NATIVE);
        _swap(token, alice, true, true, 20 * OKB);
        vm.prank(creator);
        vm.expectRevert(HextraceHook.TargetReached.selector);
        hook.openAffiliate(token, _t(5_000, 0, uint128(70 * OKB)));
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.affiliate = _t(5_000, 0, uint128(30 * OKB)); // below the starting market cap
        vm.prank(creator);
        vm.expectRevert(HextraceHook.TargetReached.selector);
        launcher.launch(p, _none());
    }

    /// Price moves that run no trade callbacks of their own count too: the launch's first buy and a buyback.
    function test_MarketCapTarget_FirstBuyAndBuyback() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.affiliate = _t(5_000, 0, uint128(36 * OKB));
        p.firstBuy = 1 * OKB;
        assertEq(hook.affiliateBps(_launch(creator, p)), 0);

        p = _params(NATIVE);
        p.burnBps = 5_000;
        address token = _launch(creator, p);
        _swap(token, alice, true, true, 30 * OKB);
        uint256 m = _mcap(token);
        _open(token, 2_000, 0, uint128(m + 0.2e18));
        uint256 reserve = hook.burnReserve(token);
        vm.prank(keeper);
        hook.buybackAndBurn(token, reserve, 0);
        assertGt(_mcap(token), m + 0.2e18);
        assertEq(hook.affiliateBps(token), 0);
    }

    // ------------------------------------------------------------------ opened with the launch

    function test_LaunchCanOpenIt() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.affiliate = _t(3_000, 1 days, 0);
        address token = _launch(creator, p);
        assertEq(hook.affiliateBps(token), 3_000);
        assertEq(hook.affiliateOf(token).endsAt, block.timestamp + 1 days);
        _buyVia(token, alice, 1 * OKB, fajar);
        assertEq(_earned(fajar), 0.009e18);
    }

    // ------------------------------------------------------------------ team coins

    function _teamCoin(bool accept) internal returns (address token) {
        Payee[] memory team = new Payee[](1);
        team[0] = Payee({wallet: mate, bps: 4_000});
        vm.prank(creator);
        (token,) = launcher.launch(_params(NATIVE), team);
        if (accept) {
            vm.prank(mate);
            split.accept(token);
        }
    }

    function test_Team_OpeningNeedsEveryAcceptedSeat() public {
        address token = _teamCoin(true);
        AffiliateTerms memory t = _t(5_000, 3 hours, 0);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.OnlyLead.selector);
        split.openAffiliate(token, t);
        vm.prank(creator);
        vm.expectRevert(HextraceHook.OnlyCreator.selector); // not around the team either
        hook.openAffiliate(token, t);

        vm.prank(creator);
        split.openAffiliate(token, t);
        assertEq(hook.affiliateBps(token), 0);
        vm.startPrank(mate);
        vm.expectRevert(HextraceSplit.WrongProposal.selector);
        split.approveAffiliate(token, _t(5_000, 4 hours, 0));
        vm.warp(block.timestamp + 1 hours);
        split.approveAffiliate(token, t);
        vm.stopPrank();
        assertEq(hook.affiliateBps(token), 5_000);
        // The three hours run from the moment it opened, not from the proposal.
        assertEq(hook.affiliateOf(token).endsAt, block.timestamp + 3 hours);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.NoProposal.selector);
        split.approveAffiliate(token, t);
        vm.prank(alice);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.approveAffiliate(token, t);
    }

    function test_Team_LeadLowersAndClosesAlone() public {
        address token = _teamCoin(true);
        AffiliateTerms memory t = _t(5_000, 0, 0);
        vm.prank(creator);
        split.openAffiliate(token, t);
        vm.prank(mate);
        split.approveAffiliate(token, t);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.OnlyLead.selector);
        split.closeAffiliate(token);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.OnlyLead.selector);
        split.lowerAffiliate(token, 1_000);
        vm.startPrank(creator);
        split.lowerAffiliate(token, 1_000);
        assertEq(hook.affiliateBps(token), 1_000);
        // Raising again is a new question to the team.
        split.openAffiliate(token, t);
        assertEq(hook.affiliateBps(token), 1_000);
        // Closing also withdraws that question: the seat's late approval opens nothing.
        split.closeAffiliate(token);
        vm.stopPrank();
        assertEq(hook.affiliateBps(token), 0);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.NoProposal.selector);
        split.approveAffiliate(token, t);
    }

    function test_Team_LeadDecidesAloneWhileNobodyAccepted() public {
        address token = _teamCoin(false);
        vm.prank(creator);
        split.openAffiliate(token, _t(5_000, 0, 0));
        assertEq(hook.affiliateBps(token), 5_000);
        assertEq(split.proposalOf(token), bytes32(0));
    }

    /// A question about the team and one about the offer never answer each other.
    function test_Team_OneProposalAtATime() public {
        address token = _teamCoin(true);
        Payee[] memory list = new Payee[](1);
        list[0] = Payee({wallet: mate, bps: 5_000});
        AffiliateTerms memory t = _t(5_000, 0, 0);
        vm.prank(creator);
        split.propose(token, list);
        vm.prank(creator);
        split.openAffiliate(token, t);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.WrongProposal.selector);
        split.approve(token, list);
        vm.expectEmit(address(split));
        emit ProposalDropped(token);
        vm.prank(creator);
        split.dropProposal(token);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.NoProposal.selector);
        split.approveAffiliate(token, t);
        vm.prank(mate);
        vm.expectRevert(HextraceSplit.OnlyLead.selector);
        split.dropProposal(token);
        address single = _coin(NATIVE);
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.NoSplit.selector);
        split.openAffiliate(single, t);
    }

    /// A running offer survives a change of who the creator is: the team simply takes over its controls.
    function test_Team_TakesOverARunningOffer() public {
        address token = _coin(NATIVE);
        _open(token, 5_000, 0, 0);
        Payee[] memory team = new Payee[](1);
        team[0] = Payee({wallet: mate, bps: 4_000});
        vm.prank(creator);
        launcher.shareCreatorFee(token, team);
        assertEq(hook.affiliateBps(token), 5_000);
        vm.prank(creator);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.closeAffiliate(token);
        vm.prank(creator);
        split.closeAffiliate(token);
        assertEq(hook.affiliateBps(token), 0);
    }

    /// The team's money: the affiliate part comes off before the team shares, at the agreed rate and no more.
    function test_Team_SharesWhatIsLeft() public {
        address token = _teamCoin(true);
        AffiliateTerms memory t = _t(5_000, 0, 0);
        vm.prank(creator);
        split.openAffiliate(token, t);
        vm.prank(mate);
        split.approveAffiliate(token, t);
        _buyVia(token, alice, 1 * OKB, fajar); // fee 0.03
        split.sync(token);
        assertEq(_earned(fajar), 0.015e18);
        assertEq(split.owed(token, mate), 0.006e18);
        assertEq(split.owed(token, creator), 0.009e18);
    }
}
