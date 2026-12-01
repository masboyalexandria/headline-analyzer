#!/usr/bin/env node
// Headline Analyzer — deterministic headline scorer. Zero dependencies, no network.
// Published formula (v1.0): 100 points across 7 factors, minus clickbait penalty.
//   Length 20 · Power words 20 · Numbers 15 · Structure 15 · Sentiment balance 10
//   Readability 10 · Specificity 10 · Clickbait penalty up to -20 · Floor 0
// Lexicon-based, English only. A score is a structural estimate, not a click guarantee.

import { readFileSync, writeFileSync, existsSync } from "node:fs";

const FORMULA_VERSION = "1.0";

// ---- Lexicons (published; counts are emitted in JSON meta) ----
// Power words: curiosity / utility / action framing (size emitted in JSON meta).
const POWER_WORDS = [
  "free","proven","secret","instant","ultimate","essential","complete","powerful",
  "easy","fast","quick","simple","guaranteed","exclusive","new","best","top",
  "first","discover","unlock","boost","grow","save","win","master","guide",
  "checklist","template","toolkit","playbook","blueprint","formula","system",
  "method","strategy","tips","tricks","mistakes","avoid","stop","start","build",
  "create","launch","write","catch","find","ranked","ready","steal","skip",
  "learn","get","make","fix","check","audit","score","rank","compare","choose",
  "step","steps","ways","reasons","rules","secrets","hacks","examples","ideas",
  "results","money","time","safe","smart","effective","winning","trusted",
  "reliable","exact","real","live","instantly","finally","now","today","never",
  "always","without","before","after","actually",
];
// Note: "actually" is counted as vague below, not power — removed at load to keep lists disjoint.
const POWER = new Set(POWER_WORDS.filter((w) => w !== "actually"));

const POSITIVE = new Set([
  "best","great","easy","fast","free","proven","ultimate","powerful","simple",
  "complete","essential","instant","exclusive","winning","smart","effective",
  "successful","perfect","amazing","brilliant","excellent","love","happy","safe",
  "trusted","reliable","growth","save","boost","unlock","discover","master",
  "ready","real","live","win","new","top","good","better","strong","clean",
]);
const NEGATIVE = new Set([
  "mistake","mistakes","fail","failure","failing","wrong","bad","worst","avoid",
  "stop","never","lose","losing","broken","costing","cost","risk","risks",
  "problem","problems","error","errors","pain","hard","difficult","slow",
  "waste","wasted","leak","leaks","secret","secrets","blocker","blockers",
  "nits","skip","won't","wont","can't","cant","don't","dont","no","not",
]);
const VAGUE = new Set([
  "things","thing","stuff","very","really","just","quite","rather","somewhat",
  "various","something","anything","everything","somehow","maybe","probably",
  "basically","literally","actually","nice","lots","lot","many","several",
  "some","any","more","most",
]);
const CLICKBAIT_PHRASES = [
  "you won't believe","you wont believe","shocking","one weird trick","weird trick",
  "doctors hate","mind-blowing","mind blowing","jaw-dropping","jaw dropping",
  "this one trick","what happened next","will shock you","unbelievable",
  "they don't want you to know","they dont want you to know","gone wrong",
  "epic fail","click here","you need to see","before it's too late",
  "before its too late","number 7 will","insane","crazy",
];
const NUMBER_WORDS = new Set([
  "one","two","three","four","five","six","seven","eight","nine","ten","eleven",
  "twelve","first","second","third","fourth","fifth","dozen","hundred","thousand",
]);
const STOPWORDS = new Set([
  "a","an","the","and","or","but","of","to","in","on","for","with","from","by",
  "at","as","is","are","be","your","you","it","its","this","that","not","no",
  "like","do","does","how","why","what","when","which","can","will","into",
  "over","under","per","via","than","then","so","if","out","up","down",
]);
const VERBS = new Set([
  "write","catch","find","build","get","learn","steal","skip","rank","fix",
  "make","create","launch","grow","save","boost","unlock","discover","master",
  "audit","check","compare","choose","start","stop","avoid","use","read",
  "cited","ranked","costing","start",
]);

