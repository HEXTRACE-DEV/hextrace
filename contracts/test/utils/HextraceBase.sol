// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolManager} from "v4-core/src/PoolManager.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {MockUSDC} from "../../src/mocks/MockUSDC.sol";
import {HextraceLauncher} from "../../src/HextraceLauncher.sol";
import {HextraceHook} from "../../src/HextraceHook.sol";
import {HextraceSplit} from "../../src/HextraceSplit.sol";
import {AffiliateTerms} from "../../src/interfaces/IHextraceAffiliate.sol";
import {Payee} from "../../src/interfaces/IHextraceSplit.sol";

abstract contract HextraceBase is Test {
    using StateLibrary for IPoolManager;

    uint256 constant OKB = 1e18;
    uint256 constant USDC = 1e6;
    uint256 constant SUPPLY = 1_000_000_000e18;
    address constant NATIVE = address(0);
    address constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    IPoolManager manager;
    MockUSDC usdc;
    HextraceLauncher launcher;
    HextraceHook hook;
    HextraceSplit split;
    PoolSwapTest router;

    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    address keeper = makeAddr("keeper");
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    function setUp() public virtual {
        manager = new PoolManager(address(this));
        usdc = new MockUSDC();
        launcher = new HextraceLauncher(manager, admin, treasury);
        address hookAddr =
            address(uint160(uint256(keccak256("hextrace.hook"))) & ~uint160(Hooks.ALL_HOOK_MASK) | HOOK_FLAGS);
        deployCodeTo("HextraceHook.sol:HextraceHook", abi.encode(manager, address(launcher)), hookAddr);
        hook = HextraceHook(hookAddr);
        split = new HextraceSplit(address(launcher), hook);
        vm.startPrank(admin);
        launcher.initialize(hook, address(split));
        launcher.setPair(NATIVE, uint128(35 * OKB), uint128(1 * OKB));
        launcher.setPair(address(usdc), uint128(3_000 * USDC), uint128(85 * USDC));
        launcher.setKeeper(keeper);
        vm.stopPrank();
        router = new PoolSwapTest(manager);
    }

    function _params(address quote) internal pure returns (HextraceLauncher.LaunchParams memory p) {
        p = HextraceLauncher.LaunchParams({
            name: "Hextrace Test",
            symbol: "OTEST",
            metadataURI: "ipfs://meta",
            quote: quote,
            taxBps: 300,
            maxShareBps: 2_000,
            holderBps: 0,
            burnBps: 0,
            affiliate: AffiliateTerms({bps: 0, duration: 0, mcapTarget: 0}),
            antiSnipe: false,
            firstBuy: 0
        });
    }

    function _launch(address who, HextraceLauncher.LaunchParams memory p) internal returns (address token) {
        uint256 value;
        if (p.quote == NATIVE) {
            value = p.firstBuy;
            vm.deal(who, who.balance + value);
        } else if (p.firstBuy != 0) {
            usdc.mint(who, p.firstBuy);
            vm.prank(who);
            usdc.approve(address(launcher), p.firstBuy);
        }
        vm.prank(who);
        (token,) = launcher.launch{value: value}(p, _none());
    }

    function _none() internal pure returns (Payee[] memory) {
        return new Payee[](0);
    }

    function _launchSimple(address quote) internal returns (address) {
        return _launch(creator, _params(quote));
    }

    function _swap(address token, address who, bool buy, bool exactIn, uint256 amount)
        internal
        returns (uint256 paid, uint256 received)
    {
        return _swapWith(token, who, buy, exactIn, amount, "");
    }

    /// @dev The same swap with `hookData` (a referrer, or anything else a router might send).
    function _swapWith(address token, address who, bool buy, bool exactIn, uint256 amount, bytes memory hookData)
        internal
        returns (uint256 paid, uint256 received)
    {
        PoolKey memory key = hook.poolKeyOf(token);
        HextraceHook.PoolConfig memory c = hook.configOf(token);
        bool zeroForOne = buy == c.quoteIs0;
        uint256 value;
        if (c.quote == NATIVE && buy) {
            value = exactIn ? amount : 1_000_000 * OKB;
            vm.deal(who, who.balance + value);
        } else if (buy) {
            usdc.mint(who, exactIn ? amount : 1_000_000_000 * USDC);
        }
        vm.startPrank(who, who); // a wallet's own transaction: the hook reads tx.origin
        if (c.quote != NATIVE) usdc.approve(address(router), type(uint256).max);
        IERC20(token).approve(address(router), type(uint256).max);
        BalanceDelta d = router.swap{value: value}(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: exactIn ? -int256(amount) : int256(amount),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            hookData
        );
        vm.stopPrank();
        int128 inSide = zeroForOne ? d.amount0() : d.amount1();
        int128 outSide = zeroForOne ? d.amount1() : d.amount0();
        paid = uint256(uint128(-inSide));
        received = uint256(uint128(outSide));
    }

    /// @dev The key behind a `makeAddr(name)` wallet of these tests.
    function _keyOf(address who) internal pure returns (uint256 key) {
        string[13] memory names = [
            "alice",
            "bob",
            "carol",
            "creator",
            "fajar",
            "dewi",
            "mate",
            "relayer",
            "mallory",
            "admin",
            "treasury",
            "keeper",
            "bringer"
        ];
        for (uint256 i; i < names.length; ++i) {
            key = uint256(keccak256(abi.encodePacked(names[i])));
            if (vm.addr(key) == who) return key;
        }
        revert("no key for this wallet");
    }

    /// @dev What a wallet signs to be tied to `by` for `token`: worked out here, not asked from the hook.
    function _linkDigest(address token, address by) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HEXTRACE"),
                keccak256("1"),
                block.chainid,
                address(hook)
            )
        );
        bytes32 link = keccak256(abi.encode(keccak256("AffiliateLink(address coin,address affiliate)"), token, by));
        return keccak256(abi.encodePacked(hex"1901", domain, link));
    }

    /// @dev hookData of a buy through `by`'s link, carrying `signer`'s signature of that link.
    function _link(address token, address signer, address by) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(_keyOf(signer), _linkDigest(token, by));
        return abi.encode(by, v, r, s);
    }

    function _mcap(address token) internal view returns (uint256) {
        PoolKey memory key = hook.poolKeyOf(token);
        (uint160 sqrtP,,,) = manager.getSlot0(PoolId.wrap(keccak256(abi.encode(key))));
        uint256 p = FullMath.mulDiv(uint256(sqrtP), uint256(sqrtP), 1 << 96); // price X96
        bool tokenIs0 = Currency.unwrap(key.currency0) == token;
        return tokenIs0 ? FullMath.mulDiv(SUPPLY, p, 1 << 96) : FullMath.mulDiv(SUPPLY, 1 << 96, p);
    }

    function _claims(address quote) internal view returns (uint256) {
        return manager.balanceOf(address(hook), Currency.wrap(quote).toId());
    }

    function _balance(address quote, address who) internal view returns (uint256) {
        return quote == NATIVE ? who.balance : usdc.balanceOf(who);
    }
}
