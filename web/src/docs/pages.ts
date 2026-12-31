// All pages of the docs, in reading order.
import { XL } from "@/lib/shared/chain";
import { coinImplementation, getDeployment, NETWORK } from "@/lib/server";
import { inside } from "./inside";
import type { DocPage } from "./ui";
import { USE } from "./use";

export function docPages(): DocPage[] {
  const d = getDeployment();
  const coin = coinImplementation();
  return [...USE, ...inside({
    practice: NETWORK === "fork",
    ours: d ? [
      { name: "Launcher", what: "Creates coins; the factory", address: d.launcher },
      { name: "Hook", what: "Fees, affiliate, burn", address: d.hook },
      { name: "Team split", what: "Team wallets", address: d.split },
      ...(coin ? [{ name: "Coin", what: "The code every coin runs", address: coin }] : []),
    ] : [],
    uniswap: [
      { name: "PoolManager", what: "Uniswap v4", address: d?.poolManager ?? XL.poolManager },
      { name: "Universal Router", what: "Trades go through here", address: XL.universalRouter },
      { name: "Quoter", what: "Prices shown on the site", address: XL.quoter },
      { name: "Permit2", what: "Token approvals", address: XL.permit2 },
      ...(d ? [{ name: "USDC", what: "Pair asset", address: d.usdc }] : []),
    ],
  })];
}
