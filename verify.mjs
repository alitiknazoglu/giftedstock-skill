#!/usr/bin/env node
/**
 * Checks a Gifted Stock plan (https://www.giftedstock.com/SKILL.md) before you sign it, against the request you sent:
 * every step's contract, function and arguments, the calls inside a swap, what goes in, what comes out, the fee and
 * who is paid - all pinned in this file or read on the chain, never taken from the API's own word. It needs no key.
 *
 *   node verify.mjs plan.json --wallet 0xYou --request '<the JSON body you sent>' [--action mystery_open] [--link-key 0xKeyAddress] [--manager-pays] [--max-box-usd 25] [--offline]
 *   curl -s … | node verify.mjs - --wallet 0xYou --request '…'
 *
 *   import { verifyPlan } from "./verify.mjs";
 *   const { ok, problems, lines, review, unchecked, expect } = await verifyPlan(plan, { wallet, request, clients, managerPays, maxBoxUsd });
 *
 * `ok` false: do not send. `review`: what the API resolved for you (a name to an address, a symbol to a token): check
 * it is what your human meant. `unchecked`: what this file cannot see. `expect`: what a swap or bridge must take from the wallet and bring it, for a
 * dry run to hold the plan to. The command line reads the chain through BASE_RPC_URL
 * and ROBINHOOD_RPC_URL, else each chain's public RPC; Ethereum's through MAINNET_RPC_URL (a bridge from Ethereum and .eth
 * names: `clients[1]` from JavaScript) and BNB Chain's through BNB_RPC_URL (a bridge from BNB Chain: `clients[56]`), only
 * when set; --offline checks opens, sends, claims and take-backs without it.
 *
 * 1.3.0: a gift or a basket goes through router v2 (each item on its own exchange, ETH an item) with the app-fee slot
 * filled - the fee wallet's, or a basket maker's shown by a gift of theirs on the chain - 2.5% on top in all; a token
 * (cbBTC, BNKR...) swaps through Aero's router or Uniswap's SwapRouter02; no gift paid with tokens held. Requests carry
 * this file's version: a gift, a basket, a top up, a vault step or a bridge with Ethereum or BNB Chain without it stops
 * here (since 1 Dec 2026 the API serves 1.6.0 alone and refuses older versions; without a version it plans its latest,
 * which may one day be newer than this file).
 *
 * 1.5.1: a launch or a raise that pays (boxes bought, a campaign fee) for a partner your wallet only manages stops unless
 * your human said yes to it (--manager-pays, `managerPays: true`): its owner can cancel before the start and take back
 * the boxes you paid for. A step to an address this file does not pin says so.
 *
 * 1.5.2: a gift link's top up (the gift router's topUp): your own link, read on the chain, the boxes asked, each item the
 * link's own bought for no more than it costs now, the fee and its slot as at create.
 *
 * 1.6.0: bridges with Ethereum (ETH, USDC, USDT) and BNB Chain (USDT, 18 decimals there), with Base or Robinhood Chain and
 * never with each other: Relay's Depository and those tokens pinned on chain ids 1 and 56, the same payout checks (a dollar
 * for a dollar at each one's decimals, ETH at Base's Chainlink price), Ethereum USDT's approve(0) before its exact approval,
 * and every bridge stops for a contract wallet (code that is not an EIP-7702 delegation) where the money leaves and where
 * it lands when a client for that chain is given. A bridge from a chain with no client of yours is not checked: it stops.
 *
 * 1.7.0: mystery links (the mystery link contract and its buy router, pinned): a link's buy holds what you asked - the
 * pool's tokens, its prizes (your own list or a ladder or a jackpot as giftedstock.com splits it), your link key, who may
 * claim, when claims open and close (always an end date) - each leg for no more than it costs now and 3%, the fee and its
 * slot as a gift's, the draw fee the contract's own now; a claim, an open (`--action mystery_open`: its request is a gift
 * open's) and a take back to your own wallet. Requests carry 1.7.0.
 *
 * 1.8.0: $BOX (the Gifted Stock token on Base) and the $BOX box, read and linked by the API, never planned: nothing new is
 * pinned and no check changed. A plan for either would target a contract this file does not pin: it stops. Requests
 * carry 1.8.0.
 *
 * 1.9.0: gifts, baskets and gift link top ups through gift router v3 and mystery links through the mystery router v2,
 * the routers giftedstock.com pays through since 11 Dec 2026 (each takes its older router's calls), so $BOX can go in a
 * gift, a basket or a mystery link. $BOX and its box planned (12 Dec 2026): the $BOX box pinned and checked as the other
 * boxes are (box "token"), and $BOX swaps through Uniswap's Universal Router 2.0 the Swap tab trades it through, pinned:
 * its four commands exactly, $BOX's own pool (its whole key) and nothing else, the fee to the fee wallet and the rest to
 * you. Requests carry 1.9.0 (1.8.0 and 1.7.0 are still answered, through the older routers their verify.mjs pins).
 *
 * 1.9.1 (14 Dec 2026): 1.9.0's contracts and plans with the security review's checks below (a Base swap's minimum held
 * to Chainlink, pools on Gifted Stock's gift router lists when there is no Chainlink price). Requests carry 1.9.1 (1.9.0
 * is answered the same).
 *
 * 29 Nov 2026 (security review): a token named by its ticker must be a real stock token (Base: the 0xb2 address every
 * tokenized stock has, or a token's pinned address; Robinhood Chain: Robinhood's stock token beacon) or the plan stops; a
 * bridge's payout is held to 1:1 (money for money, ETH for ETH) or ETH's Chainlink price, less the bridge's limit, never
 * the API's minimum alone, with a refund to your wallet, no fee but ours and Relay's solver only; a name (x.base.eth,
 * x.eth) is resolved on your own clients and must be the wallet the plan pays; a gift's dollar items are each held to
 * their dollars; a basket's box holds no more than 4 times what its maker's own box held of each token, and at most
 * `maxBoxUsd` a box when you give it; a settle that would forfeit a prize stops unless the request says "acceptForfeit":
 * true; a partner's owner in the summary must be the chain's; text read on the chain is cleaned before it is printed.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  BaseError, ContractFunctionRevertedError, ExecutionRevertedError, InsufficientFundsError, RpcRequestError,
  concat, createPublicClient, decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeFunctionData,
  encodePacked, erc20Abi, formatEther, formatUnits, getAddress, hashStruct, http, isAddress, keccak256, namehash, parseAbi, parseAbiParameters, parseUnits, recoverTypedDataAddress, toBytes,
  toFunctionSelector, zeroAddress, zeroHash,
} from "viem";
import { formatAbiItem } from "viem/utils";

export const VERSION = "1.9.1";

// Every contract a step may be sent to or approve, besides the token being approved (SKILL.md, "Contracts a step may
// target"). If GET /api/agent/v1 ever names others, this file is right and the API is not: stop.
export const PINNED = {
  8453: {
    normalBox: "0xFc4633d297E936072cbf83e43F26B104B70188DC",
    premiumBox: "0xc7E36409B4F6A9D4F7Dd575E11C4C5beA682e827",
    giftBox: "0x5a095D4aB6f9aea04D87e10312FBf1d2695ABa8A",
    // 1.9.0: gift router v3, the site's since 11 Dec 2026 (router v2's calls; 1.8.0 and before pin router v2 0x60C5…c439)
    giftRouter: "0xDa460Ede0249f7310a3a45E85f1B9D390c92e92E",
    aerodromeRouter: "0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F",
    aeroRouter: "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418",
    uniswapRouter02: "0x2626664c2603336E57B271c5C0b26F421741e481",
    // 1.4.0: Uniswap's Universal Router 2.1.2 on Base and Permit2, a token's Uniswap v4 route (AXIS)
    uniswapRouter: "0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40",
    permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    relayDepository: "0x4cD00E387622C35bDDB9b4c962C136462338BC31",
    // 1.5.0: partners and campaigns (the campaign vault, the same address on both chains)
    campaignVault: "0xc5Fefb7D57c5D58DbC1E6C8D0B637C15F1cAb1Af",
    // 1.7.0: mystery links (the mystery link contract and its buy router); 1.9.0: the buy router v2, the site's since
    // 11 Dec 2026 (the first router's calls; 1.8.0 and before pin the first router 0xDfA0…7D66)
    mysteryGift: "0xf6EAA83CEa04e0aB7eDD5a3773B98aCf449434E6",
    mysteryGiftRouter: "0x89Afdd6b55c5929d790DC6Cb4f167307af415B28",
    // 1.9.0: the $BOX box (the premium box's calls), and Uniswap's Universal Router 2.0 $BOX trades through
    tokenBox: "0xbfF6718Ee016fdA39Be529c0C29b649DAb561c98",
    boxSwapRouter: "0x6fF5693b99212Da76ad316178A184AB56D299b43",
  },
  4663: {
    normalBox: "0xB669dF5aB27db31c20696743e9C78951c863c1Ca",
    premiumBox: "0x9e0C3611EFf93aB12346a6C9c35D3BcEa69C58e6",
    uniswapRouter: "0x204FAca1764B154221e35c0d20aBb3c525710498",
    permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    relayDepository: "0x4cD00E387622C35bDDB9b4c962C136462338BC31",
    campaignVault: "0xc5Fefb7D57c5D58DbC1E6C8D0B637C15F1cAb1Af",
  },
  // 1.6.0: Ethereum and BNB Chain, where a step only bridges: Relay's Depository, the same address as on Base
  1: { relayDepository: "0x4cD00E387622C35bDDB9b4c962C136462338BC31" },
  56: { relayDepository: "0x4cD00E387622C35bDDB9b4c962C136462338BC31" },
};
/** Each chain's money (6 decimals) and its WETH, which swaps trade ETH as. */
export const MONEY = {
  8453: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", weth: "0x4200000000000000000000000000000000000006" },
  4663: { symbol: "USDG", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" },
};
/** 1.6.0: the money that bridges on Ethereum and BNB Chain (Relay's own list), by symbol: never anything else there. */
export const OUTER_MONEY = {
  1: { USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 }, USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 } },
  56: { USDT: { address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 } },
};
/** Ethereum's USDT refuses a new approval over one that isn't 0: its plan may set it to 0 first. */
const ETH_USDT = OUTER_MONEY[1].USDT.address;
/**
 * The only Uniswap v4 pools with a hook a swap may trade through, by their whole key (currency0, currency1, fee,
 * tickSpacing, hooks), by chain: on Base AXIS/USDC (its hook can refuse a swap, never take from one: its address flags
 * no delta-returning permission and the fee is static). Every other v4 pool must have no hook.
 */
export const HOOKED_POOLS = {
  8453: [["0x5bE75e3b0aFf5D1A042A5363Ae36AcB1d6d755ea", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 100, 1, "0xB0b24B89dB0dafbE43C5b40226b63A179f592880"]],
  4663: [],
};
/** 1.9.0: $BOX, the Gifted Stock token on Base, and its one pool, by its whole key (currency0, currency1, fee,
 *  tickSpacing, hooks): Bankr's Launch SDK pool on Uniswap v4, WETH its pair, Bankr's hook taking the pool's dynamic fee
 *  inside the swap. Only a $BOX swap trades through it, on the router pinned as boxSwapRouter. */
export const BOX_TOKEN = "0xD97aa2D0BcEe6a5461552E50bF5f1fd12a72B0C5";
/** "$BOX" or "BOX" (any case) as a request names $BOX. */
const namesBox = (t) => typeof t === "string" && /^\$?box$/i.test(t.trim());
export const BOX_POOL = ["0x4200000000000000000000000000000000000006", BOX_TOKEN, 0x800000, 200, "0xf8Df392d399aF9c1235B02e5df8c56fEdb7978Cc"];
/**
 * What a Base swap's minimum is held to (security review, 14 Dec 2026, AGT-05: the minimum and the pools were the API's
 * word alone). A stock the boxes price (the lens's allVaults, Chainlink, 8 decimals; ANTc by its own feed), or ETH against
 * money (Chainlink's ETH/USD): the minimum may sit at most FAIR_GAP_BPS under that price after the fee - the API itself
 * refuses past 3% and slips 0.5%, so a real plan sits well inside it. Anything else (a coin, a stock with no feed): each
 * pool it trades through must be on gift router v3's lists, the pools Gifted Stock buys gifts through.
 */
const BASE_LENS = "0x5ff807C287230eBB727B7a4f6b40a77064185793";
const BASE_EXTRA_FEEDS = { "0xb20000000000000000000016e38fd364d271ba28": "0xeEDc7412E991a3F2BD693eb2aC7fB0F27d4660dA" };
const FAIR_GAP_BPS = 1_000n;
const lensVaultsAbi = parseAbi([
  "struct VaultView { address token; string ticker; uint256 balance; bool priceOk; uint256 price; uint256 valueUsdc; bool transferPaused; bool active; bool removed; }",
  "function allVaults() view returns (VaultView[] out)",
]);
const poolListAbi = parseAbi([
  "function poolListed(uint8 venue, address tokenA, address tokenB, uint24 param) view returns (bool)",
  "function v4PoolListed(bytes32 poolId) view returns (bool)",
]);
/** Gift router v3's exchange numbers for the Base routers a swap uses (GiftedStockGiftsRouterV3.sol). */
const VENUE = { aerodromeRouter: 0, aeroRouter: 1, uniswapRouter02: 2 };
/** Those exchanges by name, for a person reading a STOP. */
const EXCHANGE_NAME = { 0: "Aerodrome", 1: "Aero", 2: "Uniswap v3" };
/** The pools of a path (token, 3 bytes, token, ...) on `venue`: what poolListed is asked about. */
function pathHops(path, venue) {
  const hex = path.slice(2);
  const out = [];
  for (let i = 0; i + 86 <= hex.length; i += 46) {
    out.push({ venue, a: getAddress(`0x${hex.slice(i, i + 40)}`), b: getAddress(`0x${hex.slice(i + 46, i + 86)}`), param: parseInt(hex.slice(i + 40, i + 46), 16) });
  }
  return out;
}

/**
 * AGT-05: holds a Base swap's minimum to Chainlink, or its pools to gift router v3's lists (above). True when the minimum
 * itself was checked; false when it is left to the caller (no client for Base, another chain, a $BOX swap on its one
 * pinned pool, the listed pools of a coin or of a stock with no feed). Stops on a minimum too far under Chainlink's price,
 * or a pool that is not on the lists (a stock's with no feed too since 14 Dec 2026, when its 12 Aero pools were listed).
 */
async function fairMinimum(c, { from, to, amount, bps, minOut }, hops) {
  if (c.chainId !== 8453 || !c.pub) return false;
  if (same(from.address, BOX_TOKEN) || same(to.address, BOX_TOKEN)) return false;
  const side = [from, to].find((x) => x.kind === "stock") ?? null;
  const boxStock = !!side && BASE_STOCK.test(side.address);
  let price8 = 0n;
  if (boxStock) {
    const extra = BASE_EXTRA_FEEDS[side.address.toLowerCase()];
    if (extra) {
      const r = await c.pub.readContract({ address: extra, abi: feedAbi, functionName: "latestRoundData" }).catch(() => null);
      price8 = r && r[1] > 0n ? r[1] : 0n;
    } else {
      const vaults = await c.pub.readContract({ address: BASE_LENS, abi: lensVaultsAbi, functionName: "allVaults" });
      price8 = vaults.find((v) => same(v.token, side.address))?.price ?? 0n;
    }
  }
  if (!side || price8 > 0n) {
    let eth8 = 0n;
    if (from.kind === "eth" || to.kind === "eth") {
      const r = await c.pub.readContract({ address: ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" });
      eth8 = r[1];
      if (eth8 <= 0n) stop("Chainlink's ETH/USD gives no price: the swap's minimum can't be checked");
    }
    const usd8 = (x, units) => (x.kind === "money" ? units * 100n : x.kind === "eth" ? (units * eth8) / 10n ** 18n : (units * price8) / 10n ** BigInt(x.decimals));
    const unitsOf = (x, v8) => (x.kind === "money" ? v8 / 100n : x.kind === "eth" ? (v8 * 10n ** 18n) / eth8 : (v8 * 10n ** BigInt(x.decimals)) / price8);
    const fair = (unitsOf(to, usd8(from, amount)) * (10_000n - bps)) / 10_000n;
    if (minOut * 10_000n < fair * (10_000n - FAIR_GAP_BPS)) {
      stop(`the plan's minimum of ${formatUnits(minOut, to.decimals)} ${to.symbol} is more than ${Number(FAIR_GAP_BPS) / 100}% under Chainlink's price (about ${formatUnits(fair, to.decimals)} after the fee): nothing should be signed`);
    }
    c.lines.push(`the minimum is within ${Number(FAIR_GAP_BPS) / 100}% of Chainlink's price (about ${formatUnits(fair, to.decimals)} ${to.symbol} after the fee)`);
    return true;
  }
  if (!hops.length) return false;
  const router = PINNED[8453].giftRouter;
  const listed = await Promise.all(hops.map((h) => (h.poolId
    ? c.pub.readContract({ address: router, abi: poolListAbi, functionName: "v4PoolListed", args: [h.poolId] })
    : c.pub.readContract({ address: router, abi: poolListAbi, functionName: "poolListed", args: [h.venue, h.a, h.b, h.param] }))));
  const off = hops.find((_, k) => !listed[k]);
  if (off) {
    const where = off.poolId ? `Uniswap v4 pool ${off.poolId}` : `the ${off.a} / ${off.b} pool, tick spacing or fee ${off.param}, on ${EXCHANGE_NAME[off.venue] ?? `exchange ${off.venue}`}`;
    stop(`the swap trades through a pool that is not on Gifted Stock's list of pools (too thin to price this token safely), so do not send it: ${where} (the list is gift router ${router}'s)`);
  }
  c.lines.push("every pool the swap trades through is on Gifted Stock's lists (the gift router's)");
  return false;
}

/**
 * The lines in step order: a line naming "step N" by N, one naming none kept with the line before it; otherwise as they
 * were found (a check read in parallel finished its step 2 line before step 1's: cold read, 14 Dec 2026).
 */
export function inStepOrder(lines) {
  let last = 0;
  const keyed = lines.map((line, i) => {
    const m = /^step (\d+)\b/.exec(line);
    if (m) last = Number(m[1]);
    return { line, i, n: last };
  });
  return keyed.sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.line);
}

/** The one address besides yours a swap or bridge pays: the fee in a plan's `summary.fee`. It is never called. */
export const FEE_WALLET = "0xd98EE65e5271267EBE34f87B846403107c068A0f";
/** The bytes after every Base step's arguments: Base's ERC-8021 builder code bc_lfbayxwx. The contract never reads them. */
export const BUILDER_SUFFIX = "0x62635f6c666261797877780b0080218021802180218021802180218021";
/** A swap's fee: 1% when a stock token or a token (cbBTC, BNKR...) is on either side, 0.75% between money and ETH. */
export const STOCK_FEE_BPS = 100n;
export const MONEY_FEE_BPS = 75n;
/** What a gift or a basket pays on top in all: the gift box's own fee, read from it, and the app-fee slot's share of it. */
export const TOTAL_FEE_BPS = 250n;
/** Base's Chainlink ETH/USD feed: the most an ETH payment for a gift may be worth, against what it buys. Read only. */
export const ETH_USD_FEED = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70";
/** Each exchange's own quoter (and Aero's pool factory), read only, never a step's target: what a gift's item costs now,
 *  to hold its leg's maxIn to. */
export const QUOTERS = {
  slipstream: "0x514c8B5f54112481E28028F1166Bd78501089259",
  aero: "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868",
  aeroFactory: "0x9CB220581b91b0C83223012FE69688b92aD07a76",
  uniswapV3: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  uniswapV4: "0x0d5e0F971ED27FBfF6c2837bf31316121532048D",
};
/**
 * The tokens a swap may name by ticker on Base besides the stock tokens, by their pinned addresses (29 Nov 2026: a ticker
 * the API resolved was taken on its token's own symbol(), and anyone can deploy a token called NVDAc). Every other
 * ticker on Base must be a tokenized stock, whose address always starts 0xb2 and twenty zeros (the SDK's rule too).
 */
export const BASE_TOKENS = {
  VVV: "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf",
  DRB: "0x3ec2156D4c0A9CBdAB4a016633b7BcF6a8d68Ea2",
  cbBTC: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
  cbXRP: "0xcb585250f852C6c6bf90434AB21A00f02833a4af",
  AXIS: "0x5bE75e3b0aFf5D1A042A5363Ae36AcB1d6d755ea",
  BNKR: "0x22aF33FE49fD1Fa80c7149773dDe5890D3c76F3b",
  CLANKER: "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb",
  AERO: "0x940181a94A35A4569E4529A3CDfB74e38FD98631",
  VIRTUAL: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b",
  MORPHO: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842",
};
const BASE_STOCK = /^0xb20{20}[0-9a-f]{18}$/i;
/** Robinhood's stock tokens are all beacon proxies of this one beacon (EIP-1967's beacon slot holds it), read on the chain. */
export const RH_STOCK_BEACON = "0xe10b6f6B275de231345c20D14Ab812db62151b00";
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
/** The most a bridge's guaranteed payout may be under 1:1 (money for money, ETH for ETH) or ETH's Chainlink price: our 1%
 *  fee, Relay's 1% slippage and its own cost, as the API holds Relay's quote (and 1% more between ETH and money). */
export const BRIDGE_FEE_BPS = 100n;
const BRIDGE_MAX_SHORT_BPS = 300n;
const BRIDGE_MAX_SHORT_ETH_BPS = 400n;
/** Basenames' registry on Base, read only: a name's resolver, then its address. */
const BASENAME_REGISTRY = "0xB94704422c2a1E396835A571837Aa5AE53285a95";
/** A basket's box may hold at most this many times what its maker's own box held of each token (a 75% price fall since). */
const BASKET_ITEM_MAX_X = 4n;
/** A leg's maxIn may be what its item costs now and this much more: the API's 0.5% margin and the price's moves since. */
const LEG_ROOM_BPS = 300n;
/** Uniswap's Universal Router reads this address as "the router itself", and ALL as "all the router holds". */
const ROUTER_ITSELF = "0x0000000000000000000000000000000000000002";
const ALL = 1n << 255n;
/** A gift link for verified wallets names this rule as its gate. */
const VERIFIED_RULE = keccak256(toBytes("gifted-stock verified v1"));
const CHAIN_ID = { base: 8453, robinhood: 4663, ethereum: 1, bnb: 56 };
const CHAIN_NAME = { 8453: "Base", 4663: "Robinhood Chain", 1: "Ethereum", 56: "BNB Chain" };
/** Ethereum and BNB Chain (1.6.0): money only bridges there, with Base or Robinhood Chain. */
const OUTER_IDS = new Set([1, 56]);
/** Where each chain's own key for a client comes from on the command line. */
const RPC_ENV = { 8453: "BASE_RPC_URL", 4663: "ROBINHOOD_RPC_URL", 1: "MAINNET_RPC_URL", 56: "BNB_RPC_URL" };
const DAY = 86_400;

// The only functions a plan calls on each contract. Anything else - setApprovalForAll, approve or transferFrom on a
// box, rekeyLink, withdrawPending - does not decode here and is refused.
const boxCalls = [
  "function mint(uint256 qty)",
  "function mintWithEth(uint256 qty) payable",
  "function open(uint256[] tokenIds) payable",
  "function sendCards(address to, uint256[] tokenIds)",
];
const baseBoxAbi = parseAbi([
  ...boxCalls,
  "function settle(uint256 batchId, uint256[] tokenIds)",
  "function cancelStuck(uint256 batchId, uint256[] tokenIds)",
]);
const rhBoxAbi = parseAbi([...boxCalls, "function revealAndSettle(uint256 batchId, uint256[] tokenIds, bytes signature)"]);
const giftStructs = [
  "struct Item { address token; uint256 amount; }",
  "struct Options { address linkKey; uint8 gateKind; bytes32 gate; bytes32 design; bytes32 messageHash; uint40 claimFrom; uint40 claimUntil; address frontend; uint16 frontendBps; uint32 maxFeeBps; }",
];
// no `create`: a 1.3.0 gift is always bought through the router
const giftAbi = parseAbi([
  "function claim(uint256 batchId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof)",
  "function open(uint256[] ids)",
  "function reclaim(uint256 batchId, uint32 count, address to)",
]);
// router v2: each leg names its exchange (0 Aerodrome Slipstream, 1 Aero, 2 Uniswap v3, 3 Aerodrome classic, 4 Uniswap v4)
const giftRouterAbi = parseAbi([
  ...giftStructs,
  "struct Leg { uint8 venue; bytes path; uint256 maxIn; }",
  "struct UsdcPermit { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct Pay { uint256 budget; uint256 deadline; uint8 ethVenue; bytes ethPath; UsdcPermit permit; }",
  "function buy(Item[] items, Leg[] legs, uint32 boxes, address[] recipients, Options opt, Pay pay) payable",
  // 1.5.2: more boxes on your own gift link (the router calls the gift box's topUpFor with your wallet as its creator)
  "function topUp(uint256 batchId, uint32 extra, Leg[] legs, uint32 maxFeeBps, address frontend, uint16 frontendBps, Pay pay) payable",
]);
// 1.7.0: the mystery link contract - a claim (claimAndOpen opens the box as it is claimed), an open, a take back - and its
// buy router (a link's pool bought as a gift's boxes are, its prizes and the draw fee with it)
const mysteryGiftAbi = parseAbi([
  "function claim(uint256 poolId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof)",
  "function claimAndOpen(uint256 poolId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof)",
  "function open(uint256[] ids)",
  "function reclaim(uint256 poolId, address to)",
  "function takeBackNow(uint256 poolId) view returns (uint64 units, bool closes, uint64 returnedUnits, uint256[] amounts)",
]);
const mysteryRouterAbi = parseAbi([
  "struct Item { address token; uint256 amount; }",
  "struct Tier { uint64 prize; uint32 count; uint32 left; }",
  "struct Options { address linkKey; uint8 gateKind; bytes32 gate; bytes32 design; bytes32 messageHash; uint40 claimFrom; uint40 claimUntil; address frontend; uint16 frontendBps; uint32 maxFeeBps; uint96 maxDrawFee; }",
  "struct Leg { uint8 venue; bytes path; uint256 maxIn; }",
  "struct UsdcPermit { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct Pay { uint256 budget; uint256 deadline; uint8 ethVenue; bytes ethPath; UsdcPermit permit; }",
  "function buy(Item[] items, Leg[] legs, Tier[] tiers, Options opt, Pay pay) payable",
]);
const routerAbi = parseAbi(["function multicall(bytes[] data) payable"]);
// Uniswap's SwapRouter02: its multicall carries the deadline, its exactInput takes none
const router02Abi = parseAbi(["function multicall(uint256 deadline, bytes[] data) payable"]);
// what a Base router's multicall may hold (SKILL.md, "Inside multicall and execute")
const routerInnerAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; int24 tickSpacing; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable",
  "struct ExactInputParams { bytes path; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; }",
  "function exactInput(ExactInputParams params) payable",
  "function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function refundETH() payable",
]);
const router02InnerAbi = parseAbi([
  "struct ExactInputParams { bytes path; address recipient; uint256 amountIn; uint256 amountOutMinimum; }",
  "function exactInput(ExactInputParams params) payable",
  "function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function refundETH() payable",
]);
const universalRouterAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const permit2Abi = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)"]);
const relayAbi = parseAbi([
  "function depositNative(address depositor, bytes32 id) payable",
  "function depositErc20(address depositor, address token, uint256 amount, bytes32 id)",
]);
const approveAbi = parseAbi(["function approve(address spender, uint256 amount)"]);
const APPROVE_SELECTOR = toFunctionSelector(approveAbi[0]);
// the campaign vault (1.5.0): a partner's fee, its pool, its campaigns and its managers - nothing else of it
const PAYMENT = "(bool inEth,uint256 maxUsdc,uint256 permitDeadline,bytes permitSig)";
const TERMS = "(uint64 partnerId,address box,uint8 style,uint32 perWinner,uint40 startsAt,uint40 endsAt,bytes32 ref)";
const vaultAbi = parseAbi([
  `function createPartner(address owner_, ${PAYMENT} pay) payable returns (uint64)`,
  `function buy(uint64 partnerId, address box, uint32 qty, ${PAYMENT} pay) payable`,
  `function buyAndLaunch(${TERMS} t, uint32 qty, ${PAYMENT} pay) payable returns (uint64)`,
  `function launch(${TERMS} t, uint32 count, ${PAYMENT} pay) payable returns (uint64)`,
  `function buyAndRaise(uint64 campaignId, uint32 qty, ${PAYMENT} pay) payable`,
  `function raise(uint64 campaignId, uint32 count, ${PAYMENT} pay) payable`,
  "function cancel(uint64 campaignId, uint32 max) returns (uint256)",
  "function withdraw(uint64 partnerId, address box, uint32 count, address to) returns (uint256[])",
  "function setPartnerManager(uint64 partnerId, address wallet, bool on)",
  "function claimFirstCome(uint64 campaignId, uint32 total, uint256 deadline, bytes signature, uint32 max, address to) returns (uint256[])",
  "function claimRaffle(uint64 campaignId, uint32 total, bytes32[] proof, uint32 max, address to) returns (uint256[])",
]);
const vaultReadAbi = parseAbi([
  "function partnerOf(uint64 partnerId) view returns ((address owner,address pendingOwner,uint40 createdAt,bool blocked))",
  "function isPartnerManager(uint64 partnerId, address wallet) view returns (bool)",
  "function campaign(uint64 campaignId) view returns ((uint64 partnerId,address box,uint8 style,bool published,bool closed,bool cancelled,uint32 perWinner,uint32 boxes,uint32 owed,uint40 startsAt,uint40 endsAt,uint40 claimUntil,bytes32 ref,bytes32 winnersRoot))",
  "function partnerFeeQuote() view returns (uint256 usdcUnits, uint256 wei_)",
  "function campaignFeeQuote(address box, uint256 count) view returns (uint256 usdcUnits, uint256 wei_)",
  "function buyQuote(address box, uint256 qty) view returns (uint256 usdcUnits, uint256 wei_)",
  "function pool(uint64 partnerId, address box) view returns (uint32 count, (uint64 start,uint32 count,uint32 mintedAt)[] ranges)",
]);
// reads
const boxReadAbi = parseAbi(["function price() view returns (uint256)", "function mintPriceWei(uint256 qty) view returns (uint256)", "function ownerOf(uint256 id) view returns (address)"]);
const batchOwnerAbi = parseAbi(["function batchOf(uint256 batchId) view returns ((address owner,uint32 requestedAt,uint16 count,bool revealed,bool settled,bool cancelled))"]);
const giftSettingsAbi = parseAbi(["function settings() view returns (address feeWallet, uint32 feeBps, bool paused, address verifier, address renderer, uint8 maxSticker, uint256 boxesMade, uint256 batchesMade)"]);
const giftBatchAbi = parseAbi(["function batchOf(uint256 batchId) view returns (address creator, uint40 createdAt, uint8 gateKind, address linkKey, uint32 boxes, uint32 unclaimed, uint40 claimFrom, uint40 claimUntil, bytes32 gate, bytes32 design, bytes32 messageHash)"]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"]);
const ownerAbi = parseAbi(["function owner() view returns (address)"]);
// a Robinhood Chain box's settings: its ETH/USD feed, the one the boxes and the API price ETH by there
const rhParamsAbi = parseAbi(["function params() view returns ((address usdg,address beacon,address ethUsdFeed,address treasury,address feeWallet,address module,uint16 feeBps,uint16 jackpotBps,bool mintStopped,bool paused,uint64 basePrice,uint64 openFeeUsd,uint16 currentConfigId,uint256 configCount,uint256 nextTokenId,uint256 nextBatchId,uint256 sealedCount,uint256 pendingBatches,uint256 jackpotPot,uint256 price,uint256 jackpotPrize,uint64 minVaultUsd))"]);
const registryAbi = parseAbi(["function resolver(bytes32 node) view returns (address)"]);
const resolverAbi = parseAbi(["function addr(bytes32 node) view returns (address)"]);
const giftItemsAbi = parseAbi(["function batchItems(uint256 batchId) view returns ((address token, uint256 amount)[])"]);
// the mystery link contract's fees, fee wallet, a link's key and its signing domain (1.7.0)
const poolReadAbi = parseAbi([
  "function fees() view returns (uint32 feeBps, address drawFeeToken, uint96 drawFee)",
  "function settings() view returns (address feeWallet, uint32 ourFeeBps, bool paused, address verifier, address renderer, address beacon, uint8 maxSticker, uint256 boxesMade, uint256 poolsMade)",
  "function poolOf(uint256 poolId) view returns (address creator, uint40 createdAt, uint8 gateKind, bool closed, address linkKey, uint32 boxes, uint32 unclaimed, uint32 opens, uint32 drawn, uint40 claimFrom, uint40 claimUntil, uint64 totalUnits, uint64 drawnUnits)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
]);
// the quoters as views (they revert inside and catch), as the site reads them
const pathQuoterAbi = parseAbi(["function quoteExactOutput(bytes path, uint256 amountOut) view returns (uint256 amountIn, uint160[] a, uint32[] b, uint256 c)"]);
const aeroQuoterAbi = parseAbi(["function quoteExactOutputSingleV3(address pool, address tokenIn, uint256 amountOut, uint160 sqrtPriceLimitX96) view returns (uint256 amountIn, uint160 a, uint32 b)"]);
const aeroFactoryAbi = parseAbi(["function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address)"]);
const v4QuoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactOutputSingle(QuoteExactSingleParams params) view returns (uint256 amountIn, uint256 gasEstimate)",
]);

