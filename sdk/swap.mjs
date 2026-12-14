// Swaps, bridges and quotes on your own RPC: step for step the agent API's
// plans (POST /api/agent/v1/tx/swap) and its quote (GET /api/agent/v1/quote), with the
// same fields, refusal codes and checks: the fee to the fee wallet, minimum outs, the Chainlink band or the pool's own
// price (confirm_pool_price), regularWallet for a bridge, balances and a simulation of the whole plan.
//
// Every chain read goes to the clients you pass. Nothing reaches Gifted Stock: what the API reads it reads here at the
// request, from the same public sources (data/swap.mjs holds the fixed lists and rates):
// - Base's tokens: the lens's `allVaults` on your Base client, the site's static stock table and Coinbase's public
//   Tokenized Stocks API for any stock listed since; each stock's pool found and ranked on your client as the API ranks
//   them, for that stock alone; a token's price by what $1 of USDC buys of it now (the API's may be up to 30 s old);
// - Robinhood Chain's: both boxes' stock lists on your Robinhood Chain client, Robinhood's public Stock Token registry
//   and quotes and DexScreener's pair lists, as the API calls them; every v4 pool key read on your client;
// - a bridge's quote from Relay's API, held to the same checks, with Ethereum (ETH, USDC, USDT) and BNB Chain (USDT) too,
//   read on your `ethereum` and `bnb` clients.
// This skill's version alone, as the API since 1 Dec 2026: an older skill named is refused (`skill_too_old`), none named is this one.
import {
  decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodePacked, erc20Abi, getAddress, hashStruct, isAddress, isHex,
  parseAbi, parseAbiParameters, parseEventLogs, slice, toFunctionSelector, toHex, zeroAddress,
} from "viem";
import * as D from "./data/swap.mjs";
import { PINNED } from "../verify.mjs";
import { MULTICALL_BATCH, SDK_VERSION, addressOf, amountOf, bridgeChainOf, cached, checkSkill, clientFor, intOf, noKeys, refuse, refuseBoxSwap, simulateOrSkip, step, units } from "./core.mjs";

const SKILL_LATEST = SDK_VERSION;
const OUTER = new Set(["ethereum", "bnb"]);
const isOuter = (c) => OUTER.has(c);
const DEADLINE_S = 600n;
const BRIDGE_VALID_S = 180n;
const VENUE = { aerodrome: "Aerodrome", aero: "Aero" };
const VENUE_NAME = { 1: "Aero", 2: "Uniswap v3", 4: "Uniswap v4" };
const FIELDS = new Set(["wallet", "from", "to", "amount", "acceptPoolPriceBps", "regularWallet", "skill"]);
const QUOTE_WALLET = "0x000000000000000000000000000000000000dEaD";
const CHAIN_WORD = { base: "Base", robinhood: "Robinhood Chain", ethereum: "Ethereum", bnb: "BNB Chain" };
const where = (chain) => CHAIN_WORD[chain] ?? "Robinhood Chain";
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const isZero = (a) => /^0x0{40}$/i.test(a);

// ── ABIs ──
const lensAbi = parseAbi(["function allVaults() view returns ((address token, string ticker, uint256 balance, bool priceOk, uint256 price, uint256 valueUsdc, bool transferPaused, bool active, bool removed)[] out)"]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"]);
const routerAbi = parseAbi([
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "struct ExactInputParams { bytes path; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; }",
  "function exactInput(ExactInputParams params) payable returns (uint256 amountOut)",
  "function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function refundETH() payable",
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; int24 tickSpacing; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
  "function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
]);
const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; int24 tickSpacing; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const aeroQuoterAbi = parseAbi([
  "function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed)",
  "function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList)",
]);
const quoterViewAbi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; int24 tickSpacing; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const aeroQuoterViewAbi = parseAbi(["function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed)"]);
const factoryAbi = parseAbi(["function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address)"]);
const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, bool unlocked)"]);
const router02Abi = parseAbi([
  "struct ExactInputParams { bytes path; address recipient; uint256 amountIn; uint256 amountOutMinimum; }",
  "function exactInput(ExactInputParams params) payable returns (uint256 amountOut)",
  "function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient) payable",
  "function refundETH() payable",
]);
const router02MulticallAbi = parseAbi(["function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)"]);
const v4QuoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
const uniFactoryAbi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const uniPoolAbi = parseAbi(["function liquidity() view returns (uint128)"]);
const quoterV2Abi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const positionManagerAbi = parseAbi(["function poolKeys(bytes25 poolId) view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)"]);
const universalRouterAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const permit2Abi = parseAbi(["function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)"]);
const permit2ApproveAbi = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)"]);
const rhBoxAbi = parseAbi([
  "function params() view returns ((address usdg,address beacon,address ethUsdFeed,address treasury,address feeWallet,address module,uint16 feeBps,uint16 jackpotBps,bool mintStopped,bool paused,uint64 basePrice,uint64 openFeeUsd,uint16 currentConfigId,uint256 configCount,uint256 nextTokenId,uint256 nextBatchId,uint256 sealedCount,uint256 pendingBatches,uint256 jackpotPot,uint256 price,uint256 jackpotPrize,uint64 minVaultUsd))",
  "function stockCount() view returns (uint256)",
  "function vaultOf(uint8 stockId) view returns (address token,address feed,uint16 weight,bool active,bool removed)",
]);
const symbolAbi = parseAbi(["function symbol() view returns (string)"]);
const depositoryAbi = parseAbi([
  "function depositNative(address depositor, bytes32 id) payable",
  "function depositErc20(address depositor, address token, uint256 amount, bytes32 id)",
]);
if (toFunctionSelector(depositoryAbi[0]) !== "0x49290c1c" || toFunctionSelector(depositoryAbi[1]) !== "0xe8017952") throw new Error("Relay's Depository ABI does not hash to its selectors");

// ── small rules ──
/** A basis-point figure as a percent a human reads: two places under 1% (5 -> "0.05%"), one above, as the API's. */
const pctOf = (bps) => (bps === 0 ? "under 0.01%" : bps < 100 ? `${(bps / 100).toFixed(2)}%` : `${(bps / 100).toFixed(1)}%`);
/** A price question with the figure to send as its own field (`e.acceptPoolPriceBps`), as the API's answer carries it. */
const asking = (e, details) => Object.assign(e, details);
const feePct = (bps) => `${bps / 100}%`;
const amt = (n, t) => `${units(n, t.decimals)} ${t.symbol}`;
const lessFee = (n, bps) => n - (n * BigInt(bps)) / 10_000n;
const underBps = (got, fair) => (fair > 0n ? Number(((fair - got) * 10_000n) / fair) : null);
const shortBps = (quoted, fair) => (fair > quoted && fair > 0n ? Number(((fair - quoted) * 10_000n) / fair) : 0);
const inBand = (quoted, reference) => reference > 0n && quoted * 10_000n >= reference * BigInt(10_000 - D.PRICE_BAND_BPS);
const floorOf = (quoted) => (quoted * BigInt(10_000 - D.SLIPPAGE_BPS)) / 10_000n;
const unitsFor = (usdc, price8) => (price8 === 0n ? 0n : (usdc * 10n ** 10n) / price8);
const valueOf = (u, price8) => (u * price8) / 10n ** 10n;
const routerOf = (venue) => (venue === "aero" ? D.AERO_ROUTER : D.SELL_ROUTER);
const factoryOf = (venue) => (venue === "aero" ? D.AERO_FACTORY : D.SELL_FACTORY);
const spacingsOf = (venue) => (venue === "aero" ? D.AERO_TICK_SPACINGS : D.TICK_SPACINGS);

function poolPrice8(sqrtPriceX96, stock) {
  if (sqrtPriceX96 === 0n) return 0n;
  const q192 = 1n << 192n;
  const ratio = sqrtPriceX96 * sqrtPriceX96;
  return D.USDC.toLowerCase() < stock.toLowerCase() ? (10n ** 10n * q192) / ratio : (ratio * 10n ** 10n) / q192;
}

function slipstreamPath(tokens, tickSpacings) {
  const types = [];
  const values = [];
  tokens.forEach((t, i) => {
    types.push("address");
    values.push(t);
    if (i < tickSpacings.length) {
      types.push("int24");
      values.push(tickSpacings[i]);
    }
  });
  return encodePacked(types, values);
}

function pathSwapCalls(o) {
  return [
    encodeFunctionData({ abi: routerAbi, functionName: "exactInput", args: [{ path: o.path, recipient: o.router, deadline: o.deadline, amountIn: o.amountIn, amountOutMinimum: o.minOut }] }),
    o.ethOut
      ? encodeFunctionData({ abi: routerAbi, functionName: "unwrapWETH9WithFee", args: [o.minOut, o.user, BigInt(o.feeBps), D.FEE_TO] })
      : encodeFunctionData({ abi: routerAbi, functionName: "sweepTokenWithFee", args: [o.outToken, o.minOut, o.user, BigInt(o.feeBps), D.FEE_TO] }),
  ];
}
const sellCalls = (token, tickSpacing, amount, minOut, seller, deadline, router) => [
  encodeFunctionData({ abi: routerAbi, functionName: "exactInputSingle", args: [{ tokenIn: token, tokenOut: D.USDC, tickSpacing, recipient: router, deadline, amountIn: amount, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }] }),
  encodeFunctionData({ abi: routerAbi, functionName: "sweepTokenWithFee", args: [D.USDC, minOut, seller, BigInt(D.STOCK_FEE_BPS), D.FEE_TO] }),
];
const buyCalls = (token, tickSpacing, amountIn, minOut, buyer, deadline, router) => [
  encodeFunctionData({ abi: routerAbi, functionName: "exactInputSingle", args: [{ tokenIn: D.USDC, tokenOut: token, tickSpacing, recipient: router, deadline, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }] }),
  encodeFunctionData({ abi: routerAbi, functionName: "sweepTokenWithFee", args: [token, minOut, buyer, BigInt(D.STOCK_FEE_BPS), D.FEE_TO] }),
];

/** A quote of `amountIn` through one Base pool: Aerodrome's by tick spacing, Aero's by address. */
async function quote(pub, tokenIn, tokenOut, amountIn, at) {
  if (at.venue === "aero") {
    if (!at.pool) throw new Error("no market for that right now.");
    const { result } = await pub.simulateContract({ address: D.AERO_QUOTER, abi: aeroQuoterAbi, functionName: "quoteExactInputSingleV3", args: [at.pool, tokenIn, amountIn, 0n] });
    return result[0];
  }
  const { result } = await pub.simulateContract({ address: D.SELL_QUOTER, abi: quoterAbi, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn, tickSpacing: at.tickSpacing, sqrtPriceLimitX96: 0n }] });
  return result[0];
}
async function bestQuote(pub, pool, tokenIn, tokenOut, amountIn) {
  const main = { venue: pool.venue ?? "aerodrome", pool: pool.pool, tickSpacing: pool.tickSpacing };
  if (!pool.alt) return { quoted: await quote(pub, tokenIn, tokenOut, amountIn, main), at: main };
  const [a, b] = await Promise.all([quote(pub, tokenIn, tokenOut, amountIn, main).catch(() => 0n), quote(pub, tokenIn, tokenOut, amountIn, pool.alt).catch(() => 0n)]);
  if (a === 0n && b === 0n) return { quoted: await quote(pub, tokenIn, tokenOut, amountIn, main), at: main };
  return b > a ? { quoted: b, at: pool.alt } : { quoted: a, at: main };
}

const poolListAbi = parseAbi(["function poolListed(uint8 venue, address tokenA, address tokenB, uint24 param) view returns (bool)"]);
/** Gift router v3's exchange numbers (GiftedStockGiftsRouterV3.sol), as verify.mjs asks poolListed about them. */
const LIST_VENUE = { aerodrome: 0, aero: 1 };

/**
 * A stock with no Chainlink feed: only its pools on gift router v3's lists, the router verify.mjs holds such a swap to
 * (AGT-05, 14 Dec 2026), as the API's listedPools: a plan through any other pool would be stopped by verify.mjs after
 * your human said yes to its price, so it is refused here first, in words.
 */
async function listedPools(pub, stock) {
  const p = stock.pool;
  const at = [{ venue: p.venue ?? "aerodrome", pool: p.pool, tickSpacing: p.tickSpacing }, ...(p.alt ? [p.alt] : [])];
  const listed = await Promise.all(at.map((x) => pub.readContract({
    address: PINNED[8453].giftRouter, abi: poolListAbi, functionName: "poolListed", args: [LIST_VENUE[x.venue], D.USDC, stock.address, x.tickSpacing],
  })));
  const kept = at.filter((_, i) => listed[i]);
  if (!kept.length) {
    throw refuse("pool_not_listed", `${stock.symbol} can't be swapped here: its pool on Base is too thin to price it safely, so it is not on Gifted Stock's list of pools. nothing to sign: try again once it has a deeper pool`, 409);
  }
  const [first, second] = kept;
  return { ...p, venue: first.venue, pool: first.pool, tickSpacing: first.tickSpacing, alt: second };
}

/** Regular US equity hours, 9:30 to 16:00 in New York, Monday to Friday. */
function usMarketOpen(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}
const bandBps = () => (usMarketOpen() ? D.RH_BAND_OPEN_BPS : D.RH_BAND_CLOSED_BPS);

/**
 * The US market's state in the API's own words (29 Nov 2026): open or closed now and the next open or close, found by the
 * quarter hour, at most a week ahead; a weekend (Friday's close to Monday's open) told apart from a weeknight.
 */
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hour12: false });
const NY_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function nyParts(at) {
  const p = Object.fromEntries(NY.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: NY_DAYS.indexOf(p.weekday), minute: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
export function usMarket(now = new Date()) {
  const OPEN = 9 * 60 + 30;
  const CLOSE = 16 * 60;
  const isOpen = (at) => {
    const { day, minute } = nyParts(at);
    return day >= 1 && day <= 5 && minute >= OPEN && minute < CLOSE;
  };
  const open = isOpen(now);
  const { day: d, minute: m } = nyParts(now);
  const weekend = !open && (d === 6 || d === 0 || (d === 5 && m >= CLOSE) || (d === 1 && m < OPEN));
  let t = new Date(Math.ceil(now.getTime() / 900_000) * 900_000);
  for (let i = 0; i < 7 * 96 && isOpen(t) === open; i++) t = new Date(t.getTime() + 900_000);
  const when = t.toISOString().replace(":00.000Z", " UTC").replace("T", " ");
  const day = NY_DAYS[t.getUTCDay()];
  return {
    open,
    weekend,
    nextChange: t.toISOString(),
    words: open
      ? `the US stock market is open until ${day} ${when.slice(11)}`
      : weekend
        ? `the US stock market is closed for the weekend until ${day} ${when.slice(11)}: stocks still trade onchain, their prices rest until the open`
        : `US regular hours are over until ${day} ${when.slice(11)}: prices follow overnight trading until then`,
  };
}
const inRhBand = (quoted, fair, band) => fair > 0n && quoted * 10_000n >= fair * BigInt(10_000 - band);
const overRhBand = (quoted, fair) => fair > 0n && quoted * 10_000n > fair * BigInt(10_000 + D.RH_OVER_BPS);

async function rhFeedPrices(pub, feeds) {
  const rounds = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: feeds.map((address) => ({ address, abi: feedAbi, functionName: "latestRoundData" })) });
  const now = Date.now() / 1000;
  return rounds.map((r) => (r.status !== "success" || r.result[1] <= 0n ? { price8: 0n, ageS: Infinity } : { price8: r.result[1], ageS: Math.max(0, now - Number(r.result[3])) }));
}
function arrivedIn(logs, token, to) {
  let net = 0n;
  for (const l of parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs })) {
    if (!same(l.address, token)) continue;
    if (same(l.args.to, to)) net += l.args.value;
    if (same(l.args.from, to)) net -= l.args.value;
  }
  return net > 0n ? net : 0n;
}

