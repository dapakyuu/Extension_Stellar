// Lyric search across every source (port of the bot's lyrics/client.py).
//
// Smart Search queries all sources at once and returns one list, most similar to
// the playing song first. Manual search can be limited to one source with the
// source picker in the panel (see SOURCES).
import {
  bestIndex,
  cleanSearchTitle,
  guessQueries,
  queryText,
  rank,
} from "./matching.js";
import { LyricsError, hasSynced, isPrimary, mergeUnique, parseLRC } from "./models.js";
import * as betterlyrics from "./sources/betterlyrics.js";
import * as genius from "./sources/genius.js";
import * as lrclib from "./sources/lrclib.js";
import { recordings } from "./sources/musicbrainz.js";
import * as synced from "./sources/synced.js";
import * as youtube from "./sources/youtube.js";
import * as ytmusic from "./sources/ytmusic.js";

const MAX_RESULTS = 25;
const CONFIDENT = 70; // an LRCLIB match this good makes MusicBrainz unnecessary
const MB_CANDIDATES = 3;
const SMART_TIMEOUT = 15000; // slow sources that miss this are left out of Smart Search

// Source picker: key -> label. "all" combines everything.
export const SOURCES = {
  all: "Semua sumber",
  lrclib: "LRCLIB",
  synced: "Musixmatch, NetEase, Megalobiz",
  betterlyrics: "Better Lyrics (+ Kugou)",
  ytmusic: "YouTube Music",
  genius: "Genius",
  captions: "YouTube CC (subtitle video)",
  musicbrainz: "MusicBrainz + LRCLIB",
};

// Run [label, job] pairs in parallel. A failing source is skipped; with a timeout,
// whatever finished in time is kept.
async function gather(jobs, timeout) {
  const lists = jobs.map(() => []);
  const work = Promise.all(
    jobs.map(async ([label, run], i) => {
      try {
        lists[i] = await run();
      } catch (error) {
        if (error instanceof LyricsError) {
          console.info(`[Stellar] ${label} dilewati: ${error.message}`);
        } else {
          console.error(`[Stellar] ${label} error:`, error);
        }
      }
    }),
  );
  let timer;
  const limit = new Promise((resolve) => {
    if (timeout) timer = setTimeout(resolve, timeout);
  });
  await Promise.race([work, limit]);
  clearTimeout(timer);
  const results = [];
  for (const list of lists) mergeUnique(results, list);
  return results;
}

// Top results by score, but every source keeps its best entry in the dropdown.
function diverse(ranked) {
  const seen = new Set();
  const best = ranked.filter((r) => !seen.has(r.source) && seen.add(r.source));
  const rest = ranked.filter((r) => !best.includes(r));
  const picked = new Set([...best, ...rest].slice(0, MAX_RESULTS));
  return ranked.filter((r) => picked.has(r));
}

async function musicbrainz(queries, duration) {
  const [best] = queries;
  const escape = (text) => text.replaceAll('"', " ");
  const query = best.artist
    ? `recording:"${escape(best.title)}" AND artist:"${escape(best.artist)}"`
    : best.title;
  const candidates = (await recordings(query)).filter(
    (c) => !/cover|karaoke|instrumental|remix/i.test(c.title),
  );
  if (duration) {
    // Prefer recordings with the same length.
    const gap = (c) => (c.duration ? Math.abs(c.duration - duration) : 999);
    candidates.sort((a, b) => gap(a) - gap(b));
  }
  return gather(
    candidates.slice(0, MB_CANDIDATES).flatMap((c) => [
      ["LRCLIB exact", () => lrclib.getExact(c.title, c.artist, duration || c.duration)],
      ["LRCLIB fields", () => lrclib.searchFields(c.title, c.artist)],
    ]),
  );
}