const ABI_OF = {
  8453: { normalBox: baseBoxAbi, premiumBox: baseBoxAbi, tokenBox: baseBoxAbi, boxSwapRouter: universalRouterAbi, giftBox: giftAbi, giftRouter: giftRouterAbi, aerodromeRouter: routerAbi, aeroRouter: routerAbi, uniswapRouter02: router02Abi, uniswapRouter: universalRouterAbi, permit2: permit2Abi, relayDepository: relayAbi, campaignVault: vaultAbi, mysteryGift: mysteryGiftAbi, mysteryGiftRouter: mysteryRouterAbi },
  4663: { normalBox: rhBoxAbi, premiumBox: rhBoxAbi, uniswapRouter: universalRouterAbi, permit2: permit2Abi, relayDepository: relayAbi, campaignVault: vaultAbi },
  1: { relayDepository: relayAbi },
  56: { relayDepository: relayAbi },
};

const sig = (abi) => abi.filter((x) => x.type === "function").map((f) => ({ signature: formatAbiItem(f), selector: toFunctionSelector(f) }));
/** Each contract's functions with their signatures and selectors: GET /api/agent/v1 `functions` must list the same. */
export const FUNCTIONS = {
  base: Object.fromEntries(Object.entries(ABI_OF[8453]).map(([k, abi]) => [k, sig(abi)])),
  robinhood: Object.fromEntries(Object.entries(ABI_OF[4663]).map(([k, abi]) => [k, sig(abi)])),
  ethereum: Object.fromEntries(Object.entries(ABI_OF[1]).map(([k, abi]) => [k, sig(abi)])),
  bnb: Object.fromEntries(Object.entries(ABI_OF[56]).map(([k, abi]) => [k, sig(abi)])),
  token: sig(approveAbi),
  // every call a Base router's multicall may hold: Aerodrome's and Aero's, and SwapRouter02's own exactInput
  multicall: [...sig(routerInnerAbi), ...sig(router02InnerAbi)].filter((f, i, all) => all.findIndex((g) => g.signature === f.signature) === i),
};

// Uniswap's Universal Router commands a plan uses, and each input's layout
const CMD = {
  0x00: { name: "V3_SWAP_EXACT_IN", layout: "address, uint256, uint256, bytes, bool, uint256[]" },
  0x04: { name: "SWEEP", layout: "address, address, uint256" },
  0x06: { name: "PAY_PORTION", layout: "address, address, uint256" },
  0x0b: { name: "WRAP_ETH", layout: "address, uint256" },
  0x0c: { name: "UNWRAP_WETH", layout: "address, uint256" },
  0x10: { name: "V4_SWAP", layout: "bytes, bytes[]" },
};
const V4_ACTIONS = "0x0b060e"; // SETTLE, SWAP_EXACT_IN_SINGLE, TAKE: one v4 hop
const V4 = {
  settle: "address, uint256, bool",
  swap: "((address, address, uint24, int24, address), bool, uint128, uint128, uint256, bytes)",
  take: "address, address, uint256",
};

/** 1.9.0: the $BOX router's commands, Universal Router 2.0's layouts (no per-hop price floors), and its one v4 swap's. */
const BOX_CMD = {
  0x00: "address, uint256, uint256, bytes, bool",
  0x04: CMD[0x04].layout,
  0x06: CMD[0x06].layout,
  0x0b: CMD[0x0b].layout,
  0x0c: CMD[0x0c].layout,
  0x10: CMD[0x10].layout,
};
const BOX_V4_SWAP = "((address, address, uint24, int24, address), bool, uint128, uint128, bytes)";

/** The campaign vault's plans (1.5.0): POST tx/partner and tx/campaign, by their request's `action`. */
/** 1.5.0: a new basket's first box, by its maker (POST tx/basket/create). */
const BASKET_CREATE = "basket_create";
const VAULT_ACTIONS = ["partner_create", "pool_withdraw", "partner_manager", "campaign_launch", "campaign_raise", "campaign_cancel", "campaign_claim"];
const VAULT_ACTION_OF = { create: "partner_create", withdraw: "pool_withdraw", manager: "partner_manager", launch: "campaign_launch", raise: "campaign_raise", cancel: "campaign_cancel", claim: "campaign_claim" };

/** 1.7.0: a mystery link's plans (POST tx/mystery, tx/mystery/claim, tx/mystery/open, tx/mystery/take-back). */
const MYSTERY_ACTIONS = ["mystery_link_create", "mystery_claim", "mystery_open", "mystery_take_back"];
/** Request bodies two actions share, by the action their shape reads as: an open of mystery link boxes is a gift open's
 *  `{ wallet, ids }`, so it is checked as a mystery open only when you name that action. */
const SAME_SHAPE = { gift_open: ["mystery_open"] };

/** The actions a plan can be, and which of them are checked against the chain itself. */
export const ACTIONS = ["buy", "open", "send", "settle", "swap", "bridge", "gift_create", "gift_link_create", "basket_buy", BASKET_CREATE, "gift_claim", "gift_open", "gift_take_back", "gift_top_up", ...VAULT_ACTIONS, ...MYSTERY_ACTIONS];
const READS_CHAIN = new Set(["buy", "settle", "swap", "bridge", "gift_create", "gift_link_create", "basket_buy", BASKET_CREATE, "gift_top_up", ...VAULT_ACTIONS, "mystery_link_create"]);
/** The actions whose request must name this version: the API plans its latest without one, which may one day be newer than
 *  this file (1 Dec 2026: the API serves 1.6.0 alone; before, it answered a request with no version as 1.2.0). */
const NEEDS_SKILL = new Set(["gift_create", "gift_link_create", "basket_buy", BASKET_CREATE, "gift_top_up", ...VAULT_ACTIONS, "mystery_link_create"]);

/** What a request body asks for, by its shape: the plan must be that, whatever it calls itself. */
export function actionOf(r) {
  if (!r || typeof r !== "object") return null;
  // the vault's requests name their action; a campaign's always name its partner page and code, a partner fee its chain
  if (typeof r.action === "string" && Object.hasOwn(VAULT_ACTION_OF, r.action)) {
    const kind = VAULT_ACTION_OF[r.action];
    if (kind === "campaign_claim" ? r.code === undefined : kind.startsWith("campaign_") && (r.slug === undefined || r.code === undefined)) return null;
    return kind;
  }
  if (r.from && r.to && typeof r.from === "object" && typeof r.to === "object" && r.amount !== undefined) return r.from.chain === r.to.chain ? "swap" : "bridge";
  // a mystery link names its prizes (1.7.0): a gift never does
  if (Array.isArray(r.items) && r.prizes !== undefined) return "mystery_link_create";
  // a new basket names itself and its items, never a recipient or a link
  if (Array.isArray(r.items) && typeof r.name === "string" && r.to === undefined && r.link === undefined) return BASKET_CREATE;
  if (Array.isArray(r.items)) return r.link ? "gift_link_create" : "gift_create";
  if (r.basket !== undefined) return "basket_buy";
  if (r.quantity !== undefined) return "buy";
  if (r.id !== undefined) return "settle";
  if (Array.isArray(r.ids) && r.to !== undefined) return "send";
  if (Array.isArray(r.ids) && r.chain !== undefined) return "open";
  if (Array.isArray(r.ids)) return "gift_open";
  // { wallet, chain, box } with no ids: open every sealed box of that kind the wallet holds (a recipient or a link
  // in it means another action written wrong, never an open)
  if (r.ids === undefined && r.to === undefined && r.batchId === undefined && r.chain !== undefined && r.box !== undefined) return "open";
  // a mystery link's claim or take back (1.7.0): its poolId, never a gift's batchId, items or ids
  if (r.poolId !== undefined && r.batchId === undefined && r.items === undefined && r.ids === undefined) return r.signature !== undefined ? "mystery_claim" : "mystery_take_back";
  // more boxes on a link: its batch, how many and how they are paid; never items, a link or recipients (a gift's own)
  if (r.batchId !== undefined && r.boxes !== undefined && r.payWith !== undefined && r.signature === undefined && r.items === undefined && r.link === undefined && r.to === undefined) return "gift_top_up";
  if (r.batchId !== undefined && r.signature !== undefined) return "gift_claim";
  if (r.batchId !== undefined) return "gift_take_back";
  return null;
}

class Stop extends Error {}
const stop = (m) => {
  throw new Stop(m);
};
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const nameOf = (chainId, address) => Object.entries(PINNED[chainId] ?? {}).find(([, a]) => same(a, address))?.[0];
const hexBytes = (hex) => (hex.length > 2 ? hex.slice(2).match(/../g).map((b) => parseInt(b, 16)) : []);
const isAddr = (v) => typeof v === "string" && isAddress(v, { strict: false });
const an = (word) => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;
/** The chain refused the call (a revert), as against an RPC that failed or a wallet short of gas money. */
const reverted = (e) => e instanceof BaseError && !e.walk((x) => x instanceof InsufficientFundsError)
  && !!e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ExecutionRevertedError || (x instanceof RpcRequestError && x.code === ExecutionRevertedError.code));

/** A decimal amount in a token's units: "2" USDC is 2000000. */
function units(v, decimals, field) {
  if (typeof v !== "string" && typeof v !== "number") stop(`${field} is missing`);
  const s = String(v);
  if (!/^\d+(\.\d+)?$/.test(s) || (s.split(".")[1]?.length ?? 0) > decimals) stop(`${field} is not an amount in the token's units`);
  return parseUnits(s, decimals);
}
function int(v, field) {
  if (!(typeof v === "number" && Number.isSafeInteger(v) && v >= 0) && !(typeof v === "string" && /^\d{1,30}$/.test(v))) stop(`${field} is not a whole number`);
  return BigInt(v);
}
/** Unix seconds or an ISO 8601 date, as the API reads link times. */
function when(v, field) {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : typeof v === "string" ? Math.floor(Date.parse(v) / 1000) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) stop(`${field} is not a time`);
  return n;
}

/** A step's arguments, its Base builder code taken off: what follows the arguments must be that code or nothing. */
function strip(chainId, data) {
  const d = data.toLowerCase();
  const tag = BUILDER_SUFFIX.slice(2);
  return chainId === 8453 && d.endsWith(tag) && d.length > 10 + tag.length ? `0x${d.slice(2, d.length - tag.length)}` : d;
}

/** `data` decoded with `abi`, and nothing else in it: encoding the decoded call again must give the same bytes. */
function exact(abi, data, where) {
  let call;
  try {
    call = decodeFunctionData({ abi, data });
  } catch {
    stop(`${where} calls a function this file does not allow`);
  }
  if (encodeFunctionData({ abi, functionName: call.functionName, args: call.args }).toLowerCase() !== data.toLowerCase()) {
    stop(`${where} carries bytes besides its arguments (and Base's builder code)`);
  }
  return call;
}

function exactParams(layout, data, where) {
  const params = parseAbiParameters(layout);
  let out;
  try {
    out = decodeAbiParameters(params, data);
  } catch {
    stop(`${where} does not decode`);
  }
  if (encodeAbiParameters(params, out).toLowerCase() !== data.toLowerCase()) stop(`${where} carries extra bytes`);
  return out;
}

/** A Slipstream or Uniswap v3 path's tokens: 20 bytes each, 3 between them (a tick spacing or a fee tier). */
function pathTokens(path, where) {
  const hex = path.slice(2);
  if (hex.length < 86 || (hex.length - 40) % 46 !== 0) stop(`${where}'s path is malformed`);
  const out = [];
  for (let i = 0; i < hex.length; i += 46) out.push(getAddress(`0x${hex.slice(i, i + 40)}`));
  return out;
}

/** Each step decoded: an exact approve on a token, or a call on a pinned contract, nothing else. */
function decodeStep(s, i, chainId) {
  const n = `step ${i + 1}`;
  if (s?.chainId !== chainId) stop(`${n} is for chain ${clean(s?.chainId, 20)}, not ${CHAIN_NAME[chainId]} (${chainId})`);
  if (!isAddr(s.to) || typeof s.data !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(s.data)) stop(`${n} is malformed`);
  if (typeof s.value !== "string" || !/^\d+$/.test(s.value)) stop(`${n}'s value is not wei as a decimal string`);
  const value = BigInt(s.value);
  // the same amount in ETH, for a wallet that takes ETH (Bankr's agent): never a different number from the wei
  if (s.valueEth !== undefined && s.valueEth !== formatEther(value)) stop(`${n}'s valueEth is ${clean(s.valueEth, 40)}, not its value of ${formatEther(value)} ETH`);
  const data = strip(chainId, s.data);
  const name = nameOf(chainId, s.to);
  if (!name) {
    // only a token's approve goes to an address this file does not pin: anything else is the address's fault, not the call's
    if (!data.startsWith(APPROVE_SELECTOR)) stop(`${n} targets ${s.to}, a contract this file does not pin`);
    const { args: [spender, amount] } = exact(approveAbi, data, `${n} (on ${s.to})`);
    if (value !== 0n) stop(`${n} sends ETH with an approve`);
    const spenderName = nameOf(chainId, spender);
    if (!spenderName) stop(`${n} approves ${spender}, which is not a Gifted Stock contract`);
    return { n, kind: "approve", token: getAddress(s.to), spender: spenderName, amount, value };
  }
  const { functionName: fn, args } = exact(ABI_OF[chainId][name], data, `${n} (${name})`);
  return { n, kind: "call", name, to: getAddress(s.to), fn, args, value };
}

function call(s, names, fns, what) {
  if (!s || s.kind !== "call" || !names.includes(s.name) || !fns.includes(s.fn)) stop(`${s?.n ?? "a step"} is not ${what}`);
  return s;
}
function approval(s, token, spender, amount) {
  if (s.kind !== "approve") stop(`${s.n} is not an approval`);
  if (!same(s.token, token)) stop(`${s.n} approves ${s.token}, not ${token}`);
  if (s.spender !== spender) stop(`${s.n} approves ${s.spender}, not ${spender}`);
  if (s.amount !== amount) stop(`${s.n} approves ${s.amount}, and the step it is for takes ${amount}`);
}
function noEth(s) {
  if (s.value !== 0n) stop(`${s.n} sends ETH it has no use for`);
}
function steps(c, min, max) {
  if (c.steps.length < min || c.steps.length > max) stop(`${an(c.kind)} plan has ${min === max ? min : `${min} to ${max}`} step(s), this one ${c.steps.length}`);
}
function boxOf(c) {
  // 1.9.0: the $BOX box on Base, named "token" ("box" and "$box" too, as the API takes it)
  if (c.chainId === 8453 && typeof c.request.box === "string" && /^(token|\$?box)$/i.test(c.request.box.trim())) return "tokenBox";
  if (c.request.box !== "normal" && c.request.box !== "premium") stop(`request.box is normal or premium${c.chainId === 8453 ? ', or "token" (the $BOX box)' : ""}`);
  return c.request.box === "premium" ? "premiumBox" : "normalBox";
}
function sameIds(ids, asked, n) {
  if (!Array.isArray(asked) || !asked.length) stop("request.ids is missing");
  const a = asked.map((x) => String(int(x, "request.ids"))).sort();
  const b = ids.map(String).sort();
  if (a.length !== b.length || a.some((x, i) => x !== b[i])) stop(`${n} names other boxes than the ones asked`);
}

