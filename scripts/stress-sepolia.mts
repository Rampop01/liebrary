/** Worst-case LIAR! check on Sepolia: 8 distinct letters, measured gas. Run: npx tsx scripts/stress-sepolia.mts */
import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
for (const f of [".deployer.env", "web/.env"]) { try { process.loadEnvFile(f); } catch {} }
const abi = (await import("../web/src/abi.json", { with: { type: "json" } })).default;
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const p = new ethers.JsonRpcProvider(RPC, 11155111, { staticNetwork: true });
const a = new ethers.Wallet(process.env.PRIVATE_KEY!, p);
const b = ethers.HDNodeWallet.fromPhrase(process.env.MNEMONIC!, undefined, "m/44'/60'/0'/0/2").connect(p);
const g = (w: ethers.Signer) => new ethers.Contract(process.env.VITE_CONTRACT!, abi, w);
const log = (...x: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...x);
const send = async (label: string, tx: Promise<ethers.ContractTransactionResponse>) => {
  const r = await (await tx).wait();
  log(label, "gas", r!.gasUsed.toString());
  return r!;
};
const rc = await send("createTable", g(a).createTable(2, [b.address], { gasLimit: 2_000_000 }));
const id = Number(g(a).interface.parseLog(rc.logs.find((l) => { try { return g(a).interface.parseLog(l)?.name === "TableCreated"; } catch { return false; } })!)!.args.id);
await send(`joinTable #${id} (deals 10 tiles)`, g(b).joinTable(id, { gasLimit: 8_000_000 }));
await new Promise((r) => setTimeout(r, 4000));
let t = await g(a).getTable(id);
// two players: turns alternate, so don't trust a possibly-lagging read after each move
const first = t.players[Number(t.turn)].toLowerCase() === a.address.toLowerCase() ? a : b;
const second = first === a ? b : a;
await send("claim TEA", g(first).claim(id, "TEA", { gasLimit: 800_000 }));
await send("claim TREAT", g(second).claim(id, "TREAT", { gasLimit: 800_000 }));
await send("callLiar (+ counts every rack)", g(first).callLiar(id, { gasLimit: 15_000_000 }));
let tt = await g(a).getTable(id);
log("after LIAR: status", tt.status, "tallied", tt.tallied);
while (Number(tt.status) === 3) {
  await send("tally batch", g(a).tally(id, { gasLimit: 15_000_000 }));
  tt = await g(a).getTable(id);
}
const fhe = await createInstance({ ...SepoliaConfig, network: RPC });
const h = String(await g(a).truthHandle(id));
const r = await fhe.publicDecrypt([h]);
log("truth", r.clearValues[h as `0x${string}`]);
await send("resolve (+ new deal)", g(a).resolve(id, r.abiEncodedClearValues, r.decryptionProof, { gasLimit: 8_000_000 }));
t = await g(a).getTable(id);
log("round", t.round, "lives", t.lives.map(Number), "tiles", t.tileCount.map(Number));
process.exit(0);
