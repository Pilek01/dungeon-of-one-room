(function exposeRankedV3Ui(root, factory) {
  "use strict";
  const api = factory(root);
  if (root) root.DungeonRankedV3Ui = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "object" ? globalThis : null, function createUiModule(root) {
  "use strict";

  function text(element, value) {
    element.textContent = String(value ?? "");
    return element;
  }

  function createElement(documentRef, tag, className, value = "") {
    const element = documentRef.createElement(tag);
    if (className) element.className = className;
    return text(element, value);
  }

  function playerText(value) {
    const clean = String(value || "")
      .replace(/[_-]+/gu, " ")
      .replace(/\s+/gu, " ")
      .trim();
    return clean ? `${clean[0].toUpperCase()}${clean.slice(1)}` : "";
  }

  function deriveHudRunStatus(publicState, options = {}) {
    if (options.ranked !== true) return null;

    const syncing = options.syncing === true;
    const previous = options.previous && typeof options.previous === "object"
      ? options.previous
      : null;
    if (syncing && (!publicState || typeof publicState !== "object") && previous) {
      return Object.freeze({
        ...previous,
        syncing: true,
        tooltip: `${String(previous.tooltip || "Ranked status is unchanged.")} Synchronization pending; showing the last confirmed status.`
      });
    }

    const state = publicState && typeof publicState === "object" ? publicState : {};
    const eligibility = String(state.rankEligibility || "").toLowerCase();
    const assistanceClass = String(
      state.assistanceClass || state.testAssistance?.class || "none"
    ).toLowerCase();
    const reasonCodes = Array.isArray(state.rankIntegrity?.reasonCodes)
      ? state.rankIntegrity.reasonCodes
      : Array.isArray(state.rankIntegrity?.reasons)
        ? state.rankIntegrity.reasons
        : [];
    const reasonCode = String(reasonCodes[0] || state.rankIntegrity?.reasonCode || "");
    let kind = "invalid";
    let label = "Ranked eligibility unconfirmed";
    let tooltip = "Ranked eligibility has not been confirmed by the server.";

    if (eligibility === "provisional") {
      label = "Ranked integrity lost";
      tooltip = `Ranked integrity lost. This run will not be submitted.${reasonCode ? ` Reason: ${reasonCode}.` : ""}`;
    } else if (eligibility === "official" && assistanceClass === "observer_bot") {
      kind = "observer";
      label = "Observer Bot test run";
      tooltip = "Observer Bot test run. Integrity is valid, but this run is excluded from the official leaderboard.";
    } else if (eligibility === "official" && assistanceClass === "none") {
      kind = "official";
      label = "Leaderboard eligible";
      tooltip = "Leaderboard eligible. Last confirmed by the Ranked server.";
    } else if (eligibility === "official" && ["cheats", "mixed"].includes(assistanceClass)) {
      label = "Assisted run";
      tooltip = "Assisted run. This run is excluded from the official leaderboard.";
    }

    if (syncing) {
      tooltip += " Synchronization pending; showing the last confirmed status.";
    }
    return Object.freeze({
      kind,
      syncing,
      label,
      tooltip,
      reasonCode
    });
  }

  function relicId(choice) {
    return String(choice?.relicId || choice?.publicData?.relicId || choice?.publicData?.id || "");
  }

  function relicDetails(choice) {
    const id = relicId(choice);
    const catalog = root?.DungeonRelicData;
    const relic = Array.isArray(catalog?.RELICS)
      ? catalog.RELICS.find((entry) => entry.id === id)
      : null;
    const rarity = String(relic?.rarity || choice?.publicData?.rarity || "normal").toLowerCase();
    const rarityInfo = catalog?.RARITY?.[rarity] || catalog?.RARITY?.normal || {
      label: "Normal",
      color: "#b0b8c4",
      border: "#b0b8c455",
      bg: "#b0b8c414"
    };
    return id ? {
      id,
      name: String(relic?.name || choice?.name || choice?.label || id),
      description: String(relic?.desc || choice?.description || choice?.publicData?.description || ""),
      icon: String(relic?.icon || relic?.iconSrc || ""),
      rarity,
      rarityInfo
    } : null;
  }

  // The runtime owns the offer and the callback. A rendered choice is only
  // a preview until the same offer is still present at confirmation time.
  function choiceToken(snapshot, id) {
    const state = snapshot?.publicState;
    if (!state || snapshot.pendingOperation || !id) return null;
    const offer = state.relicReplacement || state.relicOffer || state.metaTransactionOffer || state.startingRelicOffer;
    const item = (offer?.choices || offer?.publicChoices || []).find(
      choice => (choice.replacementChoiceId || choice.choiceId) === id
    );
    const token = offer?.offerId || offer?.transactionId || item?.transactionId;
    if (!item || !token || (state.metaTransactionOffer === offer && item.status !== "available")) return null;
    return JSON.stringify([snapshot.runId || state.runId, snapshot.revision, token, id, item.transactionId, item.relicId, item.cost]);
  }

  function createUi(documentRef = globalThis.document) {
    const entry = createElement(documentRef, "button", "ranked-v3-entry", "Ranked (Online)");
    entry.type = "button";
    entry.hidden = true;
    entry.tabIndex = -1;
    entry.setAttribute("aria-label", "Start Ranked (Online). Connection required.");

    const overlay = createElement(documentRef, "section", "ranked-v3-overlay");
    overlay.hidden = true;
    overlay.dataset.view = "message";
    overlay.setAttribute("aria-live", "polite");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("role", "dialog");
    overlay.addEventListener("pointerdown", (event) => event.stopPropagation());
    overlay.addEventListener("click", (event) => event.stopPropagation());
    overlay.addEventListener("keydown", (event) => {
      if (overlay.hidden) return;
      event.stopPropagation();
      if (event.key === "Tab" && onTouch() && overlay.dataset.view !== "sync") {
        const controls = [...overlay.querySelectorAll("button:enabled,input:enabled,[tabindex='0']")]
          .filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first || documentRef.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
      if (event.key === "Escape" && overlay.dataset.view === "reference-plate") {
        event.preventDefault();
        setOpen(false);
      }
    });
    const card = createElement(documentRef, "div", "ranked-v3-card");
    const eyebrow = createElement(documentRef, "p", "ranked-v3-eyebrow relic-draft-kicker", "Ranked Descent");
    const title = createElement(documentRef, "h2", "ranked-v3-title overlay-title");
    const status = createElement(documentRef, "p", "ranked-v3-status overlay-sub");
    const body = createElement(documentRef, "div", "ranked-v3-body");
    const actions = createElement(documentRef, "div", "ranked-v3-actions");
    card.append(eyebrow, title, status, body, actions);
    overlay.append(card);
    documentRef.body.append(entry, overlay);

    function clear(element) {
      while (element.firstChild) element.removeChild(element.firstChild);
    }

    function setView(view) {
      presentation++;
      const normalized = String(view || "message");
      overlay.dataset.view = normalized;
      body.className = normalized === "relic"
        ? "ranked-v3-body relic-draft-panel"
        : normalized === "reference-plate"
          ? "ranked-v3-body ranked-v3-body-reference-plate"
          : "ranked-v3-body";
      card.className = [
        "ranked-v3-card",
        normalized === "relic" ? "ranked-v3-card-relic overlay-card-relic-starting" : "",
        normalized === "leaderboard" ? "ranked-v3-card-leaderboard" : "",
        normalized === "reference-plate" ? "ranked-v3-card-reference-plate" : "",
        normalized === "menu" ? "ranked-v3-card-menu" : "",
        normalized === "sync" ? "ranked-v3-card-sync" : ""
      ].filter(Boolean).join(" ");
    }

    const onTouch = () => documentRef.body.classList?.contains?.("mobile-touch");
    let opener;
    let presentation = 0;
    function setOpen(open) {
      if (onTouch() && open && overlay.hidden) opener = documentRef.activeElement;
      if (!open) presentation++;
      if (!open && overlay.contains(documentRef.activeElement)) {
        documentRef.activeElement?.blur?.();
      }
      overlay.hidden = !open;
      const sync = open && overlay.dataset.view === "sync";
      documentRef.body.classList.toggle("ranked-v3-modal-open", open && !sync);
      documentRef.body.classList.toggle("ranked-v3-sync-open", sync);
      if (onTouch() && !open) {
        if (opener?.isConnected) opener.focus?.({ preventScroll: true });
        opener = null;
      }
    }

    function moveActionFocus(offset) {
      const buttons = Array.from(actions.querySelectorAll("button:not(:disabled)"));
      if (!buttons.length) return;
      const currentIndex = buttons.indexOf(documentRef.activeElement);
      const nextIndex = currentIndex < 0
        ? (offset > 0 ? 0 : buttons.length - 1)
        : (currentIndex + offset + buttons.length) % buttons.length;
      const button = buttons[nextIndex];
      button.focus();
    }

    actions.addEventListener("keydown", (event) => {
      if (["ArrowRight", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        moveActionFocus(1);
      } else if (["ArrowLeft", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        moveActionFocus(-1);
      }
    });

    function button(label, onClick, disabled = false) {
      const control = createElement(documentRef, "button", "ranked-v3-button", label);
      control.type = "button";
      control.disabled = disabled;
      control.addEventListener("click", onClick, { once: true });
      return control;
    }

    function showMessage(heading, message, controls = []) {
      setView("message");
      text(title, heading);
      text(status, message);
      clear(body);
      clear(actions);
      for (const control of controls) actions.append(control);
      setOpen(true);
      root?.requestAnimationFrame?.(() => actions.querySelector("button:not(:disabled)")?.focus());
    }

    function showMenu(heading, message, controls = []) {
      setView("menu");
      text(title, heading);
      text(status, message);
      clear(body);
      clear(actions);
      for (const control of controls) actions.append(control);
      setOpen(true);
      root?.requestAnimationFrame?.(() => actions.querySelector("button:not(:disabled)")?.focus());
    }

    function showSync(message = "Saving progress...") {
      setView("sync");
      text(title, message);
      text(status, "");
      clear(body);
      clear(actions);
      setOpen(true);
    }

    function buildChoice(choice, index, hasRelics, activate) {
      const details = relicDetails(choice);
      const row = createElement(documentRef, "button", "ranked-v3-choice");
      row.type = "button";
      row.dataset.choiceId = String(choice.choiceId || "");
      row.setAttribute("aria-selected", "false");
      if (hasRelics && details) {
        row.className = [
          "ranked-v3-choice",
          "ranked-v3-choice-relic",
          "relic-draft-choice",
          "relic-draft-choice-starting",
          `relic-draft-choice-${details.rarity}`
        ].join(" ");
        row.dataset.relicId = details.id;
        row.style.setProperty("--relic-accent", details.rarityInfo.color);
        row.style.setProperty("--relic-border", details.rarityInfo.border);
        row.style.setProperty("--relic-bg", details.rarityInfo.bg);
        if (details.icon) {
          const icon = createElement(documentRef, "img", "relic-draft-icon");
          icon.src = details.icon;
          icon.alt = "";
          icon.draggable = false;
          row.append(icon);
        }
        row.append(createElement(documentRef, "span", "relic-draft-key", String(index + 1).padStart(2, "0")));
        const copy = createElement(documentRef, "div", "relic-draft-choice-copy");
        copy.append(
          createElement(documentRef, "span", "relic-draft-rarity", String(details.rarityInfo.label || details.rarity)),
          createElement(documentRef, "strong", "", details.name),
          createElement(documentRef, "small", "", details.description)
        );
        row.append(copy);
        row.setAttribute("aria-label", `${details.name}. ${details.description}`);
      } else {
        const name = createElement(documentRef, "strong", "", playerText(choice.name || choice.label || details?.name || "Choice"));
        const description = createElement(
          documentRef,
          "span",
          "",
          playerText(choice.description || choice.publicData?.description || details?.description || "")
        );
        row.append(name, description);
      }
      row.addEventListener("click", () => activate(index));
      return row;
    }

    function showChoices(heading, message, choices, onChoose) {
      const safeChoices = Array.isArray(choices) ? choices : [];
      const hasRelics = safeChoices.some((choice) => relicDetails(choice));
      setView(hasRelics ? "relic" : "choices");
      text(title, heading);
      text(status, message);
      clear(body);
      clear(actions);
      const list = createElement(documentRef, "div", "ranked-v3-choice-list");
      const mobile = onTouch();
      const revision = presentation;
      const snapshot = () => root?.DungeonOnlineV3?.getSnapshot?.();
      const initial = mobile ? snapshot() : null;
      const tokens = mobile ? safeChoices.map(choice => choiceToken(initial,choice.choiceId)) : [];
      const confirm = mobile ? createElement(documentRef,"button","ranked-v3-button touch-confirm","Select an option") : null;
      if (confirm) {
        confirm.type = "button";
        confirm.disabled = true;
        actions.append(confirm);
      }
      if (hasRelics) list.classList.add("relic-draft-grid", "relic-draft-grid-standard");
      let selectedIndex = 0;
      let locked = false;
      const rows = [];
      const select = (index, focus = true) => {
        if (!rows.length) return;
        selectedIndex = (index + rows.length) % rows.length;
        rows.forEach((row, rowIndex) => {
          const selected = rowIndex === selectedIndex;
          row.classList.toggle("hd-nav-selected", selected);
          row.setAttribute("aria-selected", String(selected));
        });
        if (confirm && !locked) {
          const label = rows[selectedIndex].querySelector("strong")?.textContent;
          text(confirm, "Confirm " + (label || "choice"));
          confirm.disabled = false;
        }
        if (focus) rows[selectedIndex].focus();
      };
      const activate = (index) => {
        if (locked || !rows[index] || (mobile && (presentation !== revision || overlay.hidden))) return;
        if (mobile) {
          const id = safeChoices[index].choiceId;
          if (!tokens[index] || tokens[index] !== choiceToken(snapshot(),id)) {
            confirm.disabled = true;
            text(status, "Offer changed. Wait for the current choices.");
            return;
          }
          for (const control of [...rows,...actions.querySelectorAll("button")]) control.disabled = true;
          text(confirm, "Confirming…");
        }
        locked = true;
        onChoose(String(safeChoices[index]?.choiceId || ""));
      };
      if (confirm) confirm.addEventListener("click", () => activate(selectedIndex));
      const pick = mobile ? index => { if (!locked && revision === presentation) select(index,false); } : activate;
      safeChoices.forEach((choice, index) => {
        const row = buildChoice(choice, index, hasRelics, pick);
        rows.push(row);
        list.append(row);
      });
      list.addEventListener("keydown", (event) => {
        if (["ArrowRight", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          select(selectedIndex + 1);
        } else if (["ArrowLeft", "ArrowUp"].includes(event.key)) {
          event.preventDefault();
          select(selectedIndex - 1);
        } else if (["Enter", " "].includes(event.key)) {
          event.preventDefault();
          pick(selectedIndex);
        } else if (/^[1-9]$/u.test(event.key)) {
          const index = Number(event.key) - 1;
          if (rows[index]) {
            event.preventDefault();
            select(index, false);
            pick(index);
          }
        }
      });
      body.append(list);
      setOpen(true);
      if (!mobile) select(0, false);
      root?.requestAnimationFrame?.(() => {
        if (!mobile || presentation === revision) rows[0]?.focus();
      });
    }

    function showContent(heading, message, content, controls = []) {
      const referencePlate = content?.classList?.contains("ranked-v3-reference-plate");
      const leaderboard = referencePlate || content?.classList?.contains("ranked-v3-leaderboard-list") ||
        content?.classList?.contains("ranked-v3-leaderboard-detail");
      setView(referencePlate ? "reference-plate" : (leaderboard ? "leaderboard" : "content"));
      text(title, heading);
      text(status, message);
      clear(body);
      clear(actions);
      if (content) body.append(content);
      for (const control of controls) actions.append(control);
      setOpen(true);
      if (referencePlate) root?.requestAnimationFrame?.(() => body.querySelector(".ranked-v3-reference-plate button:not(:disabled)")?.focus());
    }

    return Object.freeze({
      entry,
      overlay,
      button,
      setEntryVisible: () => { entry.hidden = true; },
      showMessage,
      showMenu,
      showSync,
      showChoices,
      showContent,
      hide: () => setOpen(false),
      setStatus: (message) => text(status, message)
    });
  }

  return Object.freeze({ createUi, deriveHudRunStatus, relicDetails, playerText, choiceToken });
});