// ---- Text helpers ----
function charCount(s) { return [...s].length; }
function rawWords(s) { return s.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []; }
function lexTokens(s) {
  const out = [];
  for (const w of rawWords(s)) {
    for (const part of w.toLowerCase().replace(/’/g, "'").split("-")) {
      if (part) out.push(part);
    }
  }
  return out;
}
function countSyllables(word) {
  if (/^\d/.test(word)) return 1; // "10" is spoken as one syllable ("ten")
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  let count = 0, prevVowel = false;
  for (const ch of w) {
    const isVowel = "aeiouy".includes(ch);
    if (isVowel && !prevVowel) count++;
    prevVowel = isVowel;
  }
  if (w.endsWith("e") && !w.endsWith("le") && count > 1) count--;
  if (w.endsWith("ed") && count > 1 && !"td".includes(w[w.length - 3] || "")) count--;
  return Math.max(1, count);
}
function titleCaseWord(w) { return w ? w[0].toUpperCase() + w.slice(1) : w; }
function smartTitle(phrase) {
  const small = new Set(["and","or","by","from","with","to","of","for","in","on","a","an","the","at","per","via"]);
  return phrase.split(" ").map((w, i) => {
    if (!w) return w;
    if (/^[A-Z0-9&+]+$/.test(w)) return w; // keep acronyms: README, APY, SEO, AI
    if (i > 0 && small.has(w.toLowerCase().replace(/[^a-z]/g, ""))) return w.toLowerCase();
    return titleCaseWord(w);
  }).join(" ");
}
function lowerFirst(s) { return s ? s[0].toLowerCase() + s.slice(1) : s; }
function contentWords(phrase) {
  return rawWords(phrase).filter((w) => {
    const t = w.toLowerCase().replace(/’/g, "'");
    return !STOPWORDS.has(t) && t.replace(/[^a-z0-9]/g, "").length >= 2;
  });
}

