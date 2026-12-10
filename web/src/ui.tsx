import { useEffect, useRef, useState } from "react";
import { START_LIVES, avatarOf, botOf } from "./config";
import { settings, setSetting, startMusic } from "./sfx";
import { type Profile, getProfile, short } from "./chain";

export type Toast = { kind: "info" | "error"; text: string } | null;

/** A letter on a book spine. Each letter keeps its own cloth colour, so a word reads like a row of books. */
export function Tile(props: {
  ch?: string;
  hidden?: boolean;
  size?: "s" | "m" | "l";
  state?: "" | "used" | "hit" | "miss" | "pressed" | "new";
  onClick?: () => void;
  delay?: number;
  title?: string;
}) {
  const { ch, hidden, size = "m", state = "", onClick, delay = 0, title } = props;
  const cloth = ch ? (ch.charCodeAt(0) * 7) % 6 : 0;
  return (
    <span
      className={`tile book c${cloth} ${size} ${hidden ? "hidden" : ""} ${state} ${onClick ? "clickable" : ""}`}
      style={{ animationDelay: `${delay}ms` }}
      onClick={onClick}
      title={title}
    >
      <b>{hidden ? "" : ch}</b>
    </span>
  );
}

export function Word({ word, size = "l", state = "", stagger = 70 }: { word: string; size?: "s" | "m" | "l"; state?: "" | "hit" | "miss" | "new"; stagger?: number }) {
  return (
    <span className="word">
      {[...word].map((c, i) => (
        <Tile key={`${word}-${i}`} ch={c} size={size} state={state} delay={i * stagger} />
      ))}
    </span>
  );
}

export function Hearts({ n, max = START_LIVES }: { n: number; max?: number }) {
  return (
    <span className="hearts">
      {Array.from({ length: max }, (_, i) => (
        <i key={i} className={i < n ? "on" : "off"}>
          {i < n ? "❤️" : "🖤"}
        </i>
      ))}
    </span>
  );
}

export function useName(addr: string) {
  const [p, setP] = useState<Profile>();
  useEffect(() => {
    if (addr && !/^0x0+$/.test(addr) && !botOf(addr)) getProfile(addr).then(setP).catch(() => {});
  }, [addr]);
  const bot = botOf(addr);
  return bot ? bot.name : p?.name || (addr ? short(addr) : "");
}

export function Name({ addr, me }: { addr: string; me?: string }) {
  const n = useName(addr);
  if (me && addr.toLowerCase() === me.toLowerCase()) return <>You</>;
  return <>{n}</>;
}

export function Avatar({ addr, size = 44, ring }: { addr: string; size?: number; ring?: boolean }) {
  return (
    <span className={`avatar ${ring ? "ring" : ""}`} style={{ width: size, height: size, fontSize: size * 0.58 }}>
      {avatarOf(addr)}
    </span>
  );
}

export function SoundToggles() {
  const [, force] = useState(0);
  const t = (k: "music" | "sfx" | "voice") => {
    setSetting(k, !settings[k]);
    force((x) => x + 1);
  };
  return (
    <span className="toggles">
      <button className={settings.music ? "on" : ""} onClick={() => t("music")} title="Music">
        🥁
      </button>
      <button className={settings.sfx ? "on" : ""} onClick={() => t("sfx")} title="Sound effects">
        🔊
      </button>
      <button className={settings.voice ? "on" : ""} onClick={() => t("voice")} title="Voices">
        🗣️
      </button>
    </span>
  );
}

/** Browsers block audio until the first click: start the music then. */
export function useFirstGesture() {
  useEffect(() => {
    const f = () => {
      startMusic();
      removeEventListener("pointerdown", f);
    };
    addEventListener("pointerdown", f);
    return () => removeEventListener("pointerdown", f);
  }, []);
}

export function Confetti({ on }: { on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!on || !ref.current) return;
    const cv = ref.current;
    const g = cv.getContext("2d")!;
    cv.width = innerWidth;
    cv.height = innerHeight;
    const colors = ["#f2c96b", "#fff6d5", "#7ee0a1", "#ff8a7a", "#9b8cff", "#56ccf2"];
    const parts = Array.from({ length: 200 }, () => ({
      x: Math.random() * cv.width,
      y: -20 - Math.random() * cv.height * 0.6,
      vx: (Math.random() - 0.5) * 3,
      vy: 2 + Math.random() * 4,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      s: 6 + Math.random() * 8,
      c: colors[Math.floor(Math.random() * colors.length)],
      ch: "LIEBRAY"[Math.floor(Math.random() * 7)],
    }));
    let raf = 0;
    const t0 = performance.now();
    const loop = (t: number) => {
      g.clearRect(0, 0, cv.width, cv.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.vr;
        p.vy += 0.03;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.r);
        g.fillStyle = p.c;
        g.font = `bold ${p.s * 1.6}px Nunito`;
        g.fillText(p.ch, 0, 0);
        g.restore();
      }
      if (t - t0 < 6000) raf = requestAnimationFrame(loop);
      else g.clearRect(0, 0, cv.width, cv.height);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return <canvas ref={ref} className="confetti" />;
}

export function Dots() {
  return (
    <span className="dots">
      <i />
      <i />
      <i />
    </span>
  );
}

/**
 * The Book Drop: the wooden returns box in the middle of the desk. Every player's secret letters go in;
 * nobody can see inside. `dropKey` changing replays the drop (books falling into the slot).
 */
export function BookDrop(props: { count: number; dropKey?: string | number; size?: "s" | "m"; state?: "" | "shaking" | "open" }) {
  const { count, dropKey, size = "m", state = "" } = props;
  const falling = Math.min(count, 12);
  return (
    <div className={`bookdrop ${size} ${state}`}>
      <div className="drop-air" key={dropKey}>
        {Array.from({ length: falling }, (_, i) => (
          <span
            key={i}
            className={`fall tile book hidden s c${i % 6}`}
            style={{ left: `${12 + ((i * 37) % 76)}%`, animationDelay: `${i * 110}ms`, rotate: `${((i * 53) % 40) - 20}deg` }}
          >
            <b />
          </span>
        ))}
      </div>
      <div className="box">
        <span className="slot" />
        <span className="plate">BOOK DROP</span>
        <span className="count">
          {count} book{count === 1 ? "" : "s"} inside
        </span>
      </div>
    </div>
  );
}
