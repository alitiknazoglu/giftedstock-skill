// Mystery links on your own RPC (1.7.0): one pool of tokens behind one link, split into prizes of different sizes; every
// wallet that claims gets one box, opened as it is claimed, its prize drawn from a drand round and sent by Gifted Stock's
// drawer. Make one, claim from one, open a box claimed and not opened, take back what nobody won and read a link's facts -
// step for step the agent API's plans (POST /api/agent/v1/tx/mystery...), with the same request fields, refusal codes and
// checks as giftedstock.com's own form. Every chain read goes to your Base client (`clients.base`).
//
// What only Gifted Stock keeps goes to its public agent API (`api`, the site) and nothing else does:
//   - a link's note text and a list link's wallets are saved there once the plan has passed every check and its
//     simulation, as for a gift link: POST /api/agent/v1/gift/list { wallets }, then POST /api/agent/v1/gift/note { note }.
//   - whether another link already uses the link key: GET /api/agent/v1/gift/link-key/<address>.
//   - a note's text for a link's facts: GET /api/agent/v1/gift/note?hash=.
//   - claiming a verified-only link needs our verifier's EIP-712 approval and a list link the proof from the list we
//     keep: those claims are planned by POST /api/agent/v1/tx/mystery/claim itself. A link anyone may claim is planned
//     here, on yours.
import { encodeEventTopics, erc20Abi, decodeErrorResult, getAddress, isAddress, parseAbi, recoverTypedDataAddress, zeroAddress, zeroHash } from "viem";
import { PINNED } from "../verify.mjs";
import { GiftedStockError, MULTICALL_BATCH, addressOf, api as askApi, checkSkill, clientFor, idsOf, intOf, isRevert, noKeys, refuse, revertOf, simFailure, simulateOrSkip, step, units } from "./core.mjs";
import {
  ETH, EXCHANGES, GATE_ANYONE, GATE_LIST, GATE_SIGNED, GIFT_TOKENS, GIFT_VERIFIER, PriceMoved, USDC, VERIFIED_RULE, WETH, appSlot,
  buyable, iso, itemOut, listTreeRoot, needs, noteHash, poolIdOf, priceOf, quoteBuy, quoteRefusal, readMarket, refuseClearlyShort,
  short, sorted, tokenOf, unitsOfUsd, usdSum,
} from "./gift-market.mjs";
import { body0, designIn, nameOf, noteIn, noteText, obj, payIn, tokenIn, whenIn } from "./gifts.mjs";

const SITE = "https://www.giftedstock.com";
/** The mystery link contract (pools) and its buy router on Base, pinned in verify.mjs. */
export const POOLS = PINNED[8453].mysteryGift;
export const POOL_ROUTER = PINNED[8453].mysteryGiftRouter;
export const SHARE_URL = `${SITE}/gift?pool=<poolId>#k=<link key's private key>`;
/** The contract's own limits: tokens in a pool, prize rows, boxes, ids an open takes. */
export const POOL_MAX_ITEMS = 20;
export const POOL_MAX_TIERS = 16;
export const POOL_MAX_BOXES = 100_000;
const MAX_IDS = 50;
/** How long after a link's end date its claimed boxes can still be opened (the contract's OPEN_GRACE). */
export const OPEN_GRACE_S = 30 * 86_400;
/** A new link's end date when none is asked: 7 days, as giftedstock.com's form. */
const CLAIM_DAYS = 7;
const LIST_MAX = 100_000;
const KEYISH = /^(0x)?[0-9a-fA-F]{64}$/;
/** A box's state as the contract numbers it: sealed = claimed, not opened; drawing = opened, its draw waiting; opened =
 *  drawn and paid to its holder. */
export const STATE = ["none", "drawing", "sealed", "opened"];
const SEALED = 2;
const claimTypes = { Claim: [{ name: "poolId", type: "uint256" }, { name: "claimer", type: "address" }] };
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

// ── ABIs ───────────────────────────────────────────────────────────────────────────────────────────────────────

const STRUCTS = [
  "struct Item { address token; uint256 amount; }",
  "struct Tier { uint64 prize; uint32 count; uint32 left; }",
  "struct Options { address linkKey; uint8 gateKind; bytes32 gate; bytes32 design; bytes32 messageHash; uint40 claimFrom; uint40 claimUntil; address frontend; uint16 frontendBps; uint32 maxFeeBps; uint96 maxDrawFee; }",
];
const POOL_ERRORS = [
  "error AlreadyClaimed(uint256 poolId)", "error BadDeck()", "error BadDesign()", "error BadGate()", "error BadIds()", "error BadItems()",
  "error BadLinkSignature()", "error BadModule()", "error BadParams()", "error BadTimes()", "error BadVerifierSignature()",
  "error BelowMinimum(address token)", "error ClaimClosed(uint256 poolId)", "error Closed(uint256 poolId)", "error DeadlineTooFar()",
  "error DrawFeeAboveQuote(uint96 perBoxPerToken)", "error ERC721NonexistentToken(uint256 tokenId)", "error EthSendFailed(address to)",
  "error FeeAboveQuote(uint32 feeBps)", "error FrontendFeeTooHigh()", "error GasTooLow()", "error IsPaused()", "error ItemsNotSorted()",
  "error NoModule()", "error NoPool(uint256 poolId)", "error NoVerifier()", "error NoneLeft(uint256 poolId)", "error NothingFree(uint256 poolId)",
  "error NotCreator(uint256 poolId)", "error NotHolder(uint256 tokenId)", "error NotSealed(uint256 tokenId)", "error OpenClosed(uint256 tokenId)",
  "error NotOnList()", "error NotRouter()", "error NothingPending()", "error RoundAlreadyPublished(uint64 round)",
  "error SafeERC20FailedOperation(address token)", "error ShortTransfer(address token)", "error SignatureExpired()", "error Soulbound(uint256 tokenId)",
  "error StillOpen(uint256 poolId)", "error ToHolderOnly(address token)", "error TokenNotAllowed(address token)", "error TokenPaused(address token)",
  "error WrongEth(uint256 expected)", "error ZeroAddress()", "error InvalidSignature(uint64 round)",
];
const ROUTER_ERRORS = [
  "error BadApp()", "error BadFeeToken()", "error BadLegs()", "error BadPath(uint256 item)", "error BadPools()", "error BadVenue(uint256 item)",
  "error DeltaHook(address hooks)", "error EthItem()", "error EthSender()", "error Expired()", "error NoEth()", "error NotLive()", "error NotOwner()",
  "error NotPoolManager()", "error OverBudget(uint256 needed, uint256 budget)", "error PoolNotListed(uint8 venue, address tokenA, address tokenB, uint24 param)",
  "error ShortFill()", "error V4PoolNotListed(bytes32 poolId)",
];
export const poolsAbi = parseAbi([
  ...STRUCTS,
  ...POOL_ERRORS,
  "function claim(uint256 poolId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof) returns (uint256 tokenId)",
  "function claimAndOpen(uint256 poolId, bytes linkSig, uint256 deadline, bytes verifierSig, bytes32[] proof) returns (uint256 tokenId)",
  "function open(uint256[] ids)",
  "function reclaim(uint256 poolId, address to)",
  "function takeBackNow(uint256 poolId) view returns (uint64 units, bool closes, uint64 returnedUnits, uint256[] amounts)",
  "function boxOf(uint256 tokenId) view returns (uint256 poolId, uint8 state, uint64 prize)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function contentsOf(uint256 tokenId) view returns (Item[])",
  "function fees() view returns (uint32 feeBps, address drawFeeToken, uint96 drawFee)",
  "function claimedBy(uint256 poolId, address wallet) view returns (uint256 tokenId)",
  "function isRouter(address router) view returns (bool)",
  "function tokenRule(address token) view returns ((bool allowed, uint128 minPerBox))",
  "function poolOf(uint256 poolId) view returns (address creator, uint40 createdAt, uint8 gateKind, bool closed, address linkKey, uint32 boxes, uint32 unclaimed, uint32 opens, uint32 drawn, uint40 claimFrom, uint40 claimUntil, uint64 totalUnits, uint64 drawnUnits)",
  "function poolLook(uint256 poolId) view returns (bytes32 gate, bytes32 design, bytes32 messageHash)",
  "function poolItems(uint256 poolId) view returns (Item[])",
  "function poolTiers(uint256 poolId) view returns (Tier[])",
  "function settings() view returns (address feeWallet, uint32 ourFeeBps, bool paused, address verifier, address renderer, address beacon, uint8 maxSticker, uint256 boxesMade, uint256 poolsMade)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
  "event Claimed(uint256 indexed poolId, uint256 indexed tokenId, address indexed claimer)",
  "event OpenRequested(uint256 indexed poolId, uint256 indexed tokenId, address indexed holder, uint64 round)",
]);
export const poolRouterAbi = parseAbi([
  ...STRUCTS,
  ...ROUTER_ERRORS,
  ...POOL_ERRORS,
  "struct Leg { uint8 venue; bytes path; uint256 maxIn; }",
  "struct UsdcPermit { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct Pay { uint256 budget; uint256 deadline; uint8 ethVenue; bytes ethPath; UsdcPermit permit; }",
  "function buy(Item[] items, Leg[] legs, Tier[] tiers, Options opt, Pay pay) payable returns (uint256 poolId)",
  "function poolListed(uint8 venue, address tokenA, address tokenB, uint24 param) view returns (bool)",
  "function v4PoolListed(bytes32 poolId) view returns (bool)",
  "function pools() view returns (address)",
  "function usdc() view returns (address)",
  "function weth() view returns (address)",
  "function slipstream() view returns (address)",
  "function aero() view returns (address)",
  "function uniV3() view returns (address)",
  "function classic() view returns (address)",
  "function classicFactory() view returns (address)",
  "function poolManager() view returns (address)",
  "event Bought(uint256 indexed poolId, address indexed creator, bool paidInEth, uint256 paid, uint256 cost, uint256 change, uint256 usdcBack)",
]);
const pools = { address: POOLS, abi: poolsAbi };
const router = { address: POOL_ROUTER, abi: poolRouterAbi };
const boughtTopic = encodeEventTopics({ abi: poolRouterAbi, eventName: "Bought" })[0];
const claimedTopic = encodeEventTopics({ abi: poolsAbi, eventName: "Claimed" })[0];

