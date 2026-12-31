// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title HextraceToken
/// @notice A HEXTRACE coin. One billion of them exist from the first moment and go straight into the coin's pool. After
///         that this contract only moves balances: it has no owner, no switch and no fee of its own. What a trade costs
///         is decided by the pool's hook.
/// @dev Coins are EIP-1167 clones, so this one deployment is the code of every coin. `initialize` works once per clone
///      and only for the token deployer, which calls it in the launch transaction. The deployment itself stays empty.
contract HextraceToken is ERC20 {
    /// @notice The launchpad this coin was launched on.
    string public constant LAUNCHPAD = "HEXTRACE";

    /// @notice Total supply, minted once when the coin is set up.
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;

    /// @notice The launcher that receives the whole supply of a new coin.
    address public immutable launcher;
    /// @notice The contract that creates coins. It sets each one up, once, as it creates it.
    address public immutable deployer;

    string internal _coinName;
    string internal _coinSymbol;
    /// @notice Where the picture, text and links given at launch can be read. Fixed.
    string public metadataURI;

    error NotDeployer();
    error AlreadySetUp();

    constructor(address launcher_) ERC20("", "") {
        launcher = launcher_;
        deployer = msg.sender;
    }

    /// @notice Names the coin and mints its whole supply to the launcher. Once, by the deployer, at creation.
    function initialize(string calldata name_, string calldata symbol_, string calldata metadataURI_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (totalSupply() != 0) revert AlreadySetUp();
        _coinName = name_;
        _coinSymbol = symbol_;
        metadataURI = metadataURI_;
        _mint(launcher, TOTAL_SUPPLY);
    }

    function name() public view override returns (string memory) {
        return _coinName;
    }

    function symbol() public view override returns (string memory) {
        return _coinSymbol;
    }

    /// @notice The HEXTRACE launcher, under the name trackers look for. Same address as `launcher`.
    function factory() external view returns (address) {
        return launcher;
    }

    /// @notice The launch metadata under its standard name (ERC-7572). Same text as `metadataURI`.
    function contractURI() external view returns (string memory) {
        return metadataURI;
    }
}
