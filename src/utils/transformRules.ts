// Deterministic text transformation for dictation (no model involved).
//
// Layers, cheapest first:
//   plain  - fillers, stutters, spacing, capitalisation
//   quick  - plain + spoken numbers to digits (the "tagger" step: it finds the
//            spans to change by rule, and only ever rewrites those spans)
// Smart mode adds a model on top (see cleanupOutput.ts for its verifier).
//
// English only. Callers skip other languages.

export type TransformMode = "plain" | "quick" | "smart";

// "um", "uh", "er" and spelling variants. "like", "so", "you know" are real words, so
// they are never removed by rule.
const FILLER = /(?:u+m+|u+h+|e+r+m+|e+r+|a+h+m+|h+m+)/i;

// Doubled words that are real English. Never collapsed.
const LEGIT_DOUBLES = new Set([
  "that",
  "had",
  "very",
  "no",
  "bye",
  "so",
  "really",
  "well",
  "now",
  "yes",
  "ha",
  "pretty",
  "many",
  "far",
  "more",
  "little",
  "big",
  "good",
  "long",
  "hot",
  "one",
]);

// Words a speaker commonly stumbles on. A run of these is collapsed to one.
const STUTTER_PRONE = new Set(
  "i a an the to and we it in of is my you he she they but or for on at as if our your his her their this with be are was".split(
    " "
  )
);

