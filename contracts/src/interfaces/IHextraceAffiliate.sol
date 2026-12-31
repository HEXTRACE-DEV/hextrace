// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice What a creator offers the people who bring traders to a coin, and when the offer stops by itself.
///         Whichever stop comes first ends it; with neither set it runs until the creator closes it.
struct AffiliateTerms {
    /// Part of the trade fee left after the platform share (bps of it).
    uint16 bps;
    /// Seconds the offer runs from the moment it opens (0 = no time limit).
    uint40 duration;
    /// Market cap, in the coin's quote asset, that ends the offer when a trade reaches it (0 = none).
    uint128 mcapTarget;
}
