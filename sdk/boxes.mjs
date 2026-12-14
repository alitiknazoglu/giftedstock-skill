// Mystery boxes on your own RPC: buy, open, send and settle, step for step the agent API's plans.
// Every chain read goes to your clients. Where the API reads its own records (which
// batch an opening box is in), this reads the box's own logs.
import { decodeErrorResult, decodeEventLog, encodePacked, erc20Abi, keccak256, parseAbi, parseAbiItem, parseEventLogs } from "viem";
import { MONEY, PINNED } from "../verify.mjs";
import * as D from "./data/swap.mjs";
import { MULTICALL_BATCH, SDK_VERSION, addressOf, checkSkill, api as askApi, blockAtTime, clientFor, idsOf, intOf, isRevert, noChecksum, noKeys, refuse, namesTokenBox, simFailure, simulateOrRefuse, simulateOrSkip, step, units } from "./core.mjs";

const PARAMS = "(address money, address randomness, address ethUsdFeed, address treasury, address feeWallet, address module, uint16 feeBps, uint16 jackpotBps, bool mintStopped, bool paused, uint64 basePrice, uint64 openFeeUsd, uint16 currentConfigId, uint256 configCount, uint256 nextTokenId, uint256 nextBatchId, uint256 sealedCount, uint256 pendingBatches, uint256 jackpotPot, uint256 price, uint256 jackpotPrize, uint64 minVaultUsd)";
const CARD = "(uint8 status, uint8 stockId, uint16 configId, uint64 prizeUsd, uint96 units, uint32 mintedAt, uint32 openedAt)";
const COMMON = [
  `function params() view returns (${PARAMS})`,
  "function mintPriceWei(uint256 qty) view returns (uint256)",
  "function mint(uint256 qty)",
  "function mintWithEth(uint256 qty) payable",
  "function open(uint256[] tokenIds) payable returns (uint256)",
  "function openFee() view returns (uint256)",
  "function sendCards(address to, uint256[] tokenIds)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  `function cardOf(uint256 tokenId) view returns (${CARD})`,
  "function owner() view returns (address)",
];
const BASE_ABI = parseAbi([
  ...COMMON,
  "function batchOf(uint256 batchId) view returns ((address owner, uint32 requestedAt, uint16 count, bool revealed, bool settled, bool cancelled, bytes32 idsHash, bytes32 randomness, address provider, uint64 sequence))",
  "function settle(uint256 batchId, uint256[] tokenIds)",
  "function cancelStuck(uint256 batchId, uint256[] tokenIds)",
]);
/** The $BOX box: the premium box's calls and the reverts of its sale's swap into $BOX (the API's TOKEN_WRITE_ABI). */
const TOKEN_ABI = [...BASE_ABI, ...parseAbi(["error SwapShort(uint256 got, uint256 min)", "error StaleRef()", "error MintStopped()"])];
const RH_ABI = parseAbi([
  ...COMMON,
  "function openFeeFor(uint256 count) view returns (uint256)",
  "function batchOf(uint256 batchId) view returns ((address owner, uint32 requestedAt, uint16 count, bool revealed, bool settled, bool cancelled, uint64 round, bytes32 idsHash, bytes32 randomness))",
  "function revealAndSettle(uint256 batchId, uint256[] tokenIds, bytes signature)",
]);
const OPEN_REQUESTED = parseAbiItem("event OpenRequested(uint256 indexed batchId, address indexed owner, uint256[] tokenIds, uint64 sequence)");
const BEACON_ABI = parseAbi(["function verify(uint64 round, bytes signature) view returns (bool)", "function randomness(uint64 round) view returns (bytes32)"]);
const DRAND = ["https://api.drand.sh", "https://api2.drand.sh", "https://api3.drand.sh"];
const SITE = "https://www.giftedstock.com";

const MAX = 200;
const PLAN_S = 600;
const EXPIRY_S = 365n * 86_400n;
const HOUR = 3_600;
const WEEK = 7 * 86_400;
const SEALED = 0;
const OPENING = 1;
const eth = (wei) => units(wei, 18);
const money6 = (n) => units(n, 6);
const where = (chain) => (chain === "base" ? "Base" : "Robinhood Chain");

/** A box: its chain, address, reader and calls. */
function boxOf(clients, chainV, kindV) {
  if (chainV !== "base" && chainV !== "robinhood") throw refuse("bad_chain", 'chain must be "base" or "robinhood"');
  // 1.9.0: the $BOX box on Base ("token", "box" or "$box"), the premium box's calls (the API's lib/agent/boxes.ts)
  const token = namesTokenBox(kindV);
  if (token && chainV !== "base") throw refuse("bad_box", 'the $BOX box is on Base: chain "base"');
  if (!token && kindV !== "normal" && kindV !== "premium") throw refuse("bad_box", 'box must be "normal", "premium" or "token" (the $BOX box, Base)');
  const id = chainV === "base" ? 8453 : 4663;
  return {
    chain: chainV,
    kind: token ? "token" : kindV,
    // what a step or a refusal calls it, as the API does
    label: token ? "$BOX" : kindV,
    address: PINNED[id][token ? "tokenBox" : kindV === "premium" ? "premiumBox" : "normalBox"],
    read: clientFor(clients, chainV),
    abi: chainV === "base" ? (token ? TOKEN_ABI : BASE_ABI) : RH_ABI,
    money: { symbol: MONEY[id].symbol, address: MONEY[id].address },
  };
}

