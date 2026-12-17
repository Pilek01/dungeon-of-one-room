(() => {
  "use strict";
  const STORE = "door-hd1-v1";
  const ACTIVE = "/__door/active";
  const key = hash => "/__door/" + hash;
  const types = {
    js:"application/javascript", css:"text/css", html:"text/html; charset=utf-8",
    png:"image/png", jpg:"image/jpeg", mp3:"audio/mpeg", json:"application/json",
    webmanifest:"application/manifest+json"
  };
  const mime = url => url === "/" ? types.html : types[url.split(".").pop()];
  const mb = bytes => (bytes / 1e6).toFixed(1) + " MB";

  async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
  }

  async function read(url, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener("abort", abort);
    const timeout = setTimeout(abort, 60000);
    try {
      const result = await fetch(url, {cache:"no-store", credentials:"omit", redirect:"error",
        headers:{"X-Door-Download":"1"}, signal:controller.signal});
      if (result.status !== 200) throw Error("Download failed");
      return await result.arrayBuffer();
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  }

  const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
  async function manifest(release, signal) {
    const bytes = await read("/offline/manifest.json", signal);
    if (await digest(bytes) !== release.offline.hash) throw Error("Release changed");
    const data = decode(bytes);
    if (data.format !== 1 || data.commit !== release.commit || !data.files.some(f => f.url === "/")) {
      throw Error("Invalid offline edition");
    }
    for (const f of data.files) {
      if (!/^\/(?!\/|api\/)/.test(f.url) || f.url.includes("..") || !mime(f.url) ||
          !/^[a-f0-9]{64}$/.test(f.hash) || !Number.isSafeInteger(f.size) || f.size < 0) throw Error("Invalid file");
    }
    return data;
  }

  function plan(data, have) {
    const files = new Map(data.files.map(f => [f.url,f]));
    const needed = new Map();
    for (const f of files.values()) if (!have.has(f.hash)) needed.set(f.hash, f);
    const jobs = [];
    let bytes = 0;
    for (const file of needed.values()) bytes += file.size;
    for (const pack of data.packs) {
      const group = pack.files.map(url => files.get(url));
      if (!/^\/offline\/[a-f0-9]{64}\.bin$/.test(pack.src)) throw Error("Invalid pack");
      if (group.every(f => needed.has(f.hash))) {
        jobs.push({url:pack.src, group});
        for (const f of group) needed.delete(f.hash);
      }
    }
    for (const f of needed.values()) jobs.push({url:f.url, group:[f]});
    return {jobs,bytes};
  }

  async function inventory(cache) {
    return new Set((await cache.keys()).map(req => new URL(req.url).pathname.split("/").pop()));
  }

  async function storeJob(cache, job, signal, progress) {
    const bytes = await read(job.url, signal);
    let offset = 0;
    for (const file of job.group) {
      signal.throwIfAborted();
      const chunk = new Uint8Array(bytes, offset, file.size);
      if (await digest(chunk) !== file.hash) throw Error("File verification failed");
      await cache.put(key(file.hash), new Response(chunk, {headers:{
        "Content-Type":mime(file.url), "Content-Length":String(file.size), "Accept-Ranges":"bytes"
      }}));
      offset += file.size;
      progress(file.size);
    }
    if (offset !== bytes.byteLength) throw Error("Incomplete download");
  }

  async function download(cache, release, data, controller, report) {
    const signal = controller.signal;
    const {jobs,bytes} = plan(data, await inventory(cache));
    let done = 0;
    const progress = size => report(done += size, bytes);
    progress(0);
    let failure;
    async function consume() {
      try {
        while (jobs.length && !signal.aborted) await storeJob(cache,jobs.shift(),signal,progress);
      } catch (error) {
        failure ??= error;
        controller.abort();
      }
    }
    await Promise.all(Array.from({length:4}, consume));
    if (failure) throw failure;
    signal.throwIfAborted();
    if (plan(data,await inventory(cache)).jobs.length) throw Error("Missing files");
    const latest = decode(await read("/release.json", signal));
    if (latest.commit !== release.commit || latest.offline?.hash !== release.offline.hash) throw Error("Release changed");
    signal.throwIfAborted();
    // The single pointer write publishes a complete edition. Partial files
    // are content-addressed and cannot replace anything in the current game.
    const old = await cache.match(ACTIVE);
    const previous = old && await old.json();
    signal.throwIfAborted();
    await cache.put(ACTIVE, Response.json({commit:data.commit, files:data.files}));
    navigator.serviceWorker?.controller?.postMessage("DOOR_REFRESH");
    // Retain one prior edition for open windows. Only touch our own cache.
    const keep = new Set([...data.files,...(previous?.files || [])].map(f => f.hash));
    for (const hash of await inventory(cache)) {
      if (/^[a-f0-9]{64}$/.test(hash) && !keep.has(hash)) await cache.delete(key(hash)).catch(() => {});
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {plan,digest,download};
    return;
  }

  // WebKit can load <audio> outside the service worker. Give its media
  // pipeline document-scoped blob URLs for the already installed tracks.
  if (navigator.serviceWorker?.controller && /AppleWebKit/.test(navigator.userAgent) &&
      !/Chrome|Chromium|Edg\//.test(navigator.userAgent)) {
    const tracks = new Map();
    const media = window.doorOfflineAudio = {tracks, pending:true};
    media.ready = (async () => {
      const cache = await caches.open(STORE);
      const record = await cache.match(ACTIVE);
      if (!record) return;
      const {files} = await record.json();
      for (const file of files) {
        if (!file.url.endsWith(".mp3")) continue;
        const response = await cache.match(key(file.hash));
        if (response) tracks.set(decodeURIComponent(file.url.slice(1)), URL.createObjectURL(await response.blob()));
      }
    })().catch(() => {}).finally(() => { media.pending = false; });
  }

  window.createDoorOffline = function({boot, installed, isolate, safe, current}) {
    const panel = document.createElement("dialog");
    panel.id = "doorPack";
    panel.setAttribute("aria-labelledby","packTitle");
    panel.innerHTML = `
      <div class="door-head"><img src="pwa/door-192.png" alt="" width="50" height="50">
        <h2 id="packTitle">Offline Practice</h2></div>
      <p class="door-copy">Explore every floor in Practice, even without a connection.</p>
      <progress max="100" value="0" hidden aria-label="Download progress"></progress>
      <p class="door-note" role="status"></p>
      <div class="door-actions"><button class="door-primary">Download now</button><button>Later</button></div>`;
    document.body.append(panel);
    const title = panel.querySelector("h2");
    const text = panel.querySelector(".door-copy");
    const status = panel.querySelector(".door-note");
    const [start,close] = panel.querySelectorAll("button");
    const meter = panel.querySelector("progress");
    const entry = document.createElement("button");
    entry.id = "offlineEntry";
    entry.textContent = "Offline Practice";
    if (installed) boot.querySelector(".boot-content").append(entry);
    isolate(entry);
    isolate(panel);

    const supported = window.isSecureContext && "serviceWorker" in navigator && "caches" in window && crypto.subtle;
    const dismissed = "door.offlineAsked";
    const onGate = () => !boot.matches(".loading,.hidden,.fading");
    let operation;
    let downloading = false;
    let deferred;
    let offered = false;
    let ready = false;
    let active;
    const inspect = async () => {
      if (!supported) return;
      const cache = await caches.open(STORE);
      const record = await cache.match(ACTIVE);
      active = record && await record.json();
      ready = !!active && active.files.every(f => f.hash) && !!navigator.serviceWorker.controller;
      if (ready) {
        const have = await inventory(cache);
        ready = active.files.every(f => have.has(f.hash));
      }
      entry.textContent = ready ? "Offline Practice ready" : active ? "Repair offline game" : "Download offline game";
    };
    const inspected = inspect().catch(() => {});
    function dismiss() {
      operation?.abort();
      if (downloading) return;
      panel.close();
    }
    close.onclick = dismiss;
    panel.oncancel = event => { event.preventDefault(); dismiss(); };
    panel.onclose = () => { if (!panel.open) operation?.abort(); };
    window.addEventListener("offline", () => { if (downloading) operation?.abort(); });

    function buttons(primary,secondary) {
      start.hidden = !primary;
      start.disabled = false;
      start.textContent = primary || "";
      close.textContent = secondary;
    }

    async function offer(release) {
      if (panel.open || !(onGate() || safe())) return;
      offered = true;
      try { localStorage.setItem(dismissed,"1"); } catch {}
      const ctrl = operation = new AbortController();
      title.textContent = "Offline Practice";
      meter.hidden = true;
      text.textContent = "Explore every floor with music and sound, even without a connection.";
      status.textContent = "Checking files…";
      buttons(null,"Close");
      panel.showModal();
      try {
        await inspected;
        if (ctrl.signal.aborted) return;
        if (!supported) {
          status.textContent = "Offline storage is unavailable. Try a regular browser profile.";
          return;
        }
        // A complete older edition must not mask a pending update on Resume.
        const target = release?.commit || deferred;
        if (ready && (!target || active.commit === target)) {
          status.textContent = "Offline mode ready. Ranked and global scores require internet.";
          return;
        }
        if (!navigator.onLine) throw Error("Offline");
        const edition = release || decode(await read("/release.json",ctrl.signal));
        const data = await manifest(edition,ctrl.signal);
        const cache = await caches.open(STORE);
        const have = await inventory(cache);
        const {bytes} = plan(data, have);
        if (ctrl.signal.aborted) return;
        const update = !!active && edition.commit !== active.commit;
        deferred = edition.commit;
        if (update) {
          title.textContent = "Game update available";
          text.textContent = "Build " + active.commit + " → " + edition.commit + ". Your current edition stays playable until the update is verified.";
        }
        const resume = data.files.some(f => have.has(f.hash));
        const storage = await navigator.storage?.estimate?.().catch(() => null);
        if (ctrl.signal.aborted) return;
        const free = storage?.quota - storage?.usage;
        status.textContent = mb(bytes) + " to download · " +
          (free < bytes ? "Free up space before downloading." : "Wi-Fi recommended");
        buttons(update ? "Update now" : resume ? "Resume" : "Download now", "Later");
        start.onclick = async () => {
          if (downloading || !(onGate() || safe())) return;
          downloading = true;
          buttons(null,"Pause");
          meter.hidden = false;
          meter.value = 0;
          title.textContent = "Preparing the dungeon";
          text.textContent = "Keep the app open. Verified files are saved as you go.";
          try {
            navigator.storage?.persist?.().catch(() => {});
            const run = async lock => {
              if (!lock) throw Error("Busy");
              const reg = await navigator.serviceWorker.register("/door-sw.js",{scope:"/",updateViaCache:"none"});
              if (!reg.active) {
                await Promise.race([navigator.serviceWorker.ready, new Promise((_,reject) =>
                  setTimeout(() => reject(Error("Service worker not ready")),30000))]);
              }
              await download(cache, edition, data, ctrl, (done,size) => {
                const percent = size ? Math.floor(100 * done / size) : 100;
                meter.value = percent;
                const line = percent + "% · " + mb(done) + " / " + mb(size);
                if (line !== status.textContent) status.textContent = line;
              });
            };
            if (navigator.locks) await navigator.locks.request(STORE,{ifAvailable:true},run);
            else await run(true);
            await inspect();
            if (!ready) throw Error("Reopen");
            title.textContent = "Offline mode ready";
            text.textContent = "Practice and Continue are available offline.";
            status.textContent = "Keep site data on this device. Ranked and global scores require internet.";
            buttons(null,"Done");
            if (edition.commit !== current && (onGate() || safe())) location.reload();
          } catch (error) {
            title.textContent = "Download paused";
            text.textContent = error.name === "QuotaExceededError" ? "Free some space on this device." :
              error.message === "Busy" ? "Another window is downloading the game." :
              "Reconnect and resume. Verified files are kept on this device.";
            buttons("Resume","Later");
            start.onclick = () => {panel.close();setTimeout(() => offer(),50);};
            entry.textContent = "Resume download";
          } finally {
            downloading = false;
          }
        };
      } catch {
        if (ctrl.signal.aborted) return;
        status.textContent = "Connect to the internet to download or repair the game.";
        buttons(null,"Close");
      }
    }
    entry.onclick = () => offer();
    return {
      async handle(release) {
        await inspected;
        if (!supported || !release.offline || !safe()) return false;
        if (active && (release.commit !== active.commit || !ready)) {
          if (release.commit !== deferred) await offer(release);
          return true;
        }
        let asked;
        try { asked = localStorage.getItem(dismissed); } catch {}
        if (installed && !active && !asked && !offered && release.commit === current) await offer(release);
        return false;
      }
    };
  };
})();
