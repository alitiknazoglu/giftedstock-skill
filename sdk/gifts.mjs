// Gift boxes on your own RPC: make a gift (to wallets or behind a link), claim from a link, open boxes, take back what
// nobody claimed, top up a link (1.5.2), and a link's facts - step for step the agent API's plans, with the same request
// fields, refusal codes, checks and summary. Every chain read goes to your Base client (`clients.base`; names that are not
// basenames to `clients.mainnet`).
//
// What only Gifted Stock keeps goes to its public agent API (`api`, the site), and nothing else does:
//   - a gift's note text and a list link's wallets are saved there once the plan has passed every check and its simulation,
//     as the API saves them inside its own plan: POST /api/agent/v1/gift/list { wallets } (held to the same daily wallet
//     cap), then POST /api/agent/v1/gift/note { note }. The chain carries only their hash and root; the gift page and claim
//     page read the text and the list from there.
//   - a note's text for a claim's facts: GET /api/agent/v1/gift/note?hash=.
//   - claiming a verified-only link needs our verifier's EIP-712 approval, and a list link the proof from the list we keep:
//     those claims are planned by POST /api/agent/v1/tx/gift/claim itself (its own reads). A link anyone may
//     claim is planned here, on yours.
// Not checked here: whether another gift link already uses the link key (the API checks it): make a fresh key for
// every link, as the notes say.
import { encodeEventTopics, erc20Abi, getAddress, isAddress, keccak256, namehash, parseAbi, parseAbiItem, recoverTypedDataAddress, toBytes, zeroAddress } from "viem";
import { GiftedStockError, MULTICALL_BATCH, SDK_VERSION, addressOf, amountOf, api as askApi, blockAtTime, clientFor, idsOf, intOf, isRevert, noKeys, refuse, simFailure, step, units } from "./core.mjs";
import { cleanNote, noteHasLink, noteRefusal } from "./note.mjs";
import {
  GATE_LIST, GATE_SIGNED, GIFTS_V2, GIFT_TOKENS, USDC, V2_MAX_DIRECT, V2_MAX_LINK, VERIFIED_RULE, appSlot, buyable,
  feeSummary, giftCalls, gifts, giftsAbi, heldShown, iso, itemOut, listTreeRoot, minOf, needs, noteHash, notAWallet, priceOf,
  priceUnrouted, quoteRefusal, readMarket, refuseClearlyShort, refusal, revertName, short, simulated, sorted, tokenOf, topUpCalls, unitsOfUsd, usdSum,
} from "./gift-market.mjs";

const SITE = "https://www.giftedstock.com";
export const SHARE_URL = `${SITE}/gift?batch=<batchId>#k=<link key's private key>`;
const MAX_ITEMS = 20;
const NOTE_MAX = 140;
const LIST_MAX = 100_000;
const WHEN_MAX = 253_402_300_740;
const CLAIM_DAYS = 7;
const KEYISH = /^(0x)?[0-9a-fA-F]{64}$/;
/** A basket's tag as a note. */
export const BASKET_NOTE_RE = /^\s*(giftedstock\s+)?basket:/i;
const claimTypes = { Claim: [{ name: "batchId", type: "uint256" }, { name: "claimer", type: "address" }] };
const LATEST = SDK_VERSION;
const batchCreatedTopic = encodeEventTopics({ abi: giftsAbi, eventName: "BatchCreated" })[0];
const claimedTopic = encodeEventTopics({ abi: giftsAbi, eventName: "Claimed" })[0];

const obj = (v, field) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw refuse("bad_request", `${field} must be an object`);
  return v;
};

/** The skill this plan is for: the SDK builds skill 1.3.0's gifts and later (router v2, the app-fee slot), never 1.2.0's. */
function skillIn(v) {
  if (v === undefined || v === null || v === "") return;
  const m = typeof v === "string" ? /^1\.(\d{1,3})\.(\d{1,3})$/.exec(v.trim()) : null;
  if (!m) throw refuse("bad_skill", `skill must be the version of the skill you follow, like "${LATEST}"`);
  if (Number(m[1]) < 3) throw refuse("needs_skill", `the SDK builds skill ${LATEST}'s plans: send "skill": "${LATEST}"`);
}

// ── box designs ──────────────────────────────────────

const STICKER_IDS = ["frog", "cat", "dog", "bull", "bear", "rocket", "diamond", "moon"];
const DEFAULT_DESIGN = { box: "#2b2f36", ribbon: "#b3423a", title: "Gifted Stock", titleColour: "#2b2f36", stickers: { left: null, top: null, right: null } };
export const ZERO_DESIGN = `0x${"00".repeat(32)}`;
const TITLE_CHARS = /^[A-Za-z0-9 .,!?'\-&]*$/;
const titleFits = (title) => title.length <= 16 && TITLE_CHARS.test(title);
const titleRefusal = (title) => (title && noteHasLink(title) ? "a title can't hold a web link." : null);
const isDefault = (d) =>
  d.box.toLowerCase() === DEFAULT_DESIGN.box && d.ribbon?.toLowerCase() === DEFAULT_DESIGN.ribbon && d.title === DEFAULT_DESIGN.title &&
  d.titleColour.toLowerCase() === DEFAULT_DESIGN.titleColour && !d.stickers.left && !d.stickers.right && !d.stickers.top;
const colourHex = (hex) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a colour: ${hex}`);
  return m[1].toLowerCase();
};
const stickerByte = (id) => {
  if (!id) return "00";
  const n = STICKER_IDS.indexOf(id);
  if (n < 0) throw new Error(`no sticker ${id}`);
  return (n + 1).toString(16).padStart(2, "0");
};
function designWord(d) {
  if (isDefault(d)) return ZERO_DESIGN;
  if (!titleFits(d.title)) throw new Error(`the title cannot go on the chain: ${d.title}`);
  const title = [...d.title].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("").padEnd(32, "0");
  return `0x${colourHex(d.box)}${d.ribbon ? colourHex(d.ribbon) : "000000"}${d.ribbon ? "03" : "02"}${d.title ? colourHex(d.titleColour) : "000000"}${stickerByte(d.stickers.left)}${stickerByte(d.stickers.right)}${stickerByte(d.stickers.top)}${title}000000`;
}
function designOfWord(word) {
  const h = word.toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(`not a design word: ${word}`);
  if (/^0+$/.test(h)) return { ...DEFAULT_DESIGN, stickers: { left: null, top: null, right: null } };
  const byte = (i) => parseInt(h.slice(i * 2, i * 2 + 2), 16);
  const id = (i) => STICKER_IDS[byte(i) - 1] ?? null;
  let title = "";
  for (let i = 13; i < 29 && byte(i); i++) title += String.fromCharCode(byte(i));
  return {
    box: `#${h.slice(0, 6)}`, ribbon: byte(6) & 1 ? `#${h.slice(6, 12)}` : null, title,
    titleColour: title ? `#${h.slice(14, 20)}` : DEFAULT_DESIGN.titleColour, stickers: { left: id(10), right: id(11), top: id(12) },
  };
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;
/** A box's design as the contract keeps it: none (the Gifted Stock box), a design word, or the form's fields. */
function designIn(v) {
  if (v === undefined || v === null) return ZERO_DESIGN;
  const bad = (why) => refuse("bad_design", `design ${why}`);
  if (typeof v === "string") {
    if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw bad("must be a design word (0x + 64 hex) or an object of box, ribbon, title, titleColour and stickers");
    let word;
    try {
      const d = designOfWord(v);
      if (titleRefusal(d.title)) throw bad("title can't hold a web link");
      word = designWord(d);
    } catch (e) {
      if (e instanceof GiftedStockError) throw e;
      throw bad("is not a word gift boxes take");
    }
    if (word.toLowerCase() !== v.toLowerCase()) throw bad("is not a word gift boxes take");
    return word;
  }
  const o = obj(v, "design");
  for (const k of Object.keys(o)) if (!["box", "ribbon", "title", "titleColour", "titleColor", "stickers"].includes(k)) throw bad(`has no field ${k.slice(0, 40)}: it takes box, ribbon, title, titleColour and stickers`);
  const colour = (x, f) => {
    if (typeof x !== "string" || !COLOUR.test(x)) throw bad(`${f} must be a colour like "#9ccc00"`);
    return x.toLowerCase();
  };
  const d = { ...DEFAULT_DESIGN, stickers: { ...DEFAULT_DESIGN.stickers } };
  if (o.box !== undefined) d.box = colour(o.box, "box");
  if (o.ribbon !== undefined) d.ribbon = o.ribbon === null ? null : colour(o.ribbon, "ribbon");
  if (o.title !== undefined) {
    if (typeof o.title !== "string" || !titleFits(o.title)) throw bad("title: at most 16 letters, digits, spaces or . , ! ? ' - &");
    if (titleRefusal(o.title)) throw bad("title can't hold a web link");
    d.title = o.title;
  }
  const tc = o.titleColour ?? o.titleColor;
  if (tc !== undefined) d.titleColour = colour(tc, "titleColour");
  if (o.stickers !== undefined) {
    const s = obj(o.stickers, "design.stickers");
    for (const [side, id] of Object.entries(s)) {
      if (side !== "left" && side !== "right" && side !== "top") throw bad("stickers: left, right or top");
      if (id !== null && (typeof id !== "string" || !STICKER_IDS.includes(id))) throw bad(`stickers.${side}: null or one of ${STICKER_IDS.join(", ")}`);
      d.stickers[side] = id;
    }
  }
  try {
    return designWord(d);
  } catch {
    throw bad("cannot go onchain");
  }
}