/** What `fetch` of a public service answers, as JSON; null when it does not. */
async function getJson(url, ms = 8_000, init) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
    if (!r.ok) return { ok: false, status: r.status, body: await r.json().catch(() => ({})) };
    return { ok: true, status: r.status, body: await r.json() };
  } catch {
    return null;
  }
}

// ── tokens ──────────────────────────────────────────────────────────────────────────────

const CASH_NAME = { USDC: "USD Coin", USDG: "Global Dollar", USDT: "Tether USD", ETH: "Ether" };
const isEthB = (b) => b.address === D.ZERO;
const money = (chain) => D.BRIDGE_TOKENS.filter((b) => b.chain === chain).map((b) => ({
  chain, kind: "money", symbol: b.symbol, name: CASH_NAME[b.symbol], address: isEthB(b) ? D.NATIVE : b.address, decimals: b.decimals,
  priceFrom: isEthB(b) ? "chainlink" : "dollar", inBoxes: false, priceOk: true, bridge: b,
}));
const coins = (chain) => (chain === "base" ? D.SWAP_COINS.map((c) => ({ chain, kind: "token", symbol: c.symbol, name: c.name, address: c.address, decimals: c.decimals, priceFrom: "pool", inBoxes: false, priceOk: true })) : []);
const indexBy = (token, feed) => D.BANKR_INDEXES.find((x) => same(x.token, token) || (!!feed && !isZero(x.adapter) && same(x.adapter, feed)));
const rhIndexOf = (token, feed) => D.BANKR_INDEXES.find((x) => x.chain === "robinhood" && (same(x.token, token) || (!!feed && !isZero(x.adapter) && same(x.adapter, feed))));
const tokenRef = (t) => ({ chain: t.chain, token: t.symbol, address: t.address === D.NATIVE ? null : t.address });
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function refuseIndex(raw) {
  if (typeof raw !== "string") return;
  const ix = ADDRESS.test(raw) ? indexBy(raw) : D.BANKR_INDEXES.find((x) => x.symbol.toLowerCase() === raw.toLowerCase());
  if (ix) throw refuse("bankr_only", `${ix.symbol} trades on Bankr only, not here: ${ix.bankr}`);
}

const unavailable = (what) => refuse("unavailable", `${what} could not be read right now (your RPC); try again shortly`, 503);
/** Read once a request: `key` -> the promise of `make()`. */
const once = (ctx, key, make) => {
  if (!ctx.memo.has(key)) ctx.memo.set(key, make());
  return ctx.memo.get(key);
};

/** Base's box stocks: the lens's list and the stocks only the new boxes list (BASE_EXTRA_STOCKS). */
function baseBoxStocks(ctx) {
  return once(ctx, "base:box", async () => {
    const pub = clientFor(ctx.clients, "base");
    const [list, extra] = await Promise.all([
      pub.readContract({ address: D.LENS, abi: lensAbi, functionName: "allVaults" }).catch(() => {
        throw unavailable("Base's box stocks");
      }),
      pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: D.BASE_EXTRA_STOCKS.map((s) => ({ address: s.feed, abi: feedAbi, functionName: "latestRoundData" })) }).catch(() => D.BASE_EXTRA_STOCKS.map(() => ({ status: "failure" }))),
    ]);
    const rows = list.map((v) => ({ ticker: v.ticker, token: getAddress(v.token), transferPaused: v.transferPaused, removed: v.removed, priceOk: v.priceOk, price: v.price }));
    // the Chainlink price of each box stock for the band (lens and extra feeds, any age)
    const prices = new Map(rows.map((r) => [r.token.toLowerCase(), r.price]));
    // what a pool is held to when it is ranked (listed, priced)
    const feeds = new Map(rows.filter((r) => !r.removed && r.price > 0n).map((r) => [r.token.toLowerCase(), r.price]));
    const now = Date.now() / 1000;
    D.BASE_EXTRA_STOCKS.forEach((s, k) => {
      const a = extra[k];
      const answer = a?.status === "success" ? a.result[1] : 0n;
      const at = a?.status === "success" ? Number(a.result[3]) : 0;
      if (answer > 0n) {
        prices.set(s.token.toLowerCase(), answer);
        feeds.set(s.token.toLowerCase(), answer);
      }
      if (rows.some((r) => same(r.token, s.token))) return;
      const priceOk = answer > 0n && now - at <= 5 * 86_400;
      rows.push({ ticker: s.ticker, token: getAddress(s.token), transferPaused: false, removed: false, priceOk, price: priceOk ? answer : 0n });
    });
    return { rows, prices, feeds };
  });
}

/** Coinbase's stocks listed since the static table: fetched only when a name is not found before. */
const B20 = /^0xb20{20}[0-9a-f]{18}$/i;
const TICKER = /^[A-Z0-9]{1,8}c$/;
const LEGAL_SUFFIX = /,?\s+(Inc\.?|Incorporated|Corporation|Corp\.?|Co\.?|Company|Holdings|Group|Ltd\.?|plc)$/i;
const stockSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const LIST_TTL_MS = 30 * 60_000;
const POOLS_TTL_MS = 10 * 60_000;
function catalogAdded(ctx) {
  // Coinbase's list, kept 30 minutes in memory (a failed fetch only a minute)
  return once(ctx, "base:catalog", () => cached("coinbase:stocks", LIST_TTL_MS, readCatalog, { ok: (v) => v.answered }).then((v) => v.added));
}
// the last list read whole: a read that stops part way keeps it (29 Nov 2026: a partial list replaced it, and a stock on a
// page never read was "not listed")
let wholeCatalog = null;
async function readCatalog() {
  const listed = [];
  let whole = false;
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const got = await getJson(pageToken ? `${D.COINBASE_STOCKS_API}?page_token=${encodeURIComponent(pageToken)}` : D.COINBASE_STOCKS_API, 8_000);
    if (!got?.ok) break;
    listed.push(...(got.body.tokens ?? []));
    const next = typeof got.body.next_page_token === "string" ? got.body.next_page_token : "";
    if (!next || next === pageToken || !(got.body.tokens ?? []).length) {
      whole = true;
      break;
    }
    pageToken = next;
  }
  if (!whole) return wholeCatalog ?? { added: [], answered: false, all: [] };
  const added = [];
  // every listing, issued or not: what a stock that can't trade here is said to be
  const all = [];
  for (const t of listed) {
    const tk = typeof t.contract_address === "string" ? t.contract_address : "";
    const sy = typeof t.symbol === "string" ? t.symbol : "";
    const nm = typeof t.name === "string" ? t.name.slice(0, 80).trim() : "";
    const supply = Number(t.total_supply);
    if (B20.test(tk) && TICKER.test(sy) && nm) all.push({ ticker: sy, name: nm, token: getAddress(tk), issued: Number.isFinite(supply) && supply > 0 });
  }
  for (const t of listed) {
    const token = typeof t.contract_address === "string" ? t.contract_address : "";
    const ticker = typeof t.symbol === "string" ? t.symbol : "";
    let name = typeof t.name === "string" ? t.name.slice(0, 80).trim() : "";
    if (!B20.test(token) || !TICKER.test(ticker) || !name || D.STOCK_PAGES.some((s) => same(s.token, token))) continue;
    while (LEGAL_SUFFIX.test(name)) name = name.replace(LEGAL_SUFFIX, "");
    const slug = stockSlug(name || ticker);
    if (D.STOCK_PAGES.some((s) => s.slug === slug || s.ticker === ticker) || added.some((s) => s.slug === slug)) continue;
    added.push({ ticker, token: getAddress(token), slug });
  }
  wholeCatalog = { added, answered: true, all };
  return wholeCatalog;
}
/** Coinbase's whole list (issued or not), kept with the newer listings above; null when it can't be read. */
function catalogAll(ctx) {
  return once(ctx, "base:catalog:all", () => cached("coinbase:stocks", LIST_TTL_MS, readCatalog, { ok: (v) => v.answered }).then((v) => (v.answered ? v.all ?? [] : null)));
}
/** Why a Base stock Coinbase lists can't trade here now, in the API's words. */
const listedWhy = (l) => l.issued
  ? `${l.ticker} (${l.name}) is a tokenized stock Coinbase issued on Base, but there is no pool to trade it here right now.`
  : `${l.ticker} (${l.name}) is listed by Coinbase, but none has been issued on Base yet: there is nothing to trade.`;

// ── a Base stock's pool, ranked as the API ranks every stock's, for this one ──
const PROBE_USDC = 100_000_000n;
const THIN_BPS = 100;
const DEPTH_BPS = 100n;
const DEPTH_PROBE_USDC = 1_000_000_000_000_000n;
const offBps = (price, ref) => ((price > ref ? price - ref : ref - price) * 10_000n) / ref;
const quoteCall = (c, tokenIn, tokenOut, amountIn, limit = 0n) =>
  c.venue === "aero"
    ? { address: D.AERO_QUOTER, abi: aeroQuoterViewAbi, functionName: "quoteExactInputSingleV3", args: [c.pool, tokenIn, amountIn, limit] }
    : { address: D.SELL_QUOTER, abi: quoterViewAbi, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn, tickSpacing: c.ts, sqrtPriceLimitX96: limit }] };
const quoted = (r) => (r.status === "success" && Array.isArray(r.result) ? r.result[0] : 0n);
function isqrt(n) {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) >> 1n;
  while (y < x) {
    x = y;
    y = (x + n / x) >> 1n;
  }
  return x;
}
const sqrtMoved = (sqrtPriceX96, token, num) => {
  const sq = sqrtPriceX96 * sqrtPriceX96;
  return isqrt(token.toLowerCase() < D.USDC.toLowerCase() ? (sq * num) / 10_000n : (sq * 10_000n) / num);
};

function poolOf(ctx, token, feed, ticker) {
  return once(ctx, `base:pool:${token.toLowerCase()}`, async () => {
    const pub = clientFor(ctx.clients, "base");
    const pairs = ["aerodrome", "aero"].flatMap((venue) => spacingsOf(venue).map((ts) => ({ token, ts, venue })));
    const found = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: pairs.map((p) => ({ address: factoryOf(p.venue), abi: factoryAbi, functionName: "getPool", args: [p.token, D.USDC, p.ts] })) });
    const cands = pairs.map((p, i) => ({ ...p, pool: found[i].status === "success" ? found[i].result : null })).filter((c) => c.pool && !isZero(c.pool));
    if (!cands.length) return null;
    const bought = (await pub.multicall({ allowFailure: true, batchSize: 4_096, contracts: cands.map((c) => quoteCall(c, D.USDC, c.token, PROBE_USDC)) })).map(quoted);
    const [sold, slots] = await Promise.all([
      pub.multicall({ allowFailure: true, batchSize: 4_096, contracts: cands.map((c, i) => quoteCall(c, c.token, D.USDC, bought[i] > 0n ? bought[i] : 1n)) }).then((r) => r.map(quoted)),
      pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: cands.map((c) => ({ address: c.pool, abi: poolAbi, functionName: "slot0" })) }),
    ]);
    const backs = cands.map((_, i) => (bought[i] > 0n ? sold[i] : 0n));
    const sqrts = cands.map((_, i) => (slots[i].status === "success" ? slots[i].result[0] : 0n));
    const prices = cands.map((c, i) => poolPrice8(sqrts[i], c.token));
    const ids = cands.map((_, i) => i).filter((i) => backs[i] > 0n && prices[i] > 0n);
    // a stock with no feed whose pools disagree past POOL_MAX_BPS: each one's depth near its price tells its market
    const dropped = new Set();
    let ref = feed ?? null;
    if (ref === null && ids.length >= 2) {
      const ps = ids.map((i) => prices[i]);
      const lo = ps.reduce((a, b) => (b < a ? b : a));
      const hi = ps.reduce((a, b) => (b > a ? b : a));
      if (offBps(hi, lo) > BigInt(D.POOL_MAX_BPS)) {
        const [bids, asks] = await Promise.all([
          pub.multicall({ allowFailure: true, batchSize: 1_024, contracts: ids.map((i) => quoteCall(cands[i], token, D.USDC, unitsFor(DEPTH_PROBE_USDC, prices[i]), sqrtMoved(sqrts[i], token, 10_000n - DEPTH_BPS))) }),
          pub.multicall({ allowFailure: true, batchSize: 1_024, contracts: ids.map((i) => quoteCall(cands[i], D.USDC, token, DEPTH_PROBE_USDC, sqrtMoved(sqrts[i], token, 10_000n + DEPTH_BPS))) }),
        ]);
        const depth = new Map(ids.map((i, k) => {
          const bid = quoted(bids[k]);
          const ask = valueOf(quoted(asks[k]), prices[i]);
          return [i, bid < ask ? bid : ask];
        }));
        const d = (i) => depth.get(i);
        const lead = ids.reduce((a, b) => (d(b) > d(a) || (d(b) === d(a) && backs[b] > backs[a]) ? b : a));
        if (d(lead) < PROBE_USDC) ids.forEach((i) => dropped.add(i));
        else ref = prices[lead];
      }
    }
    if (ref !== null) for (const i of ids) if (offBps(prices[i], ref) > BigInt(D.POOL_MAX_BPS)) dropped.add(i);
    const best = { aerodrome: null, aero: null };
    cands.forEach((c, i) => {
      if (dropped.has(i) || backs[i] <= 0n) return;
      if (backs[i] > (best[c.venue]?.q ?? 0n)) best[c.venue] = { pool: { token, pool: getAddress(c.pool), tickSpacing: c.ts, ticker, venue: c.venue }, q: backs[i], bought: bought[i], price8: prices[i] };
    });
    const finish = (b) => {
      if (!b) return null;
      if (b.price8 === 0n) return b;
      const atPrice = unitsFor(PROBE_USDC, b.price8);
      const buyImpactBps = atPrice > 0n && b.bought < atPrice ? Number(((atPrice - b.bought) * 10_000n) / atPrice) : 0;
      if (buyImpactBps > D.POOL_MAX_BPS) return null;
      return { ...b, pool: { ...b.pool, price8: b.price8.toString(), buyImpactBps, thin: buyImpactBps > THIN_BPS } };
    };
    const a = finish(best.aerodrome);
    const b = finish(best.aero);
    const [main, other] = !a ? [b, null] : !b ? [a, null] : b.q > a.q ? [b, a] : [a, b];
    if (!main) return null;
    return other ? { ...main.pool, alt: { venue: other.pool.venue, pool: other.pool.pool, tickSpacing: other.pool.tickSpacing } } : main.pool;
  });
}