/** The $BOX box's sale swaps into $BOX through its Bankr pool, which may do its own work inside the swap (the API's note). */
const tokenGasNote = (b) => (b.kind === "token" ? ["the $BOX box swaps the sale into $BOX through its Bankr pool: give the buy step 960,000 more gas than your estimate (unused gas is not charged)"] : []);
/** The $BOX box's refusals in words, the error's name kept in brackets (the API's BOX_REFUSALS, 14 Dec 2026). */
const BOX_REFUSALS = {
  StaleRef: "the $BOX price is moving, so the $BOX box waits for a fresh price: try again in a few minutes (StaleRef)",
  SwapShort: "the $BOX price moved while the sale swaps into $BOX, so it would get less than the box's minimum: try again in a moment (SwapShort)",
  MintStopped: "the $BOX box is not selling right now (MintStopped)",
};
const boxRefusal = (name) => refuse("would_revert", name ? BOX_REFUSALS[name] ?? `the box refuses this: ${name}` : "the box refuses this call right now");
const simulated = (b, wallet, functionName, args, value) =>
  simulateOrRefuse(() => b.read.simulateContract({ address: b.address, abi: b.abi, functionName, args, account: wallet, value }), boxRefusal);

function body0(body, except = []) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the request must be an object");
  noKeys(body, "", except);
  // this skill's version or none, as the API since 1 Dec 2026: an older one is skill_too_old
  checkSkill(body.skill);
}

const API = `${SITE}/api/agent/v1`;

/** An open of `n` of these boxes in ETH: `cost`, the box's own quote (what GET /boxes shows), and `sent`, that and the
 *  API's margin over it, what the open step sends (the box sends back what is over the fee), as openPlan sends it. */
async function openFeeOf(b, n) {
  if (b.chain === "base") {
    const quoted = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "openFee" });
    return { cost: quoted, sent: quoted + quoted / 33n + 1_000_000_000_000n };
  }
  const quoted = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "openFeeFor", args: [BigInt(n)] });
  return { cost: quoted, sent: (quoted * 120n) / 100n };
}

/**
 * After a buy: the open of exactly the boxes it bought (`fromTx`, the buy step's hash), as the API's plan answers it (12 Dec
 * 2026). `open`: the human asked for both, go on; else ask them first. `sdk`: the same call on this SDK.
 */
function openNext(b, wallet, skill, open, feeEth) {
  return {
    when: "once every step above is mined",
    request: { method: "POST", url: `${API}/tx/open`, body: { wallet, ...(skill !== undefined ? { skill } : {}), chain: b.chain, box: b.kind, fromTx: "<the hash of the last step above: the buy>" } },
    sdk: `gs.open({ wallet, chain: "${b.chain}", box: "${b.kind}", fromTx: <the buy's hash> })`,
    ...(open ? {} : { ask: `ask your human whether to open them now (about ${feeEth} ETH for the open)` }),
  };
}

/** `{ wallet, chain, box, quantity, payWith, open? }` -> buy `quantity` sealed boxes into `wallet`; with `open: true` the
 *  plan's `next` opens them right after (one ask for "buy and open"), as the API's. */
export async function buyPlan(clients, body) {
  body0(body);
  const wallet = addressOf(body.wallet, "wallet");
  const b = boxOf(clients, body.chain, body.box);
  const qty = BigInt(intOf(body.quantity, "quantity", 1, MAX));
  if (body.open !== undefined && typeof body.open !== "boolean") throw refuse("bad_open", "open must be true or false");
  const open = body.open === true;
  // the open's fee, so the human agrees to both at once and the wallet is checked for it
  const { cost: openCost, sent: openFee } = await openFeeOf(b, Number(qty));
  const thenOpen = open ? { thenOpen: true, openFeeEth: eth(openCost), openFeeSentEth: eth(openFee) } : {};
  const next = openNext(b, wallet, body.skill, open, eth(openCost));
  const payWith = body.payWith ?? "ETH";
  if (payWith !== "ETH" && payWith !== b.money.symbol) throw refuse("bad_pay", `payWith must be "ETH" or "${b.money.symbol}" on this chain`);
  const p = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "params" });
  if (p.paused || p.mintStopped) throw refuse("not_on_sale", `the ${b.label} box on ${b.chain} is not selling right now`, 409);
  const name = `${qty} ${b.label} ${qty === 1n ? "box" : "boxes"}`;
  const usd = p.price * qty;
  const notes = [`the new boxes' ids: the Transfer events of ${b.address} to the wallet in the receipt, or GET /api/agent/v1/wallet/${wallet}?skill=${SDK_VERSION}`, ...tokenGasNote(b)];
  if (payWith === "ETH") {
    const cost = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "mintPriceWei", args: [qty] });
    if (cost === 0n) throw refuse("eth_price_unavailable", `the ETH price is not available right now; pay with ${b.money.symbol} or try again shortly`, 503);
    const value = (cost * 101n) / 100n;
    const have = await b.read.getBalance({ address: wallet });
    if (have < value) throw refuse("insufficient_funds", `the wallet has ${eth(have)} ETH on ${b.chain}; buying ${name} sends ${eth(value)} ETH plus gas`);
    if (open && have < value + openFee) throw refuse("insufficient_funds", `the wallet has ${eth(have)} ETH on ${b.chain}; buying ${name} sends ${eth(value)} ETH and opening them ${eth(openFee)} ETH, plus gas`);
    await simulated(b, wallet, "mintWithEth", [qty], value);
    return {
      action: "buy",
      chain: b.chain,
      steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "mintWithEth", args: [qty], value }, `buy ${name} with ETH`)],
      summary: { box: b.kind, quantity: Number(qty), priceUsd: money6(p.price), totalUsd: money6(usd), payWith: "ETH", ethCost: eth(cost), ethSent: eth(value), change: "the box sends back what is over the price", ...thenOpen },
      validUntil: Math.floor(Date.now() / 1000) + PLAN_S,
      notes,
      next,
    };
  }
  const token = { address: b.money.address, abi: erc20Abi };
  const [have, allowed] = await Promise.all([
    b.read.readContract({ ...token, functionName: "balanceOf", args: [wallet] }),
    b.read.readContract({ ...token, functionName: "allowance", args: [wallet, b.address] }),
  ]);
  if (have < usd) throw refuse("insufficient_funds", `the wallet has ${money6(have)} ${b.money.symbol}; ${name} cost ${money6(usd)}`);
  if (open) {
    const ethHave = await b.read.getBalance({ address: wallet });
    if (ethHave < openFee) throw refuse("insufficient_funds", `the wallet has ${eth(ethHave)} ETH on ${b.chain}; opening ${name} sends ${eth(openFee)} ETH plus gas`);
  }
  const steps = [];
  if (allowed < usd) steps.push(step(b.chain, { to: b.money.address, abi: erc20Abi, functionName: "approve", args: [b.address, usd] }, `approve exactly ${money6(usd)} ${b.money.symbol} for the ${b.label} box`));
  steps.push(step(b.chain, { to: b.address, abi: b.abi, functionName: "mint", args: [qty] }, `buy ${name} with ${b.money.symbol}`));
  // the $BOX box's mint swaps the sale into $BOX (SwapShort, StaleRef, MintStopped): tried with its approval before it is
  // handed over, as the API's (a node without eth_simulateV1 skips the try)
  if (b.kind === "token") {
    if (steps.length === 1) await simulated(b, wallet, "mint", [qty]);
    else {
      const sim = await simulateOrSkip(() => b.read.simulateCalls({ account: wallet, calls: steps.map((x) => ({ to: x.to, data: x.data })) }));
      const failed = sim?.results.find((r) => r.status !== "success");
      if (failed) throw boxRefusal(errorNameIn(failed.data));
    }
  }
  return { action: "buy", chain: b.chain, steps, summary: { box: b.kind, quantity: Number(qty), priceUsd: money6(p.price), totalUsd: money6(usd), payWith: b.money.symbol, ...thenOpen }, notes, next };
}

