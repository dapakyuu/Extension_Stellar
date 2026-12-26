// Better Lyrics API (https://docs.betterlyrics.org/).
//
// /getLyrics returns Apple-style TTML (word synced); /kugou/getLyrics returns
// LRC. Without a key only cached songs are served; an uncached song gives 401,
// which is treated as "not found". Limits are per IP, so only the best guess is
// queried.
import { decodeEntities, lrcStamp, lyricResult } from "../models.js";
import { getJson } from "./http.js";

const API = "https://api.betterlyrics.org";

// TTML clock: HH:MM:SS.mmm, M:SS.mmm or SS.mmm.
function seconds(value) {
  if (!value) return null;
  const total = value
    .trim()
    .replace(/s$/, "")
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part), 0);
  return Number.isFinite(total) ? total : null;
}

// Service workers have no DOMParser, so the few tags needed are read by hand.
export function ttmlToLrc(ttml) {
  const synced = [];
  const plain = [];
  for (const [, attributes, inner] of ttml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    let text = "";
    let depth = 0;
    let background = 0; // depth where a background vocal started, 0 = none
    for (const [token, tag] of inner.matchAll(/<(\/?[^>]+)>|[^<]+/g)) {
      if (tag === undefined) {
        if (!background) text += token;
      } else if (tag.startsWith("/")) {
        if (depth === background) background = 0;
        depth--;
      } else if (!tag.endsWith("/")) {
        depth++;
        if (!background && /\brole="x-bg"/.test(tag)) background = depth;
      }
    }
    text = decodeEntities(text).replace(/\s+/g, " ").trim();
    if (!text) continue;
    plain.push(text);
    const start = seconds(/\bbegin="([^"]*)"/.exec(attributes)?.[1]);
    if (start !== null) synced.push(lrcStamp(start) + text);
  }
  return { synced: synced.join("\n"), plain: plain.join("\n") };
}

const get = (path, title, artist, duration) =>
  getJson(
    API + path,
    { s: title, a: artist, al: "", d: Math.floor(duration || 0) },
    { allow: [401, 404] },
  );

export async function ttml(title, artist, duration) {
  const data = await get("/getLyrics", title, artist, duration);
  if (!data?.ttml) return [];
  const { synced, plain } = ttmlToLrc(data.ttml);
  if (!plain) return [];
  return [
    lyricResult({
      trackName: title,
      artistName: artist,
      duration: duration || 0,
      synced,
      plain,
      source: "Better Lyrics",
    }),
  ];
}

export async function kugou(title, artist, duration) {
  const data = await get("/kugou/getLyrics", title, artist, duration);
  if (!data?.lyrics?.includes("[")) return [];
  return [
    lyricResult({
      trackName: title,
      artistName: artist,
      duration: duration || 0,
      synced: data.lyrics,
      source: "Kugou",
    }),
  ];
}
