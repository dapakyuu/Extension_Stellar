const opacity = document.getElementById("opacity");
const opacityValue = document.getElementById("opacity-value");
const romaji = document.getElementById("romaji");
const status = document.getElementById("status");

const savedOpacity = Number(localStorage.getItem("stellar-opacity") || "1");
const savedRomaji = localStorage.getItem("stellar-romaji") !== "false";
opacity.value = String(Math.round(savedOpacity * 100));
romaji.checked = savedRomaji;
updateOpacityLabel();
send({
  type: "stellar-control",
  action: "settings",
  opacity: savedOpacity,
  romaji: savedRomaji,
});

function updateOpacityLabel() {
  opacityValue.textContent = `${opacity.value}%`;
}

function send(message) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab?.id || !tab.url?.startsWith("https://www.youtube.com/")) {
      status.textContent = "Open a YouTube video first.";
      return;
    }
    chrome.tabs.sendMessage(tab.id, message, () => {
      if (chrome.runtime.lastError)
        status.textContent = "Refresh the YouTube tab first.";
    });
  });
}

document.getElementById("open").addEventListener("click", () => {
  send({ type: "stellar-control", action: "open" });
});

opacity.addEventListener("input", () => {
  updateOpacityLabel();
  const value = Number(opacity.value) / 100;
  localStorage.setItem("stellar-opacity", String(value));
  send({ type: "stellar-control", action: "settings", opacity: value });
});

romaji.addEventListener("change", () => {
  localStorage.setItem("stellar-romaji", String(romaji.checked));
  send({ type: "stellar-control", action: "settings", romaji: romaji.checked });
});
