// Gift boxes' market and buy, read on your own Base client: what the agent API reads and builds for a gift (router v2's
// market, routes and calls), here on yours. Shared by
// gifts.mjs and baskets.mjs: the same fee, prices, minimums and routes, the same quotes with the same 0.5% margin, the same
// calls. Only router v2 (the router verify.mjs pins): a market where it is off is "unavailable", as the agent API's is.
import {
  decodeErrorResult, encodeAbiParameters, encodePacked, erc20Abi, getAddress, keccak256, parseAbi, toBytes, zeroAddress, zeroHash,
} from "viem";
import { MONEY, PINNED, ETH_USD_FEED, QUOTERS } from "../verify.mjs";
import { GiftedStockError, MULTICALL_BATCH, refuse, revertOf, simFailure, simulateOrSkip, units } from "./core.mjs";
import { cleanNote } from "./note.mjs";

// ── contracts and tokens ───────────────────────────────────────────────────────────────────────────────────────

export const GIFTS_V2 = PINNED[8453].giftBox;
export const GIFT_ROUTER_V2 = PINNED[8453].giftRouter;
/** The gift routers before v2: never paid through here, but never a gift's recipient either (`notAWallet`). */
const OLD_ROUTERS = ["0x6f5a51E27452e5e6873cE9b253a0BF1f4145607B", "0x3E77DC9418fF126B6605dC8aCb2Fb43ce8aE8a64"];
export const ETH = zeroAddress;
export const USDC = MONEY[8453].address;
export const WETH = MONEY[8453].weth;
export const GATE_ANYONE = 0;
export const GATE_SIGNED = 1;
export const GATE_LIST = 2;
export const VERIFIED_RULE = keccak256(toBytes("gifted-stock verified v1"));
/** The address Gifted Stock's verifier signs verified-only claims with (legacy/addresses.md "Gift verifier"): a
 *  verified-only link can be made only while the gift box names it. */
export const GIFT_VERIFIER = "0xa0841eAe697d1a0c31B7Ddc05B977850597C1E50";
export const V2_MAX_LINK = 100_000;
export const V2_MAX_DIRECT = 100;
/** What a gift or a basket pays on top in all. */
export const TOTAL_FEE_BPS = 250;
const SLIPPAGE_BPS = 50;