// ── the deck: giftedstock.com's own math (web/lib/pools.ts), the same numbers ────────────────────────────────────

/** A ladder's steps by its boxes, `[most boxes, steps]`: one more step each range, 12 at 100,000. */
export const LADDER_STEPS = [
  [1, 1], [4, 2], [9, 3], [24, 4], [99, 5], [499, 6], [999, 7],
  [4_999, 8], [9_999, 9], [19_999, 10], [49_999, 11], [100_000, 12],
];
export const ladderSteps = (boxes) => (LADDER_STEPS.find(([most]) => boxes <= most) ?? LADDER_STEPS[LADDER_STEPS.length - 1])[1];

/** `k` steps of boxes adding up to `n`, each about the same multiple of the one above; null when the last is smaller. */
export function ladderCounts(n, k) {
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
    const c = Math.max(i ? counts[i - 1] : 1, Math.round(lo ** i));
    counts.push(c);
    used += c;
  }
  const last = n - used;
  if (last < counts[k - 2]) return null;
  counts.push(last);
  return counts;
}

/**
 * A deck for `boxes` boxes sharing `totalCents`, in cents: jackpot - one box half the pool, the rest share the other half;
 * ladder - `ladderSteps(boxes)` steps, each prize half the one above. The cents rounding leaves go to the top prize. A
 * ladder whose bottom prize would be under a cent has fewer steps; none at all fits is no deck ([]).
 */
export function deckFor(style, boxes, totalCents) {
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
      const all = counts.reduce((s, c, i) => s + c * weights[i], 0);
      const ladder = counts.map((count, i) => ({ cents: Math.floor((T * weights[i]) / all), count }));
      if (ladder[k - 1].cents >= 1) {
        rows = ladder;
        break;
      }
    }
  }
  const top = rows[0];
  if (top && top.count === 1) top.cents += T - rows.reduce((sum, r) => sum + (r ? r.cents * r.count : 0), 0);
  return merge(rows.filter((r) => !!r));
}

/** Rows with the same prize joined, biggest prize first; none of zero. */
export function merge(rows) {
  const by = new Map();
  for (const r of rows) if (r.count > 0 && r.cents > 0) by.set(r.cents, (by.get(r.cents) ?? 0) + r.count);
  return [...by.entries()].map(([cents, count]) => ({ cents, count })).sort((a, b) => b.cents - a.cents);
}
export const deckBoxes = (rows) => rows.reduce((s, r) => s + r.count, 0);
export const deckCents = (rows) => rows.reduce((s, r) => s + r.cents * r.count, 0);
/** A prize's odds for one claim, as the form shows them ("1 in 16"). */
export const oneIn = (count, boxes) => {
  const n = boxes / Math.max(1, count);
  return `1 in ${Number.isInteger(n) ? n.toLocaleString("en-US") : Number(n.toFixed(1)).toLocaleString("en-US")}`;
};
/** A link's draw fee in USDC units: `perBoxPerToken` for each box and each token in its pool. */
export const poolDrawFee = (perBoxPerToken, boxes, tokens) => BigInt(perBoxPerToken) * BigInt(boxes) * BigInt(tokens);

// ── the pool contract's market ───────────────────────────────────────────────────────────────────────────────

const WIRED_FNS = ["pools", "usdc", "weth", "slipstream", "aero", "uniV3", "classic", "classicFactory", "poolManager"];
const WIRED_WANT = [POOLS, USDC, WETH, EXCHANGES.slipstream, EXCHANGES.aero, EXCHANGES.uniV3, EXCHANGES.classic, EXCHANGES.classicFactory, EXCHANGES.poolManager];
const UNI_V4 = 4;
/** One pool of a buy route as the mystery link router lists it (either token order), as giftedstock.com keys it. */
const hopKey = (venue, h) => (venue === UNI_V4 ? `v4:${poolIdOf(h.key).toLowerCase()}` : `${venue}:${[h.out.toLowerCase(), h.in.toLowerCase()].sort().join(":")}:${h.param}`);

/** The mystery link contract's settings, fees, wiring and token rules, in one request beside the gift market's reads. */
async function poolReads(c) {
  const contracts = [
    { ...pools, functionName: "settings" },
    { ...pools, functionName: "fees" },
    { ...pools, functionName: "isRouter", args: [POOL_ROUTER] },
    ...WIRED_FNS.map((functionName) => ({ ...router, functionName })),
    ...GIFT_TOKENS.map((t) => ({ ...pools, functionName: "tokenRule", args: [t.address] })),
  ];
  const read = () => c.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts });
  let res;
  try {
    res = await read();
  } catch {
    res = await read().catch((e) => { throw simFailure(e); });
  }
  const head = res.slice(0, 3 + WIRED_FNS.length);
  if (head.some((x) => x.status !== "success")) throw refuse("unavailable", "the mystery link contract could not be read right now; try again shortly", 503);
  const [settings, fees, isRouter, ...wired] = head.map((x) => x.result);
  if (isRouter !== true || !wired.every((a, i) => same(a, WIRED_WANT[i]))) throw refuse("unavailable", "mystery links are not available right now; try again shortly", 503);
  return { settings, fees, rules: res.slice(3 + WIRED_FNS.length) };
}

/**
 * The gift market as a mystery link takes it, as giftedstock.com's form checks one (web/lib/pool-market.ts
 * `poolMarketOf`): the mystery link contract's fee, draw fee, pause, verifier, stickers, token rules and minimums and only
 * the routes whose every pool the mystery link router lists. Prices stay the gift market's.
 */
export async function readPoolMarket(c) {
  const [m, p] = await Promise.all([readMarket(c), poolReads(c)]);
  const [feeWallet, , paused, verifier, , , maxSticker] = p.settings;
  const [feeBps, drawFeeToken, drawFee] = p.fees;
  // the router pays the draw fee in USDC: any other token is a contract this plan can't pay
  if (drawFee > 0n && !same(drawFeeToken, USDC)) throw refuse("unavailable", "mystery links are not available right now; try again shortly", 503);
  const hops = new Map();
  for (const r of [...Object.values(m.routes ?? {}).flat(), ...(m.ethRoutes ?? [])]) for (const h of r.hops) hops.set(hopKey(r.venue, h), { venue: r.venue, h });
  const list = [...hops.entries()];
  const listed = list.length
    ? await c.multicall({
        allowFailure: true,
        batchSize: MULTICALL_BATCH,
        contracts: list.map(([, { venue, h }]) => (venue === UNI_V4
          ? { ...router, functionName: "v4PoolListed", args: [poolIdOf(h.key)] }
          : { ...router, functionName: "poolListed", args: [venue, h.out, h.in, h.param] })),
      }).catch((e) => { throw simFailure(e); })
    : [];
  const off = new Set(list.filter((_, i) => !(listed[i]?.status === "success" && listed[i].result === true)).map(([k]) => k));
  const ok = (r) => r.hops.every((h) => !off.has(hopKey(r.venue, h)));
  const mins = {};
  const rules = {};
  const poolRefused = [];
  GIFT_TOKENS.forEach((t, i) => {
    const key = t.address === ETH ? ETH : t.address.toLowerCase();
    const r = p.rules[i];
    rules[t.address.toLowerCase()] = r;
    if (r?.status !== "success") return;
    mins[key] = r.result.minPerBox.toString();
    if (!r.result.allowed) poolRefused.push(key);
  });
  const refused = new Set([...(m.refused ?? []), ...poolRefused]);
  const routes = {};
  for (const [t, rs] of Object.entries(m.routes ?? {})) {
    const kept = refused.has(t) ? [] : rs.filter(ok);
    if (kept.length) routes[t] = kept;
  }
  return {
    ...m,
    feeBps: Number(feeBps), paused, maxSticker: Number(maxSticker), verified: same(verifier, GIFT_VERIFIER), mins, rules,
    refused: [...refused], routes, ethRoutes: (m.ethRoutes ?? []).filter(ok), drawFee, poolFeeWallet: feeWallet,
  };
}


