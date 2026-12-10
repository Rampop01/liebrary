import { initSDK, createInstance, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import { ethers } from "ethers";
import { CONTRACT, RPC_URL } from "./config";

let instance: Promise<FhevmInstance> | null = null;

/** One shared FHEVM instance (loads the WASM once). */
export function fhe(): Promise<FhevmInstance> {
  if (!instance) {
    instance = (async () => {
      await initSDK();
      return createInstance({ ...SepoliaConfig, network: RPC_URL });
    })();
    instance.catch(() => (instance = null));
  }
  return instance;
}

export const ZERO_HANDLE = ethers.ZeroHash;
export const isSet = (h: string) => !!h && h !== ZERO_HANDLE;

const toHex = (b: Uint8Array | string) => (typeof b === "string" ? b : ethers.hexlify(b));

type Session = { privateKey: string; publicKey: string; signature: string; start: number; days: number };
const sessions = new Map<string, Session>();

/** Ask the wallet once per session for permission to decrypt this player's own values. */
async function session(signer: ethers.Signer): Promise<Session> {
  const user = (await signer.getAddress()).toLowerCase();
  const key = `lb-session:${user}:${CONTRACT.toLowerCase()}`;
  const cached = sessions.get(key) ?? JSON.parse(sessionStorage.getItem(key) ?? "null");
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.start + cached.days * 86400 > now + 60) {
    sessions.set(key, cached);
    return cached;
  }
  const i = await fhe();
  const kp = i.generateKeypair();
  const start = now;
  const days = 1;
  const eip = i.createEIP712(kp.publicKey, [CONTRACT], start, days);
  const signature = await signer.signTypedData(
    eip.domain as ethers.TypedDataDomain,
    { UserDecryptRequestVerification: [...eip.types.UserDecryptRequestVerification] },
    eip.message as Record<string, unknown>,
  );
  const s: Session = { privateKey: kp.privateKey, publicKey: kp.publicKey, signature, start, days };
  sessions.set(key, s);
  sessionStorage.setItem(key, JSON.stringify(s));
  return s;
}

/** Decrypt values this player is allowed to see. Returns handle -> number. */
export async function userDecrypt(signer: ethers.Signer, handles: string[]): Promise<Record<string, number>> {
  const wanted = [...new Set(handles.filter(isSet))];
  if (!wanted.length) return {};
  const i = await fhe();
  const s = await session(signer);
  const user = await signer.getAddress();
  const res = await i.userDecrypt(
    wanted.map((handle) => ({ handle, contractAddress: CONTRACT })),
    s.privateKey,
    s.publicKey,
    s.signature.replace(/^0x/, ""),
    [CONTRACT],
    user,
    s.start,
    s.days,
  );
  const out: Record<string, number> = {};
  for (const [h, v] of Object.entries(res)) out[h.toLowerCase()] = Number(v as bigint | number | boolean);
  return out;
}

/** Publicly decrypt values the contract opened to everyone (clash results, end-of-match powers). */
export async function publicDecrypt(handles: string[]) {
  const i = await fhe();
  const r = await i.publicDecrypt(handles);
  const values: Record<string, number> = {};
  for (const [h, v] of Object.entries(r.clearValues)) values[h.toLowerCase()] = Number(v as bigint | number | boolean);
  return { values, abi: r.abiEncodedClearValues, proof: r.decryptionProof };
}
