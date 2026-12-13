import { strict as a } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { KitError, resolveChain } from "../src/chains.ts";
import { parseArgs, capsOf } from "../src/cli.ts";
import { connect } from "../src/prepare.ts";
import { bnb, checkSpend, recordSpend } from "../src/spend.ts";
import { fakeChain } from "./helpers.ts";

const code = (e: unknown): string => (e instanceof KitError ? e.code : "other");

test("testnet is the default; mainnet needs the explicit flag; an unknown chain is refused", async () => {
  a.equal(resolveChain(97).mainnet, false);
  a.throws(
    () => resolveChain(56),
    (e: unknown) => code(e) === "mainnet-needs-flag",
  );
  a.equal(resolveChain(56, { mainnet: true }).id, 56);
  a.throws(
    () => resolveChain(1),
    (e: unknown) => code(e) === "unknown-chain",
  );
  await a.rejects(connect(fakeChain(56).client), (e: unknown) => code(e) === "mainnet-needs-flag");
  const ctx = await connect(fakeChain(56).client, { mainnet: true });
  a.equal(ctx.chain.factory, undefined, "no mainnet deployment is built in: the caller names the factory");
});

test("mainnet requires both spend caps; a cap refuses an over-limit spend; the day total is kept", () => {
  const ledger = join(mkdtempSync(join(tmpdir(), "kit-")), "spend.json");
  a.throws(
    () => checkSpend(1n, {}, { mainnet: true, ledger }),
    (e: unknown) => code(e) === "caps-required",
  );
  a.throws(
    () => checkSpend(1n, { perTx: 1n }, { mainnet: true, ledger }),
    (e: unknown) => code(e) === "caps-required",
  );
  const caps = { perTx: bnb("0.1"), perDay: bnb("0.15") };
  checkSpend(bnb("0.1"), caps, { mainnet: true, ledger });
  a.throws(
    () => checkSpend(bnb("0.11"), caps, { mainnet: true, ledger }),
    (e: unknown) => code(e) === "over-cap-tx",
  );
  recordSpend(bnb("0.1"), { ledger });
  a.throws(
    () => checkSpend(bnb("0.06"), caps, { mainnet: true, ledger }),
    (e: unknown) => code(e) === "over-cap-day",
  );
  checkSpend(bnb("0.05"), caps, { mainnet: true, ledger });
  const tomorrow = new Date(Date.now() + 86_400_000);
  checkSpend(bnb("0.1"), caps, { mainnet: true, ledger, now: tomorrow });
  checkSpend(bnb("5"), {}, { mainnet: false, ledger });
});

test("amounts are plain BNB decimals", () => {
  a.equal(bnb("0.05"), 50_000_000_000_000_000n);
  for (const bad of ["", "1e3", "-1", "0x10", "1,5"])
    a.throws(
      () => bnb(bad),
      (e: unknown) => code(e) === "bad-amount",
    );
});

test("a key is never taken from a flag, in any spelling", () => {
  for (const f of ["--private-key", "--key", "--mnemonic", "--seed", "--secret"])
    a.throws(
      () => parseArgs(["buy", f, "0xabc"]),
      (e: unknown) => code(e) === "key-flag",
      f,
    );
  a.throws(
    () => parseArgs(["buy", "--bogus"]),
    (e: unknown) => code(e) === "bad-arg",
  );
  const { cmd, flags } = parseArgs(["buy", "--token", "0x1", "--amount", "0.1", "--dry-run", "--mainnet"]);
  a.equal(cmd, "buy");
  a.equal(flags["dry-run"], true);
  a.equal(flags.mainnet, true);
  a.deepEqual(capsOf({ "max-spend": "0.2" }, {}), { perTx: bnb("0.2"), perDay: undefined });
  a.equal(capsOf({}, { DINGIT_MAX_SPEND_PER_DAY: "1" }).perDay, bnb("1"));
});