/** A failed call's revert data as the $BOX box's error name, or null. */
function errorNameIn(data) {
  try {
    return decodeErrorResult({ abi: TOKEN_ABI, data }).errorName;
  } catch {
    return null;
  }
}

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)");
const ZERO = "0x0000000000000000000000000000000000000000";

/** The boxes a receipt's logs show minted by `box` to `wallet`, oldest first (the API's box-next.ts mintedTo). A $BOX box
 *  sale's $BOX Transfers are the token's own and left out (another address, and two indexed topics, not three). */
export function mintedTo(logs, box, wallet) {
  const ids = new Set();
  const mine = logs.filter((l) => l.address.toLowerCase() === box.toLowerCase() && l.topics.length === 4);
  for (const l of parseEventLogs({ abi: [TRANSFER], logs: mine, strict: true })) {
    if (l.args.from !== ZERO || l.args.to.toLowerCase() !== wallet.toLowerCase()) continue;
    ids.add(l.args.tokenId);
  }
  return [...ids].sort((x, y) => (x < y ? -1 : 1));
}

/** The boxes `fromTx` bought into `wallet`: its receipt on your client, waited on a little when it is not in yet. */
async function boughtIn(b, wallet, fromTx) {
  if (typeof fromTx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(fromTx)) throw refuse("bad_tx", "fromTx must be a transaction hash: 0x and 64 hex characters");
  const receipt = await b.read.getTransactionReceipt({ hash: fromTx }).catch(() =>
    b.read.waitForTransactionReceipt({ hash: fromTx, timeout: 15_000, checkReplacement: false }).catch(() => null),
  );
  if (!receipt) throw refuse("not_mined", "that transaction is not mined yet (or not on this chain): ask again once it is", 409);
  if (receipt.status !== "success") throw refuse("tx_failed", "that transaction failed: it bought no box", 409);
  const ids = mintedTo(receipt.logs, b.address, wallet);
  if (!ids.length) throw refuse("no_boxes_bought", `that transaction bought no ${b.label} box for this wallet`, 404);
  return ids;
}

/** "$0.50", "$12.40": a prize's dollars for a sentence. */
const dollarsSaid = (usd) => `$${Number(usd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The sentence for the human once a box is paid: "box #3401 won 0.00197612 AMZNc, worth $0.50" (the API's prizeSaid). */
export function prizeSaid(id, prize) {
  if (prize.forfeited) return `box #${id}'s prize (${dollarsSaid(prize.usd)}) could not be paid and was forfeited`;
  return `box #${id} won ${prize.amount} ${prize.stock ?? "stock"}, worth ${dollarsSaid(prize.usd)}`;
}

/** Each id's ownerOf and cardOf reads, for one multicall. */
const holdReads = (b, ids) => ids.flatMap((id) => [
  { address: b.address, abi: b.abi, functionName: "ownerOf", args: [id] },
  { address: b.address, abi: b.abi, functionName: "cardOf", args: [id] },
]);
/** The ids `wallet` holds sealed and unexpired, from their holdReads; anything else is a refusal naming the id, or with
 *  `keep` (a wallet's boxes as read, not named) left out. */
