// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {HextraceHook} from "./HextraceHook.sol";
import {AffiliateTerms} from "./interfaces/IHextraceAffiliate.sol";
import {IHextraceSplit, Payee} from "./interfaces/IHextraceSplit.sol";

/// @title HextraceSplit
/// @notice Shares a coin's creator fee between the wallet that launched it (the lead) and up to 7 team wallets.
///         For such a coin this contract is the coin's creator in the launcher: it collects the creator fee from
///         the hook and books each wallet's part, which that wallet takes out whenever it wants.
///
///         What makes a split safe to set up:
///         - A team wallet earns nothing until it has accepted its seat with a transaction of its own. Until
///           then its part goes to the lead, so a mistyped address never swallows fees.
///         - A wallet can hand its own seat to another wallet, and the lead can hand over the lead role. Nobody
///           else can. A hand-over only happens when the new wallet takes it with a transaction of its own; until
///           then nothing changes, so a mistyped address costs nothing here either.
///         - The parts change only when the lead and every accepted wallet approve the same new list. Nobody can
///           be cut out, or cut down, without their own approval.
///         - An affiliate offer comes out of everybody's part. The lead alone can lower or close it at any time;
///           opening one, or changing it in any other way, needs the approval of every accepted wallet too.
/// @dev Fees are booked ("owed") at every sync, at the parts in force at that moment, so a later change never
///      touches what was already earned. Payouts are pull-only: one wallet that cannot receive never blocks the
///      others. The contract holds several quote assets for many coins; per asset its balance always covers the
///      sum of what is owed, because a sync books exactly what arrived.
contract HextraceSplit is IHextraceSplit, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    struct Seat {
        address wallet;
        uint16 bps;
        bool accepted;
    }

    uint256 public constant MAX_SEATS = 7;
    uint256 internal constant BPS = 10_000;

    address public immutable launcher;
    HextraceHook public immutable hook;
    address internal immutable _poolManager;

    mapping(address token => Seat[]) internal _seats;
    /// @notice The wallet that launched the coin (or asked for the split). It receives whatever no accepted seat
    ///         takes. address(0) = this coin has no split here.
    mapping(address token => address) public leadOf;
    /// @notice Booked and not yet paid out, per coin and wallet, in the coin's quote asset.
    mapping(address token => mapping(address wallet => uint256)) public owed;
    /// @notice Hash of the new team list, or of the affiliate terms, waiting for approvals (0 = none). One proposal
    ///         at a time: a new one, or a change of voters, drops the one before it.
    mapping(address token => bytes32) public proposalOf;
    /// @notice Counts the proposals of a coin, so an approval of an older proposal can never count for a new one.
    mapping(address token => uint256) public proposalRound;
    mapping(address token => mapping(uint256 round => mapping(address voter => bool))) public hasApproved;
    /// @notice The wallet an accepted seat has offered its seat to (address(0) = no offer).
    mapping(address token => mapping(address from => address to)) public seatOfferOf;
    /// @notice The wallet the lead has offered the lead role to (address(0) = no offer).
    mapping(address token => address) public leadOfferOf;

    event SplitOpened(address indexed token, address indexed lead, Payee[] team);
    event SeatAccepted(address indexed token, address indexed wallet);
    event SeatOffered(address indexed token, address indexed from, address indexed to);
    event SeatMoved(address indexed token, address indexed from, address indexed to);
    event LeadOffered(address indexed token, address indexed lead, address indexed to);
    event LeadChanged(address indexed token, address indexed previous, address indexed next);
    event Synced(address indexed token, uint256 amount);
    event Credited(address indexed token, address indexed wallet, uint256 amount);
    event Claimed(address indexed token, address indexed wallet, uint256 amount);
    event SplitProposed(address indexed token, uint256 indexed round, address indexed by, Payee[] team);
    event SplitApproved(address indexed token, uint256 indexed round, address indexed by);
    event SplitChanged(address indexed token, uint256 indexed round, Payee[] team);
    event AffiliateProposed(address indexed token, uint256 indexed round, AffiliateTerms terms);
    event ProposalDropped(address indexed token);

    error NotLauncher();
    error NoSplit();
    error AlreadyOpen();
    error BadTeam();
    error NotSeated();
    error AlreadyAccepted();
    error NotVoter();
    error OnlyLead();
    error WalletTaken();
    error ZeroAddress();
    error NoOffer();
    error NoProposal();
    error WrongProposal();
    error PayFailed();
    error OnlyPoolManager();

    constructor(address launcher_, HextraceHook hook_) {
        if (launcher_ == address(0) || address(hook_) == address(0)) revert ZeroAddress();
        launcher = launcher_;
        hook = hook_;
        _poolManager = address(hook_.poolManager());
    }

    /// @dev Native OKB arrives from the PoolManager when the hook pays this contract. Nothing else may send it.
    receive() external payable {
        if (msg.sender != _poolManager) revert OnlyPoolManager();
    }

    // ------------------------------------------------------------------ views

    /// @notice The team seats of a coin (the lead is not a seat).
    function seatsOf(address token) external view returns (Seat[] memory) {
        return _seats[token];
    }

    /// @notice The part of the creator fee the lead receives right now (bps): everything no accepted seat takes.
    function leadBps(address token) public view returns (uint256 bps) {
        Seat[] storage seats = _seats[token];
        bps = BPS;
        for (uint256 i; i < seats.length; ++i) {
            if (seats[i].accepted) bps -= seats[i].bps;
        }
    }

    /// @notice What `wallet` could take out of `token` right now: booked amounts plus its part of the creator
    ///         fee still waiting in the hook.
    function claimable(address token, address wallet) external view returns (uint256 amount) {
        amount = owed[token][wallet];
        uint256 waiting = hook.creatorFees(token);
        if (waiting == 0 || leadOf[token] == address(0)) return amount;
        Seat[] storage seats = _seats[token];
        uint256 taken;
        for (uint256 i; i < seats.length; ++i) {
            if (!seats[i].accepted) continue;
            uint256 part = waiting * seats[i].bps / BPS;
            taken += part;
            if (seats[i].wallet == wallet) amount += part;
        }
        if (leadOf[token] == wallet) amount += waiting - taken;
    }

    // ------------------------------------------------------------------ set-up

    /// @inheritdoc IHextraceSplit
    function open(address token, address lead, Payee[] calldata team) external {
        if (msg.sender != launcher) revert NotLauncher();
        if (leadOf[token] != address(0)) revert AlreadyOpen();
        if (lead == address(0)) revert ZeroAddress();
        leadOf[token] = lead;
        _setSeats(token, lead, team, false);
        emit SplitOpened(token, lead, team);
    }

    /// @notice Accepts the caller's seat in `token`'s team. From now on the seat's part is booked for the caller.
    function accept(address token) external nonReentrant {
        _sync(token);
        Seat[] storage seats = _seats[token];
        for (uint256 i; i < seats.length; ++i) {
            if (seats[i].wallet != msg.sender) continue;
            if (seats[i].accepted) revert AlreadyAccepted();
            seats[i].accepted = true;
            // A wider circle of voters: any open proposal starts again.
            _dropProposal(token);
            emit SeatAccepted(token, msg.sender);
            return;
        }
        revert NotSeated();
    }

    /// @notice Offers the caller's accepted seat to another wallet (address(0) withdraws the offer). The seat
    ///         stays with the caller, and keeps earning for the caller, until `to` takes it.
    function offerSeat(address token, address to) external {
        if (!_isSeated(token, msg.sender, true)) revert NotSeated();
        seatOfferOf[token][msg.sender] = to;
        emit SeatOffered(token, msg.sender, to);
    }

    /// @notice Takes the seat that `from` offered to the caller. What was already booked stays with `from`.
    function takeSeat(address token, address from) external nonReentrant {
        if (seatOfferOf[token][from] != msg.sender) revert NoOffer();
        if (msg.sender == leadOf[token] || _isSeated(token, msg.sender, false)) revert WalletTaken();
        _sync(token);
        Seat[] storage seats = _seats[token];
        for (uint256 i; i < seats.length; ++i) {
            if (seats[i].wallet != from) continue;
            if (!seats[i].accepted) revert NotSeated();
            seats[i].wallet = msg.sender;
            delete seatOfferOf[token][from];
            _dropProposal(token);
            emit SeatMoved(token, from, msg.sender);
            return;
        }
        revert NotSeated();
    }

    /// @notice Offers the lead role of `token` to another wallet (address(0) withdraws the offer). Only the lead.
    function offerLead(address token, address to) external {
        if (msg.sender != leadOf[token]) revert NotVoter();
        leadOfferOf[token] = to;
        emit LeadOffered(token, msg.sender, to);
    }

    /// @notice Takes the lead role that was offered to the caller. What was already booked stays with the old lead.
    function takeLead(address token) external nonReentrant {
        if (leadOfferOf[token] != msg.sender) revert NoOffer();
        if (_isSeated(token, msg.sender, false)) revert WalletTaken();
        _sync(token);
        address previous = leadOf[token];
        leadOf[token] = msg.sender;
        delete leadOfferOf[token];
        _dropProposal(token);
        emit LeadChanged(token, previous, msg.sender);
    }

    /// @dev Whether `who` holds a seat of `token` (with `accepted`: an accepted one).
    function _isSeated(address token, address who, bool accepted) internal view returns (bool) {
        Seat[] storage seats = _seats[token];
        for (uint256 i; i < seats.length; ++i) {
            if (seats[i].wallet == who) return !accepted || seats[i].accepted;
        }
        return false;
    }

    // ------------------------------------------------------------------ changing the parts

    /// @notice Proposes a new team list for `token` (replaces any open proposal) and approves it for the caller.
    ///         Only the lead or an accepted seat. It takes effect once the lead and every accepted seat approved.
    function propose(address token, Payee[] calldata team) external nonReentrant {
        if (!_isVoter(token, msg.sender)) revert NotVoter();
        _check(leadOf[token], team);
        uint256 round = ++proposalRound[token];
        proposalOf[token] = keccak256(abi.encode(team));
        emit SplitProposed(token, round, msg.sender, team);
        _approve(token, round, team);
    }

    /// @notice Approves the open proposal of `token`. `team` must be exactly the proposed list, so a voter always
    ///         approves what they have seen.
    function approve(address token, Payee[] calldata team) external nonReentrant {
        if (!_isVoter(token, msg.sender)) revert NotVoter();
        bytes32 hash = proposalOf[token];
        if (hash == bytes32(0)) revert NoProposal();
        if (hash != keccak256(abi.encode(team))) revert WrongProposal();
        _approve(token, proposalRound[token], team);
    }

    function _approve(address token, uint256 round, Payee[] calldata team) internal {
        if (!_vote(token, round)) return;
        // Everyone approved: book what is waiting at the old parts, then switch.
        _sync(token);
        _setSeats(token, leadOf[token], team, true);
        proposalOf[token] = bytes32(0);
        emit SplitChanged(token, round, team);
    }

    /// @dev Records the caller's approval; true once the lead and every accepted seat approved this round.
    function _vote(address token, uint256 round) internal returns (bool) {
        hasApproved[token][round][msg.sender] = true;
        emit SplitApproved(token, round, msg.sender);
        if (!hasApproved[token][round][leadOf[token]]) return false;
        Seat[] storage seats = _seats[token];
        for (uint256 i; i < seats.length; ++i) {
            if (seats[i].accepted && !hasApproved[token][round][seats[i].wallet]) return false;
        }
        return true;
    }

    // ------------------------------------------------------------------ affiliate offer of a shared coin

    /// @notice Proposes affiliate terms for `token` and approves them for the caller. Only the lead. They open the
    ///         moment every accepted seat approved them too: at once when no seat has been accepted.
    function openAffiliate(address token, AffiliateTerms calldata terms) external nonReentrant {
        _onlyLead(token);
        uint256 round = ++proposalRound[token];
        proposalOf[token] = _affiliateHash(terms);
        emit AffiliateProposed(token, round, terms);
        _approveAffiliate(token, round, terms);
    }

    /// @notice Approves the affiliate terms waiting for `token`; `terms` must be exactly the proposed ones.
    function approveAffiliate(address token, AffiliateTerms calldata terms) external nonReentrant {
        if (!_isVoter(token, msg.sender)) revert NotVoter();
        bytes32 hash = proposalOf[token];
        if (hash == bytes32(0)) revert NoProposal();
        if (hash != _affiliateHash(terms)) revert WrongProposal();
        _approveAffiliate(token, proposalRound[token], terms);
    }

    /// @notice Lowers the running offer at once. Only the lead: it leaves everybody more.
    function lowerAffiliate(address token, uint16 bps) external nonReentrant {
        _onlyLead(token);
        hook.lowerAffiliate(token, bps);
    }

    /// @notice Ends the running offer at once and drops any open proposal, so approvals still on their way cannot
    ///         open a new one behind the lead's back. Only the lead.
    function closeAffiliate(address token) external nonReentrant {
        _onlyLead(token);
        _dropProposal(token);
        hook.closeAffiliate(token);
    }

    /// @notice Drops the open proposal of `token`, whatever it is about. Only the lead.
    function dropProposal(address token) external {
        _onlyLead(token);
        _dropProposal(token);
    }

    function _approveAffiliate(address token, uint256 round, AffiliateTerms calldata terms) internal {
        if (!_vote(token, round)) return;
        proposalOf[token] = bytes32(0);
        hook.openAffiliate(token, terms);
    }

    /// @dev Can never equal the hash of a team list: that one starts with an offset, this one with a text hash.
    function _affiliateHash(AffiliateTerms calldata terms) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("hextrace.affiliate"), terms));
    }

    function _onlyLead(address token) internal view {
        if (leadOf[token] == address(0)) revert NoSplit();
        if (msg.sender != leadOf[token]) revert OnlyLead();
    }

    function _dropProposal(address token) internal {
        if (proposalOf[token] == bytes32(0)) return;
        proposalOf[token] = bytes32(0);
        emit ProposalDropped(token);
    }

    function _isVoter(address token, address who) internal view returns (bool) {
        address lead = leadOf[token];
        if (lead == address(0)) revert NoSplit();
        return who == lead || _isSeated(token, who, true);
    }

    /// @dev 1 to 7 wallets, none empty, none twice, none the lead; every part above zero; together at most 100%.
    function _check(address lead, Payee[] calldata team) internal pure {
        uint256 n = team.length;
        if (n == 0 || n > MAX_SEATS) revert BadTeam();
        uint256 sum;
        for (uint256 i; i < n; ++i) {
            address w = team[i].wallet;
            if (w == address(0) || w == lead || team[i].bps == 0) revert BadTeam();
            for (uint256 j; j < i; ++j) {
                if (team[j].wallet == w) revert BadTeam();
            }
            sum += team[i].bps;
        }
        if (sum > BPS) revert BadTeam();
    }

    /// @dev Replaces the seats. With `keep`, a wallet that had already accepted stays accepted.
    function _setSeats(address token, address lead, Payee[] calldata team, bool keep) internal {
        _check(lead, team);
        Seat[] storage seats = _seats[token];
        uint256 old = seats.length;
        address[] memory was = new address[](keep ? old : 0);
        if (keep) {
            for (uint256 i; i < old; ++i) {
                if (seats[i].accepted) was[i] = seats[i].wallet;
            }
        }
        delete _seats[token];
        for (uint256 i; i < team.length; ++i) {
            bool accepted;
            for (uint256 j; j < was.length; ++j) {
                if (was[j] == team[i].wallet) accepted = true;
            }
            seats.push(Seat({wallet: team[i].wallet, bps: team[i].bps, accepted: accepted}));
        }
    }

    // ------------------------------------------------------------------ money

    /// @notice Collects `token`'s creator fee from the hook and books every wallet's part. Anyone can call it.
    function sync(address token) external nonReentrant returns (uint256 amount) {
        return _sync(token);
    }

    /// @notice Books what is waiting, then pays the caller everything booked for them in `token`.
    function claim(address token) external nonReentrant returns (uint256 amount) {
        _sync(token);
        amount = _payOut(token, msg.sender);
    }

    /// @notice `claim` for several coins in one transaction.
    function claimMany(address[] calldata tokens) external nonReentrant returns (uint256 count) {
        for (uint256 i; i < tokens.length; ++i) {
            _sync(tokens[i]);
            if (_payOut(tokens[i], msg.sender) != 0) ++count;
        }
    }

    function _payOut(address token, address to) internal returns (uint256 amount) {
        amount = owed[token][to];
        if (amount == 0) return 0;
        owed[token][to] = 0;
        address quote = hook.configOf(token).quote;
        if (quote == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert PayFailed();
        } else {
            IERC20(quote).safeTransfer(to, amount);
        }
        emit Claimed(token, to, amount);
    }

    function _sync(address token) internal returns (uint256 amount) {
        address lead = leadOf[token];
        if (lead == address(0)) revert NoSplit();
        if (hook.creatorFees(token) == 0) return 0;
        address quote = hook.configOf(token).quote;
        // Book what really arrived, measured on this contract's own balance.
        uint256 before = _balance(quote);
        hook.claimCreatorFees(token);
        amount = _balance(quote) - before;
        if (amount == 0) return 0;
        emit Synced(token, amount);

        Seat[] storage seats = _seats[token];
        uint256 left = amount;
        for (uint256 i; i < seats.length; ++i) {
            if (!seats[i].accepted) continue;
            uint256 part = amount * seats[i].bps / BPS;
            if (part == 0) continue;
            left -= part;
            owed[token][seats[i].wallet] += part;
            emit Credited(token, seats[i].wallet, part);
        }
        if (left != 0) {
            owed[token][lead] += left;
            emit Credited(token, lead, left);
        }
    }

    function _balance(address quote) internal view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
    }
}