/** Robinhood Chain's box stocks: both boxes' lists, each token's symbol and its feed's last answer. */
function rhBoxStocks(ctx) {
  return once(ctx, "rh:box", async () => {
    const pub = clientFor(ctx.clients, "robinhood");
    try {
      const sides = await Promise.all([D.RH_BOXES.normal, D.RH_BOXES.premium].map(async (box) => {
        const count = await pub.readContract({ address: box, abi: rhBoxAbi, functionName: "stockCount" });
        const vaults = await pub.multicall({ allowFailure: false, batchSize: MULTICALL_BATCH, contracts: Array.from({ length: Number(count) }, (_, i) => ({ address: box, abi: rhBoxAbi, functionName: "vaultOf", args: [i] })) });
        return vaults.map((v, id) => ({ id, token: getAddress(v[0]), feed: getAddress(v[1]), removed: v[4] })).filter((v) => !v.removed);
      }));
      const seen = new Set();
      const listed = [];
      for (const v of sides.flat()) {
        if (seen.has(v.token.toLowerCase())) continue;
        seen.add(v.token.toLowerCase());
        listed.push(v);
      }
      const [symbols, rounds] = await Promise.all([
        pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: listed.map((v) => ({ address: v.token, abi: symbolAbi, functionName: "symbol" })) }),
        pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: listed.map((v) => ({ address: v.feed, abi: feedAbi, functionName: "latestRoundData" })) }),
      ]);
      const boxed = new Set(sides.flat().map((v) => v.token.toLowerCase()));
      const rows = listed.map((v, i) => ({ ...v, symbol: symbols[i].status === "success" ? String(symbols[i].result) : `stock ${v.id}`, updatedAt: rounds[i].status === "success" ? Number(rounds[i].result[3]) : 0 }));
      return { rows, boxed };
    } catch (e) {
      if (e?.code === "no_client") throw e;
      throw unavailable("Robinhood Chain's box stocks");
    }
  });
}

/** Robinhood's Stock Token registry: fetched only when a name is not a box stock. */
function rhRegistry(ctx) {
  // kept 30 minutes in memory; an empty or failed answer only a minute
  return once(ctx, "rh:registry", () => cached("rh:registry", LIST_TTL_MS, readRhRegistry, { ok: (v) => v.length > 0 }));
}
async function readRhRegistry() {
  const got = await getJson(D.RH_REGISTRY, 8_000);
  if (!got?.ok || !Array.isArray(got.body?.assets)) return [];
  return got.body.assets.flatMap((a) => {
    const dep = a.deployments?.find((d) => d.chainId === 4663);
    if (!dep || a.status !== "ASSET_STATUS_ACTIVE" || typeof dep.contractAddress !== "string" || !isAddress(dep.contractAddress)) return [];
    return [{ symbol: String(a.tokenSymbol), token: dep.contractAddress }];
  });
}
/** A token's DexScreener pairs (pool ids and depth), kept 10 minutes in memory; a failed fetch only a minute. */
const dexPairs = (token) =>
  cached(`dex:${token.toLowerCase()}`, POOLS_TTL_MS, () => getJson(`${D.DEX_RH}/${token.toLowerCase()}`, 8_000).then((r) => (r?.ok && Array.isArray(r.body) ? r.body : null)), { ok: (v) => v !== null });
/** A stock token's Uniswap liquidity against USDG, WETH or ETH, in dollars. */
async function rhDepth(token) {
  const pairs = await dexPairs(token);
  if (!pairs) return 0;
  const m = new Set([D.RH_USDG.toLowerCase(), D.RH_WETH.toLowerCase(), D.ZERO]);
  const t = token.toLowerCase();
  return pairs
    .filter((p) => p.dexId === "uniswap" && (p.labels ?? []).some((l) => l === "v3" || l === "v4"))
    .filter((p) => m.has(((p.baseToken?.address?.toLowerCase() === t ? p.quoteToken?.address : p.baseToken?.address) ?? "").toLowerCase()))
    .reduce((s, p) => s + (Number.isFinite(Number(p.liquidity?.usd)) ? Number(p.liquidity?.usd) : 0), 0);
}

/**
 * The token `raw` names on its chain: "ETH", the chain's dollar, a ticker (any case;
 * on Base "NVDA" finds "NVDAc") or an address. Only what a name needs is read: money and Base's tokens are known here,
 * a stock's list is read on your client, and a stock's pool only for the stock named.
 */
async function findToken(ctx, chain, raw, field) {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 64 || !/^[\w.$-]+$/.test(raw)) {
    throw refuse("bad_token", `${field}.token must be "ETH", the chain's dollar, a ticker or a token address`);
  }
  refuseIndex(raw);
  const s = raw.toLowerCase();
  const byAddress = ADDRESS.test(raw);
  const blocked = new Map();
  const block = (symbol, token, why) => {
    blocked.set(symbol.toLowerCase(), why);
    blocked.set(token.toLowerCase(), why);
  };
  const known = [...money(chain)];
  if (chain === "base") known.push(...coins(chain));
  const exact = (t) => (byAddress ? same(t.address, raw) : t.symbol.toLowerCase() === s);
  const hit = known.find(exact);
  if (hit) return hit;
  const tail = async (why) => {
    // $BOX (1.8.0): the Swap tab's alone; after the lists, so a stock listed as BOXc still wins (as the API)
    refuseBoxSwap(raw);
    let w = why ?? blocked.get(s) ?? (chain === "base" ? blocked.get(`${s}c`) : undefined);
    // on Base, a stock Coinbase lists is said for what it is; one it doesn't list at all is no tokenized stock on Base
    if (chain === "base") {
      const read = await catalogAll(ctx).catch(() => null);
      // a ticker Coinbase's list could not be read for is not unknown: the list is out of reach (29 Nov 2026)
      if (read === null && !w && !byAddress && /^[a-z0-9]{1,8}c?$/i.test(raw)) throw refuse("unavailable", "Coinbase's list of tokenized stocks could not be read right now; try again shortly", 503);
      const all = read ?? [];
      const l = all.find((x) => (byAddress ? same(x.token, raw) : x.ticker.toLowerCase() === s || x.ticker.toLowerCase() === `${s}c`));
      if (l) w = listedWhy(l);
      else if (all.length && w && /^no market for /.test(w)) w = `${raw} is no longer listed by Coinbase on Base: there is nothing to trade.`;
      else if (all.length && !w && !byAddress && /^[a-z0-9]{1,8}c?$/i.test(raw)) {
        throw refuse("unknown_token", `${field}.token "${raw}" is not a tokenized stock Coinbase lists on Base, so it can't be traded here. The company may have a stock token on Robinhood Chain: ask with chain "robinhood". GET /api/agent/v1/tokens?chain=base&skill=${SKILL_LATEST} lists what trades on Base`);
      }
    }
    if (w) throw refuse("no_market", w);
    const dollar = chain === "base" ? "USDC" : "USDG";
    throw refuse("unknown_token", `${field}.token "${raw}" is not traded here on ${where(chain)} (its dollar is ${dollar}); GET /api/agent/v1/tokens?chain=${chain}&skill=${SKILL_LATEST} lists what is`);
  };

  if (chain === "base") {
    const { rows, prices, feeds } = await baseBoxStocks(ctx);
    // a box stock: traded with a pool and its transfers open, at its Chainlink feed; else blocked by name
    const boxStock = async (r) => {
      if (indexBy(r.token)) return null;
      const pool = await poolOf(ctx, r.token, feeds.get(r.token.toLowerCase()), r.ticker);
      if (!pool) return { blocked: `no market for ${r.ticker} right now.` };
      if (r.transferPaused) return { blocked: `${r.ticker}'s transfers are paused right now.` };
      return { token: { chain, kind: "stock", symbol: r.ticker, address: r.token, decimals: 8, priceFrom: "chainlink", inBoxes: !r.removed, pool, priceOk: r.priceOk, price8: prices.get(r.token.toLowerCase()) ?? 0n } };
    };
    // every other Coinbase stock with a pool and a price, priced by it
    const boxed = new Set(rows.map((r) => r.token.toLowerCase()));
    const otherStock = async (p) => {
      if (boxed.has(p.token.toLowerCase())) return null;
      const pool = await poolOf(ctx, p.token, undefined, p.ticker);
      if (!pool?.price8 || !p.ticker) return null;
      // the address as the site's table writes it, as the API names it
      return { token: { chain, kind: "stock", symbol: p.ticker, address: p.token, decimals: 8, priceFrom: "pool", inBoxes: false, pool, priceOk: true } };
    };
    const tryList = async (list, match, as) => {
      for (const x of list.filter(match)) {
        const got = await as(x);
        if (got?.token) return got.token;
        if (got?.blocked) block(x.ticker, x.token, got.blocked);
      }
      return null;
    };
    const bySym = (sym) => (x) => (byAddress ? same(x.token, raw) : x.ticker.toLowerCase() === sym);
    // exact first over every stock, then "NVDA" as "NVDAc"; Coinbase's newer listings only when the static ones miss
    const pages = D.STOCK_PAGES;
    let t = (await tryList(rows, bySym(s), boxStock)) ?? (await tryList(pages, bySym(s), otherStock));
    if (t) return t;
    // a newer listing's ticker always ends in "c", so a name that does not can only be one as "NVDA" is "NVDAc"
    if (byAddress) t = B20.test(raw) ? await tryList(await catalogAdded(ctx), bySym(s), otherStock) : null;
    else {
      t = (s.endsWith("c") ? await tryList(await catalogAdded(ctx), bySym(s), otherStock) : null)
        ?? (await tryList(rows, bySym(`${s}c`), boxStock)) ?? (await tryList(pages, bySym(`${s}c`), otherStock))
        ?? (await tryList(await catalogAdded(ctx), bySym(`${s}c`), otherStock));
    }
    if (t) return t;
    return await tail();
  }

  const { rows, boxed } = await rhBoxStocks(ctx);
  const now = Date.now() / 1000;
  for (const r of rows) {
    if (rhIndexOf(r.token, r.feed)) continue;
    if (!(byAddress ? same(r.token, raw) : r.symbol.toLowerCase() === s)) continue;
    return { chain, kind: "stock", symbol: r.symbol, address: r.token, decimals: 18, priceFrom: "chainlink", inBoxes: true, feed: r.feed, priceOk: now - r.updatedAt <= D.RH_FEED_FRESH_S };
  }
  // a stock token outside the boxes, with RH_MIN_POOL_USD of Uniswap liquidity, at Robinhood's own quote at the press
  const registry = await rhRegistry(ctx);
  // a ticker Robinhood's registry could not be read for is not unknown: the registry is out of reach (29 Nov 2026)
  if (!registry.length && !byAddress && /^[a-z0-9.]{1,10}$/i.test(raw)) throw refuse("unavailable", "Robinhood's stock token registry could not be read right now; try again shortly", 503);
  for (const l of registry) {
    if (boxed.has(l.token.toLowerCase())) continue;
    if (!(byAddress ? same(l.token, raw) : l.symbol.toLowerCase() === s)) continue;
    if ((await rhDepth(l.token)) < D.RH_MIN_POOL_USD) continue;
    return { chain, kind: "stock", symbol: l.symbol, address: l.token, decimals: 18, priceFrom: "robinhood", inBoxes: false, priceOk: true };
  }
  return tail();
}

// ── the plan ─────────────────────────────────────────────────────────────────────

/** A side: its chain - Base or Robinhood Chain, or "ethereum" or "bnb" (a bridge's side only) - and its token. */
function sideOf(v, field) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw refuse("bad_side", `${field} must be an object: { chain, token }`);
  for (const k of Object.keys(v)) if (k !== "chain" && k !== "token") throw refuse("unknown_field", `${field}.${k.slice(0, 40)} is not a field here`);
  return { chain: bridgeChainOf(v.chain, `${field}.chain`), token: v.token };
}
const outerMoney = (chain) => D.BRIDGE_TOKENS.filter((b) => b.chain === chain).map((b) => b.symbol);
const orList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}` : xs[0]);
/** The money `raw` names on Ethereum or BNB Chain: ETH, USDC or USDT on Ethereum, USDT on BNB Chain. */
function outerToken(chain, raw, field) {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 64 || !/^[\w.$-]+$/.test(raw)) {
    throw refuse("bad_token", `${field}.token must be ${orList(outerMoney(chain).map((x) => `"${x}"`))} on ${where(chain)} or its address`);
  }
  const s = raw.toLowerCase();
  const hit = D.BRIDGE_TOKENS.find((b) => b.chain === chain && (b.symbol.toLowerCase() === s || (isEthB(b) ? s === D.NATIVE.toLowerCase() || s === D.ZERO : b.address.toLowerCase() === s)));
  if (!hit) {
    throw refuse("unknown_token", `${field}.token "${raw.slice(0, 64)}" does not bridge on ${where(chain)}: only ${orList(outerMoney(chain))} there, with Base (USDC, ETH) or Robinhood Chain (USDG, ETH). Nothing else trades on ${where(chain)} here`);
  }
  return { chain, kind: "money", symbol: hit.symbol, name: CASH_NAME[hit.symbol], address: isEthB(hit) ? D.NATIVE : hit.address, decimals: hit.decimals, priceFrom: isEthB(hit) ? "chainlink" : "dollar", inBoxes: false, priceOk: true, bridge: hit };
}
const short = (t, have, need) => refuse("insufficient_balance", `not enough ${t.symbol} on ${where(t.chain)}: the wallet has ${units(have, t.decimals)} and this needs ${units(need, t.decimals)}`);
const allowanceOf = (pub, token, owner, spender) => pub.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] });
const balanceOf = (pub, token, owner) => pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });

/**
 * `{ wallet, from: { chain, token }, to: { chain, token }, amount, acceptPoolPriceBps?, regularWallet? }` -> a swap on
 * one chain or a bridge between them. `quoteOnly`: the quote's way (no balance asked, nothing simulated, a pool-priced
 * side quoted up to its limit): for showing only.
 */
export async function swapPlan(clients, body, quoteOnly = false) {
  // a plan with a stock in it says when the US market is closed, as the API's does (29 Nov 2026)
  const plan = await swapPlanOf(clients, body, quoteOnly);
  const sides = [plan.summary?.from, plan.summary?.to];
  const stockIn = sides.some((x) => !!x?.address && (x.chain === "base" ? /^0xb20{20}/i.test(x.address) : x.chain === "robinhood" && x.token !== "USDG" && x.token !== "ETH"));
  const m = usMarket();
  if (stockIn && !m.open) plan.notes = [...(plan.notes ?? []), `${m.words.replace(/\.$/, "")}. A trade can be refused until then.`];
  return plan;
}

async function swapPlanOf(clients, body, quoteOnly = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the body must be a JSON object");
  noKeys(body, "");
  for (const k of Object.keys(body)) {
    if (!FIELDS.has(k)) throw refuse("unknown_field", `"${k.slice(0, 40)}" is not a field here: what comes out always goes to wallet, and the route, the fee and every spender are the site's own`);
  }
  const wallet = addressOf(body.wallet, "wallet");
  if (wallet === zeroAddress) throw refuse("bad_address", "wallet must be the agent's own address");
  checkSkill(body.skill);
  const a = sideOf(body.from, "from");
  const b = sideOf(body.to, "to");
  const accept = quoteOnly ? D.POOL_MAX_BPS : body.acceptPoolPriceBps === undefined ? null : intOf(body.acceptPoolPriceBps, "acceptPoolPriceBps", 0, D.POOL_MAX_BPS);
  if (body.regularWallet !== undefined && body.regularWallet !== true) throw refuse("bad_request", "regularWallet is true or left out");
  refuseIndex(a.token);
  refuseIndex(b.token);
  const ctx = { clients, memo: new Map() };
  // Ethereum or BNB Chain on a side: money only, bridged with Base or Robinhood Chain, never with each other
  if (isOuter(a.chain) || isOuter(b.chain)) {
    if (a.chain === b.chain) throw refuse("bridge_only", `nothing swaps on ${where(a.chain)} here: its ${orList(outerMoney(a.chain))} only bridges with Base or Robinhood Chain`);
    if (isOuter(a.chain) && isOuter(b.chain)) throw refuse("not_bridgeable", "Ethereum and BNB Chain bridge with Base or Robinhood Chain, never with each other: bridge to Base or Robinhood Chain first");
    const inner = isOuter(a.chain) ? b.chain : a.chain;
    const sideToken = (side, field) => (isOuter(side.chain) ? outerToken(side.chain, side.token, field) : findToken(ctx, inner, side.token, field));
    const from = await sideToken(a, "from");
    const to = await sideToken(b, "to");
    if (from.kind !== "money" || to.kind !== "money") {
      throw refuse("not_bridgeable", `only money bridges with Ethereum and BNB Chain - ${orList(outerMoney("ethereum"))} on Ethereum, USDT on BNB Chain, for USDC or ETH on Base or USDG or ETH on Robinhood Chain and back. sell a stock or a token for its chain's dollar or ETH first.`);
    }
    const amount = amountOf(body.amount, from.decimals, "amount");
    return bridgePlan(clients, wallet, from, to, amount, body.regularWallet === true, quoteOnly);
  }
  // both read at once; a refusal of from's named first, as the API names it
  const pf = findToken(ctx, a.chain, a.token, "from");
  const pt = findToken(ctx, b.chain, b.token, "to");
  pt.catch(() => undefined);
  const from = await pf;
  const to = await pt;
  const amount = amountOf(body.amount, from.decimals, "amount");

  if (from.chain !== to.chain) {
    if (from.kind === "stock" || to.kind === "stock") {
      throw refuse("not_bridgeable", "stocks never cross chains: only money bridges - USDC or ETH on Base for USDG or ETH on Robinhood Chain and back. sell the stock for its chain's dollar or ETH first.");
    }
    if (from.kind !== "money" || to.kind !== "money") throw refuse("not_bridgeable", "only money bridges - USDC or ETH on Base for USDG or ETH on Robinhood Chain and back. sell the token for USDC or ETH first.");
    return bridgePlan(clients, wallet, from, to, amount, body.regularWallet === true, quoteOnly);
  }
  if (same(from.address, to.address)) throw refuse("same_token", "from and to are the same token");
  if (from.kind === "token" || to.kind === "token") {
    const other = from.kind === "token" ? to : from;
    if (other.kind !== "money") throw refuse("token_pair", `${from.kind === "token" ? from.symbol : to.symbol} trades against USDC or ETH only: sell it for USDC first`);
    return baseTokenPlan(clients, wallet, from, to, amount, accept, quoteOnly);
  }
  if (from.kind === "stock" && to.kind === "stock") throw refuse("stock_for_stock", `a stock does not swap for another stock here: sell ${from.symbol} for ${from.chain === "base" ? "USDC" : "USDG"} or ETH first`);
  if (from.chain === "robinhood") return rhPlan(ctx, wallet, from, to, amount, quoteOnly);
  const stock = from.kind === "stock" ? from : to.kind === "stock" ? to : null;
  const other = stock === from ? to : from;
  if (stock && other.symbol === "USDC") return baseStockPlan(ctx, wallet, from, to, amount, accept, quoteOnly);
  if (stock && stock.priceFrom !== "chainlink") throw refuse("pool_priced", `${stock.symbol} has no Chainlink price: it swaps for USDC only`);
  return baseEthPlan(ctx, wallet, from, to, amount, quoteOnly);
}

