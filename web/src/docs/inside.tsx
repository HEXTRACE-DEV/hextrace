// Docs, second half: earning, the community pages, the contracts, risks and questions.
import Link from "next/link";
import { Explorer } from "@/components/Shell";
import { Copy } from "@/components/ui";
import { MAX_AFFILIATE_PCT, MIN_AFFILIATE_PCT } from "@/lib/shared/affiliate";
import { MAX_TEAM } from "@/lib/shared/launch";
import { MILESTONE_USD } from "@/lib/shared/quotes";
import { SHOUT_MAX_PER_DAY, SHOUT_MAX_TEXT, SHOUT_MIN_BALANCE } from "@/lib/shared/shout";
import { ShareNow } from "./parts";
import { Asks, Code, Note, Steps, Table, type DocPage } from "./ui";

const HOLD = (SHOUT_MIN_BALANCE / 10n ** 18n).toLocaleString("en-US");

/** One contract in the address table. */
export type Contract = { name: string; what: string; address: string };

const Addresses = ({ rows }: { rows: Contract[] }) => (
  <Table label="Contract addresses" head={["Contract", "Address"]} rows={rows.map((r) => [
    <span className="dx-con" key="n"><b>{r.name}</b><em>{r.what}</em></span>,
    <span className="dx-addr" key="a"><Explorer kind="address" id={r.address}>{r.address}</Explorer><Copy text={r.address} label={`Copy the ${r.name} address`} /></span>,
  ])} />
);

export type Book = { practice: boolean; ours: Contract[]; uniswap: Contract[] };

