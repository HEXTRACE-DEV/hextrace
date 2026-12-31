# For bots, trackers and wallets

Everything here is on X Layer mainnet, chain 196. No key or registration is needed.

## Is this a HEXTRACE coin?

Ask the coin, then ask the launcher. Anyone can write a coin that claims to be from HEXTRACE; only a real one gets a
yes from the launcher.

```solidity
// on the coin
function LAUNCHPAD() view returns (string);        // "HEXTRACE"
function factory() view returns (address);         // 0xEeAe491df8b84C589d0C413bF4A769cE6E8E02ef
function contractURI() view returns (string);      // name, picture, links (ERC-7572)

// on the launcher
function isHextrace(address coin) view returns (bool);
function creatorOf(address coin) view returns (address);
function coinCount() view returns (uint256);
function coins(uint256 index) view returns (address);
```

Coins are EIP-1167 clones of one published contract, `0xff7625bE799BDB08bbF40F1f4978F238438707aB`. Its source is
verified, so the code of every coin can be read there.

## New coins

Follow one event on the launcher, `0xEeAe491df8b84C589d0C413bF4A769cE6E8E02ef`, from block 79980325:

```solidity
event CoinLaunched(
    address indexed token,
    address indexed creator,
    bytes32 indexed poolId,
    address quote,          // zero address = OKB
    uint256 startMcap,
    uint256 firstBuy,
    string name,
    string symbol,
    string metadataURI
);
```

`CoinTerms` in the same transaction carries the fee and how it is divided.

## Trades

The hook, `0x16324Fb8aCcaB4CA92EC34d8B41A1186287020CC`, reports every swap with the fee already worked out:

```solidity
event Swapped(address indexed token, address indexed sender, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 tax);
```

`sender` is the router. The trader is the account that sent the transaction. `quoteAmount` is the pool's side: a buyer paid
`quoteAmount + tax` and a seller received `quoteAmount - tax`.

## The pool

A plain Uniswap v4 pool on the official PoolManager:

| Field | Value |
| --- | --- |
| `currency0`, `currency1` | the coin and its pair asset, sorted by address. OKB is the zero address |
| `fee` | `0` |
| `tickSpacing` | `200` |
| `hooks` | `0x16324Fb8aCcaB4CA92EC34d8B41A1186287020CC` |

Quote through Uniswap's own quoter. It runs the hook, so the answer includes the coin's fee.

## Sending traders and getting paid for it

If a coin has an open affiliate offer, a buy can name who brought the buyer in `hookData`:

```solidity
abi.encode(address affiliate)                               // paid for this one trade
abi.encode(address affiliate, uint8 v, bytes32 r, bytes32 s) // paid for all later trades of this buyer in this coin
```

The second form needs the buyer's own signature (EIP-712, free):

```text
domain  name "HEXTRACE", version "1", chainId 196, verifyingContract the hook
type    AffiliateLink(address coin,address affiliate)
```

Data the hook does not understand is ignored. It never makes a trade fail. Earnings are taken out with `claimReferral`
on the hook, once per pair asset.

Building something on this? Write to [info@hextrace.dev](mailto:info@hextrace.dev).