// ── input ──────────────────────────────────────────────────────────────────────────────

function tokenIn(v, field) {
  if (typeof v !== "string" || v.length > 64) throw refuse("bad_token", `${field} must be a ticker (NVDAc, USDC, ETH) or a token address`);
  const s = v.trim();
  const t = /^0x[0-9a-fA-F]{40}$/.test(s) ? tokenOf(s) : GIFT_TOKENS.find((x) => x.ticker.toLowerCase() === s.toLowerCase());
  if (!t) {
    const near = GIFT_TOKENS.find((x) => x.ticker.toLowerCase() === `${s.toLowerCase()}c`);
    const asked = `"${s.slice(0, 42)}"`;
    throw refuse("unknown_token", near
      ? `${field} ${asked} is not a gift token: did you mean ${near.ticker} (${near.address})?`
      : `${field} ${asked} is not a token gift boxes take: Coinbase tokenized stocks on Base (NVDAc, TSLAc...), tokens (cbBTC, BNKR...), USDC or ETH; GET /api/agent/v1/tokens?chain=base&skill=${LATEST} lists them (a Robinhood Chain stock token can't go in a gift)`);
  }
  return t;
}

function itemsIn(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_ITEMS) throw refuse("bad_items", `items must be a list of 1 to ${MAX_ITEMS} tokens: what each box holds`);
  const asks = v.map((x, i) => {
    const o = obj(x, `items[${i}]`);
    const t = tokenIn(o.token, `items[${i}].token`);
    if ((o.amount === undefined) === (o.usd === undefined)) throw refuse("bad_items", `items[${i}] takes one of amount (in ${t.ticker}) or usd (dollars)`);
    if (o.usd !== undefined) {
      if (typeof o.usd !== "string" || !/^\d{1,7}(\.\d{1,2})?$/.test(o.usd)) throw refuse("bad_amount", `items[${i}].usd must be dollars as a decimal string with at most 2 places, like "1" or "2.50"`);
      if (Number(o.usd) < 0.01) throw refuse("below_minimum", `items[${i}]: at least $0.01 of each token`);
      return { t, usd: o.usd };
    }
    return { t, amount: amountOf(o.amount, t.decimals, `items[${i}].amount`) };
  });
  const seen = new Set();
  for (const a of asks) {
    if (seen.has(a.t.address.toLowerCase())) throw refuse("bad_items", `${a.t.ticker} is in items twice`);
    seen.add(a.t.address.toLowerCase());
  }
  return asks;
}

/** Each item in raw units, priced as the form prices it, held to a cent and the contract's minimum. */
function boxItems(m, asks) {
  return asks.map((a) => {
    const price = priceOf(m, a.t.address);
    if (!(price > 0)) throw refuse("no_price", `${a.t.ticker} has no price right now, so it can't be priced into a box: leave it out or try again later`, 409);
    const amount = a.usd !== undefined ? unitsOfUsd(Number(a.usd), a.t.decimals, price) : a.amount;
    if (amount === 0n || amount < unitsOfUsd(0.01, a.t.decimals, price)) throw refuse("below_minimum", `${a.t.ticker}: at least $0.01 of each token in a box`);
    const min = minOf(m, a.t.address);
    if (amount < min) throw refuse("below_minimum", `${a.t.ticker}: below a box's minimum of ${units(min, a.t.decimals)} ${a.t.ticker}`);
    return { token: a.t.address, amount };
  });
}

/** USDC or ETH: the gift router buys what each box holds (skill 1.3.0 and later). */
export function payIn(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (s === "usdc") return "USDC";
  if (s === "eth") return "ETH";
  throw refuse("bad_pay", `payWith must be "USDC" or "ETH": the gift router buys what each box holds as the gift is made`);
}

function noteIn(v) {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw refuse("bad_note", "note must be a string");
  const note = v.trim();
  if (cleanNote(v) !== note) throw refuse("bad_note", "a note is one line with no hidden characters: no line breaks, tabs or invisible marks");
  if (note.length > NOTE_MAX) throw refuse("bad_note", `note holds at most ${NOTE_MAX} characters`);
  if (BASKET_NOTE_RE.test(note)) throw refuse("bad_note", "a note can't start with basket:");
  if (noteRefusal(note)) throw refuse("bad_note", "a note can't hold a web link");
  return note;
}

function whenIn(v, field) {
  const n = typeof v === "number" ? v
    : typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v)
    : typeof v === "string" && v.length <= 40 ? Math.floor(Date.parse(v) / 1000)
    : NaN;
  if (!Number.isSafeInteger(n) || n < 0 || n > WHEN_MAX) throw refuse("bad_time", `${field} must be unix seconds or an ISO 8601 date, before year 10000`);
  return n;
}

function linkIn(v, owner, now) {
  const o = obj(v, "link");
  noKeys(o, "link.");
  const boxes = intOf(o.boxes, "link.boxes", 1, V2_MAX_LINK);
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
  const closesAt = o.closesAt === undefined ? now + CLAIM_DAYS * 86_400 : o.closesAt === null || o.closesAt === 0 ? 0 : whenIn(o.closesAt, "link.closesAt");
  if (closesAt !== 0 && (closesAt <= now || closesAt <= opensAt)) throw refuse("bad_time", "claims must close after they open and later than now");
  const k = o.linkKeyAddress;
  if (typeof k === "string" && KEYISH.test(k.trim())) {
    throw refuse("private_key_sent", "link.linkKeyAddress looks like a private key: send only its address. A key sent anywhere is no longer secret: make a new one");
  }
  const linkKey = addressOf(k, "link.linkKeyAddress");
  if (linkKey === zeroAddress) throw refuse("bad_link_key", "link.linkKeyAddress must be an address of a key made for this link");
  if (linkKey === owner) throw refuse("bad_link_key", "link.linkKeyAddress must be a fresh key made for this link, never this wallet's own: its private key goes into share URL");
  return { boxes, who, list, opensAt, closesAt, linkKey };
}

