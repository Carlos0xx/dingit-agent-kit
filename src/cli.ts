#!/usr/bin/env node
// dingit: launch, buy and sell from the command line, and run the local MCP server. Testnet or a fork by default; mainnet only with --mainnet.
// The key is read from DINGIT_PRIVATE_KEY (never a flag: a flag lands in shell history and process lists) and is never printed or stored.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createPublicClient, createWalletClient, http } from "viem";
import type { Address, Hex, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { KitError } from "./chains.ts";
import { serve, toJson } from "./mcp.ts";
import { connect, createdToken, plainRevert, prepareBuy, prepareLaunch, prepareSell } from "./prepare.ts";
import type { Prepared } from "./prepare.ts";
import { bnb, capsFromEnv, checkSpend, recordSpend } from "./spend.ts";
import type { Caps } from "./spend.ts";

const USAGE = `dingit: launch, buy and sell DingIt coins from a terminal or an agent

  dingit launch --file coins.json      launch each coin in the file ([{ "name", "symbol", "description"?, "image"?, "firstBuy"? }, ...]; the image and
                                       description are uploaded to DingIt first (an image path or https address)
  dingit buy  --token 0x.. --amount 0.05      buy with BNB
  dingit sell --token 0x.. --tokens 1000      sell a coin
  dingit mcp                           run the local MCP server on stdio (prepare_launch, prepare_buy, prepare_sell; unsigned transactions only)

options
  --rpc URL            your own RPC (or DINGIT_RPC_URL). Default: the public testnet RPC, which rate-limits
  --dry-run            simulate and print the cost; send nothing
  --mainnet            allow BNB Smart Chain mainnet (also needs --max-spend and --max-spend-day)
  --max-spend BNB      cap per transaction     --max-spend-day BNB   cap per day
  --slippage BPS       buy/sell slippage in basis points (default 100)
  --factory 0x..       the factory of your fork, when the chain's deployment is not built in
  --api URL            DingIt's api for the image and description upload (or DINGIT_API_URL); built in for testnet
  --no-upload          launch without uploading the image and description (the coin then shows only a name and a ticker)

the key: set DINGIT_PRIVATE_KEY in the environment. Never pass a key as an argument. Without a key, or with --dry-run, nothing is sent.
DingIt does not vet or endorse any coin. Meme coins are volatile and most lose value; an agent can lose money quickly.`;

interface Args {
  cmd: string;
  flags: Record<string, string | true>;
}
const VALUE_FLAGS = new Set([
  "file",
  "token",
  "amount",
  "tokens",
  "rpc",
  "max-spend",
  "max-spend-day",
  "slippage",
  "factory",
  "api",
]);
const BOOL_FLAGS = new Set(["dry-run", "mainnet", "no-upload", "help"]);

export function parseArgs(argv: string[]): Args {
  const [cmd = "help", ...rest] = argv;
  const flags: Args["flags"] = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? "";
    if (!a.startsWith("--")) throw new KitError("bad-arg", `Unexpected argument ${a}.`);
    const k = a.slice(2);
    if (/key|secret|mnemonic|seed/i.test(k))
      throw new KitError(
        "key-flag",
        "Keys are never read from flags. Set DINGIT_PRIVATE_KEY in the environment.",
      );
    if (BOOL_FLAGS.has(k)) flags[k] = true;
    else if (VALUE_FLAGS.has(k)) {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new KitError("bad-arg", `--${k} needs a value.`);
      flags[k] = v;
    } else throw new KitError("bad-arg", `Unknown option --${k}.`);
  }
  return { cmd, flags };
}

const str = (f: Args["flags"], k: string): string | undefined =>
  typeof f[k] === "string" ? f[k] : undefined;

export function capsOf(f: Args["flags"], env: NodeJS.ProcessEnv = process.env): Caps {
  const e = capsFromEnv(env);
  return {
    perTx: str(f, "max-spend") ? bnb(str(f, "max-spend") as string) : e.perTx,
    perDay: str(f, "max-spend-day") ? bnb(str(f, "max-spend-day") as string) : e.perDay,
  };
}

async function sendAll(
  client: PublicClient,
  rpc: string,
  p: Prepared,
  caps: Caps,
  mainnet: boolean,
): Promise<{ hash: Hex; logs: readonly { data: Hex; topics: readonly Hex[] }[] }[]> {
  const key = process.env.DINGIT_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
    throw new KitError(
      "no-key",
      "Set DINGIT_PRIVATE_KEY (0x plus 64 hex characters) to send. Use --dry-run to only prepare.",
    );
  const account = privateKeyToAccount(key as Hex);
  const wallet = createWalletClient({ account, transport: http(rpc) });
  checkSpend(p.spend, caps, { mainnet });
  const out = [];
  for (const s of p.steps) {
    const hash = await wallet.sendTransaction({ chain: null, to: s.to, data: s.data, value: s.value });
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new KitError("reverted", `Transaction ${hash} reverted.`);
    if (s.value > 0n) recordSpend(s.value);
    out.push({ hash, logs: r.logs as never });
  }
  return out;
}

