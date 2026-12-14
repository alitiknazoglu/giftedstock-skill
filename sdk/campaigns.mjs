// Partners and campaigns on the campaign vault (SKILL.md "Campaigns"), step for
// step the agent API's plans, with the chain read on YOUR clients.
//
// Who holds what. Partners, campaigns, their tasks, the vault refs the site records, managers' acceptance and first-come
// approvals are kept only by Gifted Stock or need its signature. So every plan here starts with the
// agent API's own request (POST /api/agent/v1/tx/partner or tx/campaign, your agent token as `Authorization: Bearer`):
// that answer is the API's gate (your token, the partner page your wallet runs or manages and has accepted, the
// campaign's record and status, the ids you named, the wallet list, the slot) and gives the few values only the API
// decides. A refusal from it is passed back as it is (its code and words): it stops before any step exists, so nothing
// is ever signed on its word. A plan it answers is then REBUILT on your RPC: every quote, balance, allowance, owner,
// manager, pool, campaign state and simulation is read on your clients, and the steps are encoded here, never copied.
//
//   partner create    the API: only its own checks (a deactivated partner, ten partners a wallet, a vault partner
//                     with no page yet). The plan itself is fully on your RPC (partnerFeeQuote, balance, allowance, steps,
//                     simulation).
//   partner withdraw  the API: the gate and the partner's vault id on that chain. On your RPC: the owner, the pool's
//   partner manager   free boxes, the steps, the simulation (withdraw: to your own wallet only; manager: the owner).
//   campaign cancel   the API: the gate, the campaign's record (its vault id, launched or not) and its name. On your
//                     RPC: the vault's campaign (its partner, cancelled, start), the owner, the step, the simulation.
//   campaign raise    the API: the gate, the record, a first-come wallet list (no raise), the name. On your RPC: the
//                     vault's campaign (partner, box, boxes a winner, closed, drawn, ended), who runs the partner, the
//                     usable pool, buyQuote and campaignFeeQuote, payments, the steps, the simulation.
//   campaign launch   the API: the gate, the saved campaign, a copy of the partner to the other chain if needed, and
//                     from its plan's last step the terms it decided and recorded: `ref` (recorded by Gifted Stock when the
//                     launch is first planned) and the start (a start already past is now). Re-checked here: the terms
//                     are the prize you asked (box, style, boxes, boxes a winner, partner id, end, a start as saved), no
//                     launch with that ref is on the vault already, your wallet runs the partner; then the usable pool,
//                     the quotes, payments, steps and simulation are all read and built on your RPC.
//   campaign claim    the API: the gate, your slot or your place on the winners list, and from its plan's steps the
//                     vault signer's approval (`total`, `deadline`, `signature`) or the raffle proof (`total`, `proof`).
//                     Re-checked here: the approval recovers to the vault's own signer (settings().signer) over the
//                     vault's own firstComeDigest, or the proof reaches the vault's winnersRoot; then claimedOf, the
//                     steps (to your wallet) and the simulation are on your RPC.
//
// No plan pays more than the vault's own quote (ETH: the quote and 1%, the vault sends the change back), approvals are
// exact and only when the allowance is short, no permit is ever used. Nothing is recorded by a plan: after sending, tell
// the partner route the hash (`partnerRequest`), as SKILL.md says. A 428 confirmation is handed back to you to sign.
import {
  decodeErrorResult, decodeFunctionData, encodeAbiParameters, erc20Abi, formatEther, getAddress, isAddress, keccak256,
  parseAbi, recoverAddress, toHex, zeroAddress,
} from "viem";
import { BUILDER_SUFFIX, MONEY, PINNED } from "../verify.mjs";
import { CHAIN_ID, CHAIN_NAME, MULTICALL_BATCH, addressOf, api, chainOf, checkSkill, clientFor, intOf, noKeys, refuse, simulateOrSkip, step, units } from "./core.mjs";