// ── refusals ───────────────────────────────────────────────────────────────────────────────────────────────────

const ERRORS = poolRouterAbi.filter((x) => x.type === "error");
function errorOfData(data) {
  if (!data || data === "0x") return null;
  try {
    const d = decodeErrorResult({ abi: ERRORS, data });
    return d.errorName === "Error" ? String(d.args?.[0] ?? "Error") : d.errorName;
  } catch {
    return `reverted ${data.slice(0, 10)}`;
  }
}
function revertName(e) {
  const r = revertOf(e);
  if (r) return r.data?.errorName ?? r.reason ?? errorOfData(r.raw) ?? "reverted";
  return isRevert(e) ? "reverted" : null;
}
/** The mystery link contract's reverts as the agent API words them, a code each. Order matters: a longer name that
 *  holds a shorter one comes first (DrawFeeAboveQuote, ClaimClosed). */
const REVERTS = [
  [/NotOnList/, "not_on_list", "this wallet is not on this link's list.", 403],
  [/SignatureExpired|DeadlineTooFar/, "approval_expired", "approval ran out: ask again.", 409],
  [/BadVerifierSignature/, "bad_approval", "this link's approval did not hold: ask again.", 409],
  [/NoVerifier/, "verified_off", "verified links are not set up yet: pick anyone or a list.", 409],
  [/AlreadyClaimed/, "already_claimed", "this wallet already claimed a box from this link.", 409],
  [/ClaimClosed/, "claims_closed", "claims on this link are not open right now.", 409],
  [/OpenClosed/, "open_closed", "a box in ids can no longer be opened: its link was taken back or ended more than 30 days ago.", 409],
  [/NoneLeft/, "none_left", "every box on this link is claimed.", 409],
  [/BadLinkSignature/, "bad_link_signature", "signature is not from this link's key (a link given a new key has a new one).", 400],
  [/NoPool/, "no_mystery_link", "there is no mystery link here.", 404],
  [/NotCreator/, "not_creator", "only its maker can take back from a mystery link.", 403],
  [/NotHolder|ERC721IncorrectOwner/, "not_holder", "a box can only be opened by its holder.", 403],
  [/NotSealed/, "not_sealed", "a box in ids is already opened.", 409],
  [/StillOpen/, "still_open", "this link is still open: take back from its end date or once every box is claimed.", 409],
  [/NothingFree/, "nothing_free", "nothing can come back right now: the prizes left wait for claimed boxes still to open and draw.", 409],
  [/^Closed$/, "taken_back", "everything left on this link was taken back already.", 409],
  [/ToHolderOnly/, "bad_to", "tokens come back to the maker's own wallet only.", 400],
  [/RoundAlreadyPublished/, "try_again", "drand's next round is already out by Base's clock: build plan again in a few seconds.", 409],
  [/DrawFeeAboveQuote/, "draw_fee_changed", "draw fee changed since this plan was built: build it again.", 409],
  [/FeeAboveQuote/, "fee_changed", "fee changed since this plan was built: build it again.", 409],
  [/Too much requested|STF|OverBudget|Expired|ShortFill/, "price_moved", "price moved past its quote: build plan again.", 409],
  [/IsPaused/, "paused", "new mystery links are paused right now.", 409],
  [/BelowMinimum/, "prize_too_small", "smallest prize holds less than a box's minimum of a token: raise the pool or pick fewer boxes.", 400],
  [/TokenNotAllowed/, "token_not_allowed", "a token here can't go in a mystery link right now.", 409],
  [/BadDesign/, "bad_design", "box design was refused.", 400],
  [/BadTimes/, "bad_time", "claims must close after they open and later than now.", 400],
  [/BadDeck/, "bad_prizes", "prize table was refused.", 400],
  [/BadIds/, "bad_ids", `ids must hold 1 to ${MAX_IDS} boxes.`, 400],
  [/TokenPaused/, "token_paused", "that stock is paused right now: try again later.", 409],
  [/PoolNotListed/, "pool_not_listed", "that pool can't be bought through right now: try again later.", 409],
];
function refusal(name) {
  for (const [re, code, words, status] of REVERTS) if (re.test(name)) return refuse(code, words, status);
  return refuse("would_revert", `mystery link contract would refuse this (${name.slice(0, 60)})`, 409);
}
/** A call tried on the mystery link contract first: a refusal in its words, a failed read a 503 to retry. */
async function tried(c, functionName, args, account) {
  try {
    await c.simulateContract({ ...pools, functionName, args, account });
  } catch (e) {
    const name = revertName(e);
    if (name) throw refusal(name);
    throw simFailure(e);
  }
}
/** The plan's steps run in order on your client (eth_simulateV1): a refusal in words, "skipped" where it is not run. */
async function simulated(c, owner, steps) {
  const res = await simulateOrSkip(() => c.simulateCalls({ account: owner, calls: steps.map((s) => ({ to: s.to, data: s.data, value: BigInt(s.value) })) }));
  if (!res) return "skipped";
  const failed = res.results.findIndex((r) => r.status !== "success");
  if (failed < 0) return "passed";
  throw refusal(errorOfData(res.results[failed].data) ?? "reverted");
}

// ── input: the agent API's own checks (web/lib/agent/mystery-input.ts) ────────────────────────────────────────

/** Each request's fields: anything else is refused, never read as if it counted. */
export const FIELDS = {
  create: ["wallet", "skill", "items", "prizes", "link", "payWith", "note", "design"],
  link: ["boxes", "who", "list", "opensAt", "closesAt", "linkKeyAddress"],
  claim: ["wallet", "skill", "poolId", "signature"],
  open: ["wallet", "skill", "ids"],
  takeBack: ["wallet", "skill", "poolId"],
};
function fieldsOnly(o, fields, where = "") {
  for (const k of Object.keys(o)) {
    if (!fields.includes(k)) throw refuse("unknown_field", `"${where}${k.slice(0, 40)}" is not a field here: send ${fields.map((f) => `${where}${f}`).join(", ")}`);
  }
}

/** Dollars as giftedstock.com's form takes them: up to two places. */
const USD = /^\d{1,7}(\.\d{1,2})?$/;
/** Dollars as whole cents: "20", 20, "2.5" or 2.50, up to two places, at least a cent. */
export function centsOf(v, field) {
  const s = typeof v === "number" && Number.isFinite(v) && v >= 0 ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!USD.test(s)) throw refuse("bad_amount", `${field} must be dollars with at most 2 places, like 5 or "2.50"`);
  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (cents < 1) throw refuse("below_minimum", `${field}: at least $0.01`);
  return cents;
}
/** Cents as dollars with two places: 2050 -> "20.50". */
export const usdOfCents = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/** What the whole pool holds: 1 to 20 tokens, each once, as dollars at today's price - `{ ticker, usd }` (`token` taken
 *  for `ticker`). */
function itemsIn(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > POOL_MAX_ITEMS) {
    throw refuse("bad_items", `items must be a list of 1 to ${POOL_MAX_ITEMS} tokens: what the whole pool holds, { ticker, usd } each`);
  }
  const asks = v.map((x, i) => {
    const o = obj(x, `items[${i}]`);
    for (const k of Object.keys(o)) if (!["ticker", "token", "usd"].includes(k)) throw refuse("bad_items", `items[${i}] has no field ${k.slice(0, 40)}: each is { ticker, usd }`);
    if ((o.ticker === undefined) === (o.token === undefined)) throw refuse("bad_items", `items[${i}] takes ticker (or token), one of them`);
    const t = tokenIn(o.ticker ?? o.token, `items[${i}].${o.ticker !== undefined ? "ticker" : "token"}`, "mystery link");
    if (o.usd === undefined) throw refuse("bad_items", `items[${i}] needs usd: dollars of ${t.ticker} in the whole pool`);
    return { t, cents: centsOf(o.usd, `items[${i}].usd`) };
  });
  const seen = new Set();
  for (const a of asks) {
    if (seen.has(a.t.address.toLowerCase())) throw refuse("bad_items", `${a.t.ticker} is in items twice`);
    seen.add(a.t.address.toLowerCase());
  }
  return asks;
}