/**
 * `{ chain?, sell, buy, amount, skill? }` -> what that amount gets on the Swap tab now, with no wallet: the swap plan's own
 * quote and price checks, its summary only (GET /api/agent/v1/quote): one chain, or a bridge's with `toChain`.
 */
export async function quotePlan(clients, query = {}) {
  const get = (k) => (typeof query.get === "function" ? query.get(k) : query[k]) ?? null;
  // this skill's version or none, as every API read checks it; then the chains with /tx/swap's own refusal ("bsc" is told "bnb";
  // review, 1 Dec 2026), `toChain` the chain a bridge goes to
  checkSkill(get("skill"));
  const chain = bridgeChainOf(get("chain") ?? "base", "chain");
  const toRaw = get("toChain");
  const toChain = toRaw === null ? chain : bridgeChainOf(toRaw, "toChain");
  const sell = get("sell");
  const buy = get("buy");
  const amount = get("amount");
  if (!sell || !buy || !amount) throw refuse("bad_request", "sell, buy and amount are needed: ?chain=base&sell=USDC&buy=NVDAc&amount=100");
  const plan = await swapPlan(clients, { wallet: QUOTE_WALLET, from: { chain, token: sell }, to: { chain: toChain, token: buy }, amount }, true).catch((e) => {
    if (e?.name === "GiftedStockError") {
      e.message = e.code === "same_token" ? "sell and buy are the same token" : e.message.replace(/\bfrom\.token\b|\bfrom\b(?= and)/g, "sell").replace(/\bto\.token\b/g, "buy");
    }
    throw e;
  });
  const notes = (plan.notes ?? []).filter((x) => !/approv|gas limit|in order|validUntil|router refuses|build the plan again/i.test(x));
  return { chain, ...(toChain !== chain ? { toChain } : {}), sell, buy, amount, quote: plan.summary, notes, note: "for showing: POST /api/agent/v1/tx/swap with your wallet builds the plan, quoting again" };
}

// ── Base ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const baseNotes = (approving) => [
  "send the steps in order from wallet, each once the one before has confirmed",
  "the swap's gas moves with its pools: give it a gas limit of your estimate plus half (unused gas is not charged)",
  ...(approving ? ["the approval is for the exact amount: if you drop the plan, set it back to 0"] : []),
  "after validUntil the router refuses the swap: build the plan again rather than send it late",
];
const approveStep = (token, spender, amount, description) => step("base", { to: token, abi: erc20Abi, functionName: "approve", args: [spender, amount] }, description);

/** USDC for a stock or back, through Aerodrome's or Aero's router, as the API builds it. */
async function baseStockPlan(ctx, wallet, from, to, amount, accept, quoteOnly) {
  const pub = clientFor(ctx.clients, "base");
  const buying = to.kind === "stock";
  const stock = buying ? to : from;
  const usdc = D.USDC;
  if (buying && amount < D.MIN_BUY_USDC) throw refuse("too_small", `a stock buy is $${units(D.MIN_BUY_USDC, 6)} at least`);
  const [head, have, onAerodrome, onAero, pools] = await Promise.all([
    pub.getBlock({ blockTag: "latest" }),
    quoteOnly ? 0n : balanceOf(pub, from.address, wallet),
    quoteOnly ? 0n : allowanceOf(pub, from.address, wallet, D.SELL_ROUTER),
    quoteOnly ? 0n : allowanceOf(pub, from.address, wallet, D.AERO_ROUTER),
    stock.priceFrom === "pool" ? listedPools(pub, stock) : stock.pool,
  ]);
  // the box stocks' prices read now (basePricesNow): the lens's and the extra feeds, as this request read them
  const prices = stock.priceFrom === "chainlink" ? (await baseBoxStocks(ctx)).prices : null;
  if (!quoteOnly && have < amount) throw short(from, have, amount);
  const { quoted: q, at } = await bestQuote(pub, pools, buying ? usdc : stock.address, buying ? stock.address : usdc, amount);

  let price8;
  let check;
  const notes = [];
  if (stock.priceFrom === "pool") {
    const [sqrt] = await pub.readContract({ address: at.pool, abi: poolAbi, functionName: "slot0" });
    price8 = poolPrice8(sqrt, stock.address);
    const fair = buying ? unitsFor(amount, price8) : valueOf(amount, price8);
    const bps = shortBps(q, fair);
    if (bps > D.POOL_MAX_BPS) throw refuse("pool_too_thin", `at this size ${stock.symbol} is ${pctOf(bps)} off its pool's price, past the ${D.POOL_MAX_BPS / 100}% limit - too much for a pool that thin. ${buying ? "lower the amount." : "sell less or in pieces over time."}`, 409);
    if (accept === null || accept < bps) {
      throw asking(refuse("confirm_pool_price", `${stock.symbol} has no Chainlink price: it trades at what its pool pays, and at this size that is ${pctOf(bps)} off the pool's own price. ask your human first: only with their yes, send the same request with acceptPoolPriceBps: ${bps} or more (at most ${D.POOL_MAX_BPS}). or lower the amount.`, 409), { acceptPoolPriceBps: bps });
    }
    notes.push(`${stock.symbol} has no Chainlink price: it trades at what its pool pays and a thin pool pays less the more you trade`);
    check = {
      reference: "pool", referencePrice: units(price8, 8), fairOut: units(fair, to.decimals), quotedOut: units(q, to.decimals), offBps: bps,
      maxBps: D.POOL_MAX_BPS, ...(quoteOnly ? { result: `a plan needs acceptPoolPriceBps ${bps} or more` } : { acceptedBps: accept, result: "accepted by acceptPoolPriceBps" }),
    };
  } else {
    price8 = prices.get(stock.address.toLowerCase()) ?? 0n;
    const fair = buying ? unitsFor(amount, price8) : valueOf(amount, price8);
    if (!inBand(q, fair)) throw refuse("price_off", `the market ${buying ? "charges too far over" : "pays too far under"} the reference price for ${stock.symbol} right now. try again later.`, 409);
    if (!stock.priceOk) notes.push("the stock market looks closed: a trade may be refused until prices move again");
    check = { reference: "chainlink", referencePrice: units(price8, 8), fairOut: units(fair, to.decimals), quotedOut: units(q, to.decimals), underBps: underBps(q, fair), bandBps: D.PRICE_BAND_BPS, result: "within the band" };
  }
  if (!buying && valueOf(amount, price8) < D.MIN_SELL_USDC) throw refuse("too_small", `a stock sale is $${units(D.MIN_SELL_USDC, 6)} at least`);

  const deadline = head.timestamp + DEADLINE_S;
  const minOut = floorOf(q);
  const router = routerOf(at.venue);
  const inner = buying ? buyCalls(stock.address, at.tickSpacing, amount, minOut, wallet, deadline, router) : sellCalls(stock.address, at.tickSpacing, amount, minOut, wallet, deadline, router);
  const approving = (at.venue === "aero" ? onAero : onAerodrome) < amount;
  const steps = [];
  if (approving) steps.push(approveStep(buying ? usdc : stock.address, router, amount, `approve exactly ${amt(amount, from)} for ${VENUE[at.venue]}'s router`));
  steps.push(step("base", { to: router, abi: routerAbi, functionName: "multicall", args: [inner] }, `swap ${amt(amount, from)} for at least ${amt(lessFee(minOut, D.STOCK_FEE_BPS), to)} through ${VENUE[at.venue]}`));
  return {
    action: "swap",
    chain: "base",
    steps,
    summary: {
      from: { ...tokenRef(from), amount: units(amount, from.decimals) },
      to: { ...tokenRef(to), expectedOut: units(lessFee(q, D.STOCK_FEE_BPS), to.decimals), minimumOut: units(lessFee(minOut, D.STOCK_FEE_BPS), to.decimals) },
      fee: { bps: D.STOCK_FEE_BPS, percent: feePct(D.STOCK_FEE_BPS), amount: units(q - lessFee(q, D.STOCK_FEE_BPS), to.decimals), token: to.symbol, to: D.FEE_TO, how: `taken by the router from the ${buying ? "stock bought" : "USDC"}` },
      route: { venue: at.venue, router, pool: at.pool, tickSpacing: at.tickSpacing },
      priceCheck: check,
      slippageBps: D.SLIPPAGE_BPS,
      deadline: Number(deadline),
    },
    validUntil: Number(deadline),
    notes: [...notes, ...baseNotes(approving)],
  };
}

/** Aero's WETH/USDC pools at each of its spacings, on your client: kept 30 minutes in memory (a failed read a minute). */
function aeroWethPools(pub) {
  return cached(`aero:weth-usdc:${pub.chain?.id ?? pub.uid}`, LIST_TTL_MS, async () => {
    const found = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: D.AERO_TICK_SPACINGS.map((ts) => ({ address: D.AERO_FACTORY, abi: factoryAbi, functionName: "getPool", args: [D.WETH, D.USDC, ts] })) });
    return found.map((x) => (x.status === "success" ? x.result : undefined));
  }, { ok: (v) => v.every((x) => x !== undefined) });
}

