// YouTube's internal JSON API, shared by the YouTube Music and caption sources.
// The Origin header is corrected by a rule in background.js: YouTube answers
// 403 to requests that say they come from an extension.
import { getJson } from "./http.js";

export function innertube(host, path, client, body) {
  return getJson(`https://${host}/youtubei/v1/${path}?prettyPrint=false`, null, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: { client: { hl: "en", gl: "US", ...client } },
      ...body,
    }),
  });
}

// Every value stored under `key`, however deep, in document order.
export function findAll(node, key, found = []) {
  if (node && typeof node === "object") {
    for (const [name, value] of Object.entries(node)) {
      if (name === key) found.push(value);
      findAll(value, key, found);
    }
  }
  return found;
}