/** The prize table: "ladder", "jackpot" (`deckFor`) or the prizes themselves, `{ usd, count }` each. */
function prizesIn(v) {
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "ladder" || s === "jackpot") return { style: s };
  }
  if (!Array.isArray(v)) throw refuse("bad_prizes", `prizes must be "ladder", "jackpot" or a list of { usd, count }`);
  if (v.length === 0 || v.length > POOL_MAX_TIERS) throw refuse("bad_prizes", `prizes holds 1 to ${POOL_MAX_TIERS} rows of { usd, count }`);
  const rows = v.map((x, i) => {
    const o = obj(x, `prizes[${i}]`);
    for (const k of Object.keys(o)) if (k !== "usd" && k !== "count") throw refuse("bad_prizes", `prizes[${i}] has no field ${k.slice(0, 40)}: each is { usd, count }`);
    return { cents: centsOf(o.usd, `prizes[${i}].usd`), count: intOf(o.count, `prizes[${i}].count`, 1, POOL_MAX_BOXES) };
  });
  return { style: "custom", rows: merge(rows) };
}

/** The deck a link is made with, in cents, biggest prize first, as the form makes it: a ladder or a jackpot over the
 *  pool's dollars and its boxes; custom prizes as given, adding up to the pool and to the link's boxes. */
export function deckOf(prizes, boxes, totalCents) {
  if (prizes.style === "custom") {
    const deck = prizes.rows;
    if (deckBoxes(deck) !== boxes) throw refuse("bad_prizes", `prizes hold ${deckBoxes(deck).toLocaleString("en-US")} boxes, link.boxes is ${boxes.toLocaleString("en-US")}: they must match`);
    if (deckCents(deck) !== totalCents) throw refuse("bad_prizes", `prizes add up to $${usdOfCents(deckCents(deck))}, the pool holds $${usdOfCents(totalCents)}: they must match`);
    return deck;
  }
  const deck = deckFor(prizes.style, boxes, totalCents);
  if (prizes.style === "ladder" && boxes > 1 && !deck.length) throw refuse("bad_prizes", "too many boxes for a ladder at this amount: add more or pick jackpot");
  if (deckBoxes(deck) !== boxes) throw refuse("bad_prizes", "too many boxes for this pool: every prize needs at least $0.01");
  return deck;
}

/** The deck as an agent reads it: each prize in dollars, its boxes and a claim's odds ("1 in 16"). */
export const prizeRows = (deck) => {
  const n = deckBoxes(deck);
  return deck.map((r) => ({ usd: usdOfCents(r.cents), count: r.count, odds: oneIn(r.count, n), chancePct: Math.round((r.count / Math.max(1, n)) * 10_000) / 100 }));
};

/** The tokens the smallest prize holds too little of (the contract's BelowMinimum: the smallest prize's share of each
 *  token, `amount x smallest / all prizes`, never zero and never under the token's minimum per box), by ticker. */
function smallestShort(items, deck) {
  const all = BigInt(deckCents(deck));
  if (!deck.length || all === 0n) return [];
  const smallest = BigInt(deck[deck.length - 1].cents);
  return items.filter((i) => {
    const least = (i.amount * smallest) / all;
    return least === 0n || least < i.min;
  }).map((i) => i.ticker);
}

/** Who may claim and when, with the link's key: a gift link's rules with up to 100,000 boxes and an end date always - left
 *  out, in 7 days as the form starts; 0 or null refused (the contract's BadTimes). */
function linkIn(v, owner, now) {
  const o = obj(v, "link");
  fieldsOnly(o, FIELDS.link, "link.");
  const boxes = intOf(o.boxes, "link.boxes", 1, POOL_MAX_BOXES);
  const who = o.who;
  if (who !== "anyone" && who !== "verified" && who !== "list") throw refuse("bad_who", `link.who must be "anyone", "verified" (wallets verified on giftedstock.com) or "list"`);
  let list = null;
  if (who === "list") {
    const raw = o.list;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIST_MAX) throw refuse("bad_list", `link.list must hold 1 to ${LIST_MAX.toLocaleString("en-US")} wallet addresses`);
    if (!raw.every((w) => typeof w === "string" && isAddress(w))) throw refuse("bad_list", "link.list must hold wallet addresses only, each all lowercase or checksummed");
    list = raw.map((w) => getAddress(w));
  } else if (o.list !== undefined) {
    throw refuse("bad_list", `link.list goes with who "list" only`);
  }
  const opensAt = o.opensAt === undefined || o.opensAt === null || o.opensAt === 0 ? 0 : whenIn(o.opensAt, "link.opensAt");
  if (o.closesAt === null || o.closesAt === 0 || o.closesAt === "0") {
    throw refuse("bad_time", `a mystery link always has an end date: give link.closesAt or leave it out for ${CLAIM_DAYS} days`);
  }
  const closesAt = o.closesAt === undefined ? now + CLAIM_DAYS * 86_400 : whenIn(o.closesAt, "link.closesAt");
  if (closesAt <= now || closesAt <= opensAt) throw refuse("bad_time", "claims must close after they open and later than now");
  const k = o.linkKeyAddress;
  if (typeof k === "string" && KEYISH.test(k.trim())) {
    throw refuse("private_key_sent", "link.linkKeyAddress looks like a private key: send only its address. A key sent anywhere is no longer secret: make a new one");
  }
  const linkKey = addressOf(k, "link.linkKeyAddress");
  if (linkKey === zeroAddress) throw refuse("bad_link_key", "link.linkKeyAddress must be an address of a key made for this link");
  if (linkKey === owner) throw refuse("bad_link_key", "link.linkKeyAddress must be a fresh key made for this link, never this wallet's own: its private key goes into share URL");
  return { boxes, who, list, opensAt, closesAt, linkKey };
}

/** A mystery link's number: a whole number from 1 (its share URL's `pool=`). */
const poolIdIn = (v, field = "poolId") => intOf(v, field, 1, Number.MAX_SAFE_INTEGER);

// ── output ─────────────────────────────────────────────────────────────────────────────────────────────────────

function whoOf(gateKind, gate) {
  if (gateKind === GATE_LIST) return { who: "list", words: "wallets on a list" };
  if (gateKind === GATE_SIGNED) {
    return same(gate, VERIFIED_RULE) ? { who: "verified", words: "verified wallets with link" } : { who: "other", words: "an approval this site does not give" };
  }
  return { who: "anyone", words: "anyone with link" };
}

const pct = (bps) => `${Math.round(bps) / 100}%`;
const amounts = (xs) => xs.map((x) => `${x.amount} ${x.ticker}`).join(" + ");
/** A token's least per box in the mystery link contract's rules, raw units. */
const minOf = (m, token) => BigInt(m.mins[token === ETH ? ETH : token.toLowerCase()] ?? "0");
/** Whether a design word has a sticker past `maxSticker`: the mystery link contract's renderer draws none past it. */
export const stickerOver = (word, maxSticker) => [10, 11, 12].some((i) => parseInt(word.slice(2 + i * 2, 4 + i * 2), 16) > maxSticker);

/** The fee in a plan's summary: a gift's, the mystery link contract's and the draw fee. */
function feeOf(m, feeWallet, slot, onTop, drawFee, perBoxPerToken) {
  const draw = {
    usdc: units(drawFee, 6), usd: (Number(drawFee) / 1e6).toFixed(2), perBoxPerToken: units(BigInt(perBoxPerToken), 6),
    what: "drawing each box and sending its prize: per box for each token, in USDC",
  };
  if (!slot.bps) return { bps: m.feeBps, percent: pct(m.feeBps), to: feeWallet, onTop, usd: usdSum(onTop), drawFee: draw };
  return {
    bps: m.feeBps + slot.bps,
    percent: pct(m.feeBps + slot.bps),
    to: feeWallet,
    contract: { bps: m.feeBps, to: feeWallet, what: "the mystery link contract's fee, read from it" },
    app: { bps: slot.bps, to: slot.wallet, what: same(slot.wallet, feeWallet) ? `the app-fee slot: the rest of ${pct(m.feeBps + slot.bps)}, to the fee wallet` : "the app-fee slot" },
    onTop,
    usd: usdSum(onTop),
    drawFee: draw,
  };
}

/** What the buy is held to (refused more than 3% over it): the pool's tokens with both fees at today's prices and the
 *  draw fee, as the form's total. Undefined when a token has no price. */
function poolShown(m, items, feeBps, slotBps, drawFee) {
  let usd = 0;
  for (const x of needs(items, 1, feeBps, slotBps)) {
    const t = tokenOf(x.token);
    const price = priceOf(m, x.token);
    if (!t || !(price > 0)) return undefined;
    usd += (Number(x.need) / 10 ** t.decimals) * price;
  }
  return BigInt(Math.ceil(usd * 1e6)) + drawFee;
}