const SITE = "https://www.giftedstock.com";
const PAYMENT = "(bool inEth,uint256 maxUsdc,uint256 permitDeadline,bytes permitSig)";
const TERMS = "(uint64 partnerId,address box,uint8 style,uint32 perWinner,uint40 startsAt,uint40 endsAt,bytes32 ref)";
const SETTINGS = "(address feeWallet,address signer,address publisher,address ethUsdFeed,uint32 ethFeedMaxAge,uint64 partnerFeeUsdc,uint16 campaignFeeBps,uint64 minCampaignUsdc,uint32 claimWindow,uint32 minDepositLife,uint32 launchMargin,uint32 firstComeGrace,uint32 maxSignatureTtl,uint16 launchSkips,address registrar,uint32 publishWindow)";
/** The vault's calls a plan sends (verify.mjs pins the same) and the views it reads. */
const VAULT = parseAbi([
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
  `function settings() view returns (${SETTINGS})`,
  "function counts() view returns (uint64 partners, uint64 campaigns)",
  "function partnerOf(uint64 partnerId) view returns ((address owner,address pendingOwner,uint40 createdAt,bool blocked))",
  "function isPartnerManager(uint64 partnerId, address wallet) view returns (bool)",
  "function pool(uint64 partnerId, address box) view returns (uint32 count, (uint64 start,uint32 count,uint32 mintedAt)[] ranges)",
  "function boxRule(address box) view returns ((bool listed, uint32 expiry))",
  "function campaign(uint64 campaignId) view returns ((uint64 partnerId,address box,uint8 style,bool published,bool closed,bool cancelled,uint32 perWinner,uint32 boxes,uint32 owed,uint40 startsAt,uint40 endsAt,uint40 claimUntil,bytes32 ref,bytes32 winnersRoot))",
  "function claimedOf(uint64 campaignId, address wallet) view returns (uint32)",
  "function partnerFeeQuote() view returns (uint256 usdcUnits, uint256 wei_)",
  "function campaignFeeQuote(address box, uint256 count) view returns (uint256 usdcUnits, uint256 wei_)",
  "function buyQuote(address box, uint256 qty) view returns (uint256 usdcUnits, uint256 wei_)",
  "function firstComeDigest(uint64 campaignId, address wallet, uint32 total, uint256 deadline) view returns (bytes32)",
  "error NotPartnerOwner(uint64 partnerId)", "error PartnerIsBlocked(uint64 partnerId)", "error NoPartner(uint64 partnerId)",
  "error NotEnoughBoxes(uint256 have, uint256 want)", "error BelowMinimum(uint256 valueUsdc, uint256 minimumUsdc)",
  "error OverQuote(uint256 dueUsdc, uint256 maxUsdc)", "error NotEnoughEth(uint256 due, uint256 sent)", "error EthPriceUnavailable()",
  "error IsPaused()", "error BadTimes()", "error BadParams()", "error NoCampaign(uint64 campaignId)", "error IsCancelled(uint64 campaignId)",
  "error IsClosed(uint64 campaignId)", "error AlreadyStarted(uint64 campaignId)", "error AlreadyEnded(uint64 campaignId)",
  "error NotStarted(uint64 campaignId)", "error NotPublished(uint64 campaignId)", "error ClaimWindowOver(uint64 campaignId)",
  "error NothingToClaim(uint64 campaignId)", "error NothingLeft(uint64 campaignId)", "error BadSignature()", "error SignatureExpired()",
  "error NotOnList()", "error TooOld(uint256 tokenId)", "error BoxNotListed(address box)", "error InsufficientAllowance()", "error InsufficientFunds()",
]);
/** The vault's refusals in the partner pages' words . */
const WORDS = {
  NotEnoughBoxes: (a) => `not enough boxes: ${a[0]} free, ${a[1]} asked. boxes in a running campaign come back to the pool when it closes`,
  BelowMinimum: () => "a campaign needs at least $10 of boxes (100 normal or 10 premium)",
  OverQuote: () => "a price or a fee changed since this page read it - try again",
  NothingToClaim: () => "you've claimed your share of this campaign",
  NothingLeft: () => "nothing left to claim in this campaign",
  ClaimWindowOver: () => "this campaign takes no more claims",
  NotStarted: () => "this campaign hasn't started yet",
  NotPartnerOwner: () => "this partner is run by another wallet on this chain, and this one isn't its manager there",
  PartnerIsBlocked: () => "this partner is blocked",
  IsPaused: () => "campaigns are paused for a moment - try again soon",
  IsClosed: () => "this campaign is closed",
  NotOnList: () => "this wallet isn't on the winners list",
  NotPublished: () => "the winners aren't published yet",
  EthPriceUnavailable: () => "the ETH price can't be read right now - pay in the dollar token",
  NotEnoughEth: () => "not enough ETH sent",
  TooOld: () => "a box has too little of its year left",
  NoPartner: () => "this partner isn't on this chain yet",
  BadTimes: () => "those dates don't work",
  InsufficientAllowance: () => "the approval doesn't cover this - try again",
  InsufficientFunds: () => "not enough USDG in this wallet",
  BadSignature: () => "the approval didn't check out - try again",
  SignatureExpired: () => "the approval expired - try again",
};

const VALID_S = 600;
const CHUNK = 200;
const MAX_CLAIM_S = 1_800;
const parts = (n) => Array.from({ length: Math.ceil(n / CHUNK) }, (_, i) => Math.min(CHUNK, n - i * CHUNK));
const sum = (qs) => qs.reduce((a, q) => ({ units: a.units + q.units, wei: a.wei + q.wei }), { units: 0n, wei: 0n });
const withSlack = (wei) => (wei * 101n) / 100n;
const nowS = () => Math.floor(Date.now() / 1000);
const iso = (t) => new Date(Number(t) * 1000).toISOString();
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/** The vault a plan is for: the one verify.mjs pins, or `opts.vault` (one address, or `{ base, robinhood }`) to plan
 *  against another (a development copy of the site with its test vault). verify.mjs still pins its own. */
function vaultOf(chain, opts) {
  const o = opts?.vault;
  const v = typeof o === "string" ? o : o?.[chain];
  return v === undefined ? getAddress(PINNED[CHAIN_ID[chain]].campaignVault) : addressOf(v, `vault.${chain}`);
}
/** "normal" or "premium" for one of the chain's boxes, or null. */
function kindOfBox(chain, box) {
  const p = PINNED[CHAIN_ID[chain]];
  return same(box, p.normalBox) ? "normal" : same(box, p.premiumBox) ? "premium" : null;
}
const word = (kind, n) => `${n.toLocaleString()} ${kind} ${n === 1 ? "box" : "boxes"}`;

function payWithOf(v, chain) {
  const sym = MONEY[CHAIN_ID[chain]].symbol;
  if (v === undefined || v === null || v === "") return "dollar";
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  if (s === "ETH") return "eth";
  if (s === sym || s === "DOLLAR") return "dollar";
  throw refuse("bad_pay_with", `payWith must be "${sym}" or "ETH" on ${CHAIN_NAME[chain]}`);
}
/** A vault id as a request names it (the API held it to its record already). */
function idOf(v, field) {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof s !== "string" || !/^\d{1,20}$/.test(s)) throw refuse("id_needed", `${field}: the vault id from your receipt`);
  return BigInt(s);
}

function body0(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the request must be an object");
  // checked before anything goes to Gifted Stock: a key sent anywhere is no longer secret
  noKeys(body, "");
  // this skill's version or none, as the API since 1 Dec 2026 (before, none named was refused): an older one is skill_too_old
  checkSkill(body.skill);
}

// ── the API's answer, held before anything of it is used ──────────────────────────────────────────────────────────

const differs = (what) => refuse("server_differs", `Gifted Stock's plan ${what}: not sent, not used. Ask again; if it stays, tell us`, 502);

/** The agent API's plan for `body` (its refusal thrown as it is). */
const ask = (path, body, opts) => api(opts?.api ?? SITE, path, { method: "POST", body, token: opts?.token });

