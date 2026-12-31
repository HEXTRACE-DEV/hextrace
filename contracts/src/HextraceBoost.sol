// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

interface IHextraceFactory {
    function isHextrace(address token) external view returns (bool);
    function treasury() external view returns (address);
}

/// @title HextraceBoost
/// @notice Paid spotlight on the HEXTRACE website, paid in native OKB straight to the HEXTRACE treasury. It only
///         changes where a coin is shown; it does nothing to the coin, its pool or its price. No refunds.
///
///         - There are three seats, so at most three coins are in the spotlight at once.
///         - A coin sits in one seat at a time. While it has time left, more time for it is added to the line of
///           that same seat, so nobody can fill the spotlight with a single coin.
///         - A coin with no time left gets the seat that frees up first.
///         - The buyer names the latest start they accept. If somebody was faster and the start moved past it, the
///           purchase is refused and nothing is paid.
contract HextraceBoost is Ownable2Step {
    struct Package {
        uint32 duration; // seconds
        uint128 price; // native OKB (wei); 0 = off
    }

    /// @notice The last time bought for a coin.
    struct Stay {
        uint8 seat;
        uint40 from;
        uint40 until;
    }

    uint256 public constant SEATS = 3;

    IHextraceFactory public immutable factory;

    /// @notice What can be bought, e.g. 1 h / 6 h / 24 h.
    Package[3] public packages;
    /// @notice When the line of each seat ends.
    uint40[3] public lineEnds;
    mapping(address token => Stay) public stayOf;

    event SpotlightBought(
        address indexed token,
        address indexed buyer,
        uint256 indexed seat,
        uint256 packageId,
        uint40 from,
        uint40 until,
        uint256 paid
    );
    event PackageSet(uint256 indexed packageId, uint32 duration, uint128 price);

    error NotHextrace(address token);
    error BadPackage(uint256 packageId);
    error BadValue(uint256 sent, uint256 price);
    error StartsLater(uint256 from);
    error PayFailed();

    constructor(IHextraceFactory factory_, address owner_, Package[3] memory list) Ownable(owner_) {
        factory = factory_;
        for (uint256 i; i < list.length; ++i) {
            _setPackage(i, list[i]);
        }
    }

    /// @notice The seat `token` would get and the start of its time if it were bought right now.
    function nextStart(address token) public view returns (uint256 seat, uint256 from) {
        Stay memory s = stayOf[token];
        if (s.until > block.timestamp) {
            seat = s.seat;
        } else {
            for (uint256 i = 1; i < SEATS; ++i) {
                if (lineEnds[i] < lineEnds[seat]) seat = i;
            }
        }
        from = lineEnds[seat];
        if (from < block.timestamp) from = block.timestamp;
    }

    /// @notice Buys `packageId` for `token`; send exactly its price. Refused when it would start after `latestStart`.
    /// @return from When the time starts (now, or when the line of the seat ends).
    /// @return until When it ends.
    function buy(address token, uint256 packageId, uint256 latestStart)
        external
        payable
        returns (uint256 from, uint256 until)
    {
        if (!factory.isHextrace(token)) revert NotHextrace(token);
        if (packageId >= packages.length) revert BadPackage(packageId);
        Package memory p = packages[packageId];
        if (p.price == 0) revert BadPackage(packageId);
        if (msg.value != p.price) revert BadValue(msg.value, p.price);

        uint256 seat;
        (seat, from) = nextStart(token);
        if (from > latestStart) revert StartsLater(from);
        until = from + p.duration;
        lineEnds[seat] = uint40(until);
        stayOf[token] = Stay({seat: uint8(seat), from: uint40(from), until: uint40(until)});
        emit SpotlightBought(token, msg.sender, seat, packageId, uint40(from), uint40(until), msg.value);

        (bool ok,) = factory.treasury().call{value: msg.value}("");
        if (!ok) revert PayFailed();
    }

    /// @notice Changes what a package lasts and costs (price 0 switches it off). Time already bought stays.
    function setPackage(uint256 packageId, uint32 duration, uint128 price) external onlyOwner {
        if (packageId >= packages.length) revert BadPackage(packageId);
        _setPackage(packageId, Package({duration: duration, price: price}));
    }

    function _setPackage(uint256 packageId, Package memory p) internal {
        if (p.price != 0 && p.duration == 0) revert BadPackage(packageId);
        packages[packageId] = p;
        emit PackageSet(packageId, p.duration, p.price);
    }
}
