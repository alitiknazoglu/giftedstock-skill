// Gifted Stock SDK: build Gifted Stock's plans on your own RPC.
//
//   import { createPublicClient, http } from "viem";
//   import { base } from "viem/chains";
//   import { createGiftedStock } from "giftedstock-skill/sdk";
//   const gs = createGiftedStock({ base: createPublicClient({ chain: base, transport: http(MY_BASE_RPC) }), robinhood: ... });
//   const plan = await gs.buy({ wallet, chain: "base", box: "normal", quantity: 1, payWith: "USDC" });
//   // plan.steps: unsigned transactions to send in order from `wallet`, as the agent API gives them
//
// Every chain read goes to the clients you pass. Each plan is checked by verify.mjs on the same clients before it is
// returned (`verify: false` skips it). A plan that needs what only Gifted Stock keeps (a gift's or a mystery link's note
// or wallet list, a basket's record, a campaign's page, a claim Gifted Stock signs) asks www.giftedstock.com for just that
// part; the module says so where it does.
import { verifyPlan } from "../verify.mjs";
import { CHAIN_ID, GiftedStockError, SDK_VERSION, refuse } from "./core.mjs";
import * as boxes from "./boxes.mjs";
import * as campaigns from "./campaigns.mjs";
import * as swaps from "./swap.mjs";
import * as gifts from "./gifts.mjs";
import * as baskets from "./baskets.mjs";
import * as mystery from "./mystery.mjs";
import { api as askApi } from "./core.mjs";

/** A list read from the site, its query from the fields given. */
const listOf = (base, path, q) => {
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  return askApi(base, `${path}${qs.size ? `?${qs}` : ""}`);
};

export { GiftedStockError, SDK_VERSION };

const ACTION_OF = { buy: "buy", open: "open", send: "send", settle: "settle" };
/** verify.mjs's action for a tx/partner or tx/campaign body's `action`. */
const VAULT_ACTION_OF = { create: "partner_create", withdraw: "pool_withdraw", manager: "partner_manager", launch: "campaign_launch", raise: "campaign_raise", cancel: "campaign_cancel", claim: "campaign_claim" };

/**
 * `clients`: viem public clients by chain - `base`, `robinhood` (either may be left out if you never use that chain),
 * `ethereum` and `bnb` (skill 1.6.0: a bridge from or to Ethereum or BNB Chain; leave them out if you never bridge there)
 * and `mainnet` (to resolve ENS names and basenames in a send; an `ethereum` client doubles as it and it as `ethereum`).
 * `api`: Gifted Stock's site, for the parts only it holds.
 */
