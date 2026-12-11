// The fixed parts of the agent API's swaps, as code here: addresses, fee rates, tick spacings and fee tiers, token
// lists and routes. Each block mirrors Gifted Stock's API; sdk/parity-swap.mjs compares the two. Nothing in this file
// reads anything.
import { getAddress } from "viem";

// ── fees, limits and checks ──
export const STOCK_FEE_BPS = 100;
export const MONEY_FEE_BPS = 75;
export const BRIDGE_FEE_BPS = 100;
export const FEE_TO = "0xd98EE65e5271267EBE34f87B846403107c068A0f";
export const PRICE_BAND_BPS = 150;
export const SLIPPAGE_BPS = 50;
export const POOL_MAX_BPS = 1_000;
export const MIN_SELL_USDC = 50_000n;
export const MIN_BUY_USDC = 100_000n;
export const BASE_ETH_FEED_MAX_AGE_S = 3600;
export const RH_SIM_SHORT_BPS = 25;
export const RH_BAND_OPEN_BPS = 150;
export const RH_BAND_CLOSED_BPS = 200;
export const RH_FEED_FRESH_S = 25 * 3600;
export const RH_FEED_MAX_AGE_S = 5 * 86400;
export const RH_ETH_FEED_MAX_AGE_S = 25 * 3600;
export const RH_OVER_BPS = 2_500;
export const RH_QUOTE_MAX_AGE_S = 300;
export const RH_QUOTE_MAX_SPREAD_BPS = 300n;
/** The least Uniswap liquidity a Robinhood Chain stock token outside the boxes needs. */
export const RH_MIN_POOL_USD = 10_000;
/** ETH as the trade code spells it. */
export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const ZERO = "0x0000000000000000000000000000000000000000";

// ── Base ──
export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const WETH = "0x4200000000000000000000000000000000000006";
export const SELL_ROUTER = "0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F";
export const SELL_QUOTER = "0x514c8B5f54112481E28028F1166Bd78501089259";
export const SELL_FACTORY = "0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef";
export const TICK_SPACINGS = [1, 10, 50, 100, 200];
export const AERO_ROUTER = "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418";
export const AERO_QUOTER = "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868";
export const AERO_FACTORY = "0x9CB220581b91b0C83223012FE69688b92aD07a76";
export const AERO_TICK_SPACINGS = [1, 10, 50, 100, 150, 200, 250];
export const BASE_ETH_USD_FEED = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70";
/** GiftedStockLens (legacy/addresses.md): `allVaults`, the first box's stocks and their Chainlink prices. */
export const LENS = "0x5ff807C287230eBB727B7a4f6b40a77064185793";
export const SWAP_ROUTER02 = "0x2626664c2603336E57B271c5C0b26F421741e481";
export const BASE_UNIVERSAL_ROUTER = "0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40";
export const UNI_QUOTER = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a";
export const UNI_V4_QUOTER = "0x0d5e0F971ED27FBfF6c2837bf31316121532048D";
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

/** Box stocks the first box never had, with the feed the boxes pay them at. */
export const BASE_EXTRA_STOCKS = [{ ticker: "ANTc", token: "0xb20000000000000000000016e38FD364d271Ba28", feed: "0xeEDc7412E991a3F2BD693eb2aC7fB0F27d4660dA" }];

/**
 * Every Coinbase stock the site's static table names, [ticker, token, slug]: the box stocks first, then the rest.
 * Coinbase's own list adds any listed since (swap.mjs `catalog`).
 */
