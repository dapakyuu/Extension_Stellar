// Runs every lyric search. The page script only sends messages and draws results.
import { SOURCES, search, smartSearch } from "./lyrics/client.js";

// YouTube answers 403 to requests whose Origin is an extension. These rules only
// touch requests made by this extension, never the user's own browsing.
const ORIGINS = ["https://www.youtube.com", "https://music.youtube.com"];

const headersReady = chrome.declarativeNetRequest
  .updateSessionRules({
    removeRuleIds: ORIGINS.map((_, i) => i + 1),
    addRules: ORIGINS.map((origin, i) => ({
      id: i + 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [{ header: "Origin", operation: "set", value: origin }],
      },
      condition: {
        urlFilter: `|${origin}/youtubei/`,
        initiatorDomains: [chrome.runtime.id],
        resourceTypes: ["xmlhttprequest"],
      },
    })),
  })
  .catch((error) => console.error("[Stellar] Aturan header gagal:", error));

const actions = {
  sources: () => SOURCES,
  smart: ({ video }) => smartSearch(video),
  search: ({ query, video, source }) => search(query, video, source),
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "stellar-lyrics" || !actions[message.action]) return undefined;
  headersReady
    .then(() => actions[message.action](message))
    .then(
      (data) => sendResponse({ data }),
      (error) => {
        console.error("[Stellar]", error);
        sendResponse({ error: error.message });
      },
    );
  return true;
});
