// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title HextraceTax
/// @notice Trade fee maths. Every HEXTRACE coin has its own fee (0%, or 1% to 3% in half steps, fixed at launch),
///         taken in the quote asset on buys and sells alike. Rounding favours the collected side: the fee rounds up.
library HextraceTax {
    uint256 internal constant BPS = 10_000;

    /// @notice Fee owed on a trade of `amount` quote units at `taxBps`, rounded up.
    function taxOf(uint256 amount, uint256 taxBps) internal pure returns (uint256) {
        return Math.mulDiv(amount, taxBps, BPS, Math.Rounding.Ceil);
    }

    /// @notice Fee on top of a net amount, so that the fee is `taxBps` of (net + fee), rounded up. Used when the
    ///         swap fixes the after-fee side (exact-output sells, exact-output buys).
    function taxOnNet(uint256 net, uint256 taxBps) internal pure returns (uint256) {
        return Math.mulDiv(net, taxBps, BPS - taxBps, Math.Rounding.Ceil);
    }

    /// @notice Splits a fee into platform / holders / burn / referrer / creator. The platform part comes off the
    ///         top; the rest is shared by the coin's own split (holders + burn + referrer, the creator takes the
    ///         remainder). Pass `refBps` 0 when the trade has no referrer: that part then stays with the creator.
    ///         The parts always sum to `tax`, so no dust is ever stranded.
    function split(uint256 tax, uint256 platformBps, uint256 holderBps, uint256 burnBps, uint256 refBps)
        internal
        pure
        returns (uint256 platform, uint256 holders, uint256 burn, uint256 ref, uint256 creator)
    {
        platform = tax * platformBps / BPS;
        uint256 rest = tax - platform;
        holders = rest * holderBps / BPS;
        burn = rest * burnBps / BPS;
        ref = rest * refBps / BPS;
        creator = rest - holders - burn - ref;
    }
}
