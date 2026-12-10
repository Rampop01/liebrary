import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { Liebrary, Liebrary__factory } from "../types";

const BAG = "AAAEEEEIIIOOOURRSSTTNNLDCMPHBGYF";
const Status = { None: 0, Lobby: 1, Bidding: 2, Checking: 3, Revealing: 4, Done: 5 };

/** Can `word` be spelled from these letters? (reference rule, plain TS) */
function spellable(word: string, letters: string[]) {
  const pool = [...letters];
  for (const ch of word) {
    const i = pool.indexOf(ch);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

describe("Lie-brary", function () {
  let s: HardhatEthersSigner[];
  let game: Liebrary;
  let addr: string;

  before(async function () {
    s = (await ethers.getSigners()).slice(1, 6);
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const factory = (await ethers.getContractFactory("Liebrary")) as Liebrary__factory;
    game = (await factory.deploy()) as Liebrary;
    addr = await game.getAddress();
  });

  async function table(n: number) {
    await (await game.connect(s[0]).createTable(n, [])).wait();
    for (let i = 1; i < n; i++) await (await game.connect(s[i]).joinTable(1)).wait();
  }

  /** What each seat holds (decrypted by each player for themselves). */
  async function hands(): Promise<string[][]> {
    const t = await game.getTable(1);
    const out: string[][] = [];
    for (let seat = 0; seat < t.players.length; seat++) {
      const n = Number(t.tileCount[seat]);
      const hs = (await game.tileHandles(1, seat)).slice(0, n);
      const signer = s.find((x) => x.address === t.players[seat])!;
      const letters: string[] = [];
      for (const h of hs) letters.push(BAG[Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, signer))]);
      out.push(letters);
    }
    return out;
  }

  async function onTurn() {
    const t = await game.getTable(1);
    return s.find((x) => x.address === t.players[Number(t.turn)])!;
  }

  async function check(): Promise<boolean> {
    let guard = 0;
    while (Number((await game.getTable(1)).status) === Status.Checking && guard++ < 10) await (await game.tally(1)).wait();
    expect((await game.getTable(1)).status).to.eq(Status.Revealing);
    const r = await fhevm.publicDecrypt([await game.truthHandle(1)]);
    await (await game.resolve(1, r.abiEncodedClearValues, r.decryptionProof)).wait();
    return Boolean(r.clearValues[await game.truthHandle(1)]);
  }

  it("deals 5 secret tiles each; you can read only your own", async function () {
    await table(3);
    const t = await game.getTable(1);
    expect(t.status).to.eq(Status.Bidding);
    expect(t.tileCount.map(Number)).to.deep.eq([5, 5, 5]);
    const h = await hands();
    h.forEach((x) => expect(x.length).to.eq(5));
    const rival = (await game.tileHandles(1, 1))[0];
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, rival, addr, s[0])).to.be.rejected;
  });

  it("claims must be real-letter words, longer each time, and in turn", async function () {
    await table(2);
    const p = await onTurn();
    const other = p === s[0] ? s[1] : s[0];
    await expect(game.connect(other).claim(1, "CAT")).to.be.revertedWithCustomError(game, "NotYourTurn");
    await expect(game.connect(p).claim(1, "AT")).to.be.revertedWithCustomError(game, "BadWord"); // too short
    await expect(game.connect(p).claim(1, "ZOO")).to.be.revertedWithCustomError(game, "BadWord"); // no Z in the bag
    await expect(game.connect(p).callLiar(1)).to.be.revertedWithCustomError(game, "NoClaim");
    await (await game.connect(p).claim(1, "CAT")).wait();
    await expect(game.connect(other).claim(1, "DOG")).to.be.revertedWithCustomError(game, "BadWord"); // not longer
    await (await game.connect(other).claim(1, "STARE")).wait();
    expect((await game.getTable(1)).claim).to.eq("STARE");
  });

  it("LIAR! is judged on the encrypted tiles exactly like the reference rule", async function () {
    const words = ["TEA", "RAT", "SEA", "NOTE", "STONE", "TRAIN", "AEON", "IRATE", "OAR", "EAR", "TOE", "NEAR"];
    for (let g = 0; g < 6; g++) {
      if (g > 0) {
        const factory = (await ethers.getContractFactory("Liebrary")) as Liebrary__factory;
        game = (await factory.deploy()) as Liebrary;
        addr = await game.getAddress();
      }
      await table(2 + (g % 3));
      const h = await hands();
      const all = h.flat();
      const word = words[Math.floor(Math.random() * words.length)];
      await (await game.connect(await onTurn()).claim(1, word)).wait();
      const before = await game.getTable(1);
      const callerSeat = Number(before.turn);
      const claimerSeat = Number(before.claimer);
      await (await game.connect(await onTurn()).callLiar(1)).wait();
      const truth = await check();
      expect(truth).to.eq(spellable(word, all), `${word} vs ${all.join("")}`);
      const after = await game.getTable(1);
      const loser = truth ? callerSeat : claimerSeat;
      expect(Number(after.lives[loser])).to.eq(2);
      expect(Number(after.tileCount[loser])).to.eq(4); // a lost life costs a tile
      expect(after.round).to.eq(2);
      expect(after.claim).to.eq("");
      // the showdown kept last round's tiles, opened to everyone
      const shown: string[] = [];
      for (let seat = 0; seat < h.length; seat++) {
        const [hs, n] = await game.shownHandles(1, seat);
        const r = await fhevm.publicDecrypt(hs.slice(0, Number(n)));
        hs.slice(0, Number(n)).forEach((x) => shown.push(BAG[Number(r.clearValues[x])]));
      }
      expect(shown).to.deep.eq(all);
    }
  });

  it("plays to the end: last player standing wins and ratings move", async function () {
    await table(3);
    let guard = 0;
    while (Number((await game.getTable(1)).status) !== Status.Done && guard++ < 20) {
      // claim an impossible-looking long word, next player calls liar
      await (await game.connect(await onTurn()).claim(1, "BBB")).wait();
      await (await game.connect(await onTurn()).callLiar(1)).wait();
      await check();
    }
    const t = await game.getTable(1);
    expect(t.status).to.eq(Status.Done);
    const alive = t.lives.map(Number).filter((x) => x > 0);
    expect(alive.length).to.eq(1);
    const w = await game.players(t.winner);
    expect(w.wins).to.eq(1);
    expect(w.rating).to.be.greaterThan(1000);
  });

  it("game key acts for its player; invite-only tables; timeout costs a life", async function () {
    const key = ethers.Wallet.createRandom().connect(ethers.provider);
    await (await game.connect(s[0]).register("Ada", key.address, { value: ethers.parseEther("1") })).wait();
    await (await game.connect(key).createTable(2, [s[1].address])).wait();
    await expect(game.connect(s[2]).joinTable(1)).to.be.revertedWithCustomError(game, "NotAPlayer");
    await (await game.connect(s[1]).joinTable(1)).wait();
    const t = await game.getTable(1);
    expect(t.players[0]).to.eq(s[0].address);
    // the key can read its player's tiles
    const h = (await game.tileHandles(1, 0))[0];
    const v = Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, key as any));
    expect(v).to.be.within(0, 31);
    const turnSeat = Number(t.turn);
    await expect(game.timeout(1)).to.be.revertedWithCustomError(game, "TooEarly");
    await time.increase(3 * 60 + 1);
    await (await game.timeout(1)).wait();
    expect(Number((await game.getTable(1)).lives[turnSeat])).to.eq(2);
    const [, stats] = await game.leaderboard(0, 10);
    expect(stats[0].name).to.eq("Ada");
  });

  it("host can invite a bot into an open table", async function () {
    await (await game.connect(s[0]).createTable(3, [])).wait();
    await expect(game.connect(s[1]).invite(1, s[2].address)).to.be.revertedWithCustomError(game, "NotHost");
    await (await game.connect(s[0]).invite(1, s[2].address)).wait();
    expect(await game.invited(1, s[2].address)).to.eq(true);
  });

  it("small tables are counted inside the LIAR call itself; big ones in batches", async function () {
    await table(2);
    await (await game.connect(await onTurn()).claim(1, "TEA")).wait();
    await (await game.connect(await onTurn()).callLiar(1)).wait();
    expect((await game.getTable(1)).status).to.eq(Status.Revealing); // 10 tiles x 2 letters: one transaction

    const factory = (await ethers.getContractFactory("Liebrary")) as Liebrary__factory;
    game = (await factory.deploy()) as Liebrary;
    addr = await game.getAddress();
    await table(5);
    await (await game.connect(await onTurn()).claim(1, "PANTHERS")).wait();
    await (await game.connect(await onTurn()).callLiar(1)).wait();
    const t = await game.getTable(1);
    expect(t.status).to.eq(Status.Checking); // 25 tiles x 8 letters: needs more batches
    expect(Number(t.tallied)).to.eq(1);
    let calls = 0;
    while (Number((await game.getTable(1)).status) === Status.Checking) {
      await (await game.tally(1)).wait();
      calls++;
    }
    expect(calls).to.eq(4);
  });

  it("host can start early with 2+ players", async function () {
    await (await game.connect(s[0]).createTable(4, [])).wait();
    await expect(game.connect(s[0]).start(1)).to.be.revertedWithCustomError(game, "Full");
    await (await game.connect(s[1]).joinTable(1)).wait();
    await expect(game.connect(s[1]).start(1)).to.be.revertedWithCustomError(game, "NotHost");
    await (await game.connect(s[0]).start(1)).wait();
    expect((await game.getTable(1)).status).to.eq(Status.Bidding);
  });
});
