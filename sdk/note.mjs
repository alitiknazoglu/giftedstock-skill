// A gift's note and a box's title as Gifted Stock saves them, rule for rule, so a note the SDK lets through is one the
// agent API and the gift page let through, and its hash is the hash they save it under.
/**
 * Letters that look Latin, folded to the Latin letter they pass for: what the reserved-name check
 * and the gift note's link check read text through. Pure and small: no imports,
 * so the gift form can carry it.
 */
/** Capital lookalikes, folded before lowercasing (a Cherokee or Greek capital lowercases to a letter that looks unlike it). */
const CAPS = {
    // Cyrillic
    А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y", І: "I", Ј: "J", Ѕ: "S",
    Ь: "B", Ӏ: "I", Ԛ: "Q", Ԝ: "W",
    // Greek
    Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
    // Cherokee
    Ꭺ: "A", Ᏼ: "B", Ꮯ: "C", Ꭰ: "D", Ꭼ: "E", Ꮐ: "G", Ꮋ: "H", Ꭻ: "J", Ꮶ: "K", Ꮮ: "L", Ꮇ: "M", Ꮲ: "P", Ꭱ: "R", Ꮪ: "S",
    Ꭲ: "T", Ꮩ: "V", Ꮃ: "W", Ꮓ: "Z", Ꭵ: "I", Ꮻ: "O", Ꮤ: "W",
    // Armenian
    Օ: "O", Ս: "U", Ց: "G", Տ: "S",
    // Coptic
    Ⲁ: "A", Ⲃ: "B", Ⲉ: "E", Ⲏ: "H", Ⲓ: "I", Ⲕ: "K", Ⲙ: "M", Ⲛ: "N", Ⲟ: "O", Ⲣ: "P", Ⲥ: "C", Ⲧ: "T", Ⲩ: "Y", Ⲭ: "X",
    // Lisu (no lower case: every one folded here)
    ꓐ: "B", ꓑ: "P", ꓓ: "D", ꓔ: "T", ꓖ: "G", ꓗ: "K", ꓙ: "J", ꓚ: "C", ꓜ: "Z", ꓝ: "F", ꓟ: "M", ꓠ: "N", ꓡ: "L", ꓢ: "S",
    ꓣ: "R", ꓦ: "V", ꓧ: "H", ꓪ: "W", ꓫ: "X", ꓬ: "Y", ꓮ: "A", ꓰ: "E", ꓲ: "I", ꓳ: "O", ꓴ: "U",
    // Canadian syllabics
    ᗷ: "B", ᗩ: "A", ᑕ: "C", ᗪ: "D", ᕮ: "E", ᖴ: "F", ᘜ: "G", ᕼ: "H", ᒍ: "J", ᒪ: "L", ᗰ: "M", ᑎ: "N", ᑭ: "P", ᖇ: "R",
    ᔕ: "S", ᑌ: "U", ᐯ: "V", ᗯ: "W", "᙭": "X",
    // Greek lunate sigma, Latin tone six
    Ϲ: "C", Ƅ: "B",
};
/** Small lookalikes, folded after lowercasing. */
const SMALL = {
    // Cyrillic
    а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", к: "k", м: "m", т: "t", в: "b", н: "h",
    ԁ: "d", ӏ: "l", һ: "h", ԛ: "q", ԝ: "w", ү: "y", ь: "b",
    // Greek
    ο: "o", α: "a", ν: "v", ι: "i", κ: "k", ρ: "p", τ: "t", υ: "u", χ: "x", ε: "e", β: "b", μ: "m", η: "n", ω: "w",
    // Armenian
    օ: "o", ս: "u", ց: "g", հ: "h", ո: "n", ա: "w", զ: "q",
    // Coptic
    ⲁ: "a", ⲃ: "b", ⲉ: "e", ⲓ: "i", ⲕ: "k", ⲟ: "o", ⲣ: "p", ⲥ: "c", ⲭ: "x",
    // small capitals
    ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ᴋ: "k", ʟ: "l", ᴍ: "m", ɴ: "n", ᴏ: "o",
    ᴘ: "p", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ʏ: "y", ᴢ: "z",
    // Latin letters NFKD leaves whole: hooks, bars, strokes and the alpha
    ı: "i", ł: "l", ø: "o", ß: "ss", đ: "d", ħ: "h", æ: "ae", œ: "oe", ŀ: "l", ƚ: "l", ɨ: "i", ȷ: "j", ŧ: "t", ƀ: "b",
    ɑ: "a", ꞵ: "b", ɓ: "b", ɗ: "d", ƈ: "c", ɠ: "g", ƙ: "k", ɱ: "m", ɲ: "n", ƥ: "p", ʠ: "q", ʂ: "s", ƭ: "t", ʋ: "v",
    ⱳ: "w", ƴ: "y", ȥ: "z", ɦ: "h", ʝ: "j", ɡ: "g", ϲ: "c", ƅ: "b",
};
/** Letters in boxes and circles NFKD leaves whole (🄰 🅐 🅰 and the flag letters 🇦): A to Z. */
const BOXED = [[0x1f130, 0x1f149], [0x1f150, 0x1f169], [0x1f170, 0x1f189], [0x1f1e6, 0x1f1ff]];
const unbox = (ch) => {
    const cp = ch.codePointAt(0);
    for (const [from, to] of BOXED)
        if (cp >= from && cp <= to)
            return String.fromCharCode(65 + cp - from);
    return ch;
};
/** Characters that print as nothing: default-ignorable code points (soft hyphen, zero-width, Hangul fillers, tags,
 *  variation selectors), format characters and the blank braille cell. */