/** ETH for USDC or a Chainlink-priced stock and back, through the WETH/USDC pool that pays most, as the API builds it. */
async function baseEthPlan(ctx, wallet, from, to, amount, quoteOnly) {
  const pub = clientFor(ctx.clients, "base");
  const usdc = D.USDC;
  const ethIn = from.address === D.NATIVE;
  const ethOut = to.address === D.NATIVE;
  const stock = from.kind === "stock" ? from : to.kind === "stock" ? to : null;
  const feeBps = stock ? D.STOCK_FEE_BPS : D.MONEY_FEE_BPS;
  const venue = stock?.pool?.venue ?? "aerodrome";
  const router = routerOf(venue);
  const [head, have, allowance, round] = await Promise.all([
    pub.getBlock({ blockTag: "latest" }),
    quoteOnly ? 0n : ethIn ? pub.getBalance({ address: wallet }) : balanceOf(pub, from.address, wallet),
    ethIn || quoteOnly ? 0n : allowanceOf(pub, from.address, wallet, router),
    pub.readContract({ address: D.BASE_ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" }),
  ]);
  const prices = stock ? (await baseBoxStocks(ctx)).prices : null;
  if (!quoteOnly && have < amount) throw short(from, have, amount);
  const now = head.timestamp;
  const [, eth8, , updatedAt] = round;
  if (eth8 <= 0n || now - updatedAt > BigInt(D.BASE_ETH_FEED_MAX_AGE_S)) throw refuse("no_price", "eth price unavailable right now - try later.", 503);
  const stockPrice8 = stock ? prices.get(stock.address.toLowerCase()) ?? 0n : 0n;
  if (stock && stockPrice8 <= 0n) throw refuse("no_price", `no recent price for ${stock.symbol} right now. try again later.`, 503);
  const priceOf = (t) => (t.address === D.NATIVE ? eth8 : t.kind === "money" ? 10n ** 8n : stockPrice8);
  const fair = (amount * priceOf(from) * 10n ** BigInt(to.decimals)) / (priceOf(to) * 10n ** BigInt(from.decimals));
  const dollarsIn = (amount * priceOf(from)) / 10n ** BigInt(from.decimals + 2);
  if (to.kind === "stock" && dollarsIn < D.MIN_BUY_USDC) throw refuse("too_small", `a stock buy is $${units(D.MIN_BUY_USDC, 6)} at least`);
  if (from.kind === "stock" && dollarsIn < D.MIN_SELL_USDC) throw refuse("too_small", `a stock sale is $${units(D.MIN_SELL_USDC, 6)} at least`);

  // the WETH/USDC pool at each spacing (Aero's addresses kept in memory), all quoted in one request
  const spacings = spacingsOf(venue);
  const wethPools = venue === "aero" ? await aeroWethPools(pub) : spacings.map(() => undefined);
  const [tokenIn, tokenOut, quoteIn] = ethIn ? [D.WETH, usdc, amount] : [usdc, D.WETH, dollarsIn];
  const live = spacings.map((_, i) => i).filter((i) => venue !== "aero" || (wethPools[i] && !isZero(wethPools[i])));
  const outs = await pub.multicall({
    allowFailure: true, batchSize: MULTICALL_BATCH,
    contracts: live.map((i) => quoteCall({ venue, ts: spacings[i], pool: wethPools[i] }, tokenIn, tokenOut, quoteIn)),
  }).catch(() => []);
  const hops = spacings.map((ts, i) => {
    const k = live.indexOf(i);
    return { ts, pool: wethPools[i], out: k >= 0 && outs[k] ? quoted(outs[k]) : 0n };
  });
  let wethTs = 0;
  let wethPool;
  let bestHop = 0n;
  for (const h of hops) {
    if (h.out > bestHop) {
      bestHop = h.out;
      wethTs = h.ts;
      wethPool = h.pool;
    }
  }
  const stockTs = stock?.pool?.tickSpacing;
  const stockPool = stock?.pool?.pool;
  if (!wethTs || (stock && (!stockTs || (venue === "aero" && !stockPool)))) throw refuse("no_market", `no market for ${(stock ?? to).symbol} right now.`, 409);
  const tokens = ethIn ? [D.WETH, usdc, ...(stock ? [stock.address] : [])] : [...(stock ? [stock.address] : []), usdc, D.WETH];
  const tss = ethIn ? [wethTs, ...(stock ? [stockTs] : [])] : [...(stock ? [stockTs] : []), wethTs];
  const path = slipstreamPath(tokens, tss);
  const pools = ethIn ? [wethPool, ...(stock ? [stockPool] : [])] : [...(stock ? [stockPool] : []), wethPool];
  const q = venue === "aero"
    ? (await pub.simulateContract({ address: D.AERO_QUOTER, abi: aeroQuoterAbi, functionName: "quoteExactInput", args: [pools, ethIn ? D.WETH : from.address, amount] })).result[0]
    : (await pub.simulateContract({ address: D.SELL_QUOTER, abi: quoterAbi, functionName: "quoteExactInput", args: [path, amount] })).result[0];
  if (!inBand(q, fair)) throw refuse("price_off", `the market ${to.kind === "stock" ? "charges too far over" : "pays too far under"} the reference price for ${(stock ?? to).symbol} right now. try again later.`, 409);
  const deadline = now + DEADLINE_S;
  const minOut = floorOf(q);
  const usdcIn = !ethIn && same(from.address, usdc);
  const inner = [
    ...pathSwapCalls({ path, amountIn: amount, minOut, outToken: ethOut ? D.WETH : to.address, ethOut, user: wallet, feeBps, deadline, router }),
    ...(ethIn ? [encodeFunctionData({ abi: routerAbi, functionName: "refundETH" })] : []),
  ];
  const approving = !ethIn && allowance < amount;
  const steps = [];
  if (approving) steps.push(approveStep(usdcIn ? usdc : from.address, router, amount, `approve exactly ${amt(amount, from)} for ${VENUE[venue]}'s router`));
  steps.push(step("base", { to: router, abi: routerAbi, functionName: "multicall", args: [inner], value: ethIn ? amount : undefined }, `swap ${amt(amount, from)} for at least ${amt(lessFee(minOut, feeBps), to)} through ${VENUE[venue]}`));
  const notes = stock && !stock.priceOk ? ["the stock market looks closed: a trade may be refused until prices move again"] : [];
  return {
    action: "swap",
    chain: "base",
    steps,
    summary: {
      from: { ...tokenRef(from), amount: units(amount, from.decimals) },
      to: { ...tokenRef(to), expectedOut: units(lessFee(q, feeBps), to.decimals), minimumOut: units(lessFee(minOut, feeBps), to.decimals) },
      fee: { bps: feeBps, percent: feePct(feeBps), amount: units(q - lessFee(q, feeBps), to.decimals), token: to.symbol, to: D.FEE_TO, how: `taken by the router from the ${to.symbol} the swap brings` },
      route: { venue, router, path: tokens.map((t) => (t === D.WETH ? "WETH" : t)), tickSpacings: tss, ...(venue === "aero" ? { pools } : {}) },
      priceCheck: {
        reference: "chainlink", ethPrice: units(eth8, 8), ...(stock ? { stockPrice: units(stockPrice8, 8) } : {}),
        fairOut: units(fair, to.decimals), quotedOut: units(q, to.decimals), underBps: underBps(q, fair), bandBps: D.PRICE_BAND_BPS, result: "within the band",
      },
      slippageBps: D.SLIPPAGE_BPS,
      deadline: Number(deadline),
    },
    validUntil: Number(deadline),
    notes: [...notes, ...(ethIn ? ["the swap step carries the ETH as its value: the wallet needs that much plus gas"] : []), ...baseNotes(approving)],
  };
}

// ── a Base token's routes ──
function hopsTo(r, pay) {
  if (pay === "usdc") return r.hops;
  const i = r.hops.findIndex((h) => same(h.in, D.WETH));
  if (i >= 0) return r.hops.slice(0, i + 1);
  return [...r.hops, { out: D.USDC, in: D.WETH, param: r.venue === D.AERO ? 50 : 500 }];
}
function coinPath(r, side, pay) {
  const hops = hopsTo(r, pay);
  const sellTokens = [hops[0].out, ...hops.map((h) => h.in)];
  const sellParams = hops.map((h) => h.param);
  const tokens = side === "sell" ? sellTokens : [...sellTokens].reverse();
  const params = side === "sell" ? sellParams : [...sellParams].reverse();
  if (r.venue === D.UNI_V4) {
    const sellKeys = hops.map((h) => h.key);
    return { venue: r.venue, router: D.BASE_UNIVERSAL_ROUTER, tokens, params, path: "0x", keys: side === "sell" ? sellKeys : [...sellKeys].reverse() };
  }
  const types = ["address"];
  const values = [tokens[0]];
  params.forEach((p, i) => {
    types.push("uint24", "address");
    values.push(p, tokens[i + 1]);
  });
  return { venue: r.venue, router: r.venue === D.AERO ? D.AERO_ROUTER : D.SWAP_ROUTER02, tokens, params, path: r.venue === D.AERO ? slipstreamPath(tokens, params) : encodePacked(types, values) };
}
const coinPaths = (coin, side, pay) =>
  (D.COIN_ROUTES[coin.toLowerCase()] ?? []).filter((r) => r.venue === D.AERO || r.venue === D.UNI_V3 || r.venue === D.UNI_V4).map((r) => coinPath(r, side, pay));
async function quoteCoinPath(pub, p, amountIn) {
  if (p.venue === D.UNI_V4) {
    let amount = amountIn;
    for (const [i, key] of (p.keys ?? []).entries()) {
      const [tokenIn, tokenOut] = [p.tokens[i], p.tokens[i + 1]];
      if (key) {
        const { result } = await pub.simulateContract({ address: D.UNI_V4_QUOTER, abi: v4QuoterAbi, functionName: "quoteExactInputSingle", args: [{ poolKey: key, zeroForOne: same(key.currency0, tokenIn), exactAmount: amount, hookData: "0x" }] });
        amount = result[0];
      } else {
        const path = encodePacked(["address", "uint24", "address"], [tokenIn, p.params[i], tokenOut]);
        const { result } = await pub.simulateContract({ address: D.UNI_QUOTER, abi: quoterAbi, functionName: "quoteExactInput", args: [path, amount] });
        amount = result[0];
      }
    }
    return amount;
  }
  if (p.venue === D.AERO) {
    const pools = await Promise.all(p.params.map((ts, i) => pub.readContract({ address: D.AERO_FACTORY, abi: factoryAbi, functionName: "getPool", args: [p.tokens[i], p.tokens[i + 1], ts] })));
    if (pools.some(isZero)) throw new Error("no pool");
    const { result } = await pub.simulateContract({ address: D.AERO_QUOTER, abi: aeroQuoterAbi, functionName: "quoteExactInput", args: [pools, p.tokens[0], amountIn] });
    return result[0];
  }
  const { result } = await pub.simulateContract({ address: D.UNI_QUOTER, abi: quoterAbi, functionName: "quoteExactInput", args: [p.path, amountIn] });
  return result[0];
}
function coinSwapCalls(o) {
  const outToken = o.p.tokens[o.p.tokens.length - 1];
  if (o.p.venue === D.AERO) {
    return [
      ...pathSwapCalls({ path: o.p.path, amountIn: o.amountIn, minOut: o.minOut, outToken, ethOut: o.ethOut, user: o.user, feeBps: o.feeBps, deadline: o.deadline, router: D.AERO_ROUTER }),
      ...(o.ethIn ? [encodeFunctionData({ abi: routerAbi, functionName: "refundETH" })] : []),
    ];
  }
  return [
    encodeFunctionData({ abi: router02Abi, functionName: "exactInput", args: [{ path: o.p.path, recipient: D.SWAP_ROUTER02, amountIn: o.amountIn, amountOutMinimum: o.minOut }] }),
    o.ethOut
      ? encodeFunctionData({ abi: router02Abi, functionName: "unwrapWETH9WithFee", args: [o.minOut, o.user, BigInt(o.feeBps), D.FEE_TO] })
      : encodeFunctionData({ abi: router02Abi, functionName: "sweepTokenWithFee", args: [outToken, o.minOut, o.user, BigInt(o.feeBps), D.FEE_TO] }),
    ...(o.ethIn ? [encodeFunctionData({ abi: router02Abi, functionName: "refundETH" })] : []),
  ];
}
function coinUniversalCommands(o) {
  const last = o.p.tokens.length - 1;
  const tok = (i) => ((i === 0 && o.ethIn) || (i === last && o.ethOut) ? D.NATIVE : o.p.tokens[i]);
  const route = {
    hops: (o.p.keys ?? []).map((key, i) => ({ pool: key ? { v: 4, key } : { v: 3, address: D.ZERO, fee: o.p.params[i] }, tokenIn: tok(i), tokenOut: tok(i + 1), amountOut: 0n })),
    amountOut: 0n,
  };
  return uniCommands({ route, src: tok(0), dest: tok(last), amount: o.amountIn, user: o.user, feeBps: o.feeBps, minOut: o.minOut, weth: D.WETH });
}
/** A token's price in dollars, 8 decimals: what $1 of USDC buys of it along its best route now. */
async function coinPrice8(pub, coin) {
  const outs = await Promise.all(coinPaths(coin.address, "buy", "usdc").map((p) => quoteCoinPath(pub, p, D.COIN_CARD_PROBE).catch(() => 0n)));
  const best = outs.reduce((a, b) => (b > a ? b : a), 0n);
  return best === 0n ? 0n : (D.COIN_CARD_PROBE * 100n * 10n ** BigInt(coin.decimals)) / best;
}
const tokenSwapCall = (p, inner, deadline, value) =>
  p.router === D.AERO_ROUTER
    ? { to: p.router, abi: routerAbi, functionName: "multicall", args: [inner], value }
    : { to: p.router, abi: router02MulticallAbi, functionName: "multicall", args: [deadline, inner], value };

/** A token on Base bought or sold for USDC or ETH along the route its pools pay most on, as the API builds it. */
async function baseTokenPlan(clients, wallet, from, to, amount, accept, quoteOnly) {
  const pub = clientFor(clients, "base");
  const buying = to.kind === "token";
  const token = buying ? to : from;
  const ethIn = from.address === D.NATIVE;
  const ethOut = to.address === D.NATIVE;
  const feeBps = D.STOCK_FEE_BPS;
  const paths = coinPaths(token.address, buying ? "buy" : "sell", ethIn || ethOut ? "eth" : "usdc");
  if (!paths.length) throw refuse("no_market", `no market for ${token.symbol} right now.`, 409);
  const small = amount / 100n;
  const [head, have, round, quotes, card8] = await Promise.all([
    pub.getBlock({ blockTag: "latest" }),
    quoteOnly ? 0n : ethIn ? pub.getBalance({ address: wallet }) : balanceOf(pub, from.address, wallet),
    ethIn || ethOut ? pub.readContract({ address: D.BASE_ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" }) : null,
    Promise.all(paths.map(async (p) => {
      const [q, sm] = await Promise.all([quoteCoinPath(pub, p, amount).catch(() => 0n), small > 0n ? quoteCoinPath(pub, p, small).catch(() => 0n) : 0n]);
      return { p, q, sm };
    })),
    coinPrice8(pub, token).catch(() => 0n),
  ]);
  if (!quoteOnly && have < amount) throw short(from, have, amount);
  const best = quotes.filter((x) => x.q > 0n).sort((a, b) => (b.q > a.q ? 1 : b.q < a.q ? -1 : 0))[0];
  if (!best) throw refuse("no_market", `no market for ${token.symbol} right now.`, 409);
  let eth8 = 0n;
  if (round) {
    const [, answer, , updatedAt] = round;
    if (answer <= 0n || head.timestamp - updatedAt > BigInt(D.BASE_ETH_FEED_MAX_AGE_S)) throw refuse("no_price", "eth price unavailable right now - try later.", 503);
    eth8 = answer;
  }
  const dollars = (n, t) => (t.address === D.NATIVE ? (n * eth8) / 10n ** 20n : n);
  if (buying && dollars(amount, from) < D.MIN_BUY_USDC) throw refuse("too_small", `a token buy is $${units(D.MIN_BUY_USDC, 6)} at least`);
  if (!buying && dollars(best.q, to) < D.MIN_SELL_USDC) throw refuse("too_small", `a token sale is $${units(D.MIN_SELL_USDC, 6)} at least`);
  if (small > 0n && best.sm === 0n) throw refuse("no_market", `${token.symbol} could not be priced right now. try again shortly.`, 503);
  const bps = best.sm > 0n ? shortBps(best.q, best.sm * 100n) : 0;
  if (card8 <= 0n) throw refuse("no_price", `no recent price for ${token.symbol} right now. try again later.`, 503);
  const p8 = (t) => (t.address === D.NATIVE ? eth8 : t.kind === "money" ? 10n ** 8n : card8);
  const fair = (amount * p8(from) * 10n ** BigInt(to.decimals)) / (p8(to) * 10n ** BigInt(from.decimals));
  if (bps > D.POOL_MAX_BPS) throw refuse("pool_too_thin", `at this size ${token.symbol} moves its pools' price ${pctOf(bps)}, past the ${D.POOL_MAX_BPS / 100}% limit. ${buying ? "lower the amount." : "sell less or in pieces over time."}`, 409);
  const off = shortBps(best.q, fair);
  if (off > D.POOL_MAX_BPS) throw refuse("price_off", `the market for ${token.symbol} is ${pctOf(off)} off its price right now. try again later.`, 409);
  if (accept === null || accept < bps) {
    throw asking(refuse("confirm_pool_price", `${token.symbol} has no Chainlink price: it trades at what its pools pay, and this size moves their price ${pctOf(bps)}. ask your human first: only with their yes, send the same request with acceptPoolPriceBps: ${bps} or more (at most ${D.POOL_MAX_BPS}). or lower the amount.`, 409), { acceptPoolPriceBps: bps });
  }
  const { p, q } = best;
  const deadline = head.timestamp + DEADLINE_S;
  const minOut = floorOf(q);
  const universal = p.router === D.BASE_UNIVERSAL_ROUTER;
  const venue = VENUE_NAME[p.venue] ?? "Aero";
  const steps = [];
  let approving;
  if (universal) {
    const [toPermit2, p2] = ethIn || quoteOnly
      ? [0n, null]
      : await Promise.all([allowanceOf(pub, from.address, wallet, D.PERMIT2), pub.readContract({ address: D.PERMIT2, abi: permit2Abi, functionName: "allowance", args: [wallet, from.address, D.BASE_UNIVERSAL_ROUTER] })]);
    approving = !ethIn && toPermit2 < amount;
    if (approving) steps.push(approveStep(from.address, D.PERMIT2, amount, `approve exactly ${amt(amount, from)} for Permit2, Uniswap's token gate`));
    if (p2 && (p2[0] < amount || BigInt(p2[1]) < deadline)) {
      steps.push(step("base", { to: D.PERMIT2, abi: permit2ApproveAbi, functionName: "approve", args: [from.address, D.BASE_UNIVERSAL_ROUTER, amount, Number(deadline)] }, `let Uniswap's router take exactly ${amt(amount, from)} through Permit2 until the deadline`));
    }
    const { commands, inputs } = coinUniversalCommands({ p, amountIn: amount, minOut: lessFee(minOut, feeBps), ethIn, ethOut, user: wallet, feeBps });
    steps.push(step("base", { to: D.BASE_UNIVERSAL_ROUTER, abi: universalRouterAbi, functionName: "execute", args: [commands, inputs, deadline], value: ethIn ? amount : undefined }, `swap ${amt(amount, from)} for at least ${amt(lessFee(minOut, feeBps), to)} through Uniswap v4`));
  } else {
    const inner = coinSwapCalls({ p, amountIn: amount, minOut, ethIn, ethOut, user: wallet, feeBps, deadline });
    approving = !ethIn && !quoteOnly && (await allowanceOf(pub, from.address, wallet, p.router)) < amount;
    if (approving) steps.push(approveStep(from.address, p.router, amount, `approve exactly ${amt(amount, from)} for ${venue}'s router`));
    steps.push(step("base", tokenSwapCall(p, inner, deadline, ethIn ? amount : undefined), `swap ${amt(amount, from)} for at least ${amt(lessFee(minOut, feeBps), to)} through ${venue}`));
  }
  const sim = quoteOnly ? null : await simulateOrSkip(() => pub.simulateCalls({ account: wallet, calls: steps.map((x) => ({ to: x.to, data: x.data, value: BigInt(x.value) })) }));
  if (sim && sim.results.some((r) => r.status !== "success")) throw refuse("would_fail", `the swap for ${token.symbol} would fail right now. try again shortly.`, 409);
  const named = (x) => (same(x, D.WETH) ? "WETH" : x);
  return {
    action: "swap",
    chain: "base",
    steps,
    summary: {
      from: { ...tokenRef(from), amount: units(amount, from.decimals) },
      to: { ...tokenRef(to), expectedOut: units(lessFee(q, feeBps), to.decimals), minimumOut: units(lessFee(minOut, feeBps), to.decimals) },
      fee: { bps: feeBps, percent: feePct(feeBps), amount: units(q - lessFee(q, feeBps), to.decimals), token: to.symbol, to: D.FEE_TO, how: `taken by the router from the ${to.symbol} the swap brings` },
      route: {
        venue: venue.toLowerCase(), router: p.router, path: p.tokens.map(named), [p.venue === 1 ? "tickSpacings" : "feeTiers"]: p.params,
        ...(universal ? { v4Keys: (p.keys ?? []).map((k) => k ?? null) } : {}),
      },
      priceCheck: {
        reference: "pool", tokenPrice: units(card8, 8), fairOut: units(fair, to.decimals), quotedOut: units(q, to.decimals), offBps: off,
        impactBps: bps, maxBps: D.POOL_MAX_BPS, ...(quoteOnly ? { result: `a plan needs acceptPoolPriceBps ${bps} or more` } : { acceptedBps: accept, result: "accepted by acceptPoolPriceBps" }),
      },
      simulated: quoteOnly ? "not in a quote" : sim ? "passed" : "skipped",
      slippageBps: D.SLIPPAGE_BPS,
      deadline: Number(deadline),
    },
    validUntil: Number(deadline),
    notes: [
      `${token.symbol} has no Chainlink price: it trades at what its pools pay, and a thin pool pays less the more you trade`,
      ...(ethIn ? ["the swap step carries the ETH as its value: the wallet needs that much plus gas"] : []),
      ...baseNotes(approving),
    ],
  };
}

// ── Uniswap's routes and Universal Router commands ────────────────────────────────────────

const isEthT = (t) => same(t, D.NATIVE);
const v3Token = (t, weth = D.RH_WETH) => (isEthT(t) ? weth : t);
const v4Currency = (t) => (isEthT(t) ? D.ZERO : t);
function plainKey(k, a, b) {
  const [x, y] = [v4Currency(a).toLowerCase(), v4Currency(b).toLowerCase()].sort();
  return same(k.hooks, D.ZERO) && k.currency0.toLowerCase() === x && k.currency1.toLowerCase() === y && k.currency0.toLowerCase() < k.currency1.toLowerCase();
}
async function v3Pools(pub, a, b) {
  const found = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: D.V3_FEES.map((fee) => ({ address: D.V3_FACTORY, abi: uniFactoryAbi, functionName: "getPool", args: [v3Token(a), v3Token(b), fee] })) });
  const pools = D.V3_FEES.map((fee, i) => ({ fee, address: found[i].status === "success" ? found[i].result : D.ZERO })).filter((p) => !same(p.address, D.ZERO));
  if (!pools.length) return [];
  const liq = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: pools.map((p) => ({ address: p.address, abi: uniPoolAbi, functionName: "liquidity" })) });
  return pools.filter((_, i) => liq[i].status === "success" && liq[i].result > 0n).map((p) => ({ v: 3, address: p.address, fee: p.fee }));
}
async function quoteHop(pub, pool, tokenIn, tokenOut, amountIn) {
  try {
    if (pool.v === 3) {
      const { result } = await pub.simulateContract({ address: D.V3_QUOTER, abi: quoterV2Abi, functionName: "quoteExactInputSingle", args: [{ tokenIn: v3Token(tokenIn), tokenOut: v3Token(tokenOut), amountIn, fee: pool.fee, sqrtPriceLimitX96: 0n }] });
      return result[0];
    }
    const zeroForOne = same(pool.key.currency0, v4Currency(tokenIn));
    const { result } = await pub.simulateContract({ address: D.V4_QUOTER, abi: v4QuoterAbi, functionName: "quoteExactInputSingle", args: [{ poolKey: pool.key, zeroForOne, exactAmount: amountIn, hookData: "0x" }] });
    return result[0];
  } catch {
    return 0n;
  }
}
async function bestHop(pub, tokenIn, tokenOut, amountIn, v4) {
  const pools = [...(await v3Pools(pub, tokenIn, tokenOut)), ...v4.filter((k) => plainKey(k, tokenIn, tokenOut)).map((key) => ({ v: 4, key }))];
  const outs = await Promise.all(pools.map((p) => quoteHop(pub, p, tokenIn, tokenOut, amountIn)));
  let best = null;
  pools.forEach((pool, i) => {
    if (outs[i] > 0n && (!best || outs[i] > best.amountOut)) best = { pool, tokenIn, tokenOut, amountOut: outs[i] };
  });
  return best;
}
async function uniRoute(pub, src, dest, amount, usdg, v4) {
  const through = !same(src, usdg) && !same(dest, usdg);
  const [direct, first] = await Promise.all([bestHop(pub, src, dest, amount, v4), through ? bestHop(pub, src, usdg, amount, v4) : null]);
  let via = null;
  if (first) {
    const second = await bestHop(pub, usdg, dest, first.amountOut, v4);
    if (second) via = { hops: [first, second], amountOut: second.amountOut };
  }
  if (direct && (!via || direct.amountOut >= via.amountOut)) return { hops: [direct], amountOut: direct.amountOut };
  return via;
}
const CMD = { V3_SWAP_EXACT_IN: 0x00, SWEEP: 0x04, PAY_PORTION: 0x06, WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c, V4_SWAP: 0x10 };
const ACT = { SWAP_EXACT_IN_SINGLE: 0x06, SETTLE: 0x0b, TAKE: 0x0e };
const CONTRACT_BALANCE = 1n << 255n;
const OPEN_DELTA = 0n;
const ADDRESS_THIS = "0x0000000000000000000000000000000000000002";
function uniCommands(o) {
  const commands = [];
  const inputs = [];
  const add = (cmd, input) => {
    commands.push(cmd);
    inputs.push(input);
  };
  let holding = isEthT(o.src) ? "eth" : "token";
  for (const [i, hop] of o.route.hops.entries()) {
    const first = i === 0;
    const fromUser = first && !isEthT(o.src);
    if (hop.pool.v === 3) {
      if (isEthT(hop.tokenIn) && holding === "eth") add(CMD.WRAP_ETH, encodeAbiParameters(parseAbiParameters("address, uint256"), [ADDRESS_THIS, first ? o.amount : CONTRACT_BALANCE]));
      const path = encodePacked(["address", "uint24", "address"], [v3Token(hop.tokenIn, o.weth), hop.pool.fee, v3Token(hop.tokenOut, o.weth)]);
      add(CMD.V3_SWAP_EXACT_IN, encodeAbiParameters(parseAbiParameters("address, uint256, uint256, bytes, bool, uint256[]"), [ADDRESS_THIS, first ? o.amount : CONTRACT_BALANCE, 0n, path, fromUser, []]));
      holding = isEthT(hop.tokenOut) ? "weth" : "token";
    } else {
      if (isEthT(hop.tokenIn) && holding === "weth") add(CMD.UNWRAP_WETH, encodeAbiParameters(parseAbiParameters("address, uint256"), [ADDRESS_THIS, 0n]));
      const key = hop.pool.key;
      const currencyIn = v4Currency(hop.tokenIn);
      const currencyOut = v4Currency(hop.tokenOut);
      const actions = toHex(new Uint8Array([ACT.SETTLE, ACT.SWAP_EXACT_IN_SINGLE, ACT.TAKE]));
      const params = [
        encodeAbiParameters(parseAbiParameters("address, uint256, bool"), [currencyIn, fromUser || (first && isEthT(o.src)) ? o.amount : CONTRACT_BALANCE, fromUser]),
        encodeAbiParameters(
          parseAbiParameters("((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)"),
          [{ poolKey: key, zeroForOne: same(key.currency0, currencyIn), amountIn: OPEN_DELTA, amountOutMinimum: 0n, minHopPriceX36: 0n, hookData: "0x" }],
        ),
        encodeAbiParameters(parseAbiParameters("address, address, uint256"), [currencyOut, ADDRESS_THIS, OPEN_DELTA]),
      ];
      add(CMD.V4_SWAP, encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [actions, params]));
      holding = isEthT(hop.tokenOut) ? "eth" : "token";
    }
  }
  if (isEthT(o.dest) && holding === "weth") add(CMD.UNWRAP_WETH, encodeAbiParameters(parseAbiParameters("address, uint256"), [ADDRESS_THIS, 0n]));
  const out = isEthT(o.dest) ? D.ZERO : o.dest;
  add(CMD.PAY_PORTION, encodeAbiParameters(parseAbiParameters("address, address, uint256"), [out, D.FEE_TO, BigInt(o.feeBps)]));
  add(CMD.SWEEP, encodeAbiParameters(parseAbiParameters("address, address, uint256"), [out, o.user, o.minOut]));
  return { commands: toHex(new Uint8Array(commands)), inputs };
}

