/**
 * End-to-end check on Sepolia: PRIVATE_KEY's wallet plays a whole game against two house bots.
 * The house (bot/house.mts) must be running. Run: npx tsx scripts/e2e-sepolia.mts
 */
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
for (const f of [".deployer.env", "web/.env"]) { try { process.loadEnvFile(f); } catch {} }
const { BAG, BOTS, GAS, MIN_WORD, Status } = await import("../web/src/config.ts");
const abi = (await import("../web/src/abi.json", { with: { type: "json" } })).default;
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const p = new ethers.JsonRpcProvider(RPC, 11155111, { staticNetwork: true });
const w = new ethers.Wallet(process.env.PRIVATE_KEY!, p);
const g = new ethers.Contract(process.env.VITE_CONTRACT!, abi, w);
const fhe = await createInstance({ ...SepoliaConfig, network: RPC });
const WORDS = readFileSync("web/public/common.txt", "utf8").split("\n").filter(Boolean);
const log = (...x: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...x);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const t0 = Date.now();
let id = Number(process.env.TABLE ?? 0);
if (!id) {
  const rc = await (await g.createTable(3, BOTS.slice(0, 2).map((b) => b.address), { gasLimit: GAS.create })).wait();
  id = Number(rc.logs.map((l: ethers.Log) => { try { return g.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "TableCreated").args.id);
  log("created table", id);
}
const kp = fhe.generateKeypair();
const start = Math.floor(Date.now() / 1000);
const eip = fhe.createEIP712(kp.publicKey, [g.target as string], start, 1);
const sig = await w.signTypedData(eip.domain as any, { UserDecryptRequestVerification: [...eip.types.UserDecryptRequestVerification] }, eip.message as any);
let lastKey = "";
for (;;) {
  const t = await g.getTable(id);
  const st = Number(t.status);
  if (st === Status.Done) break;
  const seat = (t.players as string[]).findIndex((x) => x.toLowerCase() === w.address.toLowerCase());
  const key = `${t.round}:${t.claim}:${st}`;
  if (st === Status.Bidding && Number(t.turn) === seat && key !== lastKey) {
    lastKey = key;
    const n = Number(t.tileCount[seat]);
    const hs = ((await g.tileHandles(id, seat)) as string[]).map(String).slice(0, n);
    const r = await fhe.userDecrypt(hs.map((handle) => ({ handle, contractAddress: g.target as string })), kp.privateKey, kp.publicKey, sig.replace(/^0x/, ""), [g.target as string], w.address, start, 1);
    const rack = hs.map((h) => BAG[Number((r as any)[h])]).join("");
    const len = Math.max(MIN_WORD, t.claim.length + 1);
    if (t.claim && Math.random() < 0.5) {
      log(`R${t.round} me [${rack}] LIAR on ${t.claim}`);
      await (await g.callLiar(id, { gasLimit: GAS.liar })).wait();
    } else {
      const options = WORDS.filter((x) => x.length === len);
      const word = options[Math.floor(Math.random() * options.length)].toUpperCase();
      log(`R${t.round} me [${rack}] claim ${word}`);
      await (await g.claim(id, word, { gasLimit: GAS.claim })).wait();
    }
  }
  await sleep(3000);
}
const t = await g.getTable(id);
const evs = await g.queryFilter(g.filters.Resolved(id), Number(process.env.VITE_DEPLOY_BLOCK));
for (const e of evs as ethers.EventLog[]) log(`R${e.args.round}: "${e.args.word}" ${e.args.truth ? "TRUE" : "LIE"} -> seat ${e.args.loser} loses a life`);
log(`winner ${t.winner}, lives ${t.lives.map(Number)}, ${Math.round((Date.now() - t0) / 1000)}s`);
process.exit(0);