/**
 * The API plan's steps, decoded: each on `chain`, to the vault this SDK plans with (or the chain's dollar, an
 * approval of it), Base's builder code after the call. Anything else is a plan of another vault or another shape.
 */
function serverSteps(s, action, chain, vault) {
  if (s?.action !== action || s.chain !== chain || !Array.isArray(s.steps) || !s.steps.length) throw differs(`is not ${action} on ${CHAIN_NAME[chain]}`);
  const dollar = MONEY[CHAIN_ID[chain]].address;
  const tail = BUILDER_SUFFIX.slice(2).toLowerCase();
  return s.steps.map((x, i) => {
    if (x?.chainId !== CHAIN_ID[chain] || typeof x.data !== "string") throw differs(`has step ${i + 1} on another chain`);
    let data = x.data;
    if (chain === "base") {
      if (!data.toLowerCase().endsWith(tail)) throw differs(`has step ${i + 1} without Base's builder code`);
      data = data.slice(0, data.length - tail.length);
    }
    if (same(x.to, dollar)) return { approve: true, ...decodeFunctionData({ abi: erc20Abi, data }) };
    if (!same(x.to, vault)) throw differs(`sends step ${i + 1} to ${x.to}, not the campaign vault ${vault}`);
    return decodeFunctionData({ abi: VAULT, data });
  });
}

// ── reads on your RPC ─────────────────────────────────────────────────────────────────────────────────────────────

const view = (read, vault, functionName, args = []) => read.readContract({ address: vault, abi: VAULT, functionName, args });

const quoteOf = async (read, vault, fn, box, n) => {
  const [u, w] = await view(read, vault, fn, [box, BigInt(n)]);
  return { units: u, wei: w };
};

/** Your wallet's place on partner `id`: its owner, a manager it named, or neither (a refusal in the API's words). */
async function roleOn(read, vault, id, wallet, chain, does) {
  const p = await view(read, vault, "partnerOf", [id]);
  if (same(p.owner, wallet)) return { role: "owner", owner: getAddress(p.owner) };
  if (await view(read, vault, "isPartnerManager", [id, wallet])) return { role: "manager", owner: getAddress(p.owner) };
  throw refuse("not_runner", `this partner is run by ${getAddress(p.owner)} on ${CHAIN_NAME[chain]}; that wallet or one of its managers there ${does}`, 403);
}
async function ownerOnly(read, vault, id, wallet, chain, words) {
  const p = await view(read, vault, "partnerOf", [id]);
  if (!same(p.owner, wallet)) throw refuse("not_owner", `this partner is run by ${getAddress(p.owner)} on ${CHAIN_NAME[chain]}: ${words}`, 403);
}

/**
 * The pool's boxes of `box` a campaign lasting until `needs` can take, the vault's own rule (_moveFresh):
 * newest first, a box past its year dropped, one ending before `needs` stepped past, at most launchSkips
 * of those ranges, then the rest out of reach.
 */
async function usablePool(read, vault, id, box, needs, s) {
  const [[, ranges], rule] = await Promise.all([view(read, vault, "pool", [id, box]), view(read, vault, "boxRule", [box])]);
  const now = BigInt(nowS());
  let usable = 0;
  let skipped = 0;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const end = BigInt(ranges[i].mintedAt) + BigInt(rule.expiry);
    if (now >= end) continue;
    if (end < needs) {
      if (skipped === Number(s.launchSkips)) break;
      skipped++;
      continue;
    }
    usable += Number(ranges[i].count);
  }
  return usable;
}

/**
 * What paying `qs` (one quote a call) takes from the wallet, read on your RPC: in the dollar, the balance and one exact
 * approval of all of it when the allowance is short; in ETH, the balance for each quote and 1%.
 */
