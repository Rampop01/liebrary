/** Dictionaries (public-domain ENABLE list, filtered to bag letters, 3-8 letters). Loaded once. */
let all: Promise<Set<string>> | null = null;
let common: Promise<string[]> | null = null;
const load = (f: string) => fetch(`${import.meta.env.BASE_URL}${f}`).then((r) => r.text()).then((t) => t.split("\n").filter(Boolean));
export const dictionary = () => (all ??= load("words.txt").then((w) => new Set(w)));
export const commonWords = () => (common ??= load("common.txt"));