/** Every token gift boxes take, in its order. */
export const GIFT_TOKENS = [
  ["ETH", ETH, 18, true], ["USDC", USDC, 6, true],
  ["AMDc", "0xB2000000000000000000000d8Ce462E99ee7A47B"], ["ANTc", "0xb20000000000000000000016e38FD364d271Ba28"],
  ["BEc", "0xb20000000000000000000016f9dfe862feBA122b"], ["PFEc", "0xB20000000000000000000018FE7eC7d6DfeeB528"],
  ["TSLAc", "0xb2000000000000000000001e800a7f5189430cD0"], ["SOUNc", "0xB2000000000000000000002137743D4a01Fe4e88"],
  ["HTZc", "0xb2000000000000000000002601C5C94F435da168"], ["GOOGLc", "0xb2000000000000000000002D0BA3164cc74f58B7"],
  ["ORCLc", "0xb200000000000000000000347AFbA223D7B6b63C"], ["SNDKc", "0xb200000000000000000000397293Cb8cda9a10c5"],
  ["DJTc", "0xb200000000000000000000428E3a3eebBb20692B"], ["HIMSc", "0xB20000000000000000000043a599976181Bcf336"],
  ["WENc", "0xB20000000000000000000044E3CD7a0E1028E57a"], ["PYPLc", "0xb200000000000000000000450ad3abE5d4846c6E"],
  ["MSTRc", "0xb2000000000000000000004884b426556b92883d"], ["BIRDc", "0xB200000000000000000000535fE96f18204BFD96"],
  ["NFLXc", "0xb20000000000000000000058B8c947e44011dFE6"], ["RBLXc", "0xB2000000000000000000005bd7AE89b9E6189Bb5"],
  ["RDDTc", "0xb20000000000000000000066242d4067724cB7A1"], ["GMEc", "0xb2000000000000000000007790ed6E48e06eD935"],
  ["NVDAc", "0xb20000000000000000000078ee7ce2fE4908108C"], ["SPCXc", "0xb2000000000000000000007b9fcbd005511aCBd5"],
  ["PLTRc", "0xb2000000000000000000007d16372840dF4dAbbe"], ["METAc", "0xb2000000000000000000008bC8786B856E61707C"],
  ["PMc", "0xB2000000000000000000008FC2A8C23cf5937b66"], ["PTONc", "0xB2000000000000000000009272A491812842Aa84"],
  ["DUOLc", "0xb200000000000000000000A613D12dEAfBBb1Db7"], ["MSFTc", "0xB200000000000000000000Ab99cFa739E253872B"],
  ["ASTSc", "0xB200000000000000000000B1a29cF17A1819288a"], ["AAPLc", "0xb200000000000000000000C2e324d24d7eEcd1fb"],
  ["NVAXc", "0xB200000000000000000000C597c476FCf9Aed3a8"], ["QUBTc", "0xb200000000000000000000CA425ab42e07C35bC3"],
  ["AMZNc", "0xb200000000000000000000d9192b6B456483C2E8"], ["MRNAc", "0xB200000000000000000000e215e9B76ecBA02468"],
  ["MRVLc", "0xB200000000000000000000eC3c4c7395Cc609813"], ["LLYc", "0xB200000000000000000000f1a0F91e34892E4718"],
  ["CAKEc", "0xb200000000000000000000f215E4C890CFb7176B"], ["TTWOc", "0xB200000000000000000000f720C26062Bc3067Da"],
  ["AVGOc", "0xB200000000000000000000Fc737aeA6196aB5a4c"], ["MUc", "0xb200000000000000000000Fd2f87532B90095211"],
  ["CRCLc", "0xB20000000000000000000019f6E7C675b73C2e4D"], ["INTCc", "0xB2000000000000000000004AFF16039bA04bdFBc"],
  ["SKHYc", "0xb200000000000000000000187f7071D6E321a7d2"],
  ["VVV", "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", 18, true], ["DRB", "0x3ec2156D4c0A9CBdAB4a016633b7BcF6a8d68Ea2", 18, true],
  ["cbBTC", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", 8, true], ["cbXRP", "0xcb585250f852C6c6bf90434AB21A00f02833a4af", 6, true],
  ["AXIS", "0x5bE75e3b0aFf5D1A042A5363Ae36AcB1d6d755ea", 18, true], ["BNKR", "0x22aF33FE49fD1Fa80c7149773dDe5890D3c76F3b", 18, true],
  ["CLANKER", "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb", 18, true], ["AERO", "0x940181a94A35A4569E4529A3CDfB74e38FD98631", 18, true],
  ["VIRTUAL", "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", 18, true], ["MORPHO", "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", 18, true],
  ["AI12", "0x081e791D7D81C1e109f6Df7B868eC11006764Cd8", 18],
].map(([ticker, address, decimals = 8, crypto = false]) => ({ ticker, address, decimals, crypto }));
/** The index tokens: no pool, priced at the feed the boxes pay them at. */
const BASE_INDEXES = [{ token: "0x081e791D7D81C1e109f6Df7B868eC11006764Cd8", adapter: "0x87E9BC22A8be6276F47b6DD96f3C27259CB5cA62" }];

export const tokenOf = (address) => GIFT_TOKENS.find((t) => t.address.toLowerCase() === String(address).toLowerCase());
export const tokenByTicker = (ticker) => GIFT_TOKENS.find((t) => t.ticker === ticker);

// ── ABIs ───────────────────────────────────────────────────────────────────────────────────────────────────────

const CORE_ERRORS = [
  "error ZeroAddress()", "error BadParams()", "error IsPaused()", "error BadItems()", "error ItemsNotSorted()", "error BadBoxes()",
  "error BadRecipients()", "error BadGate()", "error GateNeedsLink()", "error NoVerifier()", "error BadDesign()", "error BadTimes()",
  "error FrontendFeeTooHigh()", "error NotRouter()", "error NoModule()", "error BadModule()", "error FeeAboveQuote(uint32 feeBps)",
  "error TokenNotAllowed(address token)", "error BelowMinimum(address token)", "error ShortTransfer(address token)",
  "error WrongEth(uint256 expected)", "error NotALink(uint256 batchId)", "error NotCreator(uint256 batchId)",
  "error NoneLeft(uint256 batchId)", "error AlreadyClaimed(uint256 batchId)", "error ClaimClosed(uint256 batchId)",
  "error BadLinkSignature()", "error BadVerifierSignature()", "error NotOnList()", "error SignatureExpired()", "error DeadlineTooFar()",
  "error BadIds()", "error NotHolder(uint256 tokenId)", "error NotSealed(uint256 tokenId)", "error TokenPaused(address token)",
  "error NothingPending()", "error Soulbound(uint256 tokenId)", "error NoBatch(uint256 batchId)",
];
const STRUCTS = [
  "struct Item { address token; uint256 amount; }",
  "struct Options { address linkKey; uint8 gateKind; bytes32 gate; bytes32 design; bytes32 messageHash; uint40 claimFrom; uint40 claimUntil; address frontend; uint16 frontendBps; uint32 maxFeeBps; }",
];
export const giftsAbi = parseAbi([
  ...STRUCTS,
  ...CORE_ERRORS,
  "error EthSendFailed(address to)",
  "function reclaim(uint256 batchId, uint32 count, address to)",
  "function claim(uint256 batchId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof) returns (uint256 tokenId)",
  "function open(uint256[] ids)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function boxOf(uint256 tokenId) view returns (uint256 batchId, uint8 state)",
  "function settings() view returns (address feeWallet, uint32 feeBps, bool paused, address verifier, address renderer, uint8 maxSticker, uint256 boxesMade, uint256 batchesMade)",
  "function tokenRule(address token) view returns ((bool allowed, uint128 minPerBox))",
  "function isRouter(address router) view returns (bool)",
  "function batchOf(uint256 batchId) view returns (address creator, uint40 createdAt, uint8 gateKind, address linkKey, uint32 boxes, uint32 unclaimed, uint40 claimFrom, uint40 claimUntil, bytes32 gate, bytes32 design, bytes32 messageHash)",
  "function batchItems(uint256 batchId) view returns (Item[])",
  "function claimedBy(uint256 batchId, address wallet) view returns (bool)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
  "event BatchCreated(uint256 indexed batchId, address indexed creator, address indexed frontend, uint32 boxes, Options opt, Item[] items)",
  "event Claimed(uint256 indexed batchId, uint256 indexed tokenId, address indexed claimer)",
]);
export const routerV2Abi = parseAbi([
  ...STRUCTS,
  ...CORE_ERRORS,
  "error BadLegs()", "error BadPath(uint256 item)", "error BadVenue(uint256 item)", "error EthItem()", "error OverBudget(uint256 needed, uint256 budget)",
  "error Expired()", "error NoEth()", "error EthSendFailed()", "error EthSender()", "error BadApp()", "error NotOwner()", "error BadPools()",
  "error PoolNotListed(uint8 venue, address tokenA, address tokenB, uint24 param)", "error V4PoolNotListed(bytes32 poolId)",
  "error DeltaHook(address hooks)", "error NotPoolManager()", "error ShortFill()", "error NotLive()",
  "struct Leg { uint8 venue; bytes path; uint256 maxIn; }",
  "struct UsdcPermit { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct Pay { uint256 budget; uint256 deadline; uint8 ethVenue; bytes ethPath; UsdcPermit permit; }",
  "function buy(Item[] items, Leg[] legs, uint32 boxes, address[] recipients, Options opt, Pay pay) payable returns (uint256 batchId)",
  "function topUp(uint256 batchId, uint32 extra, Leg[] legs, uint32 maxFeeBps, address frontend, uint16 frontendBps, Pay pay) payable",
  "function poolListed(uint8 venue, address tokenA, address tokenB, uint24 param) view returns (bool)",
  "function v4PoolListed(bytes32 poolId) view returns (bool)",
  "function gifts() view returns (address)",
  "function usdc() view returns (address)",
  "function weth() view returns (address)",
  "function slipstream() view returns (address)",
  "function aero() view returns (address)",
  "function uniV3() view returns (address)",
  "function classic() view returns (address)",
  "function classicFactory() view returns (address)",
  "function poolManager() view returns (address)",
]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
const factoryAbi = parseAbi(["function getPool(address tokenA, address tokenB, int24 tickSpacing) view returns (address)"]);
const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, bool unlocked)"]);
const pathQuoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) view returns (uint256 amountOut, uint160[] a, uint32[] b, uint256 c)",
  "function quoteExactOutput(bytes path, uint256 amountOut) view returns (uint256 amountIn, uint160[] a, uint32[] b, uint256 c)",
]);
const aeroQuoterAbi = parseAbi([
  "function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut, uint160 a, uint32 b)",
  "function quoteExactOutputSingleV3(address pool, address tokenIn, uint256 amountOut, uint160 sqrtPriceLimitX96) view returns (uint256 amountIn, uint160 a, uint32 b)",
]);
const v4QuoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) view returns (uint256 amountOut, uint256 gasEstimate)",
  "function quoteExactOutputSingle(QuoteExactSingleParams params) view returns (uint256 amountIn, uint256 gasEstimate)",
]);
export const gifts = { address: GIFTS_V2, abi: giftsAbi };

// ── router v2's routes ──────────────────────────────────────────────────────────────────

const SLIPSTREAM = 0;
const AERO = 1;
const UNI_V3 = 2;
const UNI_V4 = 4;
/** The exchanges' contracts router v2 was built with, held against its own immutables before it is paid through (the
 *  mystery gift router's too, 1.7.0). */