/** A link's head, its pool and prizes left and the chain's time, in one request; a link never made is
 *  "no_mystery_link" (the contract reverts NoPool for it), not a failed read. */
async function linkOf(c, poolId) {
  const res = await c.multicall({
    allowFailure: true,
    contracts: [
      { ...pools, functionName: "poolOf", args: [poolId] },
      { ...pools, functionName: "poolLook", args: [poolId] },
      { ...pools, functionName: "poolItems", args: [poolId] },
      { ...pools, functionName: "poolTiers", args: [poolId] },
    ],
  }).catch((e) => { throw simFailure(e); });
  const [of, look, items, tiers] = res;
  // one call of a multicall fails only by reverting: poolOf reverts NoPool past the last link made
  if (of.status !== "success" || of.result[0] === zeroAddress) throw refuse("no_mystery_link", `there is no mystery link #${poolId}`, 404);
  if ([look, items, tiers].some((x) => x.status !== "success")) throw refuse("unavailable", "the mystery link contract could not be read right now; try again shortly", 503);
  const [creator, createdAt, gateKind, closed, linkKey, boxes, unclaimed, opens, drawn, claimFrom, claimUntil, totalUnits, drawnUnits] = of.result;
  const [gate, design, messageHash] = look.result;
  return {
    creator, createdAt, gateKind, closed, linkKey, boxes, unclaimed, claims: boxes - unclaimed, opens, drawn, claimFrom, claimUntil,
    totalUnits, drawnUnits, gate, design, messageHash, items: items.result, tiers: tiers.result,
  };
}
const nowOf = async (c) => Number((await c.getBlock({ blockTag: "latest" }).catch((e) => { throw simFailure(e); })).timestamp);

let domainCache;
/** The mystery link contract's EIP-712 domain, held to the pinned contract on Base: a link key signs for nothing else. */
async function domainOf(c) {
  if (domainCache) return domainCache;
  const d = await c.readContract({ ...pools, functionName: "eip712Domain" }).catch((e) => { throw simFailure(e); });
  if (!same(d[4], POOLS) || Number(d[3]) !== 8453) throw refuse("unavailable", "the mystery link contract's signing domain could not be read right now; try again shortly", 503);
  domainCache = { name: d[1], version: d[2], chainId: 8453, verifyingContract: getAddress(d[4]) };
  return domainCache;
}

/** Where a link stands now, as its claim page says it. */
function linkState(p, now) {
  if (p.closed) return "taken_back";
  if (p.unclaimed === 0) return "all_claimed";
  if (p.claimFrom && now < p.claimFrom) return "not_open_yet";
  if (p.claimUntil && now >= p.claimUntil) return "closed";
  if (whoOf(p.gateKind, p.gate).who === "other") return "not_claimable_here";
  return "open";
}

/**
 * A link key never used before: its private half goes into a URL anyone may read, so never a key with anything on Base
 * (read on your client) and never another link's (Gifted Stock's record: GET /api/agent/v1/gift/link-key/<address>).
 */
async function freshLinkKey(c, api, key) {
  const [code, nonce, bal, taken] = await Promise.all([
    c.getCode({ address: key }), c.getTransactionCount({ address: key }), c.getBalance({ address: key }),
    askApi(api, `/gift/link-key/${key}`).catch(() => null),
  ]).catch((e) => { throw simFailure(e); });
  if ((code && code !== "0x") || nonce > 0 || bal > 0n) {
    throw refuse("link_key_used", "link.linkKeyAddress has been used on Base: its private key goes into share URL, so make a fresh key for each link and keep nothing on it");
  }
  if (typeof taken?.used !== "boolean" || !isAddress(String(taken.address ?? "")) || getAddress(taken.address) !== getAddress(key)) {
    throw refuse("unavailable", "could not check whether this link key was used before right now; try again shortly", 503);
  }
  if (taken.used) throw refuse("link_key_used", "link.linkKeyAddress is another link's key: anyone with that link's URL could claim this one too, so make a fresh key for each link");
}

