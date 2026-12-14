// Gifted Stock SDK - the shared pieces. A plan here is the agent API's
// plan, step for step: the same shape, the same refusal codes, the same Base builder code after every Base call. Every
// read goes to the clients you pass (your own RPC); nothing here reaches Gifted Stock unless a module says so
// (a gift's note, a basket's record, a campaign's page: things only Gifted Stock keeps).
import {
  BaseError, ContractFunctionRevertedError, ExecutionRevertedError, InsufficientFundsError, MethodNotFoundRpcError,
  MethodNotSupportedRpcError, RpcRequestError, concatHex, encodeFunctionData, formatEther, getAddress, isAddress,
} from "viem";
import { BUILDER_SUFFIX, VERSION } from "../verify.mjs";
import { BOX_LINKS, BOX_TOKEN } from "./data/swap.mjs";

/** The skill version these plans are built for: the same as verify.mjs's. */
export const SDK_VERSION = VERSION;
// Ethereum and BNB Chain (skill 1.6.0): a bridge's steps only, Relay's own chain names
export const CHAIN_ID = { base: 8453, robinhood: 4663, ethereum: 1, bnb: 56 };
export const CHAIN_NAME = { base: "Base", robinhood: "Robinhood Chain", ethereum: "Ethereum", bnb: "BNB Chain" };

/** A refusal: `code` for your code (the agent API's own codes), `message` for your user. */
export class GiftedStockError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "GiftedStockError";
    this.code = code;
    this.status = status;
  }
}
export const refuse = (code, message, status = 400) => new GiftedStockError(code, message, status);

/**
 * $BOX: "$BOX" or "BOX" (any case) or its address once data/swap.mjs names it. 1.9.0: the $BOX box is planned here as the
 * other boxes are (boxes.mjs, box "token"). $BOX swaps and $BOX in gifts, baskets and mystery links are planned by the API
 * with skill 1.9.0, not here yet: refused with `api_only` and the API route; check the API's plan with verify.mjs.
 */
export function namesBoxToken(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  return /^\$?box$/i.test(s) || (!!BOX_TOKEN && s.toLowerCase() === BOX_TOKEN.toLowerCase());
}
/** A swap or quote naming $BOX: the Swap tab's link. */
export function refuseBoxSwap(raw) {
  if (namesBoxToken(raw)) throw refuse("api_only", `this SDK does not build $BOX swaps yet: POST https://www.giftedstock.com/api/agent/v1/tx/swap with "skill": "${VERSION}" does (ETH or USDC, 1%), and verify.mjs checks its plan. Or the Swap tab: ${BOX_LINKS.swap}`);
}
/** $BOX in a gift box, a basket or a mystery link: the routers these plans pay through can't buy it. */
export function refuseBoxGift(raw, what) {
  if (namesBoxToken(raw)) throw refuse("api_only", `this SDK does not put $BOX in a ${what} yet: the agent API does with "skill": "${VERSION}" (gift router v3 and mystery router v2 buy it), and verify.mjs checks its plan`);
}
/** A basket or a gift link made on giftedstock.com holding $BOX, bought or topped up here: done where it was made. */
export function refuseHeldBox(tokens, what, url) {
  if (!BOX_TOKEN || !tokens.some((t) => String(t).toLowerCase() === BOX_TOKEN.toLowerCase())) return;
  throw refuse("api_only", `this ${what} holds $BOX, which this SDK does not buy yet: the agent API does with "skill": "${VERSION}", or your human on giftedstock.com: ${url}`);
}
/** The $BOX box as a request's `box` ("token", "box" or "$box"). */
export const namesTokenBox = (kind) => typeof kind === "string" && /^(token|\$?box)$/i.test(kind.trim());
/** 1.8.0's refusal of the $BOX box, kept for callers that still name it; 1.9.0's boxes.mjs plans the box instead. */
export function refuseTokenBox(kind) {
  if (typeof kind === "string" && /^(token|\$?box)$/i.test(kind.trim())) {
    throw refuse("site_only", `the $BOX box is bought, opened and sent on giftedstock.com, not through this API yet: ${BOX_LINKS.tokenBox}. Your human opens it, connects their own wallet and signs there. GET /api/agent/v1/boxes answers its price and odds (tokenBox)`);
  }
}

