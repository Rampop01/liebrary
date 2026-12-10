/**
 * The house players of Lie-brary: Ijapa, Aunty Amebo and Uncle Cap.
 *
 *  - Each is an ordinary player with its own wallet. It decrypts only its OWN tiles (user decryption with its
 *    own key) and sees only what the chain publishes: claims, counts, verdicts. No peeking.
 *  - It joins tables it was invited to, plays its turns (claim or LIAR!), and runs the encrypted letter count
 *    and verdict whenever a table needs it, so humans never wait.
 *
 * Run:  npx tsx bot/house.mts      (reads .deployer.env MNEMONIC and web/.env)
 */
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { createInstance, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/node";

const HERE = import.meta.dirname;
for (const f of [`${HERE}/../.deployer.env`, `${HERE}/../web/.env`]) {
  try {
    process.loadEnvFile(f);
  } catch {
    /* optional */
  }
}
const { BAG, BOTS, GAS, MAX_WORD, MIN_WORD, Status, TURN_TIMEOUT, bagCount } = await import("../web/src/config.ts");
const abi = (await import("../web/src/abi.json", { with: { type: "json" } })).default;

const RPC = process.env.VITE_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
const CONTRACT = process.env.VITE_CONTRACT!;
const FROM = Number(process.env.VITE_DEPLOY_BLOCK ?? 0);
if (!CONTRACT || !process.env.MNEMONIC) throw new Error("Need VITE_CONTRACT and MNEMONIC");

const provider = new ethers.JsonRpcProvider(RPC, 11155111, { staticNetwork: true });
const reader = new ethers.Contract(CONTRACT, abi, provider);
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WORDS = readFileSync(`${HERE}/../web/public/common.txt`, "utf8").split("\n").filter(Boolean);

type Me = { name: string; wallet: ethers.HDNodeWallet; game: ethers.Contract; bluff: number; doubt: number; session?: { pk: string; pub: string; sig: string; start: number } };
const house: Me[] = BOTS.map((b, i) => {
  const wallet = ethers.HDNodeWallet.fromPhrase(process.env.MNEMONIC!, undefined, `m/44'/60'/0'/0/${i}`).connect(provider);
  if (wallet.address.toLowerCase() !== b.address.toLowerCase()) throw new Error(`bot ${i} address mismatch`);
  return { name: b.name, wallet, game: new ethers.Contract(CONTRACT, abi, wallet), bluff: b.bluff, doubt: b.doubt };
});
const botBy = (a: string) => house.find((h) => h.wallet.address.toLowerCase() === a.toLowerCase());

let fhe: FhevmInstance;

async function myTiles(me: Me, id: number, seat: number, n: number): Promise<string[]> {
  const hs: string[] = ((await reader.tileHandles(id, seat)) as string[]).map(String).slice(0, n);
  const now = Math.floor(Date.now() / 1000);
  if (!me.session || me.session.start + 86400 < now + 300) {
    const kp = fhe.generateKeypair();
    const eip = fhe.createEIP712(kp.publicKey, [CONTRACT], now, 1);
    const sig = await me.wallet.signTypedData(
      eip.domain as ethers.TypedDataDomain,
      { UserDecryptRequestVerification: [...eip.types.UserDecryptRequestVerification] },
      eip.message as Record<string, unknown>,
    );
    me.session = { pk: kp.privateKey, pub: kp.publicKey, sig, start: now };
  }
  const s = me.session;
  const res = await fhe.userDecrypt(
    hs.map((handle) => ({ handle, contractAddress: CONTRACT })),
    s.pk,
    s.pub,
    s.sig.replace(/^0x/, ""),
    [CONTRACT],
    me.wallet.address,
    s.start,
    1,
  );
  const out: Record<string, number> = {};
  for (const [h, v] of Object.entries(res)) out[h.toLowerCase()] = Number(v);
  return hs.map((h) => BAG[out[h.toLowerCase()]]);
}

// ─────────────── the brain: how likely is a word to be on the table? ───────────────
const choose = (n: number, k: number) => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};
/** P(at least k of n unknown tiles show a letter with probability p) */
function atLeast(n: number, k: number, p: number) {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let below = 0;
  for (let i = 0; i < k; i++) below += choose(n, i) * p ** i * (1 - p) ** (n - i);
  return Math.max(0, 1 - below);
}
function chance(word: string, mine: string[], unknown: number) {
  const need: Record<string, number> = {};
  for (const c of word) need[c] = (need[c] ?? 0) + 1;
  let p = 1;
  let left = unknown;
  for (const [c, k] of Object.entries(need)) {
    const have = mine.filter((x) => x === c).length;
    const miss = k - have;
    p *= atLeast(left, miss, bagCount(c) / BAG.length);
    left = Math.max(0, left - Math.max(0, miss));
  }
  return p;
}