/**
 * The plain v4 keys for `tokens` (stock tokens) against USDG or ETH, and USDG's against ETH: the pool
 * ids DexScreener lists, each key read from Uniswap's position manager on your client. A failed read throws: the caller
 * routes through v3 alone.
 */
async function readRhV4Keys(pub, tokens) {
  const v4Ids = async (token) => {
    const pairs = await dexPairs(token);
    if (!pairs) throw new Error("dexscreener did not answer");
    const t = token.toLowerCase();
    return pairs
      .filter((p) => p.dexId === "uniswap" && (p.labels ?? []).includes("v4") && /^0x[0-9a-fA-F]{64}$/.test(p.pairAddress ?? ""))
      .map((p) => ({ id: p.pairAddress, other: ((p.baseToken?.address?.toLowerCase() === t ? p.quoteToken?.address : p.baseToken?.address) ?? "").toLowerCase() }));
  };
  const usdg = D.RH_USDG.toLowerCase();
  const wanted = [];
  const lists = await Promise.all(tokens.map((t) => v4Ids(t)));
  tokens.forEach((t, j) => {
    for (const p of lists[j]) if (p.other === usdg || p.other === D.ZERO) wanted.push({ id: p.id, a: t, b: p.other === D.ZERO ? D.NATIVE : D.RH_USDG });
  });
  for (const p of await v4Ids(usdg)) if (p.other === D.ZERO) wanted.push({ id: p.id, a: D.RH_USDG, b: D.NATIVE });
  const read = await pub.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: wanted.map((w) => ({ address: D.V4_POSITION_MANAGER, abi: positionManagerAbi, functionName: "poolKeys", args: [slice(w.id, 0, 25)] })) });
  const keys = [];
  read.forEach((r, i) => {
    if (r.status !== "success") return;
    const [currency0, currency1, fee, tickSpacing, hooks] = r.result;
    const key = { currency0, currency1, fee: Number(fee), tickSpacing: Number(tickSpacing), hooks };
    if (plainKey(key, wanted[i].a, wanted[i].b) && !keys.some((k) => JSON.stringify(k) === JSON.stringify(key))) keys.push(key);
  });
  return keys;
}

// ── Robinhood Chain ──────────────────────────────────────────────────────────────────────────────────────────────

/** ETH in dollars, 8 decimals, at the boxes' own ETH/USD feed; 0 when it is older than the boxes accept, as the API reads it. */
async function rhEthPriceNow(pub) {
  const { ethUsdFeed } = await pub.readContract({ address: D.RH_BOXES.normal, abi: rhBoxAbi, functionName: "params" });
  const [eth] = await rhFeedPrices(pub, [ethUsdFeed]);
  return eth.ageS <= D.RH_ETH_FEED_MAX_AGE_S ? eth.price8 : 0n;
}
/** Robinhood's token bid and ask now, only fresh, unhalted and narrow ones. */
async function rhQuotesNow(tokens) {
  const price8 = (s) => {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? BigInt(Math.round(n * 1e8)) : 0n;
  };
  const nowS = Math.floor(Date.now() / 1000);
  const out = new Map();
  await Promise.all(tokens.map(async (t) => {
    const got = await getJson(D.RH_QUOTE(t.symbol), 5_000);
    const x = got?.ok ? got.body?.quotes?.[0] : null;
    if (!x) return;
    const s = (k) => (x[k] == null || x[k] === "" ? null : String(x[k]));
    const at = Math.floor(Date.parse(s("generatedAt") ?? new Date().toISOString()) / 1000);
    const bid8 = price8(s("tokenBid") ?? s("bid") ?? "0");
    const ask8 = price8(s("tokenAsk") ?? s("ask") ?? "0");
    if (x.isTradingHalt === true || nowS - (Number.isFinite(at) ? at : 0) > D.RH_QUOTE_MAX_AGE_S) return;
    if (bid8 > 0n && ask8 >= bid8 && (ask8 - bid8) * 10_000n <= ask8 * D.RH_QUOTE_MAX_SPREAD_BPS) out.set(t.address.toLowerCase(), { bid8, ask8 });
  }));
  return out;
}

