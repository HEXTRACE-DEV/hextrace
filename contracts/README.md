# Contracts

Seven contracts on X Layer. Addresses are in [`deployments/196.json`](deployments/196.json).

| File | Its one job |
| --- | --- |
| `HextraceLauncher.sol` | Makes a coin, opens its pool, puts the supply in, and keeps the position. Holds the settings new launches read |
| `HextraceHook.sol` | Takes the fee during a swap and divides it. Keeps affiliate offers, ties and everything that can be claimed |
| `HextraceSplit.sol` | Divides the creator side among a lead and up to 7 wallets. A wallet earns once it accepts its seat |
| `HextraceBoost.sol` | Sells a place on the front page for 1, 6 or 24 hours. The payment goes straight to the treasury |
| `HextraceTokenDeployer.sol` | Holds the two coin contracts and clones them |
| `HextraceToken.sol` | The coin: fixed supply, no owner |
| `HextraceDividendToken.sol` | A coin that also counts what its holders are owed. The site does not offer it |

## Three decisions worth knowing

**The fee is never taken in the coin.** It is taken in OKB or the pair asset, as a claim inside Uniswap's PoolManager.
Collecting fees therefore never sells the coin, and a trade cannot fail because of a transfer.

**Only the keeper runs a buyback.** A creator who could start it might buy right before and sell right after.

**A tie needs a signature.** The hook sees a router, not a person, so it looks up the transaction's sender. That sender must
have signed for the affiliate. Services that send other people's trades never sign, so they cannot be claimed by anyone.

## Build and test

Needs [Foundry](https://getfoundry.sh). The libraries are git submodules.

```bash
git submodule update --init --recursive
forge build
forge test --no-match-path "test/fork/*"
XLAYER_RPC=https://rpc.xlayer.tech forge test --match-path "test/fork/*"   # against the real Uniswap on X Layer
```

The invariant tests trade five coins at random and check after every call that the hook can pay everybody it owes, that
supply stays put and that no coin's terms move.
