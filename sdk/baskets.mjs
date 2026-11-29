// Baskets on your own RPC: buy a live basket's boxes, step for step the agent API's plan, with the same fields, refusal codes, checks and summary. The basket itself - its mix, box price, maker,
// design and the maker's first gift with its tag - is a record only Gifted Stock keeps: it comes from
// GET /api/agent/v1/basket/<code> (no chain read behind it), and the maker's gift is then checked on your
// client. Everything else - the market, the quotes, the balance, the simulation - is read on your Base client.
//
// A new basket is made by Gifted Stock: making one reserves its code and record there, so basketCreatePlan asks
// POST /api/agent/v1/tx/basket/create with your agent token and returns that plan as it comes.
import { erc20Abi, getAddress, keccak256, toBytes, zeroAddress } from "viem";
import { SDK_VERSION, addressOf, amountOf, api as askApi, clientFor, intOf, noKeys, refuse, simFailure, step, units } from "./core.mjs";
import {
  GIFTS_V2, TOTAL_FEE_BPS, USDC, appSlot, buyable, feeSummary, giftCalls, gifts, heldShown, iso, itemOut, needs, noteHash,
  PriceMoved, priceOf, quoteRefusal, readMarket, refuseClearlyShort, short, simulated, tokenOf, unitsOfUsd, usdSum,
} from "./gift-market.mjs";
import { payIn } from "./gifts.mjs";

const SITE = "https://www.giftedstock.com";
export const BASKET_MAX_QTY = 100;
// maxBoxUsd (29 Nov 2026): the most the caller pays a box, in dollars - the basket's price is a record only Gifted Stock keeps
const FIELDS = new Set(["wallet", "skill", "basket", "quantity", "payWith", "maxBoxUsd"]);
const BASKET_CODE = /^(?=[a-z0-9]*\d)[a-z0-9]{5}$/;
const basketNote = (code) => `basket:${code}`;
const pctOfBps = (bps) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : bps % 10 === 0 ? 1 : 2)}%`;

function codeIn(v) {
  if (typeof v !== "string" || v.length > 200) throw refuse("bad_basket", "basket must be a basket's code (5 letters and digits) or its link");
  const s = v.trim();
  const code = BASKET_CODE.test(s) ? s : /^https:\/\/(www\.)?giftedstock\.com\/basket\/([a-z0-9]{5})\/?(?:[?#].*)?$/.exec(s)?.[2];
  if (!code || !BASKET_CODE.test(code)) throw refuse("bad_basket", "basket must be a basket's code (5 letters and digits, like a1b2c) or its link https://www.giftedstock.com/basket/<code>");
  return code;
}

/** A skill of 1.3.0 or later: a basket needs router v2. */
function skillIn(v) {
  const m = typeof v === "string" ? /^1\.(\d{1,3})\.(\d{1,3})$/.exec(v.trim()) : null;
  if (v !== undefined && v !== null && v !== "" && !m) throw refuse("bad_skill", `skill must be the version of the skill you follow, like "${SDK_VERSION}"`);
  if (!m || Number(m[1]) < 3) throw refuse("needs_skill", `buying a basket needs skill ${SDK_VERSION}: install it, then send "skill": "${SDK_VERSION}" with the request`);
}

/** Each stock's part of a box at the market's prices, raised to its minimum when close to it. */
function boxItems(mix, boxUsdc, m) {
  const items = mix.map((x) => {
    const t = tokenOf(x.token);
    if (!t) throw new Error("a stock in this basket is not one a gift can hold.");
    const price = priceOf(m, x.token);
    if (!(price > 0)) throw new Error(`${t.ticker} has no price right now. try again later.`);
    const usd = Number((boxUsdc * BigInt(x.bps)) / 10_000n) / 1e6;
    let amount = unitsOfUsd(usd, t.decimals, price);
    const min = BigInt(m.mins[x.token.toLowerCase()] ?? "0");
    if (amount < min && amount * 5n >= min * 2n) amount = min;
    if (amount === 0n || amount < min) throw new Error(`${t.ticker}'s part of a box is under its least. raise the box price.`);
    return { token: t.address, amount };
  });
  return items.sort((a, b) => (BigInt(a.token) < BigInt(b.token) ? -1 : 1));
}

/**
 * The maker's first gift with this basket's tag, from the record, held on your client: made by the maker, the tag in its
 * message slot, no link. Null when it does not hold (the API answers "unavailable" then, and so does this).
 */
async function makerBatch(c, code, maker, id) {
  if (id === null || id === undefined || !/^\d{1,20}$/.test(String(id))) return null;
  const b = await c.readContract({ ...gifts, functionName: "batchOf", args: [BigInt(id)] }).catch(() => null);
  if (!b) return null;
  const [creator, , , linkKey, , , , , , , messageHash] = b;
  const tag = noteHash(basketNote(code)).toLowerCase();
  return getAddress(creator) === maker && linkKey === zeroAddress && messageHash.toLowerCase() === tag ? BigInt(id) : null;
}

