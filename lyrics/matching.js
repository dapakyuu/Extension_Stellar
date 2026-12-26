// Turn a YouTube title into (title, artist) guesses and score lyric results.
// Port of the bot's lyrics/matching.py; keep both in step.
//
// Decorations such as 【MV】, "Official Video" or "feat." are removed,
// "Artist - Title" and 「Title」 patterns are split, the channel name is used as
// the artist, and each result is scored on title, artist and duration.
import {
  UNVERIFIED_SOURCES,
  hasSynced,
  isPrimary,
  lrcLength,
} from "./models.js";

// JavaScript's \b only knows ASCII letters; these also treat Japanese as letters.
const START = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";

const NOISE = new RegExp(
  "official|music\\s*video|" +
    `${START}m/?v${END}|${START}pv${END}|${START}audio${END}|lyrics?|visuali[sz]er|` +
    `${START}(?:hd|hq|4k)${END}|歌ってみた|中文字幕|歌詞|${START}topic${END}|vevo|romaji|color\\s*coded`,
  "iu",
);
const BRACKETS = /【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）|〔[^〕]*〕/g;
const FEAT = new RegExp(
  `(?:\\s|^)[(\\[]?\\s*${START}(?:feat\\.?|ft\\.|featuring)(?=\\s)[^)\\]\\|/]*[)\\]]?`,
  "giu",
);
const QUOTED = /[「『]([^」』]+)[」』]/;
const SEPARATORS = /\s+[-–—~|/]\s+|\s*[｜|／]\s*/;
const CHANNEL_NOISE =
  /\s*(-\s*topic|vevo|official(\s*channel)?|channel|ch\.?|music|records?|チャンネル|公式)\s*$/i;

export function cleanSearchTitle(title) {
  return (title || "")
    .replace(/\s*[|\-–—]\s*official\s*(music\s*)?(video|mv|audio).*$/i, "")
    .replace(/\s*[|\-–—]\s*official.*$/i, "")
    .replace(/\s*[|\-–—]\s*lyrics?.*$/i, "")
    .replace(/\s*\(official.*?\)/gi, "")
    .replace(/\s*\[official.*?\]/gi, "")
    .replace(/\s*\(lyrics?.*?\)/gi, "")
    .replace(/\s*\[lyrics?.*?\]/gi, "")
    .trim();
}

