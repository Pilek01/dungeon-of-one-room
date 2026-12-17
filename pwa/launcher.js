(() => {
  "use strict";

  function validRelease(data) {
    return typeof data?.commit === "string" && /^[a-f0-9]{7,40}$/.test(data.commit) &&
      typeof data.version === "string" && /^v[0-9][a-zA-Z0-9.+-]{0,30}$/.test(data.version);
  }

  function rankedIdle(runtime) {
    if (!runtime) return false;
    const state = runtime.getSessionState?.();
    return ["IDLE", "FINALIZED", "ABANDONED_LOCAL_SESSION"].includes(state) &&
      !runtime.getSnapshot?.()?.pendingOperation;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {validRelease, rankedIdle};
    return;
  }

  const body = document.body;
  if (!body.classList.contains("mobile-touch")) return;
  const boot = document.getElementById("bootScreen");
  const overlay = document.getElementById("screenOverlay");
  const installed = navigator.standalone || ["standalone", "fullscreen", "minimal-ui"]
    .some(mode => matchMedia("(display-mode: " + mode + ")").matches);
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const dialog = document.createElement("dialog");
  dialog.id = "doorNotice";
  dialog.setAttribute("aria-labelledby", "doorTitle");
  dialog.innerHTML = `
    <div class="door-head"><img src="pwa/door-192.png" width="52" height="52" alt="">
      <h2 id="doorTitle"></h2></div>
    <p class="door-copy"></p><ol></ol>
    <p class="door-note" role="status"></p>
    <div class="door-actions"><button class="door-primary"></button><button>Later</button></div>`;
  body.append(dialog);
  const title = dialog.querySelector("h2");
  const copy = dialog.querySelector(".door-copy");
  const list = dialog.querySelector("ol");
  const note = dialog.querySelector(".door-note");
  const [accept, cancel] = dialog.querySelectorAll("button");

  // Keep the game's window-level boot and menu handlers out of native controls.
  function isolate(element) {
    for (const type of ["pointerdown", "click", "keydown", "keyup"]) {
      element.addEventListener(type, event => event.stopPropagation());
    }
  }
  isolate(dialog);

  if (installed) {
    boot.querySelector(".boot-press").textContent = "Tap to play";
  } else {
    const dock = document.createElement("div");
    dock.id = "doorLaunch";
    dock.innerHTML = `
      <button class="door-primary">Play fullscreen</button>
      <button class="door-install">Install game</button>
      <button class="door-browser">Play in browser</button>`;
    const [full, install, play] = dock.querySelectorAll("button");
    const canFull = document.fullscreenEnabled !== false && !!document.documentElement.requestFullscreen;
    full.hidden = !canFull;
    if (!canFull) {
      play.className = "door-primary";
      dock.prepend(play);
    }
    const preference = "door.hideInstall";
    try { install.hidden = localStorage.getItem(preference) === "1"; } catch {}
    isolate(dock);
    boot.querySelector(".boot-content").append(dock);
    function start() {
      if (!boot.matches(".hidden,.loading,.fading")) {
        window.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}));
      }
    }
    play.onclick = start;
    full.onclick = async () => {
      full.disabled = true;
      try { await document.documentElement.requestFullscreen({navigationUI:"hide"}); }
      catch { /* A denied fullscreen request must still allow play. */ }
      full.disabled = false;
      start();
    };

    let prompt;
    window.addEventListener("beforeinstallprompt", event => {
      if (install.hidden) return;
      event.preventDefault();
      prompt = event;
      if (dialog.open && dialog.dataset.kind === "install") showInstall();
    });
    window.addEventListener("appinstalled", () => {
      prompt = null;
      install.hidden = true;
      if (dialog.dataset.kind === "install") dialog.close();
    });
    function showInstall() {
      dialog.dataset.kind = "install";
      title.textContent = "Install DOOR";
      copy.textContent = "Launch from your home screen without browser bars. Play in portrait or landscape.";
      note.textContent = "Download Practice after installation to play offline. Saves may stay in this browser. Check Continue before a new run.";
      const steps = prompt ? [] : apple
        ? ["Open this page in Safari and tap Share.", "Choose Add to Home Screen.", "Enable Open as Web App if shown, then tap Add."]
        : ["Open the browser menu ⋮", "Choose Install app or Add to Home screen.", "If unavailable, open this page in Chrome."];
      list.replaceChildren(...steps.map(step => {
        const item = document.createElement("li");
        item.textContent = step;
        return item;
      }));
      accept.textContent = prompt ? "Install now" : "Got it";
      accept.disabled = false;
      accept.onclick = async () => {
        const current = prompt;
        prompt = null;
        dialog.close();
        if (!current) return;
        try { await current.prompt(); }
        catch { if (!boot.matches(".hidden,.loading")) showInstall(); }
      };
      cancel.textContent = "Play in browser";
      cancel.onclick = () => { dialog.close(); start(); };
      if (!dialog.open) dialog.showModal();
    }
    install.onclick = showInstall;
    const hide = document.createElement("button");
    hide.className = "door-hide";
    hide.textContent = "Don’t show again";
    hide.onclick = () => {
      try { localStorage.setItem(preference, "1"); } catch {}
      install.hidden = true;
      dialog.close();
    };
    dialog.append(hide);
  }

  const current = window.DUNGEON_BUILD_COMMIT;
  if (!current) return;
  const interval = 5 * 60 * 1000;
  let lastCheck = -Infinity;
  let pending;
  let later;
  let timer;

  function home(allowPack = false) {
    return document.visibilityState === "visible" && navigator.onLine &&
      body.matches(".mobile-touch.main-menu-only") && boot.classList.contains("hidden") &&
      !!overlay.querySelector(".overlay-card-main-menu:not(.overlay-card-pause-menu) [data-menu-index]") &&
      !document.querySelector(".ranked-v3-overlay:not([hidden]),dialog[open]:not(#doorNotice):not(#doorPack)") &&
      (allowPack || !document.querySelector("#doorPack[open]")) &&
      rankedIdle(window.DungeonOnlineV3);
  }

  function reachable(online) {
    if (body.hasAttribute("data-door-disconnected") === !online) return;
    body.toggleAttribute("data-door-disconnected", !online);
    window.dispatchEvent(new Event("door-connection"));
  }

  const offline = (installed || navigator.serviceWorker?.controller) && window.createDoorOffline?.({boot, installed, isolate, current, safe:() => home(true)});

  async function check(confirming = false) {
    if (!home() || pending || (!confirming && (dialog.open || Date.now() - lastCheck < interval))) return;
    if (confirming) {
      accept.disabled = true;
      note.textContent = "Checking the latest release…";
    }
    lastCheck = Date.now();
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("/release.json", {
        cache:"no-store", credentials:"omit", redirect:"error", signal:controller.signal
      });
      reachable(true);
      if (!response.ok) throw new Error("Release unavailable");
      const data = await response.json();
      if (!validRelease(data)) throw new Error("Invalid release");
      if (controller.signal.aborted || !home()) return;
      if (offline && !confirming && await offline.handle(data)) return;
      if (controller.signal.aborted || !home()) return;
      if (data.commit === current || data.commit === later) {
        if (confirming) dialog.close();
        return;
      }
      if (confirming && dialog.open && dialog.dataset.build === data.commit) {
        location.reload();
        return;
      }
      if (confirming && !dialog.open) return;
      dialog.dataset.kind = "update";
      dialog.dataset.build = data.commit;
      title.textContent = "Game update available";
      copy.textContent = "Current: " + window.GAME_VERSION + " · " + current +
        "\nNew: " + data.version + " · " + data.commit;
      list.replaceChildren();
      note.textContent = "Update to reload the game. Your saved progress stays on this device.";
      accept.textContent = "Update now";
      accept.onclick = () => check(true);
      cancel.textContent = "Later";
      cancel.onclick = () => {
        later = data.commit;
        dialog.close();
      };
      if (!dialog.open) dialog.showModal();
    } catch (error) {
      if (!controller.signal.aborted && error instanceof TypeError && home()) {
        reachable(false);
        lastCheck = Date.now() - interval + 30000;
        clearTimeout(timer);
        timer = null;
      }
      if (confirming && dialog.open) note.textContent = "Could not check the update. Try again when online.";
    } finally {
      clearTimeout(timeout);
      pending = null;
      accept.disabled = false;
      if (timer == null && !dialog.open && home()) sync();
    }
  }

  dialog.addEventListener("cancel", () => {
    if (dialog.dataset.kind === "update") later = dialog.dataset.build;
  });
  dialog.addEventListener("close", () => {
    if (dialog.dataset.kind === "update") {
      if (later !== dialog.dataset.build) lastCheck = -Infinity;
      pending?.abort();
      sync();
    }
  });

  // Observe menu transitions, never the canvas or the per-turn HUD.
  function sync() {
    if (!home()) {
      if (pending) lastCheck = -Infinity;
      clearTimeout(timer);
      timer = null;
      pending?.abort();
      if (dialog.open && dialog.dataset.kind === "update") {
        lastCheck = -Infinity;
        dialog.close();
      }
      return;
    }
    if (timer != null || dialog.open || pending) return;
    check();
    timer = setTimeout(() => {
      timer = null;
      sync();
    }, Math.max(1000, interval - (Date.now() - lastCheck)));
  }
  const observer = new MutationObserver(sync);
  observer.observe(body, {attributes:true, attributeFilter:["class"]});
  observer.observe(boot, {attributes:true, attributeFilter:["class"]});
  observer.observe(overlay, {childList:true});
  document.addEventListener("visibilitychange", sync);
  document.addEventListener("close", sync, true);
  window.addEventListener("pageshow", sync);
  window.addEventListener("online", () => {
    reachable(true);
    clearTimeout(timer);
    timer = null;
    lastCheck = -Infinity;
    sync();
  });
  window.addEventListener("offline", sync);
  sync();
})();
