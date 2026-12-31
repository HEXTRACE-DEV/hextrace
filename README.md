<p align="center">
  <a href="https://hextrace.dev"><img src="docs/images/banner.jpg" alt="HEXTRACE. Launch a coin. Trace every fee." width="100%" /></a>
</p>

<p align="center">
  <a href="https://hextrace.dev"><b>hextrace.dev</b></a> &nbsp;|&nbsp;
  <a href="https://hextrace.dev/launch">Launch</a> &nbsp;|&nbsp;
  <a href="https://hextrace.dev/docs">Read the docs</a> &nbsp;|&nbsp;
  <a href="docs/integration.md">For bots and trackers</a> &nbsp;|&nbsp;
  <a href="https://x.com/hextracetech">@hextracetech</a>
</p>

# HEXTRACE

[![Build](https://github.com/HEXTRACE-DEV/hextrace/actions/workflows/build.yml/badge.svg)](https://github.com/HEXTRACE-DEV/hextrace/actions/workflows/build.yml)
[![Deployed code](https://github.com/HEXTRACE-DEV/hextrace/actions/workflows/deployed-code.yml/badge.svg)](https://github.com/HEXTRACE-DEV/hextrace/actions/workflows/deployed-code.yml)
[![X Layer](https://img.shields.io/badge/X%20Layer-196-FFB81C)](https://www.oklink.com/xlayer/address/0xEeAe491df8b84C589d0C413bF4A769cE6E8E02ef)
[![MIT](https://img.shields.io/badge/license-MIT-1d1d20)](LICENSE)

Most launch sites tell you what a coin charges. HEXTRACE also shows where that money went.

Every coin made here has a **fee trail**: how much its trades have paid, which wallets it was for, what has been taken
out, and how many coins the burn part bought back. The hook contract divides the fee during the trade itself, so the
page has nothing to estimate. It reads the split.

![The fee trail of a coin: totals per receiver, the team's seats, the burn, the affiliates and the latest payouts](docs/images/trail.jpg)

<sub>A sample coin on a practice network. Photo credits: <a href="docs/images/CREDITS.md">CREDITS.md</a></sub>

## Follow one trade

Somebody buys for 5 OKB. The coin has a 3% fee, burns a fifth of it, and offers a fifth to whoever brought the buyer.

| Step | OKB |
| --- | ---: |
| The fee of this trade | 0.15 |
| Burn: kept in the contract, then used to buy the coin back | 0.03 |
| Affiliate: the wallet that brought this buyer | 0.03 |
| Creator side: the creator, or a team of up to 7 wallets plus its lead | 0.09 |
| HEXTRACE | 0.00 |

If nobody brought the buyer, the affiliate's 0.03 stays with the creator side. The buyer pays 3% in both cases.

HEXTRACE's own part is 0% today. The launcher can raise it for coins that do not exist yet: 24 hours after a public
announcement on chain, and to 20% of the fee at most. A coin that has launched keeps the figure it launched with.

## Launching

![The launch form, with a live preview of the coin on the right](docs/images/launch.jpg)

One form and one signature. When the transaction lands, the coin exists, its Uniswap v4 pool is open and all
1,000,000,000 coins are in it.

**The creator chooses**

- the fee: none, 1%, 1.5%, 2%, 2.5% or 3%, and how much of it is burned
- the asset the coin is priced in: OKB or USDC. The launcher can open more; the form lists the ones that are open
- the team, and an affiliate offer of 5% to 80% of the fee that can end by itself after a time or at a market cap
- a slow start: for 2 minutes, no transaction can buy more than 1% of the supply
- a first buy inside the launch transaction, without a fee: up to 1 OKB, or 85 USDC

**Nobody can**

- mint more coins, freeze a wallet or put a fee on transfers. The coin has no owner
- take the pool's liquidity out. The launcher holds the position and has no function for it
- raise a coin's fee, or add one to a coin that launched without it
- stop trading. HEXTRACE can pause new launches, and that is all it can pause

Coins open at a market cap of 35 OKB or 3,000 USDC and stay in the pool they start in.

## On the site

![The coins page with sample coins, the busiest coin of the day and the latest posts](docs/images/board.jpg)

- **Coins**: what is being traded, with the split of every coin's fee on its card
- **Swap**: pay for a coin here with something you hold on another EVM network
- **Shout**: signed posts by people who hold the coin. A buy from a post counts for its writer, like a link does
- **Leaderboard**: traders, creators, affiliates and coins, counted from trades
- **Earnings**: everything one wallet has made here, and the button to take it out

## Addresses

X Layer mainnet, chain 196. Source code is public on the explorer or on Sourcify.

| Contract | Address | Source |
| --- | --- | --- |
| Launcher (the factory) | `0xEeAe491df8b84C589d0C413bF4A769cE6E8E02ef` | [Sourcify](https://repo.sourcify.dev/196/0xEeAe491df8b84C589d0C413bF4A769cE6E8E02ef) |
| Hook | `0x16324Fb8aCcaB4CA92EC34d8B41A1186287020CC` | [OKLink](https://www.oklink.com/xlayer/address/0x16324Fb8aCcaB4CA92EC34d8B41A1186287020CC/contract) |
| Team split | `0xc69215bd000B9B73e416D3c36959e990fdc192c9` | [Sourcify](https://repo.sourcify.dev/196/0xc69215bd000B9B73e416D3c36959e990fdc192c9) |
| Boost | `0x90d412a496b8f96138d4cc6141DA17aDE0038283` | [OKLink](https://www.oklink.com/xlayer/address/0x90d412a496b8f96138d4cc6141DA17aDE0038283/contract) |
| Token deployer | `0x9683FA707d1699b251103Ea67A8E9Ef3bc2C22b5` | [OKLink](https://www.oklink.com/xlayer/address/0x9683FA707d1699b251103Ea67A8E9Ef3bc2C22b5/contract) |
| Coin, the code every coin runs | `0xff7625bE799BDB08bbF40F1f4978F238438707aB` | [OKLink](https://www.oklink.com/xlayer/address/0xff7625bE799BDB08bbF40F1f4978F238438707aB/contract) |
| Coin with holder payouts | `0xa5c0551fe806B970E3781655CCBac4Dc488bDA7F` | [OKLink](https://www.oklink.com/xlayer/address/0xa5c0551fe806B970E3781655CCBac4Dc488bDA7F/contract) |

To see for yourself that these addresses run the code in this repository:

```bash
git clone --recurse-submodules https://github.com/HEXTRACE-DEV/hextrace
cd hextrace/contracts
forge build --skip test
node check.mjs
```

`check.mjs` has no dependencies. It downloads the code at each address and compares it, byte by byte, with your build.
The same comparison runs [on GitHub](https://github.com/HEXTRACE-DEV/hextrace/actions/workflows/deployed-code.yml).

## What is in here

| Folder | |
| --- | --- |
| [`contracts/`](contracts/README.md) | Solidity 0.8.26: launcher, hook, team split, boost and the two coin contracts, with Foundry tests |
| [`web/`](web/README.md) | The site: Next.js 16, React 19, viem |
| [`docs/integration.md`](docs/integration.md) | Recognise a HEXTRACE coin, read its events, trade it from your own app |

The services behind the site that index trades and store pictures are not part of this repository.

## Contact

Questions and partnerships: [info@hextrace.dev](mailto:info@hextrace.dev). Found a way to break something? Please read
[SECURITY.md](SECURITY.md) first.

A coin can lose all of its value. Nothing in this repository is financial advice. Code under the [MIT license](LICENSE).
