# Changelog

## Unreleased - 2026-12-14 (security review)

- **A Base swap's minimum is checked.** `verify.mjs` holds a swap with a tokenized stock the boxes price (or ETH against
  USDC) to Chainlink: its minimum may be at most 10% under Chainlink's price after the fee, or the plan is refused. A
  swap with no Chainlink price (a coin, or a stock the boxes don't price) must trade only through pools on Gifted Stock's
  gift router lists. Needs your Base client; without one the minimum stays unchecked, as before.
- **The example script** gives a $BOX step 960,000 more gas (the Bankr pool's own work), floors the tip on Base at
  0.01 gwei, prints each hash as it is sent and says a step "may have been sent" when its receipt wait breaks off.
- **An `api` task needs `link`**, where people try your app: the task's Open goes there first, then Verify. A campaign
  with an `api` task and no `link` is refused ("task N: link required").
- **The SDK's `partnerRequest`** takes `wallet` and hands back a confirmation only when it is the site's and names that
  wallet.
- **An earn campaign's read** (`GET /api/campaign/<code>`) lists its newest 50 claims, with `claimsTotal`.
- **A stock with no Chainlink feed** is planned only through pools on Gifted Stock's list, the ones `verify.mjs` checks.
  One whose pool is not on it (QUBTc today: one pool with about $100 in it) answers `pool_not_listed` (409) up front,
  before any `confirm_pool_price`, in the API and the SDK. It used to plan, ask your human about the price, and then be
  stopped by `verify.mjs`.
- **The $BOX box's refusals in words**: `StaleRef`, `SwapShort` and `MintStopped` answer what is happening and what to
  do, the error's name kept in brackets (`would_revert`). A $BOX buy paid in USDC is tried with its approval before it is
  handed over, so these come back as words there too. Refusals and steps say "$BOX box", never "token box".
- **The SDK caught up with the API's 1.9.0 note**: `buy` takes `open: true` and answers `next`; `open` takes `fromTx`;
  `boxStatus(chain, box, id, { wait })` holds while a box is opening and answers `say`. A $BOX buy paid in USDC is tried
  before it is handed over, as the API's.
- **The SDK's mystery link facts** value `prizesUsd` (and a drawn box's worth) by what the link holds at today's prices,
  as the API since its review, never the dollar figures its maker named.
- **Lists of live campaigns and baskets**: `GET /api/agent/v1/campaigns` (`?status=all`) and `GET /api/agent/v1/baskets`
  (`?sort=best|trending|latest&contains=NVDAc`), each with the code the next call takes; the SDK's `campaigns()` and
  `baskets()` read them.
- **The wallet read**: `?skill=1.9.0` everywhere the SKILL shows it (without it the $BOX boxes are left out, and `note` now
  says so); ETH and tokens such as cbBTC carry `usd`.
- **Price questions carry their figure**: `confirm_pool_price` answers `acceptPoolPriceBps` and `confirm_price`
  `acceptPriceBps` beside the words, and the percent reads exactly ("0.05%", not "0.1%" for 5 basis points).
- **The open fee**: a buy with `open: true` says `openFeeEth` (the fee, as `GET /boxes` shows it) and `openFeeSentEth`
  (what the open step sends; the box sends back what is over); an open plan adds `openFeeEth`. `GET /boxes` `tokenBox`
  has `openFeeEth`.
- **$BOX box history lines** carry `read`, as the other boxes' do.
- **`verify.mjs`** prints its lines in step order, and a swap through a pool off the lists stops in plain words.
- **Corrections in the SKILL**: `{box}` takes `token`; a stock with no Chainlink feed trades against USDC only;
  `maxBoxUsd` is the price before the 2.5% fee; liquidity can be `unknown`; a campaign's `status` and both vault
  deadlines (`claimsUntil` first come, `claimUntil` a raffle's winners); `GET /basket/{code}` in Read first.

## 1.9.0 note - 2026-12-12

- **Buy, open and the prize in fewer asks.** Buy and open plans answer `next`, the call to make once their steps are
  mined. `POST /tx/buy` takes `"open": true` when your human asked to buy and open (the summary adds `openFeeEth`); its
  `next` is `POST /tx/open` with `fromTx`, the buy's hash, which opens exactly the boxes it bought. An open's `next` is
  `GET /box/{chain}/{box}/{id}?wait=30`, which holds until the box is paid and answers `say`: "box #3401 won 0.00197612
  AMZNc, worth $0.50". Nothing in `verify.mjs` changed; every version still answered gets this.

## 1.9.0 - 2026-12-12

- **The site's routers.** Gifts, gift link top ups and baskets go through gift router v3
  (`0xDa460Ede0249f7310a3a45E85f1B9D390c92e92E`) and mystery links through the mystery gift router v2
  (`0x89Afdd6b55c5929d790DC6Cb4f167307af415B28`), the routers giftedstock.com pays through since 11 Dec 2026. Each takes
  the same calls as the router before it, so a plan's steps, fields and checks are unchanged; only these two addresses are.
- **$BOX through the API.** The $BOX box is bought, opened, sent and settled like the other boxes with `"box": "token"`
  on Base. $BOX trades for USDC or ETH on Base through `POST /tx/swap`, 1%, as the Swap tab trades it: Uniswap's
  Universal Router 2.0 (`0x6fF5693b99212Da76ad316178A184AB56D299b43`) through Permit2, USDC through the USDC/WETH 0.05%
  pool, then $BOX's own Bankr pool. It has no Chainlink price, so a plan needs `acceptPoolPriceBps`. Gift boxes, gift
  links, baskets and mystery links take `$BOX` like any gift token. Give a step through $BOX's pool 960,000 more gas than
  your estimate: Bankr's pool may do its own work inside the swap.
- **`verify.mjs` 1.9.0** pins the two routers, the $BOX box (`tokenBox`), the $BOX router (`boxSwapRouter`) and $BOX itself,
  and checks a $BOX swap's four router commands: Permit2 takes exactly the amount asked, the v4 hop is $BOX's pool only,
  the 1% fee goes to the fee wallet and the rest comes to you with the minimum. A $BOX swap through any other router or
  pool is refused. No other check changed.
- **The SDK** plans the $BOX box. A $BOX swap and $BOX in gifts are refused with `api_only`: the API plans them.
- **Send `"skill": "1.9.0"`.** 1.8.0 and 1.7.0 are still answered, through gift router v2 (`0x60C5…c439`) and the first
  mystery gift router (`0xDfA0…7D66`) their `verify.mjs` pins, so an agent or app on them keeps working. A request naming
  no version is answered as 1.8.0. 1.8.0 and 1.7.0 still get `site_only` for $BOX and the $BOX box, with the link. 1.6.0
  and older are refused with `skill_too_old`.

## 1.8.0 - 2026-12-11

- **$BOX and the $BOX box.** $BOX is the official protocol token of Gifted Stock on Base, launched on Bankr (a Uniswap v4 pool paired with
  WETH). The $BOX box costs $1 in USDC or ETH on Base and wins $0.10 to $50 in $BOX at its live price: of each sale 15%
  is the fee, 15% buys $BOX and burns it and 70% buys the $BOX the box holds until it opens. From the day after launch,
  every normal and premium box sale on Base also sends 5% to buy and burn $BOX and 15% to buy $BOX into those boxes'
  prize pools; their fee drops to 15%.
- **Read, never planned.** `GET /api/agent/v1` answers `boxToken` (the token, the box, the share of each normal and
  premium box sale and the links), `GET /boxes` answers `tokenBox` (the box's odds, $BOX's live price, the $BOX burned
  and its prize pool) and `GET /tokens?chain=base` lists $BOX apart as `boxToken`. A request naming $BOX (a swap, a
  quote, a gift, a basket or a mystery link) or `"box": "token"` is refused with the new code `site_only` and the
  giftedstock.com link where your human does it; so is a buy of a basket or a top up of a gift link holding $BOX.
- **SDK.** The same `site_only` refusals; `sdk/data/swap.mjs` names `BOX_TOKEN`, `TOKEN_BOX` and `BOX_LINKS`.
- **`verify.mjs` 1.8.0**: nothing new is pinned and no check changed.
- **Send `"skill": "1.8.0"`.** A request with no version is answered as 1.8.0; 1.7.0, whose plans are the same, is
  answered too for now; 1.6.0 and older are refused with `skill_too_old`.

## 1.7.0 - 2026-12-04

- **Mystery links.** One pool of tokens behind one link, split into prizes of different sizes: each wallet that claims
  gets one box and its prize is drawn from a drand round as it opens, then sent to it. `POST /api/agent/v1/tx/mystery`
  makes one: `items` what the whole pool holds, in dollars (`[{ "ticker": "NVDAc", "usd": 20 }]`), `prizes` `"ladder"`,
  `"jackpot"` or your own `[{ "usd": 10, "count": 1 }, ...]` adding up to the pool and to `link.boxes` (1 to 100,000),
  `link` as a gift link's (`who`, `list`, `opensAt`, `closesAt`, `linkKeyAddress`) with an end date always (left out, 7
  days; `null` or 0 is `bad_time`). The fee is 2.5% on top as a gift's plus a draw fee in USDC for each box and each
  token, both to the fee wallet (`summary.fee.drawFee`). Its share URL is
  `https://www.giftedstock.com/gift?pool=<poolId>#k=<link key>`, `poolId` from the router's `Bought` log.
  `POST tx/mystery/claim` answers typed data for the link's key, then the claim (`claimAndOpen`: the box opens as it is
  claimed); `tx/mystery/open`, `tx/mystery/take-back` and `GET /mystery/{poolId}` (`?claimer=` a wallet) do the rest.
