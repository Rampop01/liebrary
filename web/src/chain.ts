import { ethers } from "ethers";
import abi from "./abi.json";
import { BAG, CHAIN_HEX, CHAIN_ID, CONTRACT, DEPLOY_BLOCK, RPC_URL } from "./config";

declare global {
  interface Window {
    ethereum?: ethers.Eip1193Provider & { on?: (e: string, f: (...a: unknown[]) => void) => void };
  }
}

export const readProvider = new ethers.JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true });
export const readGame = new ethers.Contract(CONTRACT, abi, readProvider);
export const writeGame = (signer: ethers.Signer) => new ethers.Contract(CONTRACT, abi, signer);

export async function connectWallet(): Promise<ethers.Signer> {
  if (!window.ethereum) throw new Error("No wallet found. Install MetaMask (or any browser wallet) to play.");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (e) {
    if ((e as { code?: number }).code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_HEX,
            chainName: "Sepolia",
            nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: [RPC_URL],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
    } else throw e;
  }
  return new ethers.BrowserProvider(window.ethereum).getSigner();
}

export type TableView = {
  id: number;
  host: string;
  seats: number;
  status: number;
  round: number;
  turn: number;
  claimer: number;
  caller: number;
  tallied: number;
  inviteOnly: boolean;
  lastTruth: boolean;
  lastAction: number;
  winner: string;
  claim: string;
  players: string[];
  lives: number[];
  tileCount: number[];
};

export async function getTable(id: number): Promise<TableView> {
  const t = await readGame.getTable(id);
  return {
    id,
    host: t.host,
    seats: Number(t.seats),
    status: Number(t.status),
    round: Number(t.round),
    turn: Number(t.turn),
    claimer: Number(t.claimer),
    caller: Number(t.caller),
    tallied: Number(t.tallied),
    inviteOnly: t.inviteOnly,
    lastTruth: t.lastTruth,
    lastAction: Number(t.lastAction),
    winner: t.winner,
    claim: t.claim,
    players: [...t.players],
    lives: t.lives.map(Number),
    tileCount: t.tileCount.map(Number),
  };
}

/** Public queries are chunked: free RPCs cap the block range of eth_getLogs. */
export async function logs(filter: ethers.DeferredTopicFilter, from = DEPLOY_BLOCK) {
  const latest = await readProvider.getBlockNumber();
  const out: ethers.EventLog[] = [];
  const step = 45_000;
  for (let f = Math.max(from, 0); f <= latest; f += step) {
    // the last chunk asks for "latest": a node a block behind would reject an explicit head it has not seen
    const to = f + step - 1 >= latest ? "latest" : f + step - 1;
    out.push(...((await readGame.queryFilter(filter, f, to)) as ethers.EventLog[]));
  }
  return out;
}

export type Move =
  | { kind: "claim"; round: number; seat: number; word: string; block: number; i: number }
  | { kind: "liar"; round: number; seat: number; claimer: number; word: string; block: number; i: number }
  | { kind: "resolved"; round: number; word: string; claimer: number; caller: number; truth: boolean; loser: number; block: number; i: number }
  | { kind: "timeout"; round: number; seat: number; block: number; i: number };

/** Everything that happened at a table, in order. */
export async function history(id: number): Promise<Move[]> {
  const [c, l, r, t] = await Promise.all([
    logs(readGame.filters.Claimed(id)),
    logs(readGame.filters.LiarCalled(id)),
    logs(readGame.filters.Resolved(id)),
    logs(readGame.filters.TimedOut(id)),
  ]);
  const mv: Move[] = [
    ...c.map((e) => ({ kind: "claim" as const, round: Number(e.args.round), seat: Number(e.args.seat), word: String(e.args.word), block: e.blockNumber, i: e.index })),
    ...l.map((e) => ({ kind: "liar" as const, round: Number(e.args.round), seat: Number(e.args.caller), claimer: Number(e.args.claimer), word: String(e.args.word), block: e.blockNumber, i: e.index })),
    ...r.map((e) => ({
      kind: "resolved" as const,
      round: Number(e.args.round),
      word: String(e.args.word),
      claimer: Number(e.args.claimer),
      caller: Number(e.args.caller),
      truth: Boolean(e.args.truth),
      loser: Number(e.args.loser),
      block: e.blockNumber,
      i: e.index,
    })),
    ...t.map((e) => ({ kind: "timeout" as const, round: Number(e.args.round), seat: Number(e.args.seat), block: e.blockNumber, i: e.index })),
  ];
  return mv.sort((a, b) => a.block - b.block || a.i - b.i);
}

export async function shownHandles(id: number, seat: number): Promise<string[]> {
  const [hs, n] = await readGame.shownHandles(id, seat);
  return (hs as string[]).slice(0, Number(n)).map(String);
}

export const letterOf = (index: number) => BAG[index] ?? "?";

export async function myTables(me: string): Promise<number[]> {
  const evs = await logs(readGame.filters.Joined(null, me));
  return [...new Set(evs.map((e) => Number(e.args.id)))].sort((a, b) => b - a);
}

export async function openTables(): Promise<TableView[]> {
  const evs = await logs(readGame.filters.TableCreated());
  const ids = evs.filter((e) => !e.args.inviteOnly).map((e) => Number(e.args.id)).sort((a, b) => b - a).slice(0, 15);
  const ts = await Promise.all(ids.map(getTable));
  return ts.filter((t) => t.status === 1 && t.players.length < t.seats);
}

export type Profile = { address: string; name: string; rating: number; wins: number; losses: number; streak: number; bestStreak: number; joined: boolean };

const toProfile = (address: string, p: { name: string; rating: bigint; wins: bigint; losses: bigint; streak: bigint; bestStreak: bigint; joined: boolean }): Profile => ({
  address,
  name: p.name,
  rating: Number(p.rating) || 1000,
  wins: Number(p.wins),
  losses: Number(p.losses),
  streak: Number(p.streak),
  bestStreak: Number(p.bestStreak),
  joined: p.joined,
});

const profileCache = new Map<string, { at: number; p: Promise<Profile> }>();
export function getProfile(address: string, fresh = false): Promise<Profile> {
  const k = address.toLowerCase();
  const hit = profileCache.get(k);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.p;
  const p = readGame.players(address).then((r: Parameters<typeof toProfile>[1]) => toProfile(address, r));
  profileCache.set(k, { at: Date.now(), p });
  p.catch(() => profileCache.delete(k));
  return p;
}

export async function leaderboard(): Promise<Profile[]> {
  const n = Number(await readGame.rosterSize());
  const out: Profile[] = [];
  for (let from = 0; from < n; from += 200) {
    const [addrs, stats] = await readGame.leaderboard(from, 200);
    (addrs as string[]).forEach((a, i) => out.push(toProfile(a, stats[i])));
  }
  return out.sort((a, b) => b.rating - a.rating || b.wins - a.wins);
}

export const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function friendlyError(e: unknown): string {
  const err = e as { shortMessage?: string; reason?: string; message?: string; info?: { error?: { message?: string } } };
  const msg = err.reason ?? err.info?.error?.message ?? err.shortMessage ?? err.message ?? String(e);
  if (/user (rejected|denied)/i.test(msg)) return "You cancelled in your wallet.";
  if (/insufficient funds/i.test(msg)) return "Not enough Sepolia ETH for gas. Top up your game key.";
  if (/NotYourTurn/.test(msg)) return "Not your turn.";
  if (/BadWord/.test(msg)) return "That word isn't allowed (3–8 letters, longer than the last claim, letters from the bag).";
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}
