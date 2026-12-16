// The default path of a launch (BSC PM R25): the coin's image and description are uploaded to DingIt first and the hash of what was uploaded goes
// into the create call. Nothing here is needed for a coin to be valid: a launch without it shows only a name and a ticker.
import { readFile } from "node:fs/promises";
import type { Hex } from "viem";
import { KitError } from "./chains.ts";
import { metaHashOf } from "./meta.ts";
import type { CoinMeta } from "./meta.ts";

/** the api's own limit (POST /v1/images) */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

export type Fetch = typeof fetch;
export interface Image {
  bytes: Uint8Array;
  mime: string;
}

/** The image type by its first bytes (the api does the same and ignores any declared type); null for anything else, so a non-image is never sent */
export function sniffImage(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]): boolean => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

const bad = (m: string): KitError => new KitError("bad-image", m);

/**
 * An image from an https URL or, when the caller is a person's own CLI, a file path. The local MCP server never reads a path an assistant names
 * (it could send any file on the machine): there only a URL is taken.
 */
export async function loadImage(
  source: string,
  o: { allowFile: boolean; fetch?: Fetch } = { allowFile: false },
): Promise<Image> {
  let bytes: Uint8Array;
  if (/^https:\/\//i.test(source)) {
    let res: Response;
    try {
      res = await (o.fetch ?? fetch)(source, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw bad("The image could not be downloaded from that address.");
    }
    if (!res.ok) throw bad(`The image address answered ${String(res.status)}.`);
    if (res.url && !/^https:\/\//i.test(res.url)) throw bad("The image address redirected away from https.");
    if (Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES)
      throw bad("The image is over 2 MB.");
    bytes = new Uint8Array(await res.arrayBuffer());
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) {
    throw bad("The image address must start with https://.");
  } else if (o.allowFile) {
    try {
      bytes = new Uint8Array(await readFile(source));
    } catch {
      throw bad("The image file could not be read.");
    }
  } else {
    throw bad(
      "Here the image must be an https:// address (a file path is only read by the dingit command line).",
    );
  }
  if (bytes.length > MAX_IMAGE_BYTES) throw bad("The image is over 2 MB.");
  const mime = sniffImage(bytes);
  if (!mime) throw bad("The image must be a png, jpg, gif or webp file.");
  return { bytes, mime };
}

function failed(res: Response, what: string): KitError {
  if (res.status === 413) return new KitError("upload-failed", "The image is over 2 MB.");
  if (res.status === 415)
    return new KitError("upload-failed", "DingIt only takes png, jpg, gif and webp images.");
  if (res.status === 429)
    return new KitError(
      "upload-failed",
      `DingIt asked to slow down while uploading ${what}. Try again in a minute.`,
    );
  return new KitError(
    "upload-failed",
    `DingIt could not take the ${what} (the api answered ${String(res.status)}). Try again, or launch without it (it only gives the coin a cover and a story).`,
  );
}

const trim = (api: string): string => api.replace(/\/+$/, "");

/** Uploads the image; returns the path the metadata's cover uses (/v1/images/<id>.webp) */
export async function uploadImage(api: string, img: Image, f: Fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([img.bytes as unknown as ArrayBuffer], { type: img.mime }), "cover");
  let res: Response;
  try {
    res = await f(`${trim(api)}/v1/images`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new KitError("upload-failed", "DingIt's api could not be reached to upload the image.");
  }
  if (!res.ok) throw failed(res, "image");
  const url = ((await res.json()) as { url?: unknown }).url;
  if (typeof url !== "string" || !/^\/v1\/images\/[0-9a-f]{64}\.webp$/.test(url))
    throw new KitError("upload-failed", "DingIt's api answered the image upload with something unexpected.");
  return url;
}

/** Uploads the metadata body; the hash the api returns must be the one the kit computed, or the launch would point at nothing */
export async function uploadMeta(api: string, meta: CoinMeta, f: Fetch = fetch): Promise<Hex> {
  const local = metaHashOf(meta);
  let res: Response;
  try {
    res = await f(`${trim(api)}/v1/meta`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(meta),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new KitError("upload-failed", "DingIt's api could not be reached to upload the description.");
  }
  if (!res.ok) throw failed(res, "description");
  const got = ((await res.json()) as { metaHash?: unknown }).metaHash;
  if (typeof got !== "string" || got.toLowerCase() !== local.toLowerCase())
    throw new KitError(
      "meta-mismatch",
      "DingIt stored a different metadata hash than the kit computed. Nothing was launched.",
    );
  return local;
}