export function normalize(text) {
  return (text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripNoise(text) {
  const dropNoise = (part) => (NOISE.test(part) ? " " : part);
  return (
    text
      .replace(FEAT, " ")
      .replace(BRACKETS, " ") // 【MV】, (Official Video), [Lyrics] ...
      // Trailing " - Official Video" / " | Lyrics" style segments.
      .replace(/\s+[-–—|｜]\s+[^-–—|｜]*$/, dropNoise)
      // Decorations glued after a quoted title: YOASOBI「アイドル」Official Music Video
      .replace(/(?<=[」』])[^「『」』]*$/, dropNoise)
      .replace(/[#＃]\S+/g, " ") // hashtags
      .replace(/\s+/g, " ")
      .replace(/^[ \-–—~|/・:]+|[ \-–—~|/・:]+$/g, "")
  );
}

function cleanChannel(name) {
  name = (name || "").trim();
  for (let i = 0; i < 2; i++) name = name.replace(CHANNEL_NOISE, "").trim();
  return name;
}

export const queryText = (q) => `${q.title} ${q.artist}`.trim();

// Ordered guesses, best first. `track`/`artist` are YouTube Music metadata when present.
export function guessQueries(videoTitle, uploader = "", track = "", artist = "") {
  videoTitle = videoTitle || "";
  const guesses = [];
  const add = (title, who = "") => {
    title = title.trim();
    who = who.trim();
    if (title && !guesses.some((q) => q.title === title && q.artist === who)) {
      guesses.push({ title, artist: who });
    }
  };

  if (track) add(track, (artist || "").split(",")[0]);
  const channel = cleanChannel(uploader);
  const quoted = QUOTED.exec(videoTitle);
  const base = stripNoise(videoTitle);
  const parts = base
    .split(SEPARATORS)
    .map((p) => p.trim())
    .filter(Boolean);

  if (quoted) {
    const title = stripNoise(quoted[1]);
    // The artist usually precedes 「Title」.
    add(title, stripNoise(videoTitle.slice(0, quoted.index)) || channel);
    add(title, channel);
  }
  if (parts.length >= 2) {
    const [first, second] = parts;
    const slash = /\s[/／|｜]\s|[／｜]/.test(base);
    if (slash || (channel && normalize(second).includes(normalize(channel)))) {
      add(first, second); // "Title / Artist" (common for Japanese uploads)
      add(second, first);
    } else {
      add(second, first); // "Artist - Title"
      add(first, second);
    }
  }
  add(base, channel && !normalize(base).includes(normalize(channel)) ? channel : "");
  add(cleanSearchTitle(videoTitle));
  return guesses.slice(0, 5);
}

// Python's difflib.SequenceMatcher.ratio(), so scores equal the bot's.
function sequenceRatio(textA, textB) {
  const a = Array.from(textA);
  const b = Array.from(textB);
  const matches = (aLo, aHi, bLo, bHi) => {
    let size = 0;
    let bestA = aLo;
    let bestB = bLo;
    let previous = new Map();
    for (let i = aLo; i < aHi; i++) {
      const current = new Map();
      for (let j = bLo; j < bHi; j++) {
        if (a[i] !== b[j]) continue;
        const length = (previous.get(j - 1) || 0) + 1;
        current.set(j, length);
        if (length > size) {
          size = length;
          bestA = i - length + 1;
          bestB = j - length + 1;
        }
      }
      previous = current;
    }
    if (!size) return 0;
    return (
      size +
      matches(aLo, bestA, bLo, bestB) +
      matches(bestA + size, aHi, bestB + size, bHi)
    );
  };
  return (2 * matches(0, a.length, 0, b.length)) / (a.length + b.length);
}

function similar(a, b) {
  a = normalize(a);
  b = normalize(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) {
    const [x, y] = [Array.from(a).length, Array.from(b).length];
    return 0.85 + (0.15 * Math.min(x, y)) / Math.max(x, y);
  }
  return sequenceRatio(a, b);
}

const EDITIONS = [
  "instrumental",
  "inst",
  "off vocal",
  "karaoke",
  "remix",
  "acoustic",
  "live",
].map((word) => new RegExp(`${START}${word}${END}`, "iu"));

// 0-100 confidence that a result is the playing song.
export function score(result, queries, duration) {
  if (result.source === "YouTube CC") return 75; // subtitles of the playing video itself
  if (UNVERIFIED_SOURCES.includes(result.source)) {
    const length = lrcLength(result.synced);
    if (!duration || !length) return 55;
    return duration - 60 <= length && length <= duration ? 60 : 35;
  }
  // Title and artist are judged as a pair per guess, so a swapped guess
  // ("Artist" as title) cannot match a different song by the same artist.
  let value = 0;
  for (const q of queries.length ? queries : [{ title: "", artist: "" }]) {
    const title = similar(result.trackName, q.title);
    const artist =
      q.artist && result.artistName ? similar(result.artistName, q.artist) : 0.5;
    value = Math.max(value, title * 55 + artist * 25);
  }
  if (duration && result.duration) {
    const diff = Math.abs(result.duration - duration);
    value += diff <= 2 ? 15 : diff <= 5 ? 8 : diff <= 15 ? -10 : -35;
  }
  if (hasSynced(result)) value += 5;
  if (result.instrumental) value -= 10;
  // Karaoke/instrumental/remix editions are a different track unless asked for.
  const asked = queries.map(queryText).join(" ");
  if (EDITIONS.some((word) => word.test(result.trackName) && !word.test(asked))) {
    value -= 25;
  }
  return Math.max(0, Math.min(100, value));
}

// Most similar to the song first; ties prefer synced, then the primary sources.
export function rank(results, queries, duration) {
  for (const item of results) item.score = score(item, queries, duration);
  return [...results].sort(
    (a, b) =>
      Math.round(b.score) - Math.round(a.score) ||
      hasSynced(b) - hasSynced(a) ||
      isPrimary(b) - isPrimary(a),
  );
}

// First confident synced result, else the first result.
export function bestIndex(results, duration) {
  const tests = [
    (r) => hasSynced(r) && r.score >= 60,
    (r) =>
      hasSynced(r) && duration && r.duration && Math.abs(r.duration - duration) <= 4,
    hasSynced, // any synced lyric beats a plain one
  ];
  for (const test of tests) {
    const i = results.findIndex(test);
    if (i >= 0) return i;
  }
  return 0;
}
