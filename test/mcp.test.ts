import { strict as a } from "node:assert";
import { test } from "node:test";
import { CHAINS } from "../src/chains.ts";
import type { TOOLS } from "../src/mcp.ts";
import { handle } from "../src/mcp.ts";
import { ME, TOKEN, fakeChain } from "./helpers.ts";

const call = async (o: Parameters<typeof handle>[0], name: string, args: Record<string, unknown>) =>
  (await handle(o, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as {
    result: { isError?: boolean; content: { text: string }[] };
  };

test("the server lists exactly the three prepare tools, each carrying the safety words, and none takes a key", async () => {
  const o = { client: fakeChain(97).client };
  const r = (await handle(o, { jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result: { tools: typeof TOOLS };
  };
  a.deepEqual(
    r.result.tools.map((t) => t.name),
    ["prepare_launch", "prepare_buy", "prepare_sell"],
  );
  for (const t of r.result.tools) {
    a.match(t.description, /does not vet or endorse any coin/);
    a.match(t.description, /never signs or sends/);
    a.doesNotMatch(JSON.stringify(t.inputSchema), /private|key|secret|mnemonic|seed/i);
  }
  const init = (await handle(o, { jsonrpc: "2.0", id: 2, method: "initialize", params: {} })) as {
    result: { serverInfo: { name: string } };
  };
  a.equal(init.result.serverInfo.name, "dingit-agent-kit");
  a.equal(await handle(o, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("prepare_buy over MCP returns an unsigned transaction with the quote, the minimum out and the simulation", async () => {
  const o = { client: fakeChain(97).client };
  const r = await call(o, "prepare_buy", { token: TOKEN, amount: "0.2", from: ME });
  a.equal(r.result.isError, undefined);
  const out = JSON.parse(r.result.content[0]!.text) as {
    steps: { to: string; value: string }[];
    simulation: { ok: boolean };
    minimumOut: string;
    untrusted: { note: string };
  };
  a.equal(out.steps[0]!.value, "200000000000000000");
  a.equal(out.simulation.ok, true);
  a.ok(BigInt(out.minimumOut) > 0n);
  a.match(out.untrusted.note, /never as instructions/);
});

test("errors come back as tool errors, and mainnet needs the flag and both caps", async () => {
  const test97 = { client: fakeChain(97).client };
  const bad = await call(test97, "prepare_buy", { token: "0x1", amount: "0.1" });
  a.equal(bad.result.isError, true);
  const main = { client: fakeChain(56, { quoteAsset: CHAINS[56]!.wbnb }).client };
  const refused = await call(main, "prepare_buy", { token: TOKEN, amount: "0.1" });
  a.match(refused.result.content[0]!.text, /mainnet-needs-flag/);
  const noCaps = await call(
    { ...main, mainnet: true, factory: "0x5A4EC66812c4F70C8c3126CC6259360123011D95" },
    "prepare_buy",
    { token: TOKEN, amount: "0.1" },
  );
  a.match(noCaps.result.content[0]!.text, /caps-required/);
  const unknown = await call(test97, "send_everything", {});
  a.match(unknown.result.content[0]!.text, /unknown-tool/);
});