export const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}⠀]/gu;
/** The text with invisible characters out, accents off and lookalike letters folded to Latin, lowercased. */
export function latin(text) {
    return text
        // the lunate sigma looks like C, but NFKD makes it Σ: folded first
        .replace(/[Ϲϲ]/gu, (ch) => (ch === "Ϲ" ? "C" : "c"))
        .normalize("NFKD")
        .replace(INVISIBLE, "")
        .replace(/\p{M}/gu, "")
        .replace(/./gu, (ch) => CAPS[ch] ?? unbox(ch))
        .toLowerCase()
        .replace(/./gu, (ch) => SMALL[ch] ?? ch);
}

/**
 * A gift's note, as it is saved . The note is the maker's
 * words shown to whoever gets the gift, so it can't carry a web address - a $0.01 gift whose note sends its holder to a
 * site to "activate" it - and it can't hide characters: none that are invisible or that turn the text's direction.
 * One rule for every place a note is saved: the gift page, the agent API
 * and the hash a gift carries. Notes saved before stay as they are. Pure: no network.
 */
/** The top-level domains a scam link would use: the common ones, the cheap ones and the crypto ones. */
const MAIN = new Set([
    "com", "net", "org", "io", "co", "xyz", "app", "ai", "me", "gg", "fi", "finance", "site", "online", "link", "live", "dev",
    "cc", "to", "ly", "sh", "tv", "info", "biz", "us", "uk", "de", "ru", "cn", "top", "club", "vip", "pro", "shop", "store",
    "click", "claims", "claim", "gift", "gifts", "money", "cash", "exchange", "trade", "market", "network", "world", "fun",
    "space", "website", "page", "zone", "today", "events", "rewards", "bonus", "win", "icu", "cfd", "sbs", "lol", "pw", "tk",
    "ml", "ga", "cf", "gq", "ws", "in", "id", "eu", "ca", "au", "fr", "nl", "es", "it", "br", "jp", "kr", "tech", "cloud",
    // never "eth" or "sol": a wallet's name (jesse.base.eth) in a note is no web link
    "digital", "social", "art", "bet", "casino", "crypto", "nft", "dao", "wallet", "bit", "x", "chat", "help",
    "support", "services", "global", "group", "one", "plus", "run", "build", "tools", "host", "best",
    "cyou", "bond", "rest", "quest", "mom", "work", "rf", "рф", "укр", "бел", "中国", "公司", "网址",
    "zip", "mov", "lat", "bio", "box", "codes", "email", "agency", "company", "media", "news", "blog", "systems", "solutions",
    "center", "promo", "sale", "deals", "buzz", "ink", "wiki", "wtf", "foundation", "ventures", "download", "monster", "loan",
    "capital", "investments", "markets", "trading", "airdrop",
]);
/** And every country's two letters (ISO 3166). */
const COUNTRIES = "ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw".split(" ");
const TLDS = new Set([...MAIN, ...COUNTRIES]);
/**
 * The domains no word in a sentence ends with, read even with a space round the dot ("scam-site .xyz", "scam dot com"),
 * and only as written in lower case: "Thanks. To you", "have fun. live long", "Well played. GG" are words.
 */