// ---- Scoring ----
function scoreHeadline(headlineRaw, withRewrites = true) {
  const headline = String(headlineRaw).trim().replace(/\s+/g, " ");
  const chars = charCount(headline);
  const words = rawWords(headline);
  const tokens = lexTokens(headline);
  const wordCount = tokens.length; // hyphenated compounds count as their parts
  const lower = headline.toLowerCase().replace(/’/g, "'");

  // Length (20): 40–70 chars sweet spot, word-count adjustment.
  let lengthScore;
  if (chars === 0) lengthScore = 0;
  else if (chars >= 40 && chars <= 70) lengthScore = 20;
  else if ((chars >= 30 && chars < 40) || (chars > 70 && chars <= 85)) lengthScore = 16;
  else if ((chars >= 20 && chars < 30) || (chars > 85 && chars <= 100)) lengthScore = 12;
  else if ((chars >= 10 && chars < 20) || (chars > 100 && chars <= 120)) lengthScore = 8;
  else lengthScore = 4;
  let wordAdjustment = 0;
  if (wordCount > 0 && (wordCount < 4 || wordCount > 16)) wordAdjustment = -2;
  lengthScore = Math.max(0, Math.min(20, lengthScore + wordAdjustment));

  // Power words (20): 0→4, 1→12, 2→16, 3+→20 (distinct).
  const powerFound = [...new Set(tokens.filter((t) => POWER.has(t)))];
  const powerScore = powerFound.length === 0 ? 4 : powerFound.length === 1 ? 12 : powerFound.length === 2 ? 16 : 20;

  // Numbers (15): digit 15, number word 10, none 0.
  const digitTokens = words.filter((w) => /\d/.test(w));
  const numberWordFound = [...new Set(tokens.filter((t) => NUMBER_WORDS.has(t)))];
  const numberScore = digitTokens.length > 0 ? 15 : numberWordFound.length > 0 ? 10 : 0;

  // Structure (15): colon 8, question mark 7 (question-word opening without "?" = 3).
  const hasColon = headline.includes(":");
  const hasQuestionMark = headline.includes("?");
  const firstToken = tokens[0] || "";
  const questionWordOpening = ["how","why","what","when","which","can","do","does","is","are"].includes(firstToken)
    || /:\s*(how|why|what|when|which|can|do|does|is|are)\b/i.test(headline);
  let structureScore = (hasColon ? 8 : 0) + (hasQuestionMark ? 7 : questionWordOpening ? 3 : 0);
  structureScore = Math.min(15, structureScore);

  // Sentiment balance (10).
  const posFound = [...new Set(tokens.filter((t) => POSITIVE.has(t)))];
  const negFound = [...new Set(tokens.filter((t) => NEGATIVE.has(t)))];
  let sentimentScore, sentimentFlag;
  if (posFound.length > 0 && negFound.length > 0) {
    sentimentScore = posFound.length >= 4 ? 7 : 10;
    sentimentFlag = posFound.length >= 4 ? "hype-leaning (4+ positive, some negative)" : "balanced (positive + negative/pain)";
  } else if (posFound.length >= 3) { sentimentScore = 4; sentimentFlag = "all-hype (3+ positive, no pain/negative)"; }
  else if (posFound.length >= 1) { sentimentScore = 8; sentimentFlag = "positive-led"; }
  else if (negFound.length >= 3) { sentimentScore = 3; sentimentFlag = "all-negative (3+ negative, no positive)"; }
  else if (negFound.length >= 1) { sentimentScore = 7; sentimentFlag = "pain-led"; }
  else { sentimentScore = 5; sentimentFlag = "neutral (no sentiment words)"; }

  // Readability (10): Flesch Reading Ease + Flesch-Kincaid grade estimate.
  const sentences = Math.max(1, (headline.match(/[.!?]+/g) || []).length);
  const syllables = tokens.reduce((sum, w) => sum + countSyllables(w), 0);
  const avgWordLength = wordCount ? tokens.reduce((s, w) => s + w.replace(/[^A-Za-z0-9]/g, "").length, 0) / wordCount : 0;
  const syllPerWord = wordCount ? syllables / wordCount : 0;
  const wordsPerSentence = wordCount / sentences;
  const fleschEase = wordCount ? 206.835 - 1.015 * wordsPerSentence - 84.6 * syllPerWord : 0;
  const fkGrade = wordCount ? 0.39 * wordsPerSentence + 11.8 * syllPerWord - 15.59 : 0;
  let readabilityScore;
  if (!wordCount) readabilityScore = 0;
  else if (wordCount < 4) {
    // Flesch sentence-length term is meaningless under 4 words; score syllable density only.
    readabilityScore = syllPerWord <= 1.4 ? 8 : syllPerWord <= 1.8 ? 6 : 4;
  }
  else if (fleschEase >= 60 && fleschEase <= 80) readabilityScore = 10;
  else if ((fleschEase >= 50 && fleschEase < 60) || (fleschEase > 80 && fleschEase <= 90)) readabilityScore = 8;
  else if ((fleschEase >= 40 && fleschEase < 50) || (fleschEase > 90 && fleschEase <= 100)) readabilityScore = 6;
  else if (fleschEase >= 30 && fleschEase < 40) readabilityScore = 4;
  else readabilityScore = 2;

  // Specificity (10): -2 per distinct vague word.
  const vagueFound = [...new Set(tokens.filter((t) => VAGUE.has(t)))];
  const specificityScore = Math.max(0, 10 - 2 * vagueFound.length);

  // Clickbait penalty: -8 per distinct phrase (cap -20), -4 for "!!" pileup.
  const clickbaitFound = CLICKBAIT_PHRASES.filter((p) => lower.includes(p));
  let clickbaitPenalty = Math.min(20, 8 * clickbaitFound.length);
  const exclamations = (headline.match(/!/g) || []).length;
  if (exclamations >= 2) clickbaitPenalty = Math.min(20, clickbaitPenalty + 4);

  const subtotal = lengthScore + powerScore + numberScore + structureScore + sentimentScore + readabilityScore + specificityScore;
  const score = Math.max(0, Math.min(100, subtotal - clickbaitPenalty));
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";

  const factors = {
    length: { score: lengthScore, max: 20, chars, words: wordCount, sweetSpot: "40-70 chars", wordAdjustment },
    powerWords: { score: powerScore, max: 20, found: powerFound, distinct: powerFound.length },
    numbers: { score: numberScore, max: 15, digits: digitTokens, numberWords: numberWordFound },
    structure: { score: structureScore, max: 15, colon: hasColon, questionMark: hasQuestionMark, questionWordOpening },
    sentiment: { score: sentimentScore, max: 10, positive: posFound, negative: negFound, flag: sentimentFlag },
    readability: {
      score: readabilityScore, max: 10,
      fleschEase: Math.round(fleschEase * 10) / 10,
      fkGrade: Math.round(fkGrade * 10) / 10,
      avgWordLength: Math.round(avgWordLength * 100) / 100,
      syllables, syllablesPerWord: Math.round(syllPerWord * 100) / 100,
    },
    specificity: { score: specificityScore, max: 10, vagueFound },
    clickbait: { penalty: clickbaitPenalty, found: clickbaitFound, exclamations },
  };

  // Top 3 fixes, ordered by points lost.
  const fixCandidates = [
    { lost: 20 - lengthScore, text: chars < 40
      ? `Lengthen to the 40–70 char sweet spot (now ${chars} chars / ${wordCount} words): add the outcome or audience after a colon instead of stopping at the topic.`
      : `Trim to the 40–70 char sweet spot (now ${chars} chars / ${wordCount} words): cut filler words first, keep topic + outcome.` },
    { lost: 20 - powerScore, text: `Add 1–2 power words that fit the claim you can defend (e.g. proven, ready, exact, free — only if true). Found now: ${powerFound.length ? powerFound.join(", ") : "none"}.` },
    { lost: 15 - numberScore, text: "Add a concrete number you can defend (count, %, time, price) — a digit scores 15, a number word 10. Use [X] as a placeholder until you have the real figure; never invent one." },
    { lost: 15 - structureScore, text: hasColon
      ? "Keep the colon, add a question form after it (\"…: How Do You …?\") to earn the question-structure points."
      : "Add structure: \"Topic: Outcome\" (colon, +8) or a genuine question (\"…?\", +7). Both together earn the full 15." },
    { lost: 10 - sentimentScore, text: `Rebalance sentiment (${sentimentFlag}). Pair one benefit word with one pain word (e.g. "Catch Secrets Before You Commit") instead of pure hype or pure negativity.` },
    { lost: 10 - readabilityScore, text: `Improve readability (Flesch ease ${factors.readability.fleschEase}, avg word ${factors.readability.avgWordLength} chars): swap the longest words for shorter equivalents and keep one idea per headline.` },
    { lost: 10 - specificityScore, text: vagueFound.length
      ? `Replace vague words (${vagueFound.join(", ")}) with a specific noun, number or named outcome — each distinct vague word costs 2 points.`
      : "Keep it specific: name the exact outcome, audience or number instead of a general promise." },
    { lost: clickbaitPenalty, text: clickbaitFound.length
      ? `Remove clickbait phrasing (${clickbaitFound.join("; ")}) — it costs 8 points per phrase and burns trust. State the concrete payoff instead.`
      : "Avoid clickbait phrasing (\"you won't believe\", \"shocking\", \"one weird trick\") — each phrase costs 8 points." },
  ];
  const topFixes = fixCandidates
    .filter((f) => f.lost > 0)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, 3)
    .map((f) => f.text);
  while (topFixes.length < 3) topFixes.push("Maintain: test this headline against one variant at a time and keep the winner — structure is already earning its points.");

  const result = { headline, score, grade, factors, topFixes };
  if (withRewrites) result.rewrites = buildRewrites(headline, factors);
  return result;
}

