// Docs, first half: for people who trade and people who launch. Limits come from the shared code the site itself uses,
// so a number here cannot drift away from what the contracts and the forms do.
import Link from "next/link";
import { XL } from "@/lib/shared/chain";
import { MAX_NAME_BYTES, MAX_SYMBOL_BYTES, MAX_TEAM } from "@/lib/shared/launch";
import { MAX_DESCRIPTION } from "@/lib/shared/profile";
import { MILESTONE_USD, START_USD } from "@/lib/shared/quotes";
import { FeeCalc, PairTable, ShareNow } from "./parts";
import { Cards, Note, Steps, Table, type DocPage } from "./ui";

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

export const USE: DocPage[] = [
  {
    slug: "", group: "Start here", title: "What HEXTRACE is",
    lead: "HEXTRACE is a place on X Layer to launch a coin, trade it, and follow every fee to the wallet that receives it.",
    sections: [
      {
        id: "short", title: "The short version",
        body: <Steps items={[
          ["Somebody launches a coin", "They pick a name, a picture, what the coin is priced in and what each trade pays. One transaction later the coin exists and can be traded."],
          ["Everybody trades from one pool", "The whole supply sits in a Uniswap v4 pool from the first second. There is no pre-sale and no second stage to wait for."],
          ["Each fee is divided on the spot", "Creator, team, burn and the person who brought the trader: the contract books each part inside the same transaction."],
          ["You can check it", "Every coin has a fee trail that shows who earned what and what was taken out, with a link to the transaction."],
        ]} />,
      },
      {
        id: "numbers", title: "The numbers that matter",
        body: (
          <>
            <Table label="Key figures" head={["What", "How it is here"]} rows={[
              ["Supply", "1,000,000,000 of every coin, fixed. Nobody can mint more."],
              ["Opening market cap", <>35 OKB, or about {money(START_USD)} in the coin's own pair</>],
              ["Fee per trade", "None, 1%, 1.5%, 2%, 2.5% or 3%. The creator picks it once and it never changes."],
              ["Cost of a launch", "Only the network fee. HEXTRACE charges nothing to launch."],
              ["Creator's first buy", "Optional, at most 1 OKB (or about the same in another pair)"],
              ["Liquidity", "Locked for good. The contract has no function that takes it out."],
            ]} />
            <ShareNow />
          </>
        ),
      },
      {
        id: "start", title: "Pick your way in",
        body: <Cards items={[
          { href: "/docs/trade", title: "I want to trade", text: "How buying and selling works, and what each line in the trade box means." },
          { href: "/docs/launch", title: "I want to launch", text: "The form part by part, what locks at launch and what you can change later." },
          { href: "/docs/affiliate", title: "I want to earn by sharing", text: "How a link pays you on every trade of the people you bring." },
          { href: "/docs/contracts", title: "I build tools", text: "Addresses, events and the way to recognise a HEXTRACE coin." },
        ]} />,
      },
    ],
  },
  {
    slug: "wallet", group: "Start here", title: "Wallet and network",
    lead: "You need a wallet that knows X Layer and a little OKB for network fees. That is all.",
    sections: [
      {
        id: "connect", title: "Connect a wallet",
        body: (
          <>
            <p>Any wallet that works in your browser will do, for example Rabby, OKX Wallet or MetaMask. Press <b>Connect</b> at the top of the page and choose it from the list. On a phone, open HEXTRACE inside the wallet&apos;s own browser.</p>
            <p>If your wallet is on another network, the site asks it to change to X Layer before the first transaction.</p>
          </>
        ),
      },
      {
        id: "network", title: "Network details",
        body: (
          <>
            <Table label="X Layer network details" head={["Field", "Value"]} rows={[
              ["Network name", "X Layer"],
              ["Chain ID", <code key="id">196</code>],
              ["Currency", "OKB"],
              ["RPC address", <code key="rpc">https://rpc.xlayer.tech</code>],
              ["Explorer", <a key="ex" href={XL.explorer} target="_blank" rel="noreferrer">{XL.explorer.replace("https://", "")}</a>],
            ]} />
            <p>OKB pays the network fee of every transaction. When you press <b>Max</b> on OKB, the site leaves 0.002 OKB in your wallet so you can still pay for the next one.</p>
          </>
        ),
      },
      {
        id: "signing", title: "What your wallet will ask",
        body: (
          <>
            <Table label="Wallet requests" head={["Request", "When", "Cost"]} rows={[
              ["Approve a token", "The first time you sell a coin, or pay with USDC or a stock token", "Network fee"],
              ["Sign a permit", "Lets the trading router use that token for 30 days", "Free"],
              ["Sign an affiliate link", "On your first buy of a coin through somebody's link", "Free"],
              ["Confirm a trade or launch", "Every time", "Network fee, plus what you spend"],
              ["Sign a post", "When you publish or remove a Shout post", "Free"],
            ]} />
            <Note><p>HEXTRACE never asks for a seed phrase or a private key. Nobody who asks you for one is from HEXTRACE.</p></Note>
          </>
        ),
      },
    ],
  },
  {
    slug: "trade", group: "Trading", title: "Buy and sell",
    lead: "Every coin has its own page with a chart, its trades, its fee trail and a box to buy or sell.",
    sections: [
      {
        id: "buy", title: "Make a trade",
        body: <Steps items={[
          ["Open the coin", <>Find it on the <Link href="/">board</Link> or search by name, ticker or contract address.</>],
          ["Type an amount", "The box asks the pool for the real price of exactly that amount and shows what you get."],
          ["Look at the small lines", "The fee, who receives it, and how far your trade moves the price."],
          ["Confirm in your wallet", "The trade is done when X Layer confirms it, usually within seconds."],
        ]} />,
      },
      {
        id: "lines", title: "What the lines mean",
        body: (
          <>
            <Table label="Lines in the trade box" head={["Line", "Meaning"]} rows={[
              ["Fee on this trade", "The coin's own fee. It is already taken off the amount you see under “You get”."],
              ["It goes to", "Who shares that fee on this very trade"],
              ["Price moves by", "How much worse than the current price you trade because of your own size. From 5% on it is highlighted."],
              ["Give up if price slips", "1%, 3%, 5% or 10%; the box starts at 3%. If the price moves further than this before your trade lands, it is cancelled and you keep your money, minus the network fee."],
            ]} />
            <p>A trade that is still waiting after 15 minutes is cancelled as well.</p>
          </>
        ),
      },
      {
        id: "price", title: "Where the price comes from",
        body: <p>From the coin&apos;s own Uniswap v4 pool, and only from there. Buying makes the coin dearer, selling makes it cheaper, and the site has no price of its own. Small pools move fast: the same amount can shift a new coin by a lot and an older one hardly at all.</p>,
      },
      {
        id: "slow", title: "Slow start",
        body: <p>A creator can switch this on at launch. For the first 2 minutes a single transaction can then buy at most 1% of the supply (10,000,000 coins). Sales are never limited. The trade box counts down while it lasts. It makes grabbing a large part in one go harder; it does not stop somebody from buying several times.</p>,
      },
      {
        id: "failed", title: "When a trade does not go through",
        body: <Table label="Trade problems" head={["What you see", "What to do"]} rows={[
          ["Not enough OKB", "Leave a little OKB for the network fee, or lower the amount."],
          ["Above the slow-start limit", "Buy less than 1% of the supply, or wait until the countdown ends."],
          ["The price moved too far", "Try again, or allow a little more slippage if the coin is moving fast."],
          ["The pool cannot fill this amount", "The amount is too large for this pool. Try a smaller one."],
        ]} />,
      },
    ],
  },
  {
    slug: "swap", group: "Trading", title: "Swap from any network",
    lead: "Swap lets you buy a HEXTRACE coin with what you already hold, also when it is on another network.",
    sections: [
      {
        id: "what", title: "What you can pay with",
        body: (
          <>
            <p>ETH, BNB, USDC, OKB and other tokens on the EVM networks our route providers support, for example Ethereum, Base, Arbitrum, Optimism and BNB Chain. Solana is not supported.</p>
            <p>The small mark in the corner of a token&apos;s logo is the network it is on. ETH on Base and ETH on Arbitrum are two different balances.</p>
          </>
        ),
      },
      {
        id: "routes", title: "How your money travels",
        body: (
          <>
            <Table label="Swap routes" head={["You pay with", "What happens", "Trades you confirm"]} rows={[
              ["OKB, or the asset the coin is priced in", "The coin is bought on X Layer straight away", "1"],
              ["A coin on another network", "A bridge partner brings OKB to X Layer and buys the coin for you in the same transaction there", "1"],
              ["Anything else", "Your asset is turned into the coin's pair asset first, then the coin is bought", "2"],
            ]} />
            <p>Tokens such as USDC can need an approval before the first of these. The coin always arrives in your own wallet on X Layer.</p>
          </>
        ),
      },
      {
        id: "back", title: "If something goes wrong on the way",
        body: (
          <ul>
            <li><b>Bridge:</b> if the price moves too far before your money arrives, it is sent back to you on the network you paid from.</li>
            <li><b>Two steps:</b> if the second step does not happen, you hold the pair asset in your own wallet and can buy on the coin&apos;s page.</li>
          </ul>
        ),
      },
      {
        id: "cost", title: "What it costs",
        body: <p>The coin&apos;s own fee, network fees, and what the route or bridge charges. The page shows the route&apos;s cost in dollars before you confirm. Routes come from outside providers (Relay and LI.FI). HEXTRACE adds nothing on top.</p>,
      },
      {
        id: "sell", title: "Selling",
        body: <p>Turn the direction around with the arrow button. Selling into the coin&apos;s own pair asset is one trade. Any other asset takes a second trade that converts what you received.</p>,
      },
    ],
  },
  {
    slug: "launch", group: "Creating", title: "Launch a coin",
    lead: "One form, one transaction. The coin can be traded the moment it lands.",
    sections: [
      {
        id: "form", title: "The form, part by part",
        body: <Steps items={[
          ["The coin", `Name (up to ${MAX_NAME_BYTES} characters, fewer with emoji), ticker (up to ${MAX_SYMBOL_BYTES}), one or two lines about it (up to ${MAX_DESCRIPTION}) and links. The picture can be PNG, JPG, WebP or GIF up to 4 MB. Without one, a hexagon is drawn from the name.`],
          ["Priced in", <>What buyers pay with and what every fee is paid in. See <Link href="/docs/pairs">Pairs</Link>.</>],
          ["Fee per trade", <>None, or 1% to 3% in half steps. See <Link href="/docs/fees">Fees</Link>.</>],
          ["Who gets paid", <>Burn share, an <Link href="/docs/affiliate">affiliate offer</Link>, and up to {MAX_TEAM} <Link href="/docs/team">team wallets</Link>. What is left is yours.</>],
          ["The first minutes", "Your own first buy, and the slow start."],
        ]} />,
      },
      {
        id: "fixed", title: "What locks and what you can change",
        body: (
          <>
            <Table label="Fixed and changeable" head={["Locked at launch, for good", "Yours to change later"]} rows={[
              ["Name, ticker, picture and supply", "The affiliate offer: open, change, close"],
              ["The pair and the pool", "When an offer ends by itself"],
              ["The fee, the burn share and HEXTRACE's part", "When you take your earnings out"],
              ["Whether the coin starts slowly", ""],
            ]} />
            <Note warn><p>A fee cannot be added to a coin that launched without one, and it can never be raised. Take a minute with parts 2, 3 and 4 of the form.</p></Note>
          </>
        ),
      },
      {
        id: "open", title: "The opening price",
        body: (
          <>
            <p>Every coin opens at a market cap of 35 OKB, or about {money(START_USD)} in another pair. You do not pay that amount. It is only the price the pool starts at.</p>
            <p>There is no bonding curve and nothing migrates later. The pool the coin starts in is the pool it stays in. When a coin reaches about {money(MILESTONE_USD)} it gets a gold badge on the site; nothing changes in the contract.</p>
          </>
        ),
      },
      {
        id: "first", title: "Your first buy",
        body: <p>You can buy inside the launch transaction, before anyone else can trade. It is limited to 1 OKB in an OKB pair and pays no fee. At the opening price a full first buy gets about 2.8% of the supply, and everybody can see it on the coin&apos;s page.</p>,
      },
      {
        id: "cost", title: "What a launch costs",
        body: <p>The network fee and your first buy, if you make one. When a first buy is paid in USDC or a stock token, your wallet asks for an approval first.</p>,
      },
    ],
  },
  {
    slug: "pairs", group: "Creating", title: "What a coin is priced in",
    lead: "The pair decides what buyers pay with and what every fee is paid in. It cannot be changed after launch.",
    sections: [
      { id: "list", title: "Open pairs", body: <><p>Read from the launcher contract just now:</p><PairTable /></> },
      {
        id: "choose", title: "How to choose",
        body: (
          <ul>
            <li><b>OKB</b> is what most X Layer wallets already hold, so buying takes the fewest steps. The coin&apos;s dollar value also moves with OKB.</li>
            <li><b>USDC</b> keeps the numbers easy to read: the price of your coin is in dollars.</li>
            <li><b>Stock tokens</b> make your coin move with a share price too, and pay your fees in that stock token.</li>
          </ul>
        ),
      },
      {
        id: "stocks", title: "About stock tokens",
        body: <Note><p>Stock tokens such as NVDA or TSLA here are wrapped tokens issued by an outside company. They follow a share price; they are not shares in your name. Some countries do not allow them. Check whether you may hold one before you launch or buy in such a pair.</p></Note>,
      },
    ],
  },
  {
    slug: "fees", group: "Creating", title: "Fees and where they go",
    lead: "The fee is a percentage of each buy and sell. The contract divides it inside the trade itself, so no one has to be trusted to pay it out.",
    sections: [
      { id: "calc", title: "Try it", body: <><p>Change the numbers and follow the fee of one trade.</p><FeeCalc /></> },
      {
        id: "order", title: "The order of the split",
        body: (
          <>
            <Steps items={[
              ["HEXTRACE's part", "Comes off the fee first. Its size is locked into the coin at launch."],
              ["Burn and affiliate", "Each is a percentage of what is left. The affiliate part is only taken when somebody brought the trader."],
              ["The creator side", "Everything that remains. With team wallets, it is shared between you and them."],
            ]} />
            <p>Traders never pay more than the coin&apos;s fee. An affiliate offer or a team only changes who receives it. Fees are always taken in the pair asset, never in the coin, so collecting them does not sell the coin.</p>
          </>
        ),
      },
      {
        id: "hextrace", title: "HEXTRACE's own part",
        body: (
          <>
            <ShareNow />
            <ul>
              <li>It is locked into a coin when it launches. A coin that is live is never affected by a later change.</li>
              <li>A raise is announced on chain 24 hours before it starts. The launch page shows it as soon as it is announced.</li>
              <li>It can never be more than 20% of a coin&apos;s fee.</li>
              <li>Your launch carries the figure you were shown. If the real one is higher by the time it lands, the launch is refused.</li>
            </ul>
          </>
        ),
      },
      {
        id: "burn", title: "Burn",
        body: (
          <>
            <p>The burn part collects in the contract. HEXTRACE&apos;s keeper, an automatic wallet, looks every 15 minutes. Once at least 0.01 OKB, 1 USDC or about $1 in a stock token has collected, it buys the coin back from the pool and sends it to an address nobody controls. Each buyback is listed in the coin&apos;s fee trail.</p>
            <p>Only the keeper may start a buyback. If creators could, they might buy just before and sell just after their own.</p>
          </>
        ),
      },
    ],
  },
  {
    slug: "team", group: "Creating", title: "Team wallets",
    lead: `Share the creator side with up to ${MAX_TEAM} wallets. Each one takes out its own part, whenever it wants.`,
    sections: [
      {
        id: "how", title: "How a seat works",
        body: <Steps items={[
          ["The creator lists wallets at launch", "Each with its percentage of the creator side. Whatever is not given away stays with the creator, who is called the lead."],
          ["Each wallet accepts its seat", <>On the <Link href="/earnings">Earnings</Link> page, with one transaction. Until then its part goes to the lead, so a mistyped address never swallows money.</>],
          ["Everyone earns from every trade", "The contract keeps a separate count for each wallet. Nobody waits for anybody else to pay them."],
        ]} />,
      },
      {
        id: "changes", title: "Changing the team",
        body: (
          <>
            <p>The parts change only when the lead and every wallet that accepted approve the same new list. Nobody can be removed or cut down without their own approval. A wallet can hand its seat to another wallet, which has to take it with a transaction of its own.</p>
            <p>These changes are functions of the team contract. There is no button for them on the site yet.</p>
          </>
        ),
      },
      {
        id: "offers", title: "Team and affiliate offers",
        body: <p>An affiliate offer is paid from the creator side, so it touches everybody&apos;s part. The lead alone can lower or close one. Opening one, or raising it, needs the approval of every wallet that accepted its seat. The coin&apos;s page shows them the button.</p>,
      },
    ],
  },
];
