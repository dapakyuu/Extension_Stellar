// YouTube Music lyrics, the way ytmusicapi (https://ytmusicapi.readthedocs.io/)
// reads them: the song's "Lyrics" tab, with line timestamps when it has them.
import { lrcStamp, lyricResult } from "../models.js";
import { findAll, innertube } from "./innertube.js";

const HOST = "music.youtube.com";
const WEB = { clientName: "WEB_REMIX", clientVersion: "1.20251201.01.00" };
// Only the mobile app's responses carry timestamps.
const MOBILE = { clientName: "ANDROID_MUSIC", clientVersion: "7.21.50" };
const SONGS_ONLY = "EgWKAQIIAWoMEA4QChADEAQQCRAF";

const runsText = (node) => (node?.runs || []).map((r) => r.text).join("");

export async function byVideo(videoId) {
  if (!videoId) return [];
  const watch = await innertube(HOST, "next", WEB, {
    videoId,
    playlistId: `RDAMVM${videoId}`,
    isAudioOnly: true,
    enablePersistentPlaylistPanel: true,
  });
  const browseId = findAll(watch, "browseId").find((id) => String(id).startsWith("MPLY"));
  if (!browseId) return [];
  const page = await innertube(HOST, "browse", MOBILE, { browseId });

  const song = findAll(watch, "playlistPanelVideoRenderer")[0];
  const byline = song?.longBylineText?.runs || [];
  const linked = (prefix) =>
    byline
      .filter((r) =>
        r.navigationEndpoint?.browseEndpoint?.browseId?.startsWith(prefix),
      )
      .map((r) => r.text);
  const result = lyricResult({
    trackName: runsText(song?.title),
    artistName: linked("UC").join(", ") || byline[0]?.text || "",
    albumName: linked("MPRE")[0] || "",
    duration: runsText(song?.lengthText)
      .split(":")
      .reduce((sum, part) => sum * 60 + (Number(part) || 0), 0),
  });

  const timed = findAll(page, "timedLyricsData")[0];
  let note = findAll(page, "sourceMessage")[0] || "";
  if (Array.isArray(timed)) {
    result.plain = timed.map((line) => line.lyricLine).join("\n");
    if (timed.length && timed.every((line) => line.cueRange)) {
      result.synced = timed
        .map(
          (line) =>
            lrcStamp(line.cueRange.startTimeMilliseconds / 1000) + line.lyricLine,
        )
        .join("\n");
    }
  } else {
    const shelf = findAll(page, "musicDescriptionShelfRenderer")[0];
    result.plain = runsText(shelf?.description);
    note = runsText(shelf?.footer);
  }
  if (!result.plain) return [];
  note = note.replace("Source: ", "");
  result.source = `YouTube Music${note ? ` (${note})` : ""}`;
  return [result];
}

export async function search(query, limit = 2) {
  const page = await innertube(HOST, "search", WEB, { query, params: SONGS_ONLY });
  const ids = findAll(page, "playlistItemData")
    .map((item) => item.videoId)
    .filter(Boolean);
  const found = await Promise.allSettled([...new Set(ids)].slice(0, limit).map(byVideo));
  return found.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}