function collapseStutters(text: string): string {
  // "w-we", "th-the" partial restarts
  let out = text.replace(/\b([A-Za-z])-(\1[A-Za-z]*)\b/gi, "$2");
  out = out.replace(/\b([A-Za-z]{1,3})-(\1[a-z]*)\b/gi, "$2");
  // exact repeats of stutter-prone words: "I I I think" -> "I think"
  out = out.replace(/\b([A-Za-z']+)((?:[,\s]+\1\b)+)/gi, (match, word: string) => {
    const lower = word.toLowerCase();
    if (LEGIT_DOUBLES.has(lower)) return match;
    if (!STUTTER_PRONE.has(lower)) return match;
    return word;
  });
  return out;
}

function removeFillers(text: string): string {
  // ", um," between two clauses keeps one comma
  text = text.replace(new RegExp(`\\s*,\\s*\\b${FILLER.source}\\b\\s*,`, "gi"), ",");
  const re = new RegExp(`(?:\\s*,)?\\s*\\b${FILLER.source}\\b(?:\\s*[,.](?=\\s|$))?`, "gi");
  return text.replace(re, (match, offset: number, whole: string) => {
    // A filler that ended a sentence keeps that period, e.g. "right, um." -> "right."
    const tail = match.trimEnd().endsWith(".") ? "." : "";
    const atStart = offset === 0 || /^\s*$/.test(whole.slice(0, offset));
    return atStart ? "" : tail;
  });
}

const UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALES: Record<string, number> = {
  thousand: 1_000,
  million: 1_000_000,
  billion: 1_000_000_000,
};
const DIGIT_WORDS = new Set([
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
]);

const isNumberWord = (w: string) => w in UNITS || w in TENS || w in SCALES || w === "hundred";

interface Parsed {
  value: number;
  used: number; // tokens consumed
}

// Parses one cardinal number starting at tokens[start] (lowercase words).
function parseCardinal(tokens: string[], start: number): Parsed | null {
  let total = 0;
  let current = 0;
  let i = start;
  let any = false;
  while (i < tokens.length) {
    const w = tokens[i];
    if (w in UNITS) {
      if (current % 10 !== 0 || (current % 100 >= 10 && current % 100 < 20)) break;
      if (
        any &&
        current !== 0 &&
        current % 100 !== 0 &&
        !(current % 100 >= 20 && current % 10 === 0)
      )
        break;
      current += UNITS[w];
    } else if (w in TENS) {
      if (current % 100 !== 0) break;
      current += TENS[w];
    } else if (w === "hundred") {
      if (!any || current === 0 || current >= 100) break;
      current *= 100;
    } else if (w in SCALES) {
      if (!any || (current === 0 && total === 0)) break;
      total += (current || 0) * SCALES[w];
      current = 0;
    } else if (w === "and" && any && i + 1 < tokens.length && isNumberWord(tokens[i + 1])) {
      // "one hundred and five": only when a hundred/scale came before
      const prev = tokens[i - 1];
      if (prev !== "hundred" && !(prev in SCALES)) break;
    } else {
      break;
    }
    any = true;
    i++;
  }
  if (!any) return null;
  // do not end on a dangling "and"
  if (tokens[i - 1] === "and") i--;
  return { value: total + current, used: i - start };
}

const WORD = /[A-Za-z']+/;

function numbersToDigits(text: string): string {
  // Split on spaces, keep punctuation attached to tokens so it can be restored.
  const parts = text.split(/(\s+)/);
  const words: { raw: string; core: string; lead: string; trail: string; space: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const space = parts[i + 1] ?? "";
    const m = raw.match(/^([^A-Za-z0-9']*)(.*?)([^A-Za-z0-9']*)$/s);
    words.push({ raw, lead: m?.[1] ?? "", core: m?.[2] ?? raw, trail: m?.[3] ?? "", space });
  }
  // Expand "twenty-five" into two tokens so the cardinal parser sees both.
  const expanded: typeof words = [];
  for (const w of words) {
    const pieces = w.core.split("-");
    if (pieces.length > 1 && pieces.every((p) => isNumberWord(p.toLowerCase()))) {
      pieces.forEach((p, idx) =>
        expanded.push({
          raw: p,
          core: p,
          lead: idx === 0 ? w.lead : "",
          trail: idx === pieces.length - 1 ? w.trail : "",
          space: idx === pieces.length - 1 ? w.space : "-",
        })
      );
    } else {
      expanded.push(w);
    }
  }
  const lower = expanded.map((w) => w.core.toLowerCase());
  const out: string[] = [];
  let i = 0;
  const NUM_FOLLOW_ONE = /^(?:of|more|another|thing|time|day)$/i;
  while (i < expanded.length) {
    const w = expanded[i];
    const lw = lower[i];
    if (!isNumberWord(lw) || !WORD.test(w.core)) {
      out.push(w.lead + w.core + w.trail + w.space);
      i++;
      continue;
    }
    // A run of three or more single digits ("five five five one two") is a digit string.
    let j = i;
    while (
      j < expanded.length &&
      DIGIT_WORDS.has(lower[j]) &&
      (j === i || expanded[j - 1].trail === "")
    )
      j++;
    if (j - i >= 3) {
      const digits = lower
        .slice(i, j)
        .map((d) => String(UNITS[d]))
        .join("");
      out.push(w.lead + digits + expanded[j - 1].trail + expanded[j - 1].space);
      i = j;
      continue;
    }
    // Years: nineteen/twenty followed by a two-digit number ("twenty twenty six").
    if (lw === "nineteen" || lw === "twenty") {
      const rest = lower[i + 1] !== undefined ? parseCardinal(lower, i + 1) : null;
      const nextIsOh = lower[i + 1] === "oh" && lower[i + 2] in UNITS && UNITS[lower[i + 2]] < 10;
      if (nextIsOh) {
        const year = (lw === "nineteen" ? 1900 : 2000) + UNITS[lower[i + 2]];
        out.push(w.lead + String(year) + expanded[i + 2].trail + expanded[i + 2].space);
        i += 3;
        continue;
      }
      if (rest && rest.value >= 10 && rest.value <= 99 && expanded[i].trail === "") {
        const year = (lw === "nineteen" ? 19 : 20) * 100 + rest.value;
        const last = expanded[i + rest.used];
        out.push(w.lead + String(year) + last.trail + last.space);
        i += 1 + rest.used;
        continue;
      }
    }
    const parsed = parseCardinal(lower, i);
    if (!parsed) {
      out.push(w.lead + w.core + w.trail + w.space);
      i++;
      continue;
    }
    // "one" on its own is usually a pronoun ("one of them", "no one").
    const prevWord = i > 0 ? lower[i - 1] : "";
    if (parsed.used === 1 && lw === "one") {
      const next = lower[i + 1] ?? "";
      const unitNext =
        /^(?:percent|dollars?|hours?|minutes?|seconds?|days?|weeks?|months?|years?|times|am|pm|k)$/;
      if (!unitNext.test(next) || prevWord === "no" || NUM_FOLLOW_ONE.test(next)) {
        out.push(w.lead + w.core + w.trail + w.space);
        i++;
        continue;
      }
    }
    const last = expanded[i + parsed.used - 1];
    let value = String(parsed.value);
    let consumed = parsed.used;
    let trail = last.trail;
    let space = last.space;
    // decimals: "three point five"
    if (lower[i + consumed] === "point" && last.trail === "") {
      const frac: string[] = [];
      let k = i + consumed + 1;
      while (k < expanded.length && lower[k] in UNITS && UNITS[lower[k]] < 10) {
        frac.push(String(UNITS[lower[k]]));
        if (expanded[k].trail !== "") {
          k++;
          break;
        }
        k++;
      }
      if (frac.length > 0) {
        value += "." + frac.join("");
        consumed = k - i;
        trail = expanded[k - 1].trail;
        space = expanded[k - 1].space;
      }
    }
    // percent / dollars
    const nextWord = lower[i + consumed];
    if (nextWord === "percent" && trail === "") {
      value += "%";
      trail = expanded[i + consumed].trail;
      space = expanded[i + consumed].space;
      consumed++;
    } else if ((nextWord === "dollars" || nextWord === "dollar") && trail === "") {
      value = "$" + value;
      trail = expanded[i + consumed].trail;
      space = expanded[i + consumed].space;
      consumed++;
    }
    out.push(w.lead + value + trail + space);
    i += consumed;
  }
  return out.join("");
}

function tidy(text: string): string {
  let out = text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,{2,}/g, ",")
    .replace(/([,;:])\s*([.!?])/g, "$2")
    .replace(/(^|[\n])[ \t]+/g, "$1")
    .trim();
  // standalone "i" and its contractions
  out = out.replace(/\bi\b(?=['’]|\s|[,.!?;:]|$)/g, "I");
  // capitalise the first letter and the one after . ? !
  out = out.replace(/^([a-z])/, (c) => c.toUpperCase());
  out = out.replace(/([.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
  return out;
}

export function applyTransformRules(text: string, mode: TransformMode = "quick"): string {
  if (typeof text !== "string" || !text.trim()) return text;
  let out = text;
  out = removeFillers(out);
  out = collapseStutters(out);
  if (mode !== "plain") out = numbersToDigits(out);
  return tidy(out);
}

// Rules are written for English. Auto-detect or unknown counts as English only when
// the text is Latin script.
export function transformRulesApply(language?: string | null, text?: string): boolean {
  if (language && !/^en\b|^en[-_]/i.test(language)) return false;
  return !text || !/[^\u0000-ɏ -⁯]/u.test(text);
}