export const STOCK_PAGES = [
  ["SPCXc", "0xb2000000000000000000007b9fcbd005511aCBd5", "spacex"],
  ["TSLAc", "0xb2000000000000000000001e800a7f5189430cD0", "tesla"],
  ["NVDAc", "0xb20000000000000000000078ee7ce2fE4908108C", "nvidia"],
  ["AAPLc", "0xb200000000000000000000C2e324d24d7eEcd1fb", "apple"],
  ["AMZNc", "0xb200000000000000000000d9192b6B456483C2E8", "amazon"],
  ["COINc", "0xb200000000000000000000c85a31389D71F3ecfb", "coinbase"],
  ["CRCLc", "0xB20000000000000000000019f6E7C675b73C2e4D", "circle"],
  ["GOOGLc", "0xb2000000000000000000002D0BA3164cc74f58B7", "alphabet"],
  ["INTCc", "0xB2000000000000000000004AFF16039bA04bdFBc", "intel"],
  ["METAc", "0xb2000000000000000000008bC8786B856E61707C", "meta"],
  ["MSFTc", "0xB200000000000000000000Ab99cFa739E253872B", "microsoft"],
  ["MSTRc", "0xb2000000000000000000004884b426556b92883d", "strategy"],
  ["SNDKc", "0xb200000000000000000000397293Cb8cda9a10c5", "sandisk"],
  ["AEOc", "0xB2000000000000000000006064f8EC027f042294", "american-eagle"],
  ["AMCc", "0xB200000000000000000000CD7e6b8042cb7c2BB5", "amc"],
  ["AMDc", "0xB2000000000000000000000d8Ce462E99ee7A47B", "amd"],
  ["ANTc", "0xb20000000000000000000016e38FD364d271Ba28", "anthropic"],
  ["ASTSc", "0xB200000000000000000000B1a29cF17A1819288a", "ast-spacemobile"],
  ["AVGOc", "0xB200000000000000000000Fc737aeA6196aB5a4c", "broadcom"],
  ["BEc", "0xb20000000000000000000016f9dfe862feBA122b", "bloom-energy"],
  ["BIRDc", "0xB200000000000000000000535fE96f18204BFD96", "smartbird"],
  ["BMNRc", "0xB200000000000000000000eA2df44A307CaB279C", "bitmine"],
  ["BYNDc", "0xB200000000000000000000801830b13b8E493423", "beyond-meat"],
  ["CAKEc", "0xb200000000000000000000f215E4C890CFb7176B", "cheesecake-factory"],
  ["CIFRc", "0xB200000000000000000000690275843B6e246286", "cipher-digital"],
  ["CLSKc", "0xB200000000000000000000fa63cFFF5c794dbB95", "cleanspark"],
  ["CRWVc", "0xB200000000000000000000F111184A74720787E6", "coreweave"],
  ["DJTc", "0xb200000000000000000000428E3a3eebBb20692B", "trump-media"],
  ["DUOLc", "0xb200000000000000000000A613D12dEAfBBb1Db7", "duolingo"],
  ["GMEc", "0xb2000000000000000000007790ed6E48e06eD935", "gamestop"],
  ["HIMSc", "0xB20000000000000000000043a599976181Bcf336", "hims-and-hers"],
  ["HTZc", "0xb2000000000000000000002601C5C94F435da168", "hertz"],
  ["HUTc", "0xb2000000000000000000006Ee1C139a723872e09", "hut-8"],
  ["KSSc", "0xB200000000000000000000105A1f43ff3605C5De", "kohls"],
  ["LCIDc", "0xB20000000000000000000081050Ac3d4395Df527", "lucid"],
  ["LLYc", "0xB200000000000000000000f1a0F91e34892E4718", "eli-lilly"],
  ["MARAc", "0xB200000000000000000000a310e034E09186Fb2d", "mara"],
  ["MRNAc", "0xB200000000000000000000e215e9B76ecBA02468", "moderna"],
  ["MRVLc", "0xB200000000000000000000eC3c4c7395Cc609813", "marvell"],
  ["MUc", "0xb200000000000000000000Fd2f87532B90095211", "micron"],
  ["NFLXc", "0xb20000000000000000000058B8c947e44011dFE6", "netflix"],
  ["NVAXc", "0xB200000000000000000000C597c476FCf9Aed3a8", "novavax"],
  ["OPENc", "0xb200000000000000000000259694B27Bf052E7d7", "opendoor"],
  ["ORCLc", "0xb200000000000000000000347AFbA223D7B6b63C", "oracle"],
  ["PFEc", "0xB20000000000000000000018FE7eC7d6DfeeB528", "pfizer"],
  ["PLTRc", "0xb2000000000000000000007d16372840dF4dAbbe", "palantir"],
  ["PMc", "0xB2000000000000000000008FC2A8C23cf5937b66", "philip-morris"],
  ["PTONc", "0xB2000000000000000000009272A491812842Aa84", "peloton"],
  ["PYPLc", "0xb200000000000000000000450ad3abE5d4846c6E", "paypal"],
  ["QUBTc", "0xb200000000000000000000CA425ab42e07C35bC3", "quantum-computing"],
  ["RBLXc", "0xB2000000000000000000005bd7AE89b9E6189Bb5", "roblox"],
  ["RDDTc", "0xb20000000000000000000066242d4067724cB7A1", "reddit"],
  ["RIOTc", "0xb200000000000000000000bd0C7627b663c581A6", "riot-platforms"],
  ["SOUNc", "0xB2000000000000000000002137743D4a01Fe4e88", "soundhound"],
  ["TTWOc", "0xB200000000000000000000f720C26062Bc3067Da", "take-two"],
  ["USDEc", "0xB2000000000000000000009426B660396eBCf343", "stablecoinx"],
  ["VVVc", "0xb200000000000000000000FEC679b39992F67627", "valvoline"],
  ["WENc", "0xB20000000000000000000044E3CD7a0E1028E57a", "wendys"],
  ["WULFc", "0xb200000000000000000000432a1d2Bd864ACEc82", "terawulf"],
  ["WWc", "0xb20000000000000000000089221e238277d52515", "ww-international"],
  ["XYZc", "0xB20000000000000000000067C8C151f24E1c9924", "block"],
].map(([ticker, token, slug]) => ({ ticker, token, slug }));
/** Coinbase's public Tokenized Stocks API, no key. */
export const COINBASE_STOCKS_API = "https://api.coinbase.com/v1/tokenized-stocks";