/** An amount in words: the token's own decimals and symbol, read on the chain when a client can; else raw units. */
function wordsFor(pub, chainId) {
  const known = new Map();
  return async (token, amount) => {
    if (same(token, zeroAddress)) return `${formatUnits(amount, 18)} ETH`;
    if (MONEY[chainId] && same(token, MONEY[chainId].address)) return `${formatUnits(amount, 6)} ${MONEY[chainId].symbol}`;
    const outer = Object.entries(OUTER_MONEY[chainId] ?? {}).find(([, t]) => same(t.address, token));
    if (outer) return `${formatUnits(amount, outer[1].decimals)} ${outer[0]}`;
    if (!pub) return `${amount} raw units of ${token}`;
    if (!known.has(token)) {
      const [d, s] = await Promise.all([
        pub.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
        pub.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }).catch(() => null),
      ]);
      // a token's symbol is its deployer's text: cleaned before it is printed (29 Nov 2026), its address when it has none
      known.set(token, [d, clean(s, 20) || token]);
    }
    const [d, s] = known.get(token);
    return `${formatUnits(amount, d)} ${s}`;
  };
}

/**
 * The money a bridge side names on Ethereum or BNB Chain (1.6.0): ETH on Ethereum or a dollar this file pins there by its
 * symbol or address. Nothing else crosses from or to those chains.
 */
function outerMoneyOf(chainId, asked, field) {
  if (typeof asked !== "string" || !asked) stop(`${field} names no token`);
  if (chainId === 1 && (/^eth$/i.test(asked) || same(asked, zeroAddress))) return { address: zeroAddress, decimals: 18, symbol: "ETH", kind: "eth" };
  const hit = Object.entries(OUTER_MONEY[chainId]).find(([sym, t]) => same(asked, sym) || same(asked, t.address));
  if (!hit) stop(`${field}: a bridge moves ${chainId === 1 ? "ETH, USDC or USDT" : "USDT"} on ${CHAIN_NAME[chainId]}, not ${clean(asked, 60)}`);
  return { address: getAddress(hit[1].address), decimals: hit[1].decimals, symbol: hit[0], kind: "money" };
}

/** What a bridge pays on the other chain: ETH or that chain's money (USDC on Base, USDG on Robinhood Chain; on Ethereum USDC
 *  or USDT, on BNB Chain USDT), nothing else; never Ethereum with BNB Chain. */
function bridgeTo(r, fromChainId) {
  const chainId = CHAIN_ID[r.to?.chain];
  if (!chainId || chainId === fromChainId) stop("a bridge goes to another chain: request.to.chain is base, robinhood, ethereum or bnb, not the one it leaves");
  if (OUTER_IDS.has(chainId) && OUTER_IDS.has(fromChainId)) stop("Ethereum and BNB Chain bridge with Base or Robinhood Chain, never with each other");
  const asked = r.to?.token;
  if (typeof asked !== "string" || !asked) stop("to names no token");
  if (OUTER_IDS.has(chainId)) {
    const t = outerMoneyOf(chainId, asked, "to");
    return { chain: r.to.chain, address: t.address, decimals: t.decimals, symbol: t.symbol };
  }
  if (/^eth$/i.test(asked) || same(asked, zeroAddress)) return { chain: r.to.chain, address: zeroAddress, decimals: 18, symbol: "ETH" };
  const m = MONEY[chainId];
  if (same(asked, m.symbol) || same(asked, m.address)) return { chain: r.to.chain, address: getAddress(m.address), decimals: 6, symbol: m.symbol };
  stop(`a bridge pays ETH or ${m.symbol} on ${CHAIN_NAME[chainId]}, not ${asked.slice(0, 60)}`);
}

/** Code at an address that makes it a contract wallet: any but none and an EIP-7702 delegation (an EOA's own). */
const contractCode = (code) => typeof code === "string" && code !== "0x" && code.length > 2 && !code.toLowerCase().startsWith("0xef0100");

/** The EIP-712 types of a Relay v1 order, as Relay's settlement SDK hashes it into the id its deposit carries
 *  (relayprotocol/relay-settlement, packages/sdk/src/order, `getOrderId`). */
/** The solver Relay's orders name (every quote on 27 Nov 2026 and 29 Nov 2026, both chains, all four directions): an order
 *  naming another stops (29 Nov 2026; it went to review before) - its refunds' minimum is 0, so a solver Relay does not
 *  run could take the deposit and refund nothing. */
const RELAY_SOLVERS = ["0xf70da97812cb96acdf810712aa562db8dfa3dbef"];

const RELAY_ORDER_TYPES = {
  Order: [{ name: "version", type: "string" }, { name: "solverChainId", type: "string" }, { name: "solver", type: "address" }, { name: "salt", type: "uint256" }, { name: "inputs", type: "Input[]" }, { name: "output", type: "Output" }, { name: "fees", type: "Fee[]" }],
  Input: [{ name: "payment", type: "InputPayment" }, { name: "refunds", type: "InputRefund[]" }],
  InputPayment: [{ name: "chainId", type: "string" }, { name: "currency", type: "bytes" }, { name: "amount", type: "uint256" }, { name: "weight", type: "uint256" }],
  InputRefund: [{ name: "chainId", type: "string" }, { name: "recipient", type: "bytes" }, { name: "currency", type: "bytes" }, { name: "minimumAmount", type: "uint256" }, { name: "deadline", type: "uint32" }, { name: "extraData", type: "bytes" }],
  Output: [{ name: "chainId", type: "string" }, { name: "payments", type: "OutputPayment[]" }, { name: "deadline", type: "uint32" }, { name: "calls", type: "bytes[]" }, { name: "extraData", type: "bytes" }],
  OutputPayment: [{ name: "recipient", type: "bytes" }, { name: "currency", type: "bytes" }, { name: "minimumAmount", type: "uint256" }, { name: "expectedAmount", type: "uint256" }],
  Fee: [{ name: "recipientChainId", type: "string" }, { name: "recipient", type: "bytes" }, { name: "currencyChainId", type: "string" }, { name: "currency", type: "bytes" }, { name: "amount", type: "uint256" }],
};

/**
 * Relay's order behind a bridge's deposit (`summary.route.order`): it must hash to the deposit's id, take exactly the
 * deposit (this chain, token and amount), pay only `me` on the other chain in the token asked at least the summary's
 * minimum and `want.floor` (read here, never the API's word), carry no calls, refund only `me` - in what was sent or what
 * was asked, with one refund at least in what was sent on the chain it leaves - name Relay's solver and carry no fee but
 * ours, 1% of the deposit at most. Returns the least it pays.
 */
function relayOrder(o, id, want, n) {
  if (!o || typeof o !== "object") stop(`${n}: the plan carries no Relay order (summary.route.order), so where the bridge pays can not be checked: do not send it`);
  if (o.version !== "v1") stop(`${n}: Relay's order is version ${clean(o.version, 20)}, which this file does not read`);
  const hex = (v, f) => {
    if (typeof v !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(v)) stop(`Relay's order: ${f} is not hex`);
    return v.toLowerCase();
  };
  const num = (v, f) => {
    if (typeof v !== "string" || !/^(\d{1,78}|0x[0-9a-fA-F]{1,64})$/.test(v)) stop(`Relay's order: ${f} is not a number`);
    return BigInt(v);
  };
  const u32 = (v, f) => {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) stop(`Relay's order: ${f} is not a time`);
    return v;
  };
  const str = (v, f) => {
    if (typeof v !== "string") stop(`Relay's order: ${f} is missing`);
    return v;
  };
  const list = (v, f) => {
    if (!Array.isArray(v)) stop(`Relay's order: ${f} is not a list`);
    return v;
  };
  const out = o.output ?? {};
  const data = {
    version: "v1",
    solverChainId: str(o.solverChainId, "solverChainId"),
    solver: isAddr(o.solver) ? getAddress(o.solver) : stop("Relay's order: solver is not an address"),
    salt: num(o.salt, "salt"),
    inputs: list(o.inputs, "inputs").map((i) => ({
      payment: { chainId: str(i?.payment?.chainId, "payment.chainId"), currency: hex(i?.payment?.currency, "payment.currency"), amount: num(i?.payment?.amount, "payment.amount"), weight: num(i?.payment?.weight, "payment.weight") },
      refunds: list(i?.refunds, "refunds").map((x) => ({ chainId: str(x?.chainId, "refund.chainId"), recipient: hex(x?.recipient, "refund.recipient"), currency: hex(x?.currency, "refund.currency"), minimumAmount: num(x?.minimumAmount, "refund.minimumAmount"), deadline: u32(x?.deadline, "refund.deadline"), extraData: hex(x?.extraData, "refund.extraData") })),
    })),
    output: {
      chainId: str(out.chainId, "output.chainId"),
      payments: list(out.payments, "output.payments").map((p) => ({ recipient: hex(p?.recipient, "payment.recipient"), currency: hex(p?.currency, "payment.currency"), minimumAmount: num(p?.minimumAmount, "payment.minimumAmount"), expectedAmount: num(p?.expectedAmount, "payment.expectedAmount") })),
      deadline: u32(out.deadline, "output.deadline"),
      calls: list(out.calls, "output.calls").map((x) => hex(x, "output.calls")),
      extraData: hex(out.extraData, "output.extraData"),
    },
    fees: list(o.fees ?? [], "fees").map((f) => ({ recipientChainId: str(f?.recipientChainId, "fee.recipientChainId"), recipient: hex(f?.recipient, "fee.recipient"), currencyChainId: str(f?.currencyChainId, "fee.currencyChainId"), currency: hex(f?.currency, "fee.currency"), amount: num(f?.amount, "fee.amount") })),
  };
  if (!same(hashStruct({ types: RELAY_ORDER_TYPES, primaryType: "Order", data }), id)) stop(`${n} deposits for Relay order ${id}, and the order in the plan is another: do not send it`);
  // what it takes: exactly the deposit
  if (data.inputs.length !== 1) stop(`Relay's order takes ${data.inputs.length} payments, not the one deposit`);
  const [input] = data.inputs;
  if (input.payment.chainId !== want.from.chain || !same(input.payment.currency, want.from.address) || input.payment.amount !== want.amount) stop("Relay's order takes another chain, token or amount than the deposit");
  // where it refunds: only you, in what you sent or what you asked for, and at least once in what you sent where you sent it
  // (29 Nov 2026: an order with no refunds passed, and the line said "refunds only to your wallet"). Relay writes each
  // refund's minimumAmount as 0 (every quote on 29 Nov 2026), so it can't be held to more. On the other chain also in what
  // you sent, there (1.6.0: between Base and Ethereum Relay refunds ETH for ETH and USDC for USDC where it pays)
  for (const x of input.refunds) {
    if (!same(x.recipient, want.me)) stop(`Relay's order refunds ${x.recipient}, not your wallet`);
    const ok = (x.chainId === want.from.chain && same(x.currency, want.from.address))
      || (x.chainId === want.to.chain && (same(x.currency, want.to.address) || (!!want.sentThere && same(x.currency, want.sentThere))));
    if (!ok) stop(`Relay's order refunds in ${x.currency} on ${clean(x.chainId, 20)}, not in what you sent or asked for`);
  }
  if (!input.refunds.some((x) => x.chainId === want.from.chain && same(x.currency, want.from.address))) stop("Relay's order has no refund to your wallet in what you sent: if nobody fills it, nothing comes back");
  // its fees: ours only (Relay's own cost is in its price, and its orders carry none), 1% of the deposit at most
  let fees = 0n;
  for (const f of data.fees) {
    if (!same(f.recipient, FEE_WALLET)) stop(`Relay's order pays a fee to ${f.recipient}, not the fee wallet`);
    if (f.recipientChainId !== want.from.chain || f.currencyChainId !== want.from.chain || !same(f.currency, want.from.address)) stop("Relay's order takes a fee in other than what you sent");
    fees += f.amount;
  }
  if (fees * 10_000n > want.amount * BRIDGE_FEE_BPS) stop(`Relay's order takes ${formatUnits(fees, want.from.decimals)} ${want.from.symbol} in fees, over 1% of the deposit`);
  if (!RELAY_SOLVERS.some((x) => same(x, data.solver))) stop(`Relay's order names solver ${data.solver}, not the one Relay's quotes name: build the plan again`);
  // what it pays: only you, on the chain and in the token asked, at least the summary's minimum, with no calls
  if (data.output.chainId !== want.to.chain) stop(`Relay's order pays on ${clean(data.output.chainId, 20)}, not ${want.to.chain}`);
  if (data.output.calls.length) stop("Relay's order makes calls on the other chain");
  if (data.output.payments.length !== 1) stop(`Relay's order makes ${data.output.payments.length} payments, not one to your wallet`);
  const [p] = data.output.payments;
  if (!same(p.recipient, want.me)) stop(`Relay's order pays ${p.recipient}, not your wallet`);
  if (!same(p.currency, want.to.address)) stop(`Relay's order pays in ${p.currency}, not ${want.to.symbol}`);
  if (p.minimumAmount < want.min) stop(`Relay's order guarantees ${formatUnits(p.minimumAmount, want.to.decimals)} ${want.to.symbol}, under the summary's minimumOut`);
  // the minimum itself, against a price read here (29 Nov 2026: it was the API's word, and 1 unit passed)
  if (p.minimumAmount < want.floor) stop(`Relay's order guarantees ${formatUnits(p.minimumAmount, want.to.decimals)} ${want.to.symbol}, under the ${formatUnits(want.floor, want.to.decimals)} the deposit is worth less the bridge's limit (${want.fair})`);
  return { min: p.minimumAmount };
}

/**
 * The token a request names: ETH and the chain's money by name, anything else by its address or by the symbol the
 * token itself answers on the chain. A token the API picked for a ticker must also be one only the real token can be
 * (29 Nov 2026: any token calling itself NVDAc passed): on Base a token of BASE_TOKENS at its pinned address, else a
 * tokenized stock's 0xb2 address; on Robinhood Chain a beacon proxy of Robinhood's stock token beacon. A stock still goes
 * to `review`: check its address against Coinbase's or Robinhood's own list.
 */
async function tokenOf(c, asked, claimed, field) {
  const m = MONEY[c.chainId];
  if (typeof asked !== "string" || !asked) stop(`${field} names no token`);
  if (/^eth$/i.test(asked) || same(asked, zeroAddress)) return { address: zeroAddress, decimals: 18, symbol: "ETH", kind: "eth" };
  if (same(asked, m.symbol) || same(asked, m.address)) return { address: getAddress(m.address), decimals: 6, symbol: m.symbol, kind: "money" };
  // 1.9.0: $BOX by name or address, only at its pinned address
  if (c.chainId === 8453 && (namesBox(asked) || same(asked, BOX_TOKEN))) {
    if (claimed && !same(claimed, BOX_TOKEN)) stop(`${field}: $BOX on Base is ${BOX_TOKEN}, and the plan names ${clean(claimed, 42)}: a look-alike`);
    c.lines.push(`${field}: $BOX is the token at the address this file pins for it`);
    return { address: getAddress(BOX_TOKEN), decimals: 18, symbol: "$BOX", kind: "stock" };
  }
  const byAddress = isAddr(asked);
  if (byAddress && claimed && !same(claimed, asked)) stop(`${field}: the plan names ${clean(claimed, 42)}, not ${asked}`);
  if (!byAddress && !isAddr(claimed)) stop(`${field}: the plan does not say which token ${asked} is`);
  const address = getAddress(byAddress ? asked : claimed);
  if (same(address, m.weth)) stop(`${field}: name ETH, not WETH`);
  const [decimals, symbol] = await Promise.all([
    c.pub.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
    c.pub.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
  ]);
  const shown = clean(symbol, 20) || address;
  if (byAddress) return { address, decimals: Number(decimals), symbol: shown, kind: "stock" };
  // on Base a stock's ticker finds its tokenized stock ("NVDA" is NVDAc), as the API and a Swap tab link take it
  if (!same(symbol, asked) && !(c.chainId === 8453 && same(symbol, `${asked}c`))) stop(`${field}: ${address} is ${shown}, not ${clean(asked, 32)}`);
  if (c.chainId === 8453) {
    const pinned = Object.entries(BASE_TOKENS).find(([k]) => same(k, asked) || same(k, symbol));
    if (pinned) {
      if (!same(pinned[1], address)) stop(`${field}: ${pinned[0]} on Base is ${pinned[1]}, and the plan names ${address}: a look-alike`);
      c.lines.push(`${field}: ${pinned[0]} is the token at the address this file pins for it`);
      return { address, decimals: Number(decimals), symbol: shown, kind: "stock" };
    }
    if (!BASE_STOCK.test(address)) stop(`${field}: ${address} is not a tokenized stock on Base (their addresses start 0xb2 and twenty zeros): the plan names a look-alike of ${clean(asked, 32)}`);
  } else {
    const slot = await c.pub.getStorageAt({ address, slot: BEACON_SLOT });
    if (typeof slot !== "string" || !same(`0x${slot.slice(-40)}`, RH_STOCK_BEACON)) stop(`${field}: ${address} is not a Robinhood stock token (it does not run on Robinhood's stock token beacon): the plan names a look-alike of ${clean(asked, 32)}`);
  }
  c.review.push(`${field}: the API says ${clean(asked, 32)} is ${address}, a ${c.chainId === 8453 ? "tokenized stock's address on Base" : "Robinhood stock token"}: check it against ${c.chainId === 8453 ? "Coinbase's list of tokenized stocks" : "Robinhood's stock token registry"}`);
  return { address, decimals: Number(decimals), symbol: shown, kind: "stock" };
}

/** viem's ENS normalizer, loaded only when a name is asked (most plans name none). */
let normalizer;
const nonZero = (a) => isAddr(a) && !same(a, zeroAddress);

/**
 * A name (x.base.eth, x.eth) resolved on your own clients, as the SDK resolves it (29 Nov 2026: the API's answer was
 * review only): a basename on your Base client (Basenames' registry, then the name's resolver), any other .eth name on
 * your Ethereum client (`clients[1]`). `{ address, on }` it resolves; `{ none, on }` it surely does not; `{ why }` it
 * can't be told here.
 */
async function nameTo(c, raw) {
  normalizer ??= import("viem/ens").then((m) => m.normalize);
  let name;
  try {
    name = (await normalizer)(String(raw).trim());
  } catch {
    return { none: true, on: "Base" };
  }
  const basename = /\.base\.eth$/.test(name);
  const baseClient = c.clients[8453];
  const main = c.clients[1] ?? c.clients.mainnet;
  if (baseClient) {
    try {
      const node = namehash(name);
      const resolver = await baseClient.readContract({ address: BASENAME_REGISTRY, abi: registryAbi, functionName: "resolver", args: [node] });
      if (nonZero(resolver)) {
        const address = await baseClient.readContract({ address: resolver, abi: resolverAbi, functionName: "addr", args: [node] });
        if (nonZero(address)) return { address: getAddress(address), on: "Base" };
      }
      if (basename) return { none: true, on: "Base" };
    } catch {
      if (basename) return { why: "your Base client did not answer" };
    }
  } else if (basename) return { why: "no Base client was given" };
  if (!main) return { why: "an ENS name resolves on Ethereum, and no Ethereum client (clients[1], MAINNET_RPC_URL) was given" };
  try {
    const address = await main.getEnsAddress({ name });
    return nonZero(address) ? { address: getAddress(address), on: "Ethereum" } : { none: true, on: "Ethereum" };
  } catch {
    return { why: "your Ethereum client did not answer" };
  }
}

/**
 * Checks `plan` (an answer of the agent API) for `wallet` against `request`, the body you sent: the plan must be what
 * that body asks for. `action` (optional) must agree with the body. `linkKeyAddress`: the address of a gift link's key
 * you made. `managerPays`: your human said yes to paying for a launch or a raise of a partner your wallet only manages.
 * `maxBoxUsd`: the most your human pays for one box of a basket, in dollars (also read from the request's own `maxBoxUsd`).
 * `clients`: viem public clients by chain id (swaps, bridges, buys, settles and gifts need them; `1`, Ethereum's, only
 * resolves .eth names).
 */
export async function verifyPlan(plan, { wallet, request, action, linkKeyAddress, managerPays = false, maxBoxUsd, clients, now = Math.floor(Date.now() / 1000) } = {}) {
  const out = { lines: [], review: [], unchecked: [], expect: null };
  try {
    if (!isAddr(wallet)) stop("give your wallet's address");
    const me = getAddress(wallet);
    if (!request || typeof request !== "object") stop("give the request body you sent: the plan is checked against it");
    const asked = actionOf(request);
    const kind = action ?? asked;
    if (!ACTIONS.includes(kind)) stop("the request body is not one this file knows");
    if (action && asked && action !== asked && !SAME_SHAPE[asked]?.includes(action)) stop(`the request body asks for ${an(asked)}, not ${an(action)}`);
    if (request.wallet !== undefined && !same(request.wallet, me)) stop("the request names another wallet");
    if (request.skill !== undefined && request.skill !== VERSION) stop(`the request names skill ${String(request.skill).slice(0, 20)}, and this file is ${VERSION}`);
    if (NEEDS_SKILL.has(kind) && request.skill !== VERSION) stop(`send "skill": "${VERSION}" with the request: this file checks ${VERSION}'s plans, and the API plans its latest version without one`);
    // Ethereum and BNB Chain (1.6.0): money only bridges there
    const outerSide = [request.from?.chain, request.to?.chain].some((x) => x === "ethereum" || x === "bnb");
    if (outerSide && kind !== "bridge") stop("nothing swaps on Ethereum or BNB Chain here: money only bridges there, with Base or Robinhood Chain");
    if (outerSide && request.skill !== VERSION) stop(`send "skill": "${VERSION}" with the request: this file checks ${VERSION}'s bridges with Ethereum and BNB Chain`);
    if (!plan || typeof plan !== "object" || !Array.isArray(plan.steps) || plan.steps.length === 0) stop("the plan has no steps");
    if (!action && SAME_SHAPE[kind]?.includes(plan.action)) stop(`the request body is the same for ${an(kind)} and ${an(plan.action)}: name the action you asked for (--action ${plan.action}, \`action\` from JavaScript)`);
    if (plan.action !== kind) stop(`you asked for ${an(kind)} and the plan is ${an(clean(plan.action, 40))}`);
    // a launch's chain is the prize's; every other vault action names its own (never the plan's word)
    const chainName = kind === "swap" || kind === "bridge" ? request.from?.chain : kind.startsWith("gift") || kind.startsWith("mystery") || kind === "basket_buy" ? "base"
      : kind === "campaign_launch" ? request.prize?.chain : kind === BASKET_CREATE ? "base" : request.chain;
    const chainId = CHAIN_ID[chainName];
    if (!chainId || (OUTER_IDS.has(chainId) && kind !== "bridge")) stop("the request names no chain (base or robinhood; ethereum or bnb for a bridge's side)");
    if (plan.validUntil !== undefined && !(typeof plan.validUntil === "number" && Number.isSafeInteger(plan.validUntil))) stop("the plan's validUntil is not unix seconds");
    if (plan.validUntil !== undefined && !(plan.validUntil > now)) stop("the plan is past its validUntil: build it again");
    if (plan.validUntil !== undefined && plan.validUntil > now + 2 * 3_600) stop("the plan's validUntil is hours away: no plan lasts that long");
    if (plan.summary?.fee?.to !== undefined && !same(plan.summary.fee.to, FEE_WALLET)) stop(`the summary's fee goes to ${clean(plan.summary.fee.to, 42)}, not the fee wallet`);
    const pub = clients?.[chainId] ?? (chainId === 1 ? clients?.mainnet : undefined);
    if (READS_CHAIN.has(kind) && !pub) {
      // a bridge leaving Ethereum or BNB Chain is read there: with no client of yours for it, nothing on that chain is checked
      if (OUTER_IDS.has(chainId)) {
        out.unchecked.push(`every step: they are on ${CHAIN_NAME[chainId]} and no ${CHAIN_NAME[chainId]} client was given (${RPC_ENV[chainId]}, clients[${chainId}])`);
        stop(`a bridge from ${CHAIN_NAME[chainId]} is checked on ${CHAIN_NAME[chainId]}: give ${RPC_ENV[chainId]} (clients[${chainId}] from JavaScript)`);
      }
      stop(`${an(kind)} is checked against the chain: run with chain reads (drop --offline)`);
    }
    const c = { kind, me, plan, request, chainId, pub, clients: clients ?? {}, now, linkKeyAddress, managerPays: managerPays === true, maxBoxUsd, out, review: out.review, lines: out.lines, unchecked: out.unchecked, words: wordsFor(pub, chainId) };
    c.steps = plan.steps.map((s, i) => decodeStep(s, i, chainId));
    await CHECKS[kind](c);
    return { ok: true, problems: [], ...out, lines: inStepOrder(out.lines), unchecked: [...new Set(out.unchecked)] };
  } catch (e) {
    const problem = e instanceof Stop ? e.message : `the plan could not be checked: ${e?.shortMessage ?? e?.message ?? e}`;
    return { ok: false, problems: [problem], ...out };
  }
}

