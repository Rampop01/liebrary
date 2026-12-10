import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BOTS, GAS, LETTERS, MAX_WORD, MIN_WORD, Status, TURN_TIMEOUT, botOf, spellable } from "./config";
import { type Move, type TableView, friendlyError, getTable, history, letterOf, readGame, same, shownHandles } from "./chain";
import { isSet, publicDecrypt, userDecrypt } from "./fhe";
import { commonWords, dictionary } from "./words";
import { Avatar, BookDrop, Confetti, Dots, Hearts, Name, Tile, type Toast, Word, useName } from "./ui";
import { botSay, lines, quiet, say, sfx } from "./sfx";
import { type Session, createdId } from "./App";

type Verdict = { move: Extract<Move, { kind: "resolved" }>; shown: string[][] | null };
type Gut = { right: number; total: number };

/** "Believe it?" votes on other players' claims, scored against the letters when the box is tipped out. */
const voteKey = (id: number, me: string) => `lb-votes:${id}:${me.toLowerCase()}`;
const loadVotes = (id: number, me: string): Record<string, boolean> => JSON.parse(localStorage.getItem(voteKey(id, me)) ?? "{}");
export const loadGut = (): Gut => JSON.parse(localStorage.getItem("lb-gut") ?? '{"right":0,"total":0}');

