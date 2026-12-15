/** Short language codes and keyword matching. No network, no Whisper. */

const ISO3: Record<string, string> = {
  eng: "en",
  spa: "es",
  jpn: "ja",
  fra: "fr",
  fre: "fr",
  deu: "de",
  ger: "de",
  ita: "it",
  por: "pt",
  rus: "ru",
  kor: "ko",
  zho: "zh",
  chi: "zh",
  cmn: "zh",
  ara: "ar",
  hin: "hi",
  nld: "nl",
  dut: "nl",
  pol: "pl",
  swe: "sv",
  nor: "no",
  dan: "da",
  fin: "fi",
  tur: "tr",
  ell: "el",
  gre: "el",
  heb: "he",
  tha: "th",
  vie: "vi",
  ind: "id",
  ukr: "uk",
  ces: "cs",
  cze: "cs",
  hun: "hu",
  ron: "ro",
  rum: "ro",
  cat: "ca",
  eus: "eu",
  baq: "eu",
  glg: "gl",
};

const REJECT = new Set(["und", "un", "xx", "zxx", "mul", "mis", "undetermined", "unknown", "null", "none"]);

/** Token → language. `hi` is hearing-impaired, not Hindi (`hin` / `hindi`). */
const LANG_TOKEN = new Map<string, string>([
  ["english", "en"],
  ["ingles", "en"],
  ["eng", "en"],
  ["en", "en"],
  ["spanish", "es"],
  ["espanol", "es"],
  ["castellano", "es"],
  ["latino", "es"],
  ["latina", "es"],
  ["lat", "es"],
  ["spa", "es"],
  ["esp", "es"],
  ["es", "es"],
  ["japanese", "ja"],
  ["japones", "ja"],
  ["jpn", "ja"],
  ["ja", "ja"],
  ["jp", "ja"],
  ["portuguese", "pt"],
  ["portugues", "pt"],
  ["brazilian", "pt"],
  ["brasileiro", "pt"],
  ["por", "pt"],
  ["pt", "pt"],
  ["pob", "pt"],
  ["french", "fr"],
  ["francais", "fr"],
  ["fra", "fr"],
  ["fre", "fr"],
  ["fr", "fr"],
  ["german", "de"],
  ["deutsch", "de"],
  ["deu", "de"],
  ["ger", "de"],
  ["de", "de"],
  ["italian", "it"],
  ["italiano", "it"],
  ["ita", "it"],
  ["korean", "ko"],
  ["kor", "ko"],
  ["ko", "ko"],
  ["chinese", "zh"],
  ["mandarin", "zh"],
  ["cantonese", "zh"],
  ["zho", "zh"],
  ["chi", "zh"],
  ["zh", "zh"],
  ["russian", "ru"],
  ["rus", "ru"],
  ["ru", "ru"],
  ["arabic", "ar"],
  ["ara", "ar"],
  ["ar", "ar"],
  ["hindi", "hi"],
  ["hin", "hi"],
  ["dutch", "nl"],
  ["nld", "nl"],
  ["nl", "nl"],
  ["polish", "pl"],
  ["pol", "pl"],
  ["pl", "pl"],
  ["swedish", "sv"],
  ["swe", "sv"],
  ["sv", "sv"],
  ["norwegian", "no"],
  ["nor", "no"],
  ["danish", "da"],
  ["dan", "da"],
  ["da", "da"],
  ["finnish", "fi"],
  ["fin", "fi"],
  ["fi", "fi"],
  ["turkish", "tr"],
  ["tur", "tr"],
  ["tr", "tr"],
  ["greek", "el"],
  ["ell", "el"],
  ["el", "el"],
  ["hebrew", "he"],
  ["heb", "he"],
  ["he", "he"],
  ["thai", "th"],
  ["tha", "th"],
  ["th", "th"],
  ["vietnamese", "vi"],
  ["vie", "vi"],
  ["vi", "vi"],
  ["indonesian", "id"],
  ["ind", "id"],
  ["ukrainian", "uk"],
  ["ukr", "uk"],
  ["uk", "uk"],
  ["czech", "cs"],
  ["ces", "cs"],
  ["cs", "cs"],
  ["hungarian", "hu"],
  ["hun", "hu"],
  ["hu", "hu"],
  ["romanian", "ro"],
  ["ron", "ro"],
  ["ro", "ro"],
  ["catalan", "ca"],
  ["cat", "ca"],
  ["ca", "ca"],
  ["basque", "eu"],
  ["euskera", "eu"],
  ["eus", "eu"],
  ["eu", "eu"],
  ["galician", "gl"],
  ["glg", "gl"],
  ["gl", "gl"],
]);

const DISPLAY: Record<string, string> = {
  en: "Inglés",
  es: "Español",
  ja: "Japonés",
  pt: "Portugués",
  fr: "Francés",
  de: "Alemán",
  it: "Italiano",
  ko: "Coreano",
  zh: "Chino",
  ru: "Ruso",
  ar: "Árabe",
  hi: "Hindi",
  nl: "Neerlandés",
  pl: "Polaco",
  sv: "Sueco",
  no: "Noruego",
  da: "Danés",
  fi: "Finés",
  tr: "Turco",
  el: "Griego",
  he: "Hebreo",
  th: "Tailandés",
  vi: "Vietnamita",
  id: "Indonesio",
  uk: "Ucraniano",
  cs: "Checo",
  hu: "Húngaro",
  ro: "Rumano",
  ca: "Catalán",
  eu: "Euskera",
  gl: "Gallego",
};