// ── make a mystery link ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, items: [{ ticker, usd }], prizes: "ladder" | "jackpot" | [{ usd, count }], link: { boxes, who, list?,
 * opensAt?, closesAt?, linkKeyAddress }, payWith: "USDC" | "ETH", note?, design? }` -> a mystery link's plan, as POST
 * /api/agent/v1/tx/mystery. `items`: what the whole pool holds, in dollars. `api`: the site whose store keeps the note
 * and a list link's wallets.
 */
export async function mysteryPlan(clients, body, { api = SITE } = {}) {
  body0(body);
  noKeys(body, "", ["design"]);
  checkSkill(body.skill);
  fieldsOnly(body, FIELDS.create);
  const c = clientFor(clients, "base");
  const owner = addressOf(body.wallet, "wallet");
  const asks = itemsIn(body.items);
  if (body.prizes === undefined) throw refuse("bad_prizes", `prizes is required: "ladder", "jackpot" or a list of { usd, count }`);
  const prizes = prizesIn(body.prizes);
  const payWith = payIn(body.payWith);
  if (body.link === undefined || body.link === null) throw refuse("bad_request", "link is required: { boxes, who, linkKeyAddress } and the times");
  const now = Math.floor(Date.now() / 1000);
  const link = linkIn(body.link, owner, now);
  const totalCents = asks.reduce((s, a) => s + a.cents, 0);
  const deck = deckOf(prizes, link.boxes, totalCents);
  const note = noteIn(body.note);
  const design = designIn(body.design);

  // the mystery link contract's own rules with the gift market's routes and prices, read now on your client
  const m = await readPoolMarket(c);
  if (m.paused) throw refuse("paused", "new mystery links are paused right now", 409);
  if (stickerOver(design, m.maxSticker)) throw refuse("bad_design", "a sticker on this design is not onchain yet: pick another");
  if (link.who === "verified" && !m.verified) throw refuse("verified_off", "verified links are off right now: pick anyone or a list", 409);
  const slot = appSlot(m);
  const drawFee = poolDrawFee(m.drawFee, deckBoxes(deck), asks.length);
  // a wallet clearly short is told before the link key and the quotes are read
  const usd6 = (BigInt(totalCents) * 10_000n * BigInt(10_000 + m.feeBps + slot.bps)) / 10_000n + drawFee;
  const heldEarly = await refuseClearlyShort(c, owner, payWith, m, "mystery link", { usd6 });

  const refused = new Set(m.refused.map((x) => x.toLowerCase()));
  const items = sorted(asks.map((a) => {
    const key = a.t.address === ETH ? ETH : a.t.address.toLowerCase();
    if (refused.has(key)) throw refuse("token_not_allowed", `${a.t.ticker} can't go in a mystery link right now`, 409);
    if (!buyable(m, a.t.address)) throw refuse("not_buyable", `${a.t.ticker} can't be bought into a mystery link right now`);
    const price = priceOf(m, a.t.address);
    if (!(price > 0)) throw refuse("no_price", `${a.t.ticker} has no price right now, so it can't be priced into a pool: leave it out or try again later`, 409);
    return { token: a.t.address, amount: unitsOfUsd(a.cents / 100, a.t.decimals, price) };
  }));
  // the smallest prize's share of each token at least its minimum per box (the contract's BelowMinimum), as the form says
  const small = smallestShort(items.map((i) => ({ ticker: tokenOf(i.token)?.ticker ?? i.token, amount: i.amount, min: minOf(m, i.token) })), deck);
  if (small.length) throw refuse("prize_too_small", `smallest prize holds too little ${small.join(" and ")}: raise the pool or pick fewer boxes`);

  await freshLinkKey(c, api, link.linkKey);
  const tree = link.list ? listTreeRoot(link.list) : null;
  const shown = poolShown(m, items, m.feeBps, slot.bps, drawFee);
  if (shown === undefined) throw refuse("no_price", "a token here has no price right now: try again later", 409);

  // the buy, as giftedstock.com's poolCalls builds it: the gift market's routes and quotes, the deck and the draw fee
  let q;
  try {
    const allowed = payWith === "USDC" ? c.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [owner, POOL_ROUTER] }) : null;
    allowed?.catch(() => undefined);
    q = await quoteBuy(c, m, items, 1, payWith, slot.bps, drawFee);
    // an ETH payer's ETH item comes out of the ETH sent, not the budget: counted in dollars here, as the site does
    let held = q.budget;
    if (payWith === "ETH" && q.ethItem > 0n) {
      const px = priceOf(m, ETH);
      if (!(px > 0)) throw refuse("no_price", "ETH has no price right now: pay with USDC or try again later", 409);
      held += BigInt(Math.ceil((Number(q.ethItem) / 1e18) * px * 1e6));
    }
    if (held > (shown * 10_300n) / 10_000n) throw new PriceMoved(held, shown);
    q.allowance = allowed ? await allowed : null;
  } catch (e) {
    throw quoteRefusal(e);
  }
  const held = heldEarly ?? (payWith === "USDC"
    ? await c.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
    : await c.getBalance({ address: owner }));
  if (payWith === "USDC" && held < q.budget) throw refuse("insufficient_balance", `not enough for this mystery link: it needs ${units(q.budget, 6)} USDC at most (wallet holds ${units(held, 6)})`, 409);
  if (payWith === "ETH" && held < q.value) throw refuse("insufficient_balance", `not enough for this mystery link: it needs ${units(q.value, 18)} ETH at most, plus gas (wallet holds ${units(held, 18)})`, 409);

  const opt = {
    linkKey: link.linkKey,
    gateKind: link.who === "verified" ? GATE_SIGNED : link.who === "list" ? GATE_LIST : GATE_ANYONE,
    gate: link.who === "verified" ? VERIFIED_RULE : link.who === "list" ? tree.root : zeroHash,
    design,
    messageHash: note ? noteHash(note) : zeroHash,
    claimFrom: link.opensAt,
    claimUntil: link.closesAt,
    frontend: slot.wallet,
    frontendBps: slot.bps,
    maxFeeBps: m.feeBps,
    maxDrawFee: BigInt(m.drawFee),
  };
  // the most common prize first, as the site sends them: the draw walks the deck from the top
  const tiers = [...deck].sort((a, b) => b.count - a.count || b.cents - a.cents).map((r) => ({ prize: BigInt(r.cents), count: r.count, left: 0 }));
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const pay = { budget: q.budget, deadline, ethVenue: q.ethVenue, ethPath: q.ethPath, permit: { value: 0n, deadline: 0n, v: 0, r: zeroHash, s: zeroHash } };
  const pool = items.map((i) => itemOut(m, i.token, i.amount));
  const who = link.who === "list" ? `${tree.size.toLocaleString("en-US")} ${tree.size === 1 ? "wallet" : "wallets"} on a list`
    : link.who === "verified" ? "verified wallets with link"
    : "anyone with link";
  const n = deckBoxes(deck);
  const paid = payWith === "USDC" ? `paid with at most ${units(q.budget, 6)} USDC, stocks bought as it goes` : `paid with at most ${units(q.value, 18)} ETH, stocks bought as it goes`;
  const steps = [];
  if (payWith === "USDC" && q.allowance < q.budget) {
    steps.push(step("base", { to: USDC, abi: erc20Abi, functionName: "approve", args: [POOL_ROUTER, q.budget] }, `approve exactly ${units(q.budget, 6)} USDC for mystery link router (${short(POOL_ROUTER)})`));
  }
  steps.push(step("base", { to: POOL_ROUTER, abi: poolRouterAbi, functionName: "buy", args: [items, q.legs, tiers, opt, pay], value: payWith === "USDC" ? 0n : q.value },
    `make a mystery link of ${n.toLocaleString("en-US")} ${n === 1 ? "box" : "boxes"} (${who}), its pool holding ${amounts(pool)}, top prize $${usdOfCents(deck[0].cents)}, ${paid}`));
  const sim = await simulated(c, owner, steps);

  // kept once the plan holds, as for a gift link: the list first (held to the day's cap), then the note
  if (tree) {
    const kept = await askApi(api, "/gift/list", { method: "POST", body: { wallets: [...new Set(link.list)], wallet: owner } });
    if (kept?.root?.toLowerCase() !== tree.root.toLowerCase()) throw refuse("unavailable", "the wallet list was kept under another root: build the plan again", 503);
  }
  if (note) {
    const kept = await askApi(api, "/gift/note", { method: "POST", body: { note } });
    if (kept?.hash?.toLowerCase() !== noteHash(note).toLowerCase()) throw refuse("unavailable", "the note was kept under another hash: build the plan again", 503);
  }

  const need = needs(items, 1, m.feeBps, slot.bps);
  const onTop = need.map((x) => itemOut(m, x.token, x.fee));
  const total = need.map((x) => itemOut(m, x.token, x.need));
  const totalTokensUsd = usdSum(total);
  const claimers = link.who === "anyone" ? "Anyone with link" : link.who === "verified" ? "Any verified wallet with link" : "Any wallet on list with link";
  return {
    action: "mystery_link_create",
    chain: "base",
    steps,
    summary: {
      mystery: true,
      boxes: n,
      prizes: prizeRows(deck),
      pool: { tokens: pool, usd: usdSum(pool) },
      fee: feeOf(m, m.poolFeeWallet, slot, onTop, drawFee, m.drawFee),
      total: { tokens: total, usd: totalTokensUsd === null ? null : (Number(totalTokensUsd) + Number(drawFee) / 1e6).toFixed(2) },
      pay: payWith === "USDC" ? { with: "USDC", atMost: units(q.budget, 6), unspentComesBack: true } : { with: "ETH", atMost: units(q.value, 18), unspentComesBack: true },
      link: {
        who: link.who, words: who,
        opensAt: link.opensAt ? iso(link.opensAt) : "at once",
        closesAt: iso(link.closesAt),
        linkKeyAddress: link.linkKey,
        ...(tree ? { listRoot: tree.root, listSize: tree.size } : {}),
        shareUrl: SHARE_URL,
        poolId: `topics[1] of Bought (${boughtTopic}) from ${POOL_ROUTER} in last step's receipt`,
      },
      note: note || null,
      design,
      contract: POOLS,
      router: POOL_ROUTER,
      simulated: sim,
      pricesAt: iso(now),
    },
    validUntil: Number(deadline),
    notes: [
      `send steps in order from ${owner}, each once one before it is mined (a wallet that batches calls may send them as one batch)`,
      `mystery link router buys stocks as it makes link: send last step before validUntil (${iso(Number(deadline))}) or build plan again; its gas moves with pools, so estimate it and add half, as giftedstock.com does`,
      payWith === "USDC" ? "USDC a buy does not spend comes back to this wallet in same transaction" : "ETH a buy does not spend comes back to this wallet as ETH in same transaction",
      `once last step is mined, its receipt holds a Bought log from ${POOL_ROUTER} (topic0 ${boughtTopic}): poolId is its topics[1], a uint256`,
      `share URL: ${SHARE_URL} - private key of link.linkKeyAddress, 0x and 64 hex. ${claimers} can claim one box while boxes are left, so share it only where you mean to; it never needs to reach this API`,
      "each claim is one sealed box; opened, it takes drand's next round and Gifted Stock's drawer draws its prize from this table and sends it to its holder",
      `from ${iso(link.closesAt)} or once every box is claimed, take back what nobody won with POST /api/agent/v1/tx/mystery/take-back; prizes for claimed boxes stay until they are drawn, up to 30 days after end date`,
      ...(tree && link.boxes > tree.size ? [`only ${tree.size.toLocaleString("en-US")} wallets are on list: boxes they leave come back with take back`] : []),
      ...(note ? ["note is kept by its hash and shows with link once it is made"] : []),
    ],
  };
}

// ── claim from a link ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, poolId, signature? }` -> one box from a mystery link, in two calls, as POST /api/agent/v1/tx/mystery/claim:
 * without `signature` the EIP-712 typed data the link's key signs for this wallet; with it, the claim (claimAndOpen: the
 * box opens as it is claimed; while Base's clock is behind drand's, the claim alone). A link anyone may claim is read and
 * planned on your client; a verified-only link or a list link is planned by that endpoint, which only Gifted Stock can
 * give them.
 */