function sourceJobs(source, queries, video, quick = false) {
  const [best] = queries;
  const { title, artist } = best;
  const { duration } = video;
  switch (source) {
    case "lrclib":
      return queries.slice(0, 3).flatMap((q) => [
        ["LRCLIB exact", () => lrclib.getExact(q.title, q.artist, duration)],
        ["LRCLIB fields", () => lrclib.searchFields(q.title, q.artist)],
        ["LRCLIB search", () => lrclib.search(queryText(q))],
      ]);
    case "synced":
      return [
        ...synced.jobs(title, artist, duration),
        // The artist is often guessed from the channel name; providers then miss
        // a song they find by title alone.
        ...(artist ? synced.jobs(title, "", duration) : []),
      ];
    case "betterlyrics":
      return [
        ["Better Lyrics", () => betterlyrics.ttml(title, artist, duration)],
        ["Kugou", () => betterlyrics.kugou(title, artist, duration)],
      ];
    case "ytmusic":
      return [
        ["YouTube Music search", () => ytmusic.search(queryText(best))],
        ["YouTube Music video", () => ytmusic.byVideo(video.id)],
      ];
    case "genius":
      return [["Genius", () => genius.search(queryText(best), quick ? 1 : 2)]];
    case "captions":
      return [["YouTube CC", () => youtube.captions(video, title, artist)]];
    case "musicbrainz":
      return [["MusicBrainz", () => musicbrainz(queries, duration)]];
    default:
      throw new LyricsError(`Sumber lirik tidak dikenal: ${source}`);
  }
}

// What the page reported, completed with YouTube's own data. The page can still
// show the previous title, or an ad's length, right after a video change.
async function describe(video) {
  const base = { captions: [], language: "", ...video };
  if (!video.id) return base;
  try {
    return { ...base, ...(await youtube.videoInfo(video.id)) };
  } catch (error) {
    console.info(`[Stellar] Data video: ${error.message}`);
    return base;
  }
}

// Shape sent to the page: synced lyrics first, ranking kept within each group.
function present(ranked, duration, query) {
  const chosen = ranked[bestIndex(ranked, duration)];
  const results = [...ranked].sort((a, b) => hasSynced(b) - hasSynced(a));
  return {
    query,
    index: Math.max(0, results.indexOf(chosen)),
    results: results.map(({ synced: lrc, ...item }) => ({
      ...item,
      primary: isPrimary(item),
      lines: parseLRC(lrc),
    })),
  };
}

// Every source at once, merged into one list ordered by similarity.
export async function smartSearch(page) {
  const video = await describe(page);
  const { duration } = video;
  const queries = guessQueries(video.title, video.uploader, video.track, video.artist);
  if (!queries.length) return present([], duration, "");
  const jobs = Object.keys(SOURCES)
    .filter((key) => key !== "all" && key !== "musicbrainz")
    .flatMap((key) => sourceJobs(key, queries, video, true));
  const results = rank(await gather(jobs, SMART_TIMEOUT), queries, duration);
  const confident = (r) =>
    r.source === "LRCLIB" && hasSynced(r) && r.score >= CONFIDENT;
  if (!results.some(confident)) {
    const extra = sourceJobs("musicbrainz", queries, video);
    mergeUnique(results, await gather(extra, SMART_TIMEOUT));
  }
  return present(diverse(rank(results, queries, duration)), duration, video.title);
}

// Manual search: the text is treated as "title artist". An empty query means the
// best guess for the playing video.
export async function search(text, page, source = "all") {
  const info = await describe(page);
  if (!text) {
    const [best] = guessQueries(info.title, info.uploader, info.track, info.artist);
    text = best ? queryText(best) : "";
  }
  const query = cleanSearchTitle(text) || text;
  if (!query) return present([], info.duration, "");
  const queries = guessQueries(query); // splits "Artist - Title"
  if (!queries.some((q) => q.title === query && !q.artist)) {
    queries.push({ title: query, artist: "" });
  }
  // The playing video's own lyrics and subtitles only make sense when asked for.
  const video = {
    ...info,
    id: "",
    captions: source === "captions" ? info.captions : [],
  };
  const keys =
    source === "all" ? Object.keys(SOURCES).filter((k) => k !== "all") : [source];
  const found = await gather(keys.flatMap((key) => sourceJobs(key, queries, video)));
  return present(
    diverse(rank(found, queries, info.duration)),
    info.duration,
    query,
  );
}
