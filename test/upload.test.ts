// R25 / AGENT-COIN-DISPLAY-1: the launch uploads the image and description by default, warns (never blocks) when either is missing, and reads
// a local file only for the command line. Each of these fails without the change.
import { strict as a } from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decodeFunctionData } from "viem";
import { factoryAbi } from "../src/abi.ts";
import { KitError } from "../src/chains.ts";
import { metaHashOf, metaOf } from "../src/meta.ts";
import { NO_META_WARNING, connect, prepareLaunch } from "../src/prepare.ts";
import { loadImage, sniffImage } from "../src/upload.ts";
import { ME, fakeApi, fakeChain } from "./helpers.ts";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const hashOf = (p: { steps: { data: `0x${string}` }[] }): string =>
  String(
    (
      decodeFunctionData({ abi: factoryAbi, data: p.steps.at(-1)!.data }).args as readonly [
        Record<string, unknown>,
      ]
    )[0].metaHash,
  );
const imageFetch =
  (api: ReturnType<typeof fakeApi>): typeof fetch =>
  async (input, init) =>
    String(input).startsWith("https://img.example/")
      ? new Response(PNG, { status: 200 })
      : api.fetch(input, init);

test("an image address and a description are uploaded first, and the launch carries the hash of what was stored", async () => {
  const api = fakeApi();
  const ctx = await connect(fakeChain(97).client);
  const p = await prepareLaunch(
    ctx,
    {
      name: "Ding Coin",
      symbol: "DING",
      description: "one line",
      image: "https://img.example/c.png",
      from: ME,
    },
    { fetch: imageFetch(api) },
  );
  a.deepEqual(
    api.calls.map((c) => c.url.replace(/^.*\/v1/, "/v1")),
    ["/v1/images", "/v1/meta"],
    "the image goes first, then the body that names it",
  );
  const body = JSON.parse(String(api.calls[1]!.body)) as { coverUrl?: string; summary: string };
  a.match(body.coverUrl ?? "", /^\/v1\/images\/[0-9a-f]{64}\.webp$/);
  a.equal(body.summary, "one line");
  a.equal(hashOf(p), metaHashOf(metaOf("Ding Coin", "one line", "", body.coverUrl)));
  a.equal(p.warnings, undefined, "a complete coin has nothing to warn about");
  a.match(p.summary, /description and image are uploaded/);
});

test("a coin with no image or no description still launches, with the one R25 warning line", async () => {
  const noImage = fakeApi();
  const ctx = await connect(fakeChain(97).client);
  const p = await prepareLaunch(
    ctx,
    { name: "A", symbol: "AAA", description: "x", from: ME },
    { fetch: noImage.fetch },
  );
  a.deepEqual(p.warnings, [NO_META_WARNING]);
  a.equal(
    NO_META_WARNING,
    "This coin will show only a name and a ticker. Add `image` and `description` to give it a cover and a story.",
  );
  a.deepEqual(
    noImage.calls.map((c) => c.url.replace(/^.*\/v1/, "/v1")),
    ["/v1/meta"],
    "the description is still uploaded",
  );
  const bare = fakeApi();
  const q = await prepareLaunch(ctx, { name: "B", symbol: "BBB", from: ME }, { fetch: bare.fetch });
  a.deepEqual(q.warnings, [NO_META_WARNING]);
  a.equal(bare.calls.length, 0, "nothing to upload, nothing sent to the api");
  a.equal(q.simulation.ok, true, "a warning is not a block");
});

test("a dry run uploads nothing and says so; a failed upload stops the launch with a plain reason", async () => {
  const api = fakeApi();
  const ctx = await connect(fakeChain(97).client);
  const dry = await prepareLaunch(
    ctx,
    { name: "A", symbol: "AAA", description: "x", image: "https://img.example/c.png", from: ME },
    { upload: false, fetch: imageFetch(api) },
  );
  a.equal(api.calls.length, 0);
  a.ok(dry.warnings?.some((w) => /not uploaded/.test(w)));
  await a.rejects(
    prepareLaunch(
      ctx,
      { name: "A", symbol: "AAA", description: "x", from: ME },
      { fetch: fakeApi({ status: 503 }).fetch },
    ),
    (e: unknown) => e instanceof KitError && e.code === "upload-failed" && /503/.test(e.message),
  );
  await a.rejects(
    prepareLaunch(
      ctx,
      { name: "A", symbol: "AAA", description: "x", from: ME },
      { fetch: fakeApi({ metaHash: "0x" + "00".repeat(32) }).fetch },
    ),
    (e: unknown) => e instanceof KitError && e.code === "meta-mismatch",
  );
});

test("a local file is read only when the caller is the command line, and only if it is an image", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dingit-kit-"));
  const png = join(dir, "c.png");
  const secret = join(dir, "notes.txt");
  writeFileSync(png, PNG);
  writeFileSync(secret, "not an image, never sent");
  a.equal(sniffImage(PNG), "image/png");
  await a.rejects(loadImage(png, { allowFile: false }), /must be an https/);
  a.equal((await loadImage(png, { allowFile: true })).mime, "image/png");
  const api = fakeApi();
  await a.rejects(loadImage(secret, { allowFile: true }), /png, jpg, gif or webp/);
  await a.rejects(loadImage("http://img.example/c.png", { allowFile: true }), /https/);
  const ctx = await connect(fakeChain(97).client);
  await a.rejects(
    prepareLaunch(
      ctx,
      { name: "A", symbol: "AAA", description: "x", image: png, from: ME },
      { fetch: api.fetch },
    ),
    /must be an https/,
  );
  a.equal(api.calls.length, 0, "the MCP path never touched the file or the api");
});
