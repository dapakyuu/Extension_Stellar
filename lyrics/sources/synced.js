// Musixmatch, NetEase and Megalobiz: the providers the bot reaches through
// syncedlyrics (https://github.com/moehmeni/syncedlyrics).
//
// Unlike that library these keep the song's own title, artist and duration, so
// their results are scored like LRCLIB's.
import { LyricsError, lrcLength, lyricResult } from "../models.js";
import { getJson } from "./http.js";

const MIN_SCORE = 65;

// Longest common subsequence similarity, 0-100 (rapidfuzz.fuzz.ratio).
function commonLength(a, b) {
  let previous = new Array(b.length + 1).fill(0);
  for (const char of a) {
    const current = [0];
    for (let j = 1; j <= b.length; j++) {
      current[j] =
        char === b[j - 1]
          ? previous[j - 1] + 1
          : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  return previous[b.length];
}

// rapidfuzz.fuzz.token_set_ratio: word order and extra words matter little.
export function tokenSetRatio(textA, textB) {
  const tokens = (text) => new Set(text.toLowerCase().split(/\s+/).filter(Boolean));
  const a = tokens(textA);
  const b = tokens(textB);
  if (!a.size || !b.size) return 0;
  const join = (list) => list.sort().join(" ");
  const shared = join([...a].filter((t) => b.has(t)));
  const onlyA = join([...a].filter((t) => !b.has(t)));
  const onlyB = join([...b].filter((t) => !a.has(t)));
  if (shared && (!onlyA || !onlyB)) return 100;
  const gap = shared ? 1 : 0;
  const lengthA = shared.length + gap + onlyA.length;
  const lengthB = shared.length + gap + onlyB.length;
  const total = lengthA + lengthB;
  const common = commonLength(onlyA, onlyB);
  const distance = onlyA.length + onlyB.length - 2 * common;
  let best = 1 - distance / total;
  if (shared) {
    best = Math.max(
      best,
      1 - (gap + onlyA.length) / (shared.length + lengthA),
      1 - (gap + onlyB.length) / (shared.length + lengthB),
    );
  }
  return best * 100;
}

// The candidate closest to the search text, or null when none is close enough.
function bestMatch(results, term) {
  let best = null;
  let bestScore = MIN_SCORE;
  const dropFeat = /feat/i.test(term) ? (t) => t : (t) => t.replace(/\(feat.+\)/gi, "");
  for (const item of results) {
    const value = Math.round(
      tokenSetRatio(dropFeat(`${item.trackName} ${item.artistName}`), term),
    );
    if (value > bestScore || (!best && value === bestScore)) {
      best = item;
      bestScore = value;
    }
  }
  return best;
}

function fromText(track, source, text) {
  if (!text) return [];
  const isSynced = lrcLength(text) > 0;
  const { trackName, artistName, albumName = "", duration = 0, url = "" } = track;
  return [
    lyricResult({
      trackName,
      artistName,
      albumName,
      duration,
      url,
      source,
      [isSynced ? "synced" : "plain"]: text,
    }),
  ];
}

// ------------------------------------------------------------ Musixmatch

const MUSIXMATCH = "https://apic-desktop.musixmatch.com/ws/1.1/";
const TOKEN_LIFE = 10 * 60 * 1000;
let token = null; // { value: Promise<string>, expires }

async function musixmatchGet(action, params) {
  const data = await getJson(MUSIXMATCH + action, {
    ...params,
    app_id: "web-desktop-app-v1.0",
    t: Date.now(),
  });
  if (data?.message?.header?.status_code !== 200) return null;
  return data.message.body;
}

function musixmatchToken() {
  if (!token || Date.now() > token.expires) {
    const value = musixmatchGet("token.get", { user_language: "en" }).then((body) => {
      // An all-zero token is a refusal: searches then return unrelated songs.
      if (!/[1-9a-f]/i.test(body?.user_token || "")) {
        throw new LyricsError("Musixmatch menolak memberi token");
      }
      return body.user_token;
    });
    token = { value, expires: Date.now() + TOKEN_LIFE };
  }
  return token.value;
}

async function musixmatch(term) {
  const usertoken = await musixmatchToken();
  const found = await musixmatchGet("track.search", {
    q: term,
    page_size: 5,
    page: 1,
    usertoken,
  });
  const track = bestMatch(
    (found?.track_list || []).map(({ track: t }) => ({
      id: t.track_id,
      trackName: t.track_name || "",
      artistName: t.artist_name || "",
      albumName: t.album_name || "",
      duration: t.track_length || 0,
    })),
    term,
  );
  if (!track) return [];
  const body = await musixmatchGet("track.subtitle.get", {
    track_id: track.id,
    subtitle_format: "lrc",
    usertoken,
  });
  return fromText(track, "Musixmatch", body?.subtitle?.subtitle_body);
}

// ------------------------------------------------------------ NetEase

async function netease(term) {
  const found = await getJson("https://music.163.com/api/cloudsearch/pc", {
    s: term,
    type: 1,
    limit: 10,
    offset: 0,
  });
  const track = bestMatch(
    (found?.result?.songs || []).map((song) => ({
      id: song.id,
      trackName: song.name || "",
      artistName: (song.ar || []).map((a) => a.name).join(", "),
      albumName: song.al?.name || "",
      duration: (song.dt || 0) / 1000,
    })),
    term,
  );
  if (!track) return [];
  const data = await getJson("https://music.163.com/api/song/lyric", {
    id: track.id,
    lv: 1,
  });
  // Drop the credit lines NetEase puts before the song ("作词 : ...").
  const lyric = (data?.lrc?.lyric || "")
    .split("\n")
    .filter((line) => !/^(\[[\d:.]+\])+\s*[^:：\]]{1,12}\s+[:：]\s/.test(line))
    .join("\n");
  return fromText(track, "NetEase", lyric.trim());
}

// ------------------------------------------------------------ Megalobiz

const MEGALOBIZ = "https://api.megalobiz.com/api/public/v1";

async function megalobiz(title, artist, duration) {
  const params = { title, limit: 5 };
  if (artist) params.artist = artist;
  if (duration) params.duration = Math.round(duration);
  const found = await getJson(`${MEGALOBIZ}/search`, params);
  const track = bestMatch(
    (found?.results || []).map((item) => ({
      id: item.id,
      trackName: item.title || "",
      artistName: item.artist || "",
      duration: item.duration || 0,
      url: /^https:\/\/(www\.)?megalobiz\.com\//.test(item.url) ? item.url : "",
    })),
    `${title} ${artist}`.trim(),
  );
  if (!track) return [];
  const sheet = await getJson(`${MEGALOBIZ}/lrc/${track.id}`);
  return fromText(track, "Megalobiz", sheet?.lrc);
}

// One job per provider, so a failing provider never hides the others.
export function jobs(title, artist, duration) {
  const term = `${title} ${artist}`.trim();
  // Lyrics that run past the end of the song belong to a different track.
  const fits = (item) => !duration || lrcLength(item.synced) <= duration + 10;
  const providers = {
    Musixmatch: () => musixmatch(term),
    NetEase: () => netease(term),
    Megalobiz: () => megalobiz(title, artist, duration),
  };
  return Object.entries(providers).map(([label, run]) => [
    label,
    async () => (await run()).filter(fits),
  ]);
}
