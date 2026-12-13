// The chains the kit knows. Testnet (97) is the default; BNB Smart Chain mainnet (56) is refused unless the caller says --mainnet (and has set a
// spend cap), and until its contracts are deployed it needs the factory address from the caller. A local fork keeps the chain id of what it forks.
import type { Address } from "viem";

export interface ChainConfig {
  id: number;
  name: string;
  /** a public RPC for convenience; public ones rate-limit, so bring your own (--rpc or DINGIT_RPC_URL) */
  rpc: string;
  native: "BNB";
  mainnet: boolean;
  /** the DingIt CampaignFactory on this chain; absent until deployed */
  factory?: Address;
  /** the wrapped native token, the quote of a BNB pair */
  wbnb?: Address;
  /** the deployment answers the ETH names of the native-coin methods (buyWithEth): 97 does. Unset: the kit reads it from the curve's code. */
  ethNames?: boolean;
}

export const CHAINS: Record<number, ChainConfig> = {
  97: {
    id: 97,
    name: "BNB Smart Chain testnet",
    rpc: "https://bsc-testnet-rpc.publicnode.com",
    native: "BNB",
    mainnet: false,
    factory: "0x5A4EC66812c4F70C8c3126CC6259360123011D95",
    wbnb: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd",
    ethNames: true,
  },
  56: {
    id: 56,
    name: "BNB Smart Chain",
    rpc: "https://bsc-dataseed.bnbchain.org",
    native: "BNB",
    mainnet: true,
    wbnb: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  },
};

export class KitError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "KitError";
  }
}

export interface ChainOptions {
  /** must be true to use a mainnet chain */
  mainnet?: boolean;
  /** overrides the factory address (a fork of a chain whose deployment is not in the kit yet) */
  factory?: Address;
  wbnb?: Address;
}

/** The chain config for an RPC's chain id, with the mainnet guard applied */
export function resolveChain(chainId: number, o: ChainOptions = {}): ChainConfig {
  const base = CHAINS[chainId];
  if (!base)
    throw new KitError(
      "unknown-chain",
      `Chain ${String(chainId)} is not supported. Supported: ${Object.keys(CHAINS).join(", ")}.`,
    );
  if (base.mainnet && o.mainnet !== true)
    throw new KitError(
      "mainnet-needs-flag",
      `${base.name} is a mainnet. Pass --mainnet (mainnet: true) to use it. The default is the testnet or a fork.`,
    );
  return { ...base, factory: o.factory ?? base.factory, wbnb: o.wbnb ?? base.wbnb };
}
