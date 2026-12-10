/**
 * All sound is synthesised live with WebAudio: no audio files.
 * Music is a late-night groove built around a talking drum; the voices use the browser's speech engine.
 */
let ctx: AudioContext | null = null;
let master: GainNode;
let musicBus: GainNode;
const pref = (k: string, d: boolean) => (localStorage.getItem("lb-" + k) ?? (d ? "1" : "0")) === "1";
export const settings = {
  sfx: pref("sfx", true),
  music: pref("music", true),
  voice: pref("voice", true),
};
export function setSetting(k: keyof typeof settings, v: boolean) {
  settings[k] = v;
  localStorage.setItem(`lb-${k}`, v ? "1" : "0");
  if (k === "music") (v ? startMusic : stopMusic)();
  if (k === "voice" && !v) speechSynthesis?.cancel();
}

function ac(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
    musicBus = ctx.createGain();
    musicBus.gain.value = 0.32;
    musicBus.connect(master);
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone(f: number, dur: number, o: { type?: OscillatorType; vol?: number; to?: number; at?: number; bus?: AudioNode } = {}) {
  const c = ac();
  const t = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(f, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.3, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(o.bus ?? master);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function noise(dur: number, o: { vol?: number; at?: number; hp?: number; lp?: number; bus?: AudioNode } = {}) {
  const c = ac();
  const t = c.currentTime + (o.at ?? 0);
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = o.lp ? "lowpass" : "highpass";
  f.frequency.value = o.lp ?? o.hp ?? 800;
  const g = c.createGain();
  g.gain.value = o.vol ?? 0.2;
  src.connect(f).connect(g).connect(o.bus ?? master);
  src.start(t);
}

const on = () => settings.sfx;
const NOTES = [261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3, 784];

export const sfx = {
  click: () => on() && tone(880, 0.06, { type: "triangle", vol: 0.12 }),
  plus: (v: number) => on() && tone(300 + v * 45, 0.08, { type: "triangle", vol: 0.15 }),
  minus: (v: number) => on() && tone(300 + v * 45, 0.08, { type: "sine", vol: 0.12 }),
  select: () => {
    if (!on()) return;
    tone(520, 0.09, { type: "triangle", vol: 0.15 });
    tone(780, 0.12, { type: "triangle", vol: 0.12, at: 0.05 });
  },
  seal: () => {
    if (!on()) return;
    noise(0.5, { vol: 0.18, hp: 1200 });
    tone(200, 0.5, { type: "sawtooth", vol: 0.06, to: 900 });
    tone(1046, 0.4, { type: "sine", vol: 0.12, at: 0.4 });
  },
  drop: () => {
    if (!on()) return;
    tone(140, 0.25, { vol: 0.4, to: 60 });
    noise(0.08, { vol: 0.15, lp: 900 });
  },
  tick: () => on() && tone(1400, 0.03, { type: "square", vol: 0.04 }),
  /** The clash itself: bigger hit for bigger margins. */
  clash: (hint: number) => {
    if (!on()) return;
    noise(0.35 + hint * 0.15, { vol: 0.25 + hint * 0.08, lp: 1800 - hint * 300 });
    tone(110 - hint * 12, 0.4 + hint * 0.2, { vol: 0.5, to: 40 });
    if (hint === 3) tone(55, 0.9, { type: "sawtooth", vol: 0.18, to: 30, at: 0.05 });
    if (hint <= 1) tone(1760, 0.15, { type: "triangle", vol: 0.08, at: 0.1 });
  },
  win: () => {
    if (!on()) return;
    [0, 2, 4, 7].forEach((n, i) => tone(NOTES[n] * 2, 0.22, { type: "triangle", vol: 0.16, at: i * 0.08 }));
  },
  lose: () => {
    if (!on()) return;
    [4, 3, 1, 0].forEach((n, i) => tone(NOTES[n], 0.3, { type: "sine", vol: 0.16, at: i * 0.12 }));
  },
  peek: () => {
    if (!on()) return;
    [7, 8, 7, 5].forEach((n, i) => tone(NOTES[n] * 2, 0.35, { type: "sine", vol: 0.08, at: i * 0.09 }));
  },
  victory: () => {
    if (!on()) return;
    const seq = [0, 2, 4, 5, 4, 5, 7, 8];
    seq.forEach((n, i) => tone(NOTES[n] * 2, 0.3, { type: "triangle", vol: 0.18, at: i * 0.11 }));
    [0, 4, 7].forEach((n) => tone(NOTES[n], 1.4, { type: "sawtooth", vol: 0.05, at: 0.9 }));
    noise(1.2, { vol: 0.08, hp: 5000, at: 0.9 });
  },
  defeat: () => {
    if (!on()) return;
    [5, 4, 2, 1, 0].forEach((n, i) => tone(NOTES[n], 0.45, { type: "sine", vol: 0.14, at: i * 0.18 }));
    tone(65, 1.6, { type: "sawtooth", vol: 0.06, at: 0.6 });
  },
  tile: (i = 0) => on() && tone(520 + i * 60, 0.07, { type: "triangle", vol: 0.13 }),
  claim: () => {
    if (!on()) return;
    [0, 2, 4].forEach((n, i) => tone(NOTES[n] * 2, 0.12, { type: "square", vol: 0.06, at: i * 0.05 }));
    tone(150, 0.18, { vol: 0.3, to: 80, at: 0.12 });
  },
  liar: () => {
    if (!on()) return;
    // a cartoon alarm: two-tone siren + a slap
    for (let i = 0; i < 4; i++) tone(i % 2 ? 660 : 880, 0.14, { type: "sawtooth", vol: 0.09, at: i * 0.14 });
    noise(0.12, { vol: 0.35, lp: 3000 });
    tone(90, 0.3, { vol: 0.5, to: 45 });
  },
  drumroll: (secs = 2.4) => {
    if (!on()) return;
    for (let t = 0; t < secs; t += 0.06) noise(0.05, { vol: 0.05 + (t / secs) * 0.12, lp: 900, at: t });
  },
  truth: () => {
    if (!on()) return;
    [0, 4, 7, 9].forEach((n, i) => tone(NOTES[Math.min(n, 8)] * 2, 0.25, { type: "triangle", vol: 0.15, at: i * 0.07 }));
  },
  busted: () => {
    if (!on()) return;
    tone(220, 0.25, { type: "sawtooth", vol: 0.14, to: 160 });
    tone(165, 0.5, { type: "sawtooth", vol: 0.14, to: 90, at: 0.25 });
    noise(0.3, { vol: 0.1, lp: 600, at: 0.25 });
  },
  heart: () => {
    if (!on()) return;
    tone(330, 0.15, { type: "square", vol: 0.08, to: 200 });
    noise(0.15, { vol: 0.2, hp: 2500, at: 0.12 });
  },
  start: () => {
    if (!on()) return;
    talkDrum(0, 0, 0.7);
    talkDrum(0.18, 1, 0.7);
    talkDrum(0.36, 0, 0.9);
    tone(NOTES[4] * 2, 0.6, { type: "triangle", vol: 0.12, at: 0.5 });
  },
};

// ───────────── music: a slow talking-drum groove under a night pad ─────────────
function talkDrum(at: number, bend: number, vol = 0.5, bus?: AudioNode) {
  // the talking drum's pitch "speaks": a squeezed attack sliding up or down
  const f = bend ? 170 : 120;
  tone(f, 0.28, { vol, to: bend ? 230 : 85, at, bus });
  noise(0.04, { vol: vol * 0.25, lp: 2500, at, bus });
}
let timer: number | undefined;
let step = 0;
const PATTERN = [1, 0, 0, 2, 0, 1, 0, 0, 1, 0, 2, 0, 0, 1, 2, 0]; // 1 low, 2 high
const CHORDS = [
  [220, 261.6, 329.6],
  [196, 246.9, 293.7],
  [174.6, 220, 261.6],
  [196, 246.9, 329.6],
];
export function startMusic() {
  if (!settings.music || timer !== undefined) return;
  ac();
  step = 0;
  timer = window.setInterval(() => {
    const p = PATTERN[step % 16];
    if (p) talkDrum(0, p === 2 ? 1 : 0, 0.32, musicBus);
    if (step % 4 === 2) noise(0.05, { vol: 0.05, hp: 6000, bus: musicBus }); // shaker
    if (step % 32 === 0) {
      const ch = CHORDS[(step / 32) % 4];
      ch.forEach((f) => tone(f, 4.2, { type: "sine", vol: 0.05, bus: musicBus }));
    }
    if (Math.random() < 0.06) tone(3800 + Math.random() * 800, 0.05, { type: "sine", vol: 0.015, bus: musicBus }); // crickets
    step++;
  }, 150);
}
export function stopMusic() {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
}

// ───────────── voices: the narrator, and each house bot ─────────────
const VOICES: Record<string, { names: string[]; rate: number; pitch: number }> = {
  narrator: { names: ["Daniel", "Google UK English Male", "Arthur", "Alex", "Fred"], rate: 1.0, pitch: 0.85 },
  Ijapa: { names: ["Rishi", "Fred", "Google US English"], rate: 0.95, pitch: 1.4 },
  "Aunty Amebo": { names: ["Samantha", "Karen", "Moira", "Tessa", "Google UK English Female"], rate: 1.18, pitch: 1.25 },
  "Uncle Cap": { names: ["Aaron", "Ralph", "Alex", "Google US English"], rate: 1.05, pitch: 0.7 },
};
function pickVoice(names: string[]) {
  const vs = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  for (const n of names) {
    const v = vs.find((x) => x.name.includes(n));
    if (v) return v;
  }
  return vs[0];
}
export function say(text: string, who = "narrator") {
  if (!settings.voice || !text || typeof speechSynthesis === "undefined") return;
  const cfg = VOICES[who] ?? VOICES.narrator;
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(cfg.names);
  if (v) u.voice = v;
  u.rate = cfg.rate;
  u.pitch = cfg.pitch;
  u.volume = 0.95;
  speechSynthesis.speak(u);
}
export const quiet = () => typeof speechSynthesis !== "undefined" && speechSynthesis.cancel();

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
export const lines = {
  deal: () => pick(["Fresh tiles. Nobody can see them. Not even me.", "New round. Lie well.", "Shuffle, deal, and let the lies begin."]),
  claim: (who: string, word: string) => `${who} says: ${word.toLowerCase()}!`,
  liar: (who: string) => pick([`${who} shouts LIAR!`, `LIAR! cries ${who}!`, `${who} isn't having it. LIAR!`]),
  truth: (claimer: string) => pick([`It's true! ${claimer} was honest.`, `True! The word is on the table.`]),
  lie: (claimer: string) => pick([`Busted! ${claimer} was lying.`, `Cap detected! ${claimer} made it up.`, `A lie! ${claimer} loses a life.`]),
  out: (who: string) => `${who} is out of lives.`,
  win: (who: string) => pick([`${who} wins the Lie-brary!`, `${who} is the last liar standing!`]),
  you: () => "Your turn.",
};

/** What the house bots say. Each has its own voice. */
export const botLines: Record<string, Record<string, () => string>> = {
  Ijapa: {
    claim: () => pick(["Trust me.", "Every word I say is honey.", "The tortoise does not lie. Often."]),
    liar: () => pick(["Hmm. I smell a lie.", "Ijapa sees through you.", "Liar. I am sure. Mostly."]),
    caught: () => pick(["Ehn, you caught me.", "Clever, clever."]),
    right: () => pick(["Heh heh. Told you.", "Never doubt the tortoise."]),
    win: () => "The tortoise wins again!",
  },
  "Aunty Amebo": {
    claim: () => pick(["Ah ahn, I have the letters now!", "My dear, it is there. I heard it.", "Ask anybody!"]),
    liar: () => pick(["LIAR! I know your business!", "Ehen? It's a lie! I'm telling everybody!", "Wonderful lie. LIAR!"]),
    caught: () => pick(["Who told you?!", "Aunty is never wrong… except now."]),
    right: () => pick(["I told you! I know everything!", "Gist don't lie!"]),
    win: () => "Aunty Amebo has won. Tell everybody!",
  },
  "Uncle Cap": {
    claim: () => pick(["No cap.", "On my life, it's there.", "Would I lie to you?"]),
    liar: () => pick(["That's cap!", "Cap! Big cap!", "You're capping."]),
    caught: () => pick(["Okay, small cap.", "It was a joke!"]),
    right: () => pick(["See? No cap.", "For once, I was honest."]),
    win: () => "Uncle Cap wins. And that's no cap.",
  },
};
export function botSay(name: string, kind: string) {
  const f = botLines[name]?.[kind];
  return f ? f() : "";
}
