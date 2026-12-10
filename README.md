# Lie-brary 📚🤥

**A bluffing word game where nobody can see your letters — not the other players, not the website, not even the blockchain.**

Everyone at the table gets secret letter tiles. On your turn you claim a word that you say can be spelled from
**all the tiles on the table together**, or you shout **LIAR!** at the last claim. The chain checks the encrypted
tiles and answers only TRUE or FALSE. Wrong call or caught lying: lose a life and a tile. Last liar standing wins.

Built for the Zama Developer Program, Season 5 — Confidential Gaming. Runs on Sepolia with the Zama Protocol (FHEVM).

- Contract (Sepolia): [`0x3c183aE06D153e9B35C6005aeDb989099fCE80Fb`](https://sepolia.etherscan.io/address/0x3c183aE06D153e9B35C6005aeDb989099fCE80Fb)

## How to play

1. **Secret tiles.** 2–5 players each get 5 tiles. You can read yours. Nobody can read anyone else's.
2. **Claim.** Say a real word (3–8 letters) the *whole table* can spell. Each claim must be longer than the last.
   You don't need the letters yourself: that's the bluff.
3. **Or LIAR!** The chain counts letters across every encrypted rack and reveals only TRUE/FALSE.
   Then the round's tiles are flipped so everyone sees who held what.
4. **Lives.** The loser of the call loses a ❤️ — and a tile next round (5 → 4 → 3). Fresh tiles every round.
   Stall for 3 minutes and you lose a life. Last player with lives wins and takes rating points from the table.

Play alone against the house: **Ijapa** 🐢 (the cunning tortoise), **Aunty Amebo** 🦜 (calls LIAR on everything)
and **Uncle Cap** 🧢 (everything he says is cap). Or create a table and send the link to your friends.

## Why it needs FHE

In any online version of this game, *someone* knows every tile: the server. It could cheat, leak, or be accused of
both. Here, confidentiality is the game:

| Step | What happens | Who learns what |
| --- | --- | --- |
| Deal | `FHE.randEuint8(32)` per tile, an index into a 32-tile bag | Nobody. Each tile is ACL-allowed only to its owner |
| Your rack | Your browser decrypts your own tiles (EIP-712 user decryption) | Only you |
| Claim | Public word, public order | Everyone — that's the bluff |
| LIAR! | `tally()` counts each claimed letter over every encrypted tile (`eq`/`ge`/`le`/`and`/`add` on ciphertexts), one rack per transaction; the last one computes `count ≥ needed` for every letter | Nobody sees a count |
| Verdict | Only the final `ebool` is made publicly decryptable; `resolve()` checks the KMS signatures (`FHE.checkSignatures`) | Everyone learns TRUE/FALSE |
| Showdown | That round's tiles are made publicly decryptable | Everyone can verify the verdict |

The house bots are ordinary players: each decrypts only its own rack with its own key and reasons from public
claims and letter odds. They cannot peek — the ACL won't let them.

Invalid claims (letters not in the bag, too short, not longer than the last claim, longer than the tiles on the
table) are rejected by the contract; the dictionary check happens in the app.

### The bag

32 tiles, equal letters grouped together so "is this tile an E?" is a range check on the encrypted index:

```
AAA EEEE III OOO U RR SS TT NN L D C M P H B G Y F
```

No J, K, Q, V, W, X, Z.

## Smooth play: game keys

Signing every move in a wallet kills a party game. On first visit you pick a name and authorise a **game key** — a
small wallet kept in your browser — with one transaction (`register(name, key)`, which also forwards a little
Sepolia ETH for gas). After that every move is signed silently by the key. The contract maps the key to you, so
tables, tiles, ratings and the leaderboard belong to your real address. The key can only act inside Lie-brary.

## Repo

```
contracts/Liebrary.sol   the game (FHEVM, @fhevm/solidity 0.11)
test/Liebrary.ts         Hardhat tests on the FHEVM mock, incl. random tables checked against a plain-TS rule
web/                     React + Vite app, @zama-fhe/relayer-sdk (user + public decryption)
bot/house.mts            the house players: join, play, and run the encrypted count/verdict for every table
scripts/                 Sepolia end-to-end and worst-case (8 distinct letters) checks
```

## Run it

```bash
npm install && npx hardhat test              # contract tests
cd web && npm install && npm run dev         # the app (set web/.env, see below)
npx tsx bot/house.mts                        # the house players (needs MNEMONIC in .deployer.env)
```

`web/.env`:

```
VITE_CONTRACT=0x3c183aE06D153e9B35C6005aeDb989099fCE80Fb
VITE_DEPLOY_BLOCK=12309422
VITE_BOTS=<Ijapa>,<Aunty Amebo>,<Uncle Cap>
```

Deploy your own: put `MNEMONIC=...` (or `PRIVATE_KEY=...`) in `.deployer.env`, then `npx hardhat deploy --network sepolia`.

## Credits

Word list: ENABLE (public domain), common-word subset from [dolph/dictionary](https://github.com/dolph/dictionary).
All sound is synthesised in the browser; voices use the browser's speech engine.