const CHECKS = {
  async buy(c) {
    const box = boxOf(c);
    const qty = int(c.request.quantity, "request.quantity");
    const pay = c.request.payWith ?? "ETH";
    const last = c.steps.at(-1);
    if (pay === "ETH") {
      steps(c, 1, 1);
      call(last, [box], ["mintWithEth"], `a buy of ${box} with ETH`);
      if (last.args[0] !== qty) stop(`${last.n} buys ${last.args[0]} boxes, not ${qty}`);
      // the box refunds what is over its price; more than 5% over today's quote is still no plan of ours
      const cost = await c.pub.readContract({ address: PINNED[c.chainId][box], abi: boxReadAbi, functionName: "mintPriceWei", args: [qty] });
      if (last.value > (cost * 105n) / 100n) stop(`${last.n} sends ${formatUnits(last.value, 18)} ETH, over 5% above the box's ${formatUnits(cost, 18)}`);
      c.lines.push(`${last.n}: buy ${qty} ${c.request.box} box${qty === 1n ? "" : "es"}, sending ${formatUnits(last.value, 18)} ETH (the box takes its price and sends the rest back)`);
      return;
    }
    if (pay !== MONEY[c.chainId].symbol) stop(`request.payWith is ETH or ${MONEY[c.chainId].symbol} on ${CHAIN_NAME[c.chainId]}`);
    steps(c, 1, 2);
    call(last, [box], ["mint"], `a buy of ${box} with ${pay}`);
    noEth(last);
    if (last.args[0] !== qty) stop(`${last.n} buys ${last.args[0]} boxes, not ${qty}`);
    const price = await c.pub.readContract({ address: PINNED[c.chainId][box], abi: boxReadAbi, functionName: "price" });
    if (c.steps.length === 2) {
      approval(c.steps[0], MONEY[c.chainId].address, box, price * qty);
      c.lines.push(`${c.steps[0].n}: approve exactly ${formatUnits(price * qty, 6)} ${pay} for the ${c.request.box} box`);
    }
    c.lines.push(`${last.n}: buy ${qty} ${c.request.box} box${qty === 1n ? "" : "es"} for ${formatUnits(price * qty, 6)} ${pay}`);
  },

  async open(c) {
    const box = boxOf(c);
    steps(c, 1, 1);
    const s = call(c.steps[0], [box], ["open"], `an open of ${box}`);
    if (c.request.ids !== undefined) sameIds(s.args[0], c.request.ids, s.n);
    else {
      // no ids asked: the API chose them, so each must be a distinct box this wallet holds (the box refuses one not
      // sealed); read on the chain, or left to your own look without chain reads
      const ids = s.args[0];
      if (!ids.length || ids.length > 200 || new Set(ids.map(String)).size !== ids.length) stop(`${s.n} opens ${ids.length} boxes, or some twice`);
      if (c.pub) {
        const owners = await Promise.all(ids.map((id) => c.pub.readContract({ address: PINNED[c.chainId][box], abi: boxReadAbi, functionName: "ownerOf", args: [id] })));
        const other = ids.find((id, i) => !same(owners[i], c.me));
        if (other !== undefined) stop(`${s.n} opens box ${other}, which is not in your wallet`);
      } else c.review.push(`the API chose boxes ${ids.join(", ")} to open: check they are yours to open`);
    }
    c.lines.push(`${s.n}: open boxes ${s.args[0].join(", ")}, sending ${formatUnits(s.value, 18)} ETH (the box takes its fee and sends the rest back)`);
  },

  async send(c) {
    const box = boxOf(c);
    steps(c, 1, 1);
    const s = call(c.steps[0], [box], ["sendCards"], `a send of ${box}`);
    noEth(s);
    sameIds(s.args[1], c.request.ids, s.n);
    const to = c.request.to;
    if (isAddr(to)) {
      if (!same(s.args[0], to)) stop(`${s.n} sends to ${s.args[0]}, not ${to}`);
    } else if (typeof to === "string" && to) {
      // a name is resolved here on your own clients (29 Nov 2026: it was the API's word, review only)
      const got = await nameTo(c, to);
      if (got.address) {
        if (!same(got.address, s.args[0])) stop(`${s.n} sends to ${s.args[0]}, and ${clean(to, 80)} is ${got.address} on your ${got.on} client`);
        c.lines.push(`${s.n}: ${clean(to, 80)} is ${got.address} on your ${got.on} client`);
      } else if (got.none) stop(`${clean(to, 80)} is no wallet on your ${got.on} client: send to an address`);
      else c.review.push(`${s.n} sends to ${s.args[0]}, which the API resolved from ${clean(to, 80)}; it could not be resolved here (${got.why}): check it is the wallet meant`);
    } else stop("request.to is missing");
    c.lines.push(`${s.n}: send sealed boxes ${s.args[1].join(", ")} to ${s.args[0]}`);
  },

  async settle(c) {
    const box = boxOf(c);
    steps(c, 1, 1);
    const s = call(c.steps[0], [box], ["settle", "cancelStuck", "revealAndSettle"], `a settle of ${box}`);
    noEth(s);
    const id = int(c.request.id, "request.id");
    if (!s.args[1].includes(id)) stop(`${s.n} settles a batch without box ${id}`);
    const address = PINNED[c.chainId][box];
    const batch = await c.pub.readContract({ address, abi: batchOwnerAbi, functionName: "batchOf", args: [s.args[0]] });
    if (!same(batch.owner, c.me)) stop(`${s.n} settles batch ${s.args[0]}, which another wallet opened`);
    // a settle by its owner forfeits the prize of a stock that can't be sent now, where the box's own owner's settle
    // waits (it reverts): simulated as that owner, as the SDK's settlePlan does (29 Nov 2026: unchecked before)
    if (s.fn !== "cancelStuck") {
      if (c.request.acceptForfeit !== undefined && c.request.acceptForfeit !== true) stop("request.acceptForfeit is true or left out");
      if (c.request.acceptForfeit === true) c.lines.push(`${s.n}: your request accepts losing the prize of any stock that can't be sent now (acceptForfeit)`);
      else {
        const admin = await c.pub.readContract({ address, abi: ownerAbi, functionName: "owner" });
        try {
          await c.pub.simulateContract({ address, abi: ABI_OF[c.chainId][box], functionName: s.fn, args: s.args, account: admin });
        } catch (e) {
          if (reverted(e)) stop(`${s.n} would forfeit prizes: a stock in this batch can't be sent right now, and settling it yourself loses those prizes while Gifted Stock waits and pays them later. Read the box again later; send "acceptForfeit": true only if your human accepts losing them`);
          throw e;
        }
        c.lines.push(`${s.n}: no prize is forfeit (the box's own settle of this batch goes through now)`);
      }
    }
    c.lines.push(`${s.n}: ${s.fn === "cancelStuck" ? "return to sealed" : "settle"} batch ${s.args[0]} (boxes ${s.args[1].join(", ")})`);
  },

  async swap(c) {
    const r = c.request;
    const sm = c.plan.summary ?? {};
    const from = await tokenOf(c, r.from.token, sm.from?.address ?? null, "from");
    const to = await tokenOf(c, r.to.token, sm.to?.address ?? null, "to");
    if (from.address === to.address) stop("from and to are the same token");
    if (from.kind === "stock" && to.kind === "stock") stop("a stock token or a token trades against money or ETH, not against another");
    const amount = units(r.amount, from.decimals, "request.amount");
    if (amount === 0n) stop("request.amount is 0");
    const bps = from.kind === "stock" || to.kind === "stock" ? STOCK_FEE_BPS : MONEY_FEE_BPS;
    if (sm.fee?.bps !== undefined && BigInt(sm.fee.bps) !== bps) stop(`the summary's fee is ${sm.fee.bps} bps, and this swap's is ${bps}`);
    const minOut = units(sm.to?.minimumOut, to.decimals, "summary.to.minimumOut");
    if (minOut === 0n) stop("the summary's minimumOut is 0");
    if (c.plan.validUntil === undefined) stop("a swap plan has a validUntil");
    const t = { from, to, amount, bps, minOut, until: BigInt(c.plan.validUntil) };
    // on Base a token's Uniswap v4 route (AXIS) goes through the Uniswap router, as every Robinhood Chain swap does
    // 1.9.0: $BOX through the router the Swap tab trades it through, and only there: its own pool (BOX_POOL), never
    // another router's pool someone made for it (review, 12 Dec 2026)
    const isBox = same(from.address, BOX_TOKEN) || same(to.address, BOX_TOKEN);
    if (c.chainId === 8453 && isBox && c.steps.at(-1)?.name !== "boxSwapRouter") stop("a $BOX swap goes through the $BOX router (boxSwapRouter) and its own pool only");
    // the pools the route trades through, for fairMinimum (AGT-05)
    const hops = [];
    if (c.chainId === 8453 && c.steps.at(-1)?.name === "boxSwapRouter") boxSwap(c, t);
    else if (c.chainId === 8453 && c.steps.at(-1)?.name !== "uniswapRouter") baseSwap(c, t, hops);
    else uniSwap(c, t, hops);
    c.out.expect = { spend: [{ token: from.address, amount }], gain: [{ token: to.address, atLeast: minOut }] };
    c.lines.push(`in all: ${await c.words(from.address, amount)} for at least ${await c.words(to.address, minOut)} to your wallet, ${bps} bps to the fee wallet`);
    if (!(await fairMinimum(c, t, hops))) c.unchecked.push("whether the minimum is a fair price: compare summary.to.minimumOut with a price you trust");
  },

  async bridge(c) {
    const r = c.request;
    const outer = OUTER_IDS.has(c.chainId);
    const from = outer ? outerMoneyOf(c.chainId, r.from.token, "from") : await tokenOf(c, r.from.token, null, "from");
    if (from.kind === "stock") stop("a bridge moves USDC, USDG or ETH (on Ethereum also USDT, on BNB Chain USDT)");
    const to = bridgeTo(r, c.chainId);
    const amount = units(r.amount, from.decimals, "request.amount");
    if (amount === 0n) stop("request.amount is 0");
    if (c.plan.validUntil === undefined) stop("a bridge plan has a validUntil");
    // never from a contract wallet (1.6.0 here; the API refused one before): what Relay pays on the other chain goes to the
    // same address, which only a plain key holds on both. Read where the money leaves and where it lands when you gave a client
    const toId = CHAIN_ID[to.chain];
    const toPub = c.clients[toId] ?? (toId === 1 ? c.clients.mainnet : undefined);
    const [code, toCode] = await Promise.all([c.pub.getCode({ address: c.me }), toPub ? toPub.getCode({ address: c.me }) : Promise.resolve(undefined)]);
    if (contractCode(code)) stop(`your wallet is a contract on ${CHAIN_NAME[c.chainId]}: bridging needs a regular wallet, as a smart wallet's address on one chain is not its own on the other`);
    if (contractCode(toCode)) stop(`your wallet's address is a contract on ${CHAIN_NAME[toId]}: what the bridge pays there would be stuck`);
    if (!toPub) c.unchecked.push(`whether your address is a contract on ${CHAIN_NAME[toId]}: no ${CHAIN_NAME[toId]} client was given (${RPC_ENV[toId]})`);
    const last = c.steps.at(-1);
    let id;
    if (from.kind === "eth") {
      steps(c, 1, 1);
      call(last, ["relayDepository"], ["depositNative"], "a Relay deposit of ETH");
      if (!same(last.args[0], c.me)) stop(`${last.n} deposits for ${last.args[0]}, not your wallet`);
      if (last.value !== amount) stop(`${last.n} deposits ${formatUnits(last.value, 18)} ETH, not the ${r.amount} asked`);
      id = last.args[1];
    } else {
      // Ethereum's USDT: its approval set to 0 first when one is left (it refuses a new amount over one that isn't 0)
      const usdt = c.chainId === 1 && same(from.address, ETH_USDT);
      steps(c, 1, usdt ? 3 : 2);
      call(last, ["relayDepository"], ["depositErc20"], `a Relay deposit of ${from.symbol}`);
      noEth(last);
      const [depositor, token, amt] = last.args;
      if (!same(depositor, c.me)) stop(`${last.n} deposits for ${depositor}, not your wallet`);
      if (!same(token, from.address) || amt !== amount) stop(`${last.n} deposits other than the ${r.amount} ${from.symbol} asked`);
      if (c.steps.length === 3) {
        approval(c.steps[0], from.address, "relayDepository", 0n);
        c.lines.push(`${c.steps[0].n}: set USDT's approval for Relay's depository to 0 (Ethereum's USDT takes a new amount only from 0)`);
      }
      if (c.steps.length >= 2) {
        const a = c.steps.at(-2);
        approval(a, from.address, "relayDepository", amount);
        c.lines.push(`${a.n}: approve exactly ${await c.words(from.address, amount)} for Relay's depository`);
      }
      id = last.args[3];
    }
    // the payout: the deposit's id is Relay's order's EIP-712 hash, so the order the plan carries is the one this deposit
    // funds, and it is checked here, not taken on Relay's or the API's word (before, only the deposit was
    // checked and a plan whose deposit funded another order passed)
    const min = units(c.plan.summary?.to?.minimumOut, to.decimals, "summary.to.minimumOut");
    if (min === 0n) stop("the summary's minimumOut is 0");
    // what the deposit is worth on the other side, read here: 1:1 for money or ETH on both sides, else at ETH's Chainlink
    // price; the payout may be under it by our fee, Relay's slippage and its cost, as the API holds Relay's quote
    const ethOut = to.address === zeroAddress;
    const priced = (from.kind === "eth") !== ethOut;
    let fair;
    let how;
    if (!priced) {
      fair = from.kind === "eth" ? amount : (amount * 10n ** BigInt(to.decimals)) / 10n ** BigInt(from.decimals);
      how = from.kind === "eth" ? "ETH for ETH" : "a dollar for a dollar";
    } else {
      const { eth8, on } = await bridgeEthPrice(c);
      // ETH at 8-decimal dollars into the dollar's own decimals and back (BNB Chain's USDT has 18)
      fair = from.kind === "eth" ? (amount * eth8 * 10n ** BigInt(to.decimals)) / 10n ** 26n : (amount * 10n ** 26n) / (eth8 * 10n ** BigInt(from.decimals));
      how = `ETH at $${formatUnits(eth8, 8)}, Chainlink's price on ${on}`;
    }
    const short = priced ? BRIDGE_MAX_SHORT_ETH_BPS : BRIDGE_MAX_SHORT_BPS;
    const floor = (fair * (10_000n - short)) / 10_000n;
    const limit = `${how}, ${Number(short) / 100}% at most under it`;
    // what you sent, as the same money on the chain it goes to (ETH for ETH, USDC for USDC): Relay may refund it there
    const sentThere = from.kind === "eth" ? (toId === 56 ? null : zeroAddress) : (MONEY[toId]?.symbol === from.symbol ? MONEY[toId].address : OUTER_MONEY[toId]?.[from.symbol]?.address) ?? null;
    const { min: paid } = relayOrder(c.plan.summary?.route?.order, id, { me: c.me, from: { chain: r.from.chain, address: from.address, decimals: from.decimals, symbol: from.symbol }, to, amount, min, floor, fair: limit, sentThere }, last.n);
    c.out.expect = { spend: [{ token: from.address, amount }], gain: [] };
    c.lines.push(`${last.n}: deposit ${await c.words(from.address, amount)} with Relay on ${CHAIN_NAME[c.chainId]} for its order ${id}: at least ${formatUnits(paid, to.decimals)} ${to.symbol} to your wallet on ${CHAIN_NAME[CHAIN_ID[to.chain]]} (${limit}), Relay's own solver, no fee but ours, a refund to your wallet if nobody fills it`);
    if (outer) c.lines.push(`the network fee on ${CHAIN_NAME[c.chainId]} is your wallet's own, in ${c.chainId === 56 ? "BNB" : "ETH"}`);
    c.unchecked.push("a refund's least amount: Relay's orders write it as 0, and Relay's solver refunds what it does not fill");
  },

  gift_create: (c) => gift(c, false),
  gift_link_create: (c) => gift(c, true),
  gift_top_up: (c) => topUp(c),
  basket_buy: (c) => basket(c),

  // a new basket's first box: a gift to your own wallet of the items asked, the basket's tag as its note, no text on the
  // box, the app-fee slot the fee wallet's (you make it); the gift check itself, with that request
  async basket_create(c) {
    const r = c.request;
    const sb = c.plan.summary?.basket ?? {};
    if (typeof sb.code !== "string" || !/^(?=[a-z0-9]*\d)[a-z0-9]{5}$/.test(sb.code)) stop("the summary names no basket code");
    if (!same(sb.maker, c.me)) stop(`the summary names ${String(sb.maker).slice(0, 42)} as the new basket's maker, not your wallet`);
    if (sb.firstBox !== true) stop("the plan is not a new basket's first box");
    if (!Array.isArray(r.items) || r.items.length < 2 || r.items.length > 20) stop("a basket holds 2 to 20 tokens");
    const asked = { ...r, to: [c.me], note: `basket:${sb.code}`, design: c.plan.summary?.design };
    delete asked.name;
    const inner = { ...c, request: asked };
    await gift(inner, false);
    const last = c.steps.at(-1);
    if (titleOf(last.args[4].design)) stop(`${last.n} writes "${titleOf(last.args[4].design)}" on the box: a basket's box carries no text`);
    if (last.args[2] !== 1) stop(`${last.n} makes ${last.args[2]} boxes: a new basket's first box is one`);
    c.lines.push(`this is the first box of your new basket ${sb.code}${typeof r.name === "string" ? ` ("${clean(r.name, 24)}")` : ""}: it goes live with it at ${SITE}/basket/${sb.code}`);
  },

  async gift_claim(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["giftBox"], ["claim"], "a claim on the gift box");
    noEth(s);
    if (s.args[0] !== int(c.request.batchId, "request.batchId")) stop(`${s.n} claims from link ${s.args[0]}, not ${c.request.batchId}`);
    if (!same(s.args[1], c.request.signature)) stop(`${s.n} carries another link signature than yours`);
    c.lines.push(`${s.n}: claim a gift box from link ${s.args[0]}`);
  },

  async gift_open(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["giftBox"], ["open"], "an open of gift boxes");
    noEth(s);
    sameIds(s.args[0], c.request.ids, s.n);
    c.lines.push(`${s.n}: open gift boxes ${s.args[0].join(", ")}`);
  },

  async gift_take_back(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["giftBox"], ["reclaim"], "a take-back on the gift box");
    noEth(s);
    if (s.args[0] !== int(c.request.batchId, "request.batchId")) stop(`${s.n} takes back from link ${s.args[0]}, not ${c.request.batchId}`);
    if (!same(s.args[2], c.me)) stop(`${s.n} takes boxes back to ${s.args[2]}, not your wallet`);
    c.lines.push(`${s.n}: take back ${s.args[1]} unclaimed box(es) from link ${s.args[0]}`);
  },

  // ── mystery links (1.7.0) ───────────────────────────────────────────────────────────────────────────────────────
  mystery_link_create: (c) => mystery(c),

  async mystery_claim(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["mysteryGift"], ["claimAndOpen", "claim"], "a claim on the mystery link contract");
    noEth(s);
    const poolId = int(c.request.poolId, "request.poolId");
    if (s.args[0] !== poolId) stop(`${s.n} claims from mystery link ${s.args[0]}, not ${c.request.poolId}`);
    if (!same(s.args[1], c.request.signature)) stop(`${s.n} carries another link signature than yours`);
    // the link key's signature names the claimer: read on the chain, it must be this link's key naming your wallet
    if (c.pub) {
      const pool = PINNED[8453].mysteryGift;
      const [head, d] = await Promise.all([
        c.pub.readContract({ address: pool, abi: poolReadAbi, functionName: "poolOf", args: [poolId] }),
        c.pub.readContract({ address: pool, abi: poolReadAbi, functionName: "eip712Domain" }),
      ]);
      if (!same(d[4], pool) || d[3] !== 8453n) stop("the mystery link contract answered with another signing domain");
      let signer = null;
      try {
        signer = await recoverTypedDataAddress({
          domain: { name: d[1], version: d[2], chainId: 8453, verifyingContract: pool },
          types: { Claim: [{ name: "poolId", type: "uint256" }, { name: "claimer", type: "address" }] },
          primaryType: "Claim",
          message: { poolId, claimer: c.me },
          signature: s.args[1],
        });
      } catch {
        stop(`${s.n}'s link signature does not recover`);
      }
      if (!same(signer, head[4])) stop(`${s.n}'s link signature is not this link's key naming your wallet`);
      c.lines.push(`${s.n}: the link signature is mystery link ${poolId}'s key naming your wallet`);
    } else c.unchecked.push(`${s.n}: whether the link signature is this link's key naming your wallet (no chain reads)`);
    if (s.args[3] !== "0x" || s.args[4].length) c.unchecked.push(`${s.n}: Gifted Stock's approval or list proof inside it, which the contract checks`);
    c.lines.push(`${s.n}: claim ${s.fn === "claimAndOpen" ? "and open " : ""}a box from mystery link ${s.args[0]}; its prize goes to your wallet once drawn`);
  },

  async mystery_open(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["mysteryGift"], ["open"], "an open of mystery link boxes");
    noEth(s);
    if (s.args[0].length > 50) stop(`${s.n} opens ${s.args[0].length} boxes: 50 at most`);
    sameIds(s.args[0], c.request.ids, s.n);
    c.lines.push(`${s.n}: open mystery link boxes ${s.args[0].join(", ")}; each prize goes to your wallet once drawn`);
  },

  async mystery_take_back(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["mysteryGift"], ["reclaim"], "a take-back on the mystery link contract");
    noEth(s);
    if (s.args[0] !== int(c.request.poolId, "request.poolId")) stop(`${s.n} takes back from mystery link ${s.args[0]}, not ${c.request.poolId}`);
    if (!same(s.args[1], c.me)) stop(`${s.n} takes prizes back to ${s.args[1]}, not your wallet`);
    c.lines.push(`${s.n}: take back what is free on your mystery link ${s.args[0]} to your wallet`);
  },

  // ── the campaign vault (1.5.0) ─────────────────────────────────────────────────────────────────────────────────
  async partner_create(c) {
    const r = c.request;
    if (CHAIN_ID[r.chain] !== c.chainId) stop("request.chain is base or robinhood");
    const last = c.steps.at(-1);
    steps(c, 1, 2);
    if (c.steps.length === 2 && c.steps[0].kind !== "approve") stop(`${c.steps[0].n} is not an approval`);
    call(last, ["campaignVault"], ["createPartner"], "createPartner on the campaign vault");
    if (!same(last.args[0], c.me)) stop(`${last.n} makes a partner for ${last.args[0]}, not your wallet`);
    const [u, w] = await vaultRead(c, "partnerFeeQuote");
    await vaultPays(c, [{ s: last, pay: last.args[1], quote: { units: u, wei: w } }]);
    c.lines.push(`${last.n}: create your partner on the ${CHAIN_NAME[c.chainId]} campaign vault, run by your wallet${u ? `, the partner fee ${formatUnits(u, 6)} ${MONEY[c.chainId].symbol}${last.args[1].inEth ? " in ETH" : ""}` : ", no fee"}`);
  },

  async campaign_launch(c) {
    const p = c.request.prize;
    if (!p || typeof p !== "object") stop("request.prize is missing: { chain, box, boxes, perWinner, style } as you saved the campaign");
    const box = boxAddress(c, p.box, "request.prize.box");
    const boxes = int(p.boxes, "request.prize.boxes");
    const perWinner = int(p.perWinner, "request.prize.perWinner");
    if (p.style !== "raffle" && p.style !== "fcfs") stop('request.prize.style is "raffle" or "fcfs"');
    const style = p.style === "raffle" ? 1 : 0;
    const last = c.steps.at(-1);
    call(last, ["campaignVault"], ["launch", "buyAndLaunch"], "a launch on the campaign vault");
    const [t, n, pay] = last.args;
    if (!same(t.box, box)) stop(`${last.n} launches ${t.box}, not the ${p.box} box`);
    if (t.style !== style) stop(`${last.n} launches a ${t.style === 1 ? "raffle" : "first-come"} campaign, not ${p.style}`);
    if (BigInt(t.perWinner) !== perWinner) stop(`${last.n} gives ${t.perWinner} boxes a winner, not ${perWinner}`);
    if (BigInt(n) !== boxes) stop(`${last.n} launches ${n} boxes, not the ${boxes} of the prize`);
    if (t.partnerId !== askedId(c.request, "partnerId")) stop(`${last.n} launches for partner #${t.partnerId}, not #${c.request.partnerId}`);
    // the dates as saved: the end exactly, the start as saved or - one already past - the moment the plan was built
    const ends = Math.floor(Date.parse(p.endsAt) / 1000);
    const starts = Math.floor(Date.parse(p.startsAt) / 1000);
    if (!Number.isSafeInteger(ends) || !Number.isSafeInteger(starts)) stop("request.prize.startsAt and endsAt are the campaign's dates as saved (ISO 8601)");
    if (t.endsAt !== ends) stop(`${last.n}'s campaign ends ${new Date(t.endsAt * 1000).toISOString()}, not ${p.endsAt}`);
    if (t.startsAt < starts || t.startsAt > Math.max(starts, c.now + 600)) stop(`${last.n}'s campaign starts ${new Date(t.startsAt * 1000).toISOString()}, not as saved (${p.startsAt})`);
    if (!(t.endsAt > c.now)) stop(`${last.n}'s campaign has already ended`);
    if (!(t.startsAt < t.endsAt)) stop(`${last.n}'s campaign starts after it ends`);
    // the window itself, as the site keeps it (a start can be any time ahead)
    if (t.endsAt - Math.max(t.startsAt, c.now) > 30 * DAY + 3_600) stop(`${last.n}'s campaign runs over 30 days`);
    const role = await partnerRole(c, t.partnerId, last.n);
    const who = role.who;
    // what the launch takes from the pool and what is bought for it: buys into this partner's pool of this box, 200 a call
    const buys = c.steps.slice(0, -1).filter((s) => s.kind === "call");
    const approve = c.steps.slice(0, -1).filter((s) => s.kind === "approve");
    if (approve.length > 1 || (approve.length && c.steps[0] !== approve[0])) stop("a launch has one approval at most, first");
    let bought = 0n;
    const quoted = [];
    for (const b of buys) {
      call(b, ["campaignVault"], ["buy"], "a buy into your pool");
      if (b.args[0] !== t.partnerId || !same(b.args[1], box)) stop(`${b.n} buys into another partner's pool or another box`);
      if (b.args[2] < 1 || b.args[2] > 200) stop(`${b.n} buys ${b.args[2]} boxes: one call buys 1 to 200`);
      bought += BigInt(b.args[2]);
      const [u, w] = await vaultRead(c, "buyQuote", [box, BigInt(b.args[2])]);
      quoted.push({ s: b, pay: b.args[3], quote: { units: u, wei: w } });
    }
    if (bought > boxes) stop(`the plan buys ${bought} boxes for a prize of ${boxes}`);
    if (last.fn === "buyAndLaunch") {
      if (buys.length) stop(`${last.n} buys its boxes itself: no buys before it`);
      const [bu, bw] = await vaultRead(c, "buyQuote", [box, BigInt(n)]);
      const [fu, fw] = await vaultRead(c, "campaignFeeQuote", [box, BigInt(n)]);
      quoted.push({ s: last, pay, quote: { units: bu + fu, wei: bw + fw } });
    } else {
      const [fu, fw] = await vaultRead(c, "campaignFeeQuote", [box, BigInt(n)]);
      quoted.push({ s: last, pay, quote: { units: fu, wei: fw } });
    }
    managerGuard(c, role, t.partnerId, quoted);
    await vaultPays(c, quoted);
    const fresh = last.fn === "buyAndLaunch" ? BigInt(n) : bought;
    c.lines.push(`${last.n}: launch a ${p.style === "raffle" ? "raffle" : "first-come"} campaign of ${n} ${p.box} boxes, ${t.perWinner} a winner, ${new Date(t.startsAt * 1000).toISOString()} to ${new Date(t.endsAt * 1000).toISOString()}, for partner #${t.partnerId} (${who}); ${fresh} bought, ${BigInt(n) - fresh} from your pool`);
    c.unchecked.push("the campaign's name, text and tasks: they live on the site, not on the chain (GET your campaign to read them)");
    c.unchecked.push("the launch's ref, which ties it to the campaign on the site: if the site does not count the launch, ask us - never launch it again");
  },

  async campaign_raise(c) {
    const more = int(c.request.winners, "request.winners");
    const last = c.steps.at(-1);
    call(last, ["campaignVault"], ["raise", "buyAndRaise"], "a raise on the campaign vault");
    const [id, n, pay] = last.args;
    if (id !== askedId(c.request, "campaignId")) stop(`${last.n} raises campaign ${id}, not #${c.request.campaignId}`);
    const k = await vaultRead(c, "campaign", [id]);
    if (k.partnerId === 0n) stop(`${last.n} raises campaign ${id}, which is not on this vault`);
    if (k.partnerId !== askedId(c.request, "partnerId")) stop(`${last.n} raises a campaign of partner #${k.partnerId}, not #${c.request.partnerId}`);
    const role = await partnerRole(c, k.partnerId, last.n);
    const who = role.who;
    if (BigInt(n) !== more * BigInt(k.perWinner)) stop(`${last.n} adds ${n} boxes, not ${more} winner(s) of ${k.perWinner}`);
    const box = k.box;
    const buys = c.steps.slice(0, -1).filter((s) => s.kind === "call");
    const approve = c.steps.slice(0, -1).filter((s) => s.kind === "approve");
    if (approve.length > 1 || (approve.length && c.steps[0] !== approve[0])) stop("a raise has one approval at most, first");
    let bought = 0n;
    const quoted = [];
    for (const b of buys) {
      call(b, ["campaignVault"], ["buy"], "a buy into your pool");
      if (b.args[0] !== k.partnerId || !same(b.args[1], box)) stop(`${b.n} buys into another partner's pool or another box`);
      if (b.args[2] < 1 || b.args[2] > 200) stop(`${b.n} buys ${b.args[2]} boxes: one call buys 1 to 200`);
      bought += BigInt(b.args[2]);
      const [u, w] = await vaultRead(c, "buyQuote", [box, BigInt(b.args[2])]);
      quoted.push({ s: b, pay: b.args[3], quote: { units: u, wei: w } });
    }
    if (bought > BigInt(n)) stop(`the plan buys ${bought} boxes for a raise of ${n}`);
    if (last.fn === "buyAndRaise") {
      if (buys.length) stop(`${last.n} buys its boxes itself: no buys before it`);
      const [bu, bw] = await vaultRead(c, "buyQuote", [box, BigInt(n)]);
      const [fu, fw] = await vaultRead(c, "campaignFeeQuote", [box, BigInt(n)]);
      quoted.push({ s: last, pay, quote: { units: bu + fu, wei: bw + fw } });
    } else {
      const [fu, fw] = await vaultRead(c, "campaignFeeQuote", [box, BigInt(n)]);
      quoted.push({ s: last, pay, quote: { units: fu, wei: fw } });
    }
    managerGuard(c, role, k.partnerId, quoted);
    await vaultPays(c, quoted);
    c.lines.push(`${last.n}: add ${more} winner(s), ${n} boxes, to campaign ${id} of partner #${k.partnerId} (${who})`);
  },

  async campaign_cancel(c) {
    steps(c, 1, 1);
    const s = call(c.steps[0], ["campaignVault"], ["cancel"], "a cancel on the campaign vault");
    noEth(s);
    const [id, max] = s.args;
    if (max !== 0) stop(`${s.n} cancels only part of campaign ${id}`);
    if (id !== askedId(c.request, "campaignId")) stop(`${s.n} cancels campaign ${id}, not #${c.request.campaignId}`);
    const k = await vaultRead(c, "campaign", [id]);
    if (k.partnerId === 0n) stop(`${s.n} cancels campaign ${id}, which is not on this vault`);
    if (k.partnerId !== askedId(c.request, "partnerId")) stop(`${s.n} cancels a campaign of partner #${k.partnerId}, not #${c.request.partnerId}`);
    if ((await runsPartner(c, k.partnerId, s.n)) !== "yours") stop(`${s.n} cancels a campaign of partner #${k.partnerId}, which your wallet does not own`);
    c.lines.push(`${s.n}: cancel campaign ${id} of your partner #${k.partnerId}: its ${k.boxes} boxes go back to your pool`);
  },

  async campaign_claim(c) {
    const asked = askedId(c.request, "campaignId");
    let total = 0n;
    for (const s of c.steps) {
      call(s, ["campaignVault"], ["claimFirstCome", "claimRaffle"], "a claim on the campaign vault");
      noEth(s);
      const id = s.args[0];
      const to = s.args.at(-1);
      const max = s.args.at(-2);
      if (id !== asked) stop(`${s.n} claims from campaign ${id}, not #${c.request.campaignId}`);
      if (!same(to, zeroAddress) && !same(to, c.me)) stop(`${s.n} sends the boxes to ${to}, not your wallet`);
      if (max < 1 || max > 200) stop(`${s.n} claims ${max} boxes: one call takes 1 to 200`);
      total += BigInt(max);
    }
    const k = await vaultRead(c, "campaign", [asked]);
    if (k.partnerId === 0n) stop(`campaign ${asked} is not on this vault`);
    c.lines.push(`claim up to ${total} box${total === 1n ? "" : "es"} of campaign ${asked} on ${CHAIN_NAME[c.chainId]} to your wallet; nothing is paid but gas`);
  },

  async pool_withdraw(c) {
    const r = c.request;
    if (CHAIN_ID[r.chain] !== c.chainId) stop("request.chain is base or robinhood");
    const box = boxAddress(c, r.box, "request.box");
    const count = int(r.count, "request.count");
    let id = null;
    let total = 0n;
    for (const s of c.steps) {
      call(s, ["campaignVault"], ["withdraw"], "a take-back from your pool");
      noEth(s);
      const [pid, b, k, to] = s.args;
      if (id !== null && pid !== id) stop(`${s.n} takes from another partner's pool`);
      id = pid;
      if (!same(b, box)) stop(`${s.n} takes ${b}, not the ${r.box} box`);
      if (!same(to, c.me)) stop(`${s.n} sends the boxes to ${to}, not your wallet`);
      if (k < 1 || k > 200) stop(`${s.n} takes ${k} boxes: one call takes 1 to 200`);
      total += BigInt(k);
    }
    if (total !== count) stop(`the plan takes ${total} boxes back, not ${count}`);
    if (id !== askedId(r, "partnerId")) stop(`the plan takes boxes from partner #${id}'s pool, not #${r.partnerId}`);
    if ((await runsPartner(c, id, "the plan")) !== "yours") stop(`partner #${id} is not your wallet's: only its owner takes boxes back`);
    c.lines.push(`take ${count} ${r.box} boxes from your partner #${id}'s pool back to your wallet`);
  },

  async partner_manager(c) {
    const r = c.request;
    if (CHAIN_ID[r.chain] !== c.chainId) stop("request.chain is base or robinhood");
    steps(c, 1, 1);
    const s = call(c.steps[0], ["campaignVault"], ["setPartnerManager"], "setPartnerManager on the campaign vault");
    noEth(s);
    const [id, wallet, on] = s.args;
    if (id !== askedId(r, "partnerId")) stop(`${s.n} is for partner #${id}, not #${r.partnerId}`);
    if (!isAddr(r.manager) || !same(wallet, r.manager)) stop(`${s.n} names ${wallet}, not the manager asked`);
    if (on !== r.on) stop(`${s.n} ${on ? "names" : "removes"} the manager, not what was asked`);
    if ((await runsPartner(c, id, s.n)) !== "yours") stop(`partner #${id} is not your wallet's: only its owner names managers`);
    c.lines.push(`${s.n}: ${on ? "name" : "remove"} ${wallet} as a manager of your partner #${id}`);
    if (on) c.lines.push("a manager can spend your pool's boxes on campaigns");
  },
};