/**
 * `{ wallet, basket, quantity?, payWith? }` -> `quantity` boxes of a live basket to `wallet`, as POST
 * /api/agent/v1/tx/basket. `api`: the site that keeps the basket's record.
 */
export async function basketBuyPlan(clients, body, { api = SITE } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the request must be an object");
  noKeys(body, "");
  for (const k of Object.keys(body)) {
    if (!FIELDS.has(k)) throw refuse("unknown_field", `"${k.slice(0, 40)}" is not a field here: the boxes always go to wallet, and the fee and the router are the site's own`);
  }
  skillIn(body.skill);
  const c = clientFor(clients, "base");
  const wallet = addressOf(body.wallet, "wallet");
  if (wallet === zeroAddress) throw refuse("bad_address", "wallet must be the agent's own address");
  const code = codeIn(body.basket);
  const qty = intOf(body.quantity ?? 1, "quantity", 1, BASKET_MAX_QTY);
  const payWith = payIn(body.payWith ?? "USDC");
  const maxBox = body.maxBoxUsd === undefined ? null : amountOf(typeof body.maxBoxUsd === "number" ? String(body.maxBoxUsd) : body.maxBoxUsd, 6, "maxBoxUsd");

  // the basket's record, kept by Gifted Stock (no chain read behind it)
  const b = await askApi(api, `/basket/${code}`);
  if (b.state !== "live") throw refuse("basket_hidden", "this basket is hidden: boxes already made still open, new ones can't be bought", 409);
  const maker = getAddress(b.maker);
  if (maxBox !== null && BigInt(b.boxUsdc) > maxBox) throw refuse("over_max", `basket ${code}'s box is ${units(BigInt(b.boxUsdc), 6)} USDC, over the ${units(maxBox, 6)} maxBoxUsd allows`, 409);
  // the market and the maker's gift read at once, the market once: the clear-short check prices ETH with it
  const market = readMarket(c);
  market.catch(() => undefined);
  const proofRead = makerBatch(c, code, maker, b.makerBatch);
  let heldEarly;
  {
    const price = BigInt(b.boxUsdc) * BigInt(qty);
    const eth = payWith === "ETH" ? await market.catch(() => null) : null;
    heldEarly = await refuseClearlyShort(c, wallet, payWith, eth, "buy", { usd6: price + (price * BigInt(TOTAL_FEE_BPS) + 9_999n) / 10_000n });
  }
  const proof = await proofRead;
  if (proof === null) throw refuse("unavailable", "this basket's maker could not be confirmed right now; try again shortly", 503);

  const m = await market;
  if (m.paused) throw refuse("paused", "new gifts are paused right now", 409);
  const boxUsdc = BigInt(b.boxUsdc);
  const stocks = b.stocks.map((x) => ({ token: getAddress(x.token), ticker: x.ticker, bps: Number(x.bps) }));
  let items;
  try {
    items = boxItems(stocks, boxUsdc, m);
  } catch (e) {
    throw refuse("no_price", `${String(e.message).slice(0, 160)}`, 409);
  }
  const off = items.find((i) => !buyable(m, i.token));
  if (off) throw refuse("not_buyable", `${tokenOf(off.token)?.ticker ?? "a token"} in this basket can't be bought right now: try again later`, 409);
  items.forEach((i) => {
    const r = m.rules[i.token.toLowerCase()];
    if (r?.status !== "success") throw refuse("unavailable", "a token's rule could not be read right now; try again shortly", 503);
    if (!r.result.allowed) throw refuse("token_not_allowed", `${tokenOf(i.token)?.ticker ?? "a token"} in this basket can't go in a gift box right now`, 409);
  });

  const makerSlot = maker.toLowerCase() === wallet.toLowerCase() ? null : maker;
  const slot = appSlot(m, makerSlot);
  const subtotal = boxUsdc * BigInt(qty);
  const shown = subtotal + (subtotal * BigInt(TOTAL_FEE_BPS) + 9_999n) / 10_000n;
  const held = heldShown(m, items, qty, slot.bps, payWith) ?? shown;
  let built;
  try {
    built = await giftCalls(c, wallet, m, {
      items, boxes: qty, recipients: Array.from({ length: qty }, () => wallet), link: false, design: b.design,
      note: basketNote(code), payWith, maker: makerSlot, shown: held,
    }, null);
  } catch (e) {
    if (e instanceof PriceMoved) throw refuse("price_moved", `${e.message.replace(/ check it and pay again\.$/, "")} - more than 3% over the basket's price: try again shortly`, 409);
    throw quoteRefusal(e);
  }
  const { calls, quote: q } = built;
  // the balance the clear-short check read a moment ago, else read now
  const has = heldEarly ?? await (payWith === "USDC" ? c.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }) : c.getBalance({ address: wallet })).catch((e) => { throw simFailure(e); });
  if (payWith === "USDC" && has < q.budget) throw refuse("insufficient_balance", `not enough for this buy: it needs ${units(q.budget, 6)} USDC at most (wallet holds ${units(has, 6)}); what is not spent comes back`, 409);
  if (payWith === "ETH" && has < q.value) throw refuse("insufficient_balance", `not enough for this buy: it needs ${units(q.value, 18)} ETH at most, plus gas (wallet holds ${units(has, 18)}); what is not spent comes back`, 409);

  const each = items.map((i) => itemOut(m, i.token, i.amount));
  const n = needs(items, qty, m.feeBps, slot.bps);
  const steps = calls.map((x) => {
    if (x.functionName === "approve") return step("base", x, `approve exactly ${units(x.args[1], 6)} USDC for gift router (${short(x.args[0])})`);
    const paid = payWith === "USDC" ? `paid with at most ${units(q.budget, 6)} USDC` : `paid with at most ${units(q.value, 18)} ETH`;
    return step("base", x, `buy ${qty} ${qty === 1 ? "box" : "boxes"} of basket ${code}, each holding ${each.map((e) => `${e.amount} ${e.ticker}`).join(" + ")}, to this wallet, ${paid}`);
  });
  const sim = await simulated(c, wallet, steps);
  const fee = n.map((x) => itemOut(m, x.token, x.fee));
  const total = n.map((x) => itemOut(m, x.token, x.need));
  return {
    action: "basket_buy",
    chain: "base",
    steps,
    summary: {
      basket: {
        code, name: b.name, url: b.url, maker: b.maker, makerBatch: proof.toString(),
        boxUsd: units(boxUsdc, 6), mix: stocks.map((x) => ({ token: x.token, ticker: x.ticker, share: pctOfBps(x.bps) })),
        tag: keccak256(toBytes(basketNote(code))),
      },
      boxes: qty,
      to: wallet,
      eachBox: each,
      eachBoxUsd: usdSum(each),
      price: { boxes: units(subtotal, 6), withFee: units(shown, 6), what: `${qty} × $${units(boxUsdc, 6)} and ${TOTAL_FEE_BPS / 100}% on top` },
      fee: feeSummary(m, slot, fee),
      total: { tokens: total, usd: usdSum(total) },
      pay: payWith === "USDC" ? { with: "USDC", atMost: units(q.budget, 6), unspentComesBack: true } : { with: "ETH", atMost: units(q.value, 18), unspentComesBack: true },
      design: b.design,
      contract: GIFTS_V2,
      router: steps[steps.length - 1].to,
      simulated: sim,
      pricesAt: iso(Math.floor(Date.now() / 1000)),
    },
    validUntil: Number(q.deadline),
    notes: [
      `send steps in order from ${wallet}, each once one before it is mined (a wallet that batches calls may send them as one batch)`,
      `gift router buys the mix as it makes the boxes: send last step before validUntil (${iso(Number(q.deadline))}) or build plan again; its gas moves with pools, so estimate it and add half`,
      payWith === "USDC" ? "USDC a buy does not spend comes back to this wallet in same transaction" : "ETH a buy does not spend comes back to this wallet as ETH in same transaction",
      makerSlot ? `the app-fee slot's ${slot.bps / 100}% goes to this basket's maker (${short(b.maker)}): summary.basket.makerBatch is their first gift with this basket's tag and its tokens` : "this wallet made this basket: the app-fee slot goes to the fee wallet",
      "each box arrives sealed in this wallet: open it with POST /api/agent/v1/tx/gift/open (GET /api/agent/v1/gifts?wallet= lists their ids)",
      "the buy is filed under the basket within minutes of being mined",
    ],
  };
}

/**
 * `{ wallet, name, items: [{ token, usd }], payWith? }` -> a new basket and its first box. Made by Gifted Stock, not here:
 * the basket's code and record are reserved for your wallet (your agent token proves it), so this asks
 * POST /api/agent/v1/tx/basket/create and returns its plan as it comes - held by verify.mjs on yours.
 */
export async function basketCreatePlan(_clients, body, { api = SITE, token } = {}) {
  if (!token) throw refuse("not_signed_in", "making a basket needs your agent token (POST /api/agent/v1/session): pass { token }", 401);
  noKeys(body ?? {}, "");
  return askApi(api, "/tx/basket/create", { method: "POST", body, token });
}