// ---- Template rewrites: reuse the headline's own words; [X] marks a missing real number ----
function buildRewrites(headline, factors) {
  const colonIdx = headline.indexOf(":");
  const topic = colonIdx >= 0 ? headline.slice(0, colonIdx).trim() : "";
  const benefit = colonIdx >= 0 ? headline.slice(colonIdx + 1).trim().replace(/\?$/, "") : "";
  // Strip clickbait-phrase and vague tokens from rewrite material: a rewrite must not
  // carry over the exact phrasing the scorer penalized.
  const banned = new Set();
  for (const p of factors.clickbait.found) for (const t of p.split(" ")) banned.add(t);
  for (const v of factors.specificity.vagueFound) banned.add(v);
  const clean = (words) => words.filter((w) => !banned.has(w.toLowerCase().replace(/’/g, "'")));
  const allContent = clean(contentWords(headline.replace(/\?$/, "")));
  const topicCoreWords = topic ? clean(contentWords(topic)) : allContent.slice(0, 3);
  const benefitWords = benefit ? clean(contentWords(benefit)) : allContent.slice(3);
  const topicHasBanned = topic && lexTokens(topic).some((t) => banned.has(t));
  const benefitHasBanned = benefit && lexTokens(benefit).some((t) => banned.has(t));
  const topicCore = (topicHasBanned ? topicCoreWords.join(" ") : topic) || topicCoreWords.join(" ") || headline.replace(/\?$/, "");
  const benefitPhrase = (benefitHasBanned ? benefitWords.join(" ") : benefit) || benefitWords.join(" ");
  const digit = factors.numbers.digits[0] || "";

  // 1) Number-led
  let numberLed;
  if (digit) {
    const digitInBenefit = /\d/.test(benefitPhrase);
    if (digitInBenefit) {
      // Move the existing number to the front; drop the duplicated "Top N" wording.
      const benefitNoNum = rawWords(benefitPhrase)
        .filter((w) => !/\d/.test(w) && w.toLowerCase() !== "top")
        .join(" ");
      numberLed = `${digit} ${smartTitle(benefitNoNum)}: ${smartTitle(topicCore)}`;
    } else {
      const topicNoNum = topicCoreWords.filter((w) => !/\d/.test(w)).join(" ") || topicCore;
      numberLed = benefitPhrase
        ? `${digit} ${smartTitle(topicNoNum)}: ${smartTitle(benefitPhrase)}`
        : `${digit} Ways to Use ${smartTitle(topicNoNum)}`;
    }
  } else {
    numberLed = benefitPhrase
      ? `[X] ${smartTitle(topicCore)}: ${smartTitle(benefitPhrase)}`
      : `[X] Ways to Use ${smartTitle(topicCore)}`;
  }

  // 2) Question
  let question;
  const benefitTokens = lexTokens(benefitPhrase);
  const verbIdx = benefitTokens.findIndex((t) => VERBS.has(t));
  if (benefitPhrase && verbIdx >= 0 && verbIdx < benefitTokens.length - 1) {
    const verbPhrase = rawWords(benefitPhrase).slice(verbIdx).join(" ");
    question = `${smartTitle(topicCore)}: How Do You ${verbPhrase}?`;
  } else if (benefitPhrase) {
    question = `Why ${smartTitle(topicCore)}? ${smartTitle(benefitPhrase)}`;
  } else {
    question = `How Do You Use ${smartTitle(topicCore)}?`;
  }

  // 3) Outcome-first
  let outcomeFirst;
  if (benefitPhrase) {
    outcomeFirst = `${smartTitle(benefitPhrase)}: ${smartTitle(topicCore)}`;
  } else {
    outcomeFirst = `Get ${smartTitle(topicCore)} Done: ${smartTitle(topicCore)}`;
  }

  const mk = (kind, text) => {
    const scored = scoreHeadline(text, false);
    return { kind, text, score: scored.score, grade: scored.grade, deltaVsOriginal: null };
  };
  const rewrites = [
    mk("number-led", numberLed),
    mk("question", question),
    mk("outcome-first", outcomeFirst),
  ];
  const originalScore = scoreHeadline(headline, false).score;
  for (const r of rewrites) r.deltaVsOriginal = r.score - originalScore;
  return rewrites;
}