/**
 * The vault ids a request names, as the chain gave them to you (so a plan for another partner
 * your wallet merely manages, or another campaign of yours, can't pass): `partnerId` from your createPartner receipt's
 * PartnerCreated (or the partner's vault page), `campaignId` from the launch receipt's CampaignLaunched.
 */
function askedId(r, field) {
  const v = r?.[field];
  if (v === undefined || v === null || v === "") stop(`request.${field} is missing: the vault id as your receipt gave it`);
  return int(v, `request.${field}`);
}

/** A view of the campaign vault on the plan's chain. */
const vaultRead = (c, functionName, args = []) => c.pub.readContract({ address: PINNED[c.chainId].campaignVault, abi: vaultReadAbi, functionName, args });

/** The box contract a request names ("normal" or "premium") on the plan's chain: the vault holds the same four boxes. */
function boxAddress(c, asked, field) {
  if (asked !== "normal" && asked !== "premium") stop(`${field} is "normal" or "premium"`);
  return PINNED[c.chainId][asked === "premium" ? "premiumBox" : "normalBox"];
}

/** Whether your wallet runs partner `id` on this chain: "yours" (its owner) or "you manage it"; anything else stops. */
async function runsPartner(c, id, n) {
  return (await partnerRole(c, id, n)).who;
}
async function partnerRole(c, id, n) {
  const p = await vaultRead(c, "partnerOf", [id]);
  // who runs the partner is read on your RPC alone: it is only as true as that RPC
  c.unchecked.push("who owns and manages the partner is read through your own RPC: use one you trust");
  const pending = nonZero(p.pendingOwner) ? getAddress(p.pendingOwner) : null;
  if (same(p.owner, c.me)) return { who: "yours", owner: getAddress(p.owner), pending };
  if (await vaultRead(c, "isPartnerManager", [id, c.me])) return { who: "you manage it", owner: getAddress(p.owner), pending };
  stop(`${n} is for partner #${id}, which your wallet neither owns nor manages on ${CHAIN_NAME[c.chainId]}`);
}

/**
 * A launch or a raise your wallet pays for (boxes bought, a campaign fee) on a partner it only manages (1.5.1): its owner can cancel before the start and take back the boxes you paid for, so it
 * stops unless your human said yes (--manager-pays). Paying nothing (all from the pool, no fee) passes.
 */
function managerGuard(c, role, id, quoted) {
  // the owner the summary shows your human must be the chain's (29 Nov 2026): a plan that names another can't be trusted
  // for the rest
  const said = c.plan.summary?.managedFor?.owner;
  if (said !== undefined && (role.who === "yours" || !same(said, role.owner))) {
    stop(`the summary says partner #${id} is run by ${clean(said, 42)}, and on ${CHAIN_NAME[c.chainId]} ${role.who === "yours" ? "your wallet owns it" : `its owner is ${role.owner}`}`);
  }
  const partner = typeof c.request.slug === "string" && c.request.slug ? clean(c.request.slug, 40) : `partner #${id}`;
  if (role.pending && !same(role.pending, c.me)) c.lines.push(`${partner}'s ownership is being handed to ${role.pending}: once it accepts, it owns the pool and its campaigns`);
  if (role.who === "yours") return;
  const pays = quoted.some((q) => q.quote.units > 0n || q.quote.wei > 0n);
  if (pays && !c.managerPays) stop(`you manage ${partner} for owner ${role.owner}: the owner can cancel and take the boxes you pay for. Stop here and ask your human whether they trust that owner with this money; never go on without their yes`);
  c.lines.push(`you manage ${partner} for owner ${role.owner}: the owner can cancel and take the boxes${pays ? " you pay for (your human said yes: --manager-pays)" : ""}`);
}

/**
 * Each vault call's payment against the vault's own quote read now: in the chain's dollar, maxUsdc no more than the quote
 * (and 1% for a box price the owner moves) and no ETH sent, all of them covered by one exact approval first; in ETH,
 * the value no more than the quote's ETH and 3% (the plan adds 1%, the price moves; the vault sends the change back).
 * No permit, ever.
 */
async function vaultPays(c, quoted) {
  const m = MONEY[c.chainId];
  // paid as asked: ETH when the request says ETH, else the chain's dollar
  const inEth = typeof c.request.payWith === "string" && c.request.payWith.trim().toUpperCase() === "ETH";
  let dollars = 0n;
  for (const { s, pay, quote } of quoted) {
    if (pay.inEth !== inEth && (pay.maxUsdc > 0n || s.value > 0n)) stop(`${s.n} pays in ${pay.inEth ? "ETH" : m.symbol}, not what the request asked`);
    if (pay.permitDeadline !== 0n || pay.permitSig !== "0x") stop(`${s.n} carries a permit: plans approve exactly instead`);
    if (pay.maxUsdc > (quote.units * 101n) / 100n) stop(`${s.n} lets the vault take up to ${formatUnits(pay.maxUsdc, 6)} ${m.symbol}, over its quote of ${formatUnits(quote.units, 6)}`);
    if (pay.inEth) {
      if (s.value > (quote.wei * 103n) / 100n) stop(`${s.n} sends ${formatUnits(s.value, 18)} ETH, over 3% above the vault's quote of ${formatUnits(quote.wei, 18)}`);
    } else {
      noEth(s);
      dollars += pay.maxUsdc;
    }
  }
  const approvals = c.steps.filter((s) => s.kind === "approve");
  if (dollars === 0n) {
    if (approvals.length) stop(`${approvals[0].n} approves ${m.symbol} for a plan that pays none`);
    return;
  }
  // an approval only when the wallet's own is short: one, first, exactly what the calls may take
  if (approvals.length > 1) stop("the plan has more than one approval");
  if (approvals.length) {
    approval(approvals[0], getAddress(m.address), "campaignVault", dollars);
    c.lines.push(`${approvals[0].n}: approve exactly ${formatUnits(dollars, 6)} ${m.symbol} for the campaign vault`);
  } else {
    const allowance = await c.pub.readContract({ address: getAddress(m.address), abi: erc20Abi, functionName: "allowance", args: [c.me, PINNED[c.chainId].campaignVault] });
    if (allowance < dollars) stop(`the vault may take ${formatUnits(dollars, 6)} ${m.symbol} and the plan approves none of it`);
  }
}

/** A Base swap: an exact approval for the router (unless ETH goes in), then multicall: one swap that pays the router
 *  itself, then one fee sweep that pays you, then refundETH when ETH went in. On Aerodrome's or Aero's router
 *  `multicall(data)`; on Uniswap's SwapRouter02 (a token's swap) `multicall(deadline, data)`, its exactInput without one. */
function baseSwap(c, { from, to, amount, bps, minOut, until }, hops = []) {
  const { weth, address: usdc } = MONEY[8453];
  const ethIn = from.kind === "eth";
  const ethOut = to.kind === "eth";
  const last = call(c.steps.at(-1), ["aerodromeRouter", "aeroRouter", "uniswapRouter02"], ["multicall"], "a swap on a Base router");
  const uni = last.name === "uniswapRouter02";
  const [outerDeadline, inner] = uni ? last.args : [null, last.args[0]];
  if (uni && outerDeadline > until) stop(`${last.n}'s deadline is after the plan's validUntil`);
  if (ethIn) {
    steps(c, 1, 1);
    if (last.value !== amount) stop(`${last.n} sends ${formatUnits(last.value, 18)} ETH, not the ${formatUnits(amount, 18)} asked`);
  } else {
    steps(c, 1, 2);
    noEth(last);
    if (c.steps.length === 2) approval(c.steps[0], from.address, last.name, amount);
  }
  const calls = inner.map((raw, j) => exact(uni ? router02InnerAbi : routerInnerAbi, raw, `${last.n}, call ${j + 1} inside multicall`));
  if (calls.length !== (ethIn ? 3 : 2)) stop(`${last.n} carries ${calls.length} calls inside multicall, not ${ethIn ? 3 : 2}`);
  const [swap, payout, refund] = calls;
  const inToken = ethIn ? weth : from.address;
  const outToken = ethOut ? weth : to.address;
  const where = `${last.n}, call 1 inside multicall`;
  const p = swap.args[0];
  if (swap.functionName === "exactInputSingle") {
    if (!same(p.tokenIn, inToken) || !same(p.tokenOut, outToken)) stop(`${where} swaps ${p.tokenIn} for ${p.tokenOut}, not what was asked`);
    if (p.sqrtPriceLimitX96 !== 0n) stop(`${where} sets a price limit`);
    hops.push({ venue: VENUE[last.name], a: getAddress(p.tokenIn), b: getAddress(p.tokenOut), param: Number(p.tickSpacing) });
  } else if (swap.functionName === "exactInput") {
    const tokens = pathTokens(p.path, where);
    hops.push(...pathHops(p.path, VENUE[last.name]));
    if (!same(tokens[0], inToken) || !same(tokens.at(-1), outToken)) stop(`${where} swaps ${tokens[0]} for ${tokens.at(-1)}, not what was asked`);
    // two pools at most, through USDC or WETH (a token's route), never back through either end
    const mid = tokens.slice(1, -1);
    if (tokens.length > 3 || mid.some((x) => !(same(x, usdc) || same(x, weth)) || same(x, inToken) || same(x, outToken))) stop(`${where} routes through a token other than USDC or WETH`);
  } else stop(`${where} is not a swap`);
  if (!same(p.recipient, last.to)) stop(`${where} sends the swap's output to ${p.recipient}, not the router itself`);
  if (p.amountIn !== amount) stop(`${where} swaps ${p.amountIn}, not the ${amount} asked`);
  if (!uni && p.deadline > until) stop(`${where}'s deadline is after the plan's validUntil`);
  const pw = `${last.n}, call 2 inside multicall`;
  let min, recipient, fee, feeTo;
  if (ethOut) {
    if (payout.functionName !== "unwrapWETH9WithFee") stop(`${pw} does not pay you the ETH`);
    [min, recipient, fee, feeTo] = payout.args;
  } else {
    if (payout.functionName !== "sweepTokenWithFee") stop(`${pw} does not pay you the token`);
    if (!same(payout.args[0], to.address)) stop(`${pw} pays out ${payout.args[0]}, not what the swap brings`);
    [, min, recipient, fee, feeTo] = payout.args;
  }
  if (!same(recipient, c.me)) stop(`${pw} pays ${recipient}, not your wallet`);
  if (!same(feeTo, FEE_WALLET)) stop(`${pw} sends the fee to ${feeTo}, not the fee wallet`);
  if (fee !== bps) stop(`${pw} takes ${fee} bps, and this swap's fee is ${bps}`);
  if (min === 0n || min - (min * fee) / 10_000n !== minOut) stop(`${pw} pays at least ${min - (min * fee) / 10_000n}, and the summary shows ${minOut}`);
  if (ethIn && refund.functionName !== "refundETH") stop(`${last.n}, call 3 inside multicall is not refundETH`);
  if (c.steps.length === 2) c.lines.push(`${c.steps[0].n}: approve exactly the amount asked for ${last.name}`);
  c.lines.push(`${last.n}: swap through ${last.name}: one swap into the router, then one sweep to your wallet with the fee to the fee wallet`);
}

/** A swap through the Uniswap router (every Robinhood Chain swap; on Base a token's Uniswap v4 route, AXIS): an exact
 *  approval for Permit2 and Permit2's for that chain's Uniswap router (unless ETH goes in or they stand already), then
 *  execute: one or two hops into the router itself, the amount asked on the first and all the router holds after,
 *  through the chain's money only (USDG, USDC), v4 pools with no hook or one of HOOKED_POOLS, then the fee to the fee
 *  wallet, then SWEEP to you. */