function toIn(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > V2_MAX_DIRECT) throw refuse("bad_to", `to must be a list of 1 to ${V2_MAX_DIRECT} wallets: addresses or names like name.base.eth`);
  return v.map((x, i) => {
    if (typeof x !== "string" || x.length > 255) throw refuse("bad_to", `to[${i}] must be an address or a name`);
    const s = x.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(s) && !(s.toLowerCase().endsWith(".eth") && s.length > 4)) throw refuse("bad_to", `to[${i}] must be an address or a name ending .eth`);
    return s;
  });
}

// ── names (lookups and reverse lookups) on your clients ───────────────────────────────────────

const REGISTRY = "0xB94704422c2a1E396835A571837Aa5AE53285a95";
const registryAbi = parseAbi(["function resolver(bytes32 node) view returns (address)"]);
const resolverAbi = parseAbi(["function name(bytes32 node) view returns (string)", "function addr(bytes32 node) view returns (address)"]);
const nonZero = (a) => a && !/^0x0{40}$/i.test(a);

/** viem's ENS normalizer, loaded only when a name is asked (most plans name none). */
let ens;
const normalizer = () => (ens ??= import("viem/ens").then((m) => m.normalize));

/** name -> wallet: a basename on your Base client first, then ENS on your mainnet client; null for none, undefined unsure. */
async function lookupName(clients, name) {
  const normalize = await normalizer();
  let n;
  try {
    n = normalize(name.trim());
  } catch {
    return null;
  }
  if (!/^[^\s]+\.[a-z]{2,}$/i.test(n) || n.startsWith("0x")) return null;
  const b = clientFor(clients, "base");
  let unsure = false;
  try {
    const node = namehash(n);
    const resolver = await b.readContract({ address: REGISTRY, abi: registryAbi, functionName: "resolver", args: [node] }).catch(() => undefined);
    if (resolver === undefined) unsure = true;
    if (nonZero(resolver)) {
      const addr = await b.readContract({ address: resolver, abi: resolverAbi, functionName: "addr", args: [node] });
      if (nonZero(addr)) return getAddress(addr);
    }
  } catch {
    unsure = true;
  }
  const main = clients?.mainnet ?? clients?.[1];
  if (!main) return unsure ? undefined : null;
  try {
    return (await main.getEnsAddress({ name: n })) ?? (unsure ? undefined : null);
  } catch {
    return undefined;
  }
}