export async function mysteryClaimPlan(clients, body, { api = SITE } = {}) {
  body0(body);
  noKeys(body, "");
  checkSkill(body.skill);
  fieldsOnly(body, FIELDS.claim);
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const poolId = BigInt(poolIdIn(body.poolId));
  const sigIn = body.signature;
  if (sigIn !== undefined && sigIn !== null && (typeof sigIn !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sigIn))) throw refuse("bad_signature", "signature must be 65 bytes: 0x and 130 hex");
  const [p, claimed, now, domain] = await Promise.all([
    linkOf(c, poolId),
    c.readContract({ ...pools, functionName: "claimedBy", args: [poolId, wallet] }),
    nowOf(c),
    domainOf(c),
  ]).catch((e) => { throw e instanceof GiftedStockError ? e : simFailure(e); });
  const g = whoOf(p.gateKind, p.gate);
  if (g.who === "other") throw refuse("not_claimable_here", "this link takes an approval this site does not give.", 409);
  const typedData = { domain, types: claimTypes, primaryType: "Claim", message: { poolId: poolId.toString(), claimer: wallet } };
  // a verified-only or list link: Gifted Stock's verifier approval or its list's proof, so planned by the API. Its sign
  // request is held to this wallet, this link and the contract's own domain before anything is signed; a plan it answers
  // goes through verify.mjs as any other
  if (g.who === "verified" || g.who === "list") {
    const a = await askApi(api, "/tx/mystery/claim", { method: "POST", body: { ...body, wallet, poolId: poolId.toString() } });
    if (sigIn === undefined || sigIn === null) {
      const td = a?.sign?.typedData;
      const typesOk = (t) => JSON.stringify(t?.Claim) === JSON.stringify(claimTypes.Claim) && Object.keys(t ?? {}).every((k) => k === "Claim" || k === "EIP712Domain");
      const ok = a?.action === "mystery_claim_sign" && Array.isArray(a.steps) && a.steps.length === 0 && td && typeof td === "object"
        && td.primaryType === "Claim" && typesOk(td.types) && isAddress(String(td.message?.claimer ?? "")) && getAddress(String(td.message.claimer)) === wallet && String(td.message?.poolId) === poolId.toString()
        && td.domain?.name === domain.name && td.domain?.version === domain.version && Number(td.domain?.chainId) === domain.chainId
        && isAddress(String(td.domain?.verifyingContract ?? "")) && getAddress(String(td.domain.verifyingContract)) === domain.verifyingContract;
      if (!ok) throw refuse("server_differs", "Gifted Stock's claim answer is not a Claim for this wallet and link on the mystery link contract: nothing was signed", 502);
      return { ...a, sign: { ...a.sign, typedData } };
    }
    // with one, a plan: its steps go through verify.mjs (createGiftedStock's checked), nothing to sign is passed on
    if (!a || !Array.isArray(a.steps) || a.steps.length === 0 || a.sign !== undefined) throw refuse("server_differs", "Gifted Stock's claim answer is not a claim plan: nothing was signed", 502);
    return a;
  }
  if (p.closed) throw refuse("taken_back", "its maker took back what was left: nothing can be claimed from this link.", 409);
  if (p.unclaimed === 0) throw refuse("none_left", "every box on this link is claimed.", 409);
  if (p.claimFrom && now < p.claimFrom) throw refuse("not_open_yet", `claims on this link open ${iso(p.claimFrom)}.`, 409);
  if (p.claimUntil && now >= p.claimUntil) throw refuse("claims_closed", "claims on this link have closed.", 409);
  if (claimed !== 0n) throw refuse("already_claimed", "this wallet already claimed a box from this link.", 409);

  const [m, note, fromName] = await Promise.all([
    readMarket(c).catch(() => null),
    noteText(api, p.messageHash).catch(() => null),
    nameOf(clients, p.creator).catch(() => null),
  ]);
  const held = p.items.map((i) => itemOut(m, i.token, i.amount));
  const facts = {
    poolId: poolId.toString(), from: p.creator, fromName: fromName ?? null, boxes: p.boxes, boxesLeft: p.unclaimed, who: g.who, words: g.words,
    opensAt: p.claimFrom ? iso(p.claimFrom) : "at once", closesAt: p.claimUntil ? iso(p.claimUntil) : "no end", note: note ?? null,
    pool: { tokens: held, usd: usdSum(held) },
  };
  if (sigIn === undefined || sigIn === null) {
    return {
      action: "mystery_claim_sign",
      chain: "base",
      steps: [],
      sign: { with: "link key: private key after #k= in share URL", typedData },
      summary: { ...facts, linkKeyAddress: p.linkKey, claimer: wallet },
      notes: [
        "sign typedData with link's key where you run, as EIP-712 (viem: privateKeyToAccount(key).signTypedData(typedData)); never send that key",
        "eth_signTypedData_v4 also wants types.EIP712Domain: name string, version string, chainId uint256, verifyingContract address",
        `then call this again with same wallet and poolId plus "signature": 65 bytes, 0x and 130 hex`,
        `a key whose address is not ${p.linkKey} is an old one: a link given a new key has a new one`,
      ],
    };
  }
  let signer;
  try {
    signer = await recoverTypedDataAddress({ domain, types: claimTypes, primaryType: "Claim", message: { poolId, claimer: wallet }, signature: sigIn });
  } catch {
    throw refuse("bad_signature", "signature does not recover: sign typedData exactly as this endpoint gave it");
  }
  if (signer !== getAddress(p.linkKey)) throw refuse("bad_link_signature", "signature is not from this link's key, for this wallet and link: sign with key after #k= (a link given a new key has a new one)", 400);
  const args = [poolId, sigIn, 0n, "0x", []];
  // claimed and opened in one, as the claim page does; Base's clock a few seconds behind drand's refuses the open in it
  // (RoundAlreadyPublished): then the claim alone, its box opened with tx/mystery/open
  let fn = "claimAndOpen";
  try {
    await c.simulateContract({ ...pools, functionName: "claimAndOpen", args, account: wallet });
  } catch (e) {
    const name = revertName(e);
    if (!name) throw simFailure(e);
    if (!/RoundAlreadyPublished/.test(name)) throw refusal(name);
    fn = "claim";
    await tried(c, "claim", args, wallet);
  }
  const opens = fn === "claimAndOpen";
  return {
    action: "mystery_claim",
    chain: "base",
    steps: [step("base", { to: POOLS, abi: poolsAbi, functionName: fn, args }, opens
      ? `claim one box from mystery link #${poolId} into ${short(wallet)} and open it: its prize is drawn and sent to ${short(wallet)}`
      : `claim one box from mystery link #${poolId} into ${short(wallet)}`)],
    summary: { ...facts, claimer: wallet, opens, contract: POOLS, simulated: "passed" },
    notes: [
      `send it from ${wallet}: claim names this wallet and no other can use it`,
      `box id is topics[2] of Claimed log (${claimedTopic}) from ${POOLS} in receipt`,
      ...(opens
        ? [
            "box opens in same transaction: it takes drand's next round and Gifted Stock's drawer draws its prize and sends it to this wallet, usually within a minute",
            "if it reverts with RoundAlreadyPublished (Base's clock behind drand's), build plan again",
          ]
        : ["Base's clock is behind drand's right now, so this only claims: open box in a few seconds with POST /api/agent/v1/tx/mystery/open { wallet, ids: [box id] }"]),
      `GET /api/agent/v1/mystery/${poolId}?claimer=${wallet} shows box and its prize once drawn`,
      ...(p.claimUntil ? [`a claimed box can be opened until ${iso(Number(p.claimUntil) + OPEN_GRACE_S)}`] : []),
    ],
  };
}

// ── open boxes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `{ wallet, ids }` -> open sealed mystery boxes the wallet holds, up to 50, as POST /api/agent/v1/tx/mystery/open: each
 *  takes drand's next round and Gifted Stock's drawer sends its prize to the holder. */
