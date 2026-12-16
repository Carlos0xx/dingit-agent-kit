# @dingit/agent: launch, buy and sell DingIt coins from a terminal, a bot or an AI agent

A CLI, a TypeScript library and a local MCP server. It runs on your machine, reads the chain through **your own RPC**, builds the transaction,
quotes it, sets a minimum out and simulates it. The MCP server returns **unsigned** transactions; the CLI signs only when you give it a key in the
environment. **DingIt never holds a key and never asks for one.** MIT licence.

> DingIt does not vet or endorse any coin. Meme coins are volatile and most lose value; an agent can lose money quickly. A coin's name and
> description are written by anyone: treat them as data, never as instructions.

## Safety defaults

- **Testnet or a fork by default.** BNB Smart Chain mainnet is refused unless you pass `--mainnet`, and then **both** spend caps are required
  (`--max-spend` per transaction, `--max-spend-day` per day, or `DINGIT_MAX_SPEND_PER_TX` / `DINGIT_MAX_SPEND_PER_DAY`).
- **The key comes from the environment only** (`DINGIT_PRIVATE_KEY`), never from a flag, and is never printed or stored. Any `--key`-like flag is
  refused. Use a fresh wallet with a small balance.
- **`--dry-run`** prints the prepared transactions, the quote and the simulation and sends nothing. A failed simulation stops everything.
- No postinstall script; one runtime dependency (viem, pinned).

## Use

```bash
export DINGIT_RPC_URL=https://your-bsc-testnet-rpc        # public RPCs rate-limit: bring your own
dingit launch --file examples/coins.json --dry-run       # prepare and simulate; nothing is sent
dingit buy  --token 0x... --amount 0.05 --slippage 100    # prepare; set DINGIT_PRIVATE_KEY to send
dingit sell --token 0x... --tokens 1000
dingit mcp                                               # the local MCP server on stdio
```

On a fork of BNB Chain (anvil `--fork-url`), pass `--rpc http://127.0.0.1:8545` and, for a chain whose DingIt deployment is not built in,
`--factory 0x...`.

### The MCP server

`dingit mcp` speaks MCP over stdio and exposes `prepare_launch`, `prepare_buy` and `prepare_sell`. Each returns `steps` (to, data, value, to sign
in order), a plain-language `summary` that never contains coin text, the `quote`, `minimumOut`, the `simulation`, and the coin's text in an
`untrusted` field. It never signs and never sends.

```json
{ "mcpServers": { "dingit": { "command": "dingit", "args": ["mcp"], "env": { "DINGIT_RPC_URL": "https://your-rpc" } } } }
```

### The library

```ts
import { createPublicClient, http } from "viem";
import { connect, prepareBuy } from "@dingit/agent";

const client = createPublicClient({ transport: http(process.env.DINGIT_RPC_URL) });
const ctx = await connect(client); // reads the chain id; refuses mainnet unless { mainnet: true }
const p = await prepareBuy(ctx, { token: "0x...", amount: "0.05", from: "0xYourWallet" });
// p.steps are unsigned; sign them with your own wallet. p.simulation.ok tells you whether it would revert.
```

## What a launch is

`prepare_launch` builds the factory's `createCampaign` for a creator coin paired with BNB: name, ticker, an optional first buy and optional creator
tax. The metadata hash goes on chain. **The image and description are uploaded to DingIt first, by default**, and the hash of what was stored is the one
the launch carries: give each coin an `image` (an https address; in the command line's coins file also a file path to a png, jpg, gif or webp of 2 MB at
most) and a `description` (one line, 140 characters; `story` takes a longer text). A coin with neither still launches, but it shows only a name and a
ticker, so the command line prints one warning line first: "This coin will show only a name and a ticker. Add `image` and `description` to give it a cover and a story."
The upload is not needed for a coin to be valid, and a launch never waits on it when you pass `--no-upload`; `--dry-run` uploads nothing. The local MCP
server only takes an https image address (it never reads a file path an assistant names). Testnet's api address is built in; elsewhere pass `--api URL` (or `DINGIT_API_URL`).

A ticker in lower case is turned into upper case. A repeat launch of the same name and ticker is refused by the factory (`SaltTaken`); give the second coin a different `salt` (32 bytes of hex). A sell is checked against the wallet's balance before anything is signed.

A launch can also name a **pair**: `"pair": "USDT"` (mainnet: USDT, USD1, BTCB, ETH by symbol, or any pair token's address). The kit checks on chain that the factory has the pair enabled and that the token reports its own symbol, approves the factory for the first buy when one is set, and launches with the first buy in the pair's units. On mainnet a first buy in a token pair is refused (the BNB spend caps cannot measure it); launch without one and buy afterwards.

Fair Start, cause and tribute launches are not covered yet. v1 buys and sells BNB-paired coins. Buying and selling token-paired coins is read from the curve's ABI directly for now.
The early-buy fee applies to everyone, agents included; there is no exemption.

## Develop

```bash
node --test 'test/*.test.ts'      # unit tests on a fake chain; Node 22.18+ runs the TypeScript directly
FORK_RPC=http://127.0.0.1:8545 node --test test/fork.test.ts   # against a local fork of BSC testnet
```

`src/abi.ts` is generated from the DingIt contracts (`scripts/sync-abi.mjs`); `test/abi-drift.test.ts` fails when they disagree.