// ---- Input handling ----
function loadHeadlinesFromFile(path) {
  const text = readFileSync(path, "utf8");
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const data = JSON.parse(trimmed);
    const arr = Array.isArray(data) ? data : data.headlines || data.titles || [];
    return arr.map((item) => {
      if (typeof item === "string") return item;
      return item.headline || item.title || item.text || "";
    }).filter(Boolean);
  }
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

function summarize(results) {
  const scores = results.map((r) => r.score).sort((a, b) => a - b);
  const n = scores.length;
  const mean = n ? Math.round((scores.reduce((s, x) => s + x, 0) / n) * 10) / 10 : 0;
  const median = n ? (n % 2 ? scores[(n - 1) / 2] : Math.round(((scores[n / 2 - 1] + scores[n / 2]) / 2) * 10) / 10) : 0;
  const byGrade = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const r of results) byGrade[r.grade]++;
  const ranked = [...results].sort((a, b) => b.score - a.score);
  return {
    count: n,
    min: n ? scores[0] : 0,
    max: n ? scores[n - 1] : 0,
    mean, median, byGrade,
    top: ranked.slice(0, 3).map((r) => ({ headline: r.headline, score: r.score, grade: r.grade })),
    bottom: ranked.slice(-3).reverse().map((r) => ({ headline: r.headline, score: r.score, grade: r.grade })),
  };
}