export default function TableScreen(props: { id: number; session: Session | null; connect: () => void; setToast: (t: Toast) => void }) {
  const { id, session, connect, setToast } = props;
  const me = session?.me ?? "";
  const [t, setT] = useState<TableView | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [rack, setRack] = useState<string[] | null>(null);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState("");
  const [now, setNow] = useState(Date.now() / 1000);
  const [liarFlash, setLiarFlash] = useState<Extract<Move, { kind: "liar" }> | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [bubbles, setBubbles] = useState<Record<number, string>>({});
  const [dict, setDict] = useState<Set<string> | null>(null);
  const [votes, setVotes] = useState<Record<string, boolean>>({});
  const [roundGut, setRoundGut] = useState<Gut | null>(null);
  const [gut, setGut] = useState<Gut>(loadGut());
  const stamp = useRef("");
  const seen = useRef(-1);
  const rackKey = useRef("");
  const helping = useRef(false);

  const seat = t ? t.players.findIndex((p) => same(p, me)) : -1;
  const playing = seat >= 0;

  useEffect(() => {
    dictionary().then(setDict).catch(() => {});
  }, []);
  useEffect(() => {
    if (me) setVotes(loadVotes(id, me));
  }, [id, me]);

  const vote = (believe: boolean) => {
    if (!t) return;
    sfx.tile(believe ? 6 : 1);
    const v = { ...votes, [`${t.round}:${t.claim}`]: believe };
    setVotes(v);
    localStorage.setItem(voteKey(id, me), JSON.stringify(v));
  };

  // when the box is tipped out, score this round's votes against what was really inside
  useEffect(() => {
    if (!verdict?.shown || !me) return;
    const round = verdict.move.round;
    const scoredKey = `lb-scored:${id}:${me.toLowerCase()}:${round}`;
    const all = verdict.shown.flat();
    const mine = Object.entries(votes).filter(([k]) => k.startsWith(`${round}:`));
    if (!mine.length) return setRoundGut(null);
    const right = mine.filter(([k, believed]) => spellable(k.split(":")[1], all) === believed).length;
    setRoundGut({ right, total: mine.length });
    if (localStorage.getItem(scoredKey)) return;
    localStorage.setItem(scoredKey, "1");
    const g = loadGut();
    const next = { right: g.right + right, total: g.total + mine.length };
    localStorage.setItem("lb-gut", JSON.stringify(next));
    setGut(next);
  }, [verdict, votes, id, me]);

  const nameOf = useCallback(
    (s: number) => {
      if (!t) return "";
      const a = t.players[s];
      if (same(a, me)) return "You";
      return botOf(a)?.name ?? (document.querySelector(`[data-seat="${s}"] .pname`)?.textContent || "Player " + (s + 1));
    },
    [t, me],
  );

  const bubble = useCallback((s: number, text: string) => {
    if (!text) return;
    setBubbles((b) => ({ ...b, [s]: text }));
    setTimeout(() => setBubbles((b) => (b[s] === text ? { ...b, [s]: "" } : b)), 4500);
  }, []);

  // react to new moves: sounds, voices, overlays
  const react = useCallback(
    (mv: Move, table: TableView) => {
      const who = (s: number) => (same(table.players[s], me) ? "You" : botOf(table.players[s])?.name ?? nameOf(s));
      const bot = (s: number) => botOf(table.players[s]);
      if (mv.kind === "claim") {
        sfx.claim();
        const b = bot(mv.seat);
        if (b) {
          bubble(mv.seat, `${mv.word}! ${botSay(b.name, "claim")}`);
          say(`${mv.word.toLowerCase()}. ${botSay(b.name, "claim")}`, b.name);
        } else {
          bubble(mv.seat, `${mv.word}!`);
          if (!same(table.players[mv.seat], me)) say(lines.claim(who(mv.seat), mv.word));
        }
      } else if (mv.kind === "liar") {
        sfx.liar();
        setLiarFlash(mv);
        setTimeout(() => setLiarFlash(null), 2600);
        const b = bot(mv.seat);
        if (b) say(`Liar! ${botSay(b.name, "liar")}`, b.name);
        else say(lines.liar(who(mv.seat)));
        bubble(mv.seat, "LIAR!");
      } else if (mv.kind === "resolved") {
        setVerdict({ move: mv, shown: null });
        (async () => {
          const shown: string[][] = [];
          for (let s = 0; s < table.players.length; s++) {
            const hs = await shownHandles(table.id, s);
            if (!hs.length) {
              shown.push([]);
              continue;
            }
            const r = await publicDecrypt(hs);
            shown.push(hs.map((h) => letterOf(r.values[h.toLowerCase()])));
          }
          setVerdict((v) => (v && v.move === mv ? { ...v, shown } : v));
        })().catch((e) => console.warn("showdown", e));
        sfx.drumroll(2.2);
        setTimeout(() => {
          if (mv.truth) {
            sfx.truth();
            say(lines.truth(who(mv.claimer)));
          } else {
            sfx.busted();
            say(lines.lie(who(mv.claimer)));
          }
          const lb = bot(mv.loser);
          const winnerSeat = mv.loser === mv.claimer ? mv.caller : mv.claimer;
          const wb = bot(winnerSeat);
          setTimeout(() => {
            sfx.heart();
            if (lb) bubble(mv.loser, botSay(lb.name, "caught"));
            if (wb) {
              const line = botSay(wb.name, "right");
              bubble(winnerSeat, line);
              say(line, wb.name);
            }
          }, 1200);
        }, 2300);
      } else if (mv.kind === "timeout") {
        sfx.heart();
        bubble(mv.seat, "⏰ zzz…");
      }
    },
    [me, nameOf, bubble],
  );

  const refresh = useCallback(async () => {
    try {
      const tt = await getTable(id);
      setT(tt);
      const st = `${tt.round}:${tt.status}:${tt.claim}:${tt.turn}:${tt.tallied}`;
      if (st === stamp.current) return;
      stamp.current = st;
      const mv = await history(id);
      if (seen.current >= 0) mv.slice(seen.current).forEach((m) => react(m, tt));
      seen.current = mv.length;
      setMoves(mv);
    } catch (e) {
      console.warn(e);
    }
  }, [id, react]);

  useEffect(() => {
    refresh();
    const a = setInterval(refresh, 1500);
    const b = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => {
      clearInterval(a);
      clearInterval(b);
      quiet();
    };
  }, [refresh]);

  // my secret tiles for this round, decrypted by my game key (no popup)
  useEffect(() => {
    if (!session || !t || !playing || t.status < Status.Bidding) return;
    const n = t.tileCount[seat];
    const k = `${t.round}:${n}`;
    if (k === rackKey.current) return;
    (async () => {
      const hs: string[] = (await readGame.tileHandles(id, seat)).map(String).slice(0, n);
      if (!n || !hs.every(isSet)) return;
      rackKey.current = k;
      try {
        const v = await userDecrypt(session.key, hs);
        setRack(hs.map((h) => letterOf(v[h.toLowerCase()])));
        sfx.tile(3);
      } catch (e) {
        rackKey.current = "";
        console.warn("rack", e);
      }
    })();
  }, [session, t, playing, seat, id]);

  useEffect(() => {
    if (t?.status === Status.Bidding && t.claim === "" && t.round > 0) {
      setWord("");
      if (t.round > 1 || moves.length === 0) setTimeout(() => say(lines.deal()), verdict ? 6500 : 300);
    }
  }, [t?.round]); // eslint-disable-line react-hooks/exhaustive-deps

  // the caller's browser runs the encrypted letter count and posts the verdict (Ijapa's server also helps)
  useEffect(() => {
    if (!session || !t || !playing || helping.current) return;
    const mine = t.caller === seat;
    const stalled = now - t.lastAction > 8;
    if (!(t.status === Status.Checking || t.status === Status.Revealing) || !(mine || stalled)) return;
    helping.current = true;
    (async () => {
      try {
        const fresh = await getTable(id);
        if (fresh.status === Status.Checking) {
          await (await session.game.tally(id, { gasLimit: GAS.tally })).wait();
        } else if (fresh.status === Status.Revealing) {
          const h = String(await readGame.truthHandle(id));
          const r = await publicDecrypt([h]);
          if ((await getTable(id)).status !== Status.Revealing) return;
          await (await session.game.resolve(id, r.abi, r.proof, { gasLimit: GAS.resolve })).wait();
        }
      } catch (e) {
        console.warn("helper", e);
      } finally {
        helping.current = false;
        refresh();
      }
    })();
  }, [session, t, playing, seat, now, id, refresh]);

  const run = async (label: string, f: () => Promise<void>) => {
    if (!session) return connect();
    setBusy(label);
    try {
      await f();
      await refresh();
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    } finally {
      setBusy("");
    }
  };

  const totalTiles = t ? t.tileCount.reduce((a, b) => a + b, 0) : 0;
  const minLen = Math.max(MIN_WORD, (t?.claim.length ?? 0) + 1);
  const maxLen = Math.min(MAX_WORD, totalTiles);
  const problem = useMemo(() => {
    if (!word) return "";
    if (word.length < minLen) return `At least ${minLen} letters`;
    if (word.length > maxLen) return `At most ${maxLen} letters`;
    if (dict && !dict.has(word)) return "Not in the dictionary";
    return "";
  }, [word, minLen, maxLen, dict]);
  const myCover = useMemo(() => {
    if (!rack || !word) return 0;
    const pool = [...rack];
    let n = 0;
    for (const c of word) {
      const i = pool.indexOf(c);
      if (i >= 0) {
        n++;
        pool.splice(i, 1);
      }
    }
    return n;
  }, [rack, word]);

  const type = (v: string) => {
    const clean = v.toUpperCase().replace(/[^A-Z]/g, "").split("").filter((c) => LETTERS.includes(c)).join("").slice(0, MAX_WORD);
    if (clean.length > word.length) sfx.tile(clean.length);
    setWord(clean);
  };

  const idea = async () => {
    const words = await commonWords();
    const len = minLen;
    const pool = words.filter((w) => w.length >= len && w.length <= Math.min(len + 1, maxLen));
    const score = (w: string) => {
      const p = [...(rack ?? [])];
      let s = 0;
      for (const c of w) {
        const i = p.indexOf(c);
        if (i >= 0) {
          s++;
          p.splice(i, 1);
        }
      }
      return s + Math.random() * 1.5;
    };
    const best = pool.sort((a, b) => score(b) - score(a))[0];
    if (best) type(best);
  };

  const claim = () =>
    run("Making your claim…", async () => {
      await (await session!.game.claim(id, word, { gasLimit: GAS.claim })).wait();
      setWord("");
    });
  const liar = () =>
    run("LIAR!", async () => {
      sfx.liar();
      await (await session!.game.callLiar(id, { gasLimit: GAS.liar })).wait();
    });
  const join = () => run("Taking a seat…", async () => void (await (await session!.game.joinTable(id, { gasLimit: GAS.join })).wait()));
  const start = () => run("Dealing secret tiles…", async () => void (await (await session!.game.start(id, { gasLimit: GAS.start })).wait()));
  const invite = (a: string) => run("Calling a house player…", async () => void (await (await session!.game.invite(id, a, { gasLimit: GAS.invite })).wait()));
  const timeout = () => run("Waking them up…", async () => void (await (await session!.game.timeout(id, { gasLimit: GAS.timeout })).wait()));

  if (!t) return <p className="panel center busy">Opening table #{id}…</p>;
  if (t.status === Status.None) return <p className="panel">Table #{id} doesn't exist.</p>;

  // ───────── lobby ─────────
  if (t.status === Status.Lobby) {
    const share = `${location.origin}${location.pathname}#/t/${id}`;
    const isHost = same(t.host, me);
    const canJoin = !playing && t.players.length < t.seats;
    const freeBots = BOTS.filter((b) => !t.players.some((p) => same(p, b.address)));
    return (
      <main className="panel lobby">
        <h2>Table #{id}</h2>
        <div className="lobby-seats">
          {Array.from({ length: t.seats }, (_, i) => (
            <div key={i} className={`lobby-seat ${t.players[i] ? "taken" : ""}`}>
              {t.players[i] ? (
                <>
                  <Avatar addr={t.players[i]} size={52} />
                  <b>
                    <Name addr={t.players[i]} me={me} />
                  </b>
                </>
              ) : (
                <>
                  <span className="avatar empty">?</span>
                  <span className="dim">
                    waiting <Dots />
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
        {isHost && !t.inviteOnly && (
          <>
            <p>Send this link to your friends:</p>
            <div className="share">
              <input readOnly value={share} onFocus={(e) => e.target.select()} />
              <button className="btn ghost" onClick={() => (navigator.clipboard.writeText(share), setToast({ kind: "info", text: "Link copied. Go invite some liars." }))}>
                Copy
              </button>
            </div>
          </>
        )}
        {isHost && freeBots.length > 0 && t.players.length < t.seats && (
          <div className="actions">
            {freeBots.map((b) => (
              <button key={b.address} className="btn ghost small" disabled={!!busy} onClick={() => invite(b.address)} title={b.style}>
                + {b.emoji} {b.name}
              </button>
            ))}
          </div>
        )}
        {t.inviteOnly && isHost && (
          <p className="dim">
            The house players are walking in <Dots />
          </p>
        )}
        <div className="actions">
          {canJoin && (
            <button className="btn big" onClick={session ? join : connect} disabled={!!busy}>
              {session ? "🪑 Take a seat" : "Connect to join"}
            </button>
          )}
          {isHost && t.players.length >= 2 && (
            <button className="btn" onClick={start} disabled={!!busy}>
              Start with {t.players.length} players
            </button>
          )}
        </div>
        <p className="dim">The game starts when every seat is taken{isHost ? " — or when you hit start" : ""}.</p>
        {busy && <p className="busy">{busy}</p>}
      </main>
    );
  }

  // ───────── the table ─────────
  const myTurn = playing && t.status === Status.Bidding && t.turn === seat;
  const timeLeft = Math.max(0, Math.ceil(t.lastAction + TURN_TIMEOUT - now));
  const roundMoves = moves.filter(
    (m): m is Extract<Move, { kind: "claim" | "liar" }> => m.round === t.round && (m.kind === "claim" || m.kind === "liar"),
  );
  const done = t.status === Status.Done;

  return (
    <main className="table">
      <div className="table-head">
        <span>
          Table #{id} · <b>Round {t.round}</b>
        </span>
        {!done && <span className="dim">📚 {totalTiles} secret letters in the Book Drop</span>}
      </div>

      {/* players */}
      <div className="seats-row">
        {t.players.map((p, s) => {
          const out = t.lives[s] === 0;
          const onTurn = t.status === Status.Bidding && t.turn === s;
          return (
            <div key={p} data-seat={s} className={`seat-card ${onTurn ? "turn" : ""} ${out ? "out" : ""} ${s === seat ? "me" : ""}`}>
              {bubbles[s] && <div className="speech">{bubbles[s]}</div>}
              <Avatar addr={p} size={50} ring={onTurn} />
              <b className="pname">
                <Name addr={p} me={me} />
              </b>
              <Hearts n={t.lives[s]} />
              <span className="dropped">{out ? "" : `📚 ${t.tileCount[s]} in the box`}</span>
              {onTurn && (
                <span className="timer">
                  {s === seat ? "your turn" : <>thinking <Dots /></>} · {timeLeft}s
                </span>
              )}
              {out && <span className="ko">OUT</span>}
            </div>
          );
        })}
      </div>

      {/* the claim */}
      <section className="center-stage">
        {done ? (
          <EndScreen t={t} me={me} session={session} setToast={setToast} />
        ) : (
          <>
            <BookDrop
              count={totalTiles}
              dropKey={t.round}
              state={t.status === Status.Checking || t.status === Status.Revealing ? "shaking" : ""}
            />
            {t.claim ? (
              <>
                <p className="claim-by">
                  <Avatar addr={t.players[t.claimer]} size={26} /> <Name addr={t.players[t.claimer]} me={me} /> say
                  {same(t.players[t.claimer], me) ? "" : "s"} the Book Drop can spell
                </p>
                <Word word={t.claim} size="l" state="new" />
                {playing && t.status === Status.Bidding && t.claimer !== seat && t.lives[seat] > 0 && (
                  <div className="believe">
                    {votes[`${t.round}:${t.claim}`] === undefined ? (
                      <>
                        <span>Do you believe it?</span>
                        <button className="btn small ghost" onClick={() => vote(true)}>
                          👍 Believe
                        </button>
                        <button className="btn small ghost" onClick={() => vote(false)}>
                          👎 It's a lie
                        </button>
                      </>
                    ) : (
                      <span>
                        Your gut says: <b>{votes[`${t.round}:${t.claim}`] ? "👍 true" : "👎 a lie"}</b> — we'll see when the box opens.
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              t.status === Status.Bidding && (
                <p className="claim-by big">
                  Everyone dropped their letters in. <Name addr={t.players[t.turn]} me={me} /> {same(t.players[t.turn], me) ? "go" : "goes"} first: a word of{" "}
                  {MIN_WORD}+ letters that's in the box.
                </p>
              )
            )}
          </>
        )}
        {t.status === Status.Checking && (
          <div className="checking">
            <p>
              🔐 Checking the Book Drop without opening it — {t.tallied}/{t.players.length} <Dots />
            </p>
            <div className="progress">
              <i style={{ width: `${(t.tallied / t.players.length) * 100}%` }} />
            </div>
            <p className="dim">The chain counts the letters inside while they stay encrypted. Nobody peeks.</p>
          </div>
        )}
        {t.status === Status.Revealing && (
          <p className="checking">
            ⚖️ The verdict is being unsealed <Dots />
          </p>
        )}
        {!done && t.status === Status.Bidding && !myTurn && timeLeft === 0 && playing && (
          <button className="btn ghost small" onClick={timeout} disabled={!!busy}>
            ⏰ Time's up for <Name addr={t.players[t.turn]} me={me} />
          </button>
        )}
      </section>

      {/* my rack + controls */}
      {playing && !done && (
        <section className={`my-area ${myTurn ? "active" : ""}`}>
          <div className="rack">
            <span className="rack-label">You dropped these · only you can see them</span>
            {gut.total > 0 && (
              <span className="gut" title="How often your 👍/👎 guesses were right">
                🕵️ Lie detector: {gut.right}/{gut.total}
              </span>
            )}
            <div className="rack-tiles">
              {rack
                ? rack.map((c, i) => (
                    <Tile key={`${t.round}-${i}`} ch={c} size="l" delay={i * 80} state={word.includes(c) ? "used" : ""} onClick={myTurn ? () => type(word + c) : undefined} />
                  ))
                : t.lives[seat] > 0 && (
                    <span className="dim">
                      Remembering what you dropped <Dots />
                    </span>
                  )}
              {t.lives[seat] === 0 && <span className="dim">You're out — watch the others lie.</span>}
            </div>
          </div>

          {myTurn && (
            <div className="controls">
              <div className="word-input">
                <input
                  value={word}
                  placeholder={`Type a ${minLen}+ letter word`}
                  onChange={(e) => type(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !problem && word && claim()}
                  autoFocus
                />
                <button className="btn ghost small" onClick={idea} title="Suggest a word">
                  💡
                </button>
              </div>
              <p className={`hint ${problem ? "bad" : word ? "ok" : ""}`}>
                {problem ||
                  (word
                    ? `You dropped ${myCover} of these ${word.length} letters. ${myCover === word.length ? "Safe!" : "The rest must be in the box from others…"}`
                    : `A word that's in the box, longer than ${t.claim || "nothing"}. Up to ${maxLen} letters.`)}
              </p>
              <div className="actions">
                <button className="btn big" onClick={claim} disabled={!!busy || !word || !!problem}>
                  📣 Claim {word || "word"}
                </button>
                {t.claim && (
                  <button className="btn big liar" onClick={liar} disabled={!!busy}>
                    🚨 LIAR!
                  </button>
                )}
              </div>
            </div>
          )}
          {!myTurn && t.status === Status.Bidding && (
            <p className="dim center">
              Waiting for <Name addr={t.players[t.turn]} me={me} /> <Dots />
            </p>
          )}
          {busy && <p className="busy">{busy}</p>}
        </section>
      )}
      {!session && !done && (
        <p className="center">
          <button className="btn" onClick={connect}>
            Connect to see your tiles
          </button>
        </p>
      )}

      {/* this round */}
      {roundMoves.length > 0 && (
        <section className="panel story">
          <h3>Round {t.round}</h3>
          {roundMoves.map((m, i) => (
            <div key={i} className="line">
              <Avatar addr={t.players[m.seat]} size={22} /> <Name addr={t.players[m.seat]} me={me} />{" "}
              {m.kind === "claim" ? (
                <>
                  claimed <Word word={m.word} size="s" stagger={0} />
                </>
              ) : (
                <b className="liar-word">called LIAR!</b>
              )}
            </div>
          ))}
        </section>
      )}

      {liarFlash && (
        <div className="liar-flash">
          <Avatar addr={t.players[liarFlash.seat]} size={90} />
          <h1>LIAR!</h1>
          <p>
            <Name addr={t.players[liarFlash.seat]} me={me} /> doesn't believe <Name addr={t.players[liarFlash.claimer]} me={me} />'s <b>{liarFlash.word}</b>
          </p>
        </div>
      )}

      {verdict && <VerdictView key={`${verdict.move.round}`} v={verdict} t={t} me={me} gut={roundGut} onClose={() => setVerdict(null)} />}
    </main>
  );
}

function VerdictView({ v, t, me, gut, onClose }: { v: Verdict; t: TableView; me: string; gut: Gut | null; onClose: () => void }) {
  const [stage, setStage] = useState(0);
  // the page re-renders every second (turn clock): keep the latest close handler without restarting the timers
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const a = setTimeout(() => setStage(1), 2300);
    const b = setTimeout(() => setStage(2), 3500);
    const c = setTimeout(() => close.current(), 11000);
    return () => [a, b, c].forEach(clearTimeout);
  }, [v.move]);
  const { move } = v;
  const loserName = useName(t.players[move.loser]);
  // highlight the letters that spell the word, rack by rack
  const marks = useMemo(() => {
    if (!v.shown) return null;
    const need = [...move.word];
    return v.shown.map((rack) =>
      rack.map((c) => {
        const i = need.indexOf(c);
        if (i >= 0) {
          need.splice(i, 1);
          return true;
        }
        return false;
      }),
    );
  }, [v.shown, move.word]);
  const all = v.shown?.flat() ?? [];
  return (
    <div className="modal verdict" onClick={onClose}>
      <div className="panel verdict-card">
        <button className="close-x" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <p className="dim">Can the Book Drop spell…</p>
        <Word word={move.word} size="l" state={stage >= 1 ? (move.truth ? "hit" : "miss") : ""} />
        {stage === 0 && (
          <p className="drum">
            🥁 checking inside the Book Drop <Dots />
          </p>
        )}
        {stage >= 1 && <div className={`stamp ${move.truth ? "true" : "false"}`}>{move.truth ? "TRUE" : "LIE!"}</div>}
        {stage >= 2 && (
          <>
            <p className="loser-line">
              💔 {same(t.players[move.loser], me) ? "You lose" : `${loserName} loses`} a life
              {move.truth ? " for a wrong LIAR call." : " for lying."}
            </p>
            <p className="dim">What was in the box:</p>
            <div className="showdown">
              {t.players.map((p, s) =>
                v.shown && v.shown[s]?.length ? (
                  <div key={p} className="show-rack">
                    <span className="who-s">
                      <Avatar addr={p} size={22} /> <Name addr={p} me={me} />
                    </span>
                    <span className="rack-tiles">
                      {v.shown[s].map((c, k) => (
                        <Tile key={k} ch={c} size="s" state={marks?.[s][k] ? "hit" : ""} delay={k * 60} />
                      ))}
                    </span>
                  </div>
                ) : null,
              )}
              {!v.shown && (
                <p className="dim">
                  Opening the Book Drop <Dots />
                </p>
              )}
              {v.shown && <p className="dim">{spellable(move.word, all) === move.truth ? "✔ Matches the revealed tiles." : "✘ Mismatch!"}</p>}
            </div>
            {gut && (
              <p className="gut-line">
                🕵️ Your gut this round: <b>{gut.right}/{gut.total}</b> right {gut.right === gut.total ? "— sharp!" : gut.right === 0 ? "— fooled!" : ""}
              </p>
            )}
            <p className="tap-hint">Tap anywhere to keep playing</p>
          </>
        )}
      </div>
    </div>
  );
}

function EndScreen({ t, me, session, setToast }: { t: TableView; me: string; session: Session | null; setToast: (x: Toast) => void }) {
  const won = same(t.winner, me);
  const wName = useName(t.winner);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const x = setTimeout(() => {
      if (won) sfx.victory();
      else sfx.defeat();
      const b = botOf(t.winner);
      if (b) say(botSay(b.name, "win"), b.name);
      else say(lines.win(won ? "You" : wName));
      session?.refreshProfile();
    }, 1200);
    return () => clearTimeout(x);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const again = async () => {
    if (!session) return;
    setBusy(true);
    try {
      const others = t.players.filter((p) => !same(p, me));
      const bots = others.filter((p) => botOf(p));
      const rc = await (await session.game.createTable(t.players.length, bots.length === others.length ? bots : [], { gasLimit: GAS.create })).wait();
      location.hash = `#/t/${createdId(rc)}`;
    } catch (e) {
      setToast({ kind: "error", text: friendlyError(e) });
    } finally {
      setBusy(false);
    }
  };
  const tweet = won
    ? `I just won a game of Lie-brary 📚🤥 — a bluffing word game where nobody (not even the server) can see your letters, thanks to @zama_fhe. Who wants to lie to me next?`
    : `Got out-lied in Lie-brary 📚🤥 — a bluffing word game with encrypted tiles on @zama_fhe. Rematch?`;
  return (
    <div className="end">
      <Confetti on={won} />
      <Avatar addr={t.winner} size={96} ring />
      <h1 className={won ? "victory" : ""}>{won ? "YOU WIN!" : `${wName} wins!`}</h1>
      <p className="dim">Last liar standing.</p>
      <div className="actions">
        {session && t.players.some((p) => same(p, me)) && (
          <button className="btn big" onClick={again} disabled={busy}>
            🔁 Play again
          </button>
        )}
        <a className="btn ghost" target="_blank" href={`https://x.com/intent/post?text=${encodeURIComponent(tweet)}&url=${encodeURIComponent(location.origin)}`}>
          Share on X
        </a>
        <a className="btn ghost" href="#/">
          Home
        </a>
      </div>
    </div>
  );
}