export const EXCHANGES = {
  slipstream: PINNED[8453].aerodromeRouter,
  aero: PINNED[8453].aeroRouter,
  uniV3: PINNED[8453].uniswapRouter02,
  classic: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
  classicFactory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
  poolManager: "0x498581fF718922c3f8e6A244956aF099B2652b2b",
};
/** Aerodrome Slipstream's factory and spacings, Aero's spacings: only to price a token no route buys. */
const SLIP_FACTORY = "0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef";
const SLIP_SPACINGS = [1, 10, 50, 100, 200];
const AERO_SPACINGS = [1, 10, 50, 100, 150, 200, 250];

const poolKeyComponents = [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }];
const poolKeyType = [{ type: "tuple[]", components: poolKeyComponents }];
export const poolIdOf = (k) => keccak256(encodeAbiParameters([{ type: "tuple", components: poolKeyComponents }], [{ ...k }]));

function pathOf(venue, hops) {
  if (venue === UNI_V4) return encodeAbiParameters(poolKeyType, [hops.map((h) => ({ ...h.key }))]);
  const types = ["address"];
  const values = [hops[0].out];
  for (const h of hops) {
    types.push("uint24", "address");
    values.push(h.param, h.in);
  }
  return encodePacked(types, values);
}
/** An ETH payer's path: their USDC bought out of WETH along the route's hops reversed. */
function ethPayPath(r) {
  return pathOf(r.venue, [...r.hops].reverse().map((h) => ({ out: h.in, in: h.out, param: h.param, pool: h.pool })));
}

const AERO_STOCKS = [
  "0xb200000000000000000000C2e324d24d7eEcd1fb", "0xB2000000000000000000000d8Ce462E99ee7A47B", "0xb200000000000000000000d9192b6B456483C2E8",
  "0xB200000000000000000000Fc737aeA6196aB5a4c", "0xb20000000000000000000016f9dfe862feBA122b", "0xB20000000000000000000019f6E7C675b73C2e4D",
  "0xb2000000000000000000002D0BA3164cc74f58B7", "0xB20000000000000000000043a599976181Bcf336", "0xB2000000000000000000004AFF16039bA04bdFBc",
  "0xB200000000000000000000f1a0F91e34892E4718", "0xb2000000000000000000008bC8786B856E61707C", "0xB200000000000000000000e215e9B76ecBA02468",
  "0xB200000000000000000000eC3c4c7395Cc609813", "0xB200000000000000000000Ab99cFa739E253872B", "0xb2000000000000000000004884b426556b92883d",
  "0xb200000000000000000000Fd2f87532B90095211", "0xb20000000000000000000058B8c947e44011dFE6", "0xb20000000000000000000078ee7ce2fE4908108C",
  "0xb200000000000000000000347AFbA223D7B6b63C", "0xb2000000000000000000007d16372840dF4dAbbe", "0xb200000000000000000000187f7071D6E321a7d2",
  "0xb200000000000000000000397293Cb8cda9a10c5", "0xb2000000000000000000007b9fcbd005511aCBd5", "0xb2000000000000000000001e800a7f5189430cD0",
  "0xB200000000000000000000f720C26062Bc3067Da", "0xb20000000000000000000016e38FD364d271Ba28",
];
const T = Object.fromEntries(GIFT_TOKENS.map((t) => [t.ticker, t.address]));
const AXIS_KEY = { currency0: T.AXIS, currency1: USDC, fee: 100, tickSpacing: 1, hooks: "0xB0b24B89dB0dafbE43C5b40226b63A179f592880" };
const route = (venue, hops) => {
  const hs = hops.map(([out, param, inn]) => ({ out, in: inn, param }));
  return { venue, hops: hs, path: pathOf(venue, hs) };
};
const v4 = (keys, item) => {
  let want = item;
  const hops = keys.map((k) => {
    const out = want;
    want = k.currency0.toLowerCase() === out.toLowerCase() ? k.currency1 : k.currency0;
    return { out, in: want, param: k.fee, key: k };
  });
  return { venue: UNI_V4, hops, path: pathOf(UNI_V4, hops) };
};
const WETH_AERO = [WETH, 50, USDC];
const WETH_UNI = [WETH, 500, USDC];
/** Every route router v2 may be listed for, by lowercase token; WETH's are the ETH routes. */
const ROUTE_TABLE = Object.fromEntries([
  ...AERO_STOCKS.map((s) => [s.toLowerCase(), [route(AERO, [[s, 10, USDC]])]]),
  [T.cbBTC.toLowerCase(), [route(AERO, [[T.cbBTC, 50, USDC]])]],
  [T.cbXRP.toLowerCase(), [route(AERO, [[T.cbXRP, 100, WETH], WETH_AERO])]],
  [T.VVV.toLowerCase(), [route(AERO, [[T.VVV, 100, WETH], WETH_AERO])]],
  [T.DRB.toLowerCase(), [route(UNI_V3, [[T.DRB, 10_000, WETH], WETH_UNI])]],
  [T.AXIS.toLowerCase(), [v4([AXIS_KEY], T.AXIS), route(UNI_V3, [[T.AXIS, 3000, USDC]])]],
  [T.BNKR.toLowerCase(), [route(UNI_V3, [[T.BNKR, 10_000, WETH], WETH_UNI])]],
  [T.CLANKER.toLowerCase(), [route(UNI_V3, [[T.CLANKER, 10_000, WETH], WETH_UNI])]],
  [T.AERO.toLowerCase(), [route(UNI_V3, [[T.AERO, 3000, WETH], WETH_UNI])]],
  [T.VIRTUAL.toLowerCase(), [route(AERO, [[T.VIRTUAL, 100, WETH], WETH_AERO]), route(UNI_V3, [[T.VIRTUAL, 3000, USDC]])]],
  [T.MORPHO.toLowerCase(), [route(AERO, [[T.MORPHO, 200, WETH], WETH_AERO]), route(UNI_V3, [[T.MORPHO, 3000, WETH], WETH_UNI])]],
  [WETH.toLowerCase(), [route(AERO, [WETH_AERO]), route(SLIPSTREAM, [[WETH, 50, USDC]]), route(UNI_V3, [WETH_UNI])]],
]);

const forward = (r) => pathOf(r.venue, [...r.hops].reverse().map((h) => ({ out: h.in, in: h.out, param: h.param, pool: h.pool, key: h.key })));

/** What `amountOut` of a route's item costs in its last hop's token, on each exchange's own quoter. */
async function costOf(c, r, amountOut) {
  if (r.venue === SLIPSTREAM) return (await c.readContract({ address: QUOTERS.slipstream, abi: pathQuoterAbi, functionName: "quoteExactOutput", args: [r.path, amountOut] }))[0];
  if (r.venue === UNI_V3) return (await c.readContract({ address: QUOTERS.uniswapV3, abi: pathQuoterAbi, functionName: "quoteExactOutput", args: [r.path, amountOut] }))[0];
  let amount = amountOut;
  for (const h of r.hops) {
    if (r.venue === AERO) {
      if (!h.pool) throw new Error("no pool to quote");
      amount = (await c.readContract({ address: QUOTERS.aero, abi: aeroQuoterAbi, functionName: "quoteExactOutputSingleV3", args: [h.pool, h.in, amount, 0n] }))[0];
    } else if (r.venue === UNI_V4 && h.key) {
      const zeroForOne = h.key.currency1.toLowerCase() === h.out.toLowerCase();
      amount = (await c.readContract({ address: QUOTERS.uniswapV4, abi: v4QuoterAbi, functionName: "quoteExactOutputSingle", args: [{ poolKey: h.key, zeroForOne, exactAmount: amount, hookData: "0x" }] }))[0];
    } else throw new Error("this exchange has no quote here");
  }
  return amount;
}