function sealedIn(res, wallet, ids, keep = false) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  return ids.filter((id, i) => {
    const owner = res[2 * i];
    const card = res[2 * i + 1];
    const no = (code, message, status) => {
      if (keep) return false;
      throw refuse(code, message, status);
    };
    // a card minted once with no owner now: burned after it was opened (burnOpened), as the API answers it (verification
    // review, 1 Dec 2026); an id never minted reads a card of zeros
    if (owner.status !== "success" && card.status === "success" && Number(card.result.mintedAt) > 0) return no("burned", `box ${id} was burned after it was opened`, 409);
    if (owner.status !== "success" || card.status !== "success") return no("no_box", `box ${id} does not exist on this contract`);
    if (owner.result.toLowerCase() !== wallet.toLowerCase()) return no("not_owner", `box ${id} is not in this wallet`);
    if (card.result.status !== SEALED) return no("not_sealed", `box ${id} is not sealed (opening, opened or expired)`);
    if (BigInt(card.result.mintedAt) + EXPIRY_S <= now) return no("expired", `box ${id} is past its year and can no longer be opened or sent`);
    return true;
  });
}
/** The ids `wallet` holds sealed and unexpired; anything else is a refusal naming the id. */
async function sealedOf(b, wallet, ids) {
  const res = await b.read.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: holdReads(b, ids) });
  return sealedIn(res, wallet, ids);
}

/**
 * The ids of every sealed box of this kind `wallet` holds, as GET /api/agent/v1/wallet/<address> lists them: the SDK keeps no
 * list of its own (the API's open with no ids reads the same list). Each is then held to the chain on your client.
 */
async function heldIds(site, b, wallet) {
  const r = await askApi(site, `/wallet/${wallet}?skill=${SDK_VERSION}`);
  const ids = (Array.isArray(r?.sealed) ? r.sealed : []).filter((h) => h?.chain === b.chain && h?.box === b.kind && /^\d{1,30}$/.test(String(h.id))).map((h) => BigInt(h.id));
  return { ids: [...new Set(ids)], complete: r?.complete !== false };
}

/**
 * `{ wallet, chain, box, ids }` -> open those sealed boxes; the prizes land in `wallet` within seconds. With no `ids`, every
 * sealed box of that kind the wallet holds, up to 200, as the API's open with no ids: the list from GET
 * /api/agent/v1/wallet/<address> on `api` (the SDK keeps no list), each box then checked on your client.
 */
export async function openPlan(clients, body, { api = SITE } = {}) {
  // `fromTx` is a transaction hash, 64 hex characters as a private key is: the one field let past the key check, and only
  // ever looked up as a transaction (boughtIn), as the API's
  body0(body, ["fromTx"]);
  const wallet = addressOf(body.wallet, "wallet");
  const b = boxOf(clients, body.chain, body.box);
  const fromTx = body.fromTx !== undefined;
  if (fromTx && body.ids !== undefined) throw refuse("bad_ids", "give ids or fromTx, not both");
  const all = body.ids === undefined && !fromTx;
  let ids;
  let complete = true;
  if (all) ({ ids, complete } = await heldIds(api, b, wallet));
  // the boxes a buy just made (its plan's `next`): the ones still sealed here
  else if (fromTx) ids = await boughtIn(b, wallet, body.fromTx);
  else {
    try {
      ids = idsOf(body.ids, "ids", MAX);
    } catch (e) {
      // a paused box is named before the ids, as the API names it
      const p = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "params" }).catch(() => null);
      if (p?.paused) throw refuse("paused", `the ${b.label} box on ${b.chain} is paused`, 409);
      throw e;
    }
  }
  // the box's params, each box's holder and card and the open fee in one request, the wallet's ETH beside it
  const feeRead = (count) => (b.chain === "base"
    ? { address: b.address, abi: b.abi, functionName: "openFee" }
    : { address: b.address, abi: b.abi, functionName: "openFeeFor", args: [BigInt(count)] });
  const [res, have] = await Promise.all([
    b.read.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: [{ address: b.address, abi: b.abi, functionName: "params" }, ...holdReads(b, ids), feeRead(ids.length)] }),
    b.read.getBalance({ address: wallet }).then((x) => x, (e) => ({ failed: e })),
  ]).catch((e) => { throw simFailure(e); });
  const [p, ...rest] = res;
  const feeRes = rest.pop();
  if (p.status !== "success") throw simFailure(p.error);
  if (p.result.paused) throw refuse("paused", `the ${b.label} box on ${b.chain} is paused`, 409);
  const kept = sealedIn(rest, wallet, ids, all || fromTx).slice(0, MAX);
  if (fromTx && !kept.length) throw refuse("nothing_to_open", "the boxes that transaction bought are no longer sealed in this wallet (opened or sent)", 404);
  if (all && !kept.length) throw refuse("nothing_to_open", `this wallet holds no sealed ${b.label} box on ${b.chain === "base" ? "Base" : "Robinhood Chain"}`, 404);
  ids = kept;
  let quoted = feeRes.status === "success" ? feeRes.result : null;
  // Robinhood Chain's fee is by count: read again when some listed boxes were left out
  if (b.chain === "robinhood" && rest.length / 2 !== ids.length) quoted = null;
  if (quoted === null) quoted = await b.read.readContract(feeRead(ids.length)).catch((e) => { throw simFailure(e); });
  const fee = b.chain === "base" ? quoted + quoted / 33n + 1_000_000_000_000n : (quoted * 120n) / 100n;
  if (have?.failed) throw simFailure(have.failed);
  if (have < fee) throw refuse("insufficient_funds", `the wallet has ${eth(have)} ETH on ${b.chain}; opening sends ${eth(fee)} ETH plus gas`);
  await simulated(b, wallet, "open", [ids], fee);
  const n = ids.length;
  return {
    action: "open",
    chain: b.chain,
    steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "open", args: [ids], value: fee }, `open ${n} ${b.label} ${n === 1 ? "box" : "boxes"}`)],
    summary: {
      box: b.kind,
      ids: ids.map(String),
      ...(fromTx ? { chosen: `the ${n === 1 ? "box" : `${n} boxes`} bought in ${String(body.fromTx)}` } : all ? { chosen: `every sealed ${b.label} box this wallet holds on ${b.chain === "base" ? "Base" : "Robinhood Chain"}, up to ${MAX}` } : {}),
      openFeeEth: eth(quoted),
      openFeeSent: eth(fee),
      change: "the box sends back what is over the fee",
    },
    validUntil: Math.floor(Date.now() / 1000) + PLAN_S,
    notes: [
      ...(all && !complete ? ["the read of this wallet's boxes may have missed some (not seen yet): open again in a minute for any left"] : []),
      b.chain === "base"
        ? "a random number comes from Pyth Entropy seconds after the open; each box's prize is then paid in stock to the wallet"
        : "the box rolls from a drand round published seconds after the open; the round is proven onchain and each prize is paid in stock to the wallet, usually 4-7 seconds after",
      `each box's prize: boxStatus("${b.chain}", "${b.kind}", id)`,
    ],
    // the prize in one call: the read waits until the box is paid (every box of one open is paid together), as the API's
    next: {
      when: "once the open is mined",
      request: { method: "GET", url: `${API}/box/${b.chain}/${b.kind}/${ids[0]}?wait=30` },
      sdk: `gs.boxStatus("${b.chain}", "${b.kind}", "${ids[0]}", { wait: 30 })`,
      say: n === 1
        ? "tell your human what the box won: the answer's `say`"
        : `tell your human what each box won: the answer's \`say\` for box ${ids[0]}, then the read of each other box in summary.ids (paid with it)`,
    },
  };
}

