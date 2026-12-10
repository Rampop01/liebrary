import { ethers } from "ethers";
import abi from "./abi.json";
import { CONTRACT } from "./config";
import { readGame, readProvider } from "./chain";

/**
 * The game key: a small wallet that lives in this browser and plays moves for the player, so a match
 * needs one wallet popup (sign in) instead of one per move. The contract only lets it act inside
 * Lie-brary, for the player that registered it. It holds a little Sepolia ETH for gas.
 */
const slot = (player: string) => `lb-key:${player.toLowerCase()}:${CONTRACT.toLowerCase()}`;

export function localKey(player: string): ethers.Wallet {
  let pk = localStorage.getItem(slot(player));
  if (!pk) {
    pk = ethers.Wallet.createRandom().privateKey;
    localStorage.setItem(slot(player), pk);
  }
  return new ethers.Wallet(pk, readProvider);
}

/** Is this browser's key the one registered on chain for `player`? */
export async function keyReady(player: string): Promise<boolean> {
  const k = localKey(player);
  const onChain: string = await readGame.sessionOf(player);
  return onChain.toLowerCase() === k.address.toLowerCase();
}

export const keyGame = (player: string) => new ethers.Contract(CONTRACT, abi, localKey(player));

export async function keyBalance(player: string): Promise<number> {
  return Number(ethers.formatEther(await readProvider.getBalance(localKey(player).address)));
}

export const FUND = "0.01";
export const LOW = 0.002;