/**
 * The quoter call for one step of a $100 probe (`amountIn` of USDC into a route's item): a Slipstream or Uniswap v3 route
 * is one path quote, an Aero or v4 route one quote per hop, its hops read backwards from USDC (hop `k` gets what hop
 * `k - 1` bought). Null where the route has no quote here (the probe is then 0, as a failed quote is).
 */
function probeCall(r, k, amountIn) {
  if (r.venue === SLIPSTREAM || r.venue === UNI_V3) {
    return k === 0 ? { address: r.venue === SLIPSTREAM ? QUOTERS.slipstream : QUOTERS.uniswapV3, abi: pathQuoterAbi, functionName: "quoteExactInput", args: [forward(r), amountIn] } : null;
  }
  const h = [...r.hops].reverse()[k];
  if (r.venue === AERO) return h.pool ? { address: QUOTERS.aero, abi: aeroQuoterAbi, functionName: "quoteExactInputSingleV3", args: [h.pool, h.in, amountIn, 0n] } : null;
  if (r.venue === UNI_V4 && h.key) {
    const zeroForOne = h.key.currency0.toLowerCase() === h.in.toLowerCase();
    return { address: QUOTERS.uniswapV4, abi: v4QuoterAbi, functionName: "quoteExactInputSingle", args: [{ poolKey: h.key, zeroForOne, exactAmount: amountIn, hookData: "0x" }] };
  }
  return null;
}
const hopsOfProbe = (r) => (r.venue === SLIPSTREAM || r.venue === UNI_V3 ? 1 : r.hops.length);
const callKey = (x) => `${x.address}|${x.functionName}|${JSON.stringify(x.args, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`.toLowerCase();

/**
 * `calls` in one multicall, each asked once however many routes share it (every WETH-paired token's USDC->WETH first hop is
 * the same quote), with `extra` reads at the end of the same request: [answers in `calls`' order, extra results].
 */
async function multicallOnce(c, calls, extra = []) {
  const uniq = [];
  const at = new Map();
  const index = calls.map((x) => {
    if (!x) return -1;
    const key = callKey(x);
    if (!at.has(key)) { at.set(key, uniq.length); uniq.push(x); }
    return at.get(key);
  });
  if (!uniq.length && !extra.length) return [calls.map(() => null), []];
  const res = await c.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: [...uniq, ...extra] });
  return [index.map((i) => (i < 0 ? null : res[i])), res.slice(uniq.length)];
}

/**
 * Every route's $100 probe, hop by hop, all routes at once: one request for the first hops (and `extra` reads beside them),
 * one for the second.
 */
async function probeAll(c, routes, amountIn, extra) {
  const out = routes.map(() => amountIn);
  const most = Math.max(0, ...routes.map(hopsOfProbe));
  let extraRes = [];
  for (let k = 0; k < most; k++) {
    const calls = routes.map((r, i) => (k < hopsOfProbe(r) && out[i] > 0n ? probeCall(r, k, out[i]) : null));
    const [res, more] = await multicallOnce(c, calls, k === 0 ? extra : []);
    if (k === 0) extraRes = more;
    routes.forEach((r, i) => {
      if (k >= hopsOfProbe(r) || out[i] === 0n) return;
      const x = res[i];
      const got = x?.status === "success" ? (Array.isArray(x.result) ? x.result[0] : x.result) : 0n;
      out[i] = typeof got === "bigint" ? got : 0n;
    });
  }
  return [out, extraRes];
}

/** An ETH payer's cost: the WETH that buys `usdcOut` along an ETH route read backwards. */
function ethCostOf(c, r, usdcOut) {
  const back = { venue: r.venue, hops: [...r.hops].reverse().map((h) => ({ out: h.in, in: h.out, param: h.param, pool: h.pool })), path: ethPayPath(r) };
  return costOf(c, back, usdcOut);
}

// ── the market (router v2) ───────────────────────────────────────────────────

/** A stock/USDC pool's price, 8 decimals, from its square root price. */
function poolPrice8(sqrtPriceX96, stock) {
  if (sqrtPriceX96 === 0n) return 0n;
  const q192 = 1n << 192n;
  const ratio = sqrtPriceX96 * sqrtPriceX96;
  return USDC.toLowerCase() < stock.toLowerCase() ? (10n ** 10n * q192) / ratio : (ratio * 10n ** 10n) / q192;
}

const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

const WIRED_FNS = ["gifts", "usdc", "weth", "slipstream", "aero", "uniV3", "classic", "classicFactory", "poolManager"];
const WIRED_WANT = [GIFTS_V2, USDC, WETH, EXCHANGES.slipstream, EXCHANGES.aero, EXCHANGES.uniV3, EXCHANGES.classic, EXCHANGES.classicFactory, EXCHANGES.poolManager];
const V2_PROBE_USDC = 100_000_000n;
const ALL_ROUTES = Object.entries(ROUTE_TABLE).flatMap(([token, rs]) => rs.map((r) => ({ token, r })));
const hopKey = (h) => `${h.out}${h.in}${h.param}`.toLowerCase();
const AERO_HOPS = [...new Map(ALL_ROUTES.filter(({ r }) => r.venue === AERO).flatMap(({ r }) => r.hops).map((h) => [hopKey(h), h])).values()];

/**
 * What the market is read from that needs nothing read before it, in one request: router v2 is the gift box's router and
 * was built with these exchanges, Base's USDC and WETH, as the API reads them; the gift box's settings and every token's
 * rule; ETH's and the indexes' feeds; router v2's listed pools and Aero's pools on its factory (v2Routes). Read twice
 * when it fails, as the API reads the wiring.
 */