/** One swap on Robinhood Chain through Uniswap's Universal Router, simulated before it is handed over, as the API builds it. */
async function rhPlan(ctx, wallet, from, to, amount, quoteOnly) {
  const ix = rhIndexOf(from.address) ?? rhIndexOf(to.address);
  if (ix) throw refuse("bankr_only", `${ix.symbol} trades on Bankr only, not here: ${ix.bankr}`);
  const pub = clientFor(ctx.clients, "robinhood");
  const stock = from.kind === "stock" ? from : to.kind === "stock" ? to : null;
  const name = (stock ?? to).symbol;
  const buying = to.kind === "stock";
  const feeBps = stock ? D.STOCK_FEE_BPS : D.MONEY_FEE_BPS;
  const tokenIn = from.address !== D.NATIVE;
  const ethSide = from.address === D.NATIVE || to.address === D.NATIVE;
  const quotedSides = [from, to].filter((t) => t.priceFrom === "robinhood");
  const feedSides = [from, to].filter((t) => t.priceFrom === "chainlink" && t.feed);
  const [ethPrice8, quotes, feeds, have, head, toPermit2, p2] = await Promise.all([
    ethSide ? rhEthPriceNow(pub) : 0n,
    quotedSides.length ? rhQuotesNow(quotedSides) : new Map(),
    feedSides.length ? rhFeedPrices(pub, feedSides.map((t) => t.feed)) : [],
    quoteOnly ? 0n : tokenIn ? balanceOf(pub, from.address, wallet) : pub.getBalance({ address: wallet }),
    pub.getBlock({ blockTag: "latest" }),
    tokenIn && !quoteOnly ? allowanceOf(pub, from.address, wallet, D.PERMIT2) : 0n,
    tokenIn && !quoteOnly ? pub.readContract({ address: D.PERMIT2, abi: permit2Abi, functionName: "allowance", args: [wallet, from.address, D.UNIVERSAL_ROUTER] }) : null,
  ]);
  const priceOf = (t, sold) => {
    if (t.address === D.NATIVE) return ethPrice8;
    if (t.kind === "money") return 10n ** 8n;
    if (t.priceFrom === "robinhood") {
      const q = quotes.get(t.address.toLowerCase());
      return q ? (sold ? q.bid8 : q.ask8) : 0n;
    }
    const f = feeds[feedSides.indexOf(t)];
    return !f || f.ageS > D.RH_FEED_MAX_AGE_S ? 0n : f.price8;
  };
  const pIn = priceOf(from, true);
  const pOut = priceOf(to, false);
  if (pIn === 0n || pOut === 0n) throw refuse("no_price", `no recent price for ${pIn === 0n ? from.symbol : to.symbol} right now. try again later.`, 503);
  const dollarsIn = (amount * pIn) / 10n ** BigInt(from.decimals + 2);
  if (buying && dollarsIn < D.MIN_BUY_USDC) throw refuse("too_small", `a stock buy is $${units(D.MIN_BUY_USDC, 6)} at least`);
  if (from.kind === "stock" && dollarsIn < D.MIN_SELL_USDC) throw refuse("too_small", `a stock sale is $${units(D.MIN_SELL_USDC, 6)} at least`);
  if (!quoteOnly && have < amount) throw short(from, have, amount);

  const fair = (amount * pIn * 10n ** BigInt(to.decimals)) / (pOut * 10n ** BigInt(from.decimals));
  const band = bandBps();
  const v4 = await readRhV4Keys(pub, stock ? [stock.address.toLowerCase()] : []).catch(() => []);
  const bestRoute = async () => {
    const r = await uniRoute(pub, from.address, to.address, amount, D.RH_USDG, v4);
    if (!r) throw refuse("no_market", `no market for ${name} right now.`, 409);
    return r;
  };
  const priceProblem = (r) =>
    !inRhBand(r.amountOut, fair, band) ? `the market ${buying ? "charges too far over" : "pays too far under"} the reference price for ${name} right now. try again later.`
    : overRhBand(r.amountOut, fair) ? `the market for ${name} looks off right now. try again later.`
    : null;
  let route = await bestRoute();
  const off = priceProblem(route);
  if (off) throw refuse("price_off", off, 409);

  const deadline = head.timestamp + DEADLINE_S;
  const before = [];
  if (tokenIn && toPermit2 < amount) before.push(step("robinhood", { to: from.address, abi: erc20Abi, functionName: "approve", args: [D.PERMIT2, amount] }, `approve exactly ${amt(amount, from)} for Permit2, Uniswap's token gate`));
  if (tokenIn && p2 && (p2[0] < amount || BigInt(p2[1]) < deadline)) {
    before.push(step("robinhood", { to: D.PERMIT2, abi: permit2ApproveAbi, functionName: "approve", args: [from.address, D.UNIVERSAL_ROUTER, amount, Number(deadline)] }, `let Uniswap's router take exactly ${amt(amount, from)} through Permit2 until the deadline`));
  }

  let why = `the swap for ${name} would fail right now. try again later.`;
  let built = null;
  for (let attempt = 0; attempt < 2 && !built; attempt++) {
    if (attempt > 0) {
      route = await bestRoute();
      const moved = priceProblem(route);
      if (moved) {
        why = moved;
        break;
      }
    }
    const chainlinkFloor = (fair * BigInt(10_000 - band - D.SLIPPAGE_BPS)) / 10_000n;
    const slipFloor = (route.amountOut * BigInt(10_000 - D.SLIPPAGE_BPS)) / 10_000n - 1n;
    const minOut = ((chainlinkFloor > slipFloor ? chainlinkFloor : slipFloor) * BigInt(10_000 - feeBps)) / 10_000n;
    const { commands, inputs } = uniCommands({ route, src: from.address, dest: to.address, amount, user: wallet, feeBps, minOut, weth: D.RH_WETH });
    const swap = step("robinhood", { to: D.UNIVERSAL_ROUTER, abi: universalRouterAbi, functionName: "execute", args: [commands, inputs, deadline], value: isEthT(from.address) ? amount : 0n }, `swap ${amt(amount, from)} for at least ${amt(minOut, to)} through Uniswap`);
    let got = null;
    let gas = null;
    const sim = quoteOnly ? null : await simulateOrSkip(() => pub.simulateCalls({ account: wallet, traceTransfers: true, calls: [...before, swap].map((s) => ({ to: s.to, data: s.data, value: BigInt(s.value) })) }));
    if (sim) {
      const last = sim.results[sim.results.length - 1];
      if (sim.results.some((r) => r.status !== "success")) {
        why = `the price for ${name} moved before the swap could go through. try again.`;
        continue;
      }
      got = arrivedIn(last.logs ?? [], to.address, wallet);
      const quotedNet = (route.amountOut * BigInt(10_000 - feeBps)) / 10_000n;
      if (got * 10_000n < quotedNet * BigInt(10_000 - D.RH_SIM_SHORT_BPS)) {
        why = `the market for ${name} fills short of its price right now. try again later.`;
        continue;
      }
      gas = (last.gasUsed * 13n) / 10n + 30_000n;
    }
    built = { route, minOut, swap, got, gas };
  }
  if (!built) throw refuse("would_fail", why, 409);

  const { minOut } = built;
  const out = built.route.amountOut;
  return {
    action: "swap",
    chain: "robinhood",
    steps: [...before, built.swap],
    summary: {
      from: { ...tokenRef(from), amount: units(amount, from.decimals) },
      to: { ...tokenRef(to), expectedOut: units((out * BigInt(10_000 - feeBps)) / 10_000n, to.decimals), minimumOut: units(minOut, to.decimals) },
      fee: { bps: feeBps, percent: feePct(feeBps), amount: units((out * BigInt(feeBps)) / 10_000n, to.decimals), token: to.symbol, to: D.FEE_TO, how: `taken by Uniswap's router from the ${to.symbol} the swap brings` },
      route: {
        venue: "uniswap", router: D.UNIVERSAL_ROUTER,
        hops: built.route.hops.map((h) => ({
          from: h.tokenIn === D.NATIVE ? "ETH" : h.tokenIn, to: h.tokenOut === D.NATIVE ? "ETH" : h.tokenOut,
          ...(h.pool.v === 3 ? { version: 3, pool: h.pool.address, feeTier: h.pool.fee } : { version: 4, poolKey: h.pool.key }),
        })),
      },
      priceCheck: {
        reference: from.priceFrom === "robinhood" || to.priceFrom === "robinhood" ? "robinhood quote (bid sold, ask bought)" : "chainlink",
        fromPrice: units(pIn, 8), toPrice: units(pOut, 8), fairOut: units(fair, to.decimals), quotedOut: units(out, to.decimals),
        underBps: underBps(out, fair), bandBps: band, overLimitBps: D.RH_OVER_BPS, result: "within the band",
      },
      simulation: built.got === null ? { ran: false } : { ran: true, paidToWallet: units(built.got, to.decimals), swapGasLimit: built.gas.toString() },
      slippageBps: D.SLIPPAGE_BPS,
      deadline: Number(deadline),
    },
    validUntil: Number(deadline),
    notes: [
      "send the steps in order from wallet, each once the one before has confirmed",
      ...(built.gas ? [`give the swap step a gas limit of ${built.gas} (its simulation's use plus 30%)`] : []),
      ...(before.length ? ["the approvals are for the exact amount: if you drop the plan, set the token's approval to Permit2 back to 0"] : []),
      ...(stock && !stock.priceOk ? ["the stock market looks closed: a trade may be refused until prices move again"] : []),
      "after validUntil the router refuses the swap: build the plan again rather than send it late",
    ],
  };
}

// ── Between the chains: Relay ──────────────────────────────────────────────────────────────────

class RelayError extends Error {}
class BridgeRefused extends Error {}
const CHAIN_ID = { base: 8453, robinhood: 4663, ethereum: 1, bnb: 56 };
const ORDER_V1_TYPES = {
  Order: [{ name: "version", type: "string" }, { name: "solverChainId", type: "string" }, { name: "solver", type: "address" }, { name: "salt", type: "uint256" }, { name: "inputs", type: "Input[]" }, { name: "output", type: "Output" }, { name: "fees", type: "Fee[]" }],
  Input: [{ name: "payment", type: "InputPayment" }, { name: "refunds", type: "InputRefund[]" }],
  InputPayment: [{ name: "chainId", type: "string" }, { name: "currency", type: "bytes" }, { name: "amount", type: "uint256" }, { name: "weight", type: "uint256" }],
  InputRefund: [{ name: "chainId", type: "string" }, { name: "recipient", type: "bytes" }, { name: "currency", type: "bytes" }, { name: "minimumAmount", type: "uint256" }, { name: "deadline", type: "uint32" }, { name: "extraData", type: "bytes" }],
  Output: [{ name: "chainId", type: "string" }, { name: "payments", type: "OutputPayment[]" }, { name: "deadline", type: "uint32" }, { name: "calls", type: "bytes[]" }, { name: "extraData", type: "bytes" }],
  OutputPayment: [{ name: "recipient", type: "bytes" }, { name: "currency", type: "bytes" }, { name: "minimumAmount", type: "uint256" }, { name: "expectedAmount", type: "uint256" }],
  Fee: [{ name: "recipientChainId", type: "string" }, { name: "recipient", type: "bytes" }, { name: "currencyChainId", type: "string" }, { name: "currency", type: "bytes" }, { name: "amount", type: "uint256" }],
};
function relayOrderId(o) {
  if (o?.version !== "v1") return null;
  const hex = (v) => {
    if (typeof v !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(v)) throw new Error("not hex");
    return v.toLowerCase();
  };
  const int = (v) => {
    if (typeof v !== "string" || !/^(\d+|0x[0-9a-fA-F]{1,64})$/.test(v)) throw new Error("not a number");
    return BigInt(v);
  };
  const u32 = (v) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error("not a uint32");
    return v;
  };
  const str = (v) => {
    if (typeof v !== "string") throw new Error("not a string");
    return v;
  };
  const out = o.output ?? {};
  return hashStruct({
    types: ORDER_V1_TYPES,
    primaryType: "Order",
    data: {
      version: "v1", solverChainId: str(o.solverChainId), solver: getAddress(str(o.solver)), salt: int(o.salt),
      inputs: (o.inputs ?? []).map((i) => ({
        payment: { chainId: str(i.payment?.chainId), currency: hex(i.payment?.currency), amount: int(i.payment?.amount), weight: int(i.payment?.weight) },
        refunds: (i.refunds ?? []).map((r) => ({ chainId: str(r.chainId), recipient: hex(r.recipient), currency: hex(r.currency), minimumAmount: int(r.minimumAmount), deadline: u32(r.deadline), extraData: hex(r.extraData) })),
      })),
      output: {
        chainId: str(out.chainId),
        payments: (out.payments ?? []).map((p) => ({ recipient: hex(p.recipient), currency: hex(p.currency), minimumAmount: int(p.minimumAmount), expectedAmount: int(p.expectedAmount) })),
        deadline: u32(out.deadline), calls: (out.calls ?? []).map(hex), extraData: hex(out.extraData),
      },
      fees: (o.fees ?? []).map((f) => ({ recipientChainId: str(f.recipientChainId), recipient: hex(f.recipient), currencyChainId: str(f.currencyChainId), currency: hex(f.currency), amount: int(f.amount) })),
    },
  });
}
const relayUnits = (v, what) => {
  if (typeof v !== "string" || !/^\d+$/.test(v)) throw new RelayError(`the bridge sent an unreadable ${what}. try again.`);
  return BigInt(v);
};
const dollarsOf = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
async function bridgeQuote(user, from, to, amount) {
  const got = await getJson(`${D.RELAY_API}/quote`, 15_000, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      user, recipient: user, tradeType: "EXACT_INPUT", amount: amount.toString(), slippageTolerance: String(D.BRIDGE_SLIPPAGE_BPS),
      originChainId: CHAIN_ID[from.chain], destinationChainId: CHAIN_ID[to.chain], originCurrency: from.address, destinationCurrency: to.address,
      appFees: [{ recipient: D.FEE_TO, fee: String(D.BRIDGE_FEE_BPS) }],
    }),
  });
  if (!got) throw new RelayError("the bridge didn't answer. try again in a moment.");
  if (!got.ok) {
    const m = String(got.body?.message ?? "");
    throw new RelayError(got.status === 429 ? "the bridge is busy. try again in a moment." : /amount|small|minimum|liquidity|route/i.test(m) ? "the bridge can't take that amount right now. try another." : "the bridge couldn't quote this right now. try again.");
  }
  const raw = got.body;
  const deposit = raw.steps?.find((s) => s.id === "deposit");
  const item = deposit?.items?.[0]?.data;
  const orderId = raw.protocol?.v2?.orderId;
  if (!deposit?.requestId || !isHex(deposit.requestId) || !item?.to || !isAddress(item.to) || typeof item.data !== "string" || !isHex(item.data) || !orderId || !isHex(orderId)) {
    throw new RelayError("the bridge sent no deposit to make. try again.");
  }
  return {
    raw, requestId: deposit.requestId, orderId,
    deposit: { to: item.to, data: item.data, value: item.value ? relayUnits(item.value, "deposit") : 0n, chainId: Number(item.chainId) },
    out: relayUnits(raw.details?.currencyOut?.amount, "payout"),
    min: relayUnits(raw.details?.currencyOut?.minimumAmount, "minimum"),
    appFee: raw.fees?.app?.amount ? relayUnits(raw.fees.app.amount, "fee") : 0n,
    outUsd: dollarsOf(raw.details?.currencyOut?.amountUsd), inUsd: dollarsOf(raw.details?.currencyIn?.amountUsd),
    relayFeeUsd: dollarsOf(raw.fees?.relayer?.amountUsd), seconds: dollarsOf(raw.details?.timeEstimate),
  };
}
const bridgeMaxShort = (from, to) => (isEthB(from) || isEthB(to) ? D.BRIDGE_MAX_SHORT_ETH_BPS : D.BRIDGE_MAX_SHORT_BPS);
const bridgeFloor = (from, to, fairOut) => (fairOut * BigInt(10_000 - bridgeMaxShort(from, to))) / 10_000n;
function bridgeShortfall(q, from, to, fairOut) {
  if (q.min >= bridgeFloor(from, to, fairOut)) return null;
  return q.inUsd > 0 && q.relayFeeUsd / q.inUsd > 0.01 ? "small" : "under";
}
/** What `amount` of `from` is worth in `to`'s units: one to one between the dollars (each at its own decimals: BNB Chain's
 *  USDT has 18), Chainlink's ETH price across. */
