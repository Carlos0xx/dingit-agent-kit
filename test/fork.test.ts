// A run against a real 97 fork: FORK_RPC=http://127.0.0.1:8545 node --test test/fork.test.ts (anvil --fork-url <bsc testnet rpc>). Skipped otherwise.
import { strict as a } from "node:assert";
import { test } from "node:test";
import { createPublicClient, http } from "viem";
import type { PublicClient } from "viem";
import { connect, prepareLaunch } from "../src/prepare.ts";

const rpc = process.env.FORK_RPC;

test("on a 97 fork a launch prepares and simulates against the real factory", { skip: !rpc }, async () => {
  const client = createPublicClient({ transport: http(rpc) }) as PublicClient;
  const ctx = await connect(client);
  a.equal(ctx.chain.id, 97);
  const from = (process.env.FORK_FROM ?? "0x000000000000000000000000000000000000dEaD") as `0x${string}`;
  const p = await prepareLaunch(ctx, { name: "Kit Test", symbol: "KIT", firstBuy: "0.01", from });
  a.equal(p.steps[0]?.to, ctx.chain.factory);
  a.equal(typeof p.simulation.ok, "boolean");
});
