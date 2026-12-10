// import.meta.env exists under Vite; the bots (Node) read process.env instead
const env: Record<string, string | undefined> =
  (import.meta as unknown as { env?: Record<string, string> }).env ?? (globalThis as { process?: { env: Record<string, string> } }).process?.env ?? {};

export const CHAIN_ID = 11155111;
export const CHAIN_HEX = "0xaa36a7";
export const RPC_URL = env.VITE_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";
export const CONTRACT = (env.VITE_CONTRACT ?? "") as string;
export const DEPLOY_BLOCK = Number(env.VITE_DEPLOY_BLOCK ?? 0);
export const EXPLORER = "https://sepolia.etherscan.io";

/** The 32-tile bag. A tile is an index into it; equal letters sit together. */
export const BAG = "AAAEEEEIIIOOOURRSSTTNNLDCMPHBGYF";
export const LETTERS = [...new Set(BAG)];
export const bagCount = (ch: string) => [...BAG].filter((c) => c === ch).length;
export const MIN_WORD = 3;
export const MAX_WORD = 8;
export const START_LIVES = 3;
export const TURN_TIMEOUT = 180;

// Gas: estimates from a node a block behind can come in short, so FHE-heavy calls get fixed limits.
export const GAS = {
  create: 2_000_000n,
  join: 12_000_000n, // the last to sit down deals everyone's tiles
  claim: 800_000n,
  liar: 3_000_000n,
  tally: 12_000_000n,
  resolve: 12_000_000n, // also deals the next round
  start: 12_000_000n,
  invite: 300_000n,
  timeout: 12_000_000n,
};

export type Bot = { address: string; name: string; emoji: string; style: string; bluff: number; doubt: number };
const BOT_ADDRS = (env.VITE_BOTS ?? "").split(",").filter(Boolean);
export const BOTS: Bot[] = [
  { name: "Ijapa", emoji: "🐢", style: "The cunning tortoise. Rarely lies, never fooled twice.", bluff: 0.15, doubt: 0.5 },
  { name: "Aunty Amebo", emoji: "🦜", style: "Knows everybody's business. Talks a lot, calls LIAR a lot.", bluff: 0.3, doubt: 0.62 },
  { name: "Uncle Cap", emoji: "🧢", style: "Everything he says is cap. Bluffs like breathing.", bluff: 0.6, doubt: 0.42 },
]
  .slice(0, BOT_ADDRS.length)
  .map((b, i) => ({ ...b, address: BOT_ADDRS[i] }));
export const botOf = (a?: string) => BOTS.find((b) => a && b.address.toLowerCase() === a.toLowerCase());

export const AVATARS = ["🦊", "🐼", "🐯", "🐸", "🦁", "🐙", "🦄", "🐵", "🐰", "🐨"];
export const avatarOf = (a: string) => botOf(a)?.emoji ?? AVATARS[parseInt(a.slice(2, 6), 16) % AVATARS.length];

export enum Status {
  None = 0,
  Lobby = 1,
  Bidding = 2,
  Checking = 3,
  Revealing = 4,
  Done = 5,
}

/** Can `word` be spelled from these letters? */
export function spellable(word: string, letters: string[]) {
  const pool = [...letters];
  for (const ch of word) {
    const i = pool.indexOf(ch);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}