/** Code that is a contract's, not an EIP-7702 delegation (0xef0100...), which is still a key that signs on any chain. */
const isContract = (c) => !!c && c !== "0x" && !c.toLowerCase().startsWith("0xef0100");

/** An address, or a basename / ENS name resolved on your mainnet client. */
async function recipientOf(clients, v) {
  if (typeof v === "string" && /\.(eth|base\.eth)$/i.test(v.trim()) && v.trim().length <= 255) {
    const main = clients?.mainnet ?? clients?.[1];
    if (!main) throw refuse("bad_recipient", "to is a name: give a mainnet client (clients.mainnet) to resolve it, or send an address");
    const a = await main.getEnsAddress({ name: v.trim().toLowerCase() }).catch(() => null);
    if (!a) throw refuse("bad_recipient", "to does not resolve to an address");
    return addressOf(a, "to");
  }
  return addressOf(v, "to");
}

/** `{ wallet, chain, box, ids, to }` -> send those sealed boxes to `to`. */
export async function sendPlan(clients, body) {
  body0(body);
  const wallet = addressOf(body.wallet, "wallet");
  const b = boxOf(clients, body.chain, body.box);
  const ids = idsOf(body.ids, "ids", MAX);
  const to = await recipientOf(clients, body.to);
  if (to.toLowerCase() === wallet.toLowerCase()) throw refuse("bad_recipient", "to is the wallet itself");
  if (body.confirmRecipient !== undefined && body.confirmRecipient !== true) throw refuse("bad_request", "confirmRecipient is true or left out");
  // a Robinhood Chain send is checked against Base for a smart wallet that exists only there; with no Base client that
  // check is skipped and the plan says so
  const baseClient = clients?.base ?? clients?.[8453];
  const unchecked = b.chain === "robinhood" && body.confirmRecipient !== true && !baseClient;
  if (b.chain === "robinhood" && body.confirmRecipient !== true && baseClient) {
    const [onBase, onRh] = await Promise.all([baseClient.getCode({ address: to }), b.read.getCode({ address: to })]);
    if (isContract(onBase) && !isContract(onRh)) {
      throw refuse("smart_wallet_elsewhere", `${to} is a smart wallet on Base with nothing at that address on Robinhood Chain: boxes sent there may never be moved. Send again with "confirmRecipient": true only if your user confirms its owner controls it on Robinhood Chain`, 409);
    }
  }
  await sealedOf(b, wallet, ids);
  await simulated(b, wallet, "sendCards", [to, ids]);
  const n = ids.length;
  return {
    action: "send",
    chain: b.chain,
    steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "sendCards", args: [to, ids] }, `send ${n} sealed ${b.label} ${n === 1 ? "box" : "boxes"} to ${to}`)],
    summary: { box: b.kind, ids: ids.map(String), to, received: "the boxes arrive sealed; the receiver opens them and keeps what is inside" },
    ...(noChecksum(body.to) || unchecked
      ? {
          notes: [
            ...(noChecksum(body.to) ? [`to was written all lowercase, so no checksum guards it: check ${to} character by character before sending`] : []),
            ...(unchecked ? [`not checked: whether ${to} is a smart wallet on Base with nothing at that address on Robinhood Chain (no Base client was given). Boxes sent to such a wallet may never be moved: make sure its owner controls ${to} on Robinhood Chain`] : []),
          ],
        }
      : {}),
  };
}