async function payments(read, chain, vault, wallet, payWith, qs) {
  const m = MONEY[CHAIN_ID[chain]];
  const total = sum(qs);
  if (payWith === "eth") {
    if (total.units > 0n && total.wei === 0n) throw refuse("no_eth_price", `the ETH price can't be read right now - pay in ${m.symbol}`, 503);
    const pays = qs.map((q) => ({ pay: { inEth: true, maxUsdc: q.units, permitDeadline: 0n, permitSig: "0x" }, value: q.units === 0n ? 0n : withSlack(q.wei) }));
    const need = pays.reduce((a, p) => a + p.value, 0n);
    const have = await read.getBalance({ address: wallet });
    if (have < need) throw refuse("insufficient_balance", `not enough ETH on ${CHAIN_NAME[chain]}: the wallet has ${formatEther(have)} and this needs ${formatEther(need)} and gas`);
    return { approve: null, pays, total };
  }
  const pays = qs.map((q) => ({ pay: { inEth: false, maxUsdc: q.units, permitDeadline: 0n, permitSig: "0x" }, value: 0n }));
  if (total.units === 0n) return { approve: null, pays, total };
  const [have, allowance] = await Promise.all([
    read.readContract({ address: m.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
    read.readContract({ address: m.address, abi: erc20Abi, functionName: "allowance", args: [wallet, vault] }),
  ]);
  if (have < total.units) throw refuse("insufficient_balance", `not enough ${m.symbol} on ${CHAIN_NAME[chain]}: the wallet has ${units(have, 6)} and this needs ${units(total.units, 6)}`);
  const approve = allowance < total.units
    ? step(chain, { to: m.address, abi: erc20Abi, functionName: "approve", args: [vault, total.units] }, `approve exactly ${units(total.units, 6)} ${m.symbol} for the campaign vault`)
    : null;
  return { approve, pays, total };
}

const costOf = (chain, payWith, t, pays) =>
  payWith === "eth"
    ? { token: "ETH", amount: formatEther(pays.reduce((a, p) => a + p.value, 0n)), usd: units(t.units, 6), note: "1% over the quote in ETH; the vault sends the change back" }
    : { token: MONEY[CHAIN_ID[chain]].symbol, amount: units(t.units, 6) };

/** The plan's steps run in order on your RPC (eth_simulateV1): the vault's refusal in words before anything is signed. */
async function simulate(read, wallet, steps) {
  const res = await simulateOrSkip(() => read.simulateCalls({ account: wallet, calls: steps.map((s) => ({ to: s.to, data: s.data, value: BigInt(s.value) })) }));
  if (!res) return "skipped";
  const failed = res.results.findIndex((r) => r.status !== "success");
  if (failed < 0) return "passed";
  let d = null;
  try {
    d = decodeErrorResult({ abi: [...VAULT, ...erc20Abi], data: res.results[failed].data ?? "0x" });
  } catch {
    throw refuse("would_revert", "the vault would refuse this plan", 409);
  }
  throw refuse("would_revert", WORDS[d.errorName]?.(d.args?.map(String) ?? []) ?? `the vault would refuse this (${d.errorName})`, 409);
}

/** A launch or a raise by a manager: whose partner it is (verify.mjs stops it without your human's yes). */
const managedFor = (r) => (r.role === "manager" ? { managedFor: { owner: r.owner } } : {});
/** the API's note naming a managed partner (its name is the API's record), kept as it wrote it. */
const managerNoteOf = (s) => (s.notes ?? []).filter((n) => typeof n === "string" && n.startsWith("you manage "));

// ── partners: POST tx/partner ─────────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, skill, action: "create", chain, payWith }` (no token needed), `{ action: "withdraw", slug, chain,
 * partnerId, box, count }` or `{ action: "manager", slug, chain, partnerId, manager, on }` (your agent token).
 * `opts`: `{ api, token, vault }`.
 */
export async function partnerPlan(clients, body, opts = {}) {
  body0(body);
  const s = await ask("/tx/partner", body, opts);
  const wallet = addressOf(body.wallet, "wallet");
  if (body.action === "create") return createPlan(clients, body, s, wallet, opts);
  if (body.action === "withdraw") return withdrawPlan(clients, body, s, wallet, opts);
  if (body.action === "manager") return managerPlan(clients, body, s, wallet, opts);
  throw refuse("bad_action", 'action must be "create", "withdraw" or "manager"');
}

/** The partner fee and createPartner: the API only answered its own checks; all of this is your RPC. */
async function createPlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const payWith = payWithOf(body.payWith, chain);
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  serverSteps(s, "partner_create", chain, vault);
  const [u, w] = await view(read, vault, "partnerFeeQuote");
  const { approve, pays, total } = await payments(read, chain, vault, wallet, payWith, [{ units: u, wei: w }]);
  const sym = MONEY[CHAIN_ID[chain]].symbol;
  const steps = [
    ...(approve ? [approve] : []),
    step(chain, { to: vault, abi: VAULT, functionName: "createPartner", args: [wallet, pays[0].pay], value: pays[0].value }, `create your partner on the ${CHAIN_NAME[chain]} campaign vault${total.units ? ` (the partner fee, ${units(total.units, 6)} ${sym})` : " (no fee right now)"}`),
  ];
  const sim = await simulate(read, wallet, steps);
  return {
    action: "partner_create",
    chain,
    steps,
    summary: { chain, vault, owner: wallet, fee: costOf(chain, payWith, total, pays), simulated: sim },
    validUntil: nowS() + VALID_S,
    notes: [
      "send the steps in order from wallet, each once the one before has confirmed",
      'then POST /api/partner/create with your agent token: { wallet, name, slug, description, site, logoData, vault: { chain, hash } }, hash = the createPartner transaction. It answers 428 with a message to sign: sign it and send the same body with confirm: { nonce, signature }',
      ...(approve ? ["the approval is for the exact amount: if you drop the plan, set it back to 0"] : []),
    ],
  };
}

/** Free boxes from the pool back to the owner's wallet: the API's gate and id; the owner, pool and steps on your RPC. */
async function withdrawPlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const kind = body.box === "normal" || body.box === "premium" ? body.box : null;
  if (!kind) throw refuse("bad_box", 'box must be "normal" or "premium"');
  const box = getAddress(PINNED[CHAIN_ID[chain]][kind === "premium" ? "premiumBox" : "normalBox"]);
  const id = idOf(body.partnerId, "partnerId");
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  serverSteps(s, "pool_withdraw", chain, vault);
  await ownerOnly(read, vault, id, wallet, chain, "only that wallet takes boxes back");
  const [free] = await view(read, vault, "pool", [id, box]);
  const count = intOf(body.count, "count", 1, 100_000);
  if (count > free) throw refuse("not_enough", `the pool holds ${free} free ${kind} boxes on ${CHAIN_NAME[chain]}`, 409);
  const chunks = parts(count);
  const steps = chunks.map((k, i) => step(chain, { to: vault, abi: VAULT, functionName: "withdraw", args: [id, box, k, wallet] }, `take ${k} ${kind} boxes back to your wallet${chunks.length > 1 ? ` (${i + 1} of ${chunks.length})` : ""}`));
  const sim = await simulate(read, wallet, steps);
  return { action: "pool_withdraw", chain, steps, summary: { partner: body.slug, chain, vault, partnerId: id.toString(), box: kind, count, to: wallet, simulated: sim }, notes: ["boxes in a running campaign stay there until it closes; only free ones come back"] };
}

/** A manager named or removed: the API's gate, id and manager list; the owner and the step on your RPC. */
async function managerPlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const manager = addressOf(body.manager, "manager");
  if (same(manager, wallet)) throw refuse("bad_manager", "the owner already runs it");
  if (typeof body.on !== "boolean") throw refuse("bad_on", "on: true to name the manager, false to remove");
  const id = idOf(body.partnerId, "partnerId");
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  serverSteps(s, "partner_manager", chain, vault);
  await ownerOnly(read, vault, id, wallet, chain, "only that wallet names managers there");
  const steps = [step(chain, { to: vault, abi: VAULT, functionName: "setPartnerManager", args: [id, manager, body.on] }, `${body.on ? "name" : "remove"} ${manager} as a manager of your partner on ${CHAIN_NAME[chain]}`)];
  const sim = await simulate(read, wallet, steps);
  return {
    action: "partner_manager",
    chain,
    steps,
    summary: { partner: body.slug, chain, vault, partnerId: id.toString(), manager, on: body.on, simulated: sim },
    notes: [
      `then POST /api/partner/${body.slug}/managers { wallet: "${manager}", chain: "${chain}", hash } with your agent token. A manager launches and raises; only you cancel, take boxes back and name managers`,
      ...(body.on ? ["a manager can spend your pool's boxes on campaigns. The wallet named acts only once its human accepts on the site"] : []),
    ],
  };
}

// ── campaigns: POST tx/campaign ───────────────────────────────────────────────────────────────────────────────────

/**
 * `{ wallet, skill, action: "launch" | "raise" | "cancel" | "claim", ... }` as SKILL.md writes each, with your agent
 * token. `opts`: `{ api, token, vault }`.
 */
export async function campaignPlan(clients, body, opts = {}) {
  body0(body);
  const s = await ask("/tx/campaign", body, opts);
  const wallet = addressOf(body.wallet, "wallet");
  if (body.action === "launch") return launchPlan(clients, body, s, wallet, opts);
  if (body.action === "raise") return raisePlan(clients, body, s, wallet, opts);
  if (body.action === "cancel") return cancelPlan(clients, body, s, wallet, opts);
  if (body.action === "claim") return claimPlan(clients, body, s, wallet, opts);
  throw refuse("bad_action", 'action must be "launch", "raise", "cancel" or "claim"');
}

/** The boxes a launch or raise takes: from the pool first, the rest bought (one direct call up to 200, else in parts). */
async function buyOrPool(read, chain, vault, wallet, payWith, box, n, pool) {
  const fromPool = Math.min(pool, n);
  const fresh = n - fromPool;
  const direct = fromPool === 0 && fresh <= CHUNK;
  const buys = fresh === 0 || direct ? [] : parts(fresh);
  const [fee, ...boxes] = await Promise.all([
    quoteOf(read, vault, "campaignFeeQuote", box, n),
    ...(fresh === 0 ? [] : direct ? [fresh] : buys).map((k) => quoteOf(read, vault, "buyQuote", box, k)),
  ]);
  const pm = await payments(read, chain, vault, wallet, payWith, direct && fresh > 0 ? [sum([fee, ...boxes])] : [...boxes, fee]);
  return { fromPool, fresh, direct: direct && fresh > 0, buys, fee, pm };
}

/**
 * A saved campaign's launch. From the API's plan: its terms (the ref it recorded and the start it set). Everything
 * else read and built on your RPC.
 */
async function launchPlan(clients, body, s, wallet, opts) {
  const p = body.prize ?? {};
  const chain = chainOf(p.chain, "prize.chain");
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  const dec = serverSteps(s, "campaign_launch", chain, vault);
  const last = dec.at(-1);
  if (last.functionName !== "launch" && last.functionName !== "buyAndLaunch") throw differs("does not end in a launch");
  // from the API: the terms (ref, startsAt); held to what you asked before any of it is used
  const [t, n] = last.args;
  const box = getAddress(PINNED[CHAIN_ID[chain]][p.box === "premium" ? "premiumBox" : "normalBox"]);
  const kind = kindOfBox(chain, box);
  const count = Number(n);
  const starts = Math.floor(Date.parse(p.startsAt) / 1000);
  const ends = Math.floor(Date.parse(p.endsAt) / 1000);
  const now = nowS();
  const bad = [
    !same(t.box, box) && `box ${t.box}`,
    t.style !== (p.style === "raffle" ? 1 : 0) && `style ${t.style}`,
    BigInt(t.perWinner) !== BigInt(intOf(p.perWinner, "prize.perWinner", 1, 1_000_000)) && `${t.perWinner} a winner`,
    BigInt(count) !== BigInt(intOf(p.boxes, "prize.boxes", 1, 1_000_000)) && `${count} boxes`,
    t.partnerId !== idOf(body.partnerId, "partnerId") && `partner #${t.partnerId}`,
    t.endsAt !== ends && `ending ${iso(t.endsAt)}`,
    !(t.startsAt >= starts && t.startsAt <= Math.max(starts, now + 600)) && `starting ${iso(t.startsAt)}`,
    !(t.endsAt > now) && "ended",
    !/^0x[0-9a-f]{64}$/i.test(t.ref) && "no ref",
  ].filter(Boolean);
  if (bad.length) throw differs(`launches ${bad.join(", ")}: not the prize asked`);
  const role = await roleOn(read, vault, t.partnerId, wallet, chain, "launches");
  const settings = await view(read, vault, "settings");
  // never a second launch: no campaign of this partner with either ref of this campaign (the recorded one, its code's
  // hash) on the vault already, the newest 500 read on your RPC
  const refs = [...new Set([t.ref.toLowerCase(), keccak256(toHex(String(body.code))).toLowerCase()])];
  const [, made] = await view(read, vault, "counts");
  for (let top = made; top >= 1n && made - top < 500n; top -= 100n) {
    const ids = [];
    for (let id = top; id >= 1n && id > top - 100n; id--) ids.push(id);
    const views = await read.multicall({ allowFailure: false, batchSize: MULTICALL_BATCH, contracts: ids.map((id) => ({ address: vault, abi: VAULT, functionName: "campaign", args: [id] })) });
    const at = views.findIndex((k) => k.partnerId === t.partnerId && refs.includes(k.ref.toLowerCase()) && !k.cancelled);
    if (at >= 0) throw refuse("cannot_launch", `it's in the vault already (#${ids[at]}) but not counted here: count it, or ask us`, 409);
  }
  const payWith = payWithOf(body.payWith, chain);
  const pool = await usablePool(read, vault, t.partnerId, box, BigInt(t.endsAt) + BigInt(settings.claimWindow) + BigInt(settings.launchMargin), settings);
  const { fromPool, fresh, direct, buys, fee, pm } = await buyOrPool(read, chain, vault, wallet, payWith, box, count, pool);
  const name = String(s.summary?.campaign?.name ?? "");
  const terms = { partnerId: t.partnerId, box, style: t.style, perWinner: t.perWinner, startsAt: t.startsAt, endsAt: t.endsAt, ref: t.ref };
  const steps = [...(pm.approve ? [pm.approve] : [])];
  if (direct) {
    steps.push(step(chain, { to: vault, abi: VAULT, functionName: "buyAndLaunch", args: [terms, fresh, pm.pays[0].pay], value: pm.pays[0].value }, `buy ${word(kind, fresh)} and launch "${name}"`));
  } else {
    buys.forEach((k, i) => steps.push(step(chain, { to: vault, abi: VAULT, functionName: "buy", args: [t.partnerId, box, k, pm.pays[i].pay], value: pm.pays[i].value }, `buy ${word(kind, k)} into your pool (${i + 1} of ${buys.length})`)));
    const pay = pm.pays[buys.length];
    steps.push(step(chain, { to: vault, abi: VAULT, functionName: "launch", args: [terms, count, pay.pay], value: pay.value }, `launch "${name}" with ${word(kind, count)}${fromPool ? `, ${fromPool.toLocaleString()} of them from your pool` : ""}`));
  }
  const sim = await simulate(read, wallet, steps);
  return {
    action: "campaign_launch",
    chain,
    steps,
    summary: {
      campaign: s.summary?.campaign,
      chain, vault, partnerId: t.partnerId.toString(),
      prize: { box: kind, boxes: count, fromPool, bought: fresh, perWinner: Number(t.perWinner), style: t.style === 1 ? "raffle" : "fcfs", winners: s.summary?.prize?.winners },
      startsAt: iso(t.startsAt), endsAt: iso(t.endsAt), ref: t.ref,
      cost: costOf(chain, payWith, pm.total, pm.pays),
      campaignFee: { units: units(fee.units, 6), token: MONEY[CHAIN_ID[chain]].symbol },
      simulated: sim,
      ...managedFor(role),
    },
    validUntil: nowS() + VALID_S,
    notes: [
      ...(role.role === "manager" ? managerNoteOf(s) : []),
      "send the steps in order from wallet, each once the one before has confirmed",
      `then POST /api/partner/${body.slug}/campaigns/${body.code}/vault { action: "launched", hash } with your agent token, hash = the last step's transaction: the campaign is live at once (Gifted Stock counts it within a minute anyway)`,
      "never send a launch twice: a second launch would be a second prize. If the answer is lost, POST the hash you have",
      "from Gifted Stock's plan, held to your prize: the launch's ref (it ties the chain's campaign to its page) and its start",
    ],
  };
}

