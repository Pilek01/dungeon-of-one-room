(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DungeonMobileExperience = api;
})(typeof window !== 'undefined' ? window : null, function() {
  'use strict';
  // Presentation-only entry latch. It never advances depth or settles rewards.
  function createPortalGate() {
    let seen = null;
    return model => {
      if (!model.onPortal || !model.enabled || model.phase !== 'playing') { seen = null; return false; }
      if (model.blocked) { seen = null; return false; }
      if (model.automated || !model.cleared || model.enemies > 0) return false;
      if (seen === model.location) return false;
      seen = model.location;
      return true;
    };
  }
  function combatLayout(width, height) {
    const portrait = Math.min(width - 16, height - 304, 576);
    const landscape = Math.min(height - 16, width - 336, 576);
    const wide = landscape > portrait || (landscape === portrait && width > height);
    const side = Math.max(1, wide ? landscape : portrait);
    const spare = height - side - 304;
    const stacked = !wide && spare >= 54;
    const short = wide && height < 316;
    const cell = wide
      ? Math.min((width - side - 32) / 6, short ? 48 : (height - 124) / 4, 76)
      : Math.min((width - 16) / 6 - 3, (height - side - (stacked ? 208 : 156)) / 3, 76);
    return {wide, short, stacked, side, cell:Math.max(48, Math.floor(cell))};
  }

  function layout() {
    if (!document.body.classList.contains('mobile-touch')) return;
    const board = document.querySelector('#layoutTrack > .board');
    if (!board || document.activeElement?.matches('input,textarea,[contenteditable=true]')) return;
    const style = getComputedStyle(board);
    const width = window.innerWidth - parseFloat(style.getPropertyValue('--mv-safe-l')) - parseFloat(style.getPropertyValue('--mv-safe-r'));
    const height = Math.min(window.innerHeight, window.visualViewport?.height || Infinity);
    const usable = height - parseFloat(style.getPropertyValue('--mv-safe-t')) - parseFloat(style.getPropertyValue('--mv-safe-b'));
    const {wide, short, stacked, side, cell} = combatLayout(width, usable);
    board.classList.toggle('combat-wide', wide);
    board.classList.toggle('combat-short', short);
    board.classList.toggle('combat-narrow', wide && (width - side - 16) / 2 < 212);
    board.classList.toggle('combat-stacked', stacked);
    board.style.setProperty('--mobile-playfield-size', side + 'px');
    board.style.setProperty('--mv-cell', cell + 'px');
    board.style.setProperty('--mv-height', height + 'px');
  }

  // Bind a selection to its original node. Replacing the list invalidates it,
  // even when a new offer uses the same numbered shortcut.
  function createSelection(current, submit) {
    let choice = null;
    let locked = false;
    return {
      select(row) {
        if (locked || !current(row)) return false;
        choice = row;
        return true;
      },
      confirm() {
        if (locked || !choice || !current(choice)) return false;
        locked = true;
        submit(choice);
        return true;
      }
    };
  }

  function bindMobileAudio({audio, mobile, suppressed, syncMusic}, page = window, doc = document) {
    const pending = new Set();
    let away = false;
    let frozen = false;
    let paused = false;
    let resumeContext = false;
    let deferredMusic = false;
    const hidden = () => mobile() && (away || frozen || doc.hidden);
    const forget = track => pending.delete(track);

    function restore() {
      if (hidden() || suppressed()) return;
      if (resumeContext && audio.ctx) {
        resumeContext = false;
        audio.ctx.resume().catch(() => { resumeContext = true; });
      }
      for (const track of pending) {
        if (!track.paused || track.ended) {
          forget(track);
          continue;
        }
        // Keep the position and retry on user activation if autoplay is denied.
        const playing = track.play();
        playing?.then(() => { if (!track.paused) forget(track); }, () => {});
      }
    }

    function sync() {
      if (hidden()) {
        if (paused) return;
        paused = true;
        for (const track of [audio.currentBgm, audio.splash, audio.deathSample,
          audio.victorySample, audio.finalGameOverSample]) {
          if (!track || track.paused || track.ended) continue;
          pending.add(track);
          track.pause();
        }
        const ctx = audio.ctx;
        if (ctx && (ctx.state === 'running' || ctx.state === 'interrupted')) {
          resumeContext = true;
          ctx.suspend().catch(() => {});
        }
      } else if (paused || deferredMusic) {
        paused = false;
        if (suppressed()) {
          pending.clear();
          resumeContext = false;
        } else {
          if (deferredMusic) {
            forget(audio.currentBgm);
            syncMusic();
          }
          restore();
        }
        deferredMusic = false;
      }
    }

    doc.addEventListener('visibilitychange', sync);
    doc.addEventListener('freeze', () => { frozen = true; sync(); });
    doc.addEventListener('resume', () => { frozen = false; sync(); });
    page.addEventListener('pagehide', () => { away = true; sync(); });
    page.addEventListener('pageshow', () => { away = false; sync(); });
    for (const name of ['pointerup', 'keydown']) {
      page.addEventListener(name, () => { if (pending.size || resumeContext) restore(); }, true);
    }
    return {hidden, forget, deferMusic: () => { deferredMusic = true; }, pending: track => pending.has(track)};
  }

  function guardSurfaceTaps(page = window) {
    const {document} = page;
    // Let the browser pan normally. A drag must not become a purchase on release.
    const layers = '#screenOverlay.visible, #mobileJourneyDialog[open], .ranked-v3-overlay:not([hidden])';
    const controls = 'button,[role=button],[data-record-tooltip]';
    let press;
    const cancel = () => { if (press) press.cancelled = true; };
    page.addEventListener('pointerdown', e => {
      if (!document.body.classList.contains('mobile-touch')) return;
      if (!e.isPrimary) { cancel(); return; }
      const layer = e.target.closest?.(layers);
      press = layer && {layer, target:e.target.closest(controls), id:e.pointerId, type:e.pointerType, x:e.clientX, y:e.clientY};
    }, true);
    const check = e => {
      if (!press || e.pointerId !== press.id) return;
      if (e.type === 'pointerup') press.released = true;
      if (Math.hypot(e.clientX-press.x, e.clientY-press.y) > 10 ||
          !press.target?.contains(document.elementFromPoint(e.clientX,e.clientY))) cancel();
    };
    for (const name of ['pointermove','pointerup']) page.addEventListener(name, check, true);
    for (const name of ['pointercancel','blur','pagehide','orientationchange','resize']) page.addEventListener(name, cancel);
    document.addEventListener('visibilitychange', cancel);
    page.addEventListener('click', e => {
      if (!press || (!e.detail && !(e.pointerId > 0)) || !document.body.classList.contains('mobile-touch')) return;
      const p = press;
      if (!e.target.closest?.(controls)) return;
      // WebKit can synthesize a mouse click with a new ID after a touch release.
      const compatibilityClick = p.type === 'touch' && e.pointerType === 'mouse' && e.detail > 0 &&
        Math.hypot(e.clientX-p.x, e.clientY-p.y) <= 11;
      const invalid = p.cancelled || !p.released || (e.pointerId > 0 && e.pointerId !== p.id && !compatibilityClick) ||
        !p.target?.contains(e.target) || p.layer !== e.target.closest(layers);
      p.cancelled = true; // Consume once, including a rejected gesture.
      if (invalid) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    const viewport = () => {
      if (!document.body.classList.contains('mobile-touch')) return;
      const view = page.visualViewport;
      document.body.style.setProperty('--sheet-height', (view?.height || innerHeight)+'px');
      document.body.style.setProperty('--sheet-top', (view?.offsetTop || 0)+'px');
      const field = document.activeElement;
      if (field?.matches('#screenOverlay input,.ranked-v3-overlay input')) {
        requestAnimationFrame(() => field.scrollIntoView({block:'nearest'}));
      }
    };
    page.visualViewport?.addEventListener('resize', viewport);
    page.visualViewport?.addEventListener('scroll', viewport);
    page.addEventListener('resize', viewport);
    return viewport;
  }

  function sheetNode(tag, className, value) {
    const node = document.createElement(tag);
    node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function prepareGuide(card, tutorial) {
    const run = card.classList.contains('tutorial-overlay-card-run');
    const portal = card.classList.contains('tutorial-overlay-card-portal');
    const labels = {
      'W/A/S/D':'D-pad', E:portal?'Descend deeper':'Action', F:'Potion',
      Q:portal?'Go to camp':'Menu', G:'Elixir', H:'Tutorial', Esc:'Back',
      'Left / Right':'Tabs', 'Up / Down':'Scroll', Arrows:'Scroll', Enter:'Confirm'
    };
    const copy = {
      Z:'Tap Dash, then a direction. Tap Dash again to cancel.',
      X:'Tap Shockwave to spend stored Fury.', C:'Tap Shield to activate it.',
      'Start Next Run':'Choose a starting depth, then tap Start.',
      'Room Clear':'Open Menu and choose Return to camp from anywhere in a cleared room.',
      Extract:'Use Menu to return to camp. Leaving before a room is clear costs gold.',
      H:'Open Tutorial from the game menu to read the guides again.'
    };
    for (const heading of tutorial.querySelectorAll('.tutorial-section-title')) {
      heading.textContent = heading.textContent.replace(/ \([ZXC]\)$/, '');
    }
    for (const row of tutorial.querySelectorAll('.tutorial-row')) {
      const keys = row.querySelector('.tutorial-keys');
      const key = keys?.firstElementChild?.textContent.trim();
      const description = row.querySelector('.tutorial-text');
      if (!key || !description) continue;
      if (copy[key]) description.textContent = copy[key];
      if (key === 'Arrows' && keys.childElementCount > 1) {
        description.textContent = 'Tap a choice to preview it, then use the confirmation button.';
      }
      // Topic names (enemy, effect, depth) share the desktop shortcut markup.
      if (!['Z','X','C'].includes(key)) {
        const label = key === 'Arrows' && run ? 'Choices' : labels[key] || key;
        description.prepend(sheetNode('strong','touch-topic',label+' · '));
      }
      keys.remove();
    }
  }

  // Keep the original action nodes and delegated handlers. Only the mobile
  // presentation owns the scroll position, preview and explicit confirmation.
  function prepareSheet(card, viewport) {
    if (!card || card.dataset.touchSheet || !document.body.classList.contains('mobile-touch')) return;
    const find = selector => card.querySelector(selector);
    const all = selector => [...card.querySelectorAll(selector)];
    const text = selector => find(selector)?.textContent.trim() || '';
    const is = name => card.classList.contains(name);
    const draft = is('overlay-card-relic-draft');
    const exchange = is('overlay-card-relic-exchange');
    const depth = is('camp-start-sanctum');
    const shop = is('merchant-sanctuary');
    const pact = is('overlay-card-pact-sanctum');
    const forge = is('overlay-card-forge') && !draft;
    const camp = find('.camp-revamp');
    const death = is('death-requiem');
    const over = is('gameover-requiem');
    const records = is('record-archive-shell');
    const emergency = is('emergency-extract-confirm');
    const victory = is('overlay-card-success');
    const tutorial = find('.tutorial-sections');
    const menu = is('overlay-card-main-menu') || is('overlay-card-options') || is('overlay-card-confirm');
    if (!(draft || exchange || depth || shop || pact || forge || camp || death || over ||
        records || emergency || victory || tutorial || menu || find('#nameInput'))) return;
    viewport();
    const header = sheetNode('header','touch-heading');
    const body = sheetNode('div','touch-scroll');
    const footer = sheetNode('footer','touch-actions');
    const title = find('h2,.overlay-title') || sheetNode('h2','', 'Camp');
    const sub = all(':scope > .overlay-sub');
    const wallet = document.getElementById('mobileRunGoldValue')?.getAttribute('aria-label');
    const add = (parent,...nodes) => parent.append(...nodes.filter(Boolean));
    const note = value => sheetNode('p','touch-note',value);
    const move = (parent,selector) => parent.append(...all(selector));
    let choices = [];
    let verb = 'Confirm';
    let defaultLabel = 'Select an option';
    const options = (selector, action) => {
      choices = all(selector);
      verb = action;
    };
    const gameAction = (node,label) => {
      if (!node) return;
      node.classList.add('touch-action');
      if (label) node.textContent = label;
      footer.append(node);
    };
    if (!records) header.append(title);
    if (draft) {
      const sacrifice = text('.forge-reward-context span:nth-child(2) strong');
      if (title.textContent === 'Relic Draft') title.textContent = 'Choose a relic';
      const kicker = find('.relic-draft-kicker');
      if (kicker) header.prepend(kicker);
      const replace = !!find('[data-relic-key="Escape"]');
      if (replace || is('overlay-card-relic-starting')) header.append(...sub);
      if (find('.forge-reward-panel-transmute') && sacrifice) header.append(note('Sacrifice · '+sacrifice));
      else header.append(note('Tap to compare. Confirm your choice.'));
      options('.relic-draft-choice', replace ? 'Replace' : 'Equip');
      defaultLabel = 'Select a relic';
      body.append(...choices);
      if (choices.length === 3) body.classList.add('touch-three');
      const skip = find('.relic-draft-skip');
      if (skip) gameAction(skip,skip.querySelector('strong')?.textContent);
    } else if (pact || forge) {
      if (pact) {
        add(body,find('.pact-sanctum-current'));
        options('.pact-sanctum-choice','Bind');
        body.append(...choices);
        gameAction(find('.pact-sanctum-leave'),text('.pact-sanctum-leave strong'));
      } else {
        const ritual = text('.forge-context span:nth-child(2) strong');
        if (ritual) header.append(note(ritual+' · '+text('.forge-context span:last-child strong')));
        options('.forge-relic-choice,.forge-choice',find('.forge-relic-choice')?'Sacrifice':'Choose');
        body.append(...choices);
        gameAction(find('.forge-footer'),'Leave Forge');
      }
    } else if (shop) {
      const balance = text('.merchant-summary-gold');
      header.append(note(balance ? 'Available · '+balance+' gold' : 'Run · '+wallet));
      const dashboard = is('merchant-view-dashboard');
      const sell = is('merchant-view-buyback');
      options('.merchant-row',sell?'Sell':dashboard?'Confirm':'Trade');
      for (const section of all('.overlay-menu-section')) {
        const heading = section.querySelector('.overlay-menu-section-title');
        if (heading) body.append(sheetNode('h3','touch-section',heading.querySelector('strong')?.textContent || heading.textContent));
        body.append(...section.querySelectorAll('.merchant-row'));
      }
      if (!dashboard) {
        for (const el of sub) if (!el.querySelector('.merchant-wallet')) body.append(el);
        for (const el of all('.overlay-menu > :not(:has(.merchant-row)):not(.merchant-row)')) body.append(el);
      }
      for (const row of choices) {
        if (!body.contains(row)) body.append(row);
        if (row.dataset.merchantKey.toLowerCase() === 'v' && dashboard) row.dataset.navigate = 'true';
      }
      if (sell) header.append(note('Sell one copy for the listed price.'));
      gameAction(find('.mobile-overlay-action'));
    } else if (exchange) {
      add(body,find('.relic-exchange-summary'),find('.relic-exchange-toolbar'));
      move(body,'.relic-exchange-row');
      const selected = text('.relic-exchange-actions .primary em');
      gameAction(find('[data-camp-key="Escape"]'),'Keep all relics');
      gameAction(find('[data-camp-key="y"]'),'Sell selected '+selected);
    } else if (depth) {
      const start = text('.camp-start-selection strong');
      move(body,'.camp-start-choice');
      body.classList.add('touch-depths');
      gameAction(find('.camp-start-action-cancel'),'Back');
      gameAction(find('.camp-start-action-confirm'),'Start · '+start);
      body.addEventListener('click',e=>{
        if(e.target.closest('[data-start-depth-index][aria-selected="true"]')) e.stopPropagation();
      });
    } else if (camp) {
      title.textContent = 'Camp · '+text('.camp-revamp-stats strong')+' gold';
      header.append(find('.camp-revamp-tabs'));
      add(body,find('.camp-revamp-stats'),find('.camp-revamp-panel-head'));
      move(body,'.camp-revamp-row,.camp-revamp-empty');
      const pendingSale = body.querySelector('.pending-sale');
      if (body.querySelector('.camp-revamp-relic')) {
        body.querySelector('.camp-revamp-panel-head small').textContent = 'Select a relic, then confirm the sale.';
        if (pendingSale) pendingSale.querySelector('small').textContent = 'Use Confirm to sell this relic.';
      }
      gameAction(find('.camp-revamp-action.primary'),'Start next run');
      choices = [...body.querySelectorAll('.camp-revamp-upgrade,.camp-revamp-elixir,.camp-revamp-relic.pending-sale')];
      verb = pendingSale ? 'Sell' : 'Confirm';
    } else if (records) {
      const detail = find('.ranked-v3-leaderboard-detail');
      const label = detail ? 'Inspect build' : 'Practice records';
      header.append(sheetNode('h2','',label));
      const plateTitle = find('.ranked-v3-leaderboard-display-title');
      if (plateTitle) plateTitle.closest('.ranked-v3-leaderboard-heading').remove();
      add(body,find('[data-practice-record-archive]'));
      move(footer,'.mobile-overlay-action');
      if (detail) {
        footer.querySelector('[data-action-key]').dataset.actionKey = 'Escape';
        body.querySelector('.ranked-v3-inspect-actions')?.remove();
      }
    } else if (death || over || victory) {
      if (death) {
        add(body,find('.death-requiem-cause'),find('.death-requiem-summary'),find('.death-requiem-penalty'));
      } else if (over) {
        add(body,find('.gameover-requiem-score'),find('.gameover-requiem-cause'),
          find('.gameover-requiem-milestones'),find('.gameover-requiem-ledger'));
      } else body.append(...sub);
      for (const action of all('[data-hd-key]')) gameAction(action,action.querySelector('strong')?.textContent);
    } else if (emergency) {
      const gold = parseInt(wallet,10);
      const keep = Number(sub[0]?.textContent.match(/keep (\d+)/i)?.[1]);
      body.append(...sub);
      if (Number.isFinite(gold) && Number.isFinite(keep)) {
        body.prepend(sheetNode('strong','touch-cost','Lose '+(gold-keep)+' gold · Keep '+keep));
      }
      for (const action of all('[data-hd-key]')) gameAction(action,action.querySelector('strong')?.textContent);
    } else {
      body.append(...sub);
      if (tutorial) {
        prepareGuide(card, tutorial);
        if (is('tutorial-overlay-card-run') && sub[0]) {
          sub[0].textContent = 'Tap Look to inspect the room without taking a turn.';
        }
        body.append(tutorial);
      } else if (find('.name-modal-wrap')) body.append(find('.name-modal-wrap'));
      else {
        move(body,'.overlay-menu-row');
        for (const desc of body.querySelectorAll('.overlay-menu-row span')) {
          if (desc.textContent === 'Merchant keys and trade workflow.') desc.textContent = 'Buying, selling and reserving items.';
        }
      }
      move(footer,'.mobile-overlay-action');
    }
    if (choices.length) {
      const confirm = sheetNode('button','touch-action touch-confirm',defaultLabel);
      confirm.type = 'button';
      confirm.disabled = true;
      footer.append(confirm);
      let dispatching = false;
      const selection = createSelection(
        row => row.isConnected && card.closest('#screenOverlay.visible') && body.contains(row) && !row.matches('[aria-disabled=true],.disabled,.locked,.maxed') &&
          !document.querySelector('.ranked-v3-overlay:not(#screenOverlay):not([hidden])'),
        row => {
          confirm.disabled = true;
          dispatching = true;
          try { row.click(); } finally { dispatching = false; }
        });
      const preview = row => {
        if (!selection.select(row)) return;
        for (const other of choices) if (!other.dataset.navigate) other.setAttribute('aria-pressed',String(other===row));
        const name = row.querySelector('h3,strong')?.firstChild?.textContent.trim() || row.getAttribute('aria-label');
        const price = row.querySelector('.merchant-row-action strong,.merchant-buyback-action strong,.camp-revamp-status')?.textContent.replace(/^CONFIRM /,'');
        confirm.textContent = verb+' '+name+(price?' · '+price:'');
        confirm.disabled = false;
      };
      for (const row of choices) {
        if (row.dataset.navigate) continue;
        row.classList.add('touch-option');
        row.setAttribute('aria-pressed','false');
        row.addEventListener('click',e=>{
          if (dispatching) return;
          e.stopPropagation();
          e.preventDefault();
          preview(row);
        });
      }
      confirm.addEventListener('click',selection.confirm);
      const pending = choices.find(row=>row.classList.contains('pending-sale'));
      if (pending) queueMicrotask(()=>preview(pending));
    }
    for (const action of footer.children) action.classList.add('touch-action');
    card.dataset.touchSheet = 'true';
    card.replaceChildren(header,body,footer);
  }

  // A cooldown may be extended beyond its on-cast value. Keep the timer exact
  // and cap only the painted sector. Charged shields use the recharge cycle.
  function cooldownFraction(remaining, duration) {
    return duration > 0 ? Math.min(1, Math.max(0, remaining / duration)) : 0;
  }

  function createHudPainter(byId) {
    let last;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const effects = new Map();
    function stopEffects() {
      for (const effect of effects.values()) effect.cancel();
      effects.clear();
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopEffects(); });
    window.addEventListener('pagehide', stopEffects);
    reduced.addEventListener?.('change', () => { if (reduced.matches) stopEffects(); });

    function flash(id, color) {
      const node = byId(id);
      if (document.hidden || reduced.matches || !node?.animate) return;
      effects.get(id)?.cancel();
      const effect = node.animate([
        {filter: 'brightness(1.7) drop-shadow(0 0 5px ' + color + ')'},
        {filter: 'brightness(1) drop-shadow(0 0 0 transparent)'}
      ], {duration: 380, easing: 'ease-out'});
      effects.set(id, effect);
      effect.onfinish = () => { if (effects.get(id) === effect) effects.delete(id); };
    }

    return model => {
      const prev = last?.room === model.room && model.playing && model.turn >= last.turn ? last : null;
      last = model.playing ? model : null;
      const fury = byId('mobileFuryMeter').querySelector('.mobile-fury-meter-track');
      const count = model.furyMax <= 6 ? model.furyMax : 0;
      if (fury.childElementCount !== count) {
        fury.replaceChildren(...Array.from({length: count}, () => document.createElement('i')));
        fury.setAttribute('aria-hidden', 'true');
      }
      for (let i = 0; i < count; i++) {
        fury.children[i].classList.toggle('lit', i < model.fury);
      }
      const elixir = byId('mbtnG');
      elixir.classList.toggle('has-effect', model.elixirTurns > 0);
      elixir.dataset.turns = model.elixirTurns + 'T';
      elixir.title = model.elixirName;
      elixir.dataset.kind = model.elixirKind;
      const hud = byId('mobileHud');
      hud.classList.toggle('dense-meters', byId('mobileShieldValue').textContent.length +
        byId('mobileBarrierValue').textContent.length > 5 || model.furyMax > 4);
      if (model.elixirName) {
        const label = elixir.getAttribute('aria-label');
        elixir.setAttribute('aria-label', label + ', ' + model.elixirName);
      }
      const shield = byId('mbtnC');
      if (shield.classList.contains('is-active')) {
        byId('mobileShieldStatus').textContent = model.protection + ' SH';
        shield.setAttribute('aria-label', 'Shield active, ' + model.protection + ' protection');
      }
      for (const skill of model.skills) {
        const button = byId(skill.id);
        button.dataset.tier = skill.tier;
        button.style.setProperty('--recovery', cooldownFraction(skill.left, skill.duration) + 'turn');
        if (prev?.skills.some(old => old.id === skill.id && old.left > 0) && !skill.left) {
          flash(skill.id, '#ffe394');
        }
      }
      if (!prev) return;
      if (model.hp !== prev.hp) flash('mobileHpMeter', model.hp < prev.hp ? '#ff3921' : '#7bffae');
      if (model.gold > prev.gold) flash('mobileRunGoldValue', '#ffcc60');
      if (model.fury > prev.fury) flash('mobileFuryMeter', '#ff8431');
      if (model.potions < prev.potions) flash('mbtnF', '#ff3833');
      if (model.charges < prev.charges) flash('mbtnG', '#59fff1');
      if (model.turn !== prev.turn) flash('mobileTurn', '#93ffe0');
      if (model.action && model.action !== prev.action) flash('mbtnE', '#ffdc85');
    };
  }

  function create({read, sendKey, onMenu, targets, stopMovement, toggleBoardTap, setMobileDetailsOpen}) {
    const gate = createPortalGate();
    const viewport = guardSurfaceTaps();
    document.addEventListener('visibilitychange', () => {
      if (document.body.classList.contains('mobile-touch')) {
        document.body.classList.toggle('mobile-background', document.hidden);
      }
    });
    const byId = id => document.getElementById(id);
    let painter;
    function paintHud(model) {
      painter ??= createHudPainter(byId);
      painter(model);
    }
    const current = () => {
      const model = read();
      const foreign = model.enabled && document.querySelector('.ranked-v3-overlay:not([hidden]),dialog[open]:not(#mobileJourneyDialog)');
      return {...model, blocked: model.blocked || Boolean(foreign)};
    };
    const dialog = document.createElement('dialog');
    dialog.id = 'mobileJourneyDialog';
    dialog.className = 'mobile-journey-dialog';
    dialog.setAttribute('aria-labelledby', 'mobileJourneyTitle');
    document.body.append(dialog);
    const fullscreenButton = byId('mobileFullscreenButton');
    const storage = document.createDocumentFragment();
    const sections = {Build:['hud'], Effects:['activeEffects','mutators'], Log:['log','actions']};
    const origins = new Map();
    let mode = null;
    let location = null;
    let returnFocus = null;
    const button = (action, title, copy = '', tone = '', disabled = false) => `<button type="button" data-journey="${action}" class="journey-choice ${tone}" ${disabled ? 'disabled' : ''}><strong>${title}</strong>${copy ? `<span>${copy}</span>` : ''}</button>`;

    // Temporarily move the live sections, preserving their IDs and event handlers.
    function restore() {
      for (const [node, marker] of origins) marker.replaceWith(node);
      origins.clear();
      if (dialog.contains(fullscreenButton)) {
        fullscreenButton.hidden = true;
        fullscreenButton.classList.remove('journey-choice');
        byId('layout').append(fullscreenButton);
      }
    }
    function close() {
      restore();
      if (dialog.open) dialog.close();
      mode = null;
      document.body.classList.remove('mobile-journey-open');
      byId('mobileMenuButton').setAttribute('aria-expanded', 'false');
      setMobileDetailsOpen(false);
      if (returnFocus?.isConnected && returnFocus.getBoundingClientRect().width) returnFocus.focus({preventScroll:true});
      returnFocus = null;
    }
    function selectTab(tab) {
      const content = byId('mobileReading');
      for (const node of origins.keys()) storage.append(node);
      for (const id of sections[tab]) {
        const node = byId(id) || storage.querySelector('#' + id);
        if (!origins.has(node)) {
          const marker = document.createComment(id);
          node.before(marker);
          origins.set(node, marker);
        }
        content.append(node);
      }
      content.scrollTop = 0;
      for (const control of dialog.querySelectorAll('[data-tab]')) control.setAttribute('aria-pressed', String(control.dataset.tab === tab));
    }
    function inspect(x,y) {
      if (!show('look')) return;
      const content = byId('mobileReading');
      const list = targets();
      const at = list.filter(t => t.x === x && t.y === y);
      if (x != null && !at.length) content.textContent = 'No visible enemy or hazard here.';
      else if (!list.length) content.textContent = 'No visible enemies or hazards.';
      for (const target of at.length ? at : list) {
        const row = document.createElement('details');
        const title = document.createElement('summary');
        title.textContent = `${target.label} · Row ${target.y+1}, column ${target.x+1}`;
        row.append(title);
        row.insertAdjacentHTML('beforeend', target.html);
        row.open = Boolean(at.length);
        content.append(row);
      }
    }
    function show(nextMode, tab = 'Build') {
      const m = current();
      if (!m.enabled || m.phase !== 'playing' || m.blocked) return false;
      if (nextMode === 'portal' && (!m.onPortal || !m.cleared || m.enemies > 0)) return false;
      if (nextMode === 'power' && !m.power) return false;
      stopMovement();
      restore();
      mode = nextMode;
      location = m.location;
      dialog.dataset.mode = mode;
      if (!dialog.open) returnFocus = document.activeElement;
      const reading = mode === 'stats' || mode === 'look';
      if (reading) {
        const tabs = mode === 'stats' ? Object.keys(sections).map(name => `<button type="button" data-tab="${name}">${name}</button>`).join('') : '';
        dialog.innerHTML = `<header class="mobile-reading-head"><h2 id="mobileJourneyTitle" class="${tabs ? 'sr-only' : ''}">${tabs ? 'Player details' : 'Look'}</h2>${tabs}<button type="button" data-journey="close">Close</button></header><div id="mobileReading" tabindex="0"></div>`;
        if (tabs) selectTab(tab);
      } else {
        const portal = mode === 'portal';
        const power = mode === 'power';
        const title = power ? 'Take the power?' : portal ? 'Choose your next step' : 'Take a breath';
        const description = power ? `Choose an Epic or better relic.<strong>${m.powerCost}</strong>You give up the Mercy chest.`
          : portal ? 'Venture deeper, or bring your earnings back to camp.' : 'Your next turn can wait.';
        const actions = power
          ? button('power', 'Confirm Power', '', 'primary') + button('close', 'Back')
          : portal
            ? button('descend', 'Descend deeper', descentLabel(m), 'primary', !m.canDescend) + button('camp', 'Go to camp', 'Finish this run with your earned gold') + button('close', 'Stay in this room')
            : button('close', 'Resume', '', 'primary') + button('stats', 'Player details', 'Build, effects and log')
              + button('tap', 'Board tap') + button('side', 'D-pad side') + '<div id="mobileScreenSlot"></div>'
              + button('retreat', m.cleared ? 'Return to camp' : 'Emergency extract', m.cleared ? 'Finish the run and bank your earnings' : `Review the ${Math.round(m.lossRatio * 100)}% gold cost before leaving`, 'danger')
              + button('menu', 'Game menu', 'Options and other menu actions');
        dialog.innerHTML = `<div class="journey-kicker">${power ? 'Crossroads / Power' : portal ? 'The way is open' : 'Depth ' + m.depth}</div><h2 id="mobileJourneyTitle">${title}</h2><p id="mobileJourneyCopy">${description}</p><div class="journey-choices">${actions}</div><p class="journey-feedback"></p>`;
        if (mode === 'menu') {
          syncTap();
          fullscreenButton.classList.add('journey-choice');
          fullscreenButton.hidden = false;
          byId('mobileScreenSlot').replaceWith(fullscreenButton);
          syncFullscreen();
        }
      }
      document.body.classList.add('mobile-journey-open');
      byId('mobileMenuButton').setAttribute('aria-expanded', String(mode === 'menu'));
      setMobileDetailsOpen(mode === 'stats');
      if (!dialog.open) dialog.showModal();
      dialog.querySelector('[data-journey="close"]').focus({preventScroll:true});
      dialog.scrollTop = 0;
      return true;
    }
    const descentLabel = m => m.atLimit ? 'Depth limit reached' : m.canDescend ? `Enter depth ${m.depth + 1}` : 'Waiting for the next room';
    function syncTap() {
      const toggle = dialog.querySelector('[data-journey=tap]');
      const enabled = read().boardTap;
      const left = document.body.classList.contains('mobile-left-pad');
      const side = dialog.querySelector('[data-journey=side]');
      side.setAttribute('aria-pressed', String(left));
      side.querySelector('strong').textContent = left ? 'D-pad · Left' : 'D-pad · Right';
      toggle.setAttribute('aria-pressed', String(enabled));
      toggle.querySelector('strong').textContent = enabled ? 'Board tap · On' : 'Board tap · Off';
    }
    async function fullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen({navigationUI:'hide'});
      } catch {
        const feedback = dialog.querySelector('.journey-feedback');
        if (feedback) feedback.textContent = 'Full screen is unavailable. You can keep playing in this tab.';
      }
      syncFullscreen();
    }
    function syncFullscreen() {
      const supported = document.fullscreenEnabled !== false && !!document.documentElement.requestFullscreen;
      fullscreenButton.disabled = !supported;
      fullscreenButton.textContent = !supported ? 'Full screen unavailable in this browser' : document.fullscreenElement ? 'Exit full screen' : 'Full screen';
      fullscreenButton.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
    }
    fullscreenButton.addEventListener('click', fullscreen);
    document.addEventListener('fullscreenchange', syncFullscreen);
    dialog.addEventListener('click', event => {
      const tab = event.target.closest('[data-tab]')?.dataset.tab;
      if (tab) return selectTab(tab);
      const action = event.target.closest('[data-journey]')?.dataset.journey;
      if (!action || !dialog.open) return;
      const m = current();
      if (m.blocked || m.phase !== 'playing' || m.location !== location) return close();
      if (action === 'side') { document.body.classList.toggle('mobile-left-pad'); syncTap(); return; }
      if (action === 'tap') { toggleBoardTap(); syncTap(); return; }
      if (action === 'stats') return show('stats');
      if ((action === 'descend' || action === 'camp') && (!m.onPortal || !m.cleared || m.enemies > 0)) return close();
      if (action === 'descend' && !m.canDescend) return;
      close();
      if (action === 'descend' || (action === 'power' && m.power)) sendKey('e');
      else if (action === 'camp' || action === 'retreat') sendKey('q');
      else if (action === 'menu') onMenu();
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    window.addEventListener('keydown', event => {
      if (!dialog.open) return;
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    }, true);
    function sync() {
      prepareSheet(byId('screenOverlay')?.firstElementChild, viewport);
      const m = current();
      if (dialog.open && (!m.enabled || m.phase !== 'playing' || m.blocked || m.automated ||
          location !== m.location || (mode === 'power' && !m.power))) close();
      if (dialog.open && mode === 'portal') {
        if (!m.onPortal || !m.cleared || m.enemies > 0) close();
        else {
          const descend = dialog.querySelector('[data-journey="descend"]');
          descend.disabled = !m.canDescend;
          descend.querySelector('span').textContent = descentLabel(m);
        }
      }
      document.body.classList.toggle('mobile-low-health', m.enabled && m.hp > 0 && m.hp / m.maxHp <= .3);
      if (!dialog.open && gate(m)) show('portal');
    }
    new MutationObserver(records => {
      if (!document.body.classList.contains('mobile-touch')) return;
      const changed = records.some(r => r.type === 'attributes'
        ? r.target.matches('.ranked-v3-overlay,dialog,#screenOverlay.visible')
        : [...r.addedNodes, ...r.removedNodes].some(n => n.matches?.('.ranked-v3-overlay,dialog[open]')));
      if (changed) {
        stopMovement();
        sync();
      }
    }).observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','open','aria-hidden']});
    return {sync, paintHud, layout, inspect, details:tab => show('stats', tab), openPower:() => show('power'),
      openMenu:() => show('menu'), openPortal:() => show('portal'), isOpen:() => dialog.open, close};
  }
  return {cooldownFraction, createPortalGate, combatLayout, createSelection, bindMobileAudio, guardSurfaceTaps, create};
});
