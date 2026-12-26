(() => {
  "use strict";

  const BUTTON_ID = "yt-lyric-finder-button";
  const PANEL_ID = "yt-lyric-finder-panel";
  let suppressClickUntil = 0;

  function applySettings(settings) {
    const button = document.getElementById(BUTTON_ID);
    const panel = document.getElementById(PANEL_ID);
    if (button) button.style.setProperty("display", "none", "important");
    if (panel && settings.opacity !== undefined) {
      panel.style.setProperty("opacity", String(settings.opacity), "important");
    }
    if (settings.romaji !== undefined) {
      document.documentElement.classList.toggle(
        "stellar-romaji-hidden",
        !settings.romaji,
      );
      document.querySelectorAll(".lyric-romaji").forEach((node) => {
        node.style.setProperty(
          "display",
          settings.romaji ? "block" : "none",
          "important",
        );
      });
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "stellar-control") return;
    if (message.action === "open") {
      document.getElementById(PANEL_ID)?.classList.add("open");
    } else if (message.action === "settings") {
      applySettings(message);
    }
  });

  function addPrimaryHoverStyle() {
    if (document.getElementById("stellar-primary-hover-style")) return;
    const style = document.createElement("style");
    style.id = "stellar-primary-hover-style";
    style.textContent = `
      .stellar-romaji-hidden .lyric-romaji {
        display: none !important;
      }
      .lyric-search-button.primary:hover {
        background: rgba(255, 0, 51, 0.34) !important;
        border-color: rgba(255, 0, 51, 0.7) !important;
        color: #ffffff !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function makeDraggable(element, handle, onClick) {
    if (!element || element.dataset.stellarDragReady === "true") return;
    element.dataset.stellarDragReady = "true";
    handle.style.cursor = "move";

    let drag = null;
    handle.addEventListener("pointerdown", (event) => {
      if (
        event.button !== 0 ||
        (event.target.closest("button") && element.id === PANEL_ID)
      )
        return;
      const rect = element.getBoundingClientRect();
      drag = {
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        moved: false,
        width: rect.width,
        height: rect.height,
      };
      element.style.setProperty("left", `${rect.left}px`, "important");
      element.style.setProperty("top", `${rect.top}px`, "important");
      element.style.setProperty("right", "auto", "important");
      handle.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });

    handle.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;
      if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) drag.moved = true;
      if (!drag.moved) return;
      element.style.setProperty(
        "left",
        `${clamp(drag.left + deltaX, 0, window.innerWidth - drag.width)}px`,
        "important",
      );
      element.style.setProperty(
        "top",
        `${clamp(drag.top + deltaY, 0, window.innerHeight - drag.height)}px`,
        "important",
      );
      event.preventDefault();
    });

    const finish = (event) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      if (moved) suppressClickUntil = Date.now() + 250;
      handle.releasePointerCapture?.(event.pointerId);
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);

    if (element.id === BUTTON_ID) {
      element.addEventListener(
        "click",
        (event) => {
          if (Date.now() < suppressClickUntil) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        },
        true,
      );
    }
  }

  function makeResizable(panel) {
    if (!panel || panel.dataset.stellarResizeReady === "true") return;
    panel.dataset.stellarResizeReady = "true";

    const grips = [
      {
        name: "top-left",
        horizontal: "left",
        vertical: "top",
        cursor: "nwse-resize",
      },
      { name: "top", horizontal: null, vertical: "top", cursor: "ns-resize" },
      {
        name: "top-right",
        horizontal: "right",
        vertical: "top",
        cursor: "nesw-resize",
      },
      {
        name: "right",
        horizontal: "right",
        vertical: null,
        cursor: "ew-resize",
      },
      {
        name: "bottom-right",
        horizontal: "right",
        vertical: "bottom",
        cursor: "nwse-resize",
      },
      {
        name: "bottom",
        horizontal: null,
        vertical: "bottom",
        cursor: "ns-resize",
      },
      {
        name: "bottom-left",
        horizontal: "left",
        vertical: "bottom",
        cursor: "nesw-resize",
      },
      { name: "left", horizontal: "left", vertical: null, cursor: "ew-resize" },
    ];

    for (const { name, horizontal, vertical, cursor } of grips) {
      const grip = document.createElement("div");
      grip.className = `stellar-resize-grip stellar-resize-${name}`;
      Object.assign(grip.style, {
        position: "absolute",
        width: "18px",
        height: "18px",
        zIndex: "30",
        cursor,
        touchAction: "none",
      });
      if (horizontal) grip.style[horizontal] = "0";
      if (vertical) grip.style[vertical] = "0";
      if (!horizontal) {
        grip.style.left = "18px";
        grip.style.right = "18px";
        grip.style.width = "auto";
      }
      if (!vertical) {
        grip.style.top = "18px";
        grip.style.bottom = "18px";
        grip.style.height = "auto";
      }
      panel.appendChild(grip);

      let resize = null;
      grip.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        const rect = panel.getBoundingClientRect();
        panel.style.setProperty("max-width", "none", "important");
        panel.style.setProperty("max-height", "none", "important");
        panel.style.setProperty("min-width", "280px", "important");
        panel.style.setProperty("min-height", "260px", "important");
        panel.style.setProperty("box-sizing", "border-box", "important");
        resize = {
          startX: event.clientX,
          startY: event.clientY,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        };
        grip.setPointerCapture?.(event.pointerId);
        event.preventDefault();
        event.stopPropagation();
      });

      grip.addEventListener("pointermove", (event) => {
        if (!resize) return;
        const deltaX = event.clientX - resize.startX;
        const deltaY = event.clientY - resize.startY;
        const width =
          horizontal === "left"
            ? clamp(resize.width - deltaX, 280, resize.left + resize.width)
            : horizontal === "right"
              ? clamp(
                  resize.width + deltaX,
                  280,
                  window.innerWidth - resize.left,
                )
              : resize.width;
        const height =
          vertical === "top"
            ? clamp(resize.height - deltaY, 260, resize.top + resize.height)
            : vertical === "bottom"
              ? clamp(
                  resize.height + deltaY,
                  260,
                  window.innerHeight - resize.top,
                )
              : resize.height;
        if (horizontal === "left") {
          const left = resize.left + resize.width - width;
          panel.style.setProperty(
            "left",
            `${Math.max(0, left)}px`,
            "important",
          );
          panel.style.setProperty("right", "auto", "important");
        }
        if (vertical === "top") {
          const top = resize.top + resize.height - height;
          panel.style.setProperty("top", `${Math.max(0, top)}px`, "important");
          panel.style.setProperty("bottom", "auto", "important");
        }
        panel.style.setProperty("width", `${width}px`, "important");
        panel.style.setProperty("height", `${height}px`, "important");
        panel.getBoundingClientRect();
        window.dispatchEvent(
          new CustomEvent("stellar-panel-resize", {
            detail: {
              width: panel.offsetWidth,
              height: panel.offsetHeight,
            },
          }),
        );
        event.preventDefault();
        event.stopPropagation();
      });

      const finishResize = (event) => {
        resize = null;
        grip.releasePointerCapture?.(event.pointerId);
      };
      grip.addEventListener("pointerup", finishResize);
      grip.addEventListener("pointercancel", finishResize);
    }
  }

  function attach() {
    addPrimaryHoverStyle();
    const button = document.getElementById(BUTTON_ID);
    const panel = document.getElementById(PANEL_ID);
    if (button) makeDraggable(button, button);
    if (panel) {
      const header = panel.querySelector(".lyric-header");
      if (header) makeDraggable(panel, header);
      makeResizable(panel);
    }
  }

  attach();
  new MutationObserver(attach).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