async function firstReads(c) {
  const listedChecks = ALL_ROUTES.flatMap(({ r }) =>
    r.hops.map((h) =>
      r.venue === UNI_V4
        ? { address: GIFT_ROUTER_V2, abi: routerV2Abi, functionName: "v4PoolListed", args: [poolIdOf(h.key)] }
        : { address: GIFT_ROUTER_V2, abi: routerV2Abi, functionName: "poolListed", args: [r.venue, h.out, h.in, h.param] },
    ),
  );
  const parts = [
    ["wired", [{ ...gifts, functionName: "isRouter", args: [GIFT_ROUTER_V2] }, ...WIRED_FNS.map((functionName) => ({ address: GIFT_ROUTER_V2, abi: routerV2Abi, functionName }))]],
    ["settings", [{ ...gifts, functionName: "settings" }]],
    ["feed", [{ address: ETH_USD_FEED, abi: feedAbi, functionName: "latestRoundData" }]],
    ["indexRounds", BASE_INDEXES.map((x) => ({ address: x.adapter, abi: feedAbi, functionName: "latestRoundData" }))],
    ["rules", GIFT_TOKENS.map((t) => ({ ...gifts, functionName: "tokenRule", args: [t.address] }))],
    ["listed", listedChecks],
    ["found", AERO_HOPS.map((h) => ({ address: QUOTERS.aeroFactory, abi: factoryAbi, functionName: "getPool", args: [h.out, h.in, h.param] }))],
  ];
  const read = async () => {
    const res = await c.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: parts.flatMap(([, xs]) => xs) });
    const out = {};
    let i = 0;
    for (const [name, xs] of parts) { out[name] = res.slice(i, i + xs.length); i += xs.length; }
    // the wiring, the settings and ETH's price are needed: any of them unread is a failed read
    const bad = [...out.wired, ...out.settings, ...out.feed].find((x) => x.status !== "success");
    if (bad) throw bad.error ?? new Error("the market could not be read");
    return out;
  };
  try {
    return await read();
  } catch {
    return read().catch((e) => { throw simFailure(e); });
  }
}

/**
 * The market a gift is built from, read now on your client: the gift box's fee, fee wallet and pause, every token's rule
 * and minimum, ETH's Chainlink price, router v2's listed routes and the prices. A stock is priced at its USDC pool on the
 * route router v2 buys it through (the API prices it at its best pool on either exchange: the same pool in practice, read
 * up to ten minutes earlier there); a coin at its best route's $100 probe, as the API prices it. Three requests: what
 * needs nothing before it, the probes' first hops with the stock pools' prices, their second hops.
 */
export async function readMarket(c) {
  const f = await firstReads(c);
  const [isRouter, ...immutables] = f.wired.map((x) => x.result);
  if (isRouter !== true || !immutables.every((a, i) => same(a, WIRED_WANT[i]))) throw refuse("unavailable", "gift buying is not available right now; try again shortly", 503);
  const s = f.settings[0].result;
  const feed = f.feed[0].result;
  const rules = f.rules;
  const indexRounds = f.indexRounds.map((x) => (x.status === "success" ? x.result : null));
  // the routes router v2 lists, with Aero's pools, as the API reads them
  const poolOf = new Map(AERO_HOPS.map((h, i) => [hopKey(h), f.found[i].status === "success" ? f.found[i].result : null]));
  let k = 0;
  const kept = ALL_ROUTES
    .map(({ token, r }) => {
      const ok = r.hops.every(() => { const x = f.listed[k++]; return x.status === "success" && x.result === true; });
      if (!ok) return null;
      if (r.venue !== AERO) return { token, r };
      const hops = r.hops.map((h) => ({ ...h, pool: poolOf.get(hopKey(h)) ?? undefined }));
      return hops.every((h) => h.pool && !/^0x0{40}$/i.test(h.pool)) ? { token, r: { ...r, hops } } : null;
    })
    .filter(Boolean);
  // each stock router v2 may buy, at its pool's own price (slot0): read beside the probes' first hops, used only for a
  // stock whose route the probe kept
  const stockPoolOf = (stock) => kept.find((x) => x.token === stock.toLowerCase())?.r.hops[0]?.pool ?? null;
  const stockPools = AERO_STOCKS.map(stockPoolOf);
  const slotReads = stockPools.filter(Boolean).map((p) => ({ address: p, abi: poolAbi, functionName: "slot0" }));
  const [outs, slotRes] = await probeAll(c, kept.map((x) => x.r), V2_PROBE_USDC, slotReads);
  const all = {};
  const probes = {};
  const ranked = kept.map((x, i) => ({ ...x, out: outs[i] })).filter((x) => x.out > 0n).sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : 0));
  for (const { token, r, out } of ranked) {
    (all[token] ??= []).push(r);
    probes[token] ??= out;
  }
  let j = 0;
  const slots = stockPools.map((p) => (p ? slotRes[j++] : null));
  const prices = { [ETH]: Number(feed[1]) / 1e8, [USDC.toLowerCase()]: 1 };
  const ruleOf = (token) => { const r = rules[GIFT_TOKENS.findIndex((t) => same(t.address, token))]; return r?.status === "success" ? r.result : null; };
  BASE_INDEXES.forEach((x, i) => {
    const round = indexRounds[i];
    if (round && round[1] > 0n && ruleOf(x.token)?.allowed) prices[x.token.toLowerCase()] = Number(round[1]) / 1e8;
  });
  AERO_STOCKS.forEach((stock, i) => {
    // the pool router v2 buys it through, as ranked: none when its probe failed
    if (!stockPools[i] || !all[stock.toLowerCase()]?.length || slots[i]?.status !== "success") return;
    const p8 = poolPrice8(slots[i].result[0], stock);
    if (p8 > 0n) prices[stock.toLowerCase()] = Number(p8) / 1e8;
  });
  const refused = (token) => token !== ETH && ruleOf(token)?.allowed === false;
  const routes = {};
  const marks = {};
  for (const [token, rs] of Object.entries(all)) {
    const t = GIFT_TOKENS.find((x) => x.address.toLowerCase() === token);
    if (t && prices[token] === undefined && ruleOf(t.address)?.allowed !== false) prices[token] = 100 / (Number(probes[token]) / 10 ** t.decimals);
    if (token === WETH.toLowerCase() || !t || refused(t.address)) continue;
    routes[token] = rs;
    marks[token] = rs[0].hops[0].param;
  }
  const mins = {};
  GIFT_TOKENS.forEach((t, i) => {
    const r = rules[i];
    if (r.status === "success") mins[t.address === ETH ? ETH : t.address.toLowerCase()] = r.result.minPerBox.toString();
  });
  return {
    feeBps: Number(s[1]), feeWallet: s[0], paused: s[2], maxSticker: Number(s[5]), prices, pools: marks, router: GIFT_ROUTER_V2,
    refused: GIFT_TOKENS.filter((t) => refused(t.address)).map((t) => t.address.toLowerCase()), mins, verified: same(s[3], GIFT_VERIFIER),
    routes, ethRoutes: all[WETH.toLowerCase()] ?? [], rules: Object.fromEntries(GIFT_TOKENS.map((t, i) => [t.address.toLowerCase(), rules[i]])),
  };
}

/**
 * A price for a stock router v2 does not buy, read only when one is asked for: its USDC pool on either exchange holding the
 * most USDC. The API prices every stock from its pools; a stock with a pool but no route is then refused as not
 * buyable, one with none as having no price, and so here.
 */