/** One unsigned transaction of a plan, as the agent API writes it: Base calls carry the builder code after their data. */
export function step(chain, { to, abi, functionName, args, value }, description) {
  const data = encodeFunctionData({ abi, functionName, args });
  return {
    chain,
    chainId: CHAIN_ID[chain],
    to: getAddress(to),
    data: chain === "base" ? concatHex([data, BUILDER_SUFFIX]) : data,
    value: (value ?? 0n).toString(),
    valueEth: formatEther(value ?? 0n),
    description,
  };
}

/** Units as a decimal string: 10500000n with 6 decimals -> "10.5". */
export function units(n, decimals) {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const s = a.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** The public skill repo, each version tagged: where an agent on an older version updates. */
const SKILL_REPO = "https://github.com/alitiknazoglu/giftedstock-skill";

/**
 * A request's `skill`, as the agent API checks it since 1 Dec 2026 (its lib/agent/core.ts `checkSkill`): left out it is
 * this version; an older one (1.0.0 to 1.6.x) is refused with `skill_too_old`, as only this version is served; a version
 * never published or a malformed one with `bad_skill`.
 */
export function checkSkill(v) {
  if (v === undefined || v === null || v === "") return;
  const s = typeof v === "string" ? v.trim() : "";
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) throw refuse("bad_skill", `skill must be the version of the skill you follow: "${SDK_VERSION}"`);
  if (s === SDK_VERSION) return;
  const [maj, min, patch] = SDK_VERSION.split(".").map(Number);
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (a === maj && (b < min || (b === min && c < patch))) {
    throw refuse("skill_too_old", `skill ${s} is no longer served: only ${SDK_VERSION} is. Update the skill (git clone --branch v${SDK_VERSION} --depth 1 ${SKILL_REPO}) and send "skill": "${SDK_VERSION}"`);
  }
  throw refuse("bad_skill", `unknown skill version "${s.slice(0, 20)}": the one served is "${SDK_VERSION}"`);
}

/** A swap's or bridge's chain: "base", "robinhood", "ethereum" or "bnb", with the API's one refusal ("bsc" is told "bnb"). */
export function bridgeChainOf(v, field = "chain") {
  if (v === "base" || v === "robinhood" || v === "ethereum" || v === "bnb") return v;
  throw refuse("bad_chain", `${field} must be "base", "robinhood", "ethereum" or "bnb" (BNB Chain is "bnb", Ethereum "ethereum")`);
}

/** "base" or "robinhood". */
export function chainOf(v, field = "chain") {
  if (v === "base" || v === "robinhood") return v;
  throw refuse("bad_chain", `${field} must be "base" or "robinhood"`);
}

/** An address, checksummed; mixed case must be its checksum (one character copied wrong is a refusal). */
export function addressOf(v, field) {
  if (typeof v !== "string" || !isAddress(v)) {
    const typo = typeof v === "string" && isAddress(v, { strict: false });
    throw refuse("bad_address", typo ? `${field} is not a valid checksummed address: a character may be wrong; copy it again` : `${field} must be an address (0x + 40 hex)`);
  }
  return getAddress(v);
}
export const noChecksum = (v) => typeof v === "string" && /^0x[0-9a-f]{40}$/.test(v) && /[a-f]/.test(v);

/** A whole number from `min` to `max`, as a number or a numeric string. */
export function intOf(v, field, min, max) {
  const n = typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max) throw refuse("bad_number", `${field} must be a whole number from ${min} to ${max}`);
  return n;
}