function bridgeFairOut(from, to, amount, ethPrice8) {
  if (isEthB(from) === isEthB(to)) return isEthB(from) ? amount : (amount * 10n ** BigInt(to.decimals)) / 10n ** BigInt(from.decimals);
  if (ethPrice8 === 0n) return 0n;
  return isEthB(from)
    ? (amount * ethPrice8 * 10n ** BigInt(to.decimals)) / 10n ** 26n
    : (amount * 10n ** 26n) / (ethPrice8 * 10n ** BigInt(from.decimals));
}
/** What `amount` of `t` is worth in dollars, 6 decimals. */
const bridgeUsd6 = (t, amount, ethPrice8) => (isEthB(t) ? (amount * ethPrice8) / 10n ** 20n : (amount * 1_000_000n) / 10n ** BigInt(t.decimals));
/** Relay's quote held to what was asked. */
function checkBridge(q, want) {
  const chainId = CHAIN_ID[want.from.chain];
  for (const s of q.raw.steps ?? []) {
    if (s.kind !== "transaction" || (s.id !== "approve" && s.id !== "deposit")) throw new BridgeRefused(`the bridge asked for a ${s.id} step`);
    for (const it of s.items ?? []) {
      if (Number(it.data?.chainId) !== chainId) throw new BridgeRefused("the bridge asked for a transaction on another chain");
      if (!same(it.data?.from, want.user)) throw new BridgeRefused("the bridge built a transaction for another wallet");
    }
  }
  if (q.raw.details?.recipient && !same(q.raw.details.recipient, want.user)) throw new BridgeRefused("the bridge would pay another wallet");
  const d = q.deposit;
  if (d.chainId !== chainId) throw new BridgeRefused("the deposit is on another chain");
  if (!same(d.to, D.RELAY_DEPOSITORY)) throw new BridgeRefused("the deposit goes somewhere other than relay's depository");
  if (d.value !== (isEthB(want.from) ? want.amount : 0n)) throw new BridgeRefused("the deposit carries the wrong amount of eth");
  let call;
  try {
    call = decodeFunctionData({ abi: depositoryAbi, data: d.data });
  } catch {
    throw new BridgeRefused("the deposit doesn't read");
  }
  let id;
  if (isEthB(want.from)) {
    if (call.functionName !== "depositNative") throw new BridgeRefused("the deposit is not an eth deposit");
    const [depositor, depositId] = call.args;
    if (!same(depositor, want.user)) throw new BridgeRefused("the deposit is for another wallet");
    id = depositId;
  } else {
    if (call.functionName !== "depositErc20") throw new BridgeRefused("the deposit is not a token deposit");
    const [depositor, token, a, depositId] = call.args;
    if (!same(depositor, want.user) || !same(token, want.from.address) || a !== want.amount) throw new BridgeRefused("the deposit is for another wallet, token or amount");
    id = depositId;
  }
  if (!same(id, q.orderId)) throw new BridgeRefused("the deposit funds another order");
  const v2 = q.raw.protocol?.v2;
  let hashed = null;
  try {
    hashed = v2?.orderData ? relayOrderId(v2.orderData) : null;
  } catch {
    hashed = null;
  }
  if (!hashed || !same(hashed, id)) throw new BridgeRefused("the bridge's order doesn't match its deposit");
  const pd = v2?.paymentDetails;
  if (!pd || pd.chainId !== want.from.chain || !same(pd.depository, D.RELAY_DEPOSITORY) || !same(pd.currency, want.from.address) || pd.amount !== want.amount.toString()) {
    throw new BridgeRefused("the order takes its payment somewhere else");
  }
  const order = v2?.orderData;
  if (order?.output?.chainId !== want.to.chain) throw new BridgeRefused("the order pays on another chain");
  const payments = order?.output?.payments ?? [];
  if (!payments.length || payments.some((p) => !same(p.recipient, want.user) || !same(p.currency, want.to.address))) throw new BridgeRefused("the order would pay another wallet or token");
  if ((order?.output?.calls ?? []).length) throw new BridgeRefused("the order carries calls");
  const inputs = order?.inputs ?? [];
  // fees inside the order itself, besides the app fee the quote states: none in any quote seen (the API's own check)
  if ((order?.fees ?? []).length) throw new BridgeRefused("the order carries fees of its own");
  if (!inputs.length || inputs.some((i) => i.payment?.chainId !== want.from.chain || !same(i.payment?.currency, want.from.address) || i.payment?.amount !== want.amount.toString())) throw new BridgeRefused("the order takes another token or amount");
  // or on the other chain in what was sent, as Relay refunds between Base and Ethereum (ETH for ETH, USDC for USDC)
  const sentThere = D.BRIDGE_TOKENS.find((b) => b.chain === want.to.chain && b.symbol === want.from.symbol)?.address;
  const refundOk = (r) => same(r.recipient, want.user) && ((r.chainId === want.from.chain && same(r.currency, want.from.address)) || (r.chainId === want.to.chain && (same(r.currency, want.to.address) || (sentThere !== undefined && same(r.currency, sentThere)))));
  if (inputs.some((i) => (i.refunds ?? []).some((r) => !refundOk(r)))) throw new BridgeRefused("the order would refund another wallet");
  if (!same(q.raw.fees?.app?.currency?.address, want.from.address) || q.appFee * 10_000n < want.amount * BigInt(D.BRIDGE_FEE_BPS - 1)) throw new BridgeRefused("the bridge left out our fee");
  const orderMin = payments.reduce((s, p) => s + (typeof p.minimumAmount === "string" && /^\d+$/.test(p.minimumAmount) ? BigInt(p.minimumAmount) : 0n), 0n);
  if (q.min === 0n || orderMin < q.min) throw new BridgeRefused("the bridge guarantees no payout");
  if (want.fairOut === 0n) throw new BridgeRefused("no recent eth price right now. try again later.");
  const sf = bridgeShortfall(q, want.from, want.to, want.fairOut);
  if (sf) throw new BridgeRefused(sf === "small" ? "too small to bridge - the bridge's own cost is too much of it." : "the bridge pays too far under the price right now. try another amount or try later.");
  return { call };
}

/** What a bridge from Robinhood Chain, Ethereum or BNB Chain needs for its own gas over any ETH it sends. */
const BRIDGE_GAS = 2n * 250_000n;
const contractCode = (code) => !!code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100");
const endRef = (t) => ({ chain: t.chain, token: t.symbol, address: t.address === D.NATIVE ? null : t.address });

/**
 * ETH's price for a bridge, as the API reads it: the Robinhood Chain boxes' feed on your Robinhood Chain client; without
 * one, Base's Chainlink feed on your Base client (an hour old at most). 0 with neither. `onBase` (a bridge leaving Base,
 * Ethereum or BNB Chain - any but Robinhood Chain, 1 Dec 2026): Base's feed only, as the API and verify.mjs price it.
 */
async function bridgeEthPrice(clients, onBase = false) {
  if (!onBase && (clients?.robinhood || clients?.[4663])) return rhEthPriceNow(clientFor(clients, "robinhood")).catch(() => 0n);
  if (!(clients?.base || clients?.[8453])) return 0n;
  const pub = clientFor(clients, "base");
  const [[, answer, , at], head] = await Promise.all([pub.readContract({ address: D.BASE_ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" }), pub.getBlock({ blockTag: "latest" })]);
  return answer > 0n && head.timestamp - at <= BigInt(D.BASE_ETH_FEED_MAX_AGE_S) ? answer : 0n;
}

/**
 * Money between two chains through Relay, never from a contract wallet, as the API builds it: Base and Robinhood Chain, and
 * Ethereum (ETH, USDC, USDT) and BNB Chain (USDT) with either of them - $10 at least from Ethereum, the
 * network fee there the wallet's own (ETH; BNB on BNB Chain), Ethereum USDT's approval set to 0 first when one is left.
 * `quoteOnly`: Relay's quote for the quote wallet, held to the same checks, no wallet read.
 */
async function bridgePlan(clients, wallet, from, to, amount, regular, quoteOnly = false) {
  const bf = from.bridge;
  const bt = to.bridge;
  const pub = clientFor(clients, from.chain);
  const outer = isOuter(from.chain) || isOuter(to.chain);
  const otherPub = outer && !quoteOnly ? clientFor(clients, to.chain) : null;
  const priced = isEthB(bf) !== isEthB(bt);
  const ethPriced = priced || (from.chain === "ethereum" && isEthB(bf));
  // Base's feed whenever the money doesn't leave Robinhood Chain, as verify.mjs reads it (verification review, 1 Dec 2026:
  // a bridge leaving Base read Robinhood Chain's)
  const ethOnBase = from.chain !== "robinhood";
  const [code, otherCode, nonce, have, head, ethPrice8] = await Promise.all([
    quoteOnly ? undefined : pub.getCode({ address: wallet }),
    otherPub ? otherPub.getCode({ address: wallet }) : undefined,
    quoteOnly ? 1 : pub.getTransactionCount({ address: wallet }),
    quoteOnly ? amount : isEthB(bf) ? pub.getBalance({ address: wallet }) : balanceOf(pub, bf.address, wallet),
    pub.getBlock({ blockTag: "latest" }),
    ethPriced ? bridgeEthPrice(clients, ethOnBase).catch(() => 0n) : 0n,
  ]);
  if (contractCode(code) || contractCode(otherCode)) {
    throw refuse("contract_wallet", "bridging needs a regular wallet: a smart contract wallet's address on one chain is not its own on the other, so what the bridge pays there would be stuck.");
  }
  if (!quoteOnly && (!code || code === "0x") && nonce === 0 && !regular) {
    throw refuse("confirm_regular_wallet", `this wallet has sent nothing on ${where(from.chain)} yet, so it could be a smart wallet not deployed so far, whose address on the other chain nobody controls. ask your human which it is: only if they say it is a regular wallet (a private key), send the same request with "regularWallet": true.`, 409);
  }
  if (ethPriced && ethPrice8 === 0n) throw refuse("no_price", "no recent eth price right now. try again later.", 503);
  if (from.chain === "ethereum" && bridgeUsd6(bf, amount, ethPrice8) < BigInt(D.ETHEREUM_MIN_USD) * 1_000_000n) {
    throw refuse("too_small", `the least you can bridge from Ethereum is $${D.ETHEREUM_MIN_USD}: its network fee makes less pointless`);
  }
  if (have < amount) throw short(from, have, amount);
  const q = await bridgeQuote(wallet, bf, bt, amount).catch((e) => {
    if (e instanceof RelayError) throw refuse("bridge_unavailable", e.message, 503);
    throw e;
  });
  const fairOut = bridgeFairOut(bf, bt, amount, ethPrice8);
  let call;
  try {
    ({ call } = checkBridge(q, { user: wallet, from: bf, to: bt, amount, fairOut }));
  } catch (e) {
    if (e instanceof BridgeRefused) throw refuse("bridge_refused", e.message, 409);
    throw e;
  }
  const gas = from.chain === "bnb" ? "BNB" : "ETH";
  if (from.chain !== "base" && !quoteOnly) {
    const [native, gasPrice] = await Promise.all([pub.getBalance({ address: wallet }), pub.getGasPrice()]);
    if (native < (isEthB(bf) ? amount : 0n) + gasPrice * BRIDGE_GAS) {
      throw refuse("insufficient_balance", from.chain === "robinhood" ? "not enough eth on Robinhood Chain to pay the network fee." : `not enough ${gas} on ${where(from.chain)} to pay the network fee.`);
    }
  }
  const steps = [];
  const left = !isEthB(bf) && !quoteOnly ? await allowanceOf(pub, bf.address, wallet, D.RELAY_DEPOSITORY) : 0n;
  const approving = !isEthB(bf) && !quoteOnly && left < amount;
  const usdtReset = approving && from.chain === "ethereum" && same(bf.address, D.ETH_USDT) && left > 0n;
  if (usdtReset) steps.push(step(from.chain, { to: bf.address, abi: erc20Abi, functionName: "approve", args: [D.RELAY_DEPOSITORY, 0n] }, "set USDT's approval for Relay's Depository to 0 first (Ethereum's USDT refuses a new amount over one that isn't 0)"));
  if (approving) steps.push(step(from.chain, { to: bf.address, abi: erc20Abi, functionName: "approve", args: [D.RELAY_DEPOSITORY, amount] }, `approve exactly ${amt(amount, from)} for Relay's Depository`));
  steps.push(step(from.chain, { to: D.RELAY_DEPOSITORY, abi: depositoryAbi, functionName: call.functionName, args: call.args, value: q.deposit.value }, `deposit ${amt(amount, from)} with Relay${outer ? ` on ${where(from.chain)}` : ""} for at least ${amt(q.min, to)} on ${where(to.chain)}`));
  const validUntil = head.timestamp + BRIDGE_VALID_S;
  return {
    action: "bridge",
    chain: from.chain,
    steps,
    summary: {
      from: { ...endRef(from), chainId: CHAIN_ID[from.chain], amount: units(amount, from.decimals) },
      to: { ...endRef(to), chainId: CHAIN_ID[to.chain], expectedOut: units(q.out, to.decimals), minimumOut: units(q.min, to.decimals) },
      fee: { bps: D.BRIDGE_FEE_BPS, percent: feePct(D.BRIDGE_FEE_BPS), amount: units(q.appFee, from.decimals), token: from.symbol, to: D.FEE_TO, how: "Relay's app fee, out of the deposit, credited to the fee wallet", relayFeeUsd: q.relayFeeUsd.toString() },
      networkFee: { chain: from.chain, paidIn: gas },
      route: { venue: "relay", depository: D.RELAY_DEPOSITORY, requestId: q.requestId, orderId: q.orderId, order: q.raw.protocol.v2.orderData, follow: `https://relay.link/transaction/${q.requestId}`, status: `https://api.relay.link/intents/status/v3?requestId=${q.requestId}`, seconds: q.seconds },
      priceCheck: {
        reference: priced ? (ethOnBase ? "chainlink eth/usd (Base's feed)" : "chainlink eth/usd (Robinhood Chain boxes' feed)") : isEthB(bf) ? "eth for eth" : "a dollar for a dollar",
        ...(ethPriced ? { ethPrice: units(ethPrice8, 8) } : {}),
        fairOut: units(fairOut, to.decimals), floor: units(bridgeFloor(bf, bt, fairOut), to.decimals), guaranteedOut: units(q.min, to.decimals),
        maxShortBps: bridgeMaxShort(bf, bt), result: "the guaranteed minimum is within the limit",
        ...(from.chain === "ethereum" ? { leastUsd: String(D.ETHEREUM_MIN_USD) } : {}),
      },
      slippageBps: D.BRIDGE_SLIPPAGE_BPS,
    },
    validUntil: Number(validUntil),
    notes: [
      "send the steps in order from wallet, each once the one before has confirmed",
      ...(outer ? [`every step is on ${where(from.chain)} (chainId ${CHAIN_ID[from.chain]}): its network fee is the wallet's own, in ${gas}`] : []),
      ...(usdtReset ? ["Ethereum's USDT refuses a new approval over one that isn't 0: the first step sets it to 0, the next to the exact amount"] : []),
      ...(approving ? ["the approval is for the exact amount: if you drop the plan, set it back to 0"] : []),
      "Relay's quote is a price of the moment: send the deposit before validUntil or build the plan again",
      "a solver pays the other chain usually within seconds, sometimes a few minutes; an order nobody fills is refunded to this wallet",
      "follow it by requestId at the status link",
    ],
  };
}