export const inside = (a: Book): DocPage[] => [
  {
    slug: "affiliate", group: "Earning", title: "Affiliate",
    lead: "Bring somebody to a coin with an open offer and you are paid on every buy and every sell they make in it, for as long as the offer is open.",
    sections: [
      {
        id: "earn", title: "Earn with a link",
        body: <Steps items={[
          ["Find a coin with an open offer", <>The <Link href="/">board</Link> has a filter for them, and the coin&apos;s page says what the offer pays.</>],
          ["Copy your link", "Connect your wallet and press the copy button. Your wallet address is part of the link: that is how the contract knows whom to pay."],
          ["Share it anywhere", "On X, in a group, in a video. The person's browser remembers your link for 30 days."],
          ["They buy, and you are tied together", <>From then on their trades in this coin pay you, also without the link. Take your part out on the <Link href="/earnings">Earnings</Link> page.</>],
        ]} />,
      },
      {
        id: "example", title: "What it pays",
        body: (
          <>
            <p>The offer is a percentage of the <b>fee</b>, not of the trade. Take a coin with a 3% fee and a 40% offer, while HEXTRACE&apos;s part is 0%:</p>
            <Table label="Affiliate example" head={["Somebody you brought", "Fee", "You get"]} rows={[
              ["buys for 10 OKB", "0.3 OKB", <b key="1">0.12 OKB</b>],
              ["sells for 5 OKB", "0.15 OKB", <b key="2">0.06 OKB</b>],
            ]} />
            <p>The trader pays the same fee with or without you. Your part comes out of the creator side.</p>
          </>
        ),
      },
      {
        id: "tie", title: "How the tie works",
        body: (
          <ul>
            <li>It is per coin. Somebody you brought to one coin is not tied to you in another.</li>
            <li>It is made on their first buy through your link, with a free signature from their own wallet. Nobody can be tied without signing.</li>
            <li>The first link wins. Another link or post cannot take the person over later.</li>
            <li>Your own link does nothing for your own trades.</li>
            <li>The creator and accepted team wallets are not paid through links: they already share the fee.</li>
            <li>Without the signature, for example with some smart wallets or a buy from another network, you are paid for that one buy only.</li>
          </ul>
        ),
      },
      {
        id: "creator", title: "For creators: open an offer",
        body: (
          <>
            <p>Open one in the launch form or any time later in the <b>Affiliate</b> card on your coin&apos;s page. You choose:</p>
            <ul>
              <li><b>How much.</b> {MIN_AFFILIATE_PCT}% to {MAX_AFFILIATE_PCT}% of the fee, as far as the burn share leaves room.</li>
              <li><b>When it ends by itself.</b> After a time such as 3 hours or 7 days, at a market cap, whichever comes first, or never.</li>
            </ul>
            <p>You can change or close it whenever you want, and it takes effect at once. What people have earned stays theirs, and the ties are kept for the next time you open an offer. On trades nobody brought, the affiliate part stays with you.</p>
          </>
        ),
      },
      {
        id: "limits", title: "Good to know",
        body: (
          <Note>
            <p>An offer can close at any moment: check the coin&apos;s page before you plan around it. A market-cap stop follows the pool price at that second, so a very large trade can trigger it early. And a trader can always bring themselves with a second wallet. Think of an offer as part of the fee that whoever brings traders gets back.</p>
          </Note>
        ),
      },
    ],
  },
  {
    slug: "earnings", group: "Earning", title: "Taking out earnings",
    lead: "Fees wait in the contract until you collect them. They do not expire, and nobody else can take them.",
    sections: [
      {
        id: "where", title: "Where to find them",
        body: (
          <>
            <p>Open <Link href="/earnings">Earnings</Link> with the wallet that earned them. One page shows everything:</p>
            <Table label="Kinds of earnings" head={["Block", "What it holds", "How you take it out"]} rows={[
              ["From your coins", "The creator side of coins you launched, and your team seats", "Per coin"],
              ["From affiliate", "Trades of the people you brought", "Per asset, for all coins at once"],
              ["Coins you hold", "HEXTRACE coins in this wallet and what they are worth now", "Sell them on the coin's page"],
            ]} />
          </>
        ),
      },
      {
        id: "asset", title: "In which asset",
        body: <p>In the asset each coin is priced in: OKB for OKB pairs, USDC for USDC pairs, the stock token for stock pairs. You pay only the network fee to collect.</p>,
      },
      {
        id: "seat", title: "Team seats",
        body: <p>If somebody put your wallet on a team, an <b>Accept</b> button waits here. Your part starts counting from that moment; earlier fees went to the lead.</p>,
      },
    ],
  },
  {
    slug: "shout", group: "Community", title: "Shout",
    lead: "Short posts about coins, from people with a stake in them. A buy through your post can pay you like a link does.",
    sections: [
      {
        id: "who", title: "Who can post",
        body: (
          <ul>
            <li>Holders of at least 0.01% of the coin&apos;s supply ({HOLD} coins), the creator, and accepted team wallets.</li>
            <li>Up to {SHOUT_MAX_PER_DAY} posts per coin in 24 hours.</li>
            <li>Posting is a free signature. No transaction, no fee.</li>
          </ul>
        ),
      },
      {
        id: "write", title: "What a post holds",
        body: <p>Up to {SHOUT_MAX_TEXT} characters and one link in its own field, so readers always see where it leads. Links inside the text and addresses of other coins are refused.</p>,
      },
      {
        id: "paid", title: "How a post pays",
        body: (
          <>
            <p>Every post has a buy button. If the coin has an open <Link href="/docs/affiliate">affiliate offer</Link>, a buyer who comes through your post counts as brought by you, by the same rules as a link.</p>
            <Table label="When a post pays" head={["Your post pays while", "It does not pay when"]} rows={[
              ["the coin's offer is open", "the offer is closed"],
              [`you still hold ${HOLD} coins`, "you sold below that"],
              ["the post is visible", "you removed it, or it was hidden"],
              ["you are a holder", "you are the creator or on the team"],
            ]} />
          </>
        ),
      },
      {
        id: "rules", title: "Reports",
        body: <p>Anyone can report a post as spam, misleading or harmful. HEXTRACE can hide a post or a coin from this website. That never touches the coin itself: it stays on X Layer and its contracts keep working.</p>,
      },
    ],
  },
  {
    slug: "ranks", group: "Community", title: "Leaderboard and badges",
    lead: "Four lists, counted from trades on X Layer, over 24 hours, 7 days or 30 days.",
    sections: [
      {
        id: "lists", title: "What each list counts",
        body: <Table label="Leaderboard lists" head={["List", "Ranked by"]} rows={[
          ["Traders", "Everything the wallet bought and sold, in dollars"],
          ["Creators", "The creator side of the fee their coins took in"],
          ["Affiliates", "What the trades of the people they brought paid them"],
          ["Coins", "Trading volume of the last 24 hours"],
        ]} />,
      },
      { id: "prize", title: "Is there a prize", body: <p>No. A rank is a rank: nothing is promised for a place. Volume can be made by trading with yourself, so read the lists together with holders and the number of trades.</p> },
      { id: "badge", title: "The gold badge", body: <p>A coin whose market cap has reached about ${MILESTONE_USD.toLocaleString("en-US")} (300 OKB in an OKB pair) carries a gold hexagon from then on, also if the price falls again. It marks a moment and is not a recommendation.</p> },
    ],
  },
  {
    slug: "how-it-works", group: "Under the hood", title: "How it is built",
    lead: "A few small contracts, each with one job, on top of Uniswap v4.",
    sections: [
      {
        id: "pieces", title: "The pieces",
        body: <Table label="The contracts and their jobs" head={["Contract", "Job"]} rows={[
          ["Launcher", "Creates the coin, opens its pool, puts in the whole supply and makes the creator's first buy, all in one transaction"],
          ["Hook", "Sits on every pool: takes the fee of each trade, divides it, and keeps the affiliate offers and ties"],
          ["Team split", `Keeps the separate accounts of a coin's lead and up to ${MAX_TEAM} team wallets`],
          ["Coin", "A plain ERC-20 token with a fixed supply"],
        ]} />,
      },
      {
        id: "coin", title: "The coin itself",
        body: (
          <ul>
            <li>1,000,000,000 coins with 18 decimals, created once.</li>
            <li>No owner, no minting, no pause, no blocked wallets and no fee on transfers between wallets.</li>
            <li>Every coin launched on this site is a small copy (EIP-1167) of one shared coin contract, so they all run the same code.</li>
          </ul>
        ),
      },
      {
        id: "pool", title: "The pool",
        body: <p>The whole supply goes into a single Uniswap v4 position above the opening price. That position belongs to the launcher contract, which has no function to take it out. Uniswap&apos;s own pool fee is 0%; the only fee is the coin&apos;s.</p>,
      },
      {
        id: "power", title: "What HEXTRACE can and cannot do",
        body: (
          <>
            <Table label="HEXTRACE's powers" head={["It can", "It cannot"]} rows={[
              ["Set its own part of the fee for new coins, at most 20%, with 24 hours' notice for a raise", "Change the fee or the split of a coin that is live"],
              ["Open or close a pair for new coins", "Take liquidity out of a pool"],
              ["Pause new launches", "Pause trading or payouts"],
              ["Change which wallet receives its part and which wallet runs the burn", "Touch what creators, teams or affiliates have earned"],
              ["Hide a coin or a post from this website", "Freeze a wallet or move anybody's coins"],
            ]} />
            <ShareNow />
          </>
        ),
      },
    ],
  },
  {
    slug: "contracts", group: "Under the hood", title: "Contracts and integration",
    lead: "Addresses on X Layer (chain ID 196), and what a tracker, wallet or bot needs to read HEXTRACE coins.",
    sections: [
      {
        id: "ours", title: "HEXTRACE contracts",
        body: <>{a.practice && <Note warn><p>This is the practice network. These addresses are only valid here.</p></Note>}<Addresses rows={a.ours} /></>,
      },
      { id: "uniswap", title: "Uniswap and tokens they use", body: <Addresses rows={a.uniswap} /> },
      {
        id: "recognise", title: "Recognise a HEXTRACE coin",
        body: (
          <>
            <p>The coin says which launcher made it, and the launcher confirms it. Check both: a copy can claim the first, only a real one passes the second.</p>
            <Code>{`// on the coin
function LAUNCHPAD() view returns (string)    // "HEXTRACE"
function factory()   view returns (address)   // the launcher
function contractURI() view returns (string)  // name, picture, links

// on the launcher
function isHextrace(address coin) view returns (bool)
function coinCount() view returns (uint256)
function coins(uint256 index) view returns (address)
function creatorOf(address coin) view returns (address)`}</Code>
          </>
        ),
      },
      {
        id: "events", title: "Events worth following",
        body: (
          <>
            <Code>{`// launcher
CoinLaunched(address indexed token, address indexed creator, bytes32 indexed poolId, ...)
CoinTerms(address indexed token, uint16 taxBps, uint16 shareBps, uint16 holderBps, uint16 burnBps, bool antiSnipe)

// hook
Swapped(address indexed token, address indexed sender, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 tax)
BuybackBurned(address indexed token, uint256 quoteSpent, uint256 tokensBurned)
AffiliateOpened(address indexed token, uint16 bps, uint40 endsAt, uint128 mcapTarget)
AffiliateLowered(address indexed token, uint16 bps)
AffiliateClosed(address indexed token, uint8 reason)   // 0 creator, 1 market cap reached`}</Code>
            <p>In <code>Swapped</code>, the sender is the router; the trader is the sender of the transaction. Amounts are the pool side of the trade: a buyer paid <code>quoteAmount + tax</code>, a seller received <code>quoteAmount - tax</code>. An offer that runs out of time ends without an event: compare <code>endsAt</code> with the clock.</p>
          </>
        ),
      },
      {
        id: "trade", title: "Trade from your own app",
        body: (
          <>
            <p>These are ordinary Uniswap v4 pools: any router that supports hooks can trade them. The pool key has fee <code>0</code>, tick spacing <code>200</code> and the HEXTRACE hook. Native OKB is the zero address.</p>
            <p>To pay an affiliate for a buy, put their address in the hook data:</p>
            <Code>{`hookData = abi.encode(address affiliate)`}</Code>
            <p>That pays them for this one trade. To tie the buyer to them for good, add the buyer&apos;s own EIP-712 signature:</p>
            <Code>{`domain   { name: "HEXTRACE", version: "1", chainId: 196, verifyingContract: hook }
type     AffiliateLink(address coin,address affiliate)
hookData = abi.encode(address affiliate, uint8 v, bytes32 r, bytes32 s)`}</Code>
            <p>Hook data the contract does not understand is ignored. It never makes a trade fail.</p>
          </>
        ),
      },
    ],
  },
  {
    slug: "risks", group: "Under the hood", title: "Risks",
    lead: "Read this once before you put money in. It is short.",
    sections: [
      {
        id: "price", title: "The coin",
        body: (
          <ul>
            <li>Anyone can launch a coin here, with any name and picture. HEXTRACE does not check or recommend them.</li>
            <li>Most new coins lose most of their value, many of them all of it. Only use money you can afford to lose.</li>
            <li>Locked liquidity means nobody can remove the pool. It does not mean the price holds: large holders, the creator included, can sell.</li>
            <li>A small pool moves a lot on a small trade. Look at “Price moves by” before you confirm.</li>
          </ul>
        ),
      },
      {
        id: "tech", title: "The technology",
        body: (
          <ul>
            <li>Smart contracts can contain mistakes, and the ones here cannot be replaced once a coin is live.</li>
            <li>A transaction on a blockchain cannot be undone. Check the address and the amount in your wallet, not only on the site.</li>
            <li>Routes and bridges in Swap are run by outside companies. They can be slow, change their price or fail.</li>
            <li>Stock tokens depend on the company that issues them.</li>
          </ul>
        ),
      },
      {
        id: "you", title: "Your side",
        body: (
          <ul>
            <li>Whoever has your seed phrase has your coins. No one can bring them back, HEXTRACE neither.</li>
            <li>Taxes and rules differ by country. You are responsible for yours.</li>
            <li>Nothing on this site is financial advice.</li>
          </ul>
        ),
      },
      {
        id: "check", title: "Four things to look at before you buy",
        body: <Steps items={[
          ["Holders", "Does one wallet own a large part? The coin's page lists the largest ones."],
          ["Fee trail", "What does a trade cost, and who receives it?"],
          ["Address", "Names and pictures can be copied. The contract address cannot."],
          ["Trades", "Many different wallets, or a few going back and forth?"],
        ]} />,
      },
    ],
  },
  {
    slug: "faq", group: "Under the hood", title: "Questions",
    lead: "Short answers to what people ask most.",
    sections: [
      {
        id: "trading", title: "Trading",
        body: <Asks items={[
          ["Can a creator stop me from selling?", <p key="a">No. The coin has no pause, no blocked wallets and no owner. The slow start limits buys only.</p>],
          ["Can the fee go up after I bought?", <p key="a">No. The fee is fixed at launch and no function changes it.</p>],
          ["Why did I get a little less than the price suggested?", <p key="a">The coin&apos;s fee and your own effect on the price. Both are shown in the trade box before you confirm.</p>],
          ["Can I buy a HEXTRACE coin somewhere else?", <p key="a">Yes, in any app that supports Uniswap v4 pools with hooks on X Layer. The coin&apos;s fee is the same everywhere.</p>],
          ["What if this website is offline?", <p key="a">Your coins, the pools and your earnings are on X Layer, not on this site. They can be reached with other tools.</p>],
        ]} />,
      },
      {
        id: "creating", title: "Creating",
        body: <Asks items={[
          ["Does it cost anything to launch?", <p key="a">Only the network fee, and your first buy if you make one.</p>],
          ["Can I add liquidity or take it out?", <p key="a">You do not need to add any: the supply itself is the liquidity. Nobody can take it out, you included.</p>],
          ["Can I change the name or picture later?", <p key="a">No. Both are fixed at launch, so buyers can rely on them.</p>],
          ["Do I have to do something to earn?", <p key="a">No. Your part is counted on every trade. Collect it whenever you want on the <Link href="/earnings">Earnings</Link> page.</p>],
          ["What happens when my coin reaches the milestone?", <p key="a">It gets a gold badge. Nothing moves and nothing changes in the contract.</p>],
        ]} />,
      },
      {
        id: "sharing", title: "Sharing",
        body: <Asks items={[
          ["Do the people I bring pay more?", <p key="a">No. The fee is the same. Your part comes out of the creator side.</p>],
          ["Do I need to hold the coin to share a link?", <p key="a">No, only to write a Shout post.</p>],
          ["The offer closed. Do I lose what I earned?", <p key="a">No. It stays yours until you collect it. New trades stop paying until the creator opens an offer again.</p>],
        ]} />,
      },
    ],
  },
];
