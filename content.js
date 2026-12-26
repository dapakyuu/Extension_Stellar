// Lyrics panel on YouTube watch pages. Searching happens in background.js and
// lyrics/ (same system as the Stellar Discord bot); this file draws the panel,
// follows the video and adds romaji.

(function () {
  "use strict";

  // =========================================================
  // CONFIGURATION
  // =========================================================

  const CONFIG = {
    BUTTON_ID: "yt-lyric-finder-button",
    PANEL_ID: "yt-lyric-finder-panel",
    STYLE_ID: "yt-lyric-finder-style",

    CLOSE_BUTTON_ID: "lyric-close-button",

    SEARCH_SMART_ID: "lyric-search-smart",
    SEARCH_MANUAL_ID: "lyric-search-manual",
    SEARCH_INPUT_ID: "lyric-search-input",

    FOLLOW_ID: "lyric-follow",
    SOURCE_SELECT_ID: "lyric-source-select",
    RESULT_SELECT_ID: "lyric-result-select",
    TITLE_ID: "lyric-current-title",
    CONTENT_ID: "lyric-content",
    STATUS_ID: "lyric-status",

    // Karaoke
    KARAOKE_TOGGLE_ID: "lyric-karaoke-toggle",
    OFFSET_MINUS_ID: "lyric-offset-minus",
    OFFSET_PLUS_ID: "lyric-offset-plus",
    OFFSET_LABEL_ID: "lyric-offset-label",

    BUTTON_TOP: "70px",
    PANEL_TOP: "125px",
    RIGHT: "17px",

    PANEL_WIDTH: "min(450px, calc(100vw - 35px))",
    PANEL_HEIGHT: "calc(100vh - 145px)",

    SYNC_INTERVAL: 200,

    // Offset karaoke
    OFFSET_STEP: 0.5,
    OFFSET_MIN: -10,
    OFFSET_MAX: 10,

    // Kuromoji
    KUROMOJI_DICT_PATH: "https:/cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/",
  };

  // =========================================================
  // STATE
  // =========================================================

  let currentVideoId = null;

  let currentLyrics = [];
  let currentPlainLyrics = "";

  let lastSearchResults = [];

  // Searches again by itself when the video changes. Off after a manual search.
  let followSong = true;
  let searchedVideoId = null; // video the last Smart Search was for
  let lyricSource = "all";
  let lastQuery = "";
  let searchToken = 0; // answers to older searches are ignored

  let syncTimer = null;
  let initialized = false;
  let mutationObserver = null;

  let kuroshiroInstance = null;
  let kuroshiroLoadingPromise = null;

  let currentRomajiToken = 0;
  let xhrPatchInstalled = false;

  // =========================================================
  // KARAOKE STATE
  // =========================================================

  // true  = auto karaoke aktif
  // false = user bebas scroll
  let karaokeEnabled = true;

  // Positive = lyric dibuat lebih lambat.
  // Negative = lyric dibuat lebih cepat.
  let timingOffset = 0;

  // true hanya jika lyric yang sedang ditampilkan
  // benar-benar memiliki timestamp.
  let hasSyncedLyrics = false;

  let lastActiveIndex = -1;

  // Setelah user scroll manual, karaoke diberi waktu
  // agar tidak langsung menarik scroll kembali.
  let userScrollingUntil = 0;

  // =========================================================
  // BASIC UTILITIES
  // =========================================================

  function clearNode(node) {
    if (!node) {
      return;
    }

    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function createElement(tag, options = {}) {
    const element = document.createElement(tag);

    if (options.id) {
      element.id = options.id;
    }

    if (options.className) {
      element.className = options.className;
    }

    if (options.text !== undefined) {
      element.textContent = options.text;
    }

    if (options.type) {
      element.type = options.type;
    }

    if (options.title) {
      element.title = options.title;
    }

    if (options.placeholder) {
      element.placeholder = options.placeholder;
    }

    if (options.value !== undefined) {
      element.value = options.value;
    }

    return element;
  }

  function sleep(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  // =========================================================
  // YOUTUBE
  // =========================================================

  function getVideoId() {
    try {
      const url = new URL(window.location.href);

      return url.searchParams.get("v");
    } catch {
      return null;
    }
  }

  function getVideoTitle() {
    const selectors = [
      "h1.ytd-watch-metadata yt-formatted-string",
      "h1.ytd-watch-metadata",
      "h1.title",
      "h1",
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);

      if (!element) {
        continue;
      }

      const text = element.textContent.trim();

      if (text) {
        return text;
      }
    }

    return document.title.replace(/\s*-\s*YouTube\s*$/i, "").trim();
  }

  function getVideoElement() {
    return document.querySelector("video.html5-main-video");
  }

  function isAdPlaying() {
    return Boolean(document.querySelector("#movie_player.ad-showing"));
  }

  // Fallback for when YouTube refuses to describe the video to background.js.
  function getPageVideo() {
    const video = getVideoElement();
    const channel = document.querySelector("ytd-watch-metadata #channel-name a");

    return {
      id: getVideoId(),
      title: getVideoTitle(),
      uploader: channel?.textContent.trim() || "",
      duration: (!isAdPlaying() && Number.isFinite(video?.duration) && video.duration) || 0,
    };
  }

  // =========================================================
  // KUROMOJI URL FIX
  // =========================================================

  function installKuromojiXHRPatch() {
    if (xhrPatchInstalled) {
      return;
    }

    xhrPatchInstalled = true;

    try {
      const proto = XMLHttpRequest.prototype;

      if (proto.__ytLyricsKuromojiPatchInstalled) {
        return;
      }

      const originalOpen = proto.open;

      proto.open = function (method, url, async, username, password) {
        let fixedUrl = url;

        if (
          typeof fixedUrl === "string" &&
          fixedUrl.indexOf("https:/cdn.jsdelivr.net/") === 0 &&
          fixedUrl.indexOf("https://cdn.jsdelivr.net/") !== 0
        ) {
          fixedUrl = fixedUrl.replace(
            "https:/cdn.jsdelivr.net/",
            "https://cdn.jsdelivr.net/",
          );
        }

        return originalOpen.call(
          this,
          method,
          fixedUrl,
          async,
          username,
          password,
        );
      };

      proto.__ytLyricsKuromojiPatchInstalled = true;
    } catch (error) {
      console.error("[YouTube Lyrics] Kuromoji XHR patch error:", error);
    }
  }

  // =========================================================
  // KUROSHIRO
  // =========================================================

  function resolveConstructor(value, names = []) {
    if (!value) {
      return null;
    }

    if (typeof value === "function") {
      return value;
    }

    if (value.default && typeof value.default === "function") {
      return value.default;
    }

    for (const name of names) {
      if (value[name] && typeof value[name] === "function") {
        return value[name];
      }
    }

    return null;
  }

  function getKuroshiroConstructor() {
    const candidates = [];

    try {
      if (typeof Kuroshiro !== "undefined") {
        candidates.push(Kuroshiro);
      }
    } catch (_) {}

    try {
      if (window.Kuroshiro) {
        candidates.push(window.Kuroshiro);
      }
    } catch (_) {}

    try {
      if (globalThis.Kuroshiro) {
        candidates.push(globalThis.Kuroshiro);
      }
    } catch (_) {}

    for (const candidate of candidates) {
      const resolved = resolveConstructor(candidate, ["Kuroshiro"]);

      if (resolved) {
        return resolved;
      }
    }

    return null;
  }

  function getKuromojiAnalyzerConstructor() {
    const candidates = [];

    try {
      if (typeof KuromojiAnalyzer !== "undefined") {
        candidates.push(KuromojiAnalyzer);
      }
    } catch (_) {}

    try {
      if (window.KuromojiAnalyzer) {
        candidates.push(window.KuromojiAnalyzer);
      }
    } catch (_) {}

    try {
      if (globalThis.KuromojiAnalyzer) {
        candidates.push(globalThis.KuromojiAnalyzer);
      }
    } catch (_) {}

    for (const candidate of candidates) {
      const resolved = resolveConstructor(candidate, ["KuromojiAnalyzer"]);

      if (resolved) {
        return resolved;
      }
    }

    return null;
  }

  async function getKuroshiro() {
    if (kuroshiroInstance) {
      return kuroshiroInstance;
    }

    if (kuroshiroLoadingPromise) {
      return kuroshiroLoadingPromise;
    }

    kuroshiroLoadingPromise = (async function () {
      installKuromojiXHRPatch();

      const KuroshiroCtor = getKuroshiroConstructor();

      const AnalyzerCtor = getKuromojiAnalyzerConstructor();

      if (!KuroshiroCtor) {
        throw new Error("Kuroshiro constructor tidak ditemukan.");
      }

      if (!AnalyzerCtor) {
        throw new Error("KuromojiAnalyzer tidak ditemukan.");
      }

      const instance = new KuroshiroCtor();

      const analyzer = new AnalyzerCtor({
        dictPath: CONFIG.KUROMOJI_DICT_PATH,
      });

      await instance.init(analyzer);

      kuroshiroInstance = instance;

      return instance;
    })();

    try {
      return await kuroshiroLoadingPromise;
    } finally {
      kuroshiroLoadingPromise = null;
    }
  }

  // =========================================================
  // SEARCH
  // =========================================================

  async function askBackground(message) {
    const response = await chrome.runtime.sendMessage({
      type: "stellar-lyrics",
      ...message,
    });

    if (!response || response.error) {
      throw new Error(response?.error || "Tidak ada jawaban dari extension.");
    }

    return response.data;
  }

  function clearLyrics() {
    currentRomajiToken++;
    currentLyrics = [];
    currentPlainLyrics = "";
    hasSyncedLyrics = false;
    lastActiveIndex = -1;
    userScrollingUntil = 0;

    updateKaraokeControls();
  }

  async function runSearch(message, status) {
    const token = ++searchToken;

    openPanel();
    clearLyrics();
    lastSearchResults = [];
    populateResultDropdown([], "Mencari...");
    showMessage("Mencari lirik...", "loading");
    setStatus(status);
    updateSearchControls();

    try {
      const { results, index, query } = await askBackground({
        ...message,
        video: getPageVideo(),
      });

      if (token !== searchToken) {
        return;
      }

      lastSearchResults = results;
      populateResultDropdown(results);

      if (!results.length) {
        showMessage(`Lirik tidak ditemukan untuk "${query}".`, "error");
        setStatus("Coba ketik judul dan penyanyinya, atau ganti sumber.");

        return;
      }

      document.getElementById(CONFIG.RESULT_SELECT_ID).value = String(index);

      showSelectedLyric(results[index]);
    } catch (error) {
      if (token !== searchToken) {
        return;
      }

      console.error("[YouTube Lyrics] Search error:", error);

      populateResultDropdown([]);
      showMessage(error.message || "Gagal mencari lirik.", "error");
      setStatus("Pencarian gagal.");
    }
  }

  function smartSearch() {
    updateCurrentVideo();

    if (!currentVideoId) {
      openPanel();
      showMessage("Buka sebuah video dulu.", "error");

      return;
    }

    followSong = true;
    searchedVideoId = currentVideoId;
    lyricSource = "all";
    lastQuery = "";

    runSearch({ action: "smart" }, "Smart Search di semua sumber...");
  }

  // An empty query searches for the playing video.
  function manualSearch(query) {
    updateCurrentVideo();

    followSong = false;
    lastQuery = query;

    runSearch(
      { action: "search", query, source: lyricSource },
      query ? `Mencari: ${query}` : "Mencari lagu yang diputar...",
    );
  }

  function changeSource(source) {
    lyricSource = source;

    if (source === "all" && !lastQuery) {
      smartSearch();
    } else {
      manualSearch(lastQuery);
    }
  }

  // Runs on the sync timer: a new video gets its lyrics once the panel is open.
  function followCurrentVideo() {
    const videoId = getVideoId();
    const panel = document.getElementById(CONFIG.PANEL_ID);

    if (followSong && videoId && videoId !== searchedVideoId && panel?.classList.contains("open")) {
      smartSearch();
    }
  }

  // =========================================================
  // STYLE
  // =========================================================

  function createStyle() {
    if (document.getElementById(CONFIG.STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");

    style.id = CONFIG.STYLE_ID;

    style.textContent = `
            #${CONFIG.BUTTON_ID} {
                position: fixed !important;
                top: ${CONFIG.BUTTON_TOP} !important;
                right: ${CONFIG.RIGHT} !important;
                z-index: 2147483646 !important;

                border:
                    1px solid rgba(255,255,255,.18)
                    !important;

                border-radius: 8px !important;

                background:
                    #ff0033
                    !important;

                color:
                    #ffffff
                    !important;

                padding:
                    9px 14px
                    !important;

                font-family:
                    Arial,
                    Helvetica,
                    sans-serif
                    !important;

                font-size:
                    13px
                    !important;

                font-weight:
                    700
                    !important;

                cursor:
                    pointer
                    !important;

                box-shadow:
                    0 4px 16px rgba(0,0,0,.35)
                    !important;
            }

            #${CONFIG.BUTTON_ID}:hover {
                opacity: .90 !important;
            }

            #${CONFIG.PANEL_ID} {
                position: fixed !important;

                top:
                    ${CONFIG.PANEL_TOP}
                    !important;

                right:
                    ${CONFIG.RIGHT}
                    !important;

                z-index:
                    2147483645
                    !important;

                width:
                    ${CONFIG.PANEL_WIDTH}
                    !important;

                height:
                    ${CONFIG.PANEL_HEIGHT}
                    !important;

                max-width:
                    calc(100vw - 30px)
                    !important;

                max-height:
                    calc(100vh - 170px)
                    !important;

                display:
                    none
                    !important;

                flex-direction:
                    column
                    !important;

                box-sizing:
                    border-box
                    !important;

                overflow:
                    hidden
                    !important;

                background:
                    rgba(18,18,18,.98)
                    !important;

                border:
                    1px solid rgba(255,255,255,.14)
                    !important;

                border-radius:
                    12px
                    !important;

                box-shadow:
                    0 14px 45px rgba(0,0,0,.65)
                    !important;

                color:
                    #ffffff
                    !important;

                font-family:
                    Arial,
                    Helvetica,
                    sans-serif
                    !important;
            }

            #${CONFIG.PANEL_ID}.open {
                display:
                    flex
                    !important;
            }

            .lyric-header {
                flex:
                    0 0 auto
                    !important;

                display:
                    flex
                    !important;

                align-items:
                    center
                    !important;

                justify-content:
                    space-between
                    !important;

                padding:
                    12px 14px
                    !important;

                border-bottom:
                    1px solid rgba(255,255,255,.10)
                    !important;
            }

            .lyric-header-title {
                font-size:
                    15px
                    !important;

                font-weight:
                    700
                    !important;
            }

            .lyric-close {
                border:
                    none
                    !important;

                background:
                    transparent
                    !important;

                color:
                    #bbbbbb
                    !important;

                font-size:
                    25px
                    !important;

                line-height:
                    1
                    !important;

                cursor:
                    pointer
                    !important;

                padding:
                    0 4px
                    !important;
            }

            .lyric-close:hover {
                color:
                    #ffffff
                    !important;
            }

            .lyric-controls {
                flex:
                    0 0 auto
                    !important;

                padding:
                    10px 12px
                    !important;

                border-bottom:
                    1px solid rgba(255,255,255,.10)
                    !important;
            }

            .lyric-search-row {
                display:
                    flex
                    !important;

                gap:
                    6px
                    !important;

                margin-bottom:
                    7px
                    !important;
            }

            .lyric-search-button {
                flex:
                    1
                    !important;

                min-width:
                    0
                    !important;

                border:
                    1px solid rgba(255,255,255,.15)
                    !important;

                border-radius:
                    6px
                    !important;

                background:
                    rgba(255,255,255,.07)
                    !important;

                color:
                    #dddddd
                    !important;

                padding:
                    8px 6px
                    !important;

                font-size:
                    10px
                    !important;

                font-weight:
                    600
                    !important;

                cursor:
                    pointer
                    !important;
            }

            .lyric-search-button:hover {
                background:
                    rgba(255,255,255,.13)
                    !important;
            }

            .lyric-search-button.primary {
                background:
                    rgba(255,0,51,.20)
                    !important;

                border-color:
                    rgba(255,0,51,.45)
                    !important;

                color:
                    #ffffff
                    !important;
            }

            .lyric-search-button.smart {
                background:
                    rgba(0,145,190,.20)
                    !important;

                border-color:
                    rgba(0,170,220,.35)
                    !important;
            }

            .lyric-search-button.smart:hover {
                background:
                    rgba(0,145,190,.32)
                    !important;
            }

            .lyric-search-manual-row {
                display:
                    flex
                    !important;

                gap:
                    6px
                    !important;
            }

            #${CONFIG.SEARCH_INPUT_ID} {
                flex:
                    1
                    !important;

                min-width:
                    0
                    !important;

                box-sizing:
                    border-box
                    !important;

                border:
                    1px solid rgba(255,255,255,.16)
                    !important;

                border-radius:
                    6px
                    !important;

                background:
                    rgba(255,255,255,.07)
                    !important;

                color:
                    #ffffff
                    !important;

                padding:
                    9px 10px
                    !important;

                outline:
                    none
                    !important;

                font-size:
                    12px
                    !important;
            }

            #${CONFIG.SEARCH_INPUT_ID}:focus {
                border-color:
                    rgba(255,0,51,.65)
                    !important;
            }

            #${CONFIG.SEARCH_INPUT_ID}::placeholder {
                color:
                    #777777
                    !important;
            }

            .lyric-search-input-wrap {
				    position: relative !important;
				    flex: 1 !important;
				    min-width: 0 !important;
			}

			.lyric-search-input-wrap #${CONFIG.SEARCH_INPUT_ID} {
				    width: 100% !important;
				    padding-right: 30px !important;
			}

			#lyric-search-clear {
				    position: absolute !important;
				    right: 7px !important;
				    top: 50% !important;
				    transform: translateY(-50%) !important;

				    width: 20px !important;
				    height: 20px !important;

				    display: none;
				    align-items: center !important;
				    justify-content: center !important;

				    padding: 0 !important;
				    margin: 0 !important;

				    border: 0 !important;
				    background: transparent !important;

				    color: #888 !important;
				    font-size: 18px !important;
				    line-height: 1 !important;

				    cursor: pointer !important;
			}

			#lyric-search-clear:hover {
				    color: #fff !important;
			}

            #${CONFIG.SEARCH_MANUAL_ID} {
                flex:
                    0 0 72px
                    !important;
                width:
                    100px
                    !important;
                min-width:
                    100px
                    !important;
                padding:
                    7px 6px
                    !important;
                font-size:
                    11px
                    !important;
            }

            #${CONFIG.RESULT_SELECT_ID} {
                width:
                    100%
                    !important;

                box-sizing:
                    border-box
                    !important;

                margin-top:
                    7px
                    !important;

                border:
                    1px solid rgba(255,255,255,.14)
                    !important;

                border-radius:
                    6px
                    !important;

                background:
                    #202020
                    !important;

                color:
                    #eeeeee
                    !important;

                padding:
                    8px
                    !important;

                font-size:
                    11px
                    !important;

                outline:
                    none
                    !important;
            }

            .lyric-search-row {
                margin: 7px 0 0 !important;
            }

            .lyric-search-button {
                flex: 0 0 auto !important;
                padding: 8px 10px !important;
                font-size: 11px !important;
            }

            .lyric-search-button.on {
                background: rgba(255,0,51,.20) !important;
                border-color: rgba(255,0,51,.45) !important;
                color: #ffffff !important;
            }

            #${CONFIG.SOURCE_SELECT_ID} {
                flex: 1 1 0 !important;
                min-width: 0 !important;
                border: 1px solid rgba(255,255,255,.14) !important;
                border-radius: 6px !important;
                background: #202020 !important;
                color: #eeeeee !important;
                padding: 8px !important;
                font-size: 11px !important;
            }

            .lyric-status a {
                color: #bbbbbb !important;
            }

            button.lyric-offset-label {
                border: 0 !important;
                background: transparent !important;
                padding: 6px 0 !important;
                cursor: pointer !important;
            }

            button.lyric-offset-label:disabled {
                cursor: not-allowed !important;
            }

            .lyric-status {
                flex:
                    0 0 auto
                    !important;

                min-height:
                    16px
                    !important;

                padding:
                    5px 12px
                    !important;

                color:
                    #888888
                    !important;

                font-size:
                    10px
                    !important;
            }

            .lyric-content {
                position:
                    relative
                    !important;

                flex:
                    1 1 0
                    !important;

                min-height:
                    0
                    !important;

                overflow-y:
                    auto
                    !important;

                overflow-x:
                    hidden
                    !important;

                scroll-behavior:
                    smooth
                    !important;

                padding:
                    20px
                    16px
                    55vh
                    16px
                    !important;

                box-sizing:
                    border-box
                    !important;
            }

            .lyric-content::-webkit-scrollbar {
                width:
                    6px
                    !important;
            }

            .lyric-content::-webkit-scrollbar-thumb {
                background:
                    rgba(255,255,255,.20)
                    !important;

                border-radius:
                    10px
                    !important;
            }

            .lyric-pair {
                margin:
                    0 0 22px 0
                    !important;

                text-align:
                    center
                    !important;
            }

            .lyric-line {
                display:
                    block
                    !important;

                padding:
                    7px 9px 3px 9px
                    !important;

                border-radius:
                    7px
                    !important;

                color:
                    #dddddd
                    !important;

                font-size:
                    17px
                    !important;

                font-weight:
                    500
                    !important;

                line-height:
                    1.65
                    !important;

                white-space:
                    pre-wrap
                    !important;

                transition:
                    background .18s ease,
                    color .18s ease,
                    transform .18s ease
                    !important;
            }

            .lyric-romaji {
                display:
                    block
                    !important;

                padding:
                    1px 9px 4px 9px
                    !important;

                color:
                    rgba(255,255,255,.52)
                    !important;

                font-size:
                    12px
                    !important;

                line-height:
                    1.5
                    !important;

                white-space:
                    pre-wrap
                    !important;
            }

            .lyric-pair.active .lyric-line {
                color:
                    #ffffff
                    !important;

                background:
                    rgba(255,0,51,.20)
                    !important;

                transform:
                    scale(1.015)
                    !important;

                font-weight:
                    700
                    !important;
            }

            .lyric-pair.active .lyric-romaji {
                color:
                    rgba(255,255,255,.88)
                    !important;
            }

            .lyric-pair.past .lyric-line {
                color:
                    rgba(255,255,255,.60)
                    !important;
            }

            .lyric-pair.past .lyric-romaji {
                color:
                    rgba(255,255,255,.34)
                    !important;
            }

            .lyric-line.plain {
                color:
                    #dddddd
                    !important;
            }

            .lyric-message {
                padding:
                    45px 18px
                    !important;

                text-align:
                    center
                    !important;

                color:
                    #888888
                    !important;

                font-size:
                    13px
                    !important;

                line-height:
                    1.7
                    !important;
            }

            .lyric-loading {
                color:
                    #bbbbbb
                    !important;
            }

            .lyric-error {
                color:
                    #ff7777
                    !important;
            }

            .lyric-instrumental {
                color:
                    #aaaaaa
                    !important;

                font-style:
                    italic
                    !important;
            }

            /* =================================================
             * KARAOKE BAR
             * ================================================= */

            .lyric-karaoke-bar {
                position:
                    absolute
                    !important;

                left:
                    10px
                    !important;

                right:
                    10px
                    !important;

                bottom:
                    10px
                    !important;

                z-index:
                    20
                    !important;

                display:
                    flex
                    !important;

                align-items:
                    center
                    !important;

                justify-content:
                    space-between
                    !important;

                gap:
                    7px
                    !important;

                padding:
                    6px 7px
                    !important;

                box-sizing:
                    border-box
                    !important;

                background:
                    rgba(18,18,18,.94)
                    !important;

                border:
                    1px solid rgba(255,255,255,.13)
                    !important;

                border-radius:
                    9px
                    !important;

                box-shadow:
                    0 4px 16px rgba(0,0,0,.42)
                    !important;

                backdrop-filter:
                    blur(8px)
                    !important;
            }

            .lyric-karaoke-left,
            .lyric-karaoke-right {
                display:
                    flex
                    !important;

                align-items:
                    center
                    !important;

                gap:
                    5px
                    !important;
            }

            .lyric-karaoke-button,
            .lyric-offset-button {
                width:
                    29px
                    !important;

                height:
                    29px
                    !important;

                min-width:
                    29px
                    !important;

                padding:
                    0
                    !important;

                border:
                    1px solid rgba(255,255,255,.15)
                    !important;

                border-radius:
                    6px
                    !important;

                background:
                    rgba(255,255,255,.08)
                    !important;

                color:
                    #ffffff
                    !important;

                cursor:
                    pointer
                    !important;

                font-size:
                    14px
                    !important;

                font-weight:
                    700
                    !important;
            }

            .lyric-karaoke-button:hover,
            .lyric-offset-button:hover {
                background:
                    rgba(255,255,255,.15)
                    !important;
            }

            .lyric-karaoke-button.off {
                opacity:
                    .55
                    !important;

                background:
                    rgba(0,0,0,.35)
                    !important;
            }

            .lyric-karaoke-button:disabled,
            .lyric-offset-button:disabled {
                opacity:
                    .35
                    !important;

                cursor:
                    not-allowed
                    !important;
            }

            .lyric-offset-title {
                color:
                    #777777
                    !important;

                font-size:
                    10px
                    !important;

                user-select:
                    none
                    !important;
            }

            .lyric-offset-label {
                min-width:
                    48px
                    !important;

                text-align:
                    center
                    !important;

                color:
                    #bbbbbb
                    !important;

                font-size:
                    11px
                    !important;

                font-variant-numeric:
                    tabular-nums
                    !important;

                user-select:
                    none
                    !important;
            }

            .lyric-karaoke-hint {
                color:
                    #777777
                    !important;

                font-size:
                    10px
                    !important;

                user-select:
                    none
                    !important;
            }

            @media (max-width: 600px) {
                #${CONFIG.BUTTON_ID} {
                    top:
                        60px
                        !important;

                    right:
                        10px
                        !important;
                }

                #${CONFIG.PANEL_ID} {
                    top:
                        110px
                        !important;

                    right:
                        10px
                        !important;

                    width:
                        calc(100vw - 20px)
                        !important;

                    height:
                        calc(100vh - 130px)
                        !important;

                    max-width:
                        none
                        !important;

                    max-height:
                        none
                        !important;
                }

                .lyric-content {
                    padding-top:
                        20vh
                        !important;

                    padding-bottom:
                        45vh
                        !important;
                }

                .lyric-line {
                    font-size:
                        15px
                        !important;
                }

                .lyric-romaji {
                    font-size:
                        11px
                        !important;
                }
            }
        `;

    document.head.appendChild(style);
  }

  // =========================================================
  // CREATE PANEL
  // =========================================================

  function createPanel() {
    let panel = document.getElementById(CONFIG.PANEL_ID);

    if (panel) {
      return panel;
    }

    panel = document.createElement("div");

    panel.id = CONFIG.PANEL_ID;

    // -----------------------------------------------------
    // HEADER
    // -----------------------------------------------------

    const header = createElement("div", {
      className: "lyric-header",
    });

    const headerTitle = createElement("div", {
      className: "lyric-header-title",

      text: "♫ Stellar - YouTube Lyrics",
    });

    const closeButton = createElement("button", {
      id: CONFIG.CLOSE_BUTTON_ID,

      className: "lyric-close",

      type: "button",

      text: "×",

      title: "Tutup",
    });

    closeButton.addEventListener("click", closePanel);

    header.appendChild(headerTitle);

    header.appendChild(closeButton);

    // -----------------------------------------------------
    // SEARCH CONTROLS
    // -----------------------------------------------------

    const controls = createElement("div", {
      className: "lyric-controls",
    });

    const searchRow = createElement("div", {
      className: "lyric-search-row",
    });

    const smartButton = createElement("button", {
      id: CONFIG.SEARCH_SMART_ID,

      className: "lyric-search-button smart",

      type: "button",

      text: "Smart Search",

      title: "Cari lagu ini di semua sumber sekaligus",
    });

    const followButton = createElement("button", {
      id: CONFIG.FOLLOW_ID,

      className: "lyric-search-button",

      type: "button",

      text: "Ikuti lagu",
    });

    const sourceSelect = createElement("select", {
      id: CONFIG.SOURCE_SELECT_ID,

      title: "Sumber lirik",
    });

    askBackground({ action: "sources" })
      .then((sources) => {
        for (const [key, label] of Object.entries(sources)) {
          const option = createElement("option", { text: label });

          option.value = key;

          sourceSelect.appendChild(option);
        }

        updateSearchControls();
      })
      .catch((error) => console.error("[YouTube Lyrics] Sumber:", error));

    searchRow.appendChild(smartButton);

    searchRow.appendChild(followButton);

    searchRow.appendChild(sourceSelect);

    // -----------------------------------------------------
    // MANUAL SEARCH
    // -----------------------------------------------------

    const manualRow = createElement("div", {
      className: "lyric-search-manual-row",
    });

    const inputWrap = createElement("div", {
      className: "lyric-search-input-wrap",
    });

    const input = createElement("input", {
      id: CONFIG.SEARCH_INPUT_ID,

      type: "text",

      placeholder: "Judul lagu (opsional + penyanyi)",
    });

    const clearButton = createElement("button", {
      id: "lyric-search-clear",

      type: "button",

      text: "×",

      title: "Kosongkan",
    });

    inputWrap.appendChild(input);
    inputWrap.appendChild(clearButton);

    const manualButton = createElement("button", {
      id: CONFIG.SEARCH_MANUAL_ID,

      className: "lyric-search-button primary",

      type: "button",

      text: "Cari",
    });

    manualRow.appendChild(inputWrap);

    manualRow.appendChild(manualButton);

    clearButton.addEventListener("click", function () {
      input.value = "";

      input.focus();

      clearButton.style.display = "none";
    });

    input.addEventListener("input", function () {
      clearButton.style.display = input.value ? "flex" : "none";
    });

    // -----------------------------------------------------
    // RESULT SELECT
    // -----------------------------------------------------

    const select = createElement("select", {
      id: CONFIG.RESULT_SELECT_ID,
    });

    const initialOption = document.createElement("option");

    initialOption.value = "";

    initialOption.textContent = "Belum ada hasil";

    select.appendChild(initialOption);

    controls.appendChild(manualRow);

    controls.appendChild(searchRow);

    controls.appendChild(select);

    // -----------------------------------------------------
    // STATUS
    // -----------------------------------------------------

    const status = createElement("div", {
      id: CONFIG.STATUS_ID,

      className: "lyric-status",

      text: "",
    });

    // -----------------------------------------------------
    // CONTENT
    // -----------------------------------------------------

    const content = createElement("div", {
      id: CONFIG.CONTENT_ID,

      className: "lyric-content",
    });

    // -----------------------------------------------------
    // KARAOKE BAR
    // -----------------------------------------------------

    const karaokeBar = createElement("div", {
      className: "lyric-karaoke-bar",
    });

    const karaokeLeft = createElement("div", {
      className: "lyric-karaoke-left",
    });

    const karaokeToggle = createElement("button", {
      id: CONFIG.KARAOKE_TOGGLE_ID,

      className: "lyric-karaoke-button",

      type: "button",

      text: "🎤",

      title: "Karaoke aktif",
    });

    const karaokeHint = createElement("span", {
      className: "lyric-karaoke-hint",

      text: "Karaoke",
    });

    karaokeLeft.appendChild(karaokeToggle);

    karaokeLeft.appendChild(karaokeHint);

    const karaokeRight = createElement("div", {
      className: "lyric-karaoke-right",
    });

    const offsetTitle = createElement("span", {
      className: "lyric-offset-title",

      text: "Offset",
    });

    const offsetMinus = createElement("button", {
      id: CONFIG.OFFSET_MINUS_ID,

      className: "lyric-offset-button",

      type: "button",

      text: "−",

      title: "Kurangi offset 0.5 detik",
    });

    const offsetLabel = createElement("button", {
      id: CONFIG.OFFSET_LABEL_ID,

      className: "lyric-offset-label",

      type: "button",

      title: "Klik untuk mengembalikan ke 0",

      text: "0.0s",
    });

    const offsetPlus = createElement("button", {
      id: CONFIG.OFFSET_PLUS_ID,

      className: "lyric-offset-button",

      type: "button",

      text: "+",

      title: "Tambah offset 0.5 detik",
    });

    karaokeRight.appendChild(offsetTitle);

    karaokeRight.appendChild(offsetMinus);

    karaokeRight.appendChild(offsetLabel);

    karaokeRight.appendChild(offsetPlus);

    karaokeBar.appendChild(karaokeLeft);

    karaokeBar.appendChild(karaokeRight);

    // -----------------------------------------------------
    // APPEND PANEL
    // -----------------------------------------------------

    panel.appendChild(header);

    panel.appendChild(controls);

    panel.appendChild(status);

    panel.appendChild(content);

    // Karaoke bar berada di PANEL, bukan CONTENT.
    // Jadi clearNode(content) saat ganti lirik
    // tidak menghapus tombol karaoke.
    panel.appendChild(karaokeBar);

    document.body.appendChild(panel);

    // -----------------------------------------------------
    // EVENTS
    // -----------------------------------------------------

    smartButton.addEventListener("click", smartSearch);

    followButton.addEventListener("click", function () {
      followSong = !followSong;

      updateSearchControls();
    });

    sourceSelect.addEventListener("change", function () {
      changeSource(this.value);
    });

    function searchInput() {
      const query = input.value.trim();

      if (query) {
        manualSearch(query);
      } else {
        input.focus();
      }
    }

    manualButton.addEventListener("click", searchInput);

    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();

        searchInput();
      }
    });

    // -----------------------------------------------------
    // RESULT SELECTION
    // -----------------------------------------------------

    select.addEventListener("change", function () {
      const index = Number(this.value);

      if (Number.isInteger(index) && lastSearchResults[index]) {
        showSelectedLyric(lastSearchResults[index]);
      }
    });

    // -----------------------------------------------------
    // KARAOKE TOGGLE
    // -----------------------------------------------------

    karaokeToggle.addEventListener("click", function () {
      if (!hasSyncedLyrics) {
        return;
      }

      karaokeEnabled = !karaokeEnabled;

      updateKaraokeControls();

      if (karaokeEnabled) {
        userScrollingUntil = 0;
        lastActiveIndex = -1;

        syncLyrics(true);
      }
    });

    // -----------------------------------------------------
    // OFFSET
    // -----------------------------------------------------

    function setOffset(value) {
      if (!hasSyncedLyrics) {
        return;
      }

      timingOffset = clamp(value, CONFIG.OFFSET_MIN, CONFIG.OFFSET_MAX);

      updateKaraokeControls();

      lastActiveIndex = -1;

      syncLyrics(true);
    }

    offsetMinus.addEventListener("click", function () {
      setOffset(timingOffset - CONFIG.OFFSET_STEP);
    });

    offsetPlus.addEventListener("click", function () {
      setOffset(timingOffset + CONFIG.OFFSET_STEP);
    });

    offsetLabel.addEventListener("click", function () {
      setOffset(0);
    });

    // -----------------------------------------------------
    // MANUAL SCROLL DETECTION
    // -----------------------------------------------------

    function markUserScrolling() {
      userScrollingUntil = Date.now() + 1200;
    }

    content.addEventListener("wheel", markUserScrolling, {
      passive: true,
    });

    content.addEventListener("touchmove", markUserScrolling, {
      passive: true,
    });

    content.addEventListener("pointerdown", markUserScrolling, {
      passive: true,
    });

    updateKaraokeControls();

    return panel;
  }
  // =========================================================
  // PANEL CONTROL
  // =========================================================

  function openPanel() {
    const panel = document.getElementById(CONFIG.PANEL_ID);

    if (!panel) {
      return;
    }

    panel.classList.add("open");
  }

  function closePanel() {
    const panel = document.getElementById(CONFIG.PANEL_ID);

    if (!panel) {
      return;
    }

    panel.classList.remove("open");
  }

  function togglePanel() {
    const panel = document.getElementById(CONFIG.PANEL_ID);

    if (!panel) {
      return;
    }

    panel.classList.toggle("open");
  }

  // =========================================================
  // STATUS / LOADING
  // =========================================================

  function setStatus(message) {
    const status = document.getElementById(CONFIG.STATUS_ID);

    if (status) {
      status.textContent = message || "";
    }
  }

  // "Title — Artist · LRCLIB · SYNC · 12 hasil", with a link when the source asks for one.
  function showResultStatus(item) {
    const kind = hasSyncedLyrics ? "SYNC" : item.instrumental ? "Instrumental" : "Plain";
    const name = [item.trackName, item.artistName].filter(Boolean).join(" — ");

    setStatus([name, item.source, kind, `${lastSearchResults.length} hasil`].join(" · "));

    if (item.url) {
      const link = createElement("a", { text: "Buka sumber" });

      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener";

      document.getElementById(CONFIG.STATUS_ID)?.append(" · ", link);
    }
  }

  function showMessage(message, type = "") {
    const content = document.getElementById(CONFIG.CONTENT_ID);

    if (!content) {
      return;
    }

    clearNode(content);

    const className = `lyric-message${type ? ` lyric-${type}` : ""}`;

    const element = createElement("div", {
      className,
      text: message || "",
    });

    content.appendChild(element);
  }

  // =========================================================
  // SEARCH AND KARAOKE CONTROLS
  // =========================================================

  function formatOffset(value) {
    const safe = Math.round(value * 10) / 10;

    if (safe > 0) {
      return "+" + safe.toFixed(1) + "s";
    }

    if (safe < 0) {
      return safe.toFixed(1) + "s";
    }

    return "0.0s";
  }

  function updateSearchControls() {
    const follow = document.getElementById(CONFIG.FOLLOW_ID);
    const source = document.getElementById(CONFIG.SOURCE_SELECT_ID);

    if (follow) {
      follow.classList.toggle("on", followSong);
      follow.setAttribute("aria-pressed", String(followSong));
      follow.title = followSong
        ? "Aktif: lirik dicari otomatis saat video berganti"
        : "Mati: lirik tidak dicari otomatis saat video berganti";
    }

    if (source) {
      source.value = lyricSource;
    }
  }

  function updateKaraokeControls() {
    const toggle = document.getElementById(CONFIG.KARAOKE_TOGGLE_ID);

    const minus = document.getElementById(CONFIG.OFFSET_MINUS_ID);

    const plus = document.getElementById(CONFIG.OFFSET_PLUS_ID);

    const label = document.getElementById(CONFIG.OFFSET_LABEL_ID);

    if (label) {
      label.textContent = formatOffset(timingOffset);
      label.disabled = !hasSyncedLyrics;
    }

    if (minus) {
      minus.disabled = !hasSyncedLyrics;
    }

    if (plus) {
      plus.disabled = !hasSyncedLyrics;
    }

    if (!toggle) {
      return;
    }

    toggle.disabled = !hasSyncedLyrics;

    toggle.classList.toggle("off", !karaokeEnabled);

    if (!hasSyncedLyrics) {
      toggle.title =
        "Karaoke tidak tersedia: lirik ini tidak memiliki timestamp";

      toggle.setAttribute("aria-label", "Karaoke tidak tersedia");

      return;
    }

    if (karaokeEnabled) {
      toggle.title = "Karaoke aktif — klik untuk mematikan agar scroll bebas";

      toggle.setAttribute("aria-label", "Matikan karaoke");
    } else {
      toggle.title = "Karaoke nonaktif — scroll bebas";

      toggle.setAttribute("aria-label", "Aktifkan karaoke");
    }
  }

  // =========================================================
  // CURRENT VIDEO
  // =========================================================

  function updateCurrentVideo() {
    const videoId = getVideoId();

    if (videoId === currentVideoId) {
      return;
    }

    currentVideoId = videoId;

    resetPanelForNewVideo();
  }

  function resetPanelForNewVideo() {
    searchToken++;
    lastSearchResults = [];
    lyricSource = "all";
    lastQuery = "";

    clearLyrics();
    updateSearchControls();

    // Reset karaoke untuk video baru.
    karaokeEnabled = true;
    timingOffset = 0;

    updateKaraokeControls();
    populateResultDropdown([], "Belum ada hasil");
    showMessage("Klik Smart Search, atau ketik judul lagu lalu Cari.");
    setStatus("");
  }

  // =========================================================
  // RESULT DROPDOWN
  // =========================================================

  function populateResultDropdown(results, emptyText = "Tidak ada hasil") {
    const select = document.getElementById(CONFIG.RESULT_SELECT_ID);

    if (!select) {
      return;
    }

    clearNode(select);

    if (!results.length) {
      const option = document.createElement("option");

      option.value = "";

      option.textContent = emptyText;

      select.appendChild(option);

      return;
    }

    results.forEach((item, index) => {
      const option = document.createElement("option");

      option.value = String(index);

      let label = (item.primary ? "⭐ " : "") + (item.trackName || "Unknown");

      if (item.artistName) {
        label += ` — ${item.artistName}`;
      }

      if (item.albumName) {
        label += ` [${item.albumName}]`;
      }

      if (item.lines.length) {
        label += " · SYNC";
      }

      label += ` · ${item.source}`;

      if (item.duration) {
        const seconds = Math.round(item.duration);

        label += ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      }

      label += ` · cocok ${Math.round(item.score)}%`;

      option.textContent = label;

      select.appendChild(option);
    });

    select.value = "0";
  }

  // =========================================================
  // SHOW SELECTED LYRIC
  // =========================================================

  function showSelectedLyric(item) {
    clearLyrics();

    const token = currentRomajiToken;

    currentPlainLyrics = item.plain;

    if (item.instrumental) {
      renderInstrumental();
    } else if (item.lines.length) {
      currentLyrics = item.lines.map((line) => ({
        ...line,
        romaji: "",
        element: null,
        romajiElement: null,
      }));

      // Setiap lyric synced baru mulai dengan karaoke ON.
      hasSyncedLyrics = true;
      karaokeEnabled = true;

      updateKaraokeControls();
      renderSyncedLyrics();

      // Sinkronkan segera.
      setTimeout(() => syncLyrics(true), 50);
    } else if (item.plain.trim()) {
      renderPlainLyrics();
    } else {
      showMessage("Hasil ini tidak memiliki lirik.", "error");
    }

    showResultStatus(item);
    renderRomaji(token, item);
  }

  // =========================================================
  // INSTRUMENTAL
  // =========================================================

  function renderInstrumental() {
    const content = document.getElementById(CONFIG.CONTENT_ID);

    if (!content) {
      return;
    }

    clearNode(content);

    const message = createElement("div", {
      className: "lyric-message lyric-instrumental",

      text: "♪ Instrumental ♪",
    });

    content.appendChild(message);
  }

  // =========================================================
  // SYNCED LYRICS
  // =========================================================

  function renderSyncedLyrics() {
    const content = document.getElementById(CONFIG.CONTENT_ID);

    if (!content) {
      return;
    }

    clearNode(content);

    if (!currentLyrics.length) {
      showMessage("Lirik kosong.", "error");

      return;
    }

    currentLyrics.forEach((line, index) => {
      const pair = createElement("div", {
        className: "lyric-pair",
      });

      pair.dataset.index = String(index);

      pair.dataset.time = String(line.time);

      const original = createElement("div", {
        className: "lyric-line",

        text: line.text || "♪",
      });

      const romaji = createElement("div", {
        className: "lyric-romaji",

        text: "",
      });

      pair.appendChild(original);

      pair.appendChild(romaji);

      content.appendChild(pair);

      line.element = pair;

      line.romajiElement = romaji;
    });
  }

  // =========================================================
  // ROMAJI
  // =========================================================

  // Hanya baris berbahasa Jepang; kamus tidak dimuat bila tidak diperlukan.
  async function renderRomaji(token, item) {
    const lines = currentLyrics.filter((line) => /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/.test(line.text));

    if (!lines.length) {
      return;
    }

    try {
      setStatus("Memuat Romaji Jepang...");

      const kuroshiro = await getKuroshiro();

      for (let i = 0; i < lines.length; i++) {
        if (token !== currentRomajiToken) {
          return;
        }

        const line = lines[i];

        try {
          line.romaji =
            (await kuroshiro.convert(line.text, {
              to: "romaji",
              mode: "spaced",
              romajiSystem: "hepburn",
            })) || "";

          line.romajiElement.textContent = line.romaji;
        } catch (lineError) {
          console.warn("[YouTube Lyrics] Romaji line gagal:", line.text, lineError);
        }

        if (i % 4 === 0) {
          await sleep(0);
        }
      }

      if (token === currentRomajiToken) {
        showResultStatus(item);
      }
    } catch (error) {
      if (token !== currentRomajiToken) {
        return;
      }

      console.error("[YouTube Lyrics] Gagal membuat Romaji:", error);

      setStatus("Romaji gagal dibuat. Lirik asli tetap tersedia.");
    }
  }

  // =========================================================
  // PLAIN LYRICS
  // =========================================================

  function renderPlainLyrics() {
    const content = document.getElementById(CONFIG.CONTENT_ID);

    if (!content) {
      return;
    }

    clearNode(content);

    const lines = currentPlainLyrics.split(/\r?\n/);

    lines.forEach((text, index) => {
      const pair = createElement("div", {
        className: "lyric-pair",
      });

      pair.dataset.index = String(index);

      const original = createElement("div", {
        className: "lyric-line plain",

        text: text || " ",
      });

      const romaji = createElement("div", {
        className: "lyric-romaji",

        text: "",
      });

      pair.appendChild(original);

      pair.appendChild(romaji);

      content.appendChild(pair);

      currentLyrics.push({
        time: 0,

        text: text,

        romaji: "",

        element: pair,

        romajiElement: romaji,
      });
    });
  }

  // =========================================================
  // KARAOKE SYNC
  // =========================================================

  function syncLyrics(force = false) {
    /*
     * PENTING:
     *
     * Kalau plain lyrics atau instrumental,
     * jangan melakukan auto-scroll sama sekali.
     */
    if (!hasSyncedLyrics || !currentLyrics.length) {
      return;
    }

    /*
     * Karaoke OFF:
     * user benar-benar bebas scroll.
     */
    if (!karaokeEnabled && !force) {
      return;
    }

    /*
     * User baru saja melakukan manual scroll.
     * Jangan langsung tarik kembali.
     */
    if (!force && Date.now() < userScrollingUntil) {
      return;
    }

    const video = getVideoElement();

    // Saat iklan, currentTime adalah waktu iklan, bukan lagu.
    if (!video || isAdPlaying()) {
      return;
    }

    /*
     * Offset logic:
     *
     * +0.5s:
     *   lyric dianggap 0.5 detik lebih lambat.
     *
     * -0.5s:
     *   lyric dianggap 0.5 detik lebih cepat.
     *
     * Jadi:
     *
     * effectiveTime =
     * video.currentTime - timingOffset
     */
    const effectiveTime = video.currentTime - timingOffset;

    let activeIndex = -1;

    for (let i = 0; i < currentLyrics.length; i++) {
      if (currentLyrics[i].time <= effectiveTime) {
        activeIndex = i;
      } else {
        break;
      }
    }

    /*
     * Video belum mencapai timestamp pertama.
     */
    if (activeIndex < 0) {
      for (const line of currentLyrics) {
        if (!line.element) {
          continue;
        }

        line.element.classList.remove("active", "past");
      }

      lastActiveIndex = -1;

      return;
    }

    /*
     * Update visual active/past.
     */
    for (let i = 0; i < currentLyrics.length; i++) {
      const line = currentLyrics[i];

      if (!line.element) {
        continue;
      }

      line.element.classList.toggle("active", i === activeIndex);

      line.element.classList.toggle("past", i < activeIndex);
    }

    const activeLine = currentLyrics[activeIndex];

    if (!activeLine || !activeLine.element) {
      return;
    }

    /*
     * Jangan melakukan scroll setiap 200 ms.
     * Scroll hanya ketika active line berubah.
     */
    const shouldScroll = force || activeIndex !== lastActiveIndex;

    lastActiveIndex = activeIndex;

    if (!shouldScroll) {
      return;
    }

    const panel = document.getElementById(CONFIG.PANEL_ID);

    if (!panel || !panel.classList.contains("open")) {
      return;
    }

    const content = document.getElementById(CONFIG.CONTENT_ID);

    if (!content) {
      return;
    }

    const element = activeLine.element;

    /*
     * Panel dapat di-resize ke ukuran apa pun. Sediakan ruang vertikal
     * sebesar setengah viewport agar baris pertama dan terakhir juga dapat
     * diposisikan di tengah, bukan berhenti di batas scroll.
     */
    const verticalPadding = Math.max(20, content.clientHeight * 0.5);
    content.style.setProperty(
      "padding-top",
      `${verticalPadding}px`,
      "important",
    );
    content.style.setProperty(
      "padding-bottom",
      `${verticalPadding}px`,
      "important",
    );

    requestAnimationFrame(() => {
      if (!element.isConnected || !content.isConnected) return;

      const rect = element.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const karaokeBar = panel.querySelector(".lyric-karaoke-bar");
      const karaokeRect = karaokeBar?.getBoundingClientRect();
      const visibleTop = contentRect.top;
      const visibleBottom =
        karaokeRect &&
        karaokeRect.top > contentRect.top &&
        karaokeRect.top < contentRect.bottom
          ? karaokeRect.top - 8
          : contentRect.bottom;
      const visibleHeight = Math.max(1, visibleBottom - visibleTop);
      const viewportCenter = visibleTop + visibleHeight * 0.5;
      const elementCenter = rect.top + rect.height * 0.5;
      const maxScroll = Math.max(
        0,
        content.scrollHeight - content.clientHeight,
      );
      const targetScroll = clamp(
        content.scrollTop + elementCenter - viewportCenter,
        0,
        maxScroll,
      );

      if (Math.abs(content.scrollTop - targetScroll) <= 2) return;

      content.scrollTo({
        top: targetScroll,
        behavior: force ? "auto" : "smooth",
      });
    });
  }

  // =========================================================
  // START SYNC
  // =========================================================

  function startSync() {
    if (syncTimer) {
      clearInterval(syncTimer);
    }

    syncTimer = setInterval(function () {
      followCurrentVideo();
      syncLyrics(false);
    }, CONFIG.SYNC_INTERVAL);
  }

  window.addEventListener("stellar-panel-resize", () => {
    requestAnimationFrame(() => syncLyrics(true));
  });

  function setupPanelResizeObserver() {
    const lyricPanel = document.getElementById(CONFIG.PANEL_ID);
    if (!lyricPanel || !("ResizeObserver" in window)) return;
    new ResizeObserver(() => {
      requestAnimationFrame(() => syncLyrics(true));
    }).observe(lyricPanel);
  }

  // =========================================================
  // KEYBOARD
  // =========================================================

  function setupKeyboard() {
    document.addEventListener(
      "keydown",
      function (event) {
        const target = event.target;

        if (
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          target.isContentEditable
        ) {
          return;
        }

        /*
         * Alt + L
         * Toggle panel.
         */
        if (event.altKey && event.key.toLowerCase() === "l") {
          event.preventDefault();

          togglePanel();
        }

        /*
         * Alt + Shift + L
         * Search current title.
         */
        if (event.altKey && event.shiftKey && event.key.toLowerCase() === "l") {
          event.preventDefault();

          smartSearch();
        }
      },
      true,
    );
  }

  // =========================================================
  // MUTATION OBSERVER
  // =========================================================

  function setupMutationObserver() {
    if (mutationObserver) {
      return;
    }

    let scheduled = false;

    mutationObserver = new MutationObserver(function () {
      if (scheduled) {
        return;
      }

      scheduled = true;

      setTimeout(function () {
        scheduled = false;

        /*
         * YouTube sangat sering
         * memodifikasi DOM.
         *
         * Jangan rebuild panel
         * setiap mutation.
         */

        if (!document.getElementById(CONFIG.STYLE_ID)) {
          createStyle();
        }

        if (!document.getElementById(CONFIG.PANEL_ID)) {
          createPanel();
        }

        updateKaraokeControls();
      }, 250);
    });

    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  // =========================================================
  // YOUTUBE EVENTS
  // =========================================================

  function setupYouTubeEvents() {
    window.addEventListener("popstate", function () {
      setTimeout(updateCurrentVideo, 500);
    });

    document.addEventListener("yt-navigate-finish", function () {
      setTimeout(updateCurrentVideo, 500);
    });

    document.addEventListener("yt-page-data-updated", function () {
      setTimeout(updateCurrentVideo, 500);
    });

    let lastHref = window.location.href;

    setInterval(function () {
      if (window.location.href !== lastHref) {
        lastHref = window.location.href;

        setTimeout(updateCurrentVideo, 400);
      }
    }, 1000);
  }

  // =========================================================
  // WAIT FOR YOUTUBE
  // =========================================================

  async function waitForYouTube() {
    for (let i = 0; i < 30; i++) {
      if (document.body && getVideoId()) {
        return true;
      }

      await sleep(500);
    }

    return false;
  }

  // =========================================================
  // INIT
  // =========================================================

  async function init() {
    if (initialized) {
      return;
    }

    if (!document.body) {
      setTimeout(init, 500);

      return;
    }

    initialized = true;

    console.log("[YouTube Lyrics] Initializing v2.0.0...");

    /*
     * Patch Kuromoji sebelum library
     * digunakan.
     */
    installKuromojiXHRPatch();

    /*
     * UI.
     */
    createStyle();
    createPanel();
    setupPanelResizeObserver();

    updateKaraokeControls();

    /*
     * Current video.
     */
    currentVideoId = getVideoId();

    resetPanelForNewVideo();

    /*
     * Events.
     */
    setupKeyboard();
    setupYouTubeEvents();
    setupMutationObserver();

    /*
     * Karaoke timer.
     */
    startSync();

    /*
     * Jangan load Kuromoji saat startup.
     * Dictionary baru dimuat ketika Romaji diperlukan.
     */
    await waitForYouTube();

    updateCurrentVideo();

    console.log("[YouTube Lyrics] Ready.");
  }

  // =========================================================
  // START
  // =========================================================

  init();
})();