async function mapLimited(xs, limit, fn) {
  const out = new Array(xs.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < xs.length) {
      const i = next++;
      try {
        out[i] = await fn(xs[i], i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, worker));
  return out;
}

async function resolveTo(clients, asked) {
  return mapLimited(asked, 8, async (s, i) => {
    // an ENS name (not a basename) resolves only on mainnet: without that client it is the caller's to give, not unknown
    if (!/^0x/.test(s) && /\.eth$/i.test(s.trim()) && !/\.base\.eth$/i.test(s.trim()) && !(clients?.mainnet ?? clients?.[1])) {
      throw refuse("bad_recipient", `to[${i}] "${s.slice(0, 100)}" is an ENS name: give clients.mainnet to resolve ENS names, or send an address`);
    }
    const wallet = /^0x/.test(s) ? addressOf(s, `to[${i}]`) : (await lookupName(clients, s.toLowerCase())) ?? null;
    if (!wallet) throw refuse("unknown_name", `to[${i}] "${s.slice(0, 100)}" is not a wallet or a name we can find`);
    if (wallet === zeroAddress) throw refuse("bad_to", `to[${i}] is zero address`);
    return { asked: s, wallet };
  });
}

/** A wallet's basename (or, with a mainnet client, its ENS name), only when the name resolves back to it. */
async function nameOf(clients, wallet) {
  const b = clientFor(clients, "base");
  try {
    const node = namehash(`${wallet.slice(2).toLowerCase()}.80002105.reverse`);
    const resolver = await b.readContract({ address: REGISTRY, abi: registryAbi, functionName: "resolver", args: [node] });
    if (nonZero(resolver)) {
      const name = await b.readContract({ address: resolver, abi: resolverAbi, functionName: "name", args: [node] });
      if (name && (await lookupName(clients, name))?.toLowerCase() === wallet.toLowerCase()) return name;
    }
  } catch {
    // no basename read: the mainnet one below
  }
  const main = clients?.mainnet ?? clients?.[1];
  if (!main) return null;
  return main.getEnsName({ address: wallet }).catch(() => null);
}

// ── output ─────────────────────────────────────────────────────────────────────────────────────────────────────

function whoOf(gateKind, gate) {
  if (gateKind === GATE_LIST) return { who: "list", words: "wallets on a list" };
  if (gateKind === GATE_SIGNED) {
    return gate.toLowerCase() === VERIFIED_RULE.toLowerCase() ? { who: "verified", words: "verified wallets with link" } : { who: "other", words: "an approval this site does not give" };
  }
  return { who: "anyone", words: "anyone with link" };
}

function linkStatus(b, now) {
  if (b.unclaimed === 0) return b.minted === null ? "none_left" : b.minted < b.boxes ? "taken_back" : "all_claimed";
  if (b.claimFrom && now < b.claimFrom) return "not_open_yet";
  if (b.claimUntil && now >= b.claimUntil) return "closed";
  if (whoOf(b.gateKind, b.gate).who === "other") return "not_claimable_here";
  return "open";
}

/** A gift's head; one never made is "no_gift" (the contract reverts NoBatch for it), not a failed read. */
async function batchOf(c, batchId) {
  try {
    return await c.readContract({ ...gifts, functionName: "batchOf", args: [batchId] });
  } catch (e) {
    if (/NoBatch/.test(revertName(e) ?? "")) throw refuse("no_gift", `there is no gift #${batchId}`, 404);
    throw simFailure(e);
  }
}

/** A call tried on the gift box first: a refusal in its words, a failed read a 503 to retry. */
async function tried(c, functionName, args, account) {
  try {
    await c.simulateContract({ ...gifts, functionName, args, account });
  } catch (e) {
    const name = revertName(e) ?? (isRevert(e) ? "reverted" : null);
    if (name) throw refusal(name);
    throw simFailure(e);
  }
}

/** A note's text, from the store that keeps it by its hash (GET /api/agent/v1/gift/note); null for none. */
async function noteText(site, hash) {
  if (!hash || /^0x0{64}$/.test(hash)) return null;
  const r = await askApi(site, `/gift/note?hash=${hash}`);
  // only the text that IS the gift's hash: an answer that differs is no note of this gift
  return typeof r?.note === "string" && keccak256(toBytes(r.note)).toLowerCase() === String(hash).toLowerCase() ? r.note : null;
}

function body0(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the request must be an object");
}

// ── make a gift ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, items: [{ token, amount | usd }], payWith: "USDC" | "ETH", to?: [address or name] | link?: { boxes, who,
 * list?, opensAt?, closesAt?, linkKeyAddress }, boxes?, note?, design? }` -> a gift's plan, as POST /api/agent/v1/tx/gift.
 * `api`: the site whose store keeps the note and a list link's wallets.
 */
export async function giftPlan(clients, body, { api = SITE } = {}) {
  body0(body);
  noKeys(body, "", ["design"]);
  skillIn(body.skill);
  const c = clientFor(clients, "base");
  const owner = addressOf(body.wallet, "wallet");
  const asks = itemsIn(body.items);
  const payWith = payIn(body.payWith);
  const note = noteIn(body.note);
  const design = designIn(body.design);
  const hasTo = body.to !== undefined && body.to !== null;
  const hasLink = body.link !== undefined && body.link !== null;
  if (hasTo === hasLink) throw refuse("bad_request", "give to (wallets, a box each) or link (a share link anyone allowed can claim from), one of them");
  const now = Math.floor(Date.now() / 1000);
  const link = hasLink ? linkIn(body.link, owner, now) : null;
  const toAsked = hasTo ? toIn(body.to) : [];
  const boxes = link ? link.boxes : toAsked.length;
  if (body.boxes !== undefined && intOf(body.boxes, "boxes", 1, V2_MAX_LINK) !== boxes) {
    throw refuse("bad_boxes", link ? "boxes must be link.boxes" : "a direct gift makes a box for each wallet in to: boxes must be their count");
  }

  // the market, read once on your client (the API reads a 20-second copy for its first check, then a fresh one)
  const m = await readMarket(c);
  for (const a of asks) if (!buyable(m, a.t.address)) await priceUnrouted(c, m, a.t.address);
  // a wallet clearly short is told before the names, the recipients' code and the quotes are read
  let heldEarly;
  {
    let short6 = null;
    try {
      let usd = 0;
      for (const x of needs(boxItems(m, asks), boxes, m.feeBps, appSlot(m).bps)) {
        const t = tokenOf(x.token);
        const price = priceOf(m, x.token);
        if (!t || !(price > 0)) throw new Error("unpriced");
        usd += (Number(x.need) / 10 ** t.decimals) * price;
      }
      short6 = BigInt(Math.floor(usd * 1e6));
    } catch {
      short6 = null;
    }
    if (short6 !== null) heldEarly = await refuseClearlyShort(c, owner, payWith, m, "gift", { usd6: short6 });
  }
  if (m.paused) throw refuse("paused", "new gifts are paused right now", 409);
  const slot = appSlot(m);
  for (const a of asks) {
    const r = m.rules[a.t.address.toLowerCase()];
    if (r?.status !== "success") throw refuse("unavailable", "a token's rule could not be read right now; try again shortly", 503);
    if (!r.result.allowed) throw refuse("token_not_allowed", `${a.t.ticker} can't go in a gift box right now`, 409);
  }
  for (const i of [10, 11, 12]) if (parseInt(design.slice(2 + i * 2, 4 + i * 2), 16) > m.maxSticker) throw refuse("bad_design", "a sticker on this design is not onchain yet: pick another");
  const items = sorted(boxItems(m, asks));

  if (link?.who === "verified" && !m.verified) throw refuse("verified_off", "verified links are off right now: pick anyone or a list", 409);
  const off = items.find((i) => !buyable(m, i.token));
  if (off) throw refuse("not_buyable", `${tokenOf(off.token)?.ticker ?? "a token"} can't be bought into a box right now`);

  let to = [];
  if (link) {
    // a key used before is somebody's wallet: its private half would go into a URL anyone may read. Whether another link
    // already has it only Gifted Stock's record says (GET /api/agent/v1/gift/link-key/<address>, 29 Nov 2026: it was a
    // note and the plan went on); out of reach, the plan waits
    const [code, nonce, bal, taken] = await Promise.all([
      c.getCode({ address: link.linkKey }), c.getTransactionCount({ address: link.linkKey }), c.getBalance({ address: link.linkKey }),
      askApi(api, `/gift/link-key/${link.linkKey}`).catch(() => null),
    ]);
    if ((code && code !== "0x") || nonce > 0 || bal > 0n) {
      throw refuse("link_key_used", "link.linkKeyAddress has been used on Base: its private key goes into share URL, so make a fresh key for each link and keep nothing on it");
    }
    if (typeof taken?.used !== "boolean" || !isAddress(String(taken.address ?? "")) || getAddress(taken.address) !== getAddress(link.linkKey)) {
      throw refuse("unavailable", "whether another gift link already has this link key could not be read right now; try again shortly", 503);
    }
    if (taken.used) throw refuse("link_key_used", "link.linkKeyAddress is another link's key: anyone with that link's URL could claim this one too, so make a fresh key for each link");
  } else {
    to = await resolveTo(clients, toAsked);
    const bad = await notAWallet(c, to.map((x) => x.wallet));
    if (bad) throw refuse("not_a_wallet", `${bad} is a contract, not a wallet: a box sent there can never be opened`);
  }
  const tree = link?.list ? listTreeRoot(link.list) : null;

  let built;
  try {
    const shown = heldShown(m, items, boxes, slot.bps, payWith);
    built = await giftCalls(c, owner, m, {
      items, boxes, recipients: to.map((x) => x.wallet), link: !!link, listRoot: tree?.root, verified: link?.who === "verified",
      claimFrom: link?.opensAt || undefined, claimUntil: link?.closesAt || undefined, design, note, payWith, ...(shown ? { shown } : {}),
    }, link?.linkKey ?? null);
  } catch (e) {
    throw quoteRefusal(e);
  }
  const { calls, quote } = built;

  const n = needs(items, boxes, m.feeBps, slot.bps);
  // the balance the clear-short check read a moment ago, else read now
  const held = heldEarly ?? (payWith === "USDC"
    ? await c.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
    : await c.getBalance({ address: owner }));
  if (payWith === "USDC" && held < quote.budget) throw refuse("insufficient_balance", `not enough for this gift: it needs ${units(quote.budget, 6)} USDC at most (wallet holds ${units(held, 6)})`, 409);
  if (payWith === "ETH" && held < quote.value) throw refuse("insufficient_balance", `not enough for this gift: it needs ${units(quote.value, 18)} ETH at most, plus gas (wallet holds ${units(held, 18)})`, 409);

  const each = items.map((i) => itemOut(m, i.token, i.amount));
  const who = !link ? null
    : link.who === "list" ? `${tree.size.toLocaleString("en-US")} ${tree.size === 1 ? "wallet" : "wallets"} on a list`
    : link.who === "verified" ? "verified wallets with link"
    : "anyone with link";
  const steps = calls.map((x) => {
    if (x.functionName === "approve") {
      const [spender, amount] = x.args;
      const t = tokenOf(x.to);
      return step("base", x, `approve exactly ${units(amount, t.decimals)} ${t.ticker} for gift router (${short(spender)})`);
    }
    const what = link ? `make a gift link of ${boxes.toLocaleString("en-US")} ${boxes === 1 ? "box" : "boxes"} (${who})` : `send ${boxes} gift ${boxes === 1 ? "box" : "boxes"}, one to each wallet`;
    const paid = payWith === "USDC" ? `paid with at most ${units(quote.budget, 6)} USDC, stocks bought as it goes` : `paid with at most ${units(quote.value, 18)} ETH, stocks bought as it goes`;
    return step("base", x, `${what}, each holding ${each.map((e) => `${e.amount} ${e.ticker}`).join(" + ")}, ${paid}`);
  });
  const sim = await simulated(c, owner, steps);

  // kept once the plan holds, as the API keeps them: the list first (held to the day's cap), then the note
  if (tree && link?.list) {
    const kept = await askApi(api, "/gift/list", { method: "POST", body: { wallets: [...new Set(link.list)], wallet: owner } });
    if (kept?.root?.toLowerCase() !== tree.root.toLowerCase()) throw refuse("unavailable", "the wallet list was kept under another root: build the plan again", 503);
  }
  if (note) {
    const kept = await askApi(api, "/gift/note", { method: "POST", body: { note } });
    if (kept?.hash?.toLowerCase() !== noteHash(note).toLowerCase()) throw refuse("unavailable", "the note was kept under another hash: build the plan again", 503);
  }

  const fee = n.map((x) => itemOut(m, x.token, x.fee));
  const total = n.map((x) => itemOut(m, x.token, x.need));
  const batchTopic = batchCreatedTopic;
  const notes = [
    `send steps in order from ${owner}, each once one before it is mined (a wallet that batches calls may send them as one batch)`,
    `gift router buys stocks as it makes gift: send last step before validUntil (${iso(Number(quote.deadline))}) or build plan again; its gas moves with pools, so estimate it and add half, as giftedstock.com does`,
    payWith === "USDC" ? "USDC a buy does not spend comes back to this wallet in same transaction" : "ETH a buy does not spend comes back to this wallet as ETH in same transaction",
    ...(link ? [
      `once last step is mined, its receipt holds a BatchCreated log from ${GIFTS_V2} (topic0 ${batchTopic}): batchId is its topics[1], a uint256`,
      `share URL: ${SHARE_URL} - private key of link.linkKeyAddress, 0x and 64 hex. Anyone with link can claim while boxes are left, so share it only where you mean to; it never needs to reach this API`,
      "boxes nobody claimed stay yours: take them back any time with POST /api/agent/v1/tx/gift/take-back",
      ...(link.list && tree && boxes > tree.size ? [`only ${tree.size.toLocaleString("en-US")} wallets are on list: other boxes stay yours to take back`] : []),
    ] : ["each box arrives sealed in its wallet: its holder opens it on giftedstock.com/gift or with POST /api/agent/v1/tx/gift/open"]),
    ...(note ? ["note is kept by its hash and shows with gift once it is made"] : []),
  ];
  return {
    action: link ? "gift_link_create" : "gift_create",
    chain: "base",
    steps,
    summary: {
      gift: link ? "link" : "direct",
      boxes,
      eachBox: each,
      eachBoxUsd: usdSum(each),
      fee: feeSummary(m, slot, fee),
      total: { tokens: total, usd: usdSum(total) },
      pay: payWith === "USDC" ? { with: "USDC", atMost: units(quote.budget, 6), unspentComesBack: true } : { with: "ETH", atMost: units(quote.value, 18), unspentComesBack: true },
      ...(link
        ? {
            link: {
              who: link.who, words: who,
              opensAt: link.opensAt ? iso(link.opensAt) : "at once",
              closesAt: link.closesAt ? iso(link.closesAt) : "no end",
              linkKeyAddress: link.linkKey,
              ...(tree ? { listRoot: tree.root, listSize: tree.size } : {}),
              shareUrl: SHARE_URL,
              batchId: `topics[1] of BatchCreated (${batchTopic}) in last step's receipt`,
            },
          }
        : { to }),
      note: note || null,
      design,
      contract: GIFTS_V2,
      simulated: sim,
      pricesAt: iso(now),
    },
    validUntil: Number(quote.deadline),
    notes,
  };
}

