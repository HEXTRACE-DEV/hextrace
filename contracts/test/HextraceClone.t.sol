// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {HextraceBase} from "./utils/HextraceBase.sol";
import {HextraceLauncher} from "../src/HextraceLauncher.sol";
import {HextraceTokenDeployer} from "../src/HextraceTokenDeployer.sol";
import {HextraceToken} from "../src/HextraceToken.sol";
import {HextraceDividendToken} from "../src/HextraceDividendToken.sol";

/// @notice Every coin is a minimal proxy (EIP-1167) of one published copy. These tests pin down the shape of a
///         coin on chain, the marks it carries, and that nobody can set a coin up a second time or set up a copy
///         of their own.
contract HextraceCloneTest is HextraceBase {
    address stranger = makeAddr("stranger");

    function _dividend() internal returns (HextraceDividendToken) {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.holderBps = 5_000;
        return HextraceDividendToken(_launch(creator, p));
    }

    /// @dev The exact 45 bytes of EIP-1167 around the address of the copy the coin runs.
    function _proxyCode(address implementation) internal pure returns (bytes memory) {
        return abi.encodePacked(
            hex"363d3d373d3d3d363d73", bytes20(implementation), hex"5af43d82803e903d91602b57fd5bf3"
        );
    }

    function test_StandardCoinIsAMinimalProxyOfTheStandardCopy() public {
        HextraceTokenDeployer td = launcher.tokenDeployer();
        address a = _launchSimple(NATIVE);
        address b = _launchSimple(address(usdc));
        assertEq(a.code, _proxyCode(td.standardImplementation()));
        assertEq(a.code.length, 45);
        assertEq(a.code, b.code, "all standard coins have the same code");
        assertTrue(a != b);
    }

    function test_DividendCoinIsAMinimalProxyOfTheDividendCopy() public {
        HextraceTokenDeployer td = launcher.tokenDeployer();
        address a = address(_dividend());
        assertEq(a.code, _proxyCode(td.dividendImplementation()));
        assertTrue(td.dividendImplementation() != td.standardImplementation());
    }

    function test_CoinCarriesItsNameAndTheHextraceMarks() public {
        HextraceToken t = HextraceToken(_launchSimple(NATIVE));
        assertEq(t.name(), "Hextrace Test");
        assertEq(t.symbol(), "OTEST");
        assertEq(t.decimals(), 18);
        assertEq(t.totalSupply(), SUPPLY);
        assertEq(t.metadataURI(), "ipfs://meta");
        assertEq(t.contractURI(), "ipfs://meta");
        assertEq(t.LAUNCHPAD(), "HEXTRACE");
        assertEq(launcher.LAUNCHPAD(), "HEXTRACE");
        assertEq(t.launcher(), address(launcher));
        assertEq(t.factory(), address(launcher));
        assertEq(t.deployer(), address(launcher.tokenDeployer()));
        assertTrue(launcher.isHextrace(address(t)));

        HextraceDividendToken d = _dividend();
        assertEq(d.name(), "Hextrace Test");
        assertEq(d.symbol(), "OTEST");
        assertEq(d.totalSupply(), SUPPLY);
        assertEq(d.contractURI(), "ipfs://meta");
        assertEq(d.LAUNCHPAD(), "HEXTRACE");
        assertEq(d.factory(), address(launcher));
        assertEq(d.hook(), address(hook));
        assertTrue(d.isExcluded(address(launcher)));
        assertTrue(d.isExcluded(address(hook)));
        assertTrue(d.isExcluded(address(manager)));
        assertTrue(d.isExcluded(BURN));
    }

    /// @dev Two coins keep their own names, balances and allowances although they run the same code.
    function test_CoinsDoNotShareState() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 1 * OKB;
        address a = _launch(creator, p);
        p.name = "Second";
        p.symbol = "TWO";
        p.metadataURI = "ipfs://two";
        p.firstBuy = 0;
        address b = _launch(alice, p);
        assertEq(HextraceToken(a).name(), "Hextrace Test");
        assertEq(HextraceToken(b).name(), "Second");
        assertEq(HextraceToken(b).symbol(), "TWO");
        assertEq(HextraceToken(b).metadataURI(), "ipfs://two");
        uint256 got = IERC20(a).balanceOf(creator);
        assertGt(got, 0);
        assertEq(IERC20(b).balanceOf(creator), 0);
        vm.prank(creator);
        IERC20(a).approve(bob, 5);
        assertEq(IERC20(a).allowance(creator, bob), 5);
        assertEq(IERC20(b).allowance(creator, bob), 0);
        vm.prank(creator);
        IERC20(a).transfer(bob, got / 2);
        assertEq(IERC20(a).balanceOf(bob), got / 2);
        assertEq(IERC20(b).balanceOf(bob), 0);
    }

    function test_CoinCannotBeSetUpTwice() public {
        HextraceTokenDeployer td = launcher.tokenDeployer();
        HextraceToken t = HextraceToken(_launchSimple(NATIVE));
        vm.prank(stranger);
        vm.expectRevert(HextraceToken.NotDeployer.selector);
        t.initialize("x", "x", "");
        vm.prank(address(launcher));
        vm.expectRevert(HextraceToken.NotDeployer.selector);
        t.initialize("x", "x", "");
        vm.prank(address(td));
        vm.expectRevert(HextraceToken.AlreadySetUp.selector);
        t.initialize("x", "x", "");

        HextraceDividendToken d = _dividend();
        address[] memory none = new address[](0);
        vm.prank(stranger);
        vm.expectRevert(HextraceDividendToken.NotDeployer.selector);
        d.initialize("x", "x", "", stranger, none);
        vm.prank(address(td));
        vm.expectRevert(HextraceDividendToken.AlreadySetUp.selector);
        d.initialize("x", "x", "", stranger, none);
        assertEq(d.hook(), address(hook));
        assertEq(t.name(), "Hextrace Test");
        assertEq(t.totalSupply(), SUPPLY);
    }

    /// @dev The two published copies stay empty for ever: no name, no supply, and nobody can set them up.
    function test_TheCopiesThemselvesStayEmpty() public {
        HextraceTokenDeployer td = launcher.tokenDeployer();
        HextraceToken s = HextraceToken(td.standardImplementation());
        HextraceDividendToken d = HextraceDividendToken(td.dividendImplementation());
        assertEq(s.totalSupply(), 0);
        assertEq(d.totalSupply(), 0);
        assertEq(s.name(), "");
        assertEq(d.symbol(), "");
        assertEq(s.launcher(), address(launcher));
        assertEq(d.launcher(), address(launcher));
        assertEq(d.hook(), address(0));
        assertFalse(launcher.isHextrace(address(s)));
        assertFalse(launcher.isHextrace(address(d)));
        address[] memory none = new address[](0);
        vm.startPrank(stranger);
        vm.expectRevert(HextraceToken.NotDeployer.selector);
        s.initialize("x", "x", "");
        vm.expectRevert(HextraceDividendToken.NotDeployer.selector);
        d.initialize("x", "x", "", stranger, none);
        vm.stopPrank();
    }

    /// @dev Anyone can deploy a proxy of the published copies, but can never give it a name or a supply, and the
    ///      launcher does not know it.
    function test_AProxyMadeByAStrangerStaysEmpty() public {
        HextraceTokenDeployer td = launcher.tokenDeployer();
        vm.startPrank(stranger);
        HextraceToken fake = HextraceToken(Clones.clone(td.standardImplementation()));
        vm.expectRevert(HextraceToken.NotDeployer.selector);
        fake.initialize("Fake", "FAKE", "");
        HextraceDividendToken fakeD = HextraceDividendToken(Clones.clone(td.dividendImplementation()));
        vm.expectRevert(HextraceDividendToken.NotDeployer.selector);
        fakeD.initialize("Fake", "FAKE", "", stranger, new address[](0));
        vm.stopPrank();
        assertEq(fake.totalSupply(), 0);
        assertEq(fake.name(), "");
        assertEq(fakeD.totalSupply(), 0);
        assertFalse(launcher.isHextrace(address(fake)));
        assertFalse(launcher.isHextrace(address(fakeD)));
    }

    /// @dev A coin has no way to make more supply: the only mint is the one at set-up.
    function test_SupplyNeverChanges() public {
        HextraceLauncher.LaunchParams memory p = _params(NATIVE);
        p.firstBuy = 1 * OKB;
        HextraceToken t = HextraceToken(_launch(creator, p));
        uint256 got = t.balanceOf(creator);
        vm.prank(creator);
        t.transfer(BURN, got);
        assertEq(t.totalSupply(), SUPPLY);
        vm.prank(creator);
        vm.expectRevert();
        t.transfer(address(0), 0);
    }
}