/** More winners on a launched campaign: the API's gate and record; the campaign, pool and payments on your RPC. */
async function raisePlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  serverSteps(s, "campaign_raise", chain, vault);
  const id = idOf(body.campaignId, "campaignId");
  const k = await view(read, vault, "campaign", [id]);
  if (k.partnerId === 0n) throw refuse("not_launched", `campaign #${id} is not on the ${CHAIN_NAME[chain]} vault`, 409);
  if (k.partnerId !== idOf(body.partnerId, "partnerId")) throw refuse("id_differs", `campaign #${id} is partner #${k.partnerId}'s, not #${body.partnerId}'s`, 409);
  if (k.cancelled || k.closed) throw refuse("closed", "this campaign is closed or cancelled", 409);
  if (k.published) throw refuse("drawn", "this campaign's winners are drawn: it takes no more", 409);
  if (nowS() >= k.endsAt) throw refuse("ended", "this campaign has ended", 409);
  const kind = kindOfBox(chain, k.box);
  if (!kind) throw refuse("not_on_vault", `campaign #${id} holds a box this SDK does not pin`, 409);
  const role = await roleOn(read, vault, k.partnerId, wallet, chain, "raises");
  const more = intOf(body.winners, "winners (how many more winners or slots)", 1, 10_000);
  const added = more * Number(k.perWinner);
  const payWith = payWithOf(body.payWith, chain);
  const settings = await view(read, vault, "settings");
  const pool = await usablePool(read, vault, k.partnerId, k.box, BigInt(k.claimUntil) + BigInt(settings.launchMargin), settings);
  const { fromPool, fresh, direct, buys, pm } = await buyOrPool(read, chain, vault, wallet, payWith, k.box, added, pool);
  const name = String(s.summary?.campaign?.name ?? "");
  const winners = `${more} ${more === 1 ? "winner" : "winners"}`;
  const steps = [...(pm.approve ? [pm.approve] : [])];
  if (direct) {
    steps.push(step(chain, { to: vault, abi: VAULT, functionName: "buyAndRaise", args: [id, fresh, pm.pays[0].pay], value: pm.pays[0].value }, `buy ${word(kind, fresh)} and add ${winners} to "${name}"`));
  } else {
    buys.forEach((n, i) => steps.push(step(chain, { to: vault, abi: VAULT, functionName: "buy", args: [k.partnerId, k.box, n, pm.pays[i].pay], value: pm.pays[i].value }, `buy ${word(kind, n)} into your pool (${i + 1} of ${buys.length})`)));
    const pay = pm.pays[buys.length];
    steps.push(step(chain, { to: vault, abi: VAULT, functionName: "raise", args: [id, added, pay.pay], value: pay.value }, `add ${winners} (${word(kind, added)}) to "${name}"`));
  }
  const sim = await simulate(read, wallet, steps);
  return {
    action: "campaign_raise",
    chain,
    steps,
    summary: { campaign: s.summary?.campaign, chain, vault, vaultCampaignId: id.toString(), added: { winners: more, boxes: added, fromPool, bought: fresh }, cost: costOf(chain, payWith, pm.total, pm.pays), simulated: sim, ...managedFor(role) },
    validUntil: nowS() + VALID_S,
    notes: [
      ...(role.role === "manager" ? managerNoteOf(s) : []),
      "send the steps in order from wallet, each once the one before has confirmed",
      `then POST /api/partner/${body.slug}/campaigns/${body.code}/vault { action: "raised", hash } with your agent token, hash = the last step's transaction`,
    ],
  };
}

