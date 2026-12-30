// Verifies an on-chain USDC ERC-20 transfer via raw JSON-RPC.
// Confirms the tx exists, was successful, emitted a USDC Transfer event
// to `expectedTo` for at least `expectedAmountUsdc` (6 decimals),
// and (when provided) came from `expectedFrom`.

import { toBaseUnits } from "./fees.ts";
import {
  ARC_MAINNET_CHAIN_ID,
  ARC_TESTNET_CHAIN_ID,
  arcMainnetRpcFallback,
  arcRpc,
  arcUsdcAddress,
  defaultArcChainId,
} from "./arc-chains.ts";
import { fetchWithFallback, RETRYABLE_MESSAGE } from "./fetch-timeout.ts";


interface ChainConf {
  rpc: string;
  rpcFallback: string;
  usdc: string; // lowercase
}

// monast.io is Arc-native. Only Arc chains are accepted here, so a payment
// claimed on any other network is rejected rather than silently trusted.
// Arc Public Mainnet becomes verifiable the moment its USDC contract is
// configured (ARC_MAINNET_USDC_ADDRESS) - never before.
function chainConf(chainId: number): ChainConf | null {
  // Only the one chain the platform currently settles on is accepted.
  // Testnet is accepted only while it is that default chain.
  if (chainId !== defaultArcChainId()) return null;
  if (chainId !== ARC_TESTNET_CHAIN_ID && chainId !== ARC_MAINNET_CHAIN_ID) return null;
  return {
    rpc: arcRpc(chainId),
    rpcFallback: chainId === ARC_MAINNET_CHAIN_ID ? arcMainnetRpcFallback() : "",
    usdc: arcUsdcAddress(chainId).toLowerCase(),
  };
}



// Arc has no reorg history yet, so funding is held to a conservative
// confirmation depth rather than trusting the first successful receipt.
// Tunable per network once Arc's finality profile is better understood.
const MIN_CONFIRMATIONS: Record<number, number> = {
  5042002: 3, // Arc Testnet
  5042: 3, // Arc Mainnet
};

const DEFAULT_MIN_CONFIRMATIONS = 12;

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const USDC_DECIMALS = 6;

function toChecksumEq(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

function topicToAddress(topic: string): string {
  // last 20 bytes of a 32-byte topic
  return "0x" + topic.slice(26).toLowerCase();
}

async function rpc(chain: ChainConf, method: string, params: unknown[]): Promise<any> {
  const res = await fetchWithFallback([chain.rpc, chain.rpcFallback], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`rpc ${method} http ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`rpc ${method}: ${j.error.message}`);
  return j.result;
}

export interface VerifyArgs {
  chainId: number;
  txHash: string;
  expectedTo: string;
  expectedAmountUsdc: number;
  expectedFrom?: string;
  /** When set, a transfer mined in a block older than this time (ms since
   *  epoch) is rejected, so a payment made before the thing it pays for
   *  existed cannot be replayed. */
  notBeforeMs?: number;
}

export interface VerifyResult {
  ok: boolean;
  error?: string;
  /** True when the transfer looks valid but is not deep enough yet. The caller
   *  should ask the user to wait rather than treating this as a failure. */
  pending?: boolean;
  /** True when the chain could not be reached: answer 503 and let the
   *  caller try again; nothing was decided about the payment. */
  retryable?: boolean;
  confirmations?: number;
  requiredConfirmations?: number;
  from?: string;
  to?: string;
  amountUsdc?: number;
}

/** The node detail stays in the server log; the caller gets a retryable result. */
function rpcUnavailable(step: string, e: unknown): VerifyResult {
  console.error(`tx-verify ${step} failed:`, (e as Error)?.message ?? e);
  return { ok: false, retryable: true, error: RETRYABLE_MESSAGE };
}

export async function verifyUsdcTransfer(args: VerifyArgs): Promise<VerifyResult> {
  const chain = chainConf(args.chainId);
  if (!chain) return { ok: false, error: `unsupported chain ${args.chainId}` };
  if (!/^0x[0-9a-f]{64}$/i.test(args.txHash)) return { ok: false, error: "invalid tx_hash" };

  let receipt: any;
  try {
    receipt = await rpc(chain, "eth_getTransactionReceipt", [args.txHash]);
  } catch (e) {
    return rpcUnavailable("receipt", e);
  }
  if (!receipt) {
    return { ok: false, pending: true, error: "transaction not found or not yet mined" };
  }
  if (receipt.status !== "0x1") return { ok: false, error: "transaction failed on-chain" };

  // Confirmation depth: a receipt only proves the tx was included in *a* block.
  const required = MIN_CONFIRMATIONS[args.chainId] ?? DEFAULT_MIN_CONFIRMATIONS;
  let confirmations = 0;
  try {
    const head = BigInt(await rpc(chain, "eth_blockNumber", []));
    const mined = BigInt(receipt.blockNumber);
    confirmations = head >= mined ? Number(head - mined) + 1 : 0;
  } catch (e) {
    return rpcUnavailable("chain head", e);
  }
  if (confirmations < required) {
    return {
      ok: false,
      pending: true,
      confirmations,
      requiredConfirmations: required,
      error: `waiting for confirmations (${confirmations}/${required})`,
    };
  }

  if (args.notBeforeMs !== undefined) {
    if (!Number.isFinite(args.notBeforeMs)) return { ok: false, error: "invalid payment time limit" };
    let blockMs: number;
    try {
      const block = await rpc(chain, "eth_getBlockByNumber", [receipt.blockNumber, false]);
      blockMs = Number(BigInt(block?.timestamp)) * 1000;
    } catch (e) {
      return rpcUnavailable("block time", e);
    }
    if (!Number.isFinite(blockMs) || blockMs < args.notBeforeMs) {
      return { ok: false, error: "transaction is older than this payment request" };
    }
  }

  const expectedToLower = args.expectedTo.toLowerCase();
  const expectedFromLower = args.expectedFrom?.toLowerCase();
  const expectedRaw = toBaseUnits(args.expectedAmountUsdc);

  for (const log of receipt.logs ?? []) {
    if (!toChecksumEq(log.address, chain.usdc)) continue;
    if (!log.topics || log.topics[0] !== TRANSFER_TOPIC) continue;
    const from = topicToAddress(log.topics[1]);
    const to = topicToAddress(log.topics[2]);
    if (to !== expectedToLower) continue;
    if (expectedFromLower && from !== expectedFromLower) continue;
    const value = BigInt(log.data);
    if (value < expectedRaw) continue;
    return {
      ok: true,
      from,
      to,
      amountUsdc: Number(value) / 10 ** USDC_DECIMALS,
      confirmations,
      requiredConfirmations: required,
    };
  }

  return { ok: false, error: "no matching USDC Transfer found in transaction logs" };
}
