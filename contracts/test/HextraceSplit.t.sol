// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {HextraceHook} from "../src/HextraceHook.sol";
import {HextraceSplit} from "../src/HextraceSplit.sol";
import {Payee} from "../src/interfaces/IHextraceSplit.sol";

/// @notice Sharing a coin's creator fee between the lead and up to 7 team wallets.
contract HextraceSplitTest is HextraceBase {
    address dave = makeAddr("dave");
    address erin = makeAddr("erin");
    uint256 constant FEE = 0.03e18; // 3% of a 1 OKB buy

    function _team(address a, uint16 aBps, address b, uint16 bBps) internal pure returns (Payee[] memory team) {
        team = new Payee[](2);
        team[0] = Payee({wallet: a, bps: aBps});
        team[1] = Payee({wallet: b, bps: bBps});
    }

    function _one(address a, uint16 bps) internal pure returns (Payee[] memory team) {
        team = new Payee[](1);
        team[0] = Payee({wallet: a, bps: bps});
    }

    function _launchTeam(address quote, Payee[] memory team) internal returns (address token) {
        vm.prank(creator);
        (token,) = launcher.launch(_params(quote), team);
    }

    /// @dev Bob 30%, Carol 20%, the lead (creator) the rest.
    function _coin() internal returns (address) {
        return _launchTeam(NATIVE, _team(bob, 3_000, carol, 2_000));
    }

    function _buy(address token) internal {
        _swap(token, alice, true, true, 1 * OKB);
    }

    // ------------------------------------------------------------------ launch with a team

    function test_LaunchWithTeam_SplitBecomesTheCreator() public {
        address token = _coin();
        assertEq(launcher.creatorOf(token), address(split));
        assertEq(split.leadOf(token), creator);
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        assertEq(seats.length, 2);
        assertEq(seats[0].wallet, bob);
        assertEq(seats[0].bps, 3_000);
        assertFalse(seats[0].accepted);
        assertEq(split.leadBps(token), 10_000);

        // The lead is not the creator of record any more: the old single-wallet doors are closed to them.
        _buy(token);
        vm.prank(creator);
        vm.expectRevert(HextraceHook.OnlyCreator.selector);
        hook.claimCreatorFees(token);
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.OnlyCreator.selector);
        launcher.setCreator(token, creator);
    }

    function test_RevertWhen_TeamIsNotValid() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        Payee[] memory eight = new Payee[](8);
        for (uint256 i; i < 8; ++i) {
            eight[i] = Payee({wallet: address(uint160(0x1000 + i)), bps: 100});
        }
        vm.startPrank(creator);
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, eight);
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, _one(address(0), 100));
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, _one(bob, 0));
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, _one(creator, 100)); // the lead is not a seat
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, _team(bob, 100, bob, 100));
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        launcher.launch(p, _team(bob, 6_000, carol, 4_001));
        vm.stopPrank();

        // Seven wallets sharing the whole fee is the widest team.
        Payee[] memory seven = new Payee[](7);
        for (uint256 i; i < 7; ++i) {
            seven[i] = Payee({wallet: address(uint160(0x1000 + i)), bps: i == 0 ? 4_000 : 1_000});
        }
        address token = _launchTeam(NATIVE, seven);
        assertEq(split.seatsOf(token).length, 7);
    }

    function test_OnlyTheLauncherOpensASplit() public {
        address token = _launchSimple(NATIVE);
        vm.expectRevert(HextraceSplit.NotLauncher.selector);
        split.open(token, creator, _one(bob, 100));
    }

    // ------------------------------------------------------------------ who earns what

    function test_UnacceptedSeatsEarnNothing_TheirPartGoesToTheLead() public {
        address token = _coin();
        _buy(token);
        assertEq(split.claimable(token, creator), FEE);
        assertEq(split.claimable(token, bob), 0);
        assertEq(split.sync(token), FEE);
        assertEq(split.owed(token, creator), FEE);
        assertEq(address(split).balance, FEE);
        assertEq(hook.creatorFees(token), 0);

        // Bob accepts: from here on 30% is his. What the lead already earned stays the lead's.
        vm.prank(bob);
        split.accept(token);
        assertEq(split.leadBps(token), 7_000);
        _buy(token);
        assertEq(split.claimable(token, bob), FEE * 3 / 10);
        assertEq(split.claimable(token, creator), FEE + FEE * 7 / 10);

        vm.prank(carol);
        split.accept(token);
        _buy(token);
        assertEq(split.claimable(token, bob), FEE * 3 / 10 * 2);
        assertEq(split.claimable(token, carol), FEE * 2 / 10);
        assertEq(split.claimable(token, creator), FEE + FEE * 7 / 10 + FEE * 5 / 10);

        uint256 before = bob.balance;
        vm.prank(bob);
        assertEq(split.claim(token), FEE * 3 / 10 * 2);
        assertEq(bob.balance - before, FEE * 3 / 10 * 2);
        assertEq(split.owed(token, bob), 0);
        // Everything still booked is in the contract.
        assertEq(address(split).balance, split.owed(token, creator) + split.owed(token, carol));
        vm.prank(bob);
        assertEq(split.claim(token), 0);
    }

    function test_AcceptBooksEarlierFeesAtTheOldParts() public {
        address token = _coin();
        _buy(token); // still in the hook when Bob accepts
        vm.prank(bob);
        split.accept(token);
        assertEq(split.owed(token, creator), FEE);
        assertEq(split.owed(token, bob), 0);
    }

    function test_RevertWhen_AcceptingWithoutASeat() public {
        address token = _coin();
        vm.prank(dave);
        vm.expectRevert(HextraceSplit.NotSeated.selector);
        split.accept(token);
        vm.prank(bob);
        split.accept(token);
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.AlreadyAccepted.selector);
        split.accept(token);
        vm.expectRevert(HextraceSplit.NoSplit.selector);
        split.sync(makeAddr("notACoin"));
    }

    function test_UsdcCoin_PaysInUsdc_AndClaimMany() public {
        address a = _launchTeam(address(usdc), _one(bob, 5_000));
        address b = _launchTeam(NATIVE, _one(bob, 2_500));
        vm.startPrank(bob);
        split.accept(a);
        split.accept(b);
        vm.stopPrank();
        _swap(a, alice, true, true, 100 * USDC);
        _buy(b);
        address[] memory both = new address[](2);
        both[0] = a;
        both[1] = b;
        uint256 okbBefore = bob.balance;
        vm.prank(bob);
        assertEq(split.claimMany(both), 2);
        assertEq(usdc.balanceOf(bob), 1.5e6);
        assertEq(bob.balance - okbBefore, FEE / 4);
        vm.prank(creator);
        split.claimMany(both);
        assertEq(usdc.balanceOf(creator), 1.5e6);
        assertEq(usdc.balanceOf(address(split)), 0);
        assertEq(address(split).balance, 0);
    }

    function test_OnlyThePoolManagerSendsOkbIn() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok,) = address(split).call{value: 1}("");
        assertFalse(ok);
    }

    // ------------------------------------------------------------------ changing the parts

    function test_LeadAloneFixesAListNobodyAccepted() public {
        address token = _coin();
        // A typo in the team: nobody accepted yet, so the lead replaces the list in one transaction.
        vm.prank(creator);
        split.propose(token, _one(dave, 4_000));
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        assertEq(seats.length, 1);
        assertEq(seats[0].wallet, dave);
        assertEq(split.proposalOf(token), bytes32(0));
        // The wallets of the old list have no seat any more.
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.NotSeated.selector);
        split.accept(token);
    }

    function test_NewPartsNeedEveryAcceptedWallet() public {
        address token = _coin();
        vm.prank(bob);
        split.accept(token);
        _buy(token); // 30% Bob, 70% lead, booked when the parts change

        Payee[] memory next = _team(bob, 1_000, dave, 5_000);
        vm.prank(creator);
        split.propose(token, next);
        assertEq(split.seatsOf(token).length, 2);
        assertEq(split.seatsOf(token)[0].bps, 3_000); // nothing changed yet

        // Carol never accepted: she has no say. A stranger neither.
        vm.prank(carol);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.approve(token, next);
        vm.prank(dave);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.approve(token, next);
        // Bob must approve exactly what was proposed.
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.WrongProposal.selector);
        split.approve(token, _team(bob, 1_000, dave, 5_001));

        vm.prank(bob);
        split.approve(token, next);
        HextraceSplit.Seat[] memory seats = split.seatsOf(token);
        assertEq(seats[0].wallet, bob);
        assertEq(seats[0].bps, 1_000);
        assertTrue(seats[0].accepted); // Bob stays accepted
        assertEq(seats[1].wallet, dave);
        assertFalse(seats[1].accepted); // Dave still has to accept
        // The fee earned before the change was booked at the old parts.
        assertEq(split.owed(token, bob), FEE * 3 / 10);
        assertEq(split.owed(token, creator), FEE * 7 / 10);

        _buy(token);
        assertEq(split.claimable(token, bob), FEE * 3 / 10 + FEE / 10);
        assertEq(split.claimable(token, dave), 0);
    }

    function test_ASeatCannotBeCutWithoutItsOwnApproval() public {
        address token = _coin();
        vm.prank(bob);
        split.accept(token);
        // The lead tries to drop Bob: it stays a proposal for as long as Bob does not approve.
        vm.prank(creator);
        split.propose(token, _one(carol, 100));
        assertEq(split.seatsOf(token)[0].wallet, bob);
        _buy(token);
        assertEq(split.claimable(token, bob), FEE * 3 / 10);
        // A seat can propose too; the lead's approval is still needed.
        vm.prank(bob);
        split.propose(token, _one(bob, 9_000));
        assertEq(split.seatsOf(token)[0].bps, 3_000);
        // The lead's approval of the older proposal does not count for the new one.
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.WrongProposal.selector);
        split.approve(token, _one(carol, 100));
    }

    function test_AWalletJoiningEndsTheOpenProposal() public {
        address token = _coin();
        vm.prank(bob);
        split.accept(token);
        Payee[] memory next = _one(bob, 9_000);
        vm.prank(bob);
        split.propose(token, next);
        vm.prank(carol);
        split.accept(token);
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.NoProposal.selector);
        split.approve(token, next);
    }

    function test_RevertWhen_ProposingWithoutASplitOrASeat() public {
        address solo = _launchSimple(NATIVE);
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.NoSplit.selector);
        split.propose(solo, _one(bob, 100));
        address token = _coin();
        vm.prank(dave);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.propose(token, _one(bob, 100));
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.BadTeam.selector);
        split.propose(token, _one(creator, 100));
    }

    // ------------------------------------------------------------------ handing over a seat or the lead

    function test_SeatHandOver_HappensOnlyWhenTheNewWalletTakesIt() public {
        address token = _coin();
        vm.prank(bob);
        split.accept(token);
        _buy(token);

        // Carol has not accepted, so she has nothing to hand over.
        vm.prank(carol);
        vm.expectRevert(HextraceSplit.NotSeated.selector);
        split.offerSeat(token, dave);

        vm.prank(bob);
        split.offerSeat(token, dave);
        // Nothing moved yet: Bob keeps earning.
        _buy(token);
        assertEq(split.claimable(token, bob), FEE * 3 / 10 * 2);

        vm.prank(erin);
        vm.expectRevert(HextraceSplit.NoOffer.selector);
        split.takeSeat(token, bob);
        vm.prank(dave);
        split.takeSeat(token, bob);
        assertEq(split.seatsOf(token)[0].wallet, dave);
        assertTrue(split.seatsOf(token)[0].accepted);
        assertEq(split.seatOfferOf(token, bob), address(0));
        // What Bob earned stays Bob's; new fees go to Dave.
        assertEq(split.owed(token, bob), FEE * 3 / 10 * 2);
        _buy(token);
        assertEq(split.claimable(token, dave), FEE * 3 / 10);
        assertEq(split.claimable(token, bob), FEE * 3 / 10 * 2);
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.NotSeated.selector);
        split.offerSeat(token, bob);
    }

    function test_SeatHandOver_OfferCanBeWithdrawn_AndNotToASeatedWallet() public {
        address token = _coin();
        vm.prank(bob);
        split.accept(token);
        vm.startPrank(bob);
        split.offerSeat(token, dave);
        split.offerSeat(token, address(0));
        vm.stopPrank();
        vm.prank(dave);
        vm.expectRevert(HextraceSplit.NoOffer.selector);
        split.takeSeat(token, bob);

        vm.prank(bob);
        split.offerSeat(token, carol); // already has a seat of her own
        vm.prank(carol);
        vm.expectRevert(HextraceSplit.WalletTaken.selector);
        split.takeSeat(token, bob);
        vm.prank(bob);
        split.offerSeat(token, creator); // the lead is not a seat
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.WalletTaken.selector);
        split.takeSeat(token, bob);
    }

    function test_LeadHandOver() public {
        address token = _coin();
        _buy(token);
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.offerLead(token, bob);
        vm.prank(creator);
        split.offerLead(token, dave);
        vm.prank(erin);
        vm.expectRevert(HextraceSplit.NoOffer.selector);
        split.takeLead(token);
        vm.prank(dave);
        split.takeLead(token);
        assertEq(split.leadOf(token), dave);
        assertEq(split.owed(token, creator), FEE); // earned before the hand-over
        _buy(token);
        assertEq(split.claimable(token, dave), FEE);
        // The old lead has no say any more.
        vm.prank(creator);
        vm.expectRevert(HextraceSplit.NotVoter.selector);
        split.propose(token, _one(erin, 100));
        // A seat cannot also become the lead.
        vm.prank(dave);
        split.offerLead(token, bob);
        vm.prank(bob);
        vm.expectRevert(HextraceSplit.WalletTaken.selector);
        split.takeLead(token);
    }

    // ------------------------------------------------------------------ a single creator starts sharing later

    function test_SingleCreatorStartsSharingLater() public {
        address token = _launchSimple(NATIVE);
        _buy(token);
        vm.prank(alice);
        vm.expectRevert(HextraceLauncher.OnlyCreator.selector);
        launcher.shareCreatorFee(token, _one(bob, 5_000));
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.BadSplit.selector);
        launcher.shareCreatorFee(token, _none());

        vm.prank(creator);
        launcher.shareCreatorFee(token, _one(bob, 5_000));
        assertEq(launcher.creatorOf(token), address(split));
        assertEq(split.leadOf(token), creator);
        // What was earned before sharing is the creator's alone.
        uint256 before = creator.balance;
        vm.prank(creator);
        assertEq(split.claim(token), FEE);
        assertEq(creator.balance - before, FEE);

        vm.prank(bob);
        split.accept(token);
        _buy(token);
        assertEq(split.claimable(token, bob), FEE / 2);
        // Sharing cannot be started twice.
        vm.prank(creator);
        vm.expectRevert(HextraceLauncher.OnlyCreator.selector);
        launcher.shareCreatorFee(token, _one(dave, 100));
    }

    function testFuzz_EveryFeeIsBookedExactlyOnce(uint16 a, uint16 b, uint96 buyIn, bool aAccepts, bool bAccepts)
        public
    {
        a = uint16(bound(a, 1, 5_000));
        b = uint16(bound(b, 1, 5_000));
        address token = _launchTeam(NATIVE, _team(bob, a, carol, b));
        if (aAccepts) {
            vm.prank(bob);
            split.accept(token);
        }
        if (bAccepts) {
            vm.prank(carol);
            split.accept(token);
        }
        _swap(token, alice, true, true, bound(uint256(buyIn), 1e9, 30 * OKB));
        uint256 fee = hook.creatorFees(token);
        uint256 total =
            split.claimable(token, creator) + split.claimable(token, bob) + split.claimable(token, carol);
        assertEq(total, fee);
        assertEq(split.sync(token), fee);
        assertEq(address(split).balance, fee);
        assertEq(split.owed(token, creator) + split.owed(token, bob) + split.owed(token, carol), fee);
        if (!aAccepts) assertEq(split.owed(token, bob), 0);
        if (!bAccepts) assertEq(split.owed(token, carol), 0);
    }
}