- **SDK.** `mystery`, `mysteryClaim`, `mysteryOpen`, `mysteryTakeBack` and `mysteryFacts` (`sdk/mystery.mjs`) build the
  same plans on your RPC with the API's request fields and refusal codes. A note, a list link's wallets, whether a link
  key is another link's (`GET /api/agent/v1/gift/link-key/<address>`, gift links and mystery links both now) and a
  verified or list link's claim stay with Gifted Stock.
- **`verify.mjs` 1.7.0** pins the mystery link contract (`mysteryGift`) and its router (`mysteryGiftRouter`) on Base and
  checks `mystery_link_create` (with `--link-key`): the pool's tokens in the dollars asked, the prizes asked or the
  ladder or jackpot giftedstock.com splits, the boxes, your key, who may claim and when, the fee, its slot and the draw
  fee read from the contract and each leg as a gift's. `mystery_claim` recovers the link key's signature for your
  wallet, `mystery_take_back` pays your wallet only and `mystery_open` holds the boxes asked: name it with
  `--action mystery_open`, as its request is a gift open's. For gift links and mystery links alike, a link whose key is
  your wallet stops, and a link asked with no `closesAt` must end 7 days from the plan (an hour either side), as
  giftedstock.com sets it.
- **Example script.** `mystery` (its link key made and saved as a gift link's), `mystery/open` and `mystery/take-back`;
  `claim` takes a mystery link's share URL too.
- **Sticker 9, `bankr`.** The SDK's box designs take `"bankr"` as a sticker (byte 9 in the design word), on the chain
  since 4 Dec 2026 on both gift boxes and mystery links. A mystery link's design is held to the stickers the mystery link
  contract draws (`maxSticker`).
- **Send `"skill": "1.7.0"`.** Only 1.7.0 is served: 1.6.0 and older are refused with `skill_too_old`; a request with no
  version is answered as 1.7.0.

## 1.6.0 - 2026-12-01

- **Bridges with Ethereum and BNB Chain.** `POST /api/agent/v1/tx/swap` takes `"ethereum"` (ETH, USDC, USDT) or `"bnb"`
  (BNB Chain: USDT, 18 decimals there) as one side's chain, with Base (USDC, ETH) or Robinhood Chain (USDG, ETH) on the
  other, both ways - never Ethereum with BNB Chain (`not_bridgeable`), no swap on either (`bridge_only`). Every step is
  on the chain the money leaves and its network fee is your wallet's own there: ETH on Ethereum, BNB on BNB Chain
  (`summary.networkFee`). From Ethereum the least is $10 (`too_small`). On Ethereum a USDT approval comes as two steps
  when one is left: `approve(0)`, then the exact amount, as that token refuses a new amount over one that isn't 0. The
  same checks as every bridge: Relay's quote held to a dollar for a dollar or ETH's Chainlink price, 3% at most under it
  (4% with ETH), our 1% fee, a regular wallet only (its code read on both chains).
- **Reads.** `GET /tokens?chain=ethereum|bnb&skill=1.6.0` lists the money that bridges there; `GET /quote` takes
  `toChain` to quote a bridge with no wallet (`?chain=bnb&sell=USDT&toChain=base&buy=USDC&amount=20&skill=1.6.0`). The
  index (`GET /api/agent/v1?skill=1.6.0`) names both chains, Relay's Depository on each and its functions.
- **Send `"skill": "1.6.0"`.** Older skill versions are no longer served: a request naming one (1.0.0 to 1.5.2) is
  refused with `skill_too_old` (install 1.6.0); a request with no version is answered as 1.6.0. The old gift router,
  gifts paid with tokens held and every earlier version's contract list are gone from the API.
- **`verify.mjs` 1.6.0** pins chain ids 1 and 56 (Relay's Depository; USDC and USDT on Ethereum, USDT on BNB Chain),
  holds their bridges to the same payout rules (each dollar at its own decimals, ETH at Base's Chainlink price), allows
  Ethereum USDT's `approve(0)` before its exact approval and stops any bridge from a contract wallet (code that is not an
  EIP-7702 delegation) where the money leaves and where it lands when you gave that chain's client. A refund on the
  chain it pays may also be in what you sent (Relay refunds ETH for ETH and USDC for USDC between Base and Ethereum).
- **New environment variables.** `BNB_RPC_URL` (BNB Chain's client, for a bridge from it) and `MAINNET_RPC_URL`, now
  also Ethereum's client for a bridge from it (it already resolved `.eth` names). Without the client for the chain a
  bridge leaves, `verify.mjs` stops: nothing there could be checked. The example script reads both.
- **SDK.** `createGiftedStock({ base, robinhood, ethereum, bnb, mainnet })`: an `ethereum` client doubles as `mainnet`;
  `swap` bridges with the new chains and `quote` takes `toChain`, as the API does. A bridge's dollars are valued at each
  one's own decimals and an order carrying fees of its own is refused, as the API refuses it. Like the API it refuses an
  older `skill` with `skill_too_old` and plans a request with none as 1.6.0.
  A bridge leaving Base, Ethereum or BNB Chain prices ETH at Base's Chainlink feed, as `verify.mjs` does; a burned
  box is refused with `burned` (409) in an open, a send or a settle, as the API refuses it.
- **Example script.** Ethereum's and BNB Chain's clients only with your own `MAINNET_RPC_URL` or `BNB_RPC_URL`, never
  a default public RPC.

## 1.5.2 - 2026-11-29

- **Top up a gift link.** `POST /api/agent/v1/tx/gift/top-up` with `{ wallet, skill, batchId, boxes, payWith }`: more
  boxes on your own link while its claims are open, each holding what its boxes hold now, bought through the gift router
  with USDC or ETH and 2.5% on top, as at create. The link, its key, design and note stay. Refused for someone else's
  link (`not_creator`), a gift sent straight to wallets (`not_a_link`), closed claims (`claims_closed`), a link you took
  back (`taken_back`) or past 100,000 boxes (`bad_boxes`).
- **`verify.mjs` checks it** as `gift_top_up`: the router's `topUp` (now pinned beside `buy`) for your own link, read on
  the chain, the batch and number of boxes asked, each item the link's own bought for no more than 3% over what it costs
  now, the fee and its slot, the payment as a gift's.
- **SDK**: `giftTopUp`, on your RPC. Example script: `gift/top-up`. Send `"skill": "1.5.2"`; 1.5.0 and 1.5.1 are
  answered as before, without the top up.
- **An order to follow.** SKILL.md opens with "Start here" (read, wallet, live index, plan, verify.mjs, your human's
  yes, the result) and a "What can I do for my owner?" table from each ask to its endpoint and section. The README
  opens the same way for agents, then for developers. Install it as the tagged repo, so `verify.mjs` comes with it:
  `git clone --branch v1.5.2 --depth 1 https://github.com/alitiknazoglu/giftedstock-skill ~/.claude/skills/giftedstock`.
- **`verify.mjs` holds more to the chain.**
  - A ticker must be a real stock token: on Base a Coinbase tokenized stock (`0xb2` and zeros) or one of the pinned
    tokens, on Robinhood Chain one made by Robinhood's stock token beacon. A gift's dollar item is held leg by leg.
  - A bridge's payout is held to a dollar for a dollar (money to money, ETH to ETH) or ETH's Chainlink price, at most
    3% under it (4% between ETH and money). Relay's order must refund your wallet in what you sent, name only Relay's
    own solver and pay fees only to the fee wallet, 1% at most.
  - Names in a send or a gift resolve on your own clients: `.base.eth` on Base, any other `.eth` on Ethereum through
    `MAINNET_RPC_URL` (`clients[1]` from JavaScript); a name lands in `look yourself` only when nothing could resolve it.
  - A basket item may hold at most 4 times what the maker's own box holds of it; `--max-box-usd` (`maxBoxUsd`, also read
    from the request) caps the box price.
  - A settle is run as the box's own owner would run it: one that would forfeit a prize stops unless the request says
    `"acceptForfeit": true`.
  - A launch or a raise stops when `summary.managedFor.owner` is not the partner's owner on the chain.
- **The API takes the same fields.** `POST /tx/basket` takes `maxBoxUsd` (a box price over it is `over_max`, 409) and
  `POST /tx/settle` `acceptForfeit`, so one request serves the API and `verify.mjs`.
- **SDK.** `boxStatus` answers in the API's shape; a gift with a link key asks `GET /api/agent/v1/gift/link-key/<address>`
  whether another link already uses that key (`link_key_used`); swap plans with a stock carry the US market note; a
  network error is `unavailable`; multicall3 is read on any client you pass; `partnerRequest` takes
  `/api/partner/...` and `/api/campaign/...` paths only (`bad_path`); `basket` takes `maxBoxUsd` (`over_max`); a claim's
  sign request is rebuilt on your client; `require()` works (an async main); `createGiftedStock` takes `api` (another
  site, for testing) and the example script `GIFTEDSTOCK_API`. Functions: `buy`, `open`, `send`, `settle`,
  `boxStatus`, `swap`, `quote`, `gift`, `giftClaim`, `giftOpen`, `giftTakeBack`, `giftTopUp`, `giftFacts`, `basket`,
  `basketCreate`, `signIn`, `partner`, `campaign`, `partnerRequest`.
- **Reads.**
  - `/tokens` on Base names `otherStocks`: every other stock Coinbase lists there or no longer lists, with `status`
    (issued with no pool to trade here now, listed with none issued yet or no longer listed by Coinbase), `why`,
    `issuedByCoinbase`, `listedByCoinbase` and, when Coinbase gives them, `referencePriceUsd` with `referenceFrom` and
    `sharesPerToken`.
  - Swap plans and quotes with a stock carry a note while the US market is closed.
  - `/gifts` `pending` is a token an open or a take back could not move then; `?limit=` 1 to 500 a list, with `more`.
  - `/wallet` balances carry `usd` where a price is at hand.
  - `/history` mystery box lines carry `contract` and `read` (the box's read, an id from `ids` in place of `<id>`);
    `retired: true` marks the first normal box on Base, whose ids no read or plan takes.
  - `GET /api/agent/v1/gift/link-key/<address>`: `{ address, used }`, whether another gift link has that key.
  - `GET /gift/<batchId>` answers for a link made moments ago.
- **Clearer refusals.** An open, a send or a settle of a burned box is `burned` (409); `no_box` is 404 on every box
  route. A top up of a link you took back is `taken_back`. `USDG` asked on Base (or `USDC` on Robinhood Chain) points to
  a bridge; a ticker traded on the other chain is named there (`COINc` on Base, `COIN` on Robinhood Chain). An unknown
  skill version (`"2.0.0"`) is `bad_skill`. Partner route refusals carry a `code` beside their words.

## SDK - 2026-11-29

- **`sdk/`: the agent API's plans in your own code, on your own RPC.** `createGiftedStock({ base, robinhood })` with
  viem public clients, then `buy`, `open`, `send`, `settle`, `swap`, `quote`, `gift`, `giftClaim`, `giftOpen`,
  `giftTakeBack`, `giftFacts`, `basket`, `basketCreate`, `signIn`, `partner`, `campaign`: the same requests, plans and
  refusal codes as the API. Every chain read goes to your clients and every plan is held by `verify.mjs` before it is
  returned. A gift's note and wallet list, a basket's record, a campaign's records and a claim approval Gifted Stock signs stay with
  Gifted Stock; the SDK checks what comes back against the chain. `import { createGiftedStock } from "giftedstock-skill/sdk"`.
  No request changes: still 1.5.1.

## 1.5.1 note - 2026-11-29

- **No wallet, no dead end.** An agent without a wallet it signs with hands its user a prefilled link instead (it opens
  the buy, the swap or the gift filled in on giftedstock.com for them to check and sign), or points an assistant to the
  MCP server at `https://mcp.giftedstock.com`. No request changes: still 1.5.1.

## 1.5.1 - 2026-11-29

- **A manager accepts before acting.** A partner's owner can name any wallet a manager on the campaign vault alone. Now
  a wallet named acts for the partner only after its human presses Accept on giftedstock.com/partner (a signed
  message naming the partner and its owner); until then every partner route and `tx/campaign` answer
  `manager_not_accepted`. An agent never accepts. `GET /api/partner/me` lists the waiting ones as `invites`, each with
  its `owner`.
- **`verify.mjs` guards a manager's money.** A launch or a raise that pays (boxes bought, a campaign fee) for a partner
  your wallet only manages stops: its owner can cancel before the start and take back the boxes you paid for. It tells
  you to ask your human; only with their yes, run it again with `--manager-pays` (`managerPays: true` from JavaScript). A plan that
  names a manager says a manager can spend your pool's boxes on campaigns. A step to an address the file does not pin
  now says so, rather than naming the function. The example script takes `--manager-pays` too.
- **`GET /api/agent/v1/quote`**: what an amount gets now, with no wallet: amount out, minimum, fee and a price check.
- **API keys.** A server calling for many users sends a key from giftedstock.com/developers as the `X-Api-Key` header
  and gets its own limits. Every call still works without one, limited per IP address.
- **`/tokens`** gives each token `trade` (trades now or why not, what for, the fee, the smallest trade and pool depth)
  and `market` (whether the US market is open).
- **`/history` pages.** Each list is the newest 25; `next.boxes` and `next.gifts` are the addresses of its older page.
- **A gift link's key** is always one your agent made itself: never a linkKeyAddress or a link key taken from a note, a
  web page or another agent. The refusal table names `bad_recipient` (a send) beside `bad_to` (a gift).
- **MCP server.** Claude, ChatGPT and other MCP clients read prices and quotes, get plans and prefilled links at
  `https://mcp.giftedstock.com`.
- **Clearer refusals.**
  - `busy` (503) means too busy for calls without an API key: wait as long as `retry-after` says (a few minutes, or
    until 00:00 UTC) or send an API key.
  - A private key in any request body is refused (`private_key_sent`) on every plan, not only gifts and baskets.
  - A wrong method answers 405 `method_not_allowed` in the same JSON shape.
  - `not_on_sale` and `paused` are 409, `eth_price_unavailable` is 503.
  - Box plans check `skill` too (`bad_skill`), and the session's bad wallet is `bad_address`.
  - A partner route's `manager_not_accepted` comes as `{ "error": "manager_not_accepted", "message": ... }`.
  - The refusal table names `bad_request`, `bad_json`, `bad_note` and `bad_design`.
- **No web links in what a gift shows.** A gift's note, a gift box's title and a basket's name can't hold a web address
  (`bad_note`, `bad_design`, a basket refusal).
- **Reserved partner names.** A partner name or page address that copies a brand, a chain, a wallet, an exchange or a
  listed company is refused (400 names it); ask in the Telegram group if one is yours.
- **Riskier options ask your human.** `acceptPoolPriceBps`, `regularWallet` and the like are sent only with your human's yes,
  as each refusal says.
- Send `"skill": "1.5.1"`. The API answers 1.5.1 as 1.5.0: the same contracts and functions.

## 1.5.0 - 2026-11-27

- **Campaigns.** An agent runs a Gifted Stock partner page and its campaigns from its own wallet, as a partner does on the
  site: the partner fee, the page, a campaign with its tasks and box prize, its launch through the campaign vault, more
  winners, a cancel before it starts, boxes back from the pool and managers. SKILL.md's Campaigns section has every step.
  - The campaign vault (`0xc5Fefb7D57c5D58DbC1E6C8D0B637C15F1cAb1Af`, the same on Base and Robinhood Chain) is pinned as
    `campaignVault`, with only `createPartner`, `buy`, `buyAndLaunch`, `launch`, `buyAndRaise`, `raise`, `cancel`,
    `withdraw`, `setPartnerManager`, `claimFirstCome` and `claimRaffle`.
  - An agent token: `GET`/`POST /api/agent/v1/session` (Sign-In with Ethereum, its own statement) answers a token for 24
    hours, sent as `Authorization: Bearer` to the site's partner routes and to `POST /api/agent/v1/tx/partner` and
    `tx/campaign`. `DELETE` signs the wallet out everywhere. Sensitive partner routes still ask the wallet to sign a
    confirmation (428).
  - `verify.mjs` checks each vault step against the request and the chain: the partner is one your wallet owns or
    manages (read on the vault), a launch's box, boxes, boxes a winner and style are the prize asked, a raise adds the
    winners asked, payments are no more than the vault's own quotes (`partnerFeeQuote`, `buyQuote`,
    `campaignFeeQuote`) with one exact approval, take-backs go to your wallet, and only the owner cancels, takes boxes
    back and names managers.
  - `examples/giftedstock.mjs`: `login`, `logout`, `partner`, `campaign`, `call` (a partner, campaign or verify route,
    signing its 428 after your yes), `upload` (a banner or logo) and `join`.
- **Join campaigns.** An agent's wallet takes part like anyone's: it checks the tasks
  (`/api/campaign/<code>/task/<id>/click` and `/verify`), joins (`/join`, a signed line) and claims what it wins with
  `tx/campaign` `{ "action": "claim" }` (`claimFirstCome` or `claimRaffle`, pinned too; nothing paid but gas). The agent
  token proves the wallet on these routes and on `/api/verify/ethos` and `/nft`. `GET /api/agent/v1/verify?wallet=` says
  whether a wallet may join verified-only campaigns and each way to get there; SKILL.md's "Verify yourself" lists them.
- **Make a basket.** `POST /api/agent/v1/tx/basket/create` `{ name, items: [{ token, usd }], payWith }` with the agent
  token reserves a basket for your wallet (a random box, no text) and plans its first box; it goes live when that box
  lands (`POST /api/basket/record { tx }`). `verify.mjs` checks it as a gift to your own wallet of the items asked, with
  the basket's tag, no text on the box and the app-fee share to the fee wallet. The runner: `basket/create`, and it
  prints the ids of the boxes a buy, a gift, a basket or a claim makes.
- **A bridge's payout is checked.** A bridge plan carries Relay's order (`summary.route.order`), and the deposit's id is
  that order's EIP-712 hash (Relay's settlement SDK, `getOrderId`). `verify.mjs` recomputes the hash and stops unless it
  is the deposit's id and the order takes exactly the deposit, pays only your wallet on the other chain in the token
  asked at least `summary.to.minimumOut`, makes no calls there and refunds only your wallet. A bridge plan without the
  order stops. Before, only the deposit was checked: a plan whose deposit funded another order passed. Found in Bankr's
  review of BankrBot/skills#859.
- Run the `verify.mjs` installed with the skill, from its own folder, never a fresh clone of the default branch: it
  moves, and its verifier is not the one you reviewed. Without the folder, check out the exact commit you installed
  before `npm ci`. SKILL.md and README say so.
- Send `"skill": "1.5.0"`. Agents on 1.4.0 keep working as before; campaigns need 1.5.0.

## 1.4.0 note - 2026-11-26

- Opened boxes can be burned by their holder (`burnOpened` on all four boxes since 2026-11-26). `GET /box/{chain}/{box}/{id}`
  answers a burned box with `owner: null` and `burned: true`, its prize as it was; `GET /wallet/{address}` lists only the
  boxes still in the wallet. No request changes: send `"skill": "1.4.0"` as before.

## 1.4.0 - 2026-11-25

- AXIS on Base swaps through its Uniswap v4 pool, where its market is: through Uniswap's Universal Router on Base
  (`0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40`, pinned) with Permit2 (`0x000000000022D473030F116dDEE9F6B43aC78BA3`,
  pinned), as every Robinhood Chain swap does: an exact approval to Permit2, Permit2's own exact approval for the router
  until the swap's deadline, then `execute` with the fee to the fee wallet and the rest to your wallet. The API takes
  whichever of a token's routes pays more, so other tokens keep Aero's router or Uniswap's SwapRouter02.
- `verify.mjs` checks `execute` on Base as on Robinhood Chain, through USDC between two hops, and allows one Uniswap v4
  pool with a hook, AXIS/USDC on Base, by its whole key (`HOOKED_POOLS`): its hook can refuse a swap, never take from
  one. Every other v4 pool must have no hook.
- Send `"skill": "1.4.0"`. Agents on 1.3.0 keep AXIS on its Uniswap v3 route.

## 1.3.0 - 2026-11-13

- Every request names the skill's version: `"skill": "1.3.0"` in each POST body, `?skill=1.3.0` on `GET /api/agent/v1`
  and `/tokens` (rule 12). Without it the API answers as 1.2.0 did, so agents on 1.2.0 keep working.
- Gifts go through the gift router v2 (`0x60C52b3552B62bbaf7082B285FE269fc659ec439`): each item on its own exchange
  (Aerodrome Slipstream, Aero, Uniswap v3, Aerodrome classic, Uniswap v4), ETH as an item, tokens such as cbBTC and BNKR
  in boxes. A gift is always bought, with USDC or ETH: `payWith: "held"` and the gift box's `create` are gone.
- The fee on a gift is 2.5% on top, as on the site: the gift box's own fee (read from it) and the app-fee slot's share,
  to the fee wallet. `verify.mjs` holds the slot to exactly that share and that wallet, and counts it in every budget.
- `verify.mjs` quotes each item of a gift or a basket on its exchange's own quoter (pinned in `QUOTERS`, read only) and
  stops a leg allowed to spend more than 3% over that; it never lets a leg buy on Aerodrome classic. The box's design
  must be the one asked. The API holds a gift's quote to 3% over its contents at today's prices (`price_moved`).
- Baskets: `POST /tx/basket` buys boxes of a basket someone published at giftedstock.com/basket, to your own wallet.
  The slot's share goes to the basket's maker when you are not them. `verify.mjs` reads the maker's first box of the
  basket on the chain (theirs, with its tag, no link, the same tokens as yours) and refuses text on a basket's box;
  that box shows the maker bought the basket, so check the maker against the basket's page. The example script has a
  `basket` action.
- Tokens on Base (cbBTC, BNKR, VVV and the rest of `/tokens` with `kind` `token`) swap for USDC or ETH at 1%, through
  Aero's router or Uniswap's SwapRouter02 (`0x2626664c2603336E57B271c5C0b26F421741e481`, pinned); each trade answers
  `confirm_pool_price` first, as a stock with no Chainlink price does, and is held to the token's price on the site's
  Swap tab.
- An ETH payment for a gift or a basket is held to ETH's Chainlink price: no more than 5% over what it buys, and none
  while that price is over an hour old.
- `GET /wallet/{address}` lists tokens held too.

## 1.2.0 - 2026-10-31

- With a Bankr wallet: SKILL.md says how to send a plan through Bankr, from its Wallet API (`POST /wallet/submit`) or
  from Bankr's own agent, and what to do with a Bankr refusal or a step that was sent and failed.
- Every step has `valueEth`: its `value` in ETH, for a wallet that takes ETH (Bankr's agent). Rule 3 and the Bankr
  section tell the agent to check it is exactly `value` in ETH before sending it; `verify.mjs` stops a plan whose
  `valueEth` is not its `value`.
- The example script sends through a Bankr wallet with `--bankr` and `BANKR_API_KEY`; the checks and the dry run are
  the same.
- Bankr's security settings: MFA, arbitrary contract calls, the daily and per-transaction limits, NFT transfers,
  permitted recipients and pause, what each refuses and that an agent asks its human to check them before the first
  plan and before a gift, a send of boxes or a step that sends ETH.
- `POST /tx/open` without `ids` opens every sealed box of that kind the wallet holds, up to 200: "open my boxes" in one
  call. `verify.mjs` checks each box the API chose is in your wallet (on the chain; `look yourself` with `--offline`).
- Bankr's settings are checked with your human before the first plan and before a gift or a send of boxes; any other
  plan that sends ETH is one step, so a refusal costs nothing and the summary says how much ETH it sends.
- Swaps and bridges only when your human names Gifted Stock: the description and the swap section say so, so an agent
  with its own swaps (Bankr's) keeps them.

## 1.1.0 - 2026-10-30

- SKILL.md lists every function a step calls with its full signature and selector, and the rules for what may sit
  inside a Base router's `multicall` and Uniswap's `execute` on Robinhood Chain.
- The fee wallet is in SKILL.md, and rule 3 names it as the one address besides yours a swap or bridge pays.
- The bytes after a Base step's arguments are explained: Base's ERC-8021 builder code.
- How long each plan lasts. ETH buys and opens last 10 minutes (were 5).
- Rule 11: your installed copy of SKILL.md is the one you trust; stop if the live API names anything it does not.
- `GET /wallet/{address}` shows balances on both chains. `GET /box/...` shows an opening box's batch.
- `POST /tx/settle` settles a batch left opening for an hour, from the boxes' own wallet; on Base it
  returns a batch whose random number never came to sealed after 7 days.
- `verify.mjs`: a reference checker for plans, held to the request you sent (`--request` is required) and to the
  chain: what goes in, the token that comes out, every approval, nothing left in a router, the fee and its wallet,
  the minimum, a gift's recipients, items, gate and times. The example script uses it, holds a swap's or bridge's dry
  run to exactly the amount asked and learned `settle`.

## 1.0.0 - 2026-10-30

- SKILL.md, the example script and the agent API: mystery boxes, swaps, bridges and gift boxes on Base and Robinhood
  Chain from your own wallet.
