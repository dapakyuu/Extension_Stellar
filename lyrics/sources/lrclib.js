// LRCLIB (https://lrclib.net): free text search, field search and exact lookup.
import { lyricResult } from "../models.js";
import { getJson } from "./http.js";

const API = "https://lrclib.net/api";

const convert = (item) =>
  lyricResult({
    trackName: item.trackName || "",
    artistName: item.artistName || "",
    albumName: item.albumName || "",
    duration: Number(item.duration) || 0,
    instrumental: Boolean(item.instrumental),
    plain: item.plainLyrics || "",
    synced: item.syncedLyrics || "",
    source: "LRCLIB",
  });

const convertList = (data) =>
  (Array.isArray(data) ? data : [])
    .map(convert)
    .filter((r) => r.trackName || r.plain || r.synced);

export async function search(query) {
  return convertList(await getJson(`${API}/search`, { q: query }));
}

export async function searchFields(title, artist) {
  const params = { track_name: title };
  if (artist) params.artist_name = artist;
  return convertList(await getJson(`${API}/search`, params));
}

// Exact signature match; LRCLIB allows ±2 s on duration.
export async function getExact(title, artist, duration) {
  if (!title || !artist || !duration) return [];
  const data = await getJson(
    `${API}/get`,
    { track_name: title, artist_name: artist, duration: Math.floor(duration) },
    { allow: [404] },
  );
  return data?.id ? [convert(data)] : [];
}