const NO_STOCK = 255;
const STOCK_DECIMALS_ABI = parseAbi(["function stockDecimalsOf(uint8 stockId) view returns (uint8)"]);
const VAULT_ABI = parseAbi(["function vaultOf(uint8 stockId) view returns (address token,address feed,uint16 weight,bool active,bool removed)"]);
/** A box's card picture, the one its token's metadata names. */
const cardImage = (chain, kind, id) => (chain === "base" ? `${SITE}/api/${kind === "token" ? "token-box" : kind === "premium" ? "premium" : "normal"}/card/${id}` : `${SITE}/api/robinhood/${kind}/card/${id}`);
/** A Base box stock's ticker: the site's own name for a Coinbase stock or an index token, else the token's symbol(). */
async function tickerOf(b, stockId) {
  const [token] = await b.read.readContract({ address: b.address, abi: VAULT_ABI, functionName: "vaultOf", args: [stockId] });
  if (b.chain === "base") {
    const known = D.STOCK_PAGES.find((x) => x.token.toLowerCase() === token.toLowerCase()) ?? D.BASE_EXTRA_STOCKS.find((x) => x.token.toLowerCase() === token.toLowerCase());
    if (known) return known.ticker;
    const ix = D.BANKR_INDEXES.find((x) => x.chain === "base" && x.token.toLowerCase() === token.toLowerCase());
    if (ix) return ix.symbol;
  }
  return b.read.readContract({ address: token, abi: erc20Abi, functionName: "symbol" });
}

/**
 * One box's state and, once opened, its prize, read on your RPC, in the shape of GET /api/agent/v1/box/<chain>/<box>/<id>
 * (29 Nov 2026): its owner (null and `burned` once burned out of its wallet), its card picture, its prize as the stock's
 * ticker, amount and dollars (and on Base when it was opened), or an opening box's batch and when its owner may settle it.
 */
/** The most `wait` holds a box read, in seconds, and how often it looks meanwhile (the API's ?wait=). */
export const BOX_WAIT_MAX_S = 30;
const BOX_WAIT_EVERY_MS = 1_500;

/**
 * One box's state and, once opened, its prize and `say` (the sentence for your human). `wait` (seconds, up to 30): while
 * the box is opening, look again every 1.5 s until it is paid or the time is up, as the API's GET /box?wait=.
 */
export async function boxStatus(clients, chain, kind, idV, { wait = 0 } = {}) {
  const b = boxOf(clients, chain, kind);
  const [id] = idsOf([idV], "id", 1);
  if (!Number.isInteger(wait) || wait < 0) throw refuse("bad_wait", `wait must be whole seconds, 0 to ${BOX_WAIT_MAX_S}`);
  const until = Date.now() + Math.min(wait, BOX_WAIT_MAX_S) * 1000;
  const look = () => b.read.readContract({ address: b.address, abi: b.abi, functionName: "cardOf", args: [id] }).then((c) => Number(c.status), () => -1);
  // a failed look ends the wait: the full read below answers the error
  while (Date.now() + BOX_WAIT_EVERY_MS <= until && (await look()) === OPENING) await new Promise((r) => setTimeout(r, BOX_WAIT_EVERY_MS));
  const [owner, card] = await Promise.all([
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "ownerOf", args: [id] }).catch(() => null),
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "cardOf", args: [id] }).catch((e) => { throw simFailure(e); }),
  ]);
  if (!Number(card.mintedAt)) throw refuse("no_box", `box ${id} does not exist on this contract`, 404);
  const st = Number(card.status);
  const stockId = Number(card.stockId);
  let extra = {};
  if (st === 2) {
    if (stockId === NO_STOCK) extra = { prize: { forfeited: true, usd: money6(BigInt(card.prizeUsd)) }, say: prizeSaid(String(id), { forfeited: true, usd: money6(BigInt(card.prizeUsd)) }) };
    else {
      const [ticker, decimals] = await Promise.all([
        tickerOf(b, stockId).catch(() => null),
        b.chain === "base" ? b.read.readContract({ address: b.address, abi: STOCK_DECIMALS_ABI, functionName: "stockDecimalsOf", args: [stockId] }).then(Number).catch(() => 8) : 18,
      ]);
      const openedAt = b.chain === "base" ? Number(card.openedAt) || undefined : undefined;
      const prize = { stock: ticker, amount: units(BigInt(card.units), decimals), usd: money6(BigInt(card.prizeUsd)) };
      extra = { prize: { ...prize, ...(openedAt !== undefined ? { openedAt } : {}) }, say: prizeSaid(String(id), prize) };
    }
  } else if (st === OPENING) {
    const iso = (t) => new Date(t * 1000).toISOString();
    const found = owner ? await openOf(b, id, owner, card).catch(() => null) : null;
    const batch = found && !found.batch.settled && !found.batch.cancelled ? found.batch : null;
    if (!batch) extra = { note: "opening: the prize lands within seconds; read again" };
    else {
      const late = Date.now() / 1000 >= batch.requestedAt + HOUR;
      extra = {
        batch: {
          id: String(found.batchId),
          openedAt: iso(batch.requestedAt),
          randomNumber: batch.revealed,
          youMaySettleFrom: iso(batch.requestedAt + HOUR),
          ...(b.chain === "base" && !batch.revealed ? { youMayReturnToSealedFrom: iso(batch.requestedAt + WEEK) } : {}),
        },
        note: !late
          ? "opening: the prize lands within seconds; read again"
          : b.chain === "base" && !batch.revealed
            ? "no random number has come an hour on; we keep asking Pyth for it. From youMayReturnToSealedFrom, POST /api/agent/v1/tx/settle with this box's id returns the boxes to sealed"
            : "still opening an hour on: it has not been settled yet. POST /api/agent/v1/tx/settle with this box's id settles it from your own wallet",
      };
    }
  }
  return {
    chain: b.chain,
    box: b.kind,
    id: String(id),
    owner,
    status: ["sealed", "opening", "opened", "expired"][st] ?? "unknown",
    image: cardImage(b.chain, b.kind, String(id)),
    ...(owner ? {} : { burned: true }),
    ...extra,
  };
}