export async function priceUnrouted(c, m, token) {
  const t = tokenOf(token);
  if (!t || t.crypto || m.prices[token.toLowerCase()] !== undefined) return;
  const pairs = [...SLIP_SPACINGS.map((ts) => [SLIP_FACTORY, ts]), ...AERO_SPACINGS.map((ts) => [QUOTERS.aeroFactory, ts])];
  const found = await c.multicall({ batchSize: MULTICALL_BATCH, contracts: pairs.map(([f, ts]) => ({ address: f, abi: factoryAbi, functionName: "getPool", args: [t.address, USDC, ts] })) }).catch(() => []);
  const pools = found.map((x) => (x.status === "success" && !/^0x0{40}$/i.test(x.result) ? x.result : null)).filter(Boolean);
  if (!pools.length) return;
  const both = await c.multicall({ batchSize: MULTICALL_BATCH, contracts: [
    ...pools.map((p) => ({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [p] })),
    ...pools.map((p) => ({ address: p, abi: poolAbi, functionName: "slot0" })),
  ] });
  const held = both.slice(0, pools.length);
  const slots = both.slice(pools.length);
  let best = null;
  pools.forEach((_, i) => {
    if (held[i].status !== "success" || slots[i].status !== "success") return;
    const p8 = poolPrice8(slots[i].result[0], t.address);
    if (p8 > 0n && (!best || held[i].result > best.usdc)) best = { usdc: held[i].result, p8 };
  });
  if (best) m.prices[token.toLowerCase()] = Number(best.p8) / 1e8;
}

// ── amounts ───────────────────────────────────────────────────────

export const priceOf = (m, token) => m.prices[token.toLowerCase()] ?? m.prices[token] ?? 0;
export const minOf = (m, token) => BigInt(m.mins[token === ETH ? ETH : token.toLowerCase()] ?? "0");
export const usdOfUnits = (n, decimals, price) => (Number(n) / 10 ** decimals) * price;
/** What `usd` buys of a token at `price`, in raw units, rounded down; 0 with no price. */
export function unitsOfUsd(usd, decimals, price) {
  if (!(price > 0) || !(usd > 0)) return 0n;
  const fixed = (usd / price).toFixed(Math.min(decimals, 18));
  const [i, f = ""] = fixed.split(".");
  return BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}
export const feeOn = (total, bps) => (total * BigInt(bps) + 9_999n) / 10_000n;
export const noteHash = (note) => keccak256(toBytes(note));
export const needs = (items, boxes, feeBps, slotBps = 0) =>
  items.map((i) => {
    const total = i.amount * BigInt(boxes);
    const fee = feeOn(total, feeBps) + feeOn(total, slotBps);
    return { ...i, total, fee, need: total + fee };
  });
export const sorted = (xs) => [...xs].sort((a, b) => (BigInt(a.token) < BigInt(b.token) ? -1 : 1));
/** The app-fee slot: what the gift box's fee leaves of 2.5%, to a basket's maker or else our fee wallet. */
export function appSlot(m, maker) {
  const bps = Math.max(0, TOTAL_FEE_BPS - m.feeBps);
  if (!bps) return { wallet: ETH, bps: 0 };
  return { wallet: maker ?? m.feeWallet, bps };
}
/** Whether router v2 buys `token` into a box: USDC, ETH with an ETH route, or a token it has routes for. */
export const buyable = (m, token) => {
  const t = token.toLowerCase();
  if (t === USDC.toLowerCase()) return true;
  return t === ETH ? !!m.ethRoutes?.length : !!m.routes?.[t]?.length;
};

/** A token amount as an agent reads it: ticker, amount, raw units and dollars at the market's price when known. */
export function itemOut(m, token, raw) {
  const t = tokenOf(token);
  const decimals = t?.decimals ?? 18;
  const price = m ? priceOf(m, token) : 0;
  return { token: getAddress(token), ticker: t?.ticker ?? token, amount: units(raw, decimals), units: raw.toString(), ...(price > 0 ? { usd: usdOfUnits(raw, decimals, price).toFixed(2) } : {}) };
}
export const usdSum = (xs) => (xs.every((x) => x.usd !== undefined) ? xs.reduce((s, x) => s + Number(x.usd), 0).toFixed(2) : null);
export const iso = (s) => new Date(s * 1000).toISOString();
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const pct = (bps) => `${Math.round(bps) / 100}%`;

/** The fee on top in a plan's summary, each part named. */
export function feeSummary(m, slot, onTop) {
  if (!slot.bps) return { bps: m.feeBps, percent: pct(m.feeBps), onTop, usd: usdSum(onTop) };
  return {
    bps: m.feeBps + slot.bps,
    percent: pct(m.feeBps + slot.bps),
    to: m.feeWallet,
    contract: { bps: m.feeBps, to: m.feeWallet, what: "the gift contract's fee, read from it" },
    app: { bps: slot.bps, to: slot.wallet, what: slot.wallet.toLowerCase() === m.feeWallet.toLowerCase() ? `the app-fee slot: the rest of ${pct(m.feeBps + slot.bps)}, to the fee wallet` : "the app-fee slot: the basket's maker's 1%" },
    onTop,
    usd: usdSum(onTop),
  };
}

/** What a router payment is held to: the boxes and both fees at the market's prices in USDC, an ETH payer's ETH item out. */
export function heldShown(m, items, boxes, slotBps, payWith) {
  let usd = 0;
  for (const x of needs(items, boxes, m.feeBps, slotBps)) {
    if (payWith === "ETH" && x.token === ETH) continue;
    const t = tokenOf(x.token);
    const price = priceOf(m, x.token);
    if (!t || !(price > 0)) return undefined;
    usd += (Number(x.need) / 10 ** t.decimals) * price;
  }
  return BigInt(Math.ceil(usd * 1e6));
}

// ── refusals ───────────────────────────────────────────────────────────────────────────────────────────────────

const ERRORS = [...giftsAbi, ...routerV2Abi].filter((x, i, all) => x.type === "error" && all.findIndex((y) => y.type === "error" && y.name === x.name && JSON.stringify(y.inputs) === JSON.stringify(x.inputs)) === i);
export function errorOfData(data) {
  if (!data || data === "0x") return null;
  try {
    const d = decodeErrorResult({ abi: ERRORS, data });
    return d.errorName === "Error" ? String(d.args?.[0] ?? "Error") : d.errorName;
  } catch {
    return `reverted ${data.slice(0, 10)}`;
  }
}
export function revertName(e) {
  const r = revertOf(e);
  if (!r) return null;
  return r.data?.errorName ?? r.reason ?? errorOfData(r.raw) ?? "reverted";
}
const REVERTS = [
  [/NotOnList/, "not_on_list", "this wallet is not on this link's list.", 403],
  [/SignatureExpired|DeadlineTooFar/, "approval_expired", "approval ran out: ask again.", 409],
  [/BadVerifierSignature/, "bad_approval", "this link's approval did not hold: ask again.", 409],
  [/NoVerifier/, "verified_off", "verified links are not set up yet: pick anyone or a list.", 409],
  [/AlreadyClaimed/, "already_claimed", "this wallet already claimed one from this link.", 409],
  [/ClaimClosed/, "claims_closed", "claims on this link are not open right now.", 409],
  [/NoneLeft/, "none_left", "nothing left on this link.", 409],
  [/BadLinkSignature/, "bad_link_signature", "signature is not from this link's key (a link made anew has a new key).", 400],
  [/NotALink|NoBatch/, "not_a_link", "there is no gift link here.", 404],
  [/NotCreator/, "not_creator", "only its maker can take a link's boxes back.", 403],
  [/NotHolder/, "not_holder", "a box can only be opened by its holder.", 403],
  [/NotSealed/, "not_sealed", "a box in ids is already opened.", 409],
  [/FeeAboveQuote/, "fee_changed", "fee changed since this plan was built: build it again.", 409],
  [/Too much requested|STF|OverBudget|Expired|ShortFill/, "price_moved", "price moved past its quote: build plan again.", 409],
  [/IsPaused/, "paused", "new gifts are paused right now.", 409],
  [/BelowMinimum/, "below_minimum", "an amount is below a box's minimum.", 400],
  [/TokenNotAllowed/, "token_not_allowed", "a token here can't go in a gift box right now.", 409],
  [/BadDesign/, "bad_design", "box design was refused.", 400],
  [/TokenPaused/, "token_paused", "that stock is paused right now: try again later.", 409],
  [/PoolNotListed/, "pool_not_listed", "that pool can't be bought through right now: try again later.", 409],
];
export function refusal(name) {
  for (const [re, code, words, status] of REVERTS) if (re.test(name)) return refuse(code, words, status);
  return refuse("would_revert", `gift contract would refuse this (${name.slice(0, 60)})`, 409);
}