/** Box ids: 1 to `max`, whole numbers, none twice. */
export function idsOf(v, field, max) {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) throw refuse("bad_ids", `${field} must be a list of 1 to ${max} box ids`);
  const ids = v.map((x) => {
    // a bigint too, as viem reads ids (29 Nov 2026)
    const s = (typeof x === "number" && Number.isSafeInteger(x)) || (typeof x === "bigint" && x >= 0n) ? String(x) : x;
    if (typeof s !== "string" || !/^\d{1,30}$/.test(s)) throw refuse("bad_ids", `${field} must hold whole-number box ids`);
    return BigInt(s);
  });
  if (new Set(ids.map(String)).size !== ids.length) throw refuse("bad_ids", `${field} holds an id twice`);
  return ids;
}

/** A decimal amount as units of a token with `decimals` places: a string, so no float ever rounds it. */
export function amountOf(v, decimals, field) {
  if (typeof v !== "string" || !/^\d{1,30}(\.\d{1,36})?$/.test(v)) throw refuse("bad_amount", `${field} must be a decimal string like "10.5"`);
  const [whole, frac = ""] = v.split(".");
  if (frac.length > decimals) throw refuse("bad_amount", `${field} has more than ${decimals} decimal places`);
  const n = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (n === 0n) throw refuse("bad_amount", `${field} must be more than 0`);
  return n;
}

/** Nothing shaped like a private key anywhere in a request (the agent API's noKeys): a key sent anywhere is no longer
 *  secret. `except`: fields a plan takes as 32 bytes of hex on purpose (a gift's design word). */
const KEYISH = /^(0x)?[0-9a-fA-F]{64}$/;
const KEY_INSIDE = /(^|[^0-9a-fA-F])(0x)?[0-9a-fA-F]{64}([^0-9a-fA-F]|$)/;
export function noKeys(o, where = "", except = []) {
  const bad = (at) => {
    throw refuse("private_key_sent", `${at.slice(0, 60)} looks like a private key: send only addresses and signatures. A key sent anywhere is no longer secret: make a new one`);
  };
  const walk = (v, at, depth) => {
    if (depth > 6) return;
    if (typeof v === "string") {
      if (KEYISH.test(v.trim()) || (at === "note" && KEY_INSIDE.test(v))) bad(at);
    } else if (Array.isArray(v)) {
      for (let i = 0; i < Math.min(v.length, 1_000); i++) walk(v[i], `${at}[${i}]`, depth + 1);
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (/private|secret|mnemonic|seed/i.test(k)) bad(`${at ? `${at}.` : ""}${k}`);
        walk(x, `${at ? `${at}.` : ""}${k}`, depth + 1);
      }
    }
  };
  for (const [k, v] of Object.entries(o ?? {})) {
    if (except.includes(k)) continue;
    if (/private|secret|mnemonic|seed/i.test(k)) bad(`${where}${k}`);
    walk(v, `${where}${k}`, 0);
  }
}

// ── simulations: one failure policy (the agent API's own) ──
const INTERNAL_ERROR = -32603;
export function revertOf(e) {
  if (!(e instanceof BaseError)) return null;
  const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
  if (!(r instanceof ContractFunctionRevertedError)) return null;
  if (r.raw === undefined && e.walk((x) => x instanceof RpcRequestError && x.code === INTERNAL_ERROR && !/revert/i.test(x.details))) return null;
  return r;
}
export function isRevert(e) {
  if (!(e instanceof BaseError)) return false;
  if (e.walk((x) => x instanceof InsufficientFundsError)) return false;
  if (revertOf(e)) return true;
  return !!e.walk((x) => x instanceof ExecutionRevertedError || (x instanceof RpcRequestError && x.code === ExecutionRevertedError.code));
}
export function revertNameOf(r) {
  const name = r.data?.errorName;
  if (name && name !== "Error") return name;
  const reason = r.reason && !/^execution reverted\.?$/i.test(r.reason.trim()) ? r.reason : null;
  return reason ?? name ?? null;
}
export function unsupported(e) {
  if (e instanceof BaseError && e.walk((x) => x instanceof MethodNotFoundRpcError || x instanceof MethodNotSupportedRpcError)) return true;
  return /method[^.]*(not supported|does not exist|not found)|unknown method|-32601/i.test(String(e?.message ?? e));
}
export function simFailure(e) {
  if (e instanceof BaseError && e.walk((x) => x instanceof InsufficientFundsError)) return refuse("insufficient_funds", "the wallet does not hold enough ETH for this call's value and its gas");
  if (e instanceof GiftedStockError) return e;
  return refuse("unavailable", "the plan could not be checked on the chain right now (your RPC); try again shortly", 503);
}
export async function simulateOrRefuse(call, onRevert) {
  try {
    return await call();
  } catch (e) {
    const r = revertOf(e);
    if (r) throw onRevert(revertNameOf(r));
    if (isRevert(e)) throw onRevert(null);
    throw simFailure(e);
  }
}
/** An RPC that does not offer eth_simulateV1 says so in many ways (29 Nov 2026): -32601, -32603 "Unsupported method",
 *  -32000 "not whitelisted", "not allowed" or "not enabled". Only a whole-plan simulation is skipped on them. */