export async function main(
  argv: string[],
  print: (s: string) => void = (s) => process.stdout.write(`${s}\n`),
): Promise<number> {
  const { cmd, flags } = parseArgs(argv);
  if (cmd === "help" || flags.help) {
    print(USAGE);
    return 0;
  }
  const rpc = str(flags, "rpc") ?? process.env.DINGIT_RPC_URL ?? "https://bsc-testnet-rpc.publicnode.com";
  const opts = {
    mainnet: flags.mainnet === true,
    factory: str(flags, "factory") as Address | undefined,
    api: str(flags, "api") ?? process.env.DINGIT_API_URL,
  };
  if (cmd === "mcp") {
    await serve(rpc, opts);
    return 0;
  }
  const client = createPublicClient({ transport: http(rpc) }) as PublicClient;
  const ctx = await connect(client, opts);
  const caps = capsOf(flags);
  const dry = flags["dry-run"] === true;
  const slippageBps = str(flags, "slippage") ? Number(str(flags, "slippage")) : undefined;
  const from =
    process.env.DINGIT_PRIVATE_KEY && /^0x[0-9a-fA-F]{64}$/.test(process.env.DINGIT_PRIVATE_KEY)
      ? privateKeyToAccount(process.env.DINGIT_PRIVATE_KEY as Hex).address
      : (process.env.DINGIT_FROM as Address | undefined);
  const jobs: Prepared[] = [];
  if (cmd === "launch") {
    const file = str(flags, "file");
    if (!file) throw new KitError("bad-arg", "launch needs --file coins.json.");
    const list = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>[];
    if (!Array.isArray(list) || list.length === 0)
      throw new KitError("bad-file", "The file is a non-empty JSON array of coins.");
    for (const c of list) {
      // a relative image path is read from the folder of the coins file; nothing is uploaded on a dry run
      const image =
        typeof c.image === "string" && c.image !== "" && !/^[a-z][a-z0-9+.-]*:\/\//i.test(c.image)
          ? resolve(dirname(file), c.image)
          : c.image;
      jobs.push(
        await prepareLaunch(ctx, { ...c, image, from } as never, {
          upload: !dry && flags["no-upload"] !== true,
          allowFile: true,
        }),
      );
    }
  } else if (cmd === "buy") {
    jobs.push(
      await prepareBuy(ctx, {
        token: str(flags, "token") as Address,
        amount: str(flags, "amount") ?? "",
        slippageBps,
        from,
      }),
    );
  } else if (cmd === "sell") {
    jobs.push(
      await prepareSell(ctx, {
        token: str(flags, "token") as Address,
        tokens: str(flags, "tokens") ?? "",
        slippageBps,
        from,
      }),
    );
  } else throw new KitError("bad-arg", `Unknown command ${cmd}.`);

  const total = jobs.reduce((s, j) => s + j.spend, 0n);
  print(
    `chain ${String(ctx.chain.id)} (${ctx.chain.name}); ${String(jobs.length)} job(s); native spend ${(Number(total) / 1e18).toString()} BNB`,
  );
  for (const j of jobs) for (const w of j.warnings ?? []) print(`warning: ${w}`);
  for (const j of jobs) print(JSON.stringify(toJson(j), null, 2));
  if (jobs.some((j) => !j.simulation.ok)) {
    print("A simulation failed; nothing is sent.");
    return 2;
  }
  if (dry || !process.env.DINGIT_PRIVATE_KEY) {
    print(
      dry
        ? "dry run: nothing sent."
        : "No DINGIT_PRIVATE_KEY: nothing sent (the transactions above are unsigned).",
    );
    return 0;
  }
  for (const j of jobs) {
    for (const r of await sendAll(client, rpc, j, caps, ctx.chain.mainnet)) {
      const token = createdToken(r.logs);
      print(`sent ${r.hash}${token ? ` (new coin ${token})` : ""}`);
    }
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      // a viem error carries calldata and library lines: it goes out as the plain sentence for it
      const text =
        e instanceof KitError
          ? `${e.code}: ${e.message}`
          : typeof (e as { shortMessage?: unknown }).shortMessage === "string"
            ? plainRevert((e as Error).message)
            : (e as Error).message;
      process.stderr.write(`${text}\n`);
      process.exit(1);
    },
  );
}
