import { parseAbi } from "viem";

export const CHAIN_ID = 196;
export const NATIVE = "0x0000000000000000000000000000000000000000" as const;
export const BURN = "0x000000000000000000000000000000000000dEaD" as const;
export const SUPPLY = 1_000_000_000n * 10n ** 18n;

export const XL = {
  poolManager: "0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32",
  universalRouter: "0x1cd182C94fcF42277B80DBB9060F88024809E61E",
  quoter: "0x8928074ca1b241d8ec02815881c1af11e8bc5219",
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  stateView: "0x76fd297e2d437cd7f76d50f01afe6160f86e9990",
  wokb: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
  explorer: "https://www.oklink.com/xlayer",
} as const;

export type Hex = `0x${string}`;

export type Deployment = {
  network: "fork" | "xlayer";
  launcher: Hex;
  hook: Hex;
  split: Hex;
  boost: Hex;
  usdc: Hex;
  poolManager: Hex;
};

export const launcherAbi = parseAbi([
  "function treasury() view returns (address)",
  "struct AffiliateTerms { uint16 bps; uint40 duration; uint128 mcapTarget; }",
  "struct LaunchParams { string name; string symbol; string metadataURI; address quote; uint16 taxBps; uint16 maxShareBps; uint16 holderBps; uint16 burnBps; bool antiSnipe; AffiliateTerms affiliate; uint256 firstBuy; }",
  "struct Payee { address wallet; uint16 bps; }",
  "function launch(LaunchParams p, Payee[] team) payable returns (address token, bytes32 poolId)",
  "function shareCreatorFee(address token, Payee[] team)",
  "function setCreator(address token, address next)",
  "function split() view returns (address)",
  "function pairOf(address quote) view returns (uint128 startMcap, uint128 maxFirstBuy)",
  "function hextraceShare() view returns (uint16 bps, uint16 nextBps, uint40 nextAt)",
  "function launchesPaused() view returns (bool)",
  "function creatorOf(address token) view returns (address)",
  "function keeper() view returns (address)",
  "event CoinLaunched(address indexed token, address indexed creator, bytes32 indexed poolId, address quote, uint256 startMcap, uint256 firstBuy, string name, string symbol, string metadataURI)",
  "error Paused()",
  "error BadName()",
  "error BadSymbol()",
  "error BadURI()",
  "error PairClosed(address quote)",
  "error BadTax(uint16 taxBps)",
  "error BadSplit()",
  "error BadValue()",
  "error FirstBuyTooLarge(uint256 amount, uint256 max)",
  "error FirstBuyNotFilled()",
  "error ShareAboveAccepted(uint16 bps, uint16 accepted)",
  "error OnlyCreator()",
  "error BadTeam()",
]);

export const hookAbi = parseAbi([
  "function claimCreatorFees(address token) returns (uint256)",
  "function claimDividends(address token) returns (uint256)",
  "function buybackAndBurn(address token, uint256 amount, uint256 minOut) returns (uint256)",
  "function creatorFees(address token) view returns (uint256)",
  "function holderReserve(address token) view returns (uint256)",
  "function burnReserve(address token) view returns (uint256)",
  "function referralFees(address referrer, address quote) view returns (uint256)",
  "function claimReferral(address referrer, address quote) returns (uint256)",
  "event Referred(address indexed token, address indexed referrer, uint256 amount)",
  "struct AffiliateTerms { uint16 bps; uint40 duration; uint128 mcapTarget; }",
  "struct Affiliate { uint16 bps; uint40 openedAt; uint40 endsAt; uint160 sqrtTarget; }",
  "function openAffiliate(address token, AffiliateTerms terms)",
  "function lowerAffiliate(address token, uint16 bps)",
  "function closeAffiliate(address token)",
  "function affiliateOf(address token) view returns (Affiliate)",
  "function affiliateBps(address token) view returns (uint256)",
  "function broughtBy(address token, address trader) view returns (address)",
  "event Brought(address indexed token, address indexed trader, address indexed referrer)",
  "error BadAffiliate(uint256 bps, uint256 max)",
  "error AffiliateIsClosed()",
  "error TargetReached()",
  "error SnipeLimit(uint256 bought, uint256 max)",
  "error OnlyCreator()",
  "error NotDividendCoin()",
]);

/** The team split contract: shares a coin's creator fee between the lead and up to 7 team wallets. */
export const splitAbi = parseAbi([
  "struct Payee { address wallet; uint16 bps; }",
  "struct Seat { address wallet; uint16 bps; bool accepted; }",
  "function leadOf(address token) view returns (address)",
  "function seatsOf(address token) view returns (Seat[])",
  "function leadBps(address token) view returns (uint256)",
  "function owed(address token, address wallet) view returns (uint256)",
  "function claimable(address token, address wallet) view returns (uint256)",
  "function proposalOf(address token) view returns (bytes32)",
  "function proposalRound(address token) view returns (uint256)",
  "function hasApproved(address token, uint256 round, address voter) view returns (bool)",
  "function seatOfferOf(address token, address from) view returns (address)",
  "function leadOfferOf(address token) view returns (address)",
  "function accept(address token)",
  "function sync(address token) returns (uint256)",
  "function claim(address token) returns (uint256)",
  "function claimMany(address[] tokens) returns (uint256)",
  "function propose(address token, Payee[] team)",
  "function approve(address token, Payee[] team)",
  "struct AffiliateTerms { uint16 bps; uint40 duration; uint128 mcapTarget; }",
  "function openAffiliate(address token, AffiliateTerms terms)",
  "function approveAffiliate(address token, AffiliateTerms terms)",
  "function lowerAffiliate(address token, uint16 bps)",
  "function closeAffiliate(address token)",
  "function dropProposal(address token)",
  "error OnlyLead()",
  "error BadAffiliate(uint256 bps, uint256 max)",
  "error AffiliateIsClosed()",
  "error TargetReached()",
  "function offerSeat(address token, address to)",
  "function takeSeat(address token, address from)",
  "function offerLead(address token, address to)",
  "function takeLead(address token)",
  "error NoSplit()",
  "error BadTeam()",
  "error NotSeated()",
  "error AlreadyAccepted()",
  "error NotVoter()",
  "error WalletTaken()",
  "error NoOffer()",
  "error NoProposal()",
  "error WrongProposal()",
  "error PayFailed()",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function dividendOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

export const boostAbi = parseAbi([
  "function buy(address token, uint256 packageId, uint256 latestStart) payable returns (uint256 from, uint256 until)",
  "function packages(uint256 packageId) view returns (uint32 duration, uint128 price)",
  "function nextStart(address token) view returns (uint256 seat, uint256 from)",
  "error NotHextrace(address token)",
  "error BadPackage(uint256 packageId)",
  "error BadValue(uint256 sent, uint256 price)",
  "error StartsLater(uint256 from)",
]);

export const permit2Abi = parseAbi([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
]);

export const routerAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);

export const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
  "function quoteExactOutputSingle(QuoteExactSingleParams params) returns (uint256 amountIn, uint256 gasEstimate)",
]);
