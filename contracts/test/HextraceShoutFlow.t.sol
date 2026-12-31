// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {Payee} from "../src/interfaces/IHextraceSplit.sol";

/// @notice The story of scripts/shout-sim.ts on the real contracts: which wallet each buy names is what the web's
///         rules (shared/shout.ts) decide; this test proves where the money then goes, down to the last wei.
contract HextraceShoutFlowTest is HextraceBase {
    address rudi = makeAddr("rudi"); // lead
    address sari = makeAddr("sari"); // team, 40% of the creator side
    address ani = makeAddr("ani"); // holder who posts
    address budi = makeAddr("budi");
    address budi2 = makeAddr("budi2");

    function _coin(uint16 burnBps, uint16 refBps, bool team) internal returns (address token) {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.burnBps = burnBps;
        p.affiliate.bps = refBps;
        Payee[] memory t = new Payee[](team ? 1 : 0);
        if (team) t[0] = Payee({wallet: sari, bps: 4_000});
        vm.prank(rudi);
        (token,) = launcher.launch(p, t);
        if (team) {
            vm.prank(sari);
            split.accept(token);
        }
    }

    function _buy(address token, address who, uint256 amount, address named) internal {
        _swapWith(token, who, true, true, amount, named == address(0) ? bytes("") : abi.encode(named));
    }

    function test_Story_EveryFeeUnitArrives() public {
        address token = _coin(2_000, 2_000, true);
        _buy(token, ani, 0.5e18, address(0)); // 1. direct
        _buy(token, budi, 1e18, ani); // 2. Ani's post
        _buy(token, carol, 1e18, address(0)); // 3. the lead's post: the web names nobody
        _buy(token, carol, 1e18, ani); // 4. Ani's link, then the lead's post
        _buy(token, bob, 1e18, address(0)); // 5. hidden post
        _swap(token, ani, false, true, IERC20(token).balanceOf(ani)); // 6. Ani sells everything
        _buy(token, bob, 1e18, address(0)); // 7. Ani's old post
        _swap(token, budi, false, true, IERC20(token).balanceOf(budi) / 2); // 8. Budi sells half

        uint256 burn = hook.burnReserve(token);
        uint256 side = hook.creatorFees(token);
        uint256 fees = burn + side + hook.referralFees(ani, NATIVE);
        assertEq(_claims(NATIVE), fees); // all of it is really there

        uint256 a0 = ani.balance;
        uint256 r0 = rudi.balance;
        uint256 s0 = sari.balance;
        hook.claimReferral(ani, NATIVE);
        vm.prank(sari);
        split.claim(token);
        vm.prank(rudi);
        split.claim(token);
        uint256 toAni = ani.balance - a0;
        uint256 toRudi = rudi.balance - r0;
        uint256 toSari = sari.balance - s0;
        console2.log("fee total / burn ", fees, burn);
        console2.log("ani / rudi       ", toAni, toRudi);
        console2.log("sari             ", toSari);

        assertEq(toAni, 0.012e18); // two buys of 1 OKB: 20% of 0.03, twice
        assertEq(toSari, side * 4_000 / 10_000);
        assertEq(toRudi, side - toSari);
        assertEq(burn + toAni + toRudi + toSari, fees);
        assertEq(_claims(NATIVE), burn); // only the burn part still waits
        assertEq(address(split).balance, 0);
    }

    /// Why the web never names the lead: the part would come out of what the whole team shares.
    function test_LeadAsReferrer_TakesFromTheTeam() public {
        address a = _coin(2_000, 2_000, true);
        address b = _coin(2_000, 2_000, true);
        _buy(a, alice, 1e18, rudi);
        _buy(b, alice, 1e18, address(0));
        split.sync(a);
        split.sync(b);
        assertEq(split.owed(a, sari), 0.0072e18);
        assertEq(split.owed(b, sari), 0.0096e18);
        assertEq(split.owed(a, rudi) + hook.referralFees(rudi, NATIVE), 0.0168e18);
        assertEq(split.owed(b, rudi), 0.0144e18);
    }

    /// Buying through one's own second wallet never makes money, even at the largest affiliate part.
    function test_OwnSecondWallet_NeverProfits() public {
        uint16[3] memory parts = [uint16(2_000), 5_000, 8_000];
        for (uint256 i; i < 3; ++i) {
            address token = _coin(0, parts[i], false);
            uint256 before = hook.referralFees(budi2, NATIVE);
            _buy(token, budi, 1e18, budi2);
            uint256 back = hook.referralFees(budi2, NATIVE) - before;
            (, uint256 got) = _swap(token, budi, false, true, IERC20(token).balanceOf(budi));
            console2.log("part bps / lost  ", parts[i], 1e18 - got - back);
            assertLt(got + back, 1e18);
        }
    }
}