/** The Swap tab's tokens on Base: every token a gift can hold but ETH and USDC. */
export const SWAP_COINS = [
  { symbol: "VVV", name: "Venice", address: "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", decimals: 18 },
  { symbol: "DRB", name: "DebtReliefBot", address: "0x3ec2156D4c0A9CBdAB4a016633b7BcF6a8d68Ea2", decimals: 18 },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8 },
  { symbol: "cbXRP", name: "Coinbase Wrapped XRP", address: "0xcb585250f852C6c6bf90434AB21A00f02833a4af", decimals: 6 },
  { symbol: "AXIS", name: "Axis", address: "0x5bE75e3b0aFf5D1A042A5363Ae36AcB1d6d755ea", decimals: 18 },
  { symbol: "BNKR", name: "Bankr", address: "0x22aF33FE49fD1Fa80c7149773dDe5890D3c76F3b", decimals: 18 },
  { symbol: "CLANKER", name: "Clanker", address: "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb", decimals: 18 },
  { symbol: "AERO", name: "Aerodrome", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18 },
  { symbol: "VIRTUAL", name: "Virtuals", address: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", decimals: 18 },
  { symbol: "MORPHO", name: "Morpho", address: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", decimals: 18 },
];

/** Router v2's exchanges by number. */
export const AERO = 1;
export const UNI_V3 = 2;
export const UNI_V4 = 4;
/** AXIS/USDC on Uniswap v4, the one hooked pool a plan may use. */
export const AXIS_KEY = { currency0: "0x5bE75e3b0aFf5D1A042A5363Ae36AcB1d6d755ea", currency1: USDC, fee: 100, tickSpacing: 1, hooks: "0xB0b24B89dB0dafbE43C5b40226b63A179f592880" };
const hop = (out, param, inn) => ({ out, in: inn, param });
const WETH_AERO = hop(WETH, 50, USDC);
const WETH_UNI = hop(WETH, 500, USDC);
const c = (s) => SWAP_COINS.find((x) => x.symbol === s).address;
/**
 * Each coin's routes, deepest first: its pools from the coin back to USDC (the tokens' rows of
 * router v2's routes; the stocks' rows are the gift routers' and no swap reads them).
 */
export const COIN_ROUTES = {
  [c("cbBTC").toLowerCase()]: [{ venue: AERO, hops: [hop(c("cbBTC"), 50, USDC)] }],
  [c("cbXRP").toLowerCase()]: [{ venue: AERO, hops: [hop(c("cbXRP"), 100, WETH), WETH_AERO] }],
  [c("VVV").toLowerCase()]: [{ venue: AERO, hops: [hop(c("VVV"), 100, WETH), WETH_AERO] }],
  [c("DRB").toLowerCase()]: [{ venue: UNI_V3, hops: [hop(c("DRB"), 10_000, WETH), WETH_UNI] }],
  [c("AXIS").toLowerCase()]: [
    { venue: UNI_V4, hops: [{ out: c("AXIS"), in: USDC, param: 100, key: AXIS_KEY }] },
    { venue: UNI_V3, hops: [hop(c("AXIS"), 3000, USDC)] },
  ],
  [c("BNKR").toLowerCase()]: [{ venue: UNI_V3, hops: [hop(c("BNKR"), 10_000, WETH), WETH_UNI] }],
  [c("CLANKER").toLowerCase()]: [{ venue: UNI_V3, hops: [hop(c("CLANKER"), 10_000, WETH), WETH_UNI] }],
  [c("AERO").toLowerCase()]: [{ venue: UNI_V3, hops: [hop(c("AERO"), 3000, WETH), WETH_UNI] }],
  [c("VIRTUAL").toLowerCase()]: [
    { venue: AERO, hops: [hop(c("VIRTUAL"), 100, WETH), WETH_AERO] },
    { venue: UNI_V3, hops: [hop(c("VIRTUAL"), 3000, USDC)] },
  ],
  [c("MORPHO").toLowerCase()]: [
    { venue: AERO, hops: [hop(c("MORPHO"), 200, WETH), WETH_AERO] },
    { venue: UNI_V3, hops: [hop(c("MORPHO"), 3000, WETH), WETH_UNI] },
  ],
};
/** What a coin is priced by: what $1 of USDC buys of it. */
export const COIN_CARD_PROBE = 1_000_000n;

// ── Robinhood Chain ──
export const RH_USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
export const RH_BOXES = { normal: "0xB669dF5aB27db31c20696743e9C78951c863c1Ca", premium: "0x9e0C3611EFf93aB12346a6C9c35D3BcEa69C58e6" };
export const UNIVERSAL_ROUTER = "0x204FAca1764B154221e35c0d20aBb3c525710498";
export const V3_FACTORY = getAddress("0x1f7d7550b1b028f7571e69a784071f0205fd2efa");
export const V3_QUOTER = getAddress("0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7");
export const V4_QUOTER = getAddress("0x8dc178efb8111bb0973dd9d722ebeff267c98f94");
export const V4_POSITION_MANAGER = getAddress("0x58daec3116aae6d93017baaea7749052e8a04fa7");
export const RH_WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
export const V3_FEES = [100, 500, 3000, 10000];
/** Robinhood's public Stock Token registry and quotes, no key. */
export const RH_REGISTRY = "https://api.robinhood.com/rhj/assets";
export const RH_QUOTE = (symbol) => `https://api.robinhood.com/rhj/prices/${encodeURIComponent(symbol)}`;
/** DexScreener's token pairs on Robinhood Chain. */
export const DEX_RH = "https://api.dexscreener.com/token-pairs/v1/robinhood";

// ── index tokens, Bankr's only ──
export const BANKR_INDEXES = [
  { chain: "robinhood", token: "0x152f7613f362Abf1C05DB2EF2D6ef220302bf840", adapter: "0x13B141B0AaA6dC0b6FFf7A29F7A70E739A128D89", symbol: "MAG7", bankr: "https://bankr.bot/terminal/trade?out=0x152f7613f362abf1c05db2ef2d6ef220302bf840&chain=robinhood" },
  { chain: "base", token: "0x081e791D7D81C1e109f6Df7B868eC11006764Cd8", adapter: "0x87E9BC22A8be6276F47b6DD96f3C27259CB5cA62", symbol: "AI12", bankr: "https://bankr.bot/trade?out=0x081e791d7d81c1e109f6df7b868ec11006764cd8&chain=base" },
];

// ── Relay ──
export const RELAY_API = "https://api.relay.link";
export const RELAY_DEPOSITORY = "0x4cD00E387622C35bDDB9b4c962C136462338BC31";
export const BRIDGE_SLIPPAGE_BPS = 100;
export const BRIDGE_MAX_SHORT_BPS = 300;
export const BRIDGE_MAX_SHORT_ETH_BPS = 400;
export const BRIDGE_TOKENS = [
  { chain: "base", symbol: "USDC", address: USDC, decimals: 6 },
  { chain: "base", symbol: "ETH", address: ZERO, decimals: 18 },
  { chain: "robinhood", symbol: "USDG", address: RH_USDG, decimals: 6 },
  { chain: "robinhood", symbol: "ETH", address: ZERO, decimals: 18 },
  // skill 1.6.0: Ethereum's ETH, USDC and USDT, BNB Chain's USDT (18 decimals there)
  { chain: "ethereum", symbol: "ETH", address: ZERO, decimals: 18 },
  { chain: "ethereum", symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
  { chain: "ethereum", symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
  { chain: "bnb", symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 },
];
/** The least that bridges out of Ethereum, in dollars (skill 1.6.0): its network fee makes less pointless. */
export const ETHEREUM_MIN_USD = 10;
export const ETH_USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

// ── $BOX (1.8.0): the official protocol token of Gifted Stock on Base and the $BOX box, $1 in USDC or ETH, winning $0.10 to $50 in $BOX ──
// Never planned here or by the API (it answers `site_only` with these links): the box and the router $BOX trades through
// are pinned nowhere in verify.mjs. The SDK refuses a request naming either with the same code and link.
// $BOX's address on Base (launched 11 Dec 2026)
export const BOX_TOKEN = "0xD97aa2D0BcEe6a5461552E50bF5f1fd12a72B0C5";
// the $BOX box's address on Base (deployed 11 Dec 2026)
export const TOKEN_BOX = "0xbfF6718Ee016fdA39Be529c0C29b649DAb561c98";
export const BOX_LINKS = {
  tokenBox: "https://www.giftedstock.com/box",
  swap: "https://www.giftedstock.com/swap?chain=base&sell=ETH&buy=BOX",
};
