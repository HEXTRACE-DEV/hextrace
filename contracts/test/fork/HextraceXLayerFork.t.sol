// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {HextraceLauncher} from "../../src/HextraceLauncher.sol";
import {HextraceHook} from "../../src/HextraceHook.sol";
import {HextraceDividendToken} from "../../src/HextraceDividendToken.sol";
import {HextraceSplit} from "../../src/HextraceSplit.sol";
import {AffiliateTerms} from "../../src/interfaces/IHextraceAffiliate.sol";
import {Payee} from "../../src/interfaces/IHextraceSplit.sol";

contract HextraceXLayerForkTest is Test {
    IPoolManager constant PM = IPoolManager(0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32);
    address constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    /// Wrapped NVIDIA stock token and its deepest Uniswap v3 pool (the test takes its tokens from there).
    address constant NVDA = 0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5;
    address constant NVDA_POOL = 0x2a2B11730C2b6d99a58034A869dd810D7300a7b2;
    uint160 constant HOOK_FLAGS = Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG;

    HextraceLauncher launcher;
    HextraceHook hook;
    HextraceSplit split;
    PoolSwapTest router;
    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address mate = makeAddr("mate");
    address bringer = makeAddr("bringer");
    address keeper = makeAddr("keeper");

    function setUp() public {
        string memory rpc = vm.envOr("XLAYER_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 196);
        assertGt(address(PM).code.length, 0, "PoolManager missing");
        assertEq(IERC20Metadata(USDC).decimals(), 6);

        launcher = new HextraceLauncher(PM, admin, treasury);
        address hookAddr =
            address(uint160(uint256(keccak256("hextrace.fork.hook"))) & ~uint160(Hooks.ALL_HOOK_MASK) | HOOK_FLAGS);
        deployCodeTo("HextraceHook.sol:HextraceHook", abi.encode(PM, address(launcher)), hookAddr);
        hook = HextraceHook(hookAddr);
        split = new HextraceSplit(address(launcher), hook);
        vm.startPrank(admin);
        launcher.initialize(hook, address(split));
        launcher.setPair(address(0), 35e18, 1e18);
        launcher.setPair(USDC, 3_000e6, 85e6);
        vm.stopPrank();
        router = new PoolSwapTest(PM);
    }

    function _p(address quote, bool dividend) internal pure returns (HextraceLauncher.LaunchParams memory p) {
        p = HextraceLauncher.LaunchParams({
            name: "Fork Coin",
            symbol: "FORK",
            metadataURI: "ipfs://fork",
            quote: quote,
            taxBps: 200,
            maxShareBps: 0,
            holderBps: dividend ? 6_000 : 0,
            burnBps: 0,
            affiliate: AffiliateTerms({bps: 0, duration: 0, mcapTarget: 0}),
            antiSnipe: true,
            firstBuy: 0
        });
    }

    function test_Fork_NativeOkbLaunchTradeClaim() public {
        HextraceLauncher.LaunchParams memory p = _p(address(0), false);
        p.firstBuy = 1e18;
        vm.deal(creator, 2e18);
        vm.prank(creator);
        (address token,) = launcher.launch{value: 1e18}(p, new Payee[](0));
        assertGt(IERC20(token).balanceOf(creator), 0);

        PoolKey memory key = hook.poolKeyOf(token);
        vm.deal(alice, 1e18);
        vm.prank(alice);
        router.swap{value: 0.3e18}(
            key,
            IPoolManager.SwapParams({
                zeroForOne: true, amountSpecified: -0.3e18, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        assertGt(IERC20(token).balanceOf(alice), 0);
        assertEq(hook.creatorFees(token), 0.006e18); // 2% of 0.3 OKB

        uint256 b0 = creator.balance;
        vm.prank(creator);
        hook.claimCreatorFees(token);
        assertEq(creator.balance - b0, 0.006e18);
    }

    function test_Fork_UsdcDividendCoin() public {
        vm.prank(creator);
        (address token,) = launcher.launch(_p(USDC, true), new Payee[](0));
        PoolKey memory key = hook.poolKeyOf(token);
        bool zeroForOne = Currency.unwrap(key.currency0) == USDC;
        deal(USDC, alice, 1_000e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(router), type(uint256).max);
        IERC20(token).approve(address(router), type(uint256).max);
        for (uint256 i; i < 2; ++i) {
            router.swap(
                key,
                IPoolManager.SwapParams({
                    zeroForOne: zeroForOne,
                    amountSpecified: -20e6,
                    sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                }),
                PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
                ""
            );
        }
        vm.stopPrank();
        uint256 owed = HextraceDividendToken(token).dividendOf(alice);
        assertGt(owed, 0);
        uint256 u0 = IERC20(USDC).balanceOf(alice);
        vm.prank(alice);
        hook.claimDividends(token);
        assertEq(IERC20(USDC).balanceOf(alice) - u0, owed);
    }

    /// A coin whose fee is shared with a team seat, part burned and part paid to whoever brought the buyer.
    function test_Fork_TeamReferralBurn() public {
        vm.prank(admin);
        launcher.setKeeper(keeper);
        HextraceLauncher.LaunchParams memory p = _p(address(0), false);
        p.taxBps = 300;
        p.burnBps = 2_000;
        p.affiliate.bps = 2_000;
        Payee[] memory team = new Payee[](1);
        team[0] = Payee({wallet: mate, bps: 4_000});
        vm.prank(creator);
        (address token,) = launcher.launch(p, team);
        assertEq(launcher.creatorOf(token), address(split));
        vm.prank(mate);
        split.accept(token);

        PoolKey memory key = hook.poolKeyOf(token);
        vm.deal(alice, 1e18);
        vm.prank(alice);
        router.swap{value: 0.2e18}(
            key,
            IPoolManager.SwapParams({
                zeroForOne: true, amountSpecified: -0.2e18, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            abi.encode(bringer)
        );
        // 3% of 0.2 OKB = 0.006: a fifth to burn, a fifth to the bringer, the rest to the creator side
        assertEq(hook.burnReserve(token), 0.0012e18);
        assertEq(hook.referralFees(bringer, address(0)), 0.0012e18);
        assertEq(hook.creatorFees(token), 0.0036e18);

        uint256 m0 = mate.balance;
        uint256 c0 = creator.balance;
        uint256 r0 = bringer.balance;
        vm.prank(mate);
        split.claim(token);
        vm.prank(creator);
        split.claim(token);
        hook.claimReferral(bringer, address(0));
        assertEq(mate.balance - m0, 0.00144e18); // 40% of the creator side
        assertEq(creator.balance - c0, 0.00216e18);
        assertEq(bringer.balance - r0, 0.0012e18);
        assertEq(address(split).balance, 0);

        uint256 burned0 = IERC20(token).balanceOf(launcher.BURN());
        vm.prank(keeper);
        uint256 burned = hook.buybackAndBurn(token, 0.0012e18, 1);
        assertGt(burned, 0);
        assertEq(IERC20(token).balanceOf(launcher.BURN()) - burned0, burned);
        assertEq(hook.burnReserve(token), 0);
    }

    /// The affiliate offer on the real PoolManager: opened after launch for three hours, one person brought, paid on
    /// their buy and their sell, over when the time is.
    function test_Fork_AffiliateForThreeHours() public {
        HextraceLauncher.LaunchParams memory p = _p(address(0), false);
        p.taxBps = 200;
        p.antiSnipe = false;
        vm.prank(creator);
        (address token,) = launcher.launch(p, new Payee[](0));
        vm.prank(creator);
        hook.openAffiliate(token, AffiliateTerms({bps: 5_000, duration: 3 hours, mcapTarget: 350e18}));

        PoolKey memory key = hook.poolKeyOf(token);
        PoolSwapTest.TestSettings memory settings =
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false});
        IPoolManager.SwapParams memory buy = IPoolManager.SwapParams({
            zeroForOne: true, amountSpecified: -0.5e18, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
        });
        vm.deal(alice, 2e18);
        vm.startPrank(alice, alice);
        {
            // the buyer's own signature of the link, for this hook on chain 196
            (uint8 v, bytes32 r, bytes32 s) =
                vm.sign(uint256(keccak256(abi.encodePacked("alice"))), hook.linkDigest(token, bringer));
            // named by somebody else, without it: paid for the trade, not tied
            vm.stopPrank();
            vm.deal(mate, 1e18);
            vm.prank(mate, mate);
            router.swap{value: 0.1e18}(
                key,
                IPoolManager.SwapParams({
                    zeroForOne: true, amountSpecified: -0.1e18, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1
                }),
                settings,
                abi.encode(bringer, v, r, s)
            );
            assertEq(hook.broughtBy(token, mate), address(0));
            assertEq(hook.referralFees(bringer, address(0)), 0.001e18);
            vm.startPrank(alice, alice);
            router.swap{value: 0.5e18}(key, buy, settings, abi.encode(bringer, v, r, s));
        }
        assertEq(hook.broughtBy(token, alice), bringer);
        assertEq(hook.referralFees(bringer, address(0)), 0.006e18);
        assertEq(hook.creatorFees(token), 0.006e18);

        IERC20(token).approve(address(router), type(uint256).max);
        IPoolManager.SwapParams memory sell = IPoolManager.SwapParams({
            zeroForOne: false,
            amountSpecified: -int256(IERC20(token).balanceOf(alice) / 2),
            sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1
        });
        router.swap(key, sell, settings, "");
        uint256 earned = hook.referralFees(bringer, address(0));
        assertGt(earned, 0.005e18);
        assertApproxEqAbs(earned, hook.creatorFees(token), 1);

        vm.warp(block.timestamp + 3 hours);
        router.swap{value: 0.5e18}(key, buy, settings, "");
        vm.stopPrank();
        assertEq(hook.referralFees(bringer, address(0)), earned);
        hook.claimReferral(bringer, address(0));
        assertEq(bringer.balance, earned);
    }

    /// A coin paired with a real stock token: launch with a first buy, a buy through a link, both claims.
    function test_Fork_StockPair() public {
        assertEq(IERC20Metadata(NVDA).decimals(), 18);
        vm.prank(admin);
        launcher.setPair(NVDA, 16e18, 0.45e18);
        vm.startPrank(NVDA_POOL);
        IERC20(NVDA).transfer(creator, 1e18);
        IERC20(NVDA).transfer(alice, 1e18);
        vm.stopPrank();

        HextraceLauncher.LaunchParams memory p = _p(NVDA, false);
        p.affiliate.bps = 2_000;
        p.firstBuy = 0.2e18;
        vm.startPrank(creator);
        IERC20(NVDA).approve(address(launcher), 0.2e18);
        (address token,) = launcher.launch(p, new Payee[](0));
        vm.stopPrank();
        assertGt(IERC20(token).balanceOf(creator), 0);
        assertEq(IERC20(NVDA).balanceOf(creator), 0.8e18);

        PoolKey memory key = hook.poolKeyOf(token);
        bool zeroForOne = Currency.unwrap(key.currency0) == NVDA;
        vm.startPrank(alice);
        IERC20(NVDA).approve(address(router), type(uint256).max);
        router.swap(
            key,
            IPoolManager.SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -0.1e18,
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            abi.encode(bringer)
        );
        vm.stopPrank();
        assertGt(IERC20(token).balanceOf(alice), 0);
        // 2% of 0.1 = 0.002: a fifth to the bringer, the rest to the creator
        assertEq(hook.referralFees(bringer, NVDA), 0.0004e18);
        assertEq(hook.creatorFees(token), 0.0016e18);

        vm.prank(creator);
        hook.claimCreatorFees(token);
        hook.claimReferral(bringer, NVDA);
        assertEq(IERC20(NVDA).balanceOf(creator), 0.8016e18);
        assertEq(IERC20(NVDA).balanceOf(bringer), 0.0004e18);
    }
}