function decide(me: Me, claim: string, mine: string[], total: number): { liar: true } | { word: string; p: number } {
  const unknown = total - mine.length;
  const pClaim = claim ? chance(claim, mine, unknown) : 1;
  const lo = Math.max(MIN_WORD, claim.length + 1);
  const hi = Math.min(MAX_WORD, total, lo + 1);
  const pool = WORDS.filter((w) => w.length >= lo && w.length <= hi);
  const sample = pool.sort(() => Math.random() - 0.5).slice(0, 600);
  const scored = sample.map((w) => ({ word: w, p: chance(w, mine, unknown) })).sort((a, b) => b.p - a.p);
  const best = scored[0];
  if (claim && (!best || (pClaim < me.doubt && pClaim < best.p + 0.05))) return { liar: true };
  if (!best) return { liar: true };
  // bluff: sometimes pick a riskier word so nobody can read the bot
  if (Math.random() < me.bluff) {
    const risky = scored.filter((x) => x.p > 0.15 && x.p < best.p).slice(0, 25);
    if (risky.length) return risky[Math.floor(Math.random() * risky.length)];
  }
  const top = scored.slice(0, 6);
  return top[Math.floor(Math.random() * top.length)];
}

// ─────────────── the table loop ───────────────
const tables = new Set<number>();
const did = new Map<string, string>(); // `${id}:${bot}` -> last action key (lagging nodes can serve stale state)
let scanned = FROM - 1;

async function logs(filter: ethers.DeferredTopicFilter, from: number) {
  const latest = await provider.getBlockNumber();
  const out: ethers.EventLog[] = [];
  for (let f = from; f <= latest; f += 45_000) {
    const to = f + 44_999 >= latest ? "latest" : f + 44_999;
    out.push(...((await reader.queryFilter(filter, f, to)) as ethers.EventLog[]));
  }
  return { out, latest };
}

async function scan() {
  const { out, latest } = await logs(reader.filters.TableCreated(), scanned + 1);
  for (const e of out) tables.add(Number(e.args.id));
  scanned = latest - 5;
}

