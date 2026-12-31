// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {HextraceToken} from "./HextraceToken.sol";
import {HextraceDividendToken} from "./HextraceDividendToken.sol";

/// @title HextraceTokenDeployer
/// @notice Creates the coins of HEXTRACE launches. It deploys one copy of each coin type when it is created; every
///         coin after that is a minimal proxy (EIP-1167) of one of the two, set up in the same call. So a new coin
///         runs code that is already published, and creating it costs little gas. Created by the launcher in its
///         constructor; only that launcher can create coins.
contract HextraceTokenDeployer {
    address public immutable launcher;
    /// @notice The contract every standard coin is a minimal proxy of.
    address public immutable standardImplementation;
    /// @notice The contract every dividend coin is a minimal proxy of.
    address public immutable dividendImplementation;

    error NotLauncher();

    constructor() {
        launcher = msg.sender;
        standardImplementation = address(new HextraceToken(msg.sender));
        dividendImplementation = address(new HextraceDividendToken(msg.sender));
    }

    function deployStandard(string calldata name, string calldata symbol, string calldata uri)
        external
        returns (address token)
    {
        if (msg.sender != launcher) revert NotLauncher();
        token = Clones.clone(standardImplementation);
        HextraceToken(token).initialize(name, symbol, uri);
    }

    function deployDividend(
        string calldata name,
        string calldata symbol,
        string calldata uri,
        address hook,
        address[] calldata excluded
    ) external returns (address token) {
        if (msg.sender != launcher) revert NotLauncher();
        token = Clones.clone(dividendImplementation);
        HextraceDividendToken(token).initialize(name, symbol, uri, hook, excluded);
    }
}