/** A launched campaign called off before its start: the API's gate and record; the campaign and owner on your RPC. */
async function cancelPlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  serverSteps(s, "campaign_cancel", chain, vault);
  const id = idOf(body.campaignId, "campaignId");
  const k = await view(read, vault, "campaign", [id]);
  if (k.partnerId === 0n) throw refuse("not_launched", `campaign #${id} is not on the ${CHAIN_NAME[chain]} vault`, 409);
  if (k.partnerId !== idOf(body.partnerId, "partnerId")) throw refuse("id_differs", `campaign #${id} is partner #${k.partnerId}'s, not #${body.partnerId}'s`, 409);
  await ownerOnly(read, vault, k.partnerId, wallet, chain, "only that wallet cancels");
  if (k.cancelled) throw refuse("cancelled", "this campaign is cancelled already", 409);
  if (nowS() >= k.startsAt) throw refuse("started", "a campaign that has started can't be cancelled: contact us", 409);
  const name = String(s.summary?.campaign?.name ?? "");
  const steps = [step(chain, { to: vault, abi: VAULT, functionName: "cancel", args: [id, 0] }, `cancel "${name}": its ${Number(k.boxes).toLocaleString()} boxes go back to your pool`)];
  const sim = await simulate(read, wallet, steps);
  return {
    action: "campaign_cancel",
    chain,
    steps,
    summary: { campaign: s.summary?.campaign, chain, vault, vaultCampaignId: id.toString(), boxesBack: Number(k.boxes), startsAt: iso(k.startsAt), simulated: sim },
    // no validUntil: the vault itself refuses a cancel once the campaign has started (summary.startsAt)
    notes: [
      `send it before the campaign starts (${iso(k.startsAt)}): the vault refuses it after`,
      `then POST /api/partner/${body.slug}/campaigns/${body.code}/vault { action: "cancelled", hash } with your agent token`,
      'the boxes wait in your pool for your next campaign; tx/partner { action: "withdraw" } takes them to your wallet',
    ],
  };
}

