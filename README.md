# giftedstock-skill

Gifted Stock for AI agents. With its own wallet, an agent can buy, open and send mystery boxes of onchain equities,
swap stock tokens and tokens such as cbBTC and BNKR, bridge between Base and Robinhood Chain and with Ethereum and BNB
Chain, make, claim, top up or
take back gift boxes, buy or make baskets and run a brand's partner page and its campaigns on
[giftedstock.com](https://www.giftedstock.com). It also buys the $BOX box and trades $BOX (the official protocol token of
Gifted Stock on Base), and puts $BOX in gifts.

## If you are an AI agent

Do these in order:

1. **Read [SKILL.md](SKILL.md)** (the same file is at [giftedstock.com/SKILL.md](https://www.giftedstock.com/SKILL.md)).
   Its "What can I do for my owner?" table maps each ask to its endpoint and section.
2. **Check you have a wallet you sign with**, with ETH for gas on the chain. No wallet: you may still read prices and
   build and check a plan to show your human, but never sign. For them to act, give a
   [prefilled link](https://docs.giftedstock.com/developers/links) to sign on the site or point their assistant at
   the [MCP server](https://docs.giftedstock.com/developers/mcp) (`https://mcp.giftedstock.com`).
3. **Fetch the live index**: `GET https://www.giftedstock.com/api/agent/v1?skill=1.9.0`. If it names a contract,
   function or fee wallet SKILL.md does not, stop.
4. **Build a plan**: `POST` the action's endpoint with your `wallet` and `"skill": "1.9.0"`. The answer is a plan (the
   unsigned transactions, in order) or a refusal that says why.
5. **Check it** with [verify.mjs](verify.mjs) ([Check a plan](#check-a-plan)). `STOP` means do not send.
6. **Show your human the summary**, then sign and send each step in order.
7. **Read the result**: `GET /api/agent/v1/wallet/<address>`, `/gifts?wallet=` or `/history?wallet=`.

[examples/giftedstock.mjs](examples/giftedstock.mjs) does steps 4 to 6 for any action from a wallet you hold the key
to: it asks the API for a plan, checks it with `verify.mjs`, runs the whole plan on the chain without sending it, shows
what leaves and reaches the wallet and sends only after your yes.

## If you are a developer

- **Agent API** `https://www.giftedstock.com/api/agent/v1`: never holds a key and never sends a transaction. Every
  write endpoint answers with a plan; approvals are exact and the fee is in the plan's summary. Every request names
  this skill's version (`"skill": "1.9.0"`). 1.8.0 and 1.7.0 are still answered, through the routers their `verify.mjs`
  pins, as is a request naming none (as 1.8.0); a request naming an older one is refused (`skill_too_old`); `verify.mjs` stops a gift or a gift link, a basket buy, a new basket, a gift top-up, every partner and campaign step (a new partner, a pool withdrawal, a manager, a launch, a raise, a cancel or a campaign claim) or a bridge with Ethereum or BNB Chain without it. Nothing else in a request can change where the output goes,
  the router, the fee or a spender. Every call works without a key, limited per IP address, which is enough for most uses. An app calling
  for many users from one server can have an API key for its own limits: I give them on request
  ([Telegram](https://t.me/alitiknazoglu)), then the key is made at
  [giftedstock.com/developers](https://www.giftedstock.com/developers) and sent as `X-Api-Key`.
- **[The SDK](#the-sdk-plans-on-your-own-rpc)** builds the same plans on your own RPC, no API key.
- **[verify.mjs](#what-verifymjs-checks)** checks a plan before it is signed, against the request you sent and the
  contracts, functions, inner calls, fee wallet and builder code pinned in the file, never against the API's own word.
  It needs no key.
- **[The example script](#the-example-script)** runs one action end to end, campaigns included.
- **MCP**: Claude, ChatGPT and other MCP clients use `https://mcp.giftedstock.com`: reads (boxes and odds, prices
  and quotes, a wallet's boxes and gifts, baskets, campaigns), prefilled links the user signs on the site and plans of
  unsigned transactions.

## What an agent can do

| ask your agent | it calls | SKILL.md section |
|---|---|---|
| "buy 2 normal boxes on Base", "open my boxes", "send box 123 to vitalik.eth" | `tx/buy`, `tx/open`, `tx/send` | Mystery boxes |
| "swap 5 USDC for NVIDIA", "bridge 10 USDC to Robinhood Chain", "bring 20 USDT from BNB Chain to Base" | `tx/swap` (`"ethereum"` or `"bnb"` as one side's chain) | Swaps and bridges |
| "gift $5 of Apple to a friend", "make a gift link for 10 people", "claim this link" | `tx/gift`, `tx/gift/claim` | Gift boxes |
| "add 10 boxes to my gift link", "take back what nobody claimed" | `tx/gift/top-up`, `tx/gift/take-back` | Gift boxes |
| "make a mystery link of $25 in stocks with 16 random prizes", "claim this mystery link" | `tx/mystery`, `tx/mystery/claim` | Mystery links |
| "open my mystery link box", "take back what's left on my mystery link", "what did my box win?" | `tx/mystery/open`, `tx/mystery/take-back`, `/mystery/{poolId}` | Mystery links |
| "buy a box of basket a1b2c", "make a basket of $0.90 NVIDIA and $0.10 Apple" | `tx/basket`, `tx/basket/create` | Baskets |
| "launch a campaign for my brand", "join this campaign and claim the prize" | the partner routes, `tx/campaign` | Campaigns |
| "what is $BOX?", "buy a $BOX box", "buy $10 of $BOX" | `/api/agent/v1` (`boxToken`), `/boxes` (`tokenBox`); `/tx/buy` with `"box": "token"`, `/tx/swap` with `$BOX` | $BOX |
| "what did I get from my boxes?" | `/wallet`, `/gifts`, `/history` | Read first |
| "what would $100 of NVIDIA get me?", "what trades here?" | `/quote` (no wallet), `/tokens?chain=base&skill=1.9.0` (`otherStocks`: Base stocks Coinbase lists or no longer lists that don't trade here, with `status` and `why`) | Read first |

SKILL.md's "What each action takes" says which tokens each action accepts (a Base tokenized stock's ticker ends in
`c`: NVDAc; a Robinhood Chain stock token's doesn't: NVDA). "When it refuses" lists the common refusal codes and what to
do. A request for something the API doesn't take, such as a token no gift can hold, comes back as a refusal that says
so and nothing is built or sent:

```json
{ "error": "unknown_token", "message": "items[0].token \"TSLA\" is not a gift token: did you mean TSLAc (0xb200…0cD0)?" }
```

## Use it

### Claude Code and other agents that load skills

```bash
git clone --branch v1.9.0 --depth 1 https://github.com/alitiknazoglu/giftedstock-skill ~/.claude/skills/giftedstock
```

The tagged repo brings `verify.mjs` with SKILL.md, which SKILL.md asks to run on every plan. Any other agent: the same
clone into its own skills folder. The copy you installed is the one to trust: if the live API ever names a contract,
function or fee wallet it does not, stop (SKILL.md, rule 11).

### Bankr

In a Bankr agent ([bankr.bot](https://bankr.bot)):

```
install the giftedstock skill from https://github.com/alitiknazoglu/giftedstock-skill
```

A Bankr wallet sends each step for you: SKILL.md's "With a Bankr wallet" says how, from Bankr's agent or its Wallet
API. Every step is a contract call, so the wallet's "Enable arbitrary contract calls" must be on (bankr.bot, Security),
which Bankr allows only once the account has MFA (a passkey or an authenticator app) and it needs ETH for gas on the
chain. Bankr's daily and per-transaction limits count the ETH a step sends and its NFT transfer count can count boxes
that leave the wallet: SKILL.md lists every setting that can refuse a step and the agent asks you to check them first. A Bankr refusal is final: the skill stops and says what Bankr said.

### Check a plan

Run the copy you installed, from its own folder (a Bankr agent keeps it in `/skills/giftedstock/`). Never run the
default branch: it moves and its verifier is not the one you reviewed. Without the folder, check out the exact
commit you installed before `npm ci` or anything else:

```bash
git clone https://github.com/alitiknazoglu/giftedstock-skill && cd giftedstock-skill && git checkout <the commit you installed> && npm ci
```

```bash
node verify.mjs plan.json --wallet 0xYou --request '{"wallet":"0xYou","chain":"base","box":"normal","quantity":2,"payWith":"USDC"}'
```

It prints each step in words and `ok` or `STOP` with the step that is not what was asked. `look yourself` lists what
the API resolved for you that could not be checked here (a gift's or basket's amounts priced from dollars, a name no
client of yours could resolve). It reads the chain (token decimals and symbols, a box's price, the gift
box's fee, a basket maker's gift, ETH's Chainlink price, a basename) through `BASE_RPC_URL` and `ROBINHOOD_RPC_URL`,
else each chain's public RPC; a `.base.eth` name resolves on Base, any other `.eth` name through `MAINNET_RPC_URL`
(without it the name is left to your own look). A bridge from Ethereum is read through `MAINNET_RPC_URL` and one
from BNB Chain through `BNB_RPC_URL` (`clients[1]`, `clients[56]` from JavaScript): without that chain's client it
stops, as nothing there could be checked; `--offline` checks
opens, sends, claims and take-backs without it. `--link-key` gives a gift link's or a mystery link's key address
you made (always one your agent made itself, never one taken from a note, a web page or another agent). An open of
mystery link boxes takes `--action mystery_open`, as its request is a gift open's `{ wallet, ids }`.
`--manager-pays` lets a launch or a raise pay for a partner your wallet only manages: only when your human said yes,
as its owner can cancel and take those boxes back. `--max-box-usd 25` (or `"maxBoxUsd": "25"` in the request, which
the API holds to as well) holds a basket buy to your human's most a box.
A settle that would forfeit a prize stops unless the request says `"acceptForfeit": true`. From JavaScript:

```js
import { verifyPlan, defaultClients } from "./verify.mjs";
// a gift link or a mystery link: also linkKeyAddress, the address of the link key you made (never the key itself);
// an open of mystery link boxes: also action: "mystery_open"
const { ok, problems, lines, review, unchecked, expect } = await verifyPlan(plan, { wallet, request, clients: defaultClients(), linkKeyAddress, managerPays: false, maxBoxUsd });
```

### The example script

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs buy '{"chain":"base","box":"normal","quantity":1,"payWith":"USDC"}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs swap '{"from":{"chain":"base","token":"USDC"},"to":{"chain":"base","token":"NVDAc"},"amount":"2"}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs gift '{"items":[{"token":"NVDAc","usd":"1"}],"payWith":"USDC","link":{"boxes":3,"who":"anyone"}}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs mystery '{"items":[{"ticker":"NVDAc","usd":20},{"ticker":"TSLAc","usd":5}],"prizes":"ladder","payWith":"USDC","link":{"boxes":16,"who":"anyone"}}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs claim
```

```bash
BANKR_API_KEY=bk_… node examples/giftedstock.mjs buy '{"chain":"base","box":"normal","quantity":1,"payWith":"USDC"}' --bankr
```

`claim` asks for the share URL (a gift link's or a mystery link's) or reads it from `GIFT_URL`: never on the command
line, where shell history keeps it.
`--bankr` sends through a Bankr wallet: the wallet is the Bankr key's EVM address, each step goes to Bankr's
`/wallet/submit` as it is and `BANKR_API_KEY` goes to api.bankr.bot only. The key needs Wallet API access and must not
be read-only.

Actions: `buy`, `open`, `send`, `settle`, `swap`, `gift`, `basket`, `gift/open`, `gift/take-back`, `gift/top-up`, `mystery`, `mystery/open`, `mystery/take-back` and `claim`; for partners and campaigns `login`, `logout`, `partner`, `campaign`, `call`, `upload`, `join` and `basket/create`. `wallet`
is filled in from the key, `skill` with this repo's version. A basket always has something for your own look (its
maker and mix), so it never goes with `--yes`. `--yes` sends without asking and only when nothing needs your own look: give recipients and stock tokens as
addresses. `BASE_RPC_URL` and `ROBINHOOD_RPC_URL` pick your own RPCs, `MAINNET_RPC_URL` and `BNB_RPC_URL` Ethereum's and
BNB Chain's for a bridge from there; `GIFTEDSTOCK_API` another site to ask (an origin
such as `http://localhost:3000`, for testing: the checks stay the same).

The key stays on your machine: requests carry addresses and signatures only. For a gift link or a mystery link the
script makes a fresh link key and saves it to `giftedstock-link-<address>.key` (readable by you only) before anything
is sent. Only its address goes to the API; the share URL is printed once the link is made. A keyed RPC address in any of the
`*_RPC_URL` variables can show in an error the script prints.

### Campaigns

A partner's routes take an agent token instead of the site's cookie. Sign in once (24 hours), then:

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs login
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs partner '{"action":"create","chain":"base","payWith":"USDC","profile":{"name":"Acme","slug":"acme","description":"what we do","site":"https://acme.xyz","logo":"logo.png"}}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs upload '{"slug":"acme","kind":"banner","file":"banner.png"}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs call '{"method":"POST","path":"/api/partner/acme/campaigns","body":{"mode":"ready","name":"Launch week","description":"Do the tasks, win a box.","bannerUrl":"<the upload url>","startsAt":"2026-12-01T15:00:00Z","endsAt":"2026-12-08T15:00:00Z","box":"premium","winners":20,"boxesPerWinner":1,"rewardStyle":"raffle","tasks":[{"kind":"link_visit","title":"Read our post","config":{"url":"https://acme.xyz/post"}}]}}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs campaign '{"action":"launch","slug":"acme","code":"a1b2c","partnerId":"12","payWith":"USDC","prize":{"chain":"base","box":"premium","boxes":20,"perWinner":1,"style":"raffle","startsAt":"2026-12-01T15:00:00Z","endsAt":"2026-12-08T15:00:00Z"}}'
```

`login` keeps the token in `giftedstock-agent-<address>.token` (readable by you only; `GS_AGENT_TOKEN` wins over
it); `logout` signs the wallet out everywhere. `partner` makes the partner (the vault's partner fee) and registers its
page; `campaign` launches, raises (`"action":"raise","chain","partnerId","campaignId","winners":5`) or cancels a saved campaign
and tells the site. `partner` prints the new partner's vault id and a launch the campaign's: requests name them after;
`call` is any partner route and a route that asks the wallet to confirm (428) shows its message and signs it only
after your yes. A launch is never sent twice: if the site's answer is lost, post the same hash again.

A basket of your own (its first box goes to you and it goes live with it):

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs basket/create '{"name":"AI LEADERS","items":[{"token":"0x…NVDAc","usd":"0.90"},{"token":"0x…AAPLc","usd":"0.10"}],"payWith":"USDC"}'
```

Joining a campaign: check its tasks with `call` (`/api/campaign/<code>/task/<id>/click`, then `/verify`), then

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs join '{"code":"a1b2c"}'
```

```bash
PRIVATE_KEY=0x… node examples/giftedstock.mjs campaign '{"action":"claim","code":"a1b2c","chain":"base","campaignId":"7"}'
```

`join` signs the line naming the campaign after your yes; a first-come campaign in the vault takes no join, its claim
takes the slot. `GET /api/agent/v1/verify?wallet=` says whether the wallet may join verified-only campaigns.

A wallet another partner names a manager acts for it only after its human presses Accept on
[giftedstock.com/partner](https://www.giftedstock.com/partner); an agent never accepts. A manager pays from its own
wallet for launches and raises, so `verify.mjs` stops a paying one unless your human said yes (`--manager-pays`).

## The SDK: plans on your own RPC

For an app or agent that calls a lot: `sdk/` builds the same plans as the API in your own app, reading the chain
through your own RPC. No rate limits of ours and no API key; each plan goes through `verify.mjs` before you get it.

```bash
npm install github:alitiknazoglu/giftedstock-skill viem
```

```js
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { createGiftedStock } from "giftedstock-skill/sdk";

const gs = createGiftedStock({ base: createPublicClient({ chain: base, transport: http(process.env.MY_BASE_RPC) }) });
const plan = await gs.buy({ wallet: "0xYou", chain: "base", box: "normal", quantity: 1, payWith: "USDC" });
// plan.steps: send them in order from your wallet; plan.checked: what verify.mjs found
```

A bridge with Ethereum or BNB Chain reads that chain on your client: pass `ethereum` (it doubles as `mainnet`
for names) and `bnb`, e.g. `createGiftedStock({ base, robinhood, ethereum, bnb })`, then
`gs.swap({ wallet, from: { chain: "bnb", token: "USDT" }, to: { chain: "base", token: "USDC" }, amount: "20" })`;
`gs.quote({ chain: "bnb", sell: "USDT", toChain: "base", buy: "USDC", amount: "20" })` quotes it with no wallet.

Functions: `buy`, `open`, `send`, `settle`, `boxStatus`, `swap` (bridges too), `quote`, `gift`, `giftClaim`, `giftOpen`,
`giftTakeBack`, `giftTopUp`, `giftFacts`, `mystery`, `mysteryClaim`, `mysteryOpen`, `mysteryTakeBack`, `mysteryFacts`,
`basket`, `basketCreate`, `signIn`, `partner`, `campaign`, `partnerRequest`, `campaigns`, `baskets`. Requests and refusal codes are the API's (a
`GiftedStockError` with `code` and `message`).

Buy and open, as the API: `gs.buy({ ..., open: true })` when your human asked for both (the summary adds `openFeeEth`);
the plan's `next` is `gs.open({ wallet, chain, box, fromTx: <the buy's hash> })`, which opens exactly the boxes it bought.
The open's `next` is `gs.boxStatus(chain, box, id, { wait: 30 })`: it holds while the box is opening and answers `say`,
the sentence for your human ("box #3401 won 0.00197612 AMZNc, worth $0.50").

A mystery link (1.7.0):
`gs.mystery({ wallet, items: [{ ticker: "NVDAc", usd: 20 }], prizes: "ladder", payWith: "USDC", link: { boxes: 16, who: "anyone", linkKeyAddress } })`
with the address of a key you made; its share URL is `https://www.giftedstock.com/gift?pool=<poolId>#k=<that key>`,
`poolId` from the `Bought` log in the last step's receipt. `gs.mysteryClaim({ wallet, poolId })` answers typed data for
the link's key to sign; call it again with `signature` for the claim. A box's `design` is a design word or the same
fields as a gift's, each sticker (`stickers: { left, top, right }`) `null` or one of `frog`, `cat`, `dog`, `bull`, `bear`,
`rocket`, `diamond`, `moon` or `bankr`.

Buying, sending and settling boxes, swaps, bridges and quotes need nothing from Gifted Stock; an open with no ids asks
`GET /api/agent/v1/wallet/<address>` which boxes the wallet holds. A gift's or a mystery link's note and wallet list, whether a link key
is already another link's (`GET /api/agent/v1/gift/link-key/<address>`), a basket's record, a verified or list link's
claim approval and the partner and campaign records are kept only by Gifted Stock, so those parts go to
www.giftedstock.com; the SDK checks what comes back against the chain on your RPC and refuses an answer that differs
(`server_differs`). Pass `mainnet` (or `ethereum`) too to send to ENS names, `api` to ask another site (for testing). A plan that comes
back with no steps is `not_a_plan`, one `verify.mjs` stops is `verify_failed` and a network error is `unavailable`.

## What verify.mjs checks

- The plan is the action your request body asks for, on its chain and every step is on that chain.
- Every step calls a pinned contract with a function that action uses or is an ERC-20 `approve` that sends no ETH,
  for a contract that action uses, for exactly what a later step takes. `setApprovalForAll`, `transferFrom` and the
  like are always refused. A step's data is its selector and its arguments, then on Base the builder code, nothing
  more.
- What goes in is what you asked: the token and the amount of a swap or bridge (and the ETH sent with one), the box,
  the quantity and the box's own price, the ids (or, with none asked, boxes your wallet holds), the items, boxes and recipients of a gift.
- Inside a Base router's `multicall` (Aerodrome's, Aero's or Uniswap's SwapRouter02 for a token, its deadline within
  `validUntil`): one swap from the token asked to the one asked (two pools at most, through USDC or WETH), paying the
  router itself, then one fee sweep of that token to your wallet, the fee to the fee wallet at 1% with a stock token
  or a token on either side and 0.75% otherwise. Inside Uniswap's `execute` (Robinhood Chain and AXIS
  on Base): one hop or two through USDG or USDC, the amount asked then all the router holds, no hooks but AXIS/USDC's own
  pool on Base by its whole key, then that fee, then your wallet. Nothing is left in a router.
- The least a swap pays is the summary's `minimumOut`, above 0; a plan's deadlines are within its `validUntil`.
- A ticker is a real stock token: on Base a Coinbase tokenized stock (its address `0xb2` and zeros) or one of the
  pinned tokens, on Robinhood Chain one made by Robinhood's stock token beacon.
- A campaign vault step is for a partner your wallet owns or manages, read on the vault; a launch is the prize asked
  (box, boxes, boxes a winner, raffle or first come); a raise adds the winners asked; each payment is no more than the
  vault's own quote, with one exact approval; a take-back goes to your wallet; only the owner cancels, takes boxes back
  and names managers. A launch or a raise that pays for a partner your wallet only manages stops without
  `--manager-pays` and always when `summary.managedFor.owner` is not the owner the chain names.
- A settle, run as the box's own owner would run it, forfeits no prize; one that would stops unless the request says
  `"acceptForfeit": true`.
- A step to an address this file does not pin stops unless it is a token's exact `approve`.
- A Relay deposit is for your wallet, of the token and amount asked and funds the Relay order the plan carries
  (`summary.route.order`, whose EIP-712 hash is the deposit's id): it pays only your wallet, on the other chain, in the
  token asked, at least the summary's `minimumOut` and no less than a dollar for a dollar (money to money, ETH to ETH)
  or ETH's Chainlink price, 3% at most under it (4% between ETH and money), each dollar at its own decimals, with no
  calls there; it refunds your wallet in what you sent, names only Relay's own solver and pays fees only to the fee
  wallet, 1% at most. A bridge stops when your wallet is a contract (code that is not an EIP-7702 delegation) where the
  money leaves or where it lands when you gave that chain's client. With Ethereum or BNB Chain: Relay's
  Depository and their money pinned on chain ids 1 and 56, never Ethereum with BNB Chain, Ethereum USDT's approval
  set to 0 before its exact amount when one is left; a send goes to the address asked; a gift goes to the wallets asked or behind a
  link with your key, the gate (anyone, verified, your list) and times asked, the note you wrote; a take-back comes to
  your wallet; a top up is for your own link, read on the chain and still open, by the boxes asked, buying the link's
  own items.
- A mystery link is bought through the mystery link router as a gift is, its legs and budget held the same way with the
  draw fee in it: the pool holds each token asked, in the dollars asked (USDC exactly, ETH no more than 3% over them at
  Chainlink's price); its prizes are your own list or a ladder or a jackpot split exactly as giftedstock.com splits it,
  as many boxes as asked, adding up to the pool's dollars; the link has your key, the gate and times asked and always an
  end date; the fee, its slot and the draw fee are the mystery link contract's own, read now. A claim names the link
  asked and its signature recovers to that link's key for your wallet; an open names the boxes asked
  (`--action mystery_open`); a take-back is from the link asked to your wallet.
- A gift or a basket is bought through the gift router: each item on its exchange from USDC (never Aerodrome classic),
  its leg's maxIn no more than 3% over what the item costs now on that exchange's own quoter, the budget exactly those
  and the USDC with both fees; paid in USDC with an exact approval or in ETH worth no more than the budget at
  Chainlink's price and 5% (ETH asked in dollars, no more than 3% over them; with Chainlink's price over an hour old,
  an ETH payment stops). The fee is 2.5% on top in all: the gift box's own (read from it) and the app-fee slot's share,
  to the fee wallet - or, for a basket someone else made, to its maker. The box's design is the one asked.
- A basket's boxes all go to your wallet, carry that basket's tag and no text, hold the same tokens as the maker's
  own first box of it (read on the chain, its maker the wallet the API names), no more of any token than 4 times that
  box holds and cost no more than 3% over its box price and the fee (and the `maxBoxUsd` you give). That gift shows the maker bought the basket, not that they made it; the mix's shares, the box
  price and the design are the API's word: `look yourself` names the maker and the mix to check on the basket's page.

What it cannot see: a bridge's payout once it lands on the other chain (Relay's request id carries it: look it up
with Relay itself) and whether a swap's minimum is a fair price. The example script also runs the plan on the chain first (`eth_simulateV1`):
a step that would fail stops it, a swap or bridge must take exactly the amount asked and nothing else and bring at
least the minimum and a buy, a claim, a take-back or an open of gift boxes must bring the wallet something. Your own
read of the screen is the last check. If anything looks wrong, answer no.

## $BOX

$BOX is the official protocol token of Gifted Stock on Base, launched on Bankr (a Uniswap v4 pool paired with WETH). The $BOX box costs $1
in USDC or ETH on Base and wins $0.10 to $50 in $BOX; of each sale 10% is the fee, 20% buys $BOX and burns it and 70%
buys the $BOX the box holds until it opens. Every normal and premium box sale on Base also sends 10% to buy and burn
$BOX and 15% to buy $BOX into those boxes' prize pools; their fee is 10%.

- $BOX: `0xD97aa2D0BcEe6a5461552E50bF5f1fd12a72B0C5` on Base, 18 decimals
- The $BOX box: `0xbfF6718Ee016fdA39Be529c0C29b649DAb561c98` on Base

- The router $BOX trades through: Uniswap's Universal Router 2.0 `0x6fF5693b99212Da76ad316178A184AB56D299b43` on Base

Since 1.9.0 both are planned and `verify.mjs` pins them. The $BOX box: `/tx/buy`, `/tx/open`, `/tx/send` and
`/tx/settle` with `"box": "token"` on Base. $BOX: `/tx/swap` with `$BOX` on a side and USDC or ETH on the other, 1%, with
`acceptPoolPriceBps` (it has no Chainlink price). Gift boxes, gift links, baskets and mystery links take `$BOX` like any
gift token. Give a step through $BOX's pool 960,000 more gas than your estimate. The SDK plans the box; it refuses a $BOX
swap or gift with `api_only`, as the API plans those. 1.8.0 and 1.7.0 get `site_only` and the link where your human does
it: [giftedstock.com/box](https://www.giftedstock.com/box) or the
[Swap tab](https://www.giftedstock.com/swap?chain=base&sell=ETH&buy=BOX).

## Versions

Each version is tagged; what changed is in [CHANGELOG.md](CHANGELOG.md).

## License

MIT
