// Lyric data types and LRC parsing (port of the bot's lyrics/models.py).

// Sources that return lyrics without their own song metadata: the name shown is
// our search query, so only the lyric length can be checked against the song.
export const UNVERIFIED_SOURCES = ["Better Lyrics", "Kugou"];
// Given a small priority bonus when scores tie.
export const PRIMARY_SOURCES = ["LRCLIB", "Musixmatch", "NetEase", "Megalobiz"];

export class LyricsError extends Error {}

export function lyricResult(fields) {
  return {
    trackName: "",
    artistName: "",
    albumName: "",
    duration: 0,
    instrumental: false,
    plain: "",
    synced: "",
    source: "LRCLIB",
    url: "", // page to link back to, when the source asks for it
    score: 0, // match confidence against the playing song, 0-100
    ...fields,
  };
}

export const hasSynced = (item) => Boolean(item.synced.trim());
export const isPrimary = (item) => PRIMARY_SOURCES.includes(item.source);

// Same song from the same source; album releases with identical lyrics collapse.
function resultKey(item) {
  // "CC ja" and "CC en" are different lyrics, so subtitles keep their album name.
  const album = item.source === "YouTube CC" ? item.albumName : "";
  const text = `${item.trackName}|${item.artistName}|${album}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, "");
  const kind = hasSynced(item) ? "s" : item.instrumental ? "i" : "p";
  return `${item.source}|${text}|${Math.round(item.duration / 3)}|${kind}`;
}

export function mergeUnique(target, results) {
  const keys = new Map(target.map((item, i) => [resultKey(item), i]));
  for (const item of results) {
    const key = resultKey(item);
    const i = keys.get(key);
    if (i === undefined) {
      keys.set(key, target.length);
      target.push(item);
    } else if (item.synced.length > target[i].synced.length) {
      target[i] = item; // keep the fuller copy
    }
  }
}

export function parseLRC(lrc) {
  const result = [];
  for (const line of (lrc || "").split(/\r?\n/)) {
    const tags = [
      ...line.matchAll(/\[(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.:](\d{1,3}))?\]/g),
    ];
    if (!tags.length) continue;
    const text = line
      .replace(/\[[^\]]+\]/g, "")
      .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, "") // word-level tags
      .trim();
    for (const [, a, b, c, fraction] of tags) {
      const whole = c === undefined ? a * 60 + +b : a * 3600 + b * 60 + +c;
      result.push({ time: whole + (fraction ? +`0.${fraction}` : 0), text });
    }
  }
  return result.sort((x, y) => x.time - y.time);
}

// Time of the last synced line, a lower bound for the song length.
export const lrcLength = (lrc) => parseLRC(lrc).at(-1)?.time ?? 0;

export function lrcStamp(seconds) {
  const cs = Math.round(Math.max(0, seconds) * 100);
  const pad = (n) => String(n).padStart(2, "0");
  return `[${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}]`;
}

export function decodeEntities(text) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== "#") return named[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : +code.slice(1);
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}