export async function mysteryOpenPlan(clients, body) {
  body0(body);
  noKeys(body, "");
  checkSkill(body.skill);
  fieldsOnly(body, FIELDS.open);
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const ids = idsOf(body.ids, "ids", MAX_IDS);
  const [both, now] = await Promise.all([
    c.multicall({ batchSize: MULTICALL_BATCH, contracts: [
      ...ids.map((id) => ({ ...pools, functionName: "ownerOf", args: [id] })),
      ...ids.map((id) => ({ ...pools, functionName: "boxOf", args: [id] })),
    ] }),
    nowOf(c),
  ]).catch((e) => { throw e instanceof GiftedStockError ? e : simFailure(e); });
  const rows = ids.map((id, i) => {
    const [o, b] = [both[i], both[ids.length + i]];
    if (o.status !== "success" || b.status !== "success") throw refuse("no_box", `there is no mystery box #${id}`, 404);
    if (getAddress(o.result) !== wallet) throw refuse("not_holder", `mystery box #${id} is not this wallet's: a box is opened by its holder`, 403);
    const [poolId, state] = b.result;
    if (STATE[state] === "drawing") throw refuse("not_sealed", `mystery box #${id} is already opened: its draw is on its way`, 409);
    if (state !== SEALED) throw refuse("not_sealed", `mystery box #${id} is already opened`, 409);
    return { id, poolId };
  });
  // each box's link still lets it open: not taken back, not past 30 days after its end date (the contract's OpenClosed)
  const poolIds = [...new Set(rows.map((r) => r.poolId))];
  const heads = await c.multicall({ allowFailure: false, batchSize: MULTICALL_BATCH, contracts: poolIds.map((p) => ({ ...pools, functionName: "poolOf", args: [p] })) })
    .catch((e) => { throw simFailure(e); });
  heads.forEach((h, i) => {
    const [closed, claimUntil] = [h[3], h[10]];
    if (closed || (claimUntil !== 0 && now >= claimUntil + OPEN_GRACE_S)) {
      const box = rows.find((r) => r.poolId === poolIds[i]).id;
      throw refuse("open_closed", `mystery box #${box} can no longer be opened: ${closed ? "its link was taken back" : `its link ended more than 30 days ago (${iso(claimUntil)})`}`, 409);
    }
  });
  await tried(c, "open", [ids], wallet);
  return {
    action: "mystery_open",
    chain: "base",
    steps: [step("base", { to: POOLS, abi: poolsAbi, functionName: "open", args: [ids] }, `open ${ids.length === 1 ? `mystery box #${ids[0]}` : `${ids.length} mystery boxes`}: each prize is drawn and sent to ${short(wallet)}`)],
    summary: { boxes: ids.map(String), links: poolIds.map(String), holder: wallet, contract: POOLS, simulated: "passed" },
    notes: [
      "each box takes drand's next round; Gifted Stock's drawer draws its prize from its link's table and sends it to this wallet, usually within a minute",
      "if it reverts with RoundAlreadyPublished (Base's clock behind drand's), build plan again",
      `GET /api/agent/v1/mystery/<poolId>?claimer=${wallet} shows each box's prize once drawn`,
    ],
  };
}

// ── take back what nobody won ──────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, poolId }` -> its maker takes back what nobody won (`reclaim`), as POST /api/agent/v1/tx/mystery/take-back:
 * from the end date or once every box is claimed, all but the biggest prizes left - one for each claimed box not drawn
 * yet - and the rest as those draw or 30 days after the end date. What comes back now is the contract's own sum
 * (`takeBackNow`).
 */
export async function mysteryTakeBackPlan(clients, body) {
  body0(body);
  noKeys(body, "");
  checkSkill(body.skill);
  fieldsOnly(body, FIELDS.takeBack);
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const poolId = poolIdIn(body.poolId);
  const id = BigInt(poolId);
  const [[of, back, itemsRead], now] = await Promise.all([
    c.multicall({
      allowFailure: true,
      contracts: [
        { ...pools, functionName: "poolOf", args: [id] },
        { ...pools, functionName: "takeBackNow", args: [id] },
        { ...pools, functionName: "poolItems", args: [id] },
      ],
    }),
    nowOf(c),
  ]).catch((e) => { throw e instanceof GiftedStockError ? e : simFailure(e); });
  if (of.status !== "success" || back.status !== "success" || itemsRead.status !== "success") throw refuse("no_mystery_link", `there is no mystery link #${poolId}`, 404);
  const [creator, , , closed, , boxes, unclaimed, , , , claimUntil, total, drawnUnits] = of.result;
  if (creator === zeroAddress) throw refuse("no_mystery_link", `there is no mystery link #${poolId}`, 404);
  if (getAddress(creator) !== wallet) throw refuse("not_creator", "only its maker can take back from a mystery link", 403);
  if (closed) throw refuse("taken_back", "everything left on this link was taken back already", 409);
  if (unclaimed > 0 && (claimUntil === 0 || now < claimUntil)) {
    throw refuse("still_open", `this link is open until ${iso(claimUntil)}: take back from then or once every box is claimed`, 409);
  }
  const [unitsNow, closes, returned, amountsNow] = back.result;
  const moves = unitsNow > 0n || amountsNow.some((a) => a > 0n);
  // every box claimed and drawn: nothing is left for the maker
  if (closes && !moves) throw refuse("none_left", "nothing is left on this link to take back: every box is claimed and drawn", 409);
  if (unitsNow === 0n && !closes) throw refuse("nothing_free", "nothing can come back right now: the prizes left wait for claimed boxes still to open and draw and come back as they do or 30 days after end date", 409);
  await tried(c, "reclaim", [id, wallet], wallet);
  const m = await readMarket(c).catch(() => null);
  const coming = itemsRead.result.map((it, i) => itemOut(m, it.token, amountsNow[i] ?? 0n)).filter((x) => x.units !== "0");
  const stays = Number(total - drawnUnits - returned - unitsNow);
  return {
    action: "mystery_take_back",
    chain: "base",
    steps: [step("base", { to: POOLS, abi: poolsAbi, functionName: "reclaim", args: [id, wallet] }, `take back what nobody won from mystery link #${poolId}: ${coming.length ? amounts(coming) : "nothing more"} back to ${short(wallet)}${closes ? ", closing link" : ""}`)],
    summary: {
      poolId: String(poolId), boxes, back: coming, backUsd: usdSum(coming), prizesBackUsd: usdOfCents(Number(unitsNow)),
      closes, ...(closes ? {} : { staysUsd: usdOfCents(stays) }), to: wallet, contract: POOLS, simulated: "passed",
    },
    notes: closes
      ? ["this takes back everything left: once mined, this link is done and nothing more can be claimed or opened from it"]
      : [
          `prizes worth $${usdOfCents(stays)} at creation stay for claimed boxes not drawn yet: take back again as they draw or once ${claimUntil ? iso(claimUntil + OPEN_GRACE_S) : "30 days after end date"} has passed`,
          "a box opened or drawn before this is mined keeps its prize: contract takes back only what is free then",
        ],
  };
}

// ── a link's facts ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A mystery link's public facts, as GET /api/agent/v1/mystery/<poolId> answers them, read on your client; the note's text
 * from Gifted Stock's store. `claimer`: a wallet, for the box it claimed, whether it is opened and drawn and its prize.
 */
export async function mysteryFacts(clients, poolIdV, { api = SITE, claimer } = {}) {
  const raw = String(poolIdV ?? "");
  if (!/^\d{1,15}$/.test(raw) || Number(raw) < 1) throw refuse("bad_number", "poolId must be a whole number from 1");
  const who = claimer === undefined || claimer === null || claimer === "" ? null : addressOf(claimer, "claimer");
  const c = clientFor(clients, "base");
  const id = BigInt(raw);
  const [p, now] = await Promise.all([linkOf(c, id), nowOf(c)]);
  const [m, note, creatorName] = await Promise.all([
    readMarket(c).catch(() => null),
    noteText(api, p.messageHash).catch(() => null),
    nameOf(clients, p.creator).catch(() => null),
  ]);
  const g = whoOf(p.gateKind, p.gate);
  const items = p.items.map((i) => itemOut(m, i.token, i.amount));
  const out = {
    poolId: Number(raw), state: linkState(p, now), creator: p.creator, creatorName: creatorName ?? null,
    opensAt: p.claimFrom ? iso(p.claimFrom) : "at once", closesAt: p.claimUntil ? iso(p.claimUntil) : "no end",
    openUntil: p.claimUntil ? iso(Number(p.claimUntil) + OPEN_GRACE_S) : null,
    boxes: p.boxes, boxesLeft: p.unclaimed, claimed: p.claims, opened: p.opens, drawn: p.drawn,
    // never the prizes or their odds, as the API and the claim page (founder, 3 Dec 2026): only what they add up to. The
    // prizes are what the link holds, each its share: their worth is the pool's at today's prices, never the cents its
    // maker named (the API since its security review, 14 Dec 2026, CG-04: a link made straight on chain could name $1,000
    // of prizes on $1)
    prizesUsd: usdSum(items),
    items, itemsUsd: usdSum(items), who: g.who, words: g.words, note: note ?? null, design: p.design,
    createdAt: iso(p.createdAt), linkKeyAddress: p.linkKey, contract: POOLS,
    claim: "POST /api/agent/v1/tx/mystery/claim { wallet, poolId }, then sign its typedData with link's key",
  };
  if (!who) return out;
  const box = await c.readContract({ ...pools, functionName: "claimedBy", args: [id, who] }).catch((e) => { throw simFailure(e); });
  if (box === 0n) return { ...out, claimer: { wallet: who, claimed: false, box: null, state: null, opened: false, drawn: false, prize: null } };
  const [[pool, st, prize], owner, contents] = await Promise.all([
    c.readContract({ ...pools, functionName: "boxOf", args: [box] }),
    c.readContract({ ...pools, functionName: "ownerOf", args: [box] }),
    c.readContract({ ...pools, functionName: "contentsOf", args: [box] }),
  ]).catch((e) => { throw simFailure(e); });
  // the contract's answer must name this wallet's own box from this link
  if (pool !== id || !same(owner, who)) throw refuse("unavailable", "the mystery link contract's claim does not name this wallet's box: try again shortly", 503);
  const state = STATE[st] ?? "none";
  const paidPrize = (mk, held, cents) => {
    const paid = held.map((x) => itemOut(mk, x.token, x.amount));
    return { usd: usdSum(paid) ?? usdOfCents(Number(cents)), contents: paid };
  };
  return {
    ...out,
    claimer: {
      wallet: who, claimed: true, box: Number(box), state, opened: state !== "sealed", drawn: state === "opened",
      // a drawn box's worth from what it paid at today's prices; its prize's cents (the maker's) only when a price is
      // unknown (CG-04, as the API)
      prize: state === "opened" ? paidPrize(m, contents, prize) : null,
    },
  };
}