function uniSwap(c, { from, to, amount, bps, minOut, until }, hops = []) {
  const { weth, address: usdg, symbol: moneySymbol } = MONEY[c.chainId];
  const router = PINNED[c.chainId].uniswapRouter;
  const ethIn = from.kind === "eth";
  const last = call(c.steps.at(-1), ["uniswapRouter"], ["execute"], "a swap on the Uniswap router");
  const [commands, inputs, deadline] = last.args;
  if (deadline > until) stop(`${last.n}'s deadline is after the plan's validUntil`);
  if (ethIn) {
    steps(c, 1, 1);
    if (last.value !== amount) stop(`${last.n} sends ${formatUnits(last.value, 18)} ETH, not the ${formatUnits(amount, 18)} asked`);
  } else {
    steps(c, 1, 3);
    noEth(last);
    const before = c.steps.slice(0, -1);
    before.forEach((s, k) => {
      if (s.kind === "approve") {
        if (k !== 0) stop(`${s.n} approves after Permit2's approval`);
        approval(s, from.address, "permit2", amount);
        c.lines.push(`${s.n}: approve exactly the amount asked for Permit2`);
      } else {
        call(s, ["permit2"], ["approve"], "Permit2's approval for the Uniswap router");
        noEth(s);
        if (before.filter((x) => x.kind === "call").length > 1) stop(`${s.n} is a second Permit2 approval`);
        const [token, spender, amt, expiration] = s.args;
        if (!same(token, from.address) || !same(spender, router) || amt !== amount) stop(`${s.n} gives Permit2 rights other than the amount asked, to Uniswap's router`);
        if (BigInt(expiration) > deadline) stop(`${s.n}'s Permit2 rights outlast the swap's deadline`);
        c.lines.push(`${s.n}: let Uniswap's router take exactly the amount asked through Permit2, until the swap's deadline`);
      }
    });
  }
  const cmds = hexBytes(commands);
  if (cmds.length !== inputs.length || cmds.length < 3 || cmds.length > 9) stop(`${last.n} has ${cmds.length} commands and ${inputs.length} inputs`);
  let cur = ethIn ? zeroAddress : from.address; // what the router holds: ETH (0x0), WETH or a token
  let hop = 0;
  let fee = null;
  for (const [j, cmd] of cmds.entries()) {
    const where = `${last.n}, command ${j + 1} (0x${cmd.toString(16).padStart(2, "0")})`;
    const spec = CMD[cmd];
    if (!spec) stop(`${where} is not a command a plan uses`);
    const a = exactParams(spec.layout, inputs[j], where);
    const tail = cmds.length - j; // 2: the fee's place, 1: the payout's
    if ((cmd === 0x06) !== (tail === 2) || (cmd === 0x04) !== (tail === 1)) stop(`${last.n} does not end with the fee (PAY_PORTION), then your payout (SWEEP)`);
    const first = hop === 0;
    if (cmd === 0x0b) {
      if (!same(cur, zeroAddress) || !same(a[0], ROUTER_ITSELF) || a[1] !== (first ? amount : ALL)) stop(`${where} wraps other than the ETH held, into the router itself`);
      cur = weth;
    } else if (cmd === 0x0c) {
      if (!same(cur, weth) || !same(a[0], ROUTER_ITSELF) || a[1] !== 0n) stop(`${where} unwraps other than the WETH held, into the router itself`);
      cur = zeroAddress;
    } else if (cmd === 0x00) {
      const [recipient, amtIn, , path, payerIsUser, floors] = a;
      const tokens = pathTokens(path, where);
      if (tokens.length !== 2 || !same(tokens[0], cur)) stop(`${where} swaps other than what the router holds, in one pool`);
      if (!same(recipient, ROUTER_ITSELF)) stop(`${where} sends to ${recipient}, not the router itself`);
      if (amtIn !== (first ? amount : ALL) || payerIsUser !== (first && !ethIn) || floors.length) stop(`${where} swaps other than ${first ? "the amount asked" : "all the router holds"}`);
      hops.push(...pathHops(path, 2)); // Uniswap v3, by fee tier
      cur = tokens[1];
      hop++;
    } else if (cmd === 0x10) {
      const [actions, params] = a;
      if (actions.toLowerCase() !== V4_ACTIONS || params.length !== 3) stop(`${where} is not one v4 hop (SETTLE, SWAP, TAKE)`);
      const [currency, amt, payerIsUser] = exactParams(V4.settle, params[0], `${where}, SETTLE`);
      const [[key, zeroForOne, amountIn, , , hookData]] = exactParams(V4.swap, params[1], `${where}, SWAP`);
      const [c0, c1, poolFee, spacing, hooks] = key;
      const [taken, takeTo, takeAmt] = exactParams(V4.take, params[2], `${where}, TAKE`);
      if (same(cur, weth) || !same(currency, cur) || amt !== (first ? amount : ALL) || payerIsUser !== (first && !ethIn)) stop(`${where} pays in other than ${first ? "the amount asked" : "all the router holds"}`);
      const allowedHook = HOOKED_POOLS[c.chainId].some(([a0, a1, f, t, h]) => same(c0, a0) && same(c1, a1) && poolFee === f && spacing === t && same(hooks, h));
      if ((!same(hooks, zeroAddress) && !allowedHook) || hookData !== "0x") stop(`${where} trades through a pool with a hook`);
      if (!same(zeroForOne ? c0 : c1, currency) || amountIn !== 0n) stop(`${where} swaps other than what it paid in`);
      if (!same(taken, zeroForOne ? c1 : c0) || !same(takeTo, ROUTER_ITSELF) || takeAmt !== 0n) stop(`${where} takes other than the swap's whole output into the router itself`);
      hops.push({ poolId: keccak256(encodeAbiParameters(parseAbiParameters("address, address, uint24, int24, address"), [c0, c1, poolFee, spacing, hooks])) });
      cur = taken;
      hop++;
    } else if (cmd === 0x06) {
      const [token, recipient, bips] = a;
      if (!same(token, cur) || !same(token, to.kind === "eth" ? zeroAddress : to.address)) stop(`${where} takes the fee in other than what the swap brings`);
      if (!same(recipient, FEE_WALLET)) stop(`${where} sends the fee to ${recipient}, not the fee wallet`);
      if (bips !== bps) stop(`${where} takes ${bips} bps, and this swap's fee is ${bps}`);
      fee = token;
    } else if (cmd === 0x04) {
      const [token, recipient, min] = a;
      if (!same(token, fee)) stop(`${where} pays out another token than the fee is taken in`);
      if (!same(recipient, c.me)) stop(`${where} pays ${recipient}, not your wallet`);
      if (min !== minOut || min === 0n) stop(`${where} pays at least ${min}, and the summary shows ${minOut}`);
    }
    // between two hops the router holds USDG (or ETH as WETH or 0x0 around a wrap)
    if ((cmd === 0x00 || cmd === 0x10) && hop === 1 && cmds.slice(j + 1).some((x) => x === 0x00 || x === 0x10)) {
      if (!same(cur, usdg)) stop(`${where} routes through a token other than ${moneySymbol}`);
    }
  }
  if (hop < 1 || hop > 2) stop(`${last.n} has ${hop} hops, not one or two`);
  c.lines.push(`${last.n}: swap through Uniswap: ${hop} hop${hop === 1 ? "" : "s"} into the router itself, then the fee to the fee wallet and SWEEP to your wallet`);
}

/**
 * 1.9.0: $BOX for USDC or ETH and back, as giftedstock.com's Swap tab trades it: an exact approval for Permit2 and
 * Permit2's for the $BOX router (unless ETH goes in or they stand already), then execute with exactly four commands.
 * Buying: USDC into WETH in Uniswap v3's USDC/WETH 0.05% pool from your wallet (or the call's ETH wrapped), all that WETH
 * into $BOX in $BOX's own pool, the fee to the fee wallet, SWEEP to you. Selling: your $BOX into WETH in its pool, then
 * all of it into USDC in the same v3 pool (or unwrapped to ETH), the fee, SWEEP to you. Every hop into the router itself.
 */
function boxSwap(c, { from, to, amount, bps, minOut, until }) {
  const { weth, address: usdc } = MONEY[8453];
  const router = PINNED[8453].boxSwapRouter;
  const buying = same(to.address, BOX_TOKEN);
  if (!buying && !same(from.address, BOX_TOKEN)) stop("a swap on the $BOX router has $BOX on one side");
  const money = buying ? from : to;
  if (money.kind !== "eth" && money.kind !== "money") stop("$BOX trades against USDC or ETH only");
  const eth = money.kind === "eth";
  const ethIn = buying && eth;
  const last = call(c.steps.at(-1), ["boxSwapRouter"], ["execute"], "a $BOX swap on Uniswap's router");
  const [commands, inputs, deadline] = last.args;
  if (deadline > until) stop(`${last.n}'s deadline is after the plan's validUntil`);
  if (ethIn) {
    steps(c, 1, 1);
    if (last.value !== amount) stop(`${last.n} sends ${formatUnits(last.value, 18)} ETH, not the ${formatUnits(amount, 18)} asked`);
  } else {
    steps(c, 1, 3);
    noEth(last);
    const before = c.steps.slice(0, -1);
    before.forEach((s, k) => {
      if (s.kind === "approve") {
        if (k !== 0) stop(`${s.n} approves after Permit2's approval`);
        approval(s, from.address, "permit2", amount);
        c.lines.push(`${s.n}: approve exactly the amount asked for Permit2`);
      } else {
        call(s, ["permit2"], ["approve"], "Permit2's approval for the $BOX router");
        noEth(s);
        if (before.filter((x) => x.kind === "call").length > 1) stop(`${s.n} is a second Permit2 approval`);
        const [token, spender, amt, expiration] = s.args;
        if (!same(token, from.address) || !same(spender, router) || amt !== amount) stop(`${s.n} gives Permit2 rights other than the amount asked, to the $BOX router`);
        if (BigInt(expiration) > deadline) stop(`${s.n}'s Permit2 rights outlast the swap's deadline`);
        c.lines.push(`${s.n}: let the $BOX router take exactly the amount asked through Permit2, until the swap's deadline`);
      }
    });
  }
  const want = buying ? [eth ? 0x0b : 0x00, 0x10, 0x06, 0x04] : [0x10, eth ? 0x0c : 0x00, 0x06, 0x04];
  const cmds = hexBytes(commands);
  if (cmds.length !== 4 || inputs.length !== 4 || cmds.some((x, i) => x !== want[i])) stop(`${last.n} is not a $BOX ${buying ? "buy" : "sale"}'s four commands`);
  const a = cmds.map((cmd, j) => exactParams(BOX_CMD[cmd], inputs[j], `${last.n}, command ${j + 1}`));
  const v3Path = (x, y) => encodePacked(["address", "uint24", "address"], [x, 500, y]).toLowerCase();
  // the v4 hop in $BOX's own pool
  const at = buying ? 1 : 0;
  const where = `${last.n}, command ${at + 1} (V4_SWAP)`;
  const [actions, params] = a[at];
  if (actions.toLowerCase() !== V4_ACTIONS || params.length !== 3) stop(`${where} is not one v4 hop (SETTLE, SWAP, TAKE)`);
  const [currency, paid, payerIsUser] = exactParams(V4.settle, params[0], `${where}, SETTLE`);
  const [[key, zeroForOne, amountIn, , hookData]] = exactParams(BOX_V4_SWAP, params[1], `${where}, SWAP`);
  const [taken, takeTo, takeAmt] = exactParams(V4.take, params[2], `${where}, TAKE`);
  const [c0, c1, poolFee, spacing, hooks] = key;
  if (!same(c0, BOX_POOL[0]) || !same(c1, BOX_POOL[1]) || poolFee !== BOX_POOL[2] || spacing !== BOX_POOL[3] || !same(hooks, BOX_POOL[4])) stop(`${where} trades in a pool other than $BOX's own`);
  if (hookData !== "0x" || amountIn !== 0n) stop(`${where} swaps other than what it paid in`);
  const payIn = buying ? weth : BOX_TOKEN;
  if (!same(currency, payIn) || !same(zeroForOne ? c0 : c1, payIn)) stop(`${where} pays in other than ${buying ? "WETH" : "$BOX"}`);
  if (buying ? paid !== ALL || payerIsUser : paid !== amount || !payerIsUser) stop(`${where} pays in other than ${buying ? "all the WETH the router holds" : "the $BOX asked, from your wallet"}`);
  if (!same(taken, buying ? BOX_TOKEN : weth) || !same(takeTo, ROUTER_ITSELF) || takeAmt !== 0n) stop(`${where} takes other than the swap's whole output into the router itself`);
  // the money's side
  const mw = `${last.n}, command ${buying ? 1 : 2}`;
  const m = a[buying ? 0 : 1];
  if (!same(m[0], ROUTER_ITSELF)) stop(`${mw} sends to ${m[0]}, not the router itself`);
  if (eth && buying && m[1] !== amount) stop(`${mw} wraps other than the ETH asked`);
  if (!eth) {
    const [, amtIn, , path, payer] = m;
    if (buying ? amtIn !== amount || !payer || path.toLowerCase() !== v3Path(usdc, weth) : amtIn !== ALL || payer || path.toLowerCase() !== v3Path(weth, usdc)) {
      stop(`${mw} swaps other than ${buying ? "the USDC asked, from your wallet," : "all the WETH the router holds"} in Uniswap v3's USDC/WETH 0.05% pool`);
    }
  }
  const out = buying ? BOX_TOKEN : eth ? zeroAddress : usdc;
  const [feeToken, feeTo, bips] = a[2];
  if (!same(feeToken, out)) stop(`${last.n}, command 3 takes the fee in other than what the swap brings`);
  if (!same(feeTo, FEE_WALLET)) stop(`${last.n}, command 3 sends the fee to ${feeTo}, not the fee wallet`);
  if (bips !== bps) stop(`${last.n}, command 3 takes ${bips} bps, and this swap's fee is ${bps}`);
  const [sweepToken, sweepTo, min] = a[3];
  if (!same(sweepToken, out)) stop(`${last.n}, command 4 pays out another token than the fee is taken in`);
  if (!same(sweepTo, c.me)) stop(`${last.n}, command 4 pays ${sweepTo}, not your wallet`);
  if (min !== minOut || min === 0n) stop(`${last.n}, command 4 pays at least ${min}, and the summary shows ${minOut}`);
  c.lines.push(`${last.n}: ${buying ? "buy" : "sell"} $BOX through Uniswap's router: ${eth ? (buying ? "the ETH wrapped" : "unwrapped to ETH") : "USDC/WETH 0.05%"} and $BOX's own pool, into the router itself, then the fee to the fee wallet and SWEEP to your wallet`);
}

/** The root of a gift link's wallet list, as the gift box checks a claim against it (OpenZeppelin's sorted pairs). */
export function listRoot(wallets) {
  const unique = [...new Set(wallets.map((w) => {
    if (!isAddr(w)) stop("request.link.list holds something that is not an address");
    return w.toLowerCase();
  }))];
  let layer = unique.map((w) => keccak256(keccak256(`0x000000000000000000000000${w.slice(2)}`))).sort();
  if (!layer.length) stop("request.link.list is empty");
  while (layer.length > 1) {
    const up = [];
    for (let i = 0; i < layer.length; i += 2) {
      if (i + 1 >= layer.length) up.push(layer[i]);
      else up.push(layer[i] < layer[i + 1] ? keccak256(concat([layer[i], layer[i + 1]])) : keccak256(concat([layer[i + 1], layer[i]])));
    }
    layer = up;
  }
  return layer[0];
}

const SITE = "https://www.giftedstock.com";
/** A basket's code: five lowercase letters and digits, one digit at least. */
const BASKET_CODE = /^(?=[a-z0-9]*\d)[a-z0-9]{5}$/;

/** The gift box's fee now, and the app-fee slot's share of TOTAL_FEE_BPS it leaves: what a gift pays on top. */
async function feesNow(c) {
  const [, feeBps] = await c.pub.readContract({ address: PINNED[8453].giftBox, abi: giftSettingsAbi, functionName: "settings" });
  const fee = BigInt(feeBps);
  return { fee, slot: fee < TOTAL_FEE_BPS ? TOTAL_FEE_BPS - fee : 0n };
}

/**
 * Who takes the app-fee slot: the fee wallet, or - `maker` named, a basket bought - that maker. Exactly the share of
 * TOTAL_FEE_BPS the gift box's fee leaves, never more: 2.5% on top in all. Returns "the fee wallet", "maker" or null (no
 * slot, while the gift box's own fee is 2.5%).
 */
function slotOf(opt, { fee, slot }, n, maker) {
  if (BigInt(opt.maxFeeBps) !== fee) stop(`${n} allows a fee of ${opt.maxFeeBps} bps, and the gift box's is ${fee}`);
  if (BigInt(opt.frontendBps) !== slot) stop(`${n} pays an app fee of ${opt.frontendBps} bps, and with the gift box's ${fee} bps it is ${slot}: ${Number(TOTAL_FEE_BPS) / 100}% on top in all`);
  if (slot === 0n) {
    if (!same(opt.frontend, zeroAddress)) stop(`${n} names an app fee wallet, ${opt.frontend}, with no app fee`);
    return null;
  }
  if (same(opt.frontend, FEE_WALLET)) return "the fee wallet";
  if (maker && same(opt.frontend, maker)) return "maker";
  stop(`${n} pays the app fee to ${opt.frontend}, not the fee wallet${maker ? " or the basket's maker" : ""}`);
}

/** What `amount` in each of `nb` boxes costs with both fees on it, each rounded up, as the gift box takes them. */
const needOf = (amount, nb, { fee, slot }) => amount * nb + (amount * nb * fee + 9_999n) / 10_000n + (amount * nb * slot + 9_999n) / 10_000n;

/** ETH's price at Base's Chainlink feed, 8 decimals, its age on the chain's own clock: over an hour old, or none, stops -
 *  an ETH payment can't be checked without it. */