/** The plan's steps run in order on your client (eth_simulateV1): a refusal in words, "skipped" where it is not run. */
export async function simulated(c, owner, steps) {
  const res = await simulateOrSkip(() => c.simulateCalls({ account: owner, calls: steps.map((s) => ({ to: s.to, data: s.data, value: BigInt(s.value) })) }));
  if (!res) return "skipped";
  const failed = res.results.findIndex((r) => r.status !== "success");
  if (failed < 0) return "passed";
  throw refusal(errorOfData(res.results[failed].data) ?? "reverted");
}

/** A quote that could not be made, as a refusal the agent can act on (skill 1.3+). */
export function quoteRefusal(e) {
  if (e instanceof PriceMoved) return refuse("price_moved", "prices moved: the router's quote is more than 3% over what these items cost at today's prices. try again shortly", 409);
  if (e instanceof GiftedStockError) return e;
  if (e instanceof Error && /no ETH pool/.test(e.message)) return refuse("no_eth_pool", "no ETH pool to pay with right now: pay with USDC", 503);
  if (e instanceof Error && /can't be bought right now|has no pool to buy it in/.test(e.message)) return refuse("no_quote", `${e.message.slice(0, 120)}: try a smaller amount or later`, 409);
  if (revertName(e)) return refuse("no_quote", "a stock could not be quoted for this amount right now: try a smaller gift or later", 409);
  return simFailure(e);
}

const SHORT_SLACK_BPS = 500n;
const clearlyShort = (held, need) => held * 10_000n < need * (10_000n - SHORT_SLACK_BPS);
/**
 * A wallet clearly short of a plan's cost is refused before the quotes. Returns
 * the balance it read (USDC or ETH, as `payWith`), for the plan's own balance check; undefined when it read none.
 */
export async function refuseClearlyShort(c, owner, payWith, m, what, cost) {
  const balanceOf = (token) => (token === ETH ? c.getBalance({ address: owner }) : c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }));
  const lacking = [];
  let held;
  try {
    if (payWith === "USDC") {
      held = await balanceOf(USDC);
      if (clearlyShort(held, cost.usd6)) lacking.push(`about ${units(cost.usd6, 6)} USDC (wallet holds ${units(held, 6)})`);
    } else if (payWith === "ETH") {
      const ethUsd = m ? priceOf(m, ETH) : 0;
      if (!(ethUsd > 0)) return undefined;
      const wei = BigInt(Math.ceil((Number(cost.usd6) / 1e6 / ethUsd) * 1e18));
      held = await balanceOf(ETH);
      if (clearlyShort(held, wei)) lacking.push(`about ${units(wei, 18)} ETH, plus gas (wallet holds ${units(held, 18)})`);
    }
  } catch {
    return undefined;
  }
  if (lacking.length) throw refuse("insufficient_balance", `not enough for this ${what}: it needs ${lacking.join(" and ")}`, 409);
  return held;
}

// ── the buy (router v2) ────────────────────────────────────────────────────────

const pad = (x) => (x * BigInt(10_000 + SLIPPAGE_BPS)) / 10_000n;
const QUOTE_OVER_BPS = 300;
const dollarsUp = (usdc) => `$${(Number((usdc + 9_999n) / 10_000n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** A router quote more than 3% over the total held to. */
export class PriceMoved extends Error {
  constructor(budget, shown) {
    super(`prices moved: this costs ${dollarsUp(budget)} now, not ${dollarsUp(shown)}. check it and pay again.`);
    this.name = "PriceMoved";
    this.budget = budget;
    this.shown = shown;
  }
}

async function cheapest(c, routes, amountOut, what) {
  const costs = await Promise.all(routes.map((r) => costOf(c, r, amountOut).catch(() => null)));
  let best = null;
  routes.forEach((r, i) => {
    const x = costs[i];
    if (x !== null && x > 0n && (!best || x < best.cost)) best = { r, cost: x };
  });
  if (!best) throw new Error(`${what} can't be bought right now: no pool fills it`);
  return best;
}

/** Router v2's buy of `items` × `boxes` with both fees, each leg on its cheapest route now, with the 0.5% margin.
 *  `extraUsdc`: USDC the router pays besides (a mystery link's draw fee, 1.7.0), in the budget and bought with an ETH
 *  payer's ETH, as the site's quoteBuyV2. */
export async function quoteBuy(c, m, items, boxes, payWith, slotBps, extraUsdc = 0n) {
  const legs = [];
  let budget = extraUsdc;
  let ethItem = 0n;
  const ethRoutes = m.ethRoutes ?? [];
  for (const it of sorted(needs(items, boxes, m.feeBps, slotBps))) {
    const t = it.token.toLowerCase();
    if (t === USDC.toLowerCase()) {
      legs.push({ venue: 0, path: "0x", maxIn: 0n });
      budget += it.need;
      continue;
    }
    if (it.token === ETH) {
      if (payWith === "ETH") {
        legs.push({ venue: 0, path: "0x", maxIn: 0n });
        ethItem = it.need;
        continue;
      }
      const best = await cheapest(c, ethRoutes.filter((r) => r.venue <= 2), it.need, "ETH");
      legs.push({ venue: best.r.venue, path: best.r.path, maxIn: pad(best.cost) });
      budget += pad(best.cost);
      continue;
    }
    const routes = m.routes?.[t] ?? [];
    if (!routes.length) throw new Error(`${tokenOf(it.token)?.ticker ?? "a token"} has no pool to buy it in`);
    const best = await cheapest(c, routes, it.need, tokenOf(it.token)?.ticker ?? "a token");
    legs.push({ venue: best.r.venue, path: best.r.path, maxIn: pad(best.cost) });
    budget += pad(best.cost);
  }
  if (payWith === "USDC") return { legs, budget, value: 0n, ethPath: "0x", ethVenue: 0, ethItem };
  const payRoutes = ethRoutes.filter((r) => r.venue <= 2);
  if (!payRoutes.length) throw new Error("no ETH pool to pay with right now");
  if (budget === 0n) return { legs, budget, value: ethItem, ethPath: ethPayPath(payRoutes[0]), ethVenue: payRoutes[0].venue, ethItem };
  const costs = await Promise.all(payRoutes.map((r) => ethCostOf(c, r, budget).catch(() => null)));
  let best = null;
  payRoutes.forEach((r, i) => {
    const x = costs[i];
    if (x !== null && x > 0n && (!best || x < best.cost)) best = { r, cost: x };
  });
  if (!best) throw new Error("no ETH pool to pay with right now");
  return { legs, budget, value: pad(best.cost) + ethItem, ethPath: ethPayPath(best.r), ethVenue: best.r.venue, ethItem };
}