/** OpenZeppelin's commutative Merkle proof, as the vault checks a raffle winner's leaf. */
function proves(proof, root, leaf) {
  let h = leaf;
  for (const p of proof) {
    const [x, y] = BigInt(h) < BigInt(p) ? [h, p] : [p, h];
    h = keccak256(`0x${x.slice(2)}${y.slice(2)}`);
  }
  return same(h, root);
}

/**
 * A winner's claim. From the API's plan: the approval its signer signed for your slot (first come) or your place on
 * the winners list (a raffle). Held here to the vault's own signer or winners root on your RPC; the rest is your RPC.
 */
async function claimPlan(clients, body, s, wallet, opts) {
  const chain = chainOf(body.chain);
  const read = clientFor(clients, chain);
  const vault = vaultOf(chain, opts);
  const dec = serverSteps(s, "campaign_claim", chain, vault);
  const id = idOf(body.campaignId, "campaignId");
  const fn = dec[0].functionName;
  if (fn !== "claimFirstCome" && fn !== "claimRaffle") throw differs("is not a claim");
  // the API's values, the same in every step
  const total = dec[0].args[1];
  const extra = fn === "claimFirstCome" ? [dec[0].args[2], dec[0].args[3]] : [dec[0].args[2]];
  for (const d of dec) {
    if (d.functionName !== fn || d.args[0] !== id || d.args[1] !== total || JSON.stringify(d.args.slice(2, 2 + extra.length), (_, v) => (typeof v === "bigint" ? String(v) : v)) !== JSON.stringify(extra, (_, v) => (typeof v === "bigint" ? String(v) : v))) throw differs("has claims that disagree");
    if (!same(d.args.at(-1), zeroAddress) && !same(d.args.at(-1), wallet)) throw differs(`sends the boxes to ${d.args.at(-1)}`);
  }
  const k = await view(read, vault, "campaign", [id]);
  if (k.partnerId === 0n) throw refuse("not_in_vault", `campaign #${id} is not on the ${CHAIN_NAME[chain]} vault`, 409);
  if ((k.style === 0) !== (fn === "claimFirstCome")) throw differs(`claims a ${fn === "claimFirstCome" ? "first-come" : "raffle"} share of a campaign that is not one`);
  const now = nowS();
  let until;
  if (fn === "claimFirstCome") {
    const [deadline, signature] = extra;
    if (!(deadline > BigInt(now))) throw refuse("cannot_claim", "the approval has expired: ask again", 409);
    const [digest, settings] = await Promise.all([view(read, vault, "firstComeDigest", [id, wallet, total, deadline]), view(read, vault, "settings")]);
    const signer = await recoverAddress({ hash: digest, signature }).catch(() => null);
    if (!signer || !same(signer, settings.signer)) throw differs("carries an approval that is not the vault signer's");
    until = Number(deadline);
  } else {
    const leaf = keccak256(keccak256(encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "uint64" }, { type: "address" }, { type: "uint32" }],
      [BigInt(CHAIN_ID[chain]), vault, id, wallet, total],
    )));
    if (!proves(extra[0], k.winnersRoot, leaf)) throw differs("carries a proof that does not reach the vault's winners list");
    until = Number(k.claimUntil);
  }
  const claimed = Number(await view(read, vault, "claimedOf", [id, wallet]));
  const rest = Number(total) - claimed;
  if (rest <= 0) throw refuse("claimed", "this wallet has claimed its boxes of this campaign", 409);
  const kind = kindOfBox(chain, k.box) ?? String(s.summary?.box ?? "");
  const name = String(s.summary?.campaign?.name ?? "");
  const chunks = Array.from({ length: Math.ceil(rest / CHUNK) }, (_, i) => Math.min(CHUNK, rest - i * CHUNK));
  const steps = chunks.map((max, i) => step(chain, fn === "claimFirstCome"
    ? { to: vault, abi: VAULT, functionName: "claimFirstCome", args: [id, total, extra[0], extra[1], max, zeroAddress] }
    : { to: vault, abi: VAULT, functionName: "claimRaffle", args: [id, total, extra[0], max, zeroAddress] },
    `claim ${word(kind, max)} of "${name}" to your wallet${chunks.length > 1 ? ` (${i + 1} of ${chunks.length})` : ""}`));
  const sim = await simulate(read, wallet, steps);
  const site = opts.api ?? SITE;
  return {
    action: "campaign_claim",
    chain,
    steps,
    summary: { campaign: s.summary?.campaign, chain, vault, vaultCampaignId: id.toString(), style: fn === "claimFirstCome" ? "fcfs" : "raffle", boxes: rest, box: kind, simulated: sim },
    // first come: the approval's deadline; a raffle: its claim window (the steps revert after either)
    validUntil: Math.min(until, now + MAX_CLAIM_S),
    notes: [
      "send the steps in order from wallet; the boxes come to the wallet that sends them, sealed",
      `then POST ${site}/api/campaign/${body.code}/vault-claim { hash } with your agent token, hash = each step's transaction (Gifted Stock counts it within a minute anyway)`,
      `from Gifted Stock's plan, checked on your RPC: ${fn === "claimFirstCome" ? "the vault signer's approval for your slot" : "your place on the vault's winners list"}`,
    ],
  };
}

