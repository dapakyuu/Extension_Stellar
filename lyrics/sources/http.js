// Shared fetch helpers for the lyric sources.
import { LyricsError } from "../models.js";

const TIMEOUT = 15000;

async function request(url, params, { allow = [], ...options } = {}) {
  const target = new URL(url);
  for (const [key, value] of Object.entries(params || {})) {
    target.searchParams.set(key, value);
  }
  const { host } = target;
  let response;
  try {
    response = await fetch(target, {
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT),
      ...options,
    });
  } catch {
    throw new LyricsError(`Gagal menghubungi ${host}`);
  }
  if (allow.includes(response.status)) return null;
  if (!response.ok) throw new LyricsError(`HTTP ${response.status} dari ${host}`);
  return response;
}

// Status codes listed in `allow` mean "not found" and give null.
export async function getJson(url, params, options) {
  const response = await request(url, params, options);
  if (!response) return null;
  try {
    return await response.json();
  } catch {
    throw new LyricsError(`Respons ${response.url.split("/")[2]} tidak valid`);
  }
}

export async function getText(url, params, options) {
  const response = await request(url, params, options);
  try {
    return response ? await response.text() : "";
  } catch {
    throw new LyricsError(`Respons ${response.url.split("/")[2]} tidak valid`);
  }
}