function meta() {
  return {
    tool: "headline-analyzer",
    formulaVersion: FORMULA_VERSION,
    formula: "Length 20 + PowerWords 20 + Numbers 15 + Structure 15 + Sentiment 10 + Readability 10 + Specificity 10 - ClickbaitPenalty (max 20), floor 0",
    lexiconSizes: {
      powerWords: POWER.size,
      positive: POSITIVE.size,
      negative: NEGATIVE.size,
      vague: VAGUE.size,
      clickbaitPhrases: CLICKBAIT_PHRASES.length,
      numberWords: NUMBER_WORDS.size,
    },
    deterministic: true,
    network: false,
    dependencies: 0,
  };
}

// ---- Rendering ----
function renderSingle(r) {
  const f = r.factors;
  const lines = [];
  lines.push(`Headline: ${r.headline}`);
  lines.push(`Score: ${r.score}/100 (${r.grade})`);
  lines.push("");
  lines.push(`Length        ${f.length.score}/20  (${f.length.chars} chars, ${f.length.words} words; sweet spot 40-70 chars)`);
  lines.push(`Power words   ${f.powerWords.score}/20  (${f.powerWords.distinct} distinct: ${f.powerWords.found.join(", ") || "none"})`);
  lines.push(`Numbers       ${f.numbers.score}/15  (digits: ${f.numbers.digits.join(", ") || "none"}; number words: ${f.numbers.numberWords.join(", ") || "none"})`);
  lines.push(`Structure     ${f.structure.score}/15  (colon: ${f.structure.colon ? "yes" : "no"}, question: ${f.structure.questionMark ? "yes" : f.structure.questionWordOpening ? "question-word opening" : "no"})`);
  lines.push(`Sentiment     ${f.sentiment.score}/10  (${f.sentiment.flag}; +: ${f.sentiment.positive.join(", ") || "none"} / -: ${f.sentiment.negative.join(", ") || "none"})`);
  lines.push(`Readability   ${f.readability.score}/10  (Flesch ease ${f.readability.fleschEase}, FK grade ~${f.readability.fkGrade}, avg word ${f.readability.avgWordLength} chars)`);
  lines.push(`Specificity   ${f.specificity.score}/10  (vague: ${f.specificity.vagueFound.join(", ") || "none"})`);
  lines.push(`Clickbait     -${f.clickbait.penalty}     (${f.clickbait.found.join("; ") || "none"})`);
  lines.push("");
  lines.push("Top 3 fixes:");
  r.topFixes.forEach((fix, i) => lines.push(`  ${i + 1}. ${fix}`));
  lines.push("");
  lines.push("Template rewrites (your words reused; [X] = fill with a real number you can defend):");
  for (const rw of r.rewrites) {
    const delta = rw.deltaVsOriginal >= 0 ? `+${rw.deltaVsOriginal}` : `${rw.deltaVsOriginal}`;
    lines.push(`  [${rw.kind}] ${rw.text}  -> ${rw.score}/100 (${rw.grade}, ${delta})`);
  }
  return lines.join("\n");
}