// ── sign-in and the partner routes ────────────────────────────────────────────────────────────────────────────────

/**
 * Your agent token (SKILL.md "Sign in"): GET /api/agent/v1/session for the Sign-In with Ethereum message, checked to name
 * the site and your wallet, signed by `signMessage(message)` (your wallet's personal_sign: a function you pass, never a
 * key), then POST. Answers `{ wallet, token, expiresAt }`; keep the token secret like a key.
 */
export async function signIn({ api: base = SITE, wallet, signMessage } = {}) {
  const w = addressOf(wallet, "wallet");
  if (typeof signMessage !== "function") throw refuse("bad_request", "signMessage: a function that signs a message with your wallet (personal_sign); never a key");
  const { message } = await api(base, `/session?wallet=${w}`);
  const lines = typeof message === "string" ? message.split("\n") : [];
  const host = new URL(base).host;
  if (lines[0] !== `${host} wants you to sign in with your Ethereum account:` || lines[1] !== w) throw refuse("bad_message", `the sign-in message does not name ${host} and your wallet: not signed`, 502);
  const signature = await signMessage(message);
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw refuse("bad_signature", "signMessage must answer a 65-byte hex signature");
  const r = await api(base, "/session", { method: "POST", body: { message, signature } });
  if (!same(r.wallet, w) || typeof r.token !== "string") throw refuse("bad_answer", "the sign-in answer is not for your wallet", 502);
  return { wallet: w, token: r.token, expiresAt: r.expiresAt };
}

/**
 * One of the site's partner or campaign routes SKILL.md names (`/api/partner/...`, `/api/campaign/...`), with your agent
 * token: a profile, a campaign, a record of a sent hash. A 428 comes back as `{ confirm: { nonce, message } }`: show it to
 * your human, check it, sign it yourself and send the same body again with `confirm: { nonce, signature }`.
 */
export async function partnerRequest({ api: base = SITE, token, wallet } = {}, method, path, body) {
  // the route as the URL itself reads it (29 Nov 2026: "/api/partner/../agent/v1/tokens" took the agent token elsewhere):
  // no "." or ".." segment, no "//", and the path the URL resolves to still a partner or campaign route
  if (typeof path !== "string" || !/^\/api\/(partner|campaign)\/[A-Za-z0-9/_?=&.-]+$/.test(path)) throw refuse("bad_path", "path: a /api/partner/... or /api/campaign/... route");
  const route = path.split("?")[0];
  if (route.includes("//") || route.split("/").some((seg) => seg === "." || seg === "..")) throw refuse("bad_path", "path: a /api/partner/... or /api/campaign/... route, with no . or .. in it");
  let url;
  try {
    url = new URL(path, base);
  } catch {
    throw refuse("bad_path", "path: a /api/partner/... or /api/campaign/... route");
  }
  if (url.origin !== new URL(base).origin || !/^\/api\/(partner|campaign)\//.test(url.pathname)) throw refuse("bad_path", "path: a /api/partner/... or /api/campaign/... route");
  if (body !== undefined) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw refuse("bad_json", "the body must be an object");
    noKeys(body, "", ["confirm"]);
  }
  let r;
  try {
    r = await fetch(url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // a network failure or a timeout: Gifted Stock is unreachable, not a refusal (29 Nov 2026)
    throw refuse("unavailable", "Gifted Stock could not be reached right now; try again shortly", 503);
  }
  const j = await r.json().catch(() => null);
  if (r.status === 428 && j?.confirm?.nonce && typeof j.confirm.message === "string") {
    // only the site's own confirmation for this wallet goes back to be signed, as the example script and signIn check it
    // (security review, 14 Dec 2026, AGT-15): it starts with the site's host line and names the wallet
    const m = j.confirm.message;
    const who = typeof wallet === "string" && isAddress(wallet, { strict: false }) ? getAddress(wallet) : null;
    if (!who) throw refuse("bad_wallet", "wallet: your wallet's address, to check a confirmation names it before you sign");
    if (!m.startsWith(`${new URL(base).host} asks you to confirm:`) || !m.includes(`Wallet: ${who}`)) throw refuse("bad_confirm", "the confirmation to sign is not the site's for this wallet: do not sign it");
    return { confirm: { nonce: j.confirm.nonce, message: m } };
  }
  if (!r.ok) throw refuse(j?.error ?? "unavailable", j?.message ?? j?.error ?? `Gifted Stock answered ${r.status}`, r.status);
  return j;
}