const SIM_UNSUPPORTED = /unsupported method|not whitelisted|not allowed|not enabled/i;
export async function simulateOrSkip(call) {
  try {
    return await call();
  } catch (e) {
    if (unsupported(e) || SIM_UNSUPPORTED.test(`${e?.message ?? e} ${e instanceof BaseError ? e.walk((x) => x instanceof RpcRequestError)?.details ?? "" : ""}`)) return null;
    throw simFailure(e);
  }
}

/** Multicall3, at the same address on Base and Robinhood Chain. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const withMulticall = new WeakMap();
/**
 * The client for a chain from the ones you gave, or a refusal naming the chain. A client whose chain names no multicall3
 * (a chain written by hand, viem's own definitions all do) gets it here, so its multicalls work (29 Nov 2026: they threw).
 */
export function clientFor(clients, chain) {
  // Ethereum's client may be the one given as `mainnet` (for names)
  const c = clients?.[chain] ?? clients?.[CHAIN_ID[chain]] ?? (chain === "ethereum" ? clients?.mainnet : undefined);
  if (!c) throw refuse("no_client", `give a viem public client for ${CHAIN_NAME[chain]} (your own RPC)`);
  if (c.chain?.contracts?.multicall3?.address || typeof c.multicall !== "function") return c;
  if (!withMulticall.has(c)) withMulticall.set(c, { ...c, multicall: (args) => c.multicall({ multicallAddress: MULTICALL3, ...args }) });
  return withMulticall.get(c);
}

/** A multicall's chunk in calldata bytes: viem's default (1,024) splits one read into many requests; the API packs 16 KB. */
export const MULTICALL_BATCH = 32_768;

/**
 * `make()` once per `key` for `ttlMs` in memory (outside lists that change slowly: Coinbase's stocks, Robinhood's
 * registry, DexScreener's pools). A failure, or an answer `ok(answer)` calls unusable, is kept only `failMs`.
 */
const TTL = new Map();
export function cached(key, ttlMs, make, { failMs = 60_000, ok = () => true } = {}) {
  const now = Date.now();
  const hit = TTL.get(key);
  if (hit && hit.until > now) return hit.value;
  const value = Promise.resolve().then(make);
  const entry = { value, until: now + failMs };
  TTL.set(key, entry);
  value.then((v) => { if (TTL.get(key) === entry && ok(v)) entry.until = Date.now() + ttlMs; }, () => {});
  return value;
}

// ── the block at a time ──
// Base: 2 s blocks from genesis to block 53,556,127 (2026-11-05 18:00:01 UTC, the 200 ms upgrade), five a second since,
// every timestamp exact - so the block is computed and only read to confirm it.
const BASE_GENESIS_S = 1_686_789_347;
const BASE_FAST_BLOCK = 53_556_127n;
const BASE_FAST_S = 1_793_901_601;
const FIRST_BLOCK = new Map();
function baseGuess(t) {
  if (t < BASE_FAST_S) return t < BASE_GENESIS_S ? 0n : BigInt(Math.floor((t - BASE_GENESIS_S) / 2));
  return BASE_FAST_BLOCK + 5n * BigInt(t - BASE_FAST_S) + 4n;
}