const STOP: Record<string, Set<string>> = {
  en: words("the and you that with have this just what your know they was were been from not but she him her are for about there would could dont its his their them said like when have been people other"),
  es: words("que los las del una para esta como pero porque tambien estaba tiene cuando donde usted gracias ahora nada todo bien aqui esto muy hay era fue sus mas estaba hacer usted nada gracias porque"),
  pt: words("voce obrigado muito entao isto gente coisa nao tambem estava quando porque uma para mais aqui bem pra entao voces obrigada"),
  fr: words("vous cette sont avec dans pour nous elle mais cest pas une les des qui sur plus fait tout bien comme etait etre"),
  de: words("und der die das nicht ich ein sie mit den auf ist auch von dem wir aber wenn haben eine dich nicht schon"),
  it: words("che non per una con sono come questa questo della alla perche anche quando tutto bene degli sono stato questa"),
};

function words(list: string): Set<string> {
  return new Set(list.split(/\s+/));
}

export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

export function tokenize(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** `eng`, `en-US`, `es_419` → `en` / `es`. Empty, und, or unknown → null. */
export function normalizeLang(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const folded = fold(raw).replace(/_/g, "-").trim();
  if (!folded || REJECT.has(folded)) return null;
  const primary = folded.split("-")[0] || "";
  if (!primary || REJECT.has(primary)) return null;
  if (ISO3[primary]) return ISO3[primary];
  if (/^[a-z]{2}$/.test(primary)) return primary;
  return null;
}

/** Unique language codes in token order. Zero or several means the string does not name one language. */
export function languagesInText(text: string): string[] {
  const found: string[] = [];
  for (const token of tokenize(text)) {
    const code = LANG_TOKEN.get(token);
    if (code && !found.includes(code)) found.push(code);
  }
  return found;
}

export function cuesInText(text: string): { forced: boolean; hearingImpaired: boolean; isDefault: boolean } {
  const tokens = new Set(tokenize(text));
  return {
    forced: tokens.has("forced"),
    hearingImpaired: tokens.has("hi") || tokens.has("sdh") || tokens.has("cc"),
    isDefault: tokens.has("default"),
  };
}

function keywordLang(text: string): string | null {
  const found = languagesInText(text);
  return found.length === 1 ? found[0] : null;
}

/**
 * Cheap language id for a subtitle sample. Scripts first, then stopwords.
 * Returns null when the sample is short or tied. Not used for audio.
 */
export function detectTextLanguage(raw: string): string | null {
  const kana = raw.match(/[\u3040-\u30ff]/g)?.length || 0;
  const hangul = raw.match(/[\uac00-\ud7af]/g)?.length || 0;
  const cjk = raw.match(/[\u4e00-\u9fff]/g)?.length || 0;
  if (kana >= 3) return "ja";
  if (hangul >= 3) return "ko";
  if (cjk >= 4 && kana === 0) return "zh";

  const tokens = tokenize(raw).filter((token) => token.length >= 3 && !/^\d+$/.test(token));
  if (tokens.length < 8) return null;
  const scores = new Map<string, number>();
  for (const [code, set] of Object.entries(STOP)) {
    let n = 0;
    for (const token of tokens) if (set.has(token)) n += 1;
    scores.set(code, n);
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  const second = ranked[1]?.[1] ?? 0;
  if (!best || best[1] < 4 || best[1] < second + 2) return null;
  return best[0];
}

export type LangHit = {
  language: string | null;
  from: "tag" | "keyword" | "detect" | "none";
  forced: boolean;
  hearingImpaired: boolean;
  isDefault: boolean;
};

/**
 * Tag → keywords in the track title → keywords in the filename → text sample.
 * Filename keywords apply only when they name a single language (`ENG.SPA` does not).
 * `flagText` is where forced / SDH / default are read. Pass the track title for
 * embedded tracks so the video filename cannot flag every stream.
 */
export function resolveLanguage(input: {
  tag?: string | null;
  title?: string | null;
  filename?: string | null;
  text?: string | null;
  flagText?: string | null;
}): LangHit {
  const flags = cuesInText(input.flagText ?? `${input.title || ""} ${input.filename || ""}`);
  const base = {
    forced: flags.forced,
    hearingImpaired: flags.hearingImpaired,
    isDefault: flags.isDefault,
  };
  const fromTag = normalizeLang(input.tag);
  if (fromTag) return { language: fromTag, from: "tag", ...base };
  const fromTitle = keywordLang(input.title || "");
  if (fromTitle) return { language: fromTitle, from: "keyword", ...base };
  const fromFile = keywordLang(input.filename || "");
  if (fromFile) return { language: fromFile, from: "keyword", ...base };
  const detected = input.text ? detectTextLanguage(input.text) : null;
  if (detected) return { language: detected, from: "detect", ...base };
  return { language: null, from: "none", ...base };
}

export function languageName(code: string | null): string | null {
  if (!code) return null;
  return DISPLAY[code] || code.toUpperCase();
}

export function trackLabel(
  language: string | null,
  title: string | null,
  extra: { forced?: boolean; hearingImpaired?: boolean },
  fallback: string
): string {
  const base = languageName(language);
  const clean = title?.trim() || "";
  const onlyLang = clean ? languagesInText(clean).length === 1 && tokenize(clean).every((token) => LANG_TOKEN.has(token)) : false;
  const parts: string[] = [];
  if (clean && !onlyLang) parts.push(clean);
  if (extra.forced && !/\bforced\b/i.test(clean)) parts.push("Forced");
  if (extra.hearingImpaired && !/\b(sdh|hi|cc)\b/i.test(clean)) parts.push("SDH");
  const suffix = parts.length ? ` (${parts.join(", ")})` : "";
  if (base) return `${base}${suffix}`;
  if (clean) return clean;
  return fallback;
}
