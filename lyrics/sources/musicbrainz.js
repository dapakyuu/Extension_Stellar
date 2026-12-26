// MusicBrainz recording search, used by Smart Search to fix song metadata.
import { getJson } from "./http.js";

const API = "https://musicbrainz.org/ws/2/recording/";
const DELAY = 1100; // MusicBrainz allows one request per second

let queue = Promise.resolve();

// [{title, artist, duration}] best first.
export async function recordings(query, limit = 10) {
  const request = queue.then(() => getJson(API, { query, limit, fmt: "json" }));
  queue = request
    .catch(() => {})
    .then(() => new Promise((resolve) => setTimeout(resolve, DELAY)));
  const data = await request;
  return (data?.recordings || [])
    .map((rec) => ({
      title: (rec.title || "").trim(),
      artist: (rec["artist-credit"] || [])
        .map((credit) => credit?.artist?.name)
        .filter(Boolean)
        .join(", "),
      duration: (rec.length || 0) / 1000,
      score: Number(rec.score) || 0,
    }))
    .filter((rec) => rec.title)
    .sort((a, b) => b.score - a.score);
}