// ── a box that stays "opening" ──

const WALK_CHUNK = 200;
const WALK_MAX = 5_000;
const LOG_CANDIDATES = 20;

/**
 * The open that put box `id` in its batch, found on your RPC: the box's batches walked
 * newest first from params().nextBatchId (200 a request, at most 5,000, none older than the box), each batch of the box's
 * holder still open checked against its OpenRequested log, read by batch id around the block of its requestedAt. A
 * card's openedAt is 0 until it settles, so the batch is what dates the open. `batchIdV` names the batch and skips the
 * walk (checked the same way); `settled` lets a settled batch count (a check of this lookup on a past open).
 */
export async function findOpen(clients, chain, kind, idV, { batchId: batchIdV, settled = false } = {}) {
  const b = boxOf(clients, chain, kind);
  const [id] = idsOf([idV], "id", 1);
  const [holder, card] = await Promise.all([
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "ownerOf", args: [id] }).catch(() => null),
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "cardOf", args: [id] }).catch(() => null),
  ]);
  if (!holder || !card) return null;
  return openOf(b, id, holder, card, batchIdV, settled);
}

async function openOf(b, id, holder, card, batchIdV, settled = false) {
  const opens = async (batchId, batch) => {
    const at = await blockAtTime(b.read, Number(batch.requestedAt), { within: 200 });
    const logs = await b.read.getLogs({ address: b.address, event: OPEN_REQUESTED, args: { batchId, owner: batch.owner }, fromBlock: at > 50n ? at - 50n : 0n, toBlock: at + 250n });
    for (const log of logs) {
      try {
        const ev = decodeEventLog({ abi: [OPEN_REQUESTED], data: log.data, topics: log.topics });
        const ids = [...ev.args.tokenIds];
        if (ev.args.batchId === batchId && ids.includes(id) && keccak256(encodePacked(["uint256[]"], [ids])) === batch.idsHash) return { batchId, ids, batch };
      } catch {
        continue;
      }
    }
    return null;
  };
  const read = (batchId) => b.read.readContract({ address: b.address, abi: b.abi, functionName: "batchOf", args: [batchId] });
  if (batchIdV !== undefined) {
    const batchId = BigInt(intOf(batchIdV, "batchId", 0, Number.MAX_SAFE_INTEGER));
    const batch = await read(batchId).catch((e) => { throw simFailure(e); });
    return opens(batchId, batch).catch((e) => { throw simFailure(e); });
  }
  const { nextBatchId } = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "params" }).catch((e) => { throw simFailure(e); });
  let tried = 0;
  for (let top = nextBatchId - 1n, walked = 0; top >= 0n && walked < WALK_MAX; top -= BigInt(WALK_CHUNK), walked += WALK_CHUNK) {
    const ids = [];
    for (let x = top; x >= 0n && x > top - BigInt(WALK_CHUNK); x--) ids.push(x);
    const res = await b.read.multicall({ allowFailure: true, batchSize: MULTICALL_BATCH, contracts: ids.map((x) => ({ address: b.address, abi: b.abi, functionName: "batchOf", args: [x] })) });
    let older = false;
    for (let i = 0; i < ids.length; i++) {
      if (res[i].status !== "success") continue;
      const batch = res[i].result;
      // batches are numbered in time: one asked before the box was made cannot hold it, nor any after it
      if (batch.requestedAt < card.mintedAt) { older = true; break; }
      if (batch.owner.toLowerCase() !== holder.toLowerCase() || (!settled && (batch.settled || batch.cancelled))) continue;
      if (++tried > LOG_CANDIDATES) return null;
      const found = await opens(ids[i], batch).catch((e) => { throw simFailure(e); });
      if (found) return found;
    }
    if (older) break;
  }
  return null;
}