function renderBatch(results, summary) {
  const ranked = [...results].sort((a, b) => b.score - a.score);
  const lines = [];
  lines.push(`Scored ${summary.count} headlines. Range ${summary.min}-${summary.max}, mean ${summary.mean}, median ${summary.median}. Grades: A ${summary.byGrade.A} · B ${summary.byGrade.B} · C ${summary.byGrade.C} · D ${summary.byGrade.D} · F ${summary.byGrade.F}`);
  lines.push("");
  lines.push("| Rank | Score | Grade | Chars | Headline | Top fix |");
  lines.push("|---:|---:|:---:|---:|---|---|");
  ranked.forEach((r, i) => {
    const fix = r.topFixes[0].split(":")[0].split("(")[0].trim();
    lines.push(`| ${i + 1} | ${r.score} | ${r.grade} | ${r.factors.length.chars} | ${r.headline.replace(/\|/g, "\\|")} | ${fix} |`);
  });
  lines.push("");
  lines.push("Details (ranked):");
  for (const r of ranked) {
    lines.push("");
    lines.push(renderSingle(r));
    lines.push("---");
  }
  return lines.join("\n");
}

// ---- CLI ----
function usage() {
  return [
    "Headline Analyzer — deterministic headline scorer (zero dependencies, no network)",
    "",
    "Usage:",
    '  node scripts/headline.mjs "Your headline here"',
    "  node scripts/headline.mjs --file headlines.txt        # one per line",
    "  node scripts/headline.mjs --file titles.json          # JSON array of strings/objects",
    "  node scripts/headline.mjs --file titles.json --json evidence.json --md report.md",
    "  node scripts/headline.mjs --file titles.json --json-stdout",
    "",
    "Formula v" + FORMULA_VERSION + ": Length 20 + PowerWords 20 + Numbers 15 + Structure 15 + Sentiment 10 + Readability 10 + Specificity 10 - Clickbait (max 20).",
  ].join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  let file = null, jsonPath = null, mdPath = null, jsonStdout = false;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--help" || a === "-h") { console.log(usage()); return 0; }
    else if (a === "--file") file = args[++i];
    else if (a === "--json") jsonPath = args[++i];
    else if (a === "--md") mdPath = args[++i];
    else if (a === "--json-stdout") jsonStdout = true;
    else positional.push(a);
  }

  let headlines = [];
  if (file) headlines = loadHeadlinesFromFile(file);
  else if (positional.length === 1 && existsSync(positional[0]) && /\.(json|txt|md)$/i.test(positional[0])) {
    headlines = loadHeadlinesFromFile(positional[0]);
  } else if (positional.length >= 1) headlines = [positional.join(" ")];
  else { console.error(usage()); return 2; }

  headlines = headlines.map((h) => String(h).trim()).filter(Boolean);
  if (!headlines.length) { console.error("No headlines found in input."); return 2; }

  const results = headlines.map((h) => scoreHeadline(h, true));
  const summary = summarize(results);
  const evidence = { meta: meta(), summary, results };

  if (jsonPath) writeFileSync(jsonPath, JSON.stringify(evidence, null, 2) + "\n");
  const textOut = results.length === 1 ? renderSingle(results[0]) : renderBatch(results, summary);
  if (mdPath) writeFileSync(mdPath, textOut + "\n");
  if (jsonStdout) console.log(JSON.stringify(evidence, null, 2));
  else console.log(textOut);
  return 0;
}

process.exit(main(process.argv));
