import { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { BAG, BOTS, CONTRACT, EXPLORER, GAS, LETTERS, MAX_WORD, MIN_WORD, START_LIVES, Status, bagCount } from "./config";
import {
  type Profile,
  type TableView,
  connectWallet,
  friendlyError,
  getProfile,
  getTable,
  leaderboard,
  myTables,
  openTables,
  readGame,
  writeGame,
} from "./chain";
import { fhe } from "./fhe";
import { FUND, LOW, keyBalance, keyGame, keyReady, localKey } from "./key";
import { Avatar, BookDrop, Hearts, Name, SoundToggles, Tile, type Toast, Word, useFirstGesture } from "./ui";
import { sfx } from "./sfx";
import TableScreen from "./Table";

function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => setHash(location.hash);
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  const m = hash.match(/^#\/t\/(\d+)/);
  if (m) return { page: "table" as const, id: Number(m[1]) };
  if (hash.startsWith("#/board")) return { page: "board" as const, id: 0 };
  if (hash.startsWith("#/play")) return { page: "play" as const, id: 0 };
  return { page: "home" as const, id: 0 };
}

export type Session = {
  me: string; // the player's wallet address
  signer: ethers.Signer; // their wallet: sign-in and top-ups only
  profile: Profile | null;
  game: ethers.Contract; // every move, signed silently by the game key
  key: ethers.Wallet;
  balance: number;
  refreshProfile: () => void;
};

export function createdId(rc: ethers.TransactionReceipt): number {
  for (const l of rc.logs) {
    try {
      const e = readGame.interface.parseLog(l);
      if (e?.name === "TableCreated") return Number(e.args.id);
    } catch {
      /* not ours */
    }
  }
  throw new Error("Table not found in receipt");
}

export default function App() {
  const [signer, setSigner] = useState<ethers.Signer | null>(null);
  const [me, setMe] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [balance, setBalance] = useState(0);
  const [toast, setToast] = useState<Toast>(null);
  const route = useRoute();
  useFirstGesture();

  useEffect(() => {
    // the house players live on the same server as this page: keep it awake while anyone is playing
    const beat = () => fetch("/health").catch(() => {});
    beat();
    const h = setInterval(beat, 4 * 60_000);
    return () => clearInterval(h);
  }, []);

  useEffect(() => {
    fhe().catch((e) => console.warn("FHE init", e)); // warm up the WASM while the player reads
    window.ethereum?.on?.("accountsChanged", () => {
      setSigner(null);
      setMe("");
      setReady(null);
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "error" ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshProfile = useCallback(() => {
    if (!me) return;
    getProfile(me, true).then(setProfile).catch(() => {});
    keyReady(me).then(setReady).catch(() => {});
    keyBalance(me).then(setBalance).catch(() => {});
  }, [me]);
  useEffect(refreshProfile, [refreshProfile]);
  useEffect(() => {
    if (!me) return;
    const t = setInterval(() => keyBalance(me).then(setBalance).catch(() => {}), 20000);
    return () => clearInterval(t);
  }, [me]);

  const connect = async () => {
    try {
      sfx.click();
      const s = await connectWallet();
      setSigner(s);
      setMe(await s.getAddress());
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    }
  };

  const topUp = async () => {
    if (!signer) return;
    try {
      const tx = await signer.sendTransaction({ to: localKey(me).address, value: ethers.parseEther(FUND) });
      setToast({ kind: "info", text: "Topping up your game key…" });
      await tx.wait();
      refreshProfile();
      setToast({ kind: "info", text: `Game key topped up with ${FUND} ETH.` });
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    }
  };

  if (!CONTRACT) return <div className="shell"><p className="panel">Set VITE_CONTRACT to the deployed contract.</p></div>;

  const session: Session | null =
    signer && me && ready ? { me, signer, profile, game: keyGame(me), key: localKey(me), balance, refreshProfile } : null;

  return (
    <div className="shell">
      <div className="bg">
        <div className="shelves" />
        <div className="lamp" />
        <div className="floaters">
          {"LIEBRARY?!".split("").map((c, i) => (
            <i key={i} style={{ left: `${(i * 11 + 4) % 100}%`, animationDelay: `${i * 1.3}s` }}>
              {c}
            </i>
          ))}
        </div>
      </div>

      <header className="top">
        <a href="#/" className="brand">
          <span className="logo">
            <Tile ch="L" size="s" />
          </span>
          Lie-brary
        </a>
        <nav>
          <a href="#/play">🎲 Play</a>
          <a href="#/board">🏆 Leaderboard</a>
          <a href="#/" onClick={() => setTimeout(() => document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }), 60)}>📖 How to play</a>
          <SoundToggles />
          {!me ? (
            <button className="btn small" onClick={connect}>
              Connect
            </button>
          ) : (
            <span className="who" title={me}>
              <Avatar addr={me} size={26} />
              {profile?.name || `${me.slice(0, 6)}…`}
              {profile?.joined && <b className="rating">{profile.rating}</b>}
              {ready && (
                <span className={`gas ${balance < LOW ? "low" : ""}`} title="Gas in your game key">
                  ⛽ {balance.toFixed(4)}
                  {balance < LOW && (
                    <button className="link" onClick={topUp}>
                      top up
                    </button>
                  )}
                </span>
              )}
            </span>
          )}
        </nav>
      </header>

      {toast && (
        <div className={`toast ${toast.kind}`} onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}

      {me && signer && ready === false && <SignIn me={me} signer={signer} profile={profile} done={refreshProfile} setToast={setToast} />}

      {route.page === "table" ? (
        <TableScreen key={route.id} id={route.id} session={session} connect={connect} setToast={setToast} />
      ) : route.page === "board" ? (
        <Board me={me} />
      ) : route.page === "play" ? (
        <PlayPage session={session} me={me} connect={connect} setToast={setToast} />
      ) : (
        <Landing />
      )}

      <footer className="foot">
        Letters go into the Book Drop encrypted with Zama FHE on Sepolia — nobody, not even the game, can peek.{" "}
        <a href={`${EXPLORER}/address/${CONTRACT}`} target="_blank">
          Contract
        </a>
      </footer>
    </div>
  );
}

// ───────────────────────── sign in: name + game key, one wallet popup ─────────────────────────

function SignIn(props: { me: string; signer: ethers.Signer; profile: Profile | null; done: () => void; setToast: (t: Toast) => void }) {
  const { me, signer, profile, done, setToast } = props;
  const [name, setName] = useState(profile?.name ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (profile?.name) setName(profile.name);
  }, [profile?.name]);

  const go = async () => {
    setBusy(true);
    try {
      sfx.claim();
      const tx = await writeGame(signer).register(name.trim(), localKey(me).address, { value: ethers.parseEther(FUND) });
      await tx.wait();
      sfx.truth();
      done();
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal">
      <div className="panel signin">
        <Word word="HELLO" size="m" />
        <h2>Get your library card</h2>
        <p>What should the other liars call you?</p>
        <input
          autoFocus
          maxLength={20}
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && go()}
        />
        <p className="dim">
          One wallet confirmation saves your name and gives this browser a <b>game key</b> with {FUND} Sepolia ETH for gas.
          After that every move is instant — no popups. The key can only play Lie-brary, for you.
        </p>
        <button className="btn big" onClick={go} disabled={busy || !name.trim()}>
          {busy ? "Confirm in your wallet…" : "Let me in"}
        </button>
      </div>
    </div>
  );
}

// ───────────────────────── home ─────────────────────────

function Landing() {
  return (
    <main className="home">
      <section className="hero">
        <p className="kicker">a bluffing word game · encrypted with Zama FHE</p>
        <h1 className="title-tiles">
          <Word word="LIE" size="l" stagger={90} />
          <span className="dash">-</span>
          <Word word="BRARY" size="l" stagger={90} />
        </h1>
        <p className="tag">
          Everyone secretly drops letters into the Book Drop. Claim a word that's in the box — or shout{" "}
          <b className="liar-word">LIAR!</b>
        </p>
        <HeroScene />
        <div className="actions">
          <a className="btn big" href="#/play">
            ▶ Play now
          </a>
          <button className="btn big ghost" onClick={() => document.getElementById("how")?.scrollIntoView({ behavior: "smooth" })}>
            How it works ↓
          </button>
        </div>
      </section>

      <HowItWorks />

      <section className="final-cta">
        <h2>Ready to lie?</h2>
        <p className="dim">A game takes about 5 minutes. The house liars are always at the table.</p>
        <a className="btn big" href="#/play">
          ▶ Play now
        </a>
      </section>
    </main>
  );
}

/** The rules, taught with a worked example on real tiles. */
function HowItWorks() {
  return (
    <section id="how" className="how-it-works">
      <h2 className="section-title">How it works</h2>
      <p className="section-sub">One round, step by step. You're playing Ijapa 🐢 and Aunty Amebo 🦜.</p>

      <div className="step">
        <div className="step-visual">
          <BookDrop count={15} size="s" dropKey="how" />
          <div className="rack-row">
            <span className="rack-who">You dropped</span>
            <Word word="STARE" size="m" stagger={60} />
          </div>
        </div>
        <div className="step-text">
          <span className="step-n">1</span>
          <h3>Everyone drops 5 secret letters into the Book Drop</h3>
          <p>
            The box in the middle now holds <b>15 letters</b>. You only know the 5 you dropped. Nobody can see inside — not
            the other players, not this website, not even the blockchain.
          </p>
        </div>
      </div>

      <div className="step">
        <div className="step-visual">
          <div className="claim-row">
            <span className="rack-who">You</span>
            <Word word="STAR" size="m" state="hit" stagger={60} />
          </div>
          <div className="claim-row">
            <span className="rack-who">🐢</span>
            <Word word="STARE" size="m" stagger={60} />
          </div>
        </div>
        <div className="step-text">
          <span className="step-n">2</span>
          <h3>Say a word that's in the box</h3>
          <p>
            Claims are about <b>everything in the Book Drop</b>, not just your letters. You open with <b>STAR</b> — safe, you
            dropped all four. Ijapa must say a <b>longer</b> word: <b>STARE</b>. Your letters plus an E he dropped? Probably.
          </p>
        </div>
      </div>

      <div className="step">
        <div className="step-visual">
          <div className="claim-row">
            <span className="rack-who">🦜</span>
            <span className="word">
              <Tile ch="M" size="m" state="miss" />
              {"ASTER".split("").map((c, i) => (
                <Tile key={i} ch={c} size="m" />
              ))}
            </span>
          </div>
          <p className="thought">🤔 "I have no M… does anyone?"</p>
        </div>
        <div className="step-text">
          <span className="step-n">3</span>
          <h3>Every claim gets riskier</h3>
          <p>
            Aunty Amebo claims <b>MASTER</b>. You can claim a word you can't spell yourself — you're betting someone else
            holds the missing letters. Or you're just bluffing. Nobody knows.
          </p>
        </div>
      </div>

      <div className="step">
        <div className="step-visual">
          <button className="btn big liar" tabIndex={-1}>
            🚨 LIAR!
          </button>
          <div className="outcomes">
            <div>
              <span className="stamp mini true">TRUE</span>
              <small>someone had an M → <b>you</b> lose a ❤️</small>
            </div>
            <div>
              <span className="stamp mini false">LIE!</span>
              <small>no M anywhere → <b>Amebo</b> loses a ❤️</small>
            </div>
          </div>
        </div>
        <div className="step-text">
          <span className="step-n">4</span>
          <h3>Your turn: go longer, or shout LIAR!</h3>
          <p>
            Don't believe MASTER? Call <b>LIAR!</b> The chain checks inside the Book Drop <b>without opening it</b> and
            announces one word: TRUE or LIE. Then the box is tipped out so everyone sees what was really in it.
          </p>
        </div>
      </div>

      <div className="step">
        <div className="step-visual">
          <div className="lives-demo">
            <Hearts n={3} /> <span className="arrow">→</span> <Hearts n={2} />
          </div>
          <div className="lives-demo">
            {[0, 1, 2, 3, 4].map((k) => (
              <Tile key={k} size="s" hidden />
            ))}
            <span className="arrow">→</span>
            {[0, 1, 2, 3].map((k) => (
              <Tile key={k} size="s" hidden />
            ))}
          </div>
        </div>
        <div className="step-text">
          <span className="step-n">5</span>
          <h3>Lose a heart, drop one fewer letter. Last liar standing wins.</h3>
          <p>
            Everyone starts with 3 ❤️. Each heart you lose means you drop one fewer letter next round, so you know less and
            less. Every round starts with fresh letters. The last player with hearts left wins.
          </p>
        </div>
      </div>

      <div className="why">
        <h3>🔒 Why nobody can cheat</h3>
        <p>
          Your letters are drawn with Zama's encrypted randomness and stay encrypted on-chain — only you can read the ones
          you dropped. When someone shouts LIAR, the contract counts the letters inside the Book Drop without ever opening
          it, and reveals only TRUE or LIE. No dealer, no server, no peeking. After each call the box is tipped out so
          anyone can check the verdict.
        </p>
        <p className="dim">
          Letters are drawn from a bag of 32, common letters more often:{" "}
          <span className="bag-inline">
            {LETTERS.map((c) => (
              <span key={c}>
                {c}
                <sub>{bagCount(c)}</sub>{" "}
              </span>
            ))}
          </span>{" "}
          — no J K Q V W X Z. Words are 3–8 letters.
        </p>
      </div>
    </section>
  );
}

function PlayPage(props: { session: Session | null; me: string; connect: () => void; setToast: (t: Toast) => void }) {
  const { session, me, connect, setToast } = props;
  const [busy, setBusy] = useState("");
  const [picked, setPicked] = useState<string[]>(BOTS.length ? [BOTS[0].address] : []);
  const toggleBot = (a: string, i: number) => {
    sfx.tile(i);
    setPicked((p) => (p.includes(a) ? (p.length > 1 ? p.filter((x) => x !== a) : p) : [...p, a]));
  };
  const pickedNames = BOTS.filter((b) => picked.includes(b.address)).map((b) => b.name);
  const [seats, setSeats] = useState(3);
  const [mine, setMine] = useState<TableView[]>([]);
  const [tables, setTables] = useState<TableView[]>([]);

  useEffect(() => {
    openTables().then(setTables).catch(() => {});
    if (!me) return;
    myTables(me)
      .then((ids) => Promise.all(ids.slice(0, 8).map(getTable)))
      .then(setMine)
      .catch(() => {});
  }, [me]);

  const create = async (n: number, guests: string[]) => {
    if (!session) return connect();
    try {
      sfx.claim();
      setBusy(guests.length ? "Calling the house players…" : "Setting up your table…");
      const rc = await (await session.game.createTable(n, guests, { gasLimit: GAS.create })).wait();
      location.hash = `#/t/${createdId(rc)}`;
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    } finally {
      setBusy("");
    }
  };

  return (
    <main className="play-page">
      <div className="page-head">
        <h1>Pick your table</h1>
        <p className="dim">Play the house liars right now, or send a link to your friends.</p>
      </div>
      <div className="cta">
          <div className="panel play-card">
            <h2>🎲 Play now</h2>
            <p className="dim">One on one against a house liar — the fastest game. Add more for chaos.</p>
            <div className="bot-pick">
              {BOTS.map((b, i) => (
                <button key={b.address} className={`bot-chip ${picked.includes(b.address) ? "on" : ""}`} onClick={() => toggleBot(b.address, i)} title={b.style}>
                  <span className="avatar">{b.emoji}</span>
                  {b.name}
                </button>
              ))}
            </div>
            <button className="btn big" disabled={!!busy || !picked.length} onClick={() => (me ? create(picked.length + 1, picked) : connect())}>
              ⚡ {picked.length === 1 ? `1v1 vs ${pickedNames[0]}` : `Play vs ${pickedNames.join(" + ")}`}
            </button>
          </div>
          <div className="panel play-card">
            <h2>🍿 Play with friends</h2>
            <p className="dim">Get a link, send it to the group chat, lie to your friends.</p>
            <div className="seats">
              Seats:
              {[2, 3, 4, 5].map((n) => (
                <button key={n} className={`seat ${n === seats ? "on" : ""}`} onClick={() => (sfx.tile(n), setSeats(n))}>
                  {n}
                </button>
              ))}
            </div>
            <button className="btn big ghost" disabled={!!busy} onClick={() => (me ? create(seats, []) : connect())}>
              🔗 Create a table
            </button>
          </div>
        </div>
        {busy && <p className="busy">{busy}</p>}

      <section>
        <div className="panel">
          <h2>🃏 Your tables</h2>
          {!me ? (
            <button className="btn" onClick={connect}>
              Connect to play
            </button>
          ) : mine.length ? (
            <ul className="duels">
              {mine.map((t) => (
                <li key={t.id}>
                  <a href={`#/t/${t.id}`}>
                    #{t.id} · {t.players.length} players{" "}
                    <span className={`tag-s ${t.status === Status.Done ? (t.winner.toLowerCase() === me.toLowerCase() ? "win" : "loss") : "live"}`}>
                      {t.status === Status.Done ? (t.winner.toLowerCase() === me.toLowerCase() ? "won" : "lost") : t.status === Status.Lobby ? "waiting" : "live"}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dim">No games yet.</p>
          )}
          {tables.length > 0 && (
            <>
              <h3>Open tables</h3>
              <ul className="duels">
                {tables.map((t) => (
                  <li key={t.id}>
                    <a href={`#/t/${t.id}`}>
                      #{t.id} · <Name addr={t.host} me={me} />'s table · {t.players.length}/{t.seats}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

// ───────────────────────── a looping mini-round, so the game explains itself ─────────────────────────

const SCRIPT: { seat: number; say: string; claim?: string; stamp?: "TRUE" | "LIE!" }[] = [
  { seat: 0, say: "CAT!", claim: "CAT" },
  { seat: 1, say: "STARE!", claim: "STARE" },
  { seat: 2, say: "LIAR! 🚨" },
  { seat: -1, say: "", stamp: "TRUE" },
  { seat: 2, say: "Ehn… small cap 😅" },
  { seat: 0, say: "TRAIN!", claim: "TRAIN" },
  { seat: 1, say: "PAINTERS!", claim: "PAINTERS" },
  { seat: 0, say: "LIAR! 🚨" },
  { seat: -1, say: "", stamp: "LIE!" },
  { seat: 1, say: "Who told you?! 😤" },
];

function HeroScene() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % SCRIPT.length), 1700);
    return () => clearInterval(t);
  }, []);
  // the claim on the table is the latest claim at or before this step
  let claim = "";
  let stamp: string | undefined;
  for (let k = 0; k <= i; k++) {
    if (SCRIPT[k].claim) {
      claim = SCRIPT[k].claim!;
      stamp = undefined;
    }
    if (SCRIPT[k].stamp) stamp = SCRIPT[k].stamp;
  }
  if (i === 0 || i === 5) stamp = undefined;
  const step = SCRIPT[i];
  return (
    <div className="scene" aria-hidden>
      {BOTS.map((b, s) => (
        <div key={b.address} className={`scene-seat p${s} ${step.seat === s ? "talking" : ""}`}>
          {step.seat === s && <div className={`speech ${step.say.startsWith("LIAR") ? "liar" : ""}`}>{step.say}</div>}
          <span className="avatar">{b.emoji}</span>
          <b>{b.name}</b>
        </div>
      ))}
      <div className="scene-center">
        <BookDrop count={15} size="s" dropKey={i === 0 ? "a" : i === 5 ? "b" : "x"} />
        {claim && <Word key={claim} word={claim} size="m" state={stamp === "TRUE" ? "hit" : stamp === "LIE!" ? "miss" : "new"} stagger={60} />}
        {stamp && (
          <div key={stamp + i} className={`stamp mini ${stamp === "TRUE" ? "true" : "false"}`}>
            {stamp}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── leaderboard ─────────────────────────

function Board({ me }: { me: string }) {
  const [rows, setRows] = useState<Profile[] | null>(null);
  useEffect(() => {
    leaderboard().then(setRows).catch(() => setRows([]));
  }, []);
  return (
    <main className="panel board">
      <h2>🏆 The Biggest Liars</h2>
      <p className="dim">Rating starts at 1000. Win a table and take points from everyone you beat — more from stronger players.</p>
      {!rows ? (
        <p className="busy">Checking the records…</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Rating</th>
              <th>Wins</th>
              <th>Losses</th>
              <th>Best streak</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={p.address} className={p.address.toLowerCase() === me.toLowerCase() ? "me" : ""}>
                <td>{i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</td>
                <td className="pcell">
                  <Avatar addr={p.address} size={28} />
                  <Name addr={p.address} />
                  {p.streak >= 3 && <span title="On a streak"> 🔥{p.streak}</span>}
                </td>
                <td>
                  <b>{p.rating}</b>
                </td>
                <td>{p.wins}</td>
                <td>{p.losses}</td>
                <td>{p.bestStreak}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
