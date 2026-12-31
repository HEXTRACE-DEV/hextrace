// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice One wallet of a coin's team and its part of the creator fee (bps of that fee).
struct Payee {
    address wallet;
    uint16 bps;
}

interface IHextraceSplit {
    /// @notice Starts sharing a coin's creator fee. Only the launcher, which has just made this contract the
    ///         coin's creator. `lead` is the wallet that launched the coin (or asked for the split).
    function open(address token, address lead, Payee[] calldata team) external;
}
