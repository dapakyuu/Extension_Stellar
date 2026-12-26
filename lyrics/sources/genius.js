// Genius (https://genius.com). Plain lyrics only: Genius has no timestamps.
// The bot uses LyricsGenius with an API token; a token cannot be kept secret in
// an extension, so this uses the search of the public website instead.
import { decodeEntities, lyricResult } from "../models.js";
import { getJson, getText } from "./http.js";

// Genius often asks visitors to prove they are human. Its cookies are sent so that
// it works for someone who has already done so by opening genius.com.
const BROWSER = { credentials: "include" };

// Inner HTML of every <div> whose opening tag matches, nested divs included.
function divs(html, attribute) {
  const found = [];
  const opening = new RegExp(`<div\\b[^>]*${attribute}[^>]*>`, "g");
  for (let match; (match = opening.exec(html)); ) {
    const tags = /<(\/?)div\b[^>]*>/g;
    tags.lastIndex = opening.lastIndex;
    let depth = 1;
    let tag;
    while (depth && (tag = tags.exec(html))) depth += tag[1] ? -1 : 1;
    const end = tag ? tag.index : html.length;
    found.push(html.slice(opening.lastIndex, end));
    opening.lastIndex = end;
  }
  return found;
}

export function pageLyrics(html) {
  return divs(html, 'data-lyrics-container="true"')
    .map((block) => {
      // "123 Contributors ... Lyrics" header, marked as not part of the lyrics.
      for (const extra of divs(block, 'data-exclude-from-selection="true"')) {
        block = block.replace(extra, "");
      }
      return decodeEntities(
        block.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""),
      );
    })
    .join("\n")
    .replace(/^\s*\[[^\]\n]*\]\s*$/gm, "") // [Verse 1], [Chorus] ...
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function search(query, limit = 2) {
  const data = await getJson("https://genius.com/api/search/song", {
    q: query,
    per_page: limit,
  }, BROWSER);
  const songs = (data?.response?.sections?.[0]?.hits || [])
    .map((hit) => hit.result)
    .filter((song) => song?.url?.startsWith("https://genius.com/"))
    .slice(0, limit);
  const found = await Promise.allSettled(
    songs.map(async (song) => {
      const plain = pageLyrics(await getText(song.url, null, BROWSER));
      if (!plain) return [];
      return [
        lyricResult({
          trackName: song.title || "",
          artistName: song.primary_artist?.name || "",
          plain,
          source: "Genius",
        }),
      ];
    }),
  );
  return found.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}
