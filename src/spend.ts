// Spend caps (AGENT-KIT-1 section 2 item 4): a per-transaction cap and a per-day cap, both REQUIRED on mainnet (small defaults are not assumed:
// the caller sets them). The day's total is kept in a small local file; it holds amounts only, never a key.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEther } from "viem";
import { KitError } from "./chains.ts";

export interface Caps {
  perTx?: bigint;
  perDay?: bigint;
}

export const defaultLedger = (): string =>
  process.env.DINGIT_SPEND_FILE ?? join(homedir(), ".dingit", "spend.json");

/** BNB text ("0.05") to wei; refuses anything that is not a plain positive decimal */
export function bnb(text: string): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(text.trim()))
    throw new KitError("bad-amount", `"${text}" is not an amount in BNB (a plain decimal such as 0.05).`);
  return parseEther(text.trim());
}

export function capsFromEnv(env: NodeJS.ProcessEnv = process.env): Caps {
  return {
    perTx: env.DINGIT_MAX_SPEND_PER_TX ? bnb(env.DINGIT_MAX_SPEND_PER_TX) : undefined,
    perDay: env.DINGIT_MAX_SPEND_PER_DAY ? bnb(env.DINGIT_MAX_SPEND_PER_DAY) : undefined,
  };
}

const today = (now: Date): string => now.toISOString().slice(0, 10);

function spentToday(path: string, now: Date): bigint {
  if (!existsSync(path)) return 0n;
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as { day?: string; wei?: string };
    return j.day === today(now) && j.wei && /^\d+$/.test(j.wei) ? BigInt(j.wei) : 0n;
  } catch {
    return 0n;
  }
}

/** Throws when this spend breaks a cap; on mainnet both caps must be set. Does not record the spend (record it only once sent). */
export function checkSpend(
  wei: bigint,
  caps: Caps,
  o: { mainnet: boolean; ledger?: string; now?: Date },
): void {
  if (o.mainnet && (caps.perTx === undefined || caps.perDay === undefined))
    throw new KitError(
      "caps-required",
      "On mainnet a spend cap per transaction (--max-spend) and per day (--max-spend-day) are required.",
    );
  if (caps.perTx !== undefined && wei > caps.perTx)
    throw new KitError("over-cap-tx", `This transaction spends more than the per-transaction cap.`);
  if (caps.perDay !== undefined) {
    const used = spentToday(o.ledger ?? defaultLedger(), o.now ?? new Date());
    if (used + wei > caps.perDay)
      throw new KitError("over-cap-day", `This would take today's spend over the per-day cap.`);
  }
}

export function recordSpend(wei: bigint, o: { ledger?: string; now?: Date } = {}): void {
  const path = o.ledger ?? defaultLedger();
  const now = o.now ?? new Date();
  const total = spentToday(path, now) + wei;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ day: today(now), wei: total.toString() }));
}
