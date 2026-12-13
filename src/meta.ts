// The coin's metadata hash (api.md section 4): keccak256 of the canonical JSON of the metadata body. The hash goes into the launch transaction;
// the body and image live in DingIt's store, and uploading them is OPTIONAL. A coin launched with a hash nobody uploaded is still a valid coin
// (the site shows the ticker's initial). Same canonical JSON as the DingIt app, so an upload later binds to the same hash.
import { keccak256, toBytes } from "viem";
import type { Hex } from "viem";

export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(",")}}`;
}

export interface CoinMeta {
  kind: "campaign";
  title: string;
  summary: string;
  story: string;
}

/** The metadata body of a creator coin (what POST /v1/meta would accept) */
export function metaOf(name: string, summary: string, story = ""): CoinMeta {
  return { kind: "campaign", title: name, summary: summary || name, story };
}

export const metaHashOf = (meta: CoinMeta): Hex => keccak256(toBytes(canonicalJson(meta)));
