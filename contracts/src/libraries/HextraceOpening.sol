// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint96} from "v4-core/src/libraries/FixedPoint96.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";

/// @title HextraceOpening
/// @notice Works out how a HEXTRACE coin opens: the whole supply as one position on one side of the start price.
/// @dev If the coin is currency0 the position is [edge, CEILING] and the pool opens at its lower edge; if the coin
///      is currency1 it is [FLOOR, edge] and the pool opens at its upper edge. Both hold only the coin at the
///      start and behave like x*y=k with a virtual pair reserve equal to the starting market cap. The edge is the
///      start price rounded down to the tick spacing, so a coin opens at most ~2% off the chosen market cap.
library HextraceOpening {
    int24 internal constant SPACING = 200;
    int24 internal constant FLOOR = -887200; // lowest tick that fits the spacing
    int24 internal constant CEILING = 887200; // highest one

    /// @notice One side of a pair, worked out once. Fits one storage slot.
    struct Spot {
        int24 edge;
        uint128 liquidity;
    }

    /// @notice The opening of a coin whose `supply` is worth `mcap` of the pair asset.
    function spot(uint256 mcap, uint256 supply, bool coinIs0) internal pure returns (Spot memory s) {
        int24 tick = TickMath.getTickAtSqrtPrice(_sqrtPrice(mcap, supply, coinIs0));
        s.edge = tick / SPACING * SPACING;
        if (s.edge > tick) s.edge -= SPACING; // division rounds toward zero; the edge rounds down
        s.liquidity = _largest(s.edge, supply, coinIs0);
    }

    /// @notice The range of a position that starts at `edge`.
    function range(int24 edge, bool coinIs0) internal pure returns (int24 lower, int24 upper) {
        return coinIs0 ? (edge, CEILING) : (FLOOR, edge);
    }

    /// @dev Raw price is currency1 per currency0: pair asset per coin, or coins per pair asset. The second grows very
    ///      large for assets with few decimals (0.03 of an 8-decimal asset is 3,000,000 units), so it is scaled in
    ///      two steps there.
    function _sqrtPrice(uint256 mcap, uint256 supply, bool coinIs0) private pure returns (uint160) {
        (uint256 num, uint256 den) = coinIs0 ? (mcap, supply) : (supply, mcap);
        uint256 root = num / den < 1 << 64
            ? Math.sqrt(FullMath.mulDiv(num, 1 << 192, den))
            : Math.sqrt(FullMath.mulDiv(num, 1 << 128, den)) << 32;
        return SafeCast.toUint160(root);
    }

    /// @dev Largest liquidity that needs no more than `supply` coins (the pool rounds what it asks for up).
    function _largest(int24 edge, uint256 supply, bool coinIs0) private pure returns (uint128 liquidity) {
        (int24 lower, int24 upper) = range(edge, coinIs0);
        uint160 a = TickMath.getSqrtPriceAtTick(lower);
        uint160 b = TickMath.getSqrtPriceAtTick(upper);
        uint256 exact =
            FullMath.mulDiv(supply, coinIs0 ? FullMath.mulDiv(a, b, FixedPoint96.Q96) : FixedPoint96.Q96, b - a);
        liquidity = exact > type(uint128).max ? type(uint128).max : uint128(exact);
        while (_coinsFor(a, b, liquidity, coinIs0) > supply) --liquidity;
    }

    function _coinsFor(uint160 a, uint160 b, uint128 liquidity, bool coinIs0) private pure returns (uint256) {
        return coinIs0
            ? SqrtPriceMath.getAmount0Delta(a, b, liquidity, true)
            : SqrtPriceMath.getAmount1Delta(a, b, liquidity, true);
    }
}