async function ethPrice(c) {
  if (c.eth8 !== undefined) return c.eth8;
  const [[, answer, , updatedAt], head] = await Promise.all([
    c.pub.readContract({ address: ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" }),
    c.pub.getBlock(),
  ]);
  if (!(answer > 0n) || Number(head.timestamp) - Number(updatedAt) > 3_600) stop("ETH's Chainlink price on Base is missing or over an hour old, so a payment in ETH can't be checked now: pay with USDC or try later");
  c.eth8 = answer;
  return answer;
}

/** ETH's price for a bridge between ETH and money, on the chain it leaves: Base's Chainlink feed (an hour old at most), or
 *  on Robinhood Chain the feed the boxes there price ETH by, as the API reads it (25 hours old at most, as they take it).
 *  Leaving Ethereum or BNB Chain (1.6.0): Base's feed on your Base client - one ETH, one price. */
async function bridgeEthPrice(c) {
  if (c.chainId === 8453) return { eth8: await ethPrice(c), on: "Base" };
  if (OUTER_IDS.has(c.chainId)) {
    const b = c.clients[8453];
    if (!b) stop("ETH's price for this bridge is read on Base: give a Base client (BASE_RPC_URL, clients[8453])");
    return { eth8: await ethPrice({ ...c, pub: b }), on: "Base" };
  }
  const { ethUsdFeed } = await c.pub.readContract({ address: PINNED[4663].normalBox, abi: rhParamsAbi, functionName: "params" });
  const [[, answer, , updatedAt], head] = await Promise.all([
    c.pub.readContract({ address: ethUsdFeed, abi: feedAbi, functionName: "latestRoundData" }),
    c.pub.getBlock(),
  ]);
  if (!(answer > 0n) || Number(head.timestamp) - Number(updatedAt) > 25 * 3_600) stop("ETH's Chainlink price on Robinhood Chain is missing or too old, so the bridge's payout can't be checked now: try later");
  return { eth8: answer, on: "Robinhood Chain" };
}

/** Text from the API in a line this file prints: the characters a name may hold, at most `max` of them. */
const clean = (v, max) => String(v ?? "").replace(/[^A-Za-z0-9 .,!?'&-]/g, "").slice(0, max);
/** A box design's title (bytes 13 to 28 of its word), cleaned. */
const titleOf = (design) => clean((design.slice(28, 60).match(/../g) ?? []).map((b) => parseInt(b, 16)).filter((x) => x).map((x) => String.fromCharCode(x)).join(""), 16);

/**
 * What `amountOut` of a leg's item costs now along its path, on its exchange's own quoter: a path quoter for Aerodrome
 * Slipstream and Uniswap v3, pool by pool for Aero (each pool from its factory) and Uniswap v4. A leg nobody can quote
 * stops.
 */
async function legCost(c, venue, path, item, amountOut, where) {
  try {
    if (venue === 0 || venue === 2) {
      const [amountIn] = await c.pub.readContract({ address: venue === 0 ? QUOTERS.slipstream : QUOTERS.uniswapV3, abi: pathQuoterAbi, functionName: "quoteExactOutput", args: [path, amountOut] });
      return amountIn;
    }
    let amount = amountOut;
    if (venue === 1) {
      const hex = path.slice(2);
      for (let o = 0; o + 86 <= hex.length; o += 46) {
        const out = getAddress(`0x${hex.slice(o, o + 40)}`);
        const tickSpacing = parseInt(hex.slice(o + 40, o + 46), 16);
        const tokenIn = getAddress(`0x${hex.slice(o + 46, o + 86)}`);
        const pool = await c.pub.readContract({ address: QUOTERS.aeroFactory, abi: aeroFactoryAbi, functionName: "getPool", args: [out, tokenIn, tickSpacing] });
        if (same(pool, zeroAddress)) throw new Error("no pool");
        [amount] = await c.pub.readContract({ address: QUOTERS.aero, abi: aeroQuoterAbi, functionName: "quoteExactOutputSingleV3", args: [pool, tokenIn, amount, 0n] });
      }
      return amount;
    }
    const [keys] = decodeAbiParameters(poolKeysParams, path);
    let out = item;
    for (const k of keys) {
      const zeroForOne = same(k.currency1, out);
      [amount] = await c.pub.readContract({ address: QUOTERS.uniswapV4, abi: v4QuoterAbi, functionName: "quoteExactOutputSingle", args: [{ poolKey: k, zeroForOne, exactAmount: amount, hookData: "0x" }] });
      out = zeroForOne ? k.currency0 : k.currency1;
    }
    return amount;
  } catch (e) {
    if (e instanceof Stop) throw e;
    stop(`${where}: what it buys can't be quoted on its exchange now (no pool fills it): build the plan again later`);
  }
}

/** A path of exchanges 0-3 (token, 3 bytes, token, ...): `first` to `last` in 1 to 3 pools, neither end in between. */
function pathFrom(path, first, last, where) {
  const tokens = pathTokens(path, where);
  if (tokens.length > 4 || !same(tokens[0], first) || !same(tokens.at(-1), last) || tokens.slice(1, -1).some((t) => same(t, first) || same(t, last))) {
    stop(`${where} does not go from ${first} to ${last} in 1 to 3 pools`);
  }
  return tokens;
}

const poolKeysParams = parseAbiParameters("(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)[]");
/** A Uniswap v4 leg: abi.encode(PoolKey[]), 1 to 3 pools from the item to USDC, each joined to the next, no loop. The
 *  router itself takes only pools its owner listed, and none with a hook that could rewrite a swap. */
function v4From(path, item, usdc, where) {
  let keys;
  try {
    [keys] = decodeAbiParameters(poolKeysParams, path);
  } catch {
    stop(`${where}'s Uniswap v4 path does not decode`);
  }
  if (encodeAbiParameters(poolKeysParams, [keys]).toLowerCase() !== path.toLowerCase()) stop(`${where}'s Uniswap v4 path carries extra bytes`);
  if (!keys.length || keys.length > 3) stop(`${where} buys in ${keys.length} Uniswap v4 pools, not 1 to 3`);
  let want = item;
  keys.forEach((k, h) => {
    if (same(k.currency0, want)) want = k.currency1;
    else if (same(k.currency1, want)) want = k.currency0;
    else stop(`${where}'s Uniswap v4 pools do not join`);
    if (same(want, item) || (same(want, usdc) && h + 1 !== keys.length)) stop(`${where}'s Uniswap v4 path loops`);
  });
  if (!same(want, usdc)) stop(`${where} does not end in USDC`);
}

/**
 * How the boxes are paid, through router v2: each item's leg - USDC put in as it is, an ETH payer's ETH from the payment,
 * every other one bought on its exchange from USDC for at most its maxIn - the budget exactly those maxIns and the USDC
 * with both fees, the deadline within validUntil, no permit; in USDC an exact approval of the budget, in ETH the boxes'
 * ETH and no more than the budget is worth at Chainlink's price and 5%. Returns the budget, the boxes' ETH and ETH's price.
 */
async function payment(c, { last, items, legs, nb, fees, pay, symbols, p = last.args[5] }) {
  const { address: usdc, weth } = MONEY[8453];
  const n = last.n;
  if (c.plan.validUntil === undefined) stop("a gift bought through the router has a validUntil");
  if (legs.length !== items.length) stop(`${n} buys ${legs.length} legs for ${items.length} tokens`);
  let budget = 0n;
  let ethItem = 0n;
  for (const [i, it] of items.entries()) {
    const leg = legs[i];
    const where = `${n}, leg ${i + 1}`;
    if (same(it.token, usdc) || (same(it.token, zeroAddress) && pay === "eth")) {
      if (leg.venue !== 0 || leg.path !== "0x" || leg.maxIn !== 0n) stop(`${where} swaps for the ${clean(symbols[i], 32)} it puts in as it is`);
      if (same(it.token, usdc)) budget += needOf(it.amount, nb, fees);
      else ethItem = needOf(it.amount, nb, fees);
      continue;
    }
    if (same(it.token, weth)) stop(`${where} puts WETH in a box: ETH is the item`);
    // Aerodrome classic spends all of maxIn whatever the item costs: no Gifted Stock plan buys there
    if (leg.venue === 3) stop(`${where} buys on Aerodrome classic, which spends all of maxIn: no Gifted Stock plan does`);
    const bought = same(it.token, zeroAddress) ? weth : it.token;
    if (same(it.token, zeroAddress)) {
      // a USDC payer's ETH: bought as WETH on exchanges 0-2
      if (leg.venue > 2) stop(`${where} buys ETH on exchange ${leg.venue}`);
      pathFrom(leg.path, weth, usdc, where);
    } else if (leg.venue === 4) v4From(leg.path, it.token, usdc, where);
    else if (leg.venue <= 2) pathFrom(leg.path, it.token, usdc, where);
    else stop(`${where} names exchange ${leg.venue}`);
    if (leg.maxIn === 0n) stop(`${where} buys with nothing`);
    // what the item costs now on that path, from the exchange's own quoter: maxIn no more than that and 3%, whoever
    // priced the amounts (a maxIn left to the API is a price left to it)
    const need = needOf(it.amount, nb, fees);
    const cost = await legCost(c, leg.venue, leg.path, bought, need, where);
    if (leg.maxIn * 10_000n > cost * (10_000n + LEG_ROOM_BPS) + 10_000n) stop(`${where} may spend ${formatUnits(leg.maxIn, 6)} USDC on its ${clean(symbols[i], 32)}, over 3% above the ${formatUnits(cost, 6)} it costs now`);
    budget += leg.maxIn;
  }
  c.lines.push(`${n}: each item's most to spend is within 3% of what it costs now, on its exchange's own quoter`);
  if (p.budget !== budget) stop(`${n}'s budget is not what its legs and the USDC with both fees take`);
  if (p.deadline > BigInt(c.plan.validUntil)) stop(`${n}'s deadline is after the plan's validUntil`);
  const pm = p.permit;
  if (pm.value !== 0n || pm.deadline !== 0n || pm.v !== 0 || pm.r !== zeroHash || pm.s !== zeroHash) stop(`${n} carries a permit you did not sign`);
  if (pay === "usdc") {
    if (p.ethPath !== "0x" || p.ethVenue !== 0) stop(`${n} pays with ETH, not USDC`);
    noEth(last);
    steps(c, 1, 2);
    if (c.steps.length === 2) {
      approval(c.steps[0], usdc, "giftRouter", budget);
      c.lines.push(`${c.steps[0].n}: approve exactly ${formatUnits(budget, 6)} USDC for the gift router`);
    }
    c.lines.push(`${n}: pays at most ${formatUnits(budget, 6)} USDC; what it does not spend comes back`);
    return { budget, ethItem: 0n, eth8: null };
  }
  steps(c, 1, 1);
  if (p.ethVenue > 2) stop(`${n} buys its USDC with ETH on exchange ${p.ethVenue}`);
  pathFrom(p.ethPath, usdc, weth, `${n}'s ETH path`);
  if (budget === 0n ? last.value !== ethItem : last.value <= ethItem) {
    stop(`${n} sends ${formatUnits(last.value, 18)} ETH, and the boxes' own ETH with both fees is ${formatUnits(ethItem, 18)}${budget === 0n ? "" : ", with USDC still to buy"}`);
  }
  const eth8 = await ethPrice(c);
  const buying = last.value - ethItem;
  if (budget > 0n && buying * eth8 * 100n > budget * 10n ** 20n * 105n) stop(`${n} sends ${formatUnits(buying, 18)} ETH to buy at most ${formatUnits(budget, 6)} USDC: over 5% above ETH's Chainlink price`);
  c.lines.push(`${n}: sends ${formatUnits(last.value, 18)} ETH${ethItem ? ` (${formatUnits(ethItem, 18)} of it the boxes' ETH with both fees)` : ""} to buy at most ${formatUnits(budget, 6)} USDC; what it does not spend comes back as ETH`);
  return { budget, ethItem, eth8 };
}

/** The symbols and decimals of what each box holds, ETH and USDC known, the rest read on the chain. */
async function itemFacts(c, items) {
  const { address: usdc } = MONEY[8453];
  const read = (fn, it) => (same(it.token, zeroAddress) ? (fn === "symbol" ? "ETH" : 18) : same(it.token, usdc) ? (fn === "symbol" ? "USDC" : 6) : c.pub.readContract({ address: it.token, abi: erc20Abi, functionName: fn }));
  const [symbols, decimals] = await Promise.all([Promise.all(items.map((it) => read("symbol", it))), Promise.all(items.map((it) => read("decimals", it)))]);
  return { symbols, decimals };
}

/** A gift to wallets or behind a link: who gets it, what is inside, the fee and its slot, and what pays, all as asked. */
async function gift(c, link) {
  const r = c.request;
  const pay = typeof r.payWith === "string" ? r.payWith.trim().toLowerCase() : "";
  if (pay === "held" || pay === "hold") stop(`skill ${VERSION} pays a gift with USDC or ETH: the gift router buys what each box holds`);
  if (pay !== "usdc" && pay !== "eth") stop("request.payWith is USDC or ETH");
  const { address: usdc } = MONEY[8453];
  const fees = await feesNow(c);
  const last = call(c.steps.at(-1), ["giftRouter"], ["buy"], "the gift router's buy");
  const [items, legs, boxes, recipients, opt] = last.args;
  const n = last.n;
  const nb = BigInt(boxes);

  // who, the fee and its slot
  const slotTo = slotOf(opt, fees, n, null);
  // the box's design: none asked, the Gifted Stock box (zero); a design word, that word; the form's fields, as the API
  // wrote them - its title shown here to look at (it shows on the recipients' boxes)
  if (r.design === undefined || r.design === null) {
    if (opt.design !== zeroHash) stop(`${n} puts a design on the box you did not ask for`);
  } else if (typeof r.design === "string") {
    if (!same(opt.design, r.design)) stop(`${n} puts another design on the box than yours`);
  } else c.review.push(`${n}: the box's design is the API's word for yours${titleOf(opt.design) ? `; its title reads "${titleOf(opt.design)}"` : ""}`);
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (opt.messageHash !== (note ? keccak256(toBytes(note)) : zeroHash)) stop(`${n} carries another note than yours`);
  let who;
  if (link) {
    const l = r.link ?? {};
    if (!c.linkKeyAddress) stop("a gift link: give the address of the link key you made (--link-key)");
    if (!same(opt.linkKey, c.linkKeyAddress)) stop(`${n} makes a link with another key than yours`);
    // a link's key goes into its share URL: never your wallet's own
    if (same(opt.linkKey, c.me)) stop(`${n} makes a link whose key is your wallet: make a fresh key for each link`);
    if (boxes !== Number(int(l.boxes, "request.link.boxes"))) stop(`${n} makes ${boxes} boxes, not ${l.boxes}`);
    if (recipients.length) stop(`${n} makes a link that also sends to wallets`);
    const [kind, gate] = l.who === "anyone" ? [0, zeroHash] : l.who === "verified" ? [1, VERIFIED_RULE] : l.who === "list" ? [2, listRoot(l.list ?? [])] : stop("request.link.who is anyone, verified or list");
    if (opt.gateKind !== kind || opt.gate !== gate) stop(`${n} lets other wallets claim than "${l.who}"`);
    const from = l.opensAt === undefined || l.opensAt === null || l.opensAt === 0 ? 0 : when(l.opensAt, "request.link.opensAt");
    if (Number(opt.claimFrom) !== from) stop(`${n} opens claims at another time than asked`);
    if (l.closesAt === undefined) {
      // the 7 days giftedstock.com gives from the plan's making: an hour's room either side, never a link that ends early
      if (!(Number(opt.claimUntil) >= c.now + 7 * DAY - 3_600 && Number(opt.claimUntil) <= c.now + 7 * DAY + 3_600)) stop(`${n} closes claims at another time than the 7 days asked`);
    } else if (Number(opt.claimUntil) !== (l.closesAt === null || l.closesAt === 0 ? 0 : when(l.closesAt, "request.link.closesAt"))) stop(`${n} closes claims at another time than asked`);
    who = `behind a link (${l.who}), claims ${from ? `from ${new Date(from * 1000).toISOString()} ` : ""}until ${Number(opt.claimUntil) ? new Date(Number(opt.claimUntil) * 1000).toISOString() : "no end"}`;
  } else {
    if (opt.linkKey !== zeroAddress || opt.gateKind !== 0 || opt.gate !== zeroHash || opt.claimFrom !== 0 || opt.claimUntil !== 0) stop(`${n} makes a link you did not ask for`);
    if (!Array.isArray(r.to) || !r.to.length) stop("request.to is missing");
    if (boxes !== r.to.length || recipients.length !== r.to.length) stop(`${n} makes ${boxes} boxes for ${recipients.length} wallets, not ${r.to.length}`);
    const left = recipients.map((x) => x.toLowerCase());
    for (const t of r.to.filter(isAddr)) {
      const i = left.indexOf(t.toLowerCase());
      if (i < 0) stop(`${n} gifts to other wallets than the ones asked`);
      left.splice(i, 1);
    }
    const names = r.to.filter((t) => !isAddr(t));
    if (left.length !== names.length) stop(`${n} gifts to other wallets than the ones asked`);
    // each name resolved here on your own clients and matched to a wallet the plan pays (29 Nov 2026: review only before)
    const unsure = [];
    for (const name of names) {
      if (typeof name !== "string" || !name) stop("request.to holds something that is not an address or a name");
      const got = await nameTo(c, name);
      if (got.address) {
        const i = left.indexOf(got.address.toLowerCase());
        if (i < 0) stop(`${n} does not gift to ${got.address}, which ${clean(name, 80)} is on your ${got.on} client`);
        left.splice(i, 1);
        c.lines.push(`${n}: ${clean(name, 80)} is ${got.address} on your ${got.on} client`);
      } else if (got.none) stop(`${clean(name, 80)} is no wallet on your ${got.on} client: gift to an address`);
      else unsure.push(`${clean(name, 80)} (${got.why})`);
    }
    if (left.length) c.review.push(`${n} gifts to ${left.join(", ")}, which the API resolved from ${unsure.join(", ")}: they could not be resolved here, so check each is the wallet meant`);
    who = `for ${recipients.join(", ")}`;
  }

  // what is inside: each item asked once, by name or address; an amount asked exactly, a dollar amount as quoted
  if (!Array.isArray(r.items) || r.items.length !== items.length) stop(`${n} holds ${items.length} tokens, not the ${r.items?.length} asked`);
  const { symbols, decimals } = await itemFacts(c, items);
  const unmatched = items.map((_, i) => i);
  let usdTotal = 0n;
  let allUsd = true;
  const usdAsked = []; // tokens asked in dollars, priced by the API
  const usdOf = new Map(); // item index -> the dollars asked for it, in USDC's 6 decimals
  for (const want of r.items) {
    const t = typeof want?.token === "string" ? want.token : "";
    // 1.9.0: $BOX by name only at its pinned address
    const box = namesBox(t);
    const i = unmatched.find((k) => (box ? same(items[k].token, BOX_TOKEN) : isAddr(t) ? same(items[k].token, t) : same(symbols[k], t)));
    if (i === undefined) stop(`${n} does not hold the ${t} asked`);
    unmatched.splice(unmatched.indexOf(i), 1);
    if (box) c.lines.push(`${n}: $BOX is the token at the address this file pins for it`);
    else if (!isAddr(t) && !/^(eth|usdc)$/i.test(t)) c.review.push(`${n}: the API says ${t} is ${items[i].token}: check it against a list you trust (Coinbase's tokenized stocks, the token's own site)`);
    if (want.amount !== undefined) {
      if (items[i].amount !== units(want.amount, Number(decimals[i]), `request.items ${t} amount`)) stop(`${n} puts other than ${want.amount} ${t} in each box`);
      allUsd = false;
    } else {
      const usd = units(want.usd, 2, `request.items ${t} usd`) * 10_000n; // dollars in USDC's 6 decimals
      if (same(items[i].token, usdc) && items[i].amount !== usd) stop(`${n} puts other than ${want.usd} USDC in each box`);
      if (same(items[i].token, zeroAddress)) {
        // ETH asked in dollars: no more than 3% over them at Chainlink's price
        const eth8 = await ethPrice(c);
        if (items[i].amount * eth8 * 100n > usd * 10n ** 20n * 103n) stop(`${n} puts ${formatUnits(items[i].amount, 18)} ETH in each box: over 3% above the $${want.usd} asked at ETH's Chainlink price`);
      } else if (!same(items[i].token, usdc)) usdAsked.push(t);
      if (!same(items[i].token, usdc)) usdOf.set(i, usd);
      // what the USDC budget pays for: an ETH payer's ETH item comes out of the ETH sent, not the budget
      if (!(pay === "eth" && same(items[i].token, zeroAddress))) usdTotal += usd;
    }
    if (items[i].amount === 0n) stop(`${n} puts no ${t} in the boxes`);
  }
  const each = await Promise.all(items.map((it) => c.words(it.token, it.amount)));

  // what pays: the router, buying with USDC or ETH
  const { budget } = await payment(c, { last, items, legs, nb, fees, pay, symbols });
  // each item asked in dollars: its leg spends no more than those dollars for every box, the fee and 3% (29 Nov 2026: the
  // cap held only when every item was in dollars, so a dollar item beside an amount item could buy any quantity)
  const capOf = (usd) => (usd * nb * (10_000n + fees.fee + fees.slot) * 103n) / 1_000_000n;
  for (const [i, usd] of usdOf) {
    if (legs[i].maxIn > capOf(usd)) stop(`${n}, leg ${i + 1} may spend ${formatUnits(legs[i].maxIn, 6)} USDC on its ${clean(symbols[i], 32)}, over 3% above the $${formatUnits(usd, 6)} asked a box and the fee`);
  }
  if (allUsd && budget > capOf(usdTotal)) {
    stop(`${n} may spend ${formatUnits(budget, 6)} USDC, over 3% above the dollars asked and the fee`);
  }
  if (usdOf.size) c.lines.push(`${n}: each item asked in dollars spends no more than its dollars a box, the fee and 3%${allUsd ? "; the whole budget too" : ""}`);
  if (usdAsked.length) c.review.push(`${n} puts ${each.join(" + ")} in each box, priced by the API from the dollars asked (none can cost over its dollars): check none is far under them`);
  if (!allUsd) c.review.push(`${n} may spend up to ${formatUnits(budget, 6)} USDC: each amount asked is exact and costs what it costs now, so check this total fits them`);
  const fee = `${fees.fee} bps to the gift box${slotTo ? ` and ${fees.slot} bps app fee to the fee wallet` : ""} on top`;
  c.lines.push(`${n}: make ${boxes} gift box${boxes === 1 ? "" : "es"}, each holding ${each.join(" + ")}, ${who}, ${fee}`);
}

/**
 * More boxes on a gift link (1.5.2): the router's topUp of the batch asked, by the number asked. The link is read on the
 * chain: yours (the router names its caller as the link's creator, and this file holds it to your wallet too), still a
 * link, its claims not closed. What is bought is the link's own items in their order (batchItems), each leg for no more
 * than it costs now and 3%, the fee and its slot as at create, the payment as a gift's.
 */
async function topUp(c) {
  const r = c.request;
  const pay = typeof r.payWith === "string" ? r.payWith.trim().toLowerCase() : "";
  if (pay !== "usdc" && pay !== "eth") stop("request.payWith is USDC or ETH");
  const batchId = int(r.batchId, "request.batchId");
  const extra = int(r.boxes, "request.boxes");
  if (extra === 0n) stop("request.boxes is 1 or more");
  const last = call(c.steps.at(-1), ["giftRouter"], ["topUp"], "the gift router's topUp");
  const [batch, boxes, legs, maxFeeBps, frontend, frontendBps, p] = last.args;
  const n = last.n;
  if (batch !== batchId) stop(`${n} tops up link ${batch}, not ${batchId}`);
  if (BigInt(boxes) !== extra) stop(`${n} adds ${boxes} boxes, not ${extra}`);
  const box = PINNED[8453].giftBox;
  const [fees, head, items] = await Promise.all([
    feesNow(c),
    c.pub.readContract({ address: box, abi: giftBatchAbi, functionName: "batchOf", args: [batchId] }),
    c.pub.readContract({ address: box, abi: giftItemsAbi, functionName: "batchItems", args: [batchId] }),
  ]);
  const [creator, , , linkKey, had, left, , claimUntil] = head;
  if (same(linkKey, zeroAddress)) stop(`gift ${batchId} is not a link: it went straight to its wallets`);
  if (!same(creator, c.me)) stop(`link ${batchId} is ${creator}'s, not your wallet's`);
  if (Number(claimUntil) !== 0 && c.now >= Number(claimUntil)) stop(`claims on link ${batchId} have closed: it can't take more boxes`);
  if (!items.length) stop(`link ${batchId} holds nothing to buy`);
  const slotTo = slotOf({ maxFeeBps, frontend, frontendBps }, fees, n, null);
  const { symbols } = await itemFacts(c, items);
  const { budget } = await payment(c, { last, items, legs, nb: extra, fees, pay, symbols, p });
  const each = await Promise.all(items.map((it) => c.words(it.token, it.amount)));
  c.review.push(`${n} may spend up to ${formatUnits(budget, 6)} USDC${pay === "eth" ? " (paid in ETH)" : ""} on ${extra} more box${extra === 1n ? "" : "es"}: check it fits what your human expects`);
  const fee = `${fees.fee} bps to the gift box${slotTo ? ` and ${fees.slot} bps app fee to the fee wallet` : ""} on top`;
  c.lines.push(`${n}: top up your gift link ${batchId} from ${had} to ${BigInt(had) + extra} boxes (${left} unclaimed now), each holding ${each.join(" + ")}, ${fee}`);
}

// ── mystery links (1.7.0) ───────────────────────────────────────────────────────────────────────────────────────

/** A ladder's steps by its boxes, `[most boxes, steps]`, as giftedstock.com splits a mystery link's pool. */
const LADDER_STEPS = [[1, 1], [4, 2], [9, 3], [24, 4], [99, 5], [499, 6], [999, 7], [4_999, 8], [9_999, 9], [19_999, 10], [49_999, 11], [100_000, 12]];
const POOL_MAX_TIERS = 16;
const POOL_MAX_BOXES = 100_000;
const ladderSteps = (boxes) => (LADDER_STEPS.find(([most]) => boxes <= most) ?? LADDER_STEPS[LADDER_STEPS.length - 1])[1];
function ladderCounts(n, k) {
  if (k <= 1) return [n];
  let lo = 1;
  let hi = n;
  for (let j = 0; j < 60; j++) {
    const r = (lo + hi) / 2;
    let sum = 0;
    for (let i = 0; i < k; i++) sum += r ** i;
    if (sum > n) hi = r;
    else lo = r;
  }
  const counts = [];
  let used = 0;
  for (let i = 0; i < k - 1; i++) {
    const x = Math.max(i ? counts[i - 1] : 1, Math.round(lo ** i));
    counts.push(x);
    used += x;
  }
  const last = n - used;
  if (last < counts[k - 2]) return null;
  counts.push(last);
  return counts;
}
/** Prize rows with the same prize joined, biggest first, none of zero: a deck compared whatever its rows' order. */
function mergeDeck(rows) {
  const by = new Map();
  for (const r of rows) if (r.count > 0 && r.cents > 0) by.set(r.cents, (by.get(r.cents) ?? 0) + r.count);
  return [...by.entries()].map(([cents, count]) => ({ cents, count })).sort((a, b) => b.cents - a.cents);
}
/** A ladder's or a jackpot's prizes for `boxes` boxes sharing `totalCents`, in cents, exactly as giftedstock.com's form
 *  and the API split them (web/lib/pools.ts `deckFor`): the cents rounding leaves on the top prize. */
function deckFor(style, boxes, totalCents) {
  const n = Math.max(1, Math.floor(boxes));
  const T = Math.max(0, Math.floor(totalCents));
  const row = (share, count) => (count > 0 ? { cents: Math.floor((T * share) / count), count } : null);
  let rows = [];
  if (n === 1) rows = [{ cents: T, count: 1 }];
  else if (style === "jackpot") rows = [row(0.5, 1), row(0.5, n - 1)];
  else {
    for (let k = ladderSteps(n); k >= 2; k--) {
      const counts = ladderCounts(n, k);
      if (!counts) continue;
      const weights = counts.map((_, i) => 2 ** (k - 1 - i));
      const all = counts.reduce((sum, x, i) => sum + x * weights[i], 0);
      const ladder = counts.map((count, i) => ({ cents: Math.floor((T * weights[i]) / all), count }));
      if (ladder[k - 1].cents >= 1) {
        rows = ladder;
        break;
      }
    }
  }
  const top = rows[0];
  if (top && top.count === 1) top.cents += T - rows.reduce((sum, r) => sum + (r ? r.cents * r.count : 0), 0);
  return mergeDeck(rows.filter((r) => !!r));
}
const deckWords = (rows) => rows.map((r) => `${r.count} x $${(r.cents / 100).toFixed(2)}`).join(" + ");

/** The mystery link contract's fee and draw fee now with the app-fee slot's share of TOTAL_FEE_BPS its fee leaves; its
 *  fees go to the fee wallet, its draw fee in USDC. */
async function poolFeesNow(c) {
  const pool = PINNED[8453].mysteryGift;
  const [[feeBps, drawFeeToken, drawFee], [feeWallet]] = await Promise.all([
    c.pub.readContract({ address: pool, abi: poolReadAbi, functionName: "fees" }),
    c.pub.readContract({ address: pool, abi: poolReadAbi, functionName: "settings" }),
  ]);
  if (!same(feeWallet, FEE_WALLET)) stop(`the mystery link contract's fees go to ${feeWallet}, not the fee wallet`);
  if (drawFee > 0n && !same(drawFeeToken, MONEY[8453].address)) stop("the mystery link contract's draw fee is not in USDC");
  const fee = BigInt(feeBps);
  return { fee, slot: fee < TOTAL_FEE_BPS ? TOTAL_FEE_BPS - fee : 0n, drawFee: BigInt(drawFee) };
}

/**
 * How a mystery link is paid, through the mystery link router: each item's leg as a gift's (`payment` above), the whole
 * pool once with both fees on it, the budget exactly those legs, the USDC with both fees and the draw fee, the deadline
 * within validUntil, no permit; in USDC an exact approval of the budget for the mystery link router, in ETH the pool's ETH
 * and no more than the budget is worth at Chainlink's price and 5%.
 */
async function poolPayment(c, { last, items, legs, fees, pay, symbols, drawFee, p = last.args[4] }) {
  const { address: usdc, weth } = MONEY[8453];
  const n = last.n;
  if (c.plan.validUntil === undefined) stop("a mystery link bought through the router has a validUntil");
  if (legs.length !== items.length) stop(`${n} buys ${legs.length} legs for ${items.length} tokens`);
  let budget = drawFee;
  let ethItem = 0n;
  for (const [i, it] of items.entries()) {
    const leg = legs[i];
    const where = `${n}, leg ${i + 1}`;
    if (same(it.token, usdc) || (same(it.token, zeroAddress) && pay === "eth")) {
      if (leg.venue !== 0 || leg.path !== "0x" || leg.maxIn !== 0n) stop(`${where} swaps for the ${clean(symbols[i], 32)} it puts in as it is`);
      if (same(it.token, usdc)) budget += needOf(it.amount, 1n, fees);
      else ethItem = needOf(it.amount, 1n, fees);
      continue;
    }
    if (same(it.token, weth)) stop(`${where} puts WETH in the pool: ETH is the item`);
    if (leg.venue === 3) stop(`${where} buys on Aerodrome classic, which spends all of maxIn: no Gifted Stock plan does`);
    const bought = same(it.token, zeroAddress) ? weth : it.token;
    if (same(it.token, zeroAddress)) {
      if (leg.venue > 2) stop(`${where} buys ETH on exchange ${leg.venue}`);
      pathFrom(leg.path, weth, usdc, where);
    } else if (leg.venue === 4) v4From(leg.path, it.token, usdc, where);
    else if (leg.venue <= 2) pathFrom(leg.path, it.token, usdc, where);
    else stop(`${where} names exchange ${leg.venue}`);
    if (leg.maxIn === 0n) stop(`${where} buys with nothing`);
    const need = needOf(it.amount, 1n, fees);
    const cost = await legCost(c, leg.venue, leg.path, bought, need, where);
    if (leg.maxIn * 10_000n > cost * (10_000n + LEG_ROOM_BPS) + 10_000n) stop(`${where} may spend ${formatUnits(leg.maxIn, 6)} USDC on its ${clean(symbols[i], 32)}, over 3% above the ${formatUnits(cost, 6)} it costs now`);
    budget += leg.maxIn;
  }
  c.lines.push(`${n}: each item's most to spend is within 3% of what it costs now, on its exchange's own quoter`);
  if (p.budget !== budget) stop(`${n}'s budget is not what its legs, the USDC with both fees and the draw fee take`);
  if (p.deadline > BigInt(c.plan.validUntil)) stop(`${n}'s deadline is after the plan's validUntil`);
  const pm = p.permit;
  if (pm.value !== 0n || pm.deadline !== 0n || pm.v !== 0 || pm.r !== zeroHash || pm.s !== zeroHash) stop(`${n} carries a permit you did not sign`);
  if (pay === "usdc") {
    if (p.ethPath !== "0x" || p.ethVenue !== 0) stop(`${n} pays with ETH, not USDC`);
    noEth(last);
    steps(c, 1, 2);
    if (c.steps.length === 2) {
      approval(c.steps[0], usdc, "mysteryGiftRouter", budget);
      c.lines.push(`${c.steps[0].n}: approve exactly ${formatUnits(budget, 6)} USDC for the mystery link router`);
    }
    c.lines.push(`${n}: pays at most ${formatUnits(budget, 6)} USDC, the draw fee in it; what it does not spend comes back`);
    return { budget, ethItem: 0n };
  }
  steps(c, 1, 1);
  if (p.ethVenue > 2) stop(`${n} buys its USDC with ETH on exchange ${p.ethVenue}`);
  pathFrom(p.ethPath, usdc, weth, `${n}'s ETH path`);
  if (budget === 0n ? last.value !== ethItem : last.value <= ethItem) {
    stop(`${n} sends ${formatUnits(last.value, 18)} ETH: the pool's own ETH with both fees is ${formatUnits(ethItem, 18)}${budget === 0n ? "" : ", with USDC still to buy"}`);
  }
  const eth8 = await ethPrice(c);
  const buying = last.value - ethItem;
  if (budget > 0n && buying * eth8 * 100n > budget * 10n ** 20n * 105n) stop(`${n} sends ${formatUnits(buying, 18)} ETH to buy at most ${formatUnits(budget, 6)} USDC: over 5% above ETH's Chainlink price`);
  c.lines.push(`${n}: sends ${formatUnits(last.value, 18)} ETH${ethItem ? ` (${formatUnits(ethItem, 18)} of it the pool's ETH with both fees)` : ""} to buy at most ${formatUnits(budget, 6)} USDC, the draw fee in it; what it does not spend comes back as ETH`);
  return { budget, ethItem };
}

/**
 * A mystery link (1.7.0): the mystery link router's buy of the pool asked - its tokens and dollars, its prizes as asked
 * (your own list or a ladder or a jackpot split exactly as giftedstock.com splits it), your link key, who may claim, when
 * claims open and close - the fee and its slot as a gift's, the draw fee the contract's own now and what pays.
 */
async function mystery(c) {
  const r = c.request;
  const pay = typeof r.payWith === "string" ? r.payWith.trim().toLowerCase() : "";
  if (pay !== "usdc" && pay !== "eth") stop("request.payWith is USDC or ETH");
  const { address: usdc } = MONEY[8453];
  const fees = await poolFeesNow(c);
  const last = call(c.steps.at(-1), ["mysteryGiftRouter"], ["buy"], "the mystery link router's buy");
  const [items, legs, tiers, opt] = last.args;
  const n = last.n;

  // the fee, its slot and the draw fee: the mystery link contract's own, read now, 2.5% on top in all plus the draw fee
  if (BigInt(opt.maxFeeBps) !== fees.fee) stop(`${n} allows a fee of ${opt.maxFeeBps} bps: the mystery link contract's is ${fees.fee}`);
  if (BigInt(opt.frontendBps) !== fees.slot) stop(`${n} pays an app fee of ${opt.frontendBps} bps: with the mystery link contract's ${fees.fee} bps it is ${fees.slot}, ${Number(TOTAL_FEE_BPS) / 100}% on top in all`);
  if (fees.slot === 0n ? !same(opt.frontend, zeroAddress) : !same(opt.frontend, FEE_WALLET)) stop(`${n} pays the app fee to ${opt.frontend}, not the fee wallet`);
  if (opt.maxDrawFee !== fees.drawFee) stop(`${n} allows a draw fee of ${formatUnits(opt.maxDrawFee, 6)} USDC a box a token: the mystery link contract's is ${formatUnits(fees.drawFee, 6)}`);

  // the box's design and the note, as a gift's
  if (r.design === undefined || r.design === null) {
    if (opt.design !== zeroHash) stop(`${n} puts a design on the box you did not ask for`);
  } else if (typeof r.design === "string") {
    if (!same(opt.design, r.design)) stop(`${n} puts another design on the box than yours`);
  } else c.review.push(`${n}: the box's design is the API's word for yours${titleOf(opt.design) ? `; its title reads "${titleOf(opt.design)}"` : ""}`);
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (opt.messageHash !== (note ? keccak256(toBytes(note)) : zeroHash)) stop(`${n} carries another note than yours`);

  // the link: your key, who may claim, when claims open and close (a mystery link always ends)
  const l = r.link ?? {};
  if (!c.linkKeyAddress) stop("a mystery link: give the address of the link key you made (--link-key)");
  if (!same(opt.linkKey, c.linkKeyAddress)) stop(`${n} makes a link with another key than yours`);
  // a link's key goes into its share URL: never your wallet's own
  if (same(opt.linkKey, c.me)) stop(`${n} makes a link whose key is your wallet: make a fresh key for each link`);
  if (l.linkKeyAddress !== undefined && !same(opt.linkKey, l.linkKeyAddress)) stop(`${n} makes a link with another key than request.link.linkKeyAddress`);
  const [kind, gate] = l.who === "anyone" ? [0, zeroHash] : l.who === "verified" ? [1, VERIFIED_RULE] : l.who === "list" ? [2, listRoot(l.list ?? [])] : stop("request.link.who is anyone, verified or list");
  if (opt.gateKind !== kind || opt.gate !== gate) stop(`${n} lets other wallets claim than "${l.who}"`);
  const from = l.opensAt === undefined || l.opensAt === null || l.opensAt === 0 ? 0 : when(l.opensAt, "request.link.opensAt");
  if (Number(opt.claimFrom) !== from) stop(`${n} opens claims at another time than asked`);
  if (l.closesAt === undefined) {
    // the 7 days giftedstock.com gives from the plan's making: an hour's room either side, never a link that ends early
    if (!(Number(opt.claimUntil) >= c.now + 7 * DAY - 3_600 && Number(opt.claimUntil) <= c.now + 7 * DAY + 3_600)) stop(`${n} closes claims at another time than the 7 days asked`);
  } else if (l.closesAt === null || l.closesAt === 0) stop("a mystery link always ends: request.link.closesAt is a time, not null or 0");
  else if (Number(opt.claimUntil) !== when(l.closesAt, "request.link.closesAt")) stop(`${n} closes claims at another time than asked`);

  // the prizes: as many boxes as asked, the rows as asked or as giftedstock.com splits the pool
  if (!tiers.length || tiers.length > POOL_MAX_TIERS) stop(`${n} has ${tiers.length} prize rows, not 1 to ${POOL_MAX_TIERS}`);
  if (tiers.some((t) => t.prize === 0n || t.count === 0)) stop(`${n} has an empty prize row`);
  const boxes = tiers.reduce((sum, t) => sum + t.count, 0);
  if (boxes > POOL_MAX_BOXES || boxes !== Number(int(l.boxes, "request.link.boxes"))) stop(`${n} makes ${boxes} boxes, not ${l.boxes}`);
  const got = mergeDeck(tiers.map((t) => ({ cents: Number(t.prize), count: t.count })));

  // what the pool holds: each item asked once, by its ticker or address, in dollars ({ ticker, usd }, as the API takes it)
  if (!Array.isArray(r.items) || r.items.length !== items.length) stop(`${n} holds ${items.length} tokens, not the ${r.items?.length} asked`);
  const { symbols } = await itemFacts(c, items);
  const unmatched = items.map((_, i) => i);
  let usdTotal = 0n;
  let cents = 0n;
  const usdAsked = [];
  const usdOf = new Map();
  for (const want of r.items) {
    if (want?.usd === undefined || want.amount !== undefined) stop("request.items: a mystery link's items are { ticker, usd }, dollars of each token in the whole pool");
    const t = typeof want?.ticker === "string" ? want.ticker : typeof want?.token === "string" ? want.token : "";
    const i = unmatched.find((k) => (namesBox(t) ? same(items[k].token, BOX_TOKEN) : isAddr(t) ? same(items[k].token, t) : same(symbols[k], t)));
    if (i === undefined) stop(`${n} does not hold the ${clean(t, 42)} asked`);
    unmatched.splice(unmatched.indexOf(i), 1);
    if (namesBox(t)) c.lines.push(`${n}: $BOX is the token at the address this file pins for it`);
    else if (!isAddr(t) && !/^(eth|usdc)$/i.test(t)) {
      // a ticker is a stock token's 0xb2 address or a token this file pins, never a look-alike
      const pinned = Object.entries(BASE_TOKENS).find(([k]) => same(k, t));
      if (pinned ? !same(pinned[1], items[i].token) : !BASE_STOCK.test(items[i].token)) stop(`${n}: ${items[i].token} is not ${clean(t, 32)} on Base: a look-alike`);
      c.review.push(`${n}: the API says ${clean(t, 32)} is ${items[i].token}: check it against a list you trust (Coinbase's tokenized stocks, the token's own site)`);
    }
    const asked = units(typeof want.usd === "string" ? want.usd.trim() : want.usd, 2, `request.items ${clean(t, 32)} usd`); // in cents
    const usd = asked * 10_000n; // dollars in USDC's 6 decimals
    cents += asked;
    if (same(items[i].token, usdc) && items[i].amount !== usd) stop(`${n} puts other than ${want.usd} USDC in the pool`);
    if (same(items[i].token, zeroAddress)) {
      const eth8 = await ethPrice(c);
      if (items[i].amount * eth8 * 100n > usd * 10n ** 20n * 103n) stop(`${n} puts ${formatUnits(items[i].amount, 18)} ETH in the pool: over 3% above the $${want.usd} asked at ETH's Chainlink price`);
    } else if (!same(items[i].token, usdc)) usdAsked.push(clean(t, 32));
    if (!same(items[i].token, usdc)) usdOf.set(i, usd);
    if (!(pay === "eth" && same(items[i].token, zeroAddress))) usdTotal += usd;
    if (items[i].amount === 0n) stop(`${n} puts no ${clean(t, 32)} in the pool`);
  }
  const style = typeof r.prizes === "string" ? r.prizes.trim().toLowerCase() : null;
  if (Array.isArray(r.prizes)) {
    const want = mergeDeck(r.prizes.map((x, i) => ({ cents: Number(units(typeof x?.usd === "string" ? x.usd.trim() : x?.usd, 2, `request.prizes[${i}].usd`)), count: Number(int(x?.count, `request.prizes[${i}].count`)) })));
    if (JSON.stringify(want) !== JSON.stringify(got)) stop(`${n}'s prizes are ${deckWords(got)}, not the ${deckWords(want)} asked`);
  } else if (style === "ladder" || style === "jackpot") {
    const want = deckFor(style, boxes, Number(cents));
    if (JSON.stringify(want) !== JSON.stringify(got)) stop(`${n}'s prizes are ${deckWords(got)}, not the ${style} of $${formatUnits(cents, 2)} over ${boxes} boxes: ${deckWords(want)}`);
  } else stop("request.prizes is ladder, jackpot or a list of { usd, count }");
  // the prizes share the pool's dollars exactly, as the API refuses any other
  const prizeCents = BigInt(got.reduce((sum, x) => sum + x.cents * x.count, 0));
  if (prizeCents !== cents) stop(`${n}'s prizes add up to $${formatUnits(prizeCents, 2)}, not the $${formatUnits(cents, 2)} the pool holds`);
  const each = await Promise.all(items.map((it) => c.words(it.token, it.amount)));

  // what pays: the router, buying with USDC or ETH, the draw fee in the budget
  const drawFee = fees.drawFee * BigInt(boxes) * BigInt(items.length);
  const { budget } = await poolPayment(c, { last, items, legs, fees, pay, symbols, drawFee });
  // each item asked in dollars: its leg spends no more than those dollars, the fee and 3%; all in dollars, the whole budget
  // no more than them, the fee and 3% and the draw fee
  const capOf = (usd) => (usd * (10_000n + fees.fee + fees.slot) * 103n) / 1_000_000n;
  for (const [i, usd] of usdOf) {
    if (legs[i].maxIn > capOf(usd)) stop(`${n}, leg ${i + 1} may spend ${formatUnits(legs[i].maxIn, 6)} USDC on its ${clean(symbols[i], 32)}, over 3% above the $${formatUnits(usd, 6)} asked and the fee`);
  }
  if (budget > capOf(usdTotal) + drawFee) stop(`${n} may spend ${formatUnits(budget, 6)} USDC, over 3% above the dollars asked, the fee and the draw fee`);
  c.lines.push(`${n}: each item spends no more than its dollars, the fee and 3%; the whole budget too, with the draw fee`);
  if (usdAsked.length) c.review.push(`${n} puts ${each.join(" + ")} in the pool, priced by the API from the dollars asked (none can cost over its dollars): check none is far under them`);
  const who = `${l.who === "anyone" ? "anyone with the link" : l.who === "verified" ? "verified wallets with the link" : "wallets on your list"} claims ${from ? `from ${new Date(from * 1000).toISOString()} ` : ""}until ${new Date(Number(opt.claimUntil) * 1000).toISOString()}`;
  const fee = `${fees.fee} bps to the mystery link contract${fees.slot ? ` and ${fees.slot} bps app fee to the fee wallet` : ""} on top`;
  c.lines.push(`${n}: make a mystery link of ${boxes} box${boxes === 1 ? "" : "es"} (${who}); the pool holds ${each.join(" + ")}; prizes ${deckWords(got)}; ${fee} plus a draw fee of ${formatUnits(drawFee, 6)} USDC to the fee wallet`);
}

/** A basket's code from the request: the code, or its link. */
function basketCode(v) {
  const s = typeof v === "string" ? v.trim() : "";
  const code = BASKET_CODE.test(s) ? s : /^https:\/\/(www\.)?giftedstock\.com\/basket\/([a-z0-9]{5})\/?(?:[?#].*)?$/.exec(s)?.[2];
  if (!code || !BASKET_CODE.test(code)) stop("request.basket is a basket's code (5 letters and digits) or its link");
  return code;
}

/**
 * A basket's boxes: that many, all to your wallet, no link, the basket's tag; the app-fee slot to the fee wallet or to the
 * basket's maker - a wallet that made a gift with this tag, read on the chain - and what pays as a gift's. The mix, the
 * box price and the design are the API's word (the basket's page shows them): the budget is held to that price.
 */
async function basket(c) {
  const r = c.request;
  const code = basketCode(r.basket);
  const qty = r.quantity === undefined ? 1n : int(r.quantity, "request.quantity");
  if (qty < 1n || qty > 100n) stop("request.quantity is 1 to 100");
  const pay = r.payWith === undefined ? "usdc" : typeof r.payWith === "string" ? r.payWith.trim().toLowerCase() : "";
  if (pay !== "usdc" && pay !== "eth") stop("request.payWith is USDC or ETH");
  const fees = await feesNow(c);
  const last = call(c.steps.at(-1), ["giftRouter"], ["buy"], "the gift router's buy");
  const [items, legs, boxes, recipients, opt] = last.args;
  const n = last.n;
  const nb = BigInt(boxes);
  if (nb !== qty) stop(`${n} makes ${boxes} boxes, not ${qty}`);
  if (recipients.length !== Number(qty) || recipients.some((x) => !same(x, c.me))) stop(`${n} sends boxes to other wallets than yours`);
  if (opt.linkKey !== zeroAddress || opt.gateKind !== 0 || opt.gate !== zeroHash || opt.claimFrom !== 0 || opt.claimUntil !== 0) stop(`${n} makes a link you did not ask for`);
  const tag = keccak256(toBytes(`basket:${code}`));
  if (opt.messageHash !== tag) stop(`${n} carries another tag than basket ${code}'s`);

  // a basket's box carries no text (its title empty): the page's own boxes never do
  if (titleOf(opt.design)) stop(`${n} writes "${titleOf(opt.design)}" on the box: a basket's box carries no text`);
  if (!items.length || items.length > 20) stop(`${n} holds ${items.length} tokens`);

  // the maker's first gift with this basket's tag, read on the chain: theirs, no link, the tag, the same tokens as
  // these boxes. It shows the wallet bought this basket (anyone can make a tagged gift), so the maker is also named for
  // your own look: the basket's page shows who made it.
  const sb = c.plan.summary?.basket ?? {};
  if (!isAddr(sb.maker)) stop("the summary names no maker for the basket");
  const named = getAddress(sb.maker);
  const id = int(sb.makerBatch, "summary.basket.makerBatch");
  const [[creator, , , linkKey, , , , , , , messageHash], made] = await Promise.all([
    c.pub.readContract({ address: PINNED[8453].giftBox, abi: giftBatchAbi, functionName: "batchOf", args: [id] }),
    c.pub.readContract({ address: PINNED[8453].giftBox, abi: giftItemsAbi, functionName: "batchItems", args: [id] }),
  ]);
  if (!same(creator, named) || !same(linkKey, zeroAddress) || messageHash !== tag) stop(`gift ${id} on the chain is not ${named}'s with basket ${code}'s tag`);
  const tokensOf = (xs) => xs.map((x) => x.token.toLowerCase()).sort().join();
  if (tokensOf(made) !== tokensOf(items)) stop(`${n} holds other tokens than gift ${id}, the maker's own box of basket ${code}`);
  // the amounts too, against the maker's own box (29 Nov 2026: only the token set was held, so a $5 basket could be sold
  // as a box of any size): a box is bought at the basket's box price, as the maker's was, so it holds more of a token only
  // as far as that token's price fell since - BASKET_ITEM_MAX_X times at most
  for (const it of items) {
    const m = made.find((x) => same(x.token, it.token));
    if (it.amount > m.amount * BASKET_ITEM_MAX_X) stop(`${n} puts ${await c.words(it.token, it.amount)} in each box, over ${BASKET_ITEM_MAX_X} times the ${await c.words(it.token, m.amount)} of the maker's own box (gift ${id}): not this basket's price`);
  }
  c.lines.push(`${n}: each box holds no more than ${BASKET_ITEM_MAX_X} times what the maker's own box (gift ${id}) holds of each token`);
  const maker = same(named, c.me) ? null : named;
  const slotTo = slotOf(opt, fees, n, maker);
  c.review.push(`the API names ${named} as basket ${code}'s maker (they made gift ${id} with its tag and tokens): check the basket's page shows the same maker${slotTo === "maker" ? `; the app fee goes to them` : ""}`);
  const { symbols } = await itemFacts(c, items);
  const each = await Promise.all(items.map((it) => c.words(it.token, it.amount)));
  if (items.some((it) => it.amount === 0n)) stop(`${n} puts nothing of a token in the boxes`);
  const { budget, ethItem, eth8 } = await payment(c, { last, items, legs, nb, fees, pay, symbols });
  // held to the basket's price the API names: its box price × boxes, 2.5% on top, 3% room (the page's own limit)
  const boxUsd = units(sb.boxUsd, 6, "summary.basket.boxUsd");
  if (boxUsd === 0n) stop("summary.basket.boxUsd is 0");
  // and to your own most a box, when you give it (29 Nov 2026): the box price is otherwise the API's word
  const maxAsked = c.maxBoxUsd ?? r.maxBoxUsd;
  if (maxAsked !== undefined) {
    const maxBox = units(typeof maxAsked === "number" ? String(maxAsked) : maxAsked, 6, "maxBoxUsd");
    if (boxUsd > maxBox) stop(`${n} buys basket ${code} at ${formatUnits(boxUsd, 6)} USDC a box, over the ${formatUnits(maxBox, 6)} you allow`);
    const most = (maxBox * qty * (10_000n + TOTAL_FEE_BPS) * 103n) / 1_000_000n;
    c.maxBox = { maxBox, most };
  }
  const cap = (boxUsd * qty * (10_000n + TOTAL_FEE_BPS) * 103n) / 1_000_000n;
  const ethUsd = ethItem && eth8 ? (ethItem * eth8) / 10n ** 20n : 0n;
  if (budget + ethUsd > cap) stop(`${n} may spend ${formatUnits(budget + ethUsd, 6)} USDC's worth, over 3% above ${qty} × ${formatUnits(boxUsd, 6)} and the fee`);
  if (c.maxBox) c.lines.push(`${n}: ${formatUnits(boxUsd, 6)} USDC a box is within the ${formatUnits(c.maxBox.maxBox, 6)} you allow, so it spends at most ${formatUnits(c.maxBox.most, 6)} USDC's worth`);
  else c.unchecked.push(`a basket's box price: give maxBoxUsd (--max-box-usd) to hold it to your human's most; ${SITE}/basket/${code} shows the price`);
  c.review.push(`${n} buys basket ${code}${sb.name ? ` ("${clean(sb.name, 24)}")` : ""} at ${formatUnits(boxUsd, 6)} USDC a box, each holding ${each.join(" + ")}: the API's word for the basket - check it at ${SITE}/basket/${code}`);
  c.unchecked.push("a basket's mix and design: they come from the API; the basket's page shows the same");
  const to = slotTo === "maker" ? "its maker" : slotTo ?? "nobody";
  c.lines.push(`${n}: buy ${qty} box${qty === 1n ? "" : "es"} of basket ${code} to your wallet, each holding ${each.join(" + ")}, ${fees.fee} bps to the gift box and ${fees.slot} bps app fee to ${to} on top`);
}

/** The two chains as a public client needs them, written here so loading verify.mjs never loads viem/chains (~0.1 s). */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const ETHER = { name: "Ether", symbol: "ETH", decimals: 18 };
const BASE_CHAIN = { id: 8453, name: "Base", nativeCurrency: ETHER, blockTime: 200, rpcUrls: { default: { http: ["https://mainnet.base.org"] } }, contracts: { multicall3: { address: MULTICALL3, blockCreated: 5022 } } };
const ROBINHOOD_CHAIN = { id: 4663, name: "Robinhood Chain", nativeCurrency: ETHER, blockTime: 100, rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } }, contracts: { multicall3: { address: MULTICALL3 } } };
// Ethereum: a bridge's steps there (1.6.0) and .eth names (ENS's universal resolver as viem's own mainnet names it)
const ETHEREUM = { id: 1, name: "Ethereum", nativeCurrency: ETHER, rpcUrls: { default: { http: [] } }, contracts: { multicall3: { address: MULTICALL3 }, ensUniversalResolver: { address: "0xeeeeeeee14d718c2b47d9923deab1335e144eeee" } } };
// BNB Chain: a bridge's steps there (1.6.0)
const BNB_CHAIN = { id: 56, name: "BNB Chain", nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 }, rpcUrls: { default: { http: [] } }, contracts: { multicall3: { address: MULTICALL3 } } };

/** viem public clients: Base's and Robinhood Chain's through BASE_RPC_URL and ROBINHOOD_RPC_URL, else each chain's public
 *  RPC; Ethereum's only with MAINNET_RPC_URL (a bridge from Ethereum, a .eth name) and BNB Chain's only with BNB_RPC_URL (a
 *  bridge from BNB Chain): without one, a bridge leaving that chain stops and a name is left to your own look. */
export function defaultClients() {
  return {
    8453: createPublicClient({ chain: BASE_CHAIN, transport: http(process.env.BASE_RPC_URL) }),
    4663: createPublicClient({ chain: ROBINHOOD_CHAIN, transport: http(process.env.ROBINHOOD_RPC_URL) }),
    ...(process.env.MAINNET_RPC_URL ? { 1: createPublicClient({ chain: ETHEREUM, transport: http(process.env.MAINNET_RPC_URL) }) } : {}),
    ...(process.env.BNB_RPC_URL ? { 56: createPublicClient({ chain: BNB_CHAIN, transport: http(process.env.BNB_RPC_URL) }) } : {}),
  };
}

// ── the command line ─────────────────────────────────────────────────────────────────────────────────────────────
// in a function, not top-level await (29 Nov 2026): Node 22 loads an ES module with require() only when it has none
async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const file = args[0];
  if (!file || file.startsWith("--") || !flag("wallet") || !flag("request")) {
    console.error("usage: node verify.mjs <plan.json | -> --wallet 0xYou --request '<the JSON body you sent>' [--action mystery_open] [--link-key 0x…] [--manager-pays] [--max-box-usd 25] [--offline]");
    process.exit(2);
  }
  let plan;
  let request;
  try {
    plan = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
    request = JSON.parse(flag("request"));
  } catch {
    console.error("the plan and --request must be JSON");
    process.exit(2);
  }
  const r = await verifyPlan(plan, {
    wallet: flag("wallet"), request, action: flag("action"), linkKeyAddress: flag("link-key"), managerPays: args.includes("--manager-pays"), maxBoxUsd: flag("max-box-usd"),
    clients: args.includes("--offline") ? undefined : defaultClients(),
  });
  r.lines.forEach((l) => console.log(l));
  r.review.forEach((l) => console.log(`look yourself: ${l}`));
  r.unchecked.forEach((l) => console.log(`not checked: ${l}`));
  if (!r.ok) {
    console.error(`STOP: ${r.problems.join("; ")}`);
    process.exit(1);
  }
  console.log(`ok: ${plan.steps.length} step(s) on ${CHAIN_NAME[plan.steps[0].chainId]} are the ${plan.action} asked`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