async function drandSignature(b, round) {
  const { randomness: beacon } = await b.read.readContract({ address: b.address, abi: b.abi, functionName: "params" });
  const proven = await b.read.readContract({ address: beacon, abi: BEACON_ABI, functionName: "randomness", args: [round] });
  if (BigInt(proven) !== 0n) return "0x";
  const one = async (base) => {
    const r = await fetch(`${base}/v2/beacons/evmnet/rounds/${round}`, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    if (BigInt(j.round ?? -1) !== round || !/^[0-9a-f]{128}$/.test(j.signature ?? "")) throw new Error("bad answer");
    const sig = `0x${j.signature}`;
    if (!(await b.read.readContract({ address: beacon, abi: BEACON_ABI, functionName: "verify", args: [round, sig] }))) throw new Error("does not verify");
    return sig;
  };
  return Promise.any(DRAND.map(one)).catch(() => null);
}

async function ownerWouldSettle(b, functionName, args, adminRead) {
  try {
    const admin = await adminRead;
    await b.read.simulateContract({ address: b.address, abi: b.abi, functionName, args, account: admin });
    return true;
  } catch (e) {
    if (isRevert(e)) return false;
    throw simFailure(e);
  }
}

/**
 * `{ wallet, chain, box, id }` -> settle the batch the opening box `id` is in, from its owner: once Gifted Stock has had
 * its hour (Robinhood Chain: with drand's signature if it was never proved), or on Base return it to sealed when no
 * random number came for a week.
 */
export async function settlePlan(clients, body) {
  body0(body);
  const wallet = addressOf(body.wallet, "wallet");
  const b = boxOf(clients, body.chain, body.box);
  if (typeof body.id !== "string" && typeof body.id !== "number") throw refuse("bad_ids", "id must be one box id");
  if (body.acceptForfeit !== undefined && body.acceptForfeit !== true) throw refuse("bad_request", "acceptForfeit is true or left out");
  const [id] = idsOf([body.id], "id", 1);
  const [owner, card] = await Promise.all([
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "ownerOf", args: [id] }).catch(() => null),
    b.read.readContract({ address: b.address, abi: b.abi, functionName: "cardOf", args: [id] }).catch(() => null),
  ]);
  // burned after it was opened (burnOpened): its card stays, its owner is gone - as the API answers it (verification review, 1 Dec 2026)
  if (!owner && card && Number(card.mintedAt) > 0) throw refuse("burned", `box ${id} was burned after it was opened`, 409);
  if (!owner || !card) throw refuse("no_box", `box ${id} does not exist on this contract`, 404);
  if (card.status !== OPENING) throw refuse("not_opening", `box ${id} is not opening`, 409);
  // the batch from the chain itself: the box's holder's open batches, newest first
  const found = await openOf(b, id, owner, card, body.batchId);
  if (!found) throw refuse("unavailable", `the open of this box could not be found on your RPC (${where(b.chain)}); try again, or name its batch with "batchId"`, 503);
  const { batchId, ids, batch } = found;
  if (batch.owner.toLowerCase() !== wallet.toLowerCase()) throw refuse("not_owner", `box ${id} was opened by another wallet`, 403);
  if (batch.settled || batch.cancelled) throw refuse("not_opening", `box ${id}'s batch is already settled`, 409);
  const now = Math.floor(Date.now() / 1000);
  const iso = (t) => new Date(t * 1000).toISOString();
  const n = ids.length;
  const settleable = async (functionName, args) => {
    // the box contract's owner read beside the owner's own simulation
    const admin = body.acceptForfeit === true ? null : b.read.readContract({ address: b.address, abi: b.abi, functionName: "owner" });
    admin?.catch(() => undefined);
    await simulated(b, wallet, functionName, args);
    if (body.acceptForfeit !== true && !(await ownerWouldSettle(b, functionName, args, admin))) {
      throw refuse("payout_blocked", "a stock in this batch cannot be sent right now: settling it yourself would forfeit those prizes, while Gifted Stock waits and pays them once that stock is switched off. Read the box again later; send again with \"acceptForfeit\": true only if your user accepts losing them", 409);
    }
  };
  const what = `${n} ${b.label} ${n === 1 ? "box" : "boxes"}`;
  const summary = { box: b.kind, batchId: String(batchId), ids: ids.map(String), openedAt: iso(batch.requestedAt) };
  if (b.chain === "base" && !batch.revealed) {
    if (now < batch.requestedAt + WEEK) throw refuse("too_early", `no random number has come for this batch yet. Pyth answers within seconds and Gifted Stock retries; if none comes, the boxes may be returned to sealed from ${iso(batch.requestedAt + WEEK)}`, 409);
    await simulateOrRefuse(
      () => b.read.simulateContract({ address: b.address, abi: b.abi, functionName: "cancelStuck", args: [batchId, ids], account: wallet }),
      (name) => (name === "NotStuck" ? refuse("callback_failed", "Pyth answered this batch, but paying it failed: Gifted Stock retries it. A batch with a known number cannot go back to sealed", 409) : boxRefusal(name)),
    );
    return {
      action: "settle", chain: b.chain,
      steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "cancelStuck", args: [batchId, ids] }, `return ${what} to sealed: no random number came`)],
      summary: { ...summary, does: "the boxes go back to sealed, to be opened again; the open fee is not refunded" },
    };
  }
  if (now < batch.requestedAt + HOUR) throw refuse("too_early", `a batch settles within seconds and its owner may settle it after an hour: read the box again shortly, or settle it yourself from ${iso(batch.requestedAt + HOUR)}`, 409);
  if (b.chain === "base") {
    await settleable("settle", [batchId, ids]);
    return {
      action: "settle", chain: b.chain,
      steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "settle", args: [batchId, ids] }, `settle ${what}: pay each its prize`)],
      summary: { ...summary, does: "each box rolls from its batch's random number and its prize in stock comes to the wallet" },
    };
  }
  const signature = batch.revealed ? "0x" : await drandSignature(b, batch.round);
  if (signature === null) throw refuse("unavailable", "drand's signature for this batch's round could not be read or does not verify right now: try again shortly", 503);
  await settleable("revealAndSettle", [batchId, ids, signature]);
  return {
    action: "settle", chain: b.chain,
    steps: [step(b.chain, { to: b.address, abi: b.abi, functionName: "revealAndSettle", args: [batchId, ids, signature] }, `settle ${what}: pay each its prize`)],
    summary: { ...summary, does: "each box rolls from drand's number for its round and its prize in stock comes to the wallet" },
  };
}