// ── claim from a link ──────────────────────────────────────────────────────────────────────────────────────────

let domainCache;
async function domainOf(c) {
  if (domainCache) return domainCache;
  const d = await c.readContract({ ...gifts, functionName: "eip712Domain" });
  domainCache = { name: d[1], version: d[2], chainId: Number(d[3]), verifyingContract: d[4] };
  return domainCache;
}

/**
 * `{ wallet, batchId, signature? }` -> one box from a link, in two calls, as POST /api/agent/v1/tx/gift/claim: without
 * `signature` the EIP-712 typed data the link's key signs for this wallet; with it, the claim. A link anyone may claim is
 * read and planned on your client; a verified-only link (our verifier's approval) or a list link (the proof from the list
 * we keep) is planned by that endpoint, which only Gifted Stock can give them.
 */
export async function giftClaimPlan(clients, body, { api = SITE } = {}) {
  body0(body);
  noKeys(body, "");
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const batchId = BigInt(intOf(body.batchId, "batchId", 1, Number.MAX_SAFE_INTEGER));
  const [batch, claimed, block, domain] = await Promise.all([
    batchOf(c, batchId),
    c.readContract({ ...gifts, functionName: "claimedBy", args: [batchId, wallet] }),
    c.getBlock({ blockTag: "latest" }),
    domainOf(c),
  ]).catch((e) => { throw e instanceof GiftedStockError ? e : simFailure(e); });
  const [creator, , gateKind, linkKey, boxes, unclaimed, claimFrom, claimUntil, gate, , messageHash] = batch;
  if (linkKey === zeroAddress) {
    throw creator === zeroAddress
      ? refuse("no_gift", `there is no gift #${batchId}`, 404)
      : refuse("not_a_link", `gift #${batchId} went straight to its wallets: it has no link to claim from`, 404);
  }
  const g = whoOf(gateKind, gate);
  if (g.who === "other") throw refuse("not_claimable_here", "this link takes an approval this site does not give.", 409);
  // a verified-only or list link: Gifted Stock's verifier approval or its list's proof, so planned by the API. Its sign
  // request is held to this wallet, this link and the gift box's own domain before anything is signed; a plan it answers goes through verify.mjs as any other
  if (g.who === "verified" || g.who === "list") {
    const a = await askApi(api, "/tx/gift/claim", { method: "POST", body: { ...body, wallet, batchId: batchId.toString() } });
    // without a signature the answer is a sign request: its typed data must be this wallet's Claim of this link on the
    // gift box's own domain, and what goes back is rebuilt here from your client, never Gifted Stock's object as it came
    // (29 Nov 2026: a sign request without typedData passed as it was, and the one checked was returned as sent)
    if (body.signature === undefined || body.signature === null) {
      const td = a?.sign?.typedData;
      const typesOk = (t) => JSON.stringify(t?.Claim) === JSON.stringify(claimTypes.Claim) && Object.keys(t ?? {}).every((k) => k === "Claim" || k === "EIP712Domain");
      const ok = a?.action === "gift_claim_sign" && Array.isArray(a.steps) && a.steps.length === 0 && td && typeof td === "object"
        && td.primaryType === "Claim" && typesOk(td.types) && isAddress(String(td.message?.claimer ?? "")) && getAddress(String(td.message.claimer)) === wallet && String(td.message?.batchId) === batchId.toString()
        && td.domain?.name === domain.name && td.domain?.version === domain.version && Number(td.domain?.chainId) === domain.chainId
        && isAddress(String(td.domain?.verifyingContract ?? "")) && getAddress(String(td.domain.verifyingContract)) === getAddress(domain.verifyingContract);
      if (!ok) throw refuse("server_differs", "Gifted Stock's claim answer is not a Claim for this wallet and link on the gift box: nothing was signed", 502);
      const note = await noteText(api, messageHash);
      return {
        action: "gift_claim_sign",
        chain: "base",
        steps: [],
        sign: { with: "link key: private key after #k= in share URL", typedData: { domain, types: claimTypes, primaryType: "Claim", message: { batchId: batchId.toString(), claimer: wallet } } },
        summary: {
          batchId: batchId.toString(), from: creator, boxes, boxesLeft: unclaimed, who: g.who, words: g.words,
          opensAt: claimFrom ? iso(claimFrom) : "at once", closesAt: claimUntil ? iso(claimUntil) : "no end", note, linkKeyAddress: linkKey, claimer: wallet,
        },
        notes: [
          "sign typedData with link's key where you run, as EIP-712 (viem: privateKeyToAccount(key).signTypedData(typedData)); never send that key",
          "eth_signTypedData_v4 also wants types.EIP712Domain: name string, version string, chainId uint256, verifyingContract address",
          `then call this again with same wallet and batchId plus "signature": 65 bytes, 0x and 130 hex`,
          `a key whose address is not ${linkKey} is an old link's: a link made anew has a new key`,
        ],
      };
    }
    // with one, a plan: its steps go through verify.mjs (createGiftedStock's checked), nothing to sign is passed on
    if (!a || !Array.isArray(a.steps) || a.steps.length === 0 || a.sign !== undefined) throw refuse("server_differs", "Gifted Stock's claim answer is not a claim plan: nothing was signed", 502);
    return a;
  }
  const note = await noteText(api, messageHash);
  const now = Number(block.timestamp);
  if (unclaimed === 0) throw refuse("none_left", "nothing left on this link.", 409);
  if (claimFrom && now < claimFrom) throw refuse("not_open_yet", `claims on this link open ${iso(claimFrom)}.`, 409);
  if (claimUntil && now >= claimUntil) throw refuse("claims_closed", "claims on this link have closed.", 409);
  if (claimed) throw refuse("already_claimed", "this wallet already claimed one from this link.", 409);

  const typedData = { domain, types: claimTypes, primaryType: "Claim", message: { batchId: batchId.toString(), claimer: wallet } };
  const facts = {
    batchId: batchId.toString(), from: creator, boxes, boxesLeft: unclaimed, who: g.who, words: g.words,
    opensAt: claimFrom ? iso(claimFrom) : "at once", closesAt: claimUntil ? iso(claimUntil) : "no end", note,
  };
  const sigIn = body.signature;
  if (sigIn === undefined || sigIn === null) {
    return {
      action: "gift_claim_sign",
      chain: "base",
      steps: [],
      sign: { with: "link key: private key after #k= in share URL", typedData },
      summary: { ...facts, linkKeyAddress: linkKey, claimer: wallet },
      notes: [
        "sign typedData with link's key where you run, as EIP-712 (viem: privateKeyToAccount(key).signTypedData(typedData)); never send that key",
        "eth_signTypedData_v4 also wants types.EIP712Domain: name string, version string, chainId uint256, verifyingContract address",
        `then call this again with same wallet and batchId plus "signature": 65 bytes, 0x and 130 hex`,
        `a key whose address is not ${linkKey} is an old link's: a link made anew has a new key`,
      ],
    };
  }
  if (typeof sigIn !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(sigIn)) throw refuse("bad_signature", "signature must be 65 bytes: 0x and 130 hex");
  let signer;
  try {
    signer = await recoverTypedDataAddress({ domain, types: claimTypes, primaryType: "Claim", message: { batchId, claimer: wallet }, signature: sigIn });
  } catch {
    throw refuse("bad_signature", "signature does not recover: sign typedData exactly as this endpoint gave it");
  }
  if (signer !== getAddress(linkKey)) throw refuse("bad_link_signature", "signature is not from this link's key, for this wallet and link: sign with key after #k= (a link made anew has a new key)", 400);
  const args = [batchId, sigIn, 0n, "0x", []];
  await tried(c, "claim", args, wallet);
  return {
    action: "gift_claim",
    chain: "base",
    steps: [step("base", { to: GIFTS_V2, abi: giftsAbi, functionName: "claim", args }, `claim one gift box from link #${batchId} into ${short(wallet)}`)],
    summary: { ...facts, claimer: wallet, contract: GIFTS_V2, simulated: "passed" },
    notes: [
      `send it from ${wallet}: claim names this wallet and no other can use it`,
      `box arrives sealed: its id is topics[2] of Claimed log (${claimedTopic}) in receipt. Open it with POST /api/agent/v1/tx/gift/open`,
    ],
  };
}

