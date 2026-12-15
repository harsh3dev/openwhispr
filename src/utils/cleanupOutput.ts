import logger from "./logger";

const wordSegmenter = new Intl.Segmenter("und", { granularity: "word" });
const cleanupLabel =
  /^(?:Cleaned transcript:|\*\*Cleaned transcript:\*\*|\*\*Cleaned transcript\*\*:)$/i;

function comparisonTokens(text: string): string[] {
  // Keep contractions as one word when punctuation is discarded.
  const normalized = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]/gu, "")
    .replace(/\p{P}/gu, " ");
  return Array.from(wordSegmenter.segment(normalized))
    .filter((segment) => segment.isWordLike)
    .map((segment) => segment.segment);
}

export function assertValidCleanupOutput(rawText: string, output: string): void {
  // Collapse stutters ("the the") so they don't read as saying a word twice.
  const originalTokens = comparisonTokens(rawText).filter(
    (token, index, all) => token !== all[index - 1]
  );
  const tokens: string[] = [];
  for (const line of output.split(/\r?\n/u)) {
    if (cleanupLabel.test(line.trim())) continue;
    for (const token of comparisonTokens(line)) tokens.push(token);
  }

  const halfLength = tokens.length / 2;
  if (!Number.isInteger(halfLength) || halfLength < 6) return;
  const copy = tokens.slice(0, halfLength);
  if (!copy.every((token, index) => token === tokens[index + halfLength])) return;
  // A speaker who really said it twice said most of its words twice: each word
  // in the copy uses up two of its occurrences in the raw transcript.
  const rawCounts = new Map<string, number>();
  for (const token of originalTokens) rawCounts.set(token, (rawCounts.get(token) ?? 0) + 1);
  let saidTwice = 0;
  for (const token of copy) {
    const remaining = rawCounts.get(token) ?? 0;
    if (remaining < 2) continue;
    rawCounts.set(token, remaining - 2);
    saidTwice++;
  }
  if (saidTwice * 2 > halfLength) return;

  logger.logReasoning("CLEANUP_OUTPUT_REJECTED", {
    reason: "duplicated_transcript",
    inputLength: rawText.length,
    outputLength: output.length,
  });
  throw Object.assign(
    new Error("AI cleanup repeated the transcript. The original text was kept."),
    {
      code: "CLEANUP_OUTPUT_INVALID",
      messageKey: "hooks.audioRecording.errorDescriptions.cleanupDuplicated",
    }
  );
}

const FILLER_WORDS = new Set(
  "um uh er erm ah hmm mm mhm like so yeah okay ok well right".split(" ")
);
// An empty answer is right when the speech was only filler, so it takes this
// many other words before it reads as a failure.
const MIN_SPOKEN_WORDS_FOR_EMPTY_CHECK = 4;
// Cleanup removes words far more often than it adds them. Short dictations can
// still grow a lot in proportion (spelled-out numbers, expanded shorthand).
const RUNAWAY_WORD_RATIO = 1.5;
const RUNAWAY_MIN_WORDS = 8;

/**
 * A wider check than assertValidCleanupOutput, for models with a cleanup prompt
 * profile: rejects an empty answer to real speech and an answer far longer than
 * what was said (a runaway repeat, or the model answering instead of cleaning).
 * Throws the same error code, so the raw text is kept and the notice is raised.
 */
export function assertPlausibleCleanupOutput(rawText: string, output: string): void {
  const rawTokens = comparisonTokens(rawText);
  const outputTokens = comparisonTokens(output);

  let reason: string;
  let message: string;
  let messageKey: string | undefined;
  if (outputTokens.length === 0) {
    const spoken = rawTokens.filter((token) => !FILLER_WORDS.has(token)).length;
    if (spoken < MIN_SPOKEN_WORDS_FOR_EMPTY_CHECK) return;
    reason = "empty_output";
    message = "AI cleanup returned nothing. The original text was kept.";
    messageKey = "hooks.audioRecording.errorDescriptions.cleanupEmptyReply";
  } else if (
    outputTokens.length > RUNAWAY_MIN_WORDS &&
    outputTokens.length > rawTokens.length * RUNAWAY_WORD_RATIO
  ) {
    reason = "runaway_output";
    // English only for now: the one profiled model is English only.
    message = "AI cleanup returned far more text than was dictated. The original text was kept.";
  } else if (isAssistantReply(rawTokens, outputTokens)) {
    reason = "assistant_reply";
    message = "AI cleanup answered instead of cleaning. The original text was kept.";
  } else if (hasInventedContent(rawTokens, outputTokens)) {
    reason = "invented_content";
    message = "AI cleanup added words that were not dictated. The original text was kept.";
  } else {
    return;
  }

  logger.logReasoning("CLEANUP_OUTPUT_REJECTED", {
    reason,
    inputLength: rawText.length,
    outputLength: output.length,
  });
  throw Object.assign(new Error(message), {
    code: "CLEANUP_OUTPUT_INVALID",
    ...(messageKey ? { messageKey } : {}),
  });
}

// Smart-mode verifier. A small model can follow an instruction hidden in the dictation
// or add its own words; both change what the speaker said, so the raw text wins.
const ASSISTANT_OPENERS = [
  ["sure"],
  ["certainly"],
  ["here", "is"],
  ["here", "are"],
  ["heres"],
  ["as", "an", "ai"],
  ["i", "cannot"],
  ["i", "can", "t"],
  ["im", "sorry"],
];
const NEUTRAL_WORDS = new Set(
  "a an the to of and or is are was were be been i you it we they in on at for with not will would have has had do does".split(
    " "
  )
);
const INVENTED_MIN_WORDS = 5;
const INVENTED_MAX_RATIO = 0.35;

function isAssistantReply(rawTokens: string[], outputTokens: string[]): boolean {
  return ASSISTANT_OPENERS.some(
    (opener) =>
      opener.every((word, index) => outputTokens[index] === word) &&
      !opener.every((word, index) => rawTokens[index] === word)
  );
}

function hasInventedContent(rawTokens: string[], outputTokens: string[]): boolean {
  const known = new Set(rawTokens);
  const invented = outputTokens.filter(
    (token) => !known.has(token) && !/^\d/.test(token) && !NEUTRAL_WORDS.has(token)
  );
  return (
    invented.length >= INVENTED_MIN_WORDS &&
    invented.length / outputTokens.length > INVENTED_MAX_RATIO
  );
}

const COMBINED_TRUNCATION_MIN_SPOKEN_WORDS = 60;
const COMBINED_TRUNCATION_MIN_RATIO = 0.25;

/**
 * Safety net for inline streaming-gateway cleanup: if a multi-sentence dictation
 * comes back far shorter than spoken (e.g. a partial-session slice), return false
 * so audioManager seamlessly falls back to /api/reason on the full transcript
 * without raising an error toast or blocking genuine self-corrections.
 */
export function isPlausibleCombinedCleanup(rawText: string, cleanupText: string): boolean {
  const spokenCount = comparisonTokens(rawText).filter((token) => !FILLER_WORDS.has(token)).length;
  if (spokenCount < COMBINED_TRUNCATION_MIN_SPOKEN_WORDS) return true;
  const outputTokens = comparisonTokens(cleanupText);
  return outputTokens.length >= spokenCount * COMBINED_TRUNCATION_MIN_RATIO;
}