/**
 * The block at or just before unix second `t` (the last block whose timestamp is `t` or less), on your client; with
 * `within`, a block at most that many before it (a log search's window covers the rest). Base's is computed and
 * confirmed with two reads; any other chain's is found by interpolating between known blocks (the latest and block 1 to
 * start), each guess followed by a read just past the boundary, with a halving step whenever a guess gains little: a
 * handful of reads where halving took ~30.
 */
export async function blockAtTime(read, t, { within = 0 } = {}) {
  const near = BigInt(within) + 1n;
  const seen = new Map();
  const at = (n) => {
    if (!seen.has(n)) seen.set(n, read.getBlock({ blockNumber: n }).then((b) => Number(b.timestamp)));
    return seen.get(n);
  };
  let lo = null;
  let hi = null;
  const learn = (n, ts) => {
    if (ts <= t) { if (!lo || n > lo.n) lo = { n, ts }; } else if (!hi || n < hi.n) hi = { n, ts };
  };
  if (read.chain?.id === 8453) {
    const g = baseGuess(t);
    const [a, b] = await Promise.allSettled([at(g), at(g + 1n)]);
    if (a.status === "fulfilled") learn(g, a.value);
    if (b.status === "fulfilled") learn(g + 1n, b.value);
    if (lo && hi && hi.n === lo.n + 1n) return lo.n;
  }
  if (!hi) {
    const head = await read.getBlock({ blockTag: "latest" });
    if (Number(head.timestamp) <= t) return head.number;
    learn(head.number, Number(head.timestamp));
  }
  if (!lo) {
    const key = read.chain?.id ?? null;
    let first = key !== null ? FIRST_BLOCK.get(key) : undefined;
    if (first === undefined) {
      first = await at(1n);
      if (key !== null) FIRST_BLOCK.set(key, first);
    }
    if (first > t) return 0n;
    learn(1n, first);
  }
  const hint = Number(read.chain?.blockTime) > 0 ? 1000 / Number(read.chain.blockTime) : 0;
  let width = hi.n - lo.n;
  for (let i = 0; i < 64 && hi.n - lo.n > near; i++) {
    const span = hi.n - lo.n;
    // blocks a second: the known blocks' own, but at first (block 1 to the latest) the chain's block time when it names one
    const rate = i === 0 && hint > 0 ? hint : Number(span) / Math.max(1, hi.ts - lo.ts);
    // a guess that gained little last time: halve instead, so no chain's block times make this slow
    const halve = i > 0 && span * 2n > width;
    // else the block just before where second t + 1 should start, between the two known blocks
    let g = halve ? lo.n + span / 2n
      : i === 0 && hint > 0 ? hi.n - BigInt(Math.floor((hi.ts - t - 1) * rate)) - 1n
        : lo.n + BigInt(Math.ceil((t + 1 - lo.ts) * rate)) - 1n;
    if (g <= lo.n) g = lo.n + 1n;
    if (g >= hi.n) g = hi.n - 1n;
    width = span;
    const ts = await at(g);
    learn(g, ts);
    if (halve || hi.n - lo.n <= near) continue;
    // then the other side of the boundary, as far past it as the guess was off plus `within`: most often that closes it
    let k = ts <= t ? g + near + BigInt(Math.ceil((t - ts) * rate)) : g - near - BigInt(Math.floor((ts - t - 1) * rate));
    if (k <= lo.n) k = lo.n + 1n;
    if (k >= hi.n) k = hi.n - 1n;
    if (k !== g) learn(k, await at(k));
  }
  return lo.n;
}

/** JSON from Gifted Stock's own API, for the few things only Gifted Stock keeps. */
export async function api(base, path, { method = "GET", body, token } = {}) {
  let r;
  try {
    r = await fetch(`${base}/api/agent/v1${path}`, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    // a network failure or a timeout is Gifted Stock out of reach, never a refusal of the request (29 Nov 2026)
    throw refuse("unavailable", "Gifted Stock could not be reached right now; try again shortly", 503);
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw refuse(j?.error ?? "unavailable", j?.message ?? `Gifted Stock answered ${r.status}`, r.status);
  return j;
}