// ── open boxes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `{ wallet, ids }` -> open sealed gift boxes the wallet holds, up to 200, as POST /api/agent/v1/tx/gift/open. */
export async function giftOpenPlan(clients, body) {
  body0(body);
  noKeys(body, "");
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const ids = idsOf(body.ids, "ids", 200);
  // each box's holder and state in one request
  const both = await c.multicall({ batchSize: MULTICALL_BATCH, contracts: [
    ...ids.map((id) => ({ ...gifts, functionName: "ownerOf", args: [id] })),
    ...ids.map((id) => ({ ...gifts, functionName: "boxOf", args: [id] })),
  ] }).catch((e) => { throw simFailure(e); });
  const owners = both.slice(0, ids.length);
  const infos = both.slice(ids.length);
  const rows = ids.map((id, i) => {
    if (owners[i].status !== "success" || infos[i].status !== "success") throw refuse("no_box", `there is no gift box #${id}`, 404);
    if (getAddress(owners[i].result) !== wallet) throw refuse("not_holder", `gift box #${id} is not this wallet's: a box is opened by its holder`, 403);
    const [batchId, state] = infos[i].result;
    if (state !== 1) throw refuse("not_sealed", `gift box #${id} is already opened`, 409);
    return { id, batchId };
  });
  rows.sort((a, b) => (a.batchId === b.batchId ? (a.id < b.id ? -1 : 1) : a.batchId < b.batchId ? -1 : 1));
  const sortedIds = rows.map((r) => r.id);
  await tried(c, "open", [sortedIds], wallet);
  return {
    action: "gift_open",
    chain: "base",
    steps: [step("base", { to: GIFTS_V2, abi: giftsAbi, functionName: "open", args: [sortedIds] }, `open ${ids.length === 1 ? `gift box #${ids[0]}` : `${ids.length} gift boxes`}: what each holds goes to ${short(wallet)}`)],
    summary: { boxes: sortedIds.map(String), gifts: [...new Set(rows.map((r) => r.batchId.toString()))], holder: wallet, contract: GIFTS_V2, simulated: "passed" },
    notes: [
      "each box's tokens go to this wallet and box stays as an opened record that cannot move",
      "a token that cannot move right then (a paused stock) waits as a pending balance: GET /api/agent/v1/gifts lists it; it waits in the gift contract for this wallet until the token moves again: tell your human (this skill plans no withdrawal of it)",
    ],
  };
}

// ── take back a link's boxes ───────────────────────────────────────────────────────────────────────────────────

/** `{ wallet, batchId }` -> its maker takes back every box of a link nobody claimed, as POST /api/agent/v1/tx/gift/take-back. */
export async function giftTakeBackPlan(clients, body) {
  body0(body);
  noKeys(body, "");
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  const batchId = BigInt(intOf(body.batchId, "batchId", 1, Number.MAX_SAFE_INTEGER));
  const [creator, , , linkKey, boxes, unclaimed] = await batchOf(c, batchId);
  if (creator === zeroAddress) throw refuse("no_gift", `there is no gift #${batchId}`, 404);
  if (linkKey === zeroAddress) throw refuse("not_a_link", `gift #${batchId} went straight to its wallets: those boxes are theirs`, 409);
  if (getAddress(creator) !== wallet) throw refuse("not_creator", "only its maker can take a link's boxes back", 403);
  if (unclaimed === 0) throw refuse("none_left", "nothing left on this link to take back", 409);
  const items = await c.readContract({ ...gifts, functionName: "batchItems", args: [batchId] }).catch((e) => { throw simFailure(e); });
  const args = [batchId, unclaimed, wallet];
  await tried(c, "reclaim", args, wallet);
  const back = items.map((i) => itemOut(null, i.token, i.amount * BigInt(unclaimed)));
  return {
    action: "gift_take_back",
    chain: "base",
    steps: [step("base", { to: GIFTS_V2, abi: giftsAbi, functionName: "reclaim", args }, `take back ${unclaimed.toLocaleString("en-US")} ${unclaimed === 1 ? "box" : "boxes"} nobody claimed from link #${batchId}: ${back.map((x) => `${x.amount} ${x.ticker}`).join(" + ")} back to ${short(wallet)}`)],
    summary: { batchId: batchId.toString(), boxes, takingBack: unclaimed, back, to: wallet, contract: GIFTS_V2, simulated: "passed" },
    notes: [
      "a box claimed before this is mined stays its claimer's: gift contract takes back only what is left then",
      "once taken back this link is done: nothing more can be claimed from it",
    ],
  };
}

// ── top up a link ──────────────────────────────────────────────────────────────────────────────────────────────

const TOP_UP_FIELDS = ["wallet", "skill", "batchId", "boxes", "payWith"];
const RECLAIMED = parseAbiItem("event Reclaimed(uint256 indexed batchId, uint32 count, address to)");
/** A log read's piece, for an RPC that limits a getLogs range (10,000 blocks is the common limit). */
const LOG_SPAN = 10_000n;
/** 1.5.2 or later: 1.5.1's verify.mjs does not pin the router's topUp. */
const atLeast152 = (v) => {
  const m = typeof v === "string" ? /^1\.(\d{1,3})\.(\d{1,3})$/.exec(v.trim()) : null;
  return !!m && (Number(m[1]) > 5 || (Number(m[1]) === 5 && Number(m[2]) >= 2));
};

/**
 * `{ wallet, skill, batchId, boxes, payWith }` -> its maker adds `boxes` more boxes of the link's own contents, bought
 * now through router v2, as POST /api/agent/v1/tx/gift/top-up: the same checks, refusal codes, calls and summary, all on
 * your client. Whether a link with nothing left was taken back (no top up then) is told by its Reclaimed logs, read in
 * 10,000-block pieces on an RPC that will not read the whole range at once; when they can't be read, GET
 * /api/agent/v1/gift/<batchId> (its takenBack) tells it, and when neither answers the top up is refused for now (29 Nov
 * 2026: it was planned anyway). Nothing else goes to Gifted Stock.
 */
export async function giftTopUpPlan(clients, body, { api = SITE } = {}) {
  body0(body);
  noKeys(body, "");
  for (const k of Object.keys(body)) {
    if (!TOP_UP_FIELDS.includes(k)) throw refuse("unknown_field", `"${k.slice(0, 40)}" is not a field here: send { wallet, skill, batchId, boxes, payWith }. A top up keeps the link's own contents`);
  }
  skillIn(body.skill);
  if (!atLeast152(body.skill)) throw refuse("needs_skill", `topping up a gift link needs "skill": "${LATEST}" (1.5.2 or later): earlier verify.mjs files do not pin the gift router's topUp`);
  const c = clientFor(clients, "base");
  const owner = addressOf(body.wallet, "wallet");
  const batchId = BigInt(intOf(body.batchId, "batchId", 1, Number.MAX_SAFE_INTEGER));
  const extra = intOf(body.boxes, "boxes", 1, V2_MAX_LINK);
  const payWith = payIn(body.payWith);
  const [head, block] = await Promise.all([batchOf(c, batchId), c.getBlock({ blockTag: "latest" }).catch((e) => { throw simFailure(e); })]);
  const [creator, createdAt, , linkKey, boxes, unclaimed, , claimUntil] = head;
  if (creator === zeroAddress) throw refuse("no_gift", `there is no gift #${batchId}`, 404);
  if (linkKey === zeroAddress) throw refuse("not_a_link", `gift #${batchId} went straight to its wallets: only a gift link can be topped up`, 409);
  if (getAddress(creator) !== owner) throw refuse("not_creator", "only its maker can top up a link", 403);
  const now = Number(block.timestamp);
  // nothing left: all claimed (a top up is welcome) or taken back (the link is done), told by its Reclaimed logs; asked
  // before the claim window and the box cap, as the API asks
  if (unclaimed === 0) {
    // the whole range at once, else in pieces an RPC's range limit takes (60 at most), stopping at the first log found
    const anyLog = async (from, to) => {
      const q = (a, b) => c.getLogs({ address: GIFTS_V2, event: RECLAIMED, args: { batchId }, fromBlock: a, toBlock: b });
      try {
        return (await q(from, to)).length > 0;
      } catch (e) {
        if (to - from < LOG_SPAN || (to - from) / LOG_SPAN >= 60n) throw e;
        for (let a = from; a <= to; a += LOG_SPAN) {
          const b = a + LOG_SPAN - 1n < to ? a + LOG_SPAN - 1n : to;
          if ((await q(a, b)).length > 0) return true;
        }
        return false;
      }
    };
    // asked twice, a second apart: an RPC's burst limit refuses a log read now and then
    const read = () => blockAtTime(c, createdAt, { within: 1_000 }).then((from) => anyLog(from > 100n ? from - 100n : 0n, block.number));
    let tookBack = await read().catch(() => new Promise((ok) => setTimeout(ok, 1_000)).then(read)).catch(() => null);
    if (tookBack === null) {
      const facts = await askApi(api, `/gift/${batchId}`).catch(() => null);
      if (typeof facts?.takenBack === "number") tookBack = facts.takenBack > 0;
    }
    if (tookBack === null) throw refuse("unavailable", "could not check whether this link's boxes were taken back right now; try again shortly", 503);
    if (tookBack) throw refuse("taken_back", "you took back this link's boxes: it is closed and can't be topped up. Make a new gift link instead", 409);
  }
  // after the taken-back check, as the API asks them: a link taken back after it closed is told as taken back, the reason
  // that lasts (30 Nov 2026)
  if (claimUntil && now >= claimUntil) throw refuse("claims_closed", "claims on this link have closed: it can't take more boxes", 409);
  if (boxes + extra > V2_MAX_LINK) {
    throw refuse("bad_boxes", `a link holds up to ${V2_MAX_LINK.toLocaleString("en-US")} boxes: this one has ${boxes.toLocaleString("en-US")}, so at most ${(V2_MAX_LINK - boxes).toLocaleString("en-US")} more`);
  }
  const [rawItems, m] = await Promise.all([
    c.readContract({ ...gifts, functionName: "batchItems", args: [batchId] }).catch((e) => { throw simFailure(e); }),
    readMarket(c),
  ]);
  const items = rawItems.map((i) => ({ token: getAddress(i.token), amount: i.amount }));
  if (!items.length) throw refuse("unavailable", "this link's items could not be read right now; try again shortly", 503);
  // a wallet clearly short is told before the quotes are read
  let heldEarly;
  {
    let usd = 0;
    let priced = true;
    for (const x of needs(items, extra, m.feeBps, appSlot(m).bps)) {
      const t = tokenOf(x.token);
      const price = priceOf(m, x.token);
      if (!t || !(price > 0)) { priced = false; break; }
      usd += (Number(x.need) / 10 ** t.decimals) * price;
    }
    if (priced) heldEarly = await refuseClearlyShort(c, owner, payWith, m, "top up", { usd6: BigInt(Math.floor(usd * 1e6)) });
  }
  if (m.paused) throw refuse("paused", "new gifts are paused right now", 409);
  const slot = appSlot(m);
  for (const it of items) {
    const t = tokenOf(it.token)?.ticker ?? "a token";
    const r = m.rules[it.token.toLowerCase()];
    if (r?.status !== "success") throw refuse("unavailable", "a token's rule could not be read right now; try again shortly", 503);
    if (!r.result.allowed) throw refuse("token_not_allowed", `${t} can't go in a gift box right now, so this link can't be topped up`, 409);
    if (it.amount < r.result.minPerBox) throw refuse("below_minimum", `each box's ${t} is now below a box's minimum, so this link can't be topped up: make a new gift link instead`, 409);
  }
  const off = items.find((i) => !buyable(m, i.token));
  if (off) throw refuse("not_buyable", `${tokenOf(off.token)?.ticker ?? "a token"} in this link can't be bought into a box right now, so it can't be topped up`, 409);

  let built;
  try {
    built = await topUpCalls(c, owner, m, batchId, items, extra, payWith, heldShown(m, items, extra, slot.bps, payWith));
  } catch (e) {
    throw quoteRefusal(e);
  }
  const { calls, quote } = built;
  const held = heldEarly ?? (payWith === "USDC"
    ? await c.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
    : await c.getBalance({ address: owner }));
  if (payWith === "USDC" && held < quote.budget) throw refuse("insufficient_balance", `not enough for this top up: it needs ${units(quote.budget, 6)} USDC at most (wallet holds ${units(held, 6)})`, 409);
  if (payWith === "ETH" && held < quote.value) throw refuse("insufficient_balance", `not enough for this top up: it needs ${units(quote.value, 18)} ETH at most, plus gas (wallet holds ${units(held, 18)})`, 409);

  const each = items.map((i) => itemOut(m, i.token, i.amount));
  const paid = payWith === "USDC" ? `paid with at most ${units(quote.budget, 6)} USDC, stocks bought as it goes` : `paid with at most ${units(quote.value, 18)} ETH, stocks bought as it goes`;
  const steps = calls.map((x) => {
    if (x.functionName === "approve") {
      const [spender, amount] = x.args;
      const t = tokenOf(x.to);
      return step("base", x, `approve exactly ${units(amount, t.decimals)} ${t.ticker} for gift router (${short(spender)})`);
    }
    return step("base", x, `top up gift link #${batchId} with ${extra.toLocaleString("en-US")} more ${extra === 1 ? "box" : "boxes"}, each holding ${each.map((e) => `${e.amount} ${e.ticker}`).join(" + ")}, ${paid}`);
  });
  const sim = await simulated(c, owner, steps);
  const n = needs(items, extra, m.feeBps, slot.bps);
  const fee = n.map((x) => itemOut(m, x.token, x.fee));
  const total = n.map((x) => itemOut(m, x.token, x.need));
  return {
    action: "gift_top_up",
    chain: "base",
    steps,
    summary: {
      batchId: batchId.toString(),
      adding: extra,
      boxes: { before: boxes, after: boxes + extra },
      boxesLeft: { before: unclaimed, after: unclaimed + extra },
      eachBox: each,
      eachBoxUsd: usdSum(each),
      fee: feeSummary(m, slot, fee),
      total: { tokens: total, usd: usdSum(total) },
      pay: payWith === "USDC" ? { with: "USDC", atMost: units(quote.budget, 6), unspentComesBack: true } : { with: "ETH", atMost: units(quote.value, 18), unspentComesBack: true },
      closesAt: claimUntil ? iso(claimUntil) : "no end",
      contract: GIFTS_V2,
      simulated: sim,
      pricesAt: iso(now),
    },
    validUntil: Number(quote.deadline),
    notes: [
      `send steps in order from ${owner}, each once one before it is mined (a wallet that batches calls may send them as one batch)`,
      `gift router buys stocks as it tops up link: send last step before validUntil (${iso(Number(quote.deadline))}) or build plan again; its gas moves with pools, so estimate it and add half, as giftedstock.com does`,
      payWith === "USDC" ? "USDC a buy does not spend comes back to this wallet in same transaction" : "ETH a buy does not spend comes back to this wallet as ETH in same transaction",
      "link, its key, design and note stay as they are: same share URL claims new boxes",
      "boxes nobody claimed stay yours: take them back any time with POST /api/agent/v1/tx/gift/take-back",
    ],
  };
}

// ── a link's facts ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A link's public facts, as GET /api/agent/v1/gift/<batchId> answers them: where it stands, what each box holds, who made
 * it. Read on your client; the note's text from our store. How many were claimed comes from the link's Claimed logs: on an
 * RPC that will not read that range, `claimed` and `takenBack` are null (and a link with none left is "none_left").
 */
export async function giftFacts(clients, batchIdV, { api = SITE } = {}) {
  const raw = String(batchIdV ?? "");
  if (!/^\d{1,15}$/.test(raw) || Number(raw) < 1) throw refuse("bad_number", "batchId must be a whole number from 1");
  const c = clientFor(clients, "base");
  const id = BigInt(raw);
  const [creator, createdAt, gateKind, linkKey, boxes, unclaimed, claimFrom, claimUntil, gate, design, messageHash] = await batchOf(c, id);
  if (creator === zeroAddress) throw refuse("no_gift", `there is no gift #${raw}`, 404);
  if (linkKey === zeroAddress) throw refuse("not_a_link", `gift #${raw} went straight to its wallets: it has no link`, 404);
  const [items, m, note, fromName, minted] = await Promise.all([
    c.readContract({ ...gifts, functionName: "batchItems", args: [id] }),
    readMarket(c).catch(() => null),
    noteText(api, messageHash).catch(() => null),
    nameOf(clients, creator).catch(() => null),
    // the block it was made in, or up to 1,000 before it: the logs are read from 100 before that
    blockAtTime(c, createdAt, { within: 1_000 })
      .then((from) => c.getLogs({ address: GIFTS_V2, event: giftsAbi.find((x) => x.type === "event" && x.name === "Claimed"), args: { batchId: id }, fromBlock: from > 100n ? from - 100n : 0n }))
      .then((logs) => logs.length)
      .catch(() => null),
  ]).catch((e) => { throw e instanceof GiftedStockError ? e : simFailure(e); });
  // the gift box's fee: the market's read of its settings, read alone only when the market could not be
  const feeBps = m ? m.feeBps : Number((await c.readContract({ ...gifts, functionName: "settings" }).catch((e) => { throw simFailure(e); }))[1]);
  const now = Math.floor(Date.now() / 1000);
  const g = whoOf(gateKind, gate);
  const each = items.map((i) => itemOut(m, i.token, i.amount));
  return {
    batchId: Number(raw), status: linkStatus({ boxes, unclaimed, minted, claimFrom, claimUntil, gateKind, gate }, now), boxes, claimed: minted, boxesLeft: unclaimed,
    takenBack: minted === null ? null : Math.max(0, boxes - minted - unclaimed), who: g.who, words: g.words,
    opensAt: claimFrom ? iso(claimFrom) : "at once", closesAt: claimUntil ? iso(claimUntil) : "no end",
    from: creator, fromName: fromName ?? null, note, eachBox: each, eachBoxUsd: usdSum(each),
    design, createdAt: iso(createdAt), linkKeyAddress: linkKey, feeBps, contract: GIFTS_V2,
    claim: "POST /api/agent/v1/tx/gift/claim { wallet, batchId }, then sign its typedData with link's key",
  };
}