async function act(id: number) {
  const t = await reader.getTable(id);
  const status = Number(t.status);
  const players: string[] = [...t.players];
  if (status === Status.Done) {
    tables.delete(id);
    return;
  }
  const seats = players.map((p) => botBy(p));
  const anyBot = seats.some(Boolean);

  if (status === Status.Lobby) {
    for (const me of house) {
      if (players.length >= Number(t.seats)) break;
      if (players.some((p) => p.toLowerCase() === me.wallet.address.toLowerCase())) continue;
      if (!(await reader.invited(id, me.wallet.address))) continue;
      log(`#${id} ${me.name} sits down`);
      await (await me.game.joinTable(id, { gasLimit: GAS.join })).wait();
      return; // one at a time; state changed
    }
    return;
  }

  // anyone may run the count and the verdict; the house does it for every table
  const helper = seats.find(Boolean) ?? house[0];
  if (status === Status.Checking) {
    const k = `tally:${t.round}:${t.tallied}`;
    if (did.get(`${id}:help`) === k) return;
    // give a human caller's browser a moment to do it first
    const callerIsBot = !!seats[Number(t.caller)];
    if (!callerIsBot && Date.now() / 1000 - Number(t.lastAction) < 6) return;
    await (await helper.game.tally(id, { gasLimit: GAS.tally })).wait();
    did.set(`${id}:help`, k);
    log(`#${id} counted rack ${Number(t.tallied) + 1}/${players.length}`);
    return;
  }
  if (status === Status.Revealing) {
    const k = `resolve:${t.round}`;
    if (did.get(`${id}:help`) === k) return;
    const h = String(await reader.truthHandle(id));
    const r = await fhe.publicDecrypt([h]);
    if (Number((await reader.getTable(id)).status) !== Status.Revealing) return;
    await (await helper.game.resolve(id, r.abiEncodedClearValues, r.decryptionProof, { gasLimit: GAS.resolve })).wait();
    did.set(`${id}:help`, k);
    log(`#${id} verdict: ${t.claim} is ${r.clearValues[h as `0x${string}`] ? "TRUE" : "a LIE"}`);
    return;
  }
  if (status !== Status.Bidding) return;

  const turn = Number(t.turn);
  const me = seats[turn];
  if (!me) {
    // a human stalling: the house enforces the clock at tables it sits at
    if (anyBot && Date.now() / 1000 > Number(t.lastAction) + TURN_TIMEOUT + 5) {
      log(`#${id} timeout for seat ${turn}`);
      await (await seats.find(Boolean)!.game.timeout(id, { gasLimit: GAS.timeout })).wait();
    }
    return;
  }
  const key = `${t.round}:${t.claim}`;
  if (did.get(`${id}:${me.name}`) === key) return;
  const total = (t.tileCount as bigint[]).reduce((a, b) => a + Number(b), 0);
  const mine = await myTiles(me, id, turn, Number(t.tileCount[turn]));
  await sleep(1800 + Math.random() * 2600); // think, so it feels like a person
  const d = decide(me, t.claim, mine, total);
  // re-read: someone (or a timeout) may have moved while we were thinking
  const again = await reader.getTable(id);
  if (Number(again.status) !== Status.Bidding || Number(again.turn) !== turn || again.claim !== t.claim) return;
  // mark only after the move lands: a send lost to a network blip is retried next loop
  if ("liar" in d) {
    log(`#${id} ${me.name} [${mine.join("")}] calls LIAR on ${t.claim}`);
    await (await me.game.callLiar(id, { gasLimit: GAS.liar })).wait();
  } else {
    log(`#${id} ${me.name} [${mine.join("")}] claims ${d.word} (${(d.p * 100).toFixed(0)}%)`);
    await (await me.game.claim(id, d.word.toUpperCase(), { gasLimit: GAS.claim })).wait();
  }
  did.set(`${id}:${me.name}`, key);
}

async function main() {
  fhe = await createInstance({ ...SepoliaConfig, network: RPC });
  log(`house is open on ${CONTRACT}: ${house.map((h) => `${h.name} ${h.wallet.address}`).join(", ")}`);
  for (const me of house) {
    try {
      const p = await reader.players(me.wallet.address);
      if (p.name !== me.name) {
        await (await me.game.register(me.name, ethers.ZeroAddress)).wait();
        log(`registered ${me.name}`);
      }
    } catch (e) {
      log(`register ${me.name} failed:`, (e as Error).message?.slice(0, 160));
    }
  }
  for (;;) {
    try {
      await scan();
      for (const id of [...tables]) {
        try {
          await act(id);
        } catch (e) {
          log(`#${id} error:`, (e as Error).message?.slice(0, 200));
        }
      }
    } catch (e) {
      log("loop error:", (e as Error).message?.slice(0, 200));
    }
    await sleep(2500);
  }
}

main();