export function createGiftedStock({ base, robinhood, ethereum, bnb, mainnet, api = "https://www.giftedstock.com", verify = true } = {}) {
  const eth = ethereum ?? mainnet;
  const clients = { base, robinhood, ethereum: eth, bnb, mainnet: mainnet ?? ethereum };
  // Ethereum's client too, so verify.mjs resolves a .eth name in a send or a gift on your own RPC (29 Nov 2026) and checks a
  // bridge from Ethereum; BNB Chain's for a bridge from it (1.6.0)
  const verifyClients = {
    ...(base ? { [CHAIN_ID.base]: base } : {}), ...(robinhood ? { [CHAIN_ID.robinhood]: robinhood } : {}),
    ...(eth ? { 1: eth } : {}), ...(bnb ? { 56: bnb } : {}),
  };

  /** A plan built by `build`, then held by verify.mjs against `request` on your clients. */
  const checked = async (action, request, build, { managerPays = false, linkKeyAddress, maxBoxUsd } = {}) => {
    const req = { ...request, skill: SDK_VERSION };
    const plan = await build(req);
    // only a claim's sign request goes back without verify.mjs: no steps, its typed data rebuilt in gifts.mjs on your
    // client for this wallet and link (29 Nov 2026: anything with no steps went back unchecked, so an answer of any shape
    // passed as "nothing to verify")
    if (plan && plan.action === "gift_claim_sign" && action === "gift_claim" && Array.isArray(plan.steps) && plan.steps.length === 0 && plan.sign?.typedData) return plan;
    // a mystery link's the same (1.7.0): its typed data rebuilt in mystery.mjs on your client
    if (plan && plan.action === "mystery_claim_sign" && action === "mystery_claim" && Array.isArray(plan.steps) && plan.steps.length === 0 && plan.sign?.typedData) return plan;
    if (!verify) return plan;
    if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) throw refuse("not_a_plan", "the answer has no steps to send, so it is not a plan: nothing was checked or signed", 502);
    const r = await verifyPlan(plan, { wallet: req.wallet, request: req, action, clients: verifyClients, managerPays, linkKeyAddress, maxBoxUsd });
    if (!r.ok) throw refuse("verify_failed", `verify.mjs stopped this plan: ${r.problems.join("; ")}`, 500);
    return { ...plan, checked: { lines: r.lines, review: r.review, unchecked: r.unchecked } };
  };

  return {
    version: SDK_VERSION,
    api,
    /** Buy mystery boxes: `{ wallet, chain, box, quantity, payWith, open? }`; `open: true` when your human asked to buy and
     *  open: the summary adds `openFeeEth` and the plan's `next` opens exactly these boxes (`open` with `fromTx`). */
    buy: (r) => checked(ACTION_OF.buy, r, (q) => boxes.buyPlan(clients, q)),
    /** Open sealed boxes: `{ wallet, chain, box, ids }`, or `fromTx` (a buy's hash) for exactly the boxes that buy made;
     *  with neither, every sealed box the wallet holds (the list from Gifted Stock, each box checked on your RPC). */
    open: (r) => checked(ACTION_OF.open, r, (q) => boxes.openPlan(clients, q, { api })),
    /** Send sealed boxes: `{ wallet, chain, box, ids, to }`. */
    send: (r) => checked(ACTION_OF.send, r, (q) => boxes.sendPlan(clients, q)),
    /** Settle a batch that stays opening: `{ wallet, chain, box, id }`. */
    settle: (r) => checked(ACTION_OF.settle, r, (q) => boxes.settlePlan(clients, q)),
    /** One box's state and, once opened, its prize and `say`; `{ wait: 30 }` holds while it is opening (up to 30 s). */
    boxStatus: (chain, box, id, opts) => boxes.boxStatus(clients, chain, box, id, opts),

    // ── swaps and bridges (swap.mjs: fully on your RPC; Relay's own API for a bridge's route) ──
    /** Swap on one chain or bridge between them: `{ wallet, from: { chain, token }, to: { chain, token }, amount }`; a bridge's
     *  chains base, robinhood, ethereum or bnb (never ethereum with bnb). */
    swap: (r) => checked(r?.from?.chain && r?.to?.chain && r.from.chain !== r.to.chain ? "bridge" : "swap", r, (q) => swaps.swapPlan(clients, q)),
    /** What an amount gets now, with no wallet: `{ chain, sell, buy, amount, toChain? }` (`toChain`: a bridge's). No steps,
     *  nothing to verify. */
    quote: (q) => swaps.quotePlan(clients, q),

    // ── gift boxes and baskets (gifts.mjs, baskets.mjs: chain parts on your RPC; a note's text, a wallet list, a basket's
    // record and a verified or list link's claim approval stay with Gifted Stock) ──
    /** Make gift boxes, to wallets or as a link: `{ wallet, items: [{ token, usd }], to | link, payWith, note? }`. A link's
     *  key is one you made: verify.mjs holds the plan to `linkKeyAddress` (yours), else to the one in `link`. */
    gift: (r, { linkKeyAddress } = {}) => checked(undefined, r, (q) => gifts.giftPlan(clients, q, { api }), { linkKeyAddress: linkKeyAddress ?? r?.link?.linkKeyAddress }),
    /** Claim from a link: `{ wallet, batchId }` (then, as the API, sign what it asks with the link's key). */
    giftClaim: (r) => checked("gift_claim", r, (q) => gifts.giftClaimPlan(clients, q, { api })),
    /** Open received gift boxes: `{ wallet, ids }`. */
    giftOpen: (r) => checked("gift_open", r, (q) => gifts.giftOpenPlan(clients, q)),
    /** Take back (claim back) a link's unclaimed boxes: `{ wallet, batchId }`. */
    giftTakeBack: (r) => checked("gift_take_back", r, (q) => gifts.giftTakeBackPlan(clients, q)),
    /** Top up your link with more boxes of its own contents: `{ wallet, batchId, boxes, payWith }` (1.5.2). */
    giftTopUp: (r) => checked("gift_top_up", r, (q) => gifts.giftTopUpPlan(clients, q, { api })),
    /** A gift link's public facts, read on your RPC. */
    giftFacts: (batchId) => gifts.giftFacts(clients, batchId, { api }),
    /** Buy a basket's boxes: `{ wallet, basket, quantity, payWith, maxBoxUsd? }` (`maxBoxUsd`: the most your human pays a
     *  box, in dollars; a basket over it is refused here and in verify.mjs). */
    basket: (r) => checked(undefined, r, (q) => baskets.basketBuyPlan(clients, q, { api })),
    /** Make a basket (Gifted Stock reserves it): `{ wallet, name, items, payWith }` with your agent token. */
    basketCreate: (r, { token } = {}) => checked(undefined, r, (q) => baskets.basketCreatePlan(clients, q, { api, token })),

    // ── mystery links (mystery.mjs, 1.7.0: chain parts on your RPC; a note's text, a wallet list, whether a link key was
    // used before and a verified or list link's claim approval stay with Gifted Stock) ──
    /** Make a mystery link: `{ wallet, items: [{ ticker, usd }], prizes: "ladder" | "jackpot" | [{ usd, count }], link: { boxes,
     *  who, list?, opensAt?, closesAt?, linkKeyAddress }, payWith, note?, design? }`. `items`: what the whole pool holds.
     *  verify.mjs holds the plan to `linkKeyAddress` (yours), else to the one in `link`. */
    mystery: (r, { linkKeyAddress } = {}) => checked("mystery_link_create", r, (q) => mystery.mysteryPlan(clients, q, { api }), { linkKeyAddress: linkKeyAddress ?? r?.link?.linkKeyAddress }),
    /** Claim from a mystery link: `{ wallet, poolId }` (then sign what it asks with the link's key and call again with
     *  `signature`); the box opens as it is claimed. */
    mysteryClaim: (r) => checked("mystery_claim", r, (q) => mystery.mysteryClaimPlan(clients, q, { api })),
    /** Open mystery link boxes claimed and not opened: `{ wallet, ids }`. */
    mysteryOpen: (r) => checked("mystery_open", r, (q) => mystery.mysteryOpenPlan(clients, q)),
    /** Take back what nobody won on your mystery link: `{ wallet, poolId }`. */
    mysteryTakeBack: (r) => checked("mystery_take_back", r, (q) => mystery.mysteryTakeBackPlan(clients, q)),
    /** A mystery link's public facts, read on your RPC; `claimer`: a wallet's box from it and its prize. */
    mysteryFacts: (poolId, { claimer } = {}) => mystery.mysteryFacts(clients, poolId, { api, claimer }),

    // ── partners and campaigns (campaigns.mjs: Gifted Stock keeps the records; every chain part is rebuilt on your RPC) ──
    /** Sign in for the agent token: `signMessage(message)` is your wallet's personal_sign; never a key. */
    signIn: ({ wallet, signMessage }) => campaigns.signIn({ api, wallet, signMessage }),
    /** `tx/partner` actions (create, withdraw, manager) with your agent token. */
    partner: (r, { token } = {}) => checked(VAULT_ACTION_OF[r?.action], r, (q) => campaigns.partnerPlan(clients, q, { api, token })),
    /** `tx/campaign` actions (launch, raise, cancel, claim) with your agent token. `managerPays`: only with your human's
     *  yes, for a launch or raise that pays for a partner your wallet only manages (its owner can cancel and take the boxes). */
    campaign: (r, { token, managerPays = false } = {}) => checked(VAULT_ACTION_OF[r?.action], r, (q) => campaigns.campaignPlan(clients, q, { api, token }), { managerPays }),
    /** A site partner or campaign route (`/api/partner/...`, `/api/campaign/...`) with your agent token; a 428 comes back as
     *  `{ confirm }` for your wallet to sign, only when it is the site's and names `wallet` (refused otherwise). */
    partnerRequest: (method, path, body, { token, wallet } = {}) => campaigns.partnerRequest({ api, token, wallet }, method, path, body),

    // ── lists Gifted Stock keeps (its records: read from the site, as the API's GET /campaigns and /baskets) ──
    /** The public campaigns, live and coming first; `{ status: "all" }`: finished ones too. Each has `code` and `read`. */
    campaigns: ({ status } = {}) => listOf(api, "/campaigns", { status }),
    /** The published baskets, the first 10: `{ sort: "best" | "trending" | "latest", contains: "NVDAc" }`. */
    baskets: ({ sort, contains } = {}) => listOf(api, "/baskets", { sort, contains }),
  };
}
