import { mnemonicToAccount } from "viem/accounts";

const WORDS = "test test test test test test test test test test test junk";
/** Plays the bridge on the practice network. It never trades for itself, so like a real bridge's sender it is tied
 *  to no affiliate; anvil gives it no balance, the practice run tops it up from a test wallet. */
export const PRACTICE_FILLER = mnemonicToAccount(WORDS, { addressIndex: 11 });

const NOTES = ["owner of the contracts", "launched coins", "launched coins", "team lead", "keeper", "trader", "trader", "trader", "trader", "trader"];
export const DEV_WALLETS = NOTES.map((note, i) => ({
  id: `dev-${i}`,
  name: `Test wallet ${i}`,
  note: `anvil #${i} · ${note}`,
  account: mnemonicToAccount(WORDS, { addressIndex: i }),
}));