/**
 * The calls that make a gift through router v2, as the gift page and the agent API send them: an exact USDC approval
 * when the allowance is short, then `buy`, quoted now and held to 3% over `shown` (the boxes at the market's prices).
 * `link`: the link key's address, or null for a direct gift.
 */
export async function giftCalls(c, owner, m, o, linkKey) {
  if (o.link && !linkKey) throw new Error("a link needs its key");
  const slot = appSlot(m, o.maker);
  const note = cleanNote(o.note);
  const opt = {
    linkKey: o.link && linkKey ? linkKey : ETH,
    gateKind: !o.link ? GATE_ANYONE : o.listRoot ? GATE_LIST : o.verified ? GATE_SIGNED : GATE_ANYONE,
    gate: !o.link ? zeroHash : o.listRoot ? o.listRoot : o.verified ? VERIFIED_RULE : zeroHash,
    design: o.design,
    messageHash: note ? noteHash(note) : zeroHash,
    claimFrom: o.link ? o.claimFrom ?? 0 : 0,
    claimUntil: o.link ? o.claimUntil ?? 0 : 0,
    frontend: slot.wallet,
    frontendBps: slot.bps,
    maxFeeBps: m.feeBps,
  };
  const items = sorted(o.items);
  // the allowance is read beside the quotes (one round trip less); its failure counts only where it is used
  const allowed = o.payWith === "USDC" ? c.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [owner, GIFT_ROUTER_V2] }) : null;
  allowed?.catch(() => undefined);
  const q = await quoteBuy(c, m, items, o.boxes, o.payWith, slot.bps);
  if (o.shown) {
    const cap = (o.shown * BigInt(10_000 + QUOTE_OVER_BPS)) / 10_000n;
    if (q.budget > cap) throw new PriceMoved(q.budget, o.shown);
  }
  const calls = [];
  if (o.payWith === "USDC") {
    const allowance = await allowed;
    if (allowance < q.budget) calls.push({ to: USDC, abi: erc20Abi, functionName: "approve", args: [GIFT_ROUTER_V2, q.budget] });
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const pay = { budget: q.budget, deadline, ethVenue: q.ethVenue, ethPath: q.ethPath, permit: { value: 0n, deadline: 0n, v: 0, r: zeroHash, s: zeroHash } };
  calls.push({ to: GIFT_ROUTER_V2, abi: routerV2Abi, functionName: "buy", args: [items, q.legs, o.boxes, o.recipients, opt, pay], value: q.value });
  return { calls, quote: { budget: q.budget, value: q.value, deadline } };
}

/**
 * The calls that top a link up with `extra` boxes of its own `items` through router v2, as the gift page's Top up and the
 * agent API send them: an exact USDC approval when the allowance is short, then
 * `topUp`, quoted now and held to 3% over `shown`, the app-fee slot as at create.
 */
export async function topUpCalls(c, owner, m, batchId, items, extra, payWith, shown) {
  const slot = appSlot(m);
  const allowed = payWith === "USDC" ? c.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [owner, GIFT_ROUTER_V2] }) : null;
  allowed?.catch(() => undefined);
  const q = await quoteBuy(c, m, items, extra, payWith, slot.bps);
  if (shown) {
    const cap = (shown * BigInt(10_000 + QUOTE_OVER_BPS)) / 10_000n;
    if (q.budget > cap) throw new PriceMoved(q.budget, shown);
  }
  const calls = [];
  if (payWith === "USDC") {
    const allowance = await allowed;
    if (allowance < q.budget) calls.push({ to: USDC, abi: erc20Abi, functionName: "approve", args: [GIFT_ROUTER_V2, q.budget] });
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const pay = { budget: q.budget, deadline, ethVenue: q.ethVenue, ethPath: q.ethPath, permit: { value: 0n, deadline: 0n, v: 0, r: zeroHash, s: zeroHash } };
  calls.push({ to: GIFT_ROUTER_V2, abi: routerV2Abi, functionName: "topUp", args: [BigInt(batchId), extra, q.legs, m.feeBps, slot.wallet, slot.bps, pay], value: q.value });
  return { calls, quote: { budget: q.budget, value: q.value, deadline } };
}

/** Wallets a direct gift must not go to: our contracts, every gift token, the burn address, anything with a totalSupply. */
const NOT_WALLETS = new Set(
  [GIFTS_V2, ...OLD_ROUTERS, GIFT_ROUTER_V2, WETH, USDC, "0xaBB8A528e1E3808e60A1FA2450d77f47284b214B", "0x5ff807C287230eBB727B7a4f6b40a77064185793",
    PINNED[8453].premiumBox, PINNED[8453].normalBox, "0x000000000000000000000000000000000000dEaD", ...GIFT_TOKENS.map((t) => t.address)]
    .map((a) => a.toLowerCase())
    .filter((a) => a !== ETH),
);
export async function notAWallet(c, wallets) {
  for (const a of new Set(wallets)) {
    if (NOT_WALLETS.has(a.toLowerCase())) return a;
    const code = await c.getCode({ address: a }).catch(() => undefined);
    if (!code || code === "0x") continue;
    const supply = await c.readContract({ address: a, abi: erc20Abi, functionName: "totalSupply" }).then(() => true, () => false);
    if (supply) return a;
  }
  return null;
}

/** A wallet list's Merkle root and size, as the gift box checks a claim. */
export function listTreeRoot(wallets) {
  const unique = [...new Set(wallets.map((w) => w.toLowerCase()))];
  let layer = unique.map((w) => keccak256(keccak256(`0x000000000000000000000000${w.slice(2)}`))).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  while (layer.length > 1) {
    const up = [];
    for (let i = 0; i < layer.length; i += 2) {
      if (i + 1 >= layer.length) up.push(layer[i]);
      else up.push(layer[i] < layer[i + 1] ? keccak256(`0x${layer[i].slice(2)}${layer[i + 1].slice(2)}`) : keccak256(`0x${layer[i + 1].slice(2)}${layer[i].slice(2)}`));
    }
    layer = up;
  }
  return { root: layer[0], size: unique.length };
}