const SPACED = new Set(["com", "net", "org", "io", "xyz", "app", "cc", "ly", "biz", "ru", "cn", "vip", "icu", "cfd", "sbs", "pw", "tk", "ml", "gq", "ws", "rf", "рф", "zip", "mov", "gg", "co", "site", "online", "info", "dev"]);
/** Domains that are English words: right after a dot with no space ("done.am proud", "congrats.fund your future") they
 *  count only at the note's end, before a "/" ("x.it", "t.me/support") or after a one-letter name ("join t.me now"). */
const WORDS = new Set("am an as at be by do go he hi if in is it me my no of on or so to up us we fund game games vote wtf loan".split(" "));
/** What a note can't hold, in the page's words. */
export const NOTE_LINK = "a note can't hold a web link.";
/**
 * Characters that print as nothing or turn the text's direction: controls, default-ignorable code points (zero-width
 * marks, the soft hyphen, Hangul fillers, variation selectors, tags), format characters, the blank braille cell and the
 * byte-order mark.
 */
const HIDDEN = /[\u0000-\u001F\u007F\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/gu;
const PICTO = /\p{Extended_Pictographic}/u;
/** A joiner between two emoji, as in a flag made of two (U+200D): kept, so a joined emoji stays one. It can't hide a
 *  link's letters: only an emoji is on either side. */
const EMOJI_END = /\p{Extended_Pictographic}(\p{Emoji_Modifier}|\uFE0F)?$/u;
const EMOJI_START = /^\p{Extended_Pictographic}/u;
const joinsEmoji = (s, at) => EMOJI_END.test(s.slice(Math.max(0, at - 4), at)) && EMOJI_START.test(s.slice(at + 1, at + 3));
/** Whether a hidden character is part of an emoji, kept: a joiner between two, the emoji form after one or a keycap's
 *  digit (U+FE0F), and the tag letters of a subdivision flag after 🏴. */
function partOfEmoji(ch, at, s) {
    if (ch === "\u200D")
        return joinsEmoji(s, at);
    if (ch === "\uFE0F")
        return PICTO.test(s.slice(Math.max(0, at - 2), at)) || /[0-9#*]$/.test(s.slice(0, at)) && s[at + 1] === "\u20E3";
    return false;
}
/**
 * The three flags made of tag letters (England, Scotland, Wales): their tags are kept, every other tag goes (invisible
 * tag letters after 🏴 carried a hidden message for an AI reading the gift).
 */
const TAG_FLAG = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;
const cleanPart = (part) => part.replace(HIDDEN, (ch, at, s) => (partOfEmoji(ch, at, s) ? ch : ""));
/** The note as it is kept: line breaks and tabs as spaces, hidden characters out (but those inside emoji), trimmed. */
export function cleanNote(raw) {
    const s = raw.replace(/[\t\n\r]/g, " ");
    let out = "";
    let from = 0;
    for (const m of s.matchAll(TAG_FLAG)) {
        out += cleanPart(s.slice(from, m.index)) + m[0];
        from = m.index + m[0].length;
    }
    return (out + cleanPart(s.slice(from))).trim();
}
/**
 * Whether a note holds a web address: a scheme (`://`), `www.`, or a name with a dot and 2 to 24 letters after it
 * (scam-site.xyz, x.com/abc, t.me, login.verify-gifts.xyz). Plain words stay: "1.5x", "e.g.", "NVDAc", "happy b-day!".
 * Read on the note's compatibility form with marks off, so full-width letters and dots (ｘｙｚ．ｃｏｍ), the ideographic
 * full stop and a dot written out ("scam[.]xyz", "scam (dot) com", "scam dot com") count too.
 */
export function noteHasLink(note) {
    const s = cleanNote(note)
        .normalize("NFKC")
        .replace(/\p{M}/gu, "")
        .replace(/\s*[[({]\s*(?:\.|dot)\s*[\])}]\s*/giu, ".")
        .replace(/\s+dot\s+(?=(\p{L}{2,24})(?![\p{L}\p{N}]))/giu, (m, tld) => (SPACED.has(latin(tld)) ? "." : m));
    if (s.includes("://") || /www\./i.test(s))
        return true;
    // an address by its numbers (45.33.12.9/claim), never a version ("v1.2.3.4")
    if (/(?<![\p{L}\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/u.test(s))
        return true;
    // every dot that follows a letter or digit, read on its own (so "a.bcd.xyz" is read at both dots), the dots of other
    // scripts too. "Mr.Smith", "St.Louis" and "Thanks.See you" are words
    for (const m of s.matchAll(/(?<=[\p{L}\p{N}](\s?))[.。·・۔](\s?)(\p{L}{2,24})(?![\p{L}\p{N}])/gu)) {
        const raw = m[3];
        const dot = m.index ?? 0;
        const after = s[dot + m[0].length];
        let from = dot - m[1].length;
        while (from > 0 && /[\p{L}\p{N}-]/u.test(s[from - 1]))
            from--;
        const host = s.slice(from, dot - m[1].length);
        // the domain read through its lookalike letters when the name or the domain has Latin in it ("scam.cοm" with a Greek
        // ο); a sentence all in another script keeps its own words ("поздравляю.со всем")
        // (or when the whole of it reads as plain Latin: "ѕһор.іо", all Cyrillic lookalikes)
        const tld = TLDS.has(raw.toLowerCase()) || !(/[a-z]/i.test(host + raw) || /^[a-z0-9-]+$/.test(latin(host + raw))) ? raw.toLowerCase() : latin(raw);
        // "freegift.com-claim" is a link, "work.co-op" is not
        if (after === "-" && tld.length < 3)
            continue;
        if (m[1] || m[2]) {
            // a space round the dot: only the SPACED ones, in lower case or all capitals ("scam .com", "scam .COM")
            // (capitals only from 3 letters: "Well played. GG")
            // gg, co, site, online, info and dev only with the space before the dot ("scam .info"; "good game. gg" is words)
            const loose = ["gg", "co", "site", "online", "info", "dev"].includes(tld);
            if (SPACED.has(tld) && (!loose || m[1]) && (raw === raw.toLowerCase() || (raw === raw.toUpperCase() && tld.length >= 3)))
                return true;
            continue;
        }
        // all capitals is a domain however short ("FREEGIFT.CO", "t.ME/claimbot", "SCAM.ME")
        // (an English-word one as in lower case: "THANK YOU.NO REALLY" is words, "SCAM.ME" and "t.ME/x" are not)
        if (raw === raw.toUpperCase() && TLDS.has(tld)) {
            if (!WORDS.has(tld) || after === undefined || after === "/" || [...host].length === 1)
                return true;
            continue;
        }
        if (raw[0] !== raw[0].toLowerCase()) {
            // a capital after the dot reads as a new sentence ("Enjoy.It's yours", "Congrats.Fund", "Web3.Fi"), but for a domain
            // of 3 letters or more that is no word ("Claim.Gift"), or one before a "/" ("FreeGift.Io/claim")
            if (MAIN.has(tld) && tld.length >= 3)
                return true;
            if (after === "/" && TLDS.has(tld))
                return true;
            continue;
        }
        if (WORDS.has(tld)) {
            if (after === undefined || after === "/" || [...host].length === 1)
                return true;
            continue;
        }
        if (TLDS.has(tld))
            return true;
    }
    return false;
}
/** Why a note can't be saved, or null when it can: the one check the form, the route and the agent API share. */
export function noteRefusal(note) {
    return noteHasLink(note) ? NOTE_LINK : null;
}
