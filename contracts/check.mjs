// Is the code at the mainnet addresses the code in this folder?
// Run `forge build --skip test` first, then `node check.mjs`. Reads the chain, sends nothing, needs no packages.
import { readFileSync } from "node:fs";

const RPCS = process.env.XLAYER_RPC ? [process.env.XLAYER_RPC] : ["https://rpc.xlayer.tech", "https://xlayer.drpc.org", "https://xlayerrpc.okx.com"];
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const at = read("./deployments/196.json");
const NAMES = {
  launcher: "HextraceLauncher",
  hook: "HextraceHook",
  split: "HextraceSplit",
  boost: "HextraceBoost",
  tokenDeployer: "HextraceTokenDeployer",
  standardImplementation: "HextraceToken",
  dividendImplementation: "HextraceDividendToken",
};

async function codeAt(address) {
  for (let round = 0; round < 3; round++) {
    for (const rpc of RPCS) {
      try {
        const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [address, "latest"] });
        const answer = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(15_000) });
        const { result } = await answer.json();
        if (typeof result === "string") return Buffer.from(result.slice(2), "hex");
      } catch {
        // busy or unreachable: ask the next one
      }
    }
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error("no RPC answered");
}

let different = 0;
for (const [key, name] of Object.entries(NAMES)) {
  const { deployedBytecode } = read(`./out/${name}.sol/${name}.json`);
  const built = Buffer.from(deployedBytecode.object.slice(2), "hex");
  const live = await codeAt(at[key]);
  // Values a constructor fills in (immutables) are zero in the build: leave those places out on both sides.
  for (const { start, length } of Object.values(deployedBytecode.immutableReferences ?? {}).flat()) {
    built.fill(0, start, start + length);
    if (live.length === built.length) live.fill(0, start, start + length);
  }
  const same = built.length > 0 && built.equals(live);
  if (!same) different++;
  console.log(`${same ? "same     " : "DIFFERENT"}  ${name.padEnd(22)} ${at[key]}  ${live.length} bytes`);
}
console.log(different ? `\n${different} of 7 differ` : "\nAll 7 contracts on X Layer run the code in this folder.");
process.exit(different ? 1 : 0);
