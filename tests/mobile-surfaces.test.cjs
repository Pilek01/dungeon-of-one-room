const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createSelection} = require('../render/mobile-experience.js');
const {choiceToken} = require('../online-v3/ranked-v3-ui.js');

test('Practice preview is reversible and submits the latest choice once', () => {
  const submitted = [];
  const selection = createSelection(row => row.enabled, row => {
    submitted.push(row);
    assert.equal(selection.confirm(), false, 'no reentrant confirmation');
  });
  const last = {enabled: true};
  assert.equal(selection.confirm(), false);
  assert.ok(selection.select({enabled: true}));
  assert.ok(selection.select(last));
  assert.deepEqual(submitted, []);
  assert.ok(selection.confirm());
  assert.equal(selection.confirm(), false);
  assert.equal(selection.select(last), false);
  assert.deepEqual(submitted, [last]);
});

test('Practice rejects unavailable rows, detached cards and a superseding modal', () => {
  const original = {key: '1'};
  let live = original;
  const selection = createSelection(row => row === live, () => assert.fail('stale callback'));
  assert.equal(selection.select({key: '1'}), false);
  assert.ok(selection.select(live));
  live = null;
  assert.equal(selection.confirm(), false);
  live = {key: '1'};
  assert.equal(selection.confirm(), false);
});

test('Ranked preview belongs to one run, revision, offer and relic', () => {
  for (const kind of ['startingRelicOffer', 'relicOffer']) {
    const offer = {offerId: 'A', publicChoices: [{choiceId: '1', relicId: 'fang'}]};
    const snapshot = {runId: 'local', revision: 1, publicState: {[kind]: offer}};
    const token = choiceToken(snapshot, '1');
    assert.ok(token);
    assert.equal(choiceToken(structuredClone(snapshot), '1'), token);
    assert.equal(choiceToken(snapshot, '2'), null);
    assert.equal(choiceToken({...snapshot, pendingOperation: {}}, '1'), null);
    assert.notEqual(choiceToken({...snapshot, revision: 2}, '1'), token);
    assert.notEqual(choiceToken({...snapshot, runId: 'new'}, '1'), token);
    offer.publicChoices[0].relicId = 'chronoloop';
    assert.notEqual(choiceToken(snapshot, '1'), token);
    offer.publicChoices[0].relicId = 'fang';
    offer.offerId = 'B';
    assert.notEqual(choiceToken(snapshot, '1'), token);
  }
});

test('Ranked meta offers and replacement use the published transaction and availability', () => {
  const item = {choiceId: 'buy', transactionId: 'one', status: 'available', cost: 5};
  const publicState = {metaTransactionOffer: {choices: [item]}};
  const token = choiceToken({publicState}, 'buy');
  assert.ok(token);
  item.cost = 6;
  assert.notEqual(choiceToken({publicState}, 'buy'), token);
  item.status = 'sold';
  assert.equal(choiceToken({publicState}, 'buy'), null);
  publicState.relicReplacement = {transactionId: 'replace', choices: [{replacementChoiceId: 'drop'}]};
  assert.ok(choiceToken({publicState}, 'drop'));
  assert.equal(choiceToken({publicState}, 'buy'), null);
  assert.equal(choiceToken(null, 'drop'), null);
});

const {guardSurfaceTaps, bindMobileAudio} = require('../render/mobile-experience.js');

function surface(mobile = true) {
  const page = new EventTarget();
  const layer = {};
  const button = {
    contains: node => node === button,
    closest: selector => selector.startsWith('#screenOverlay') ? layer : button
  };
  page.document = Object.assign(new EventTarget(), {
    body: {classList: {contains: () => mobile}},
    elementFromPoint: () => button
  });
  guardSurfaceTaps(page);
  return (type, props = {}) => {
    const click = type === 'click';
    const e = Object.assign(new Event(type, {cancelable: true}), {
      isPrimary: true, clientX: 45, clientY: 72, pointerType: click ? 'mouse' : 'touch',
      pointerId: click ? 1 : 0, detail: click ? 1 : 0, ...props
    });
    Object.defineProperty(e, 'target', {value: props.control || button});
    return page.dispatchEvent(e);
  };
}

test('WebKit mouse click after a zero-ID touch release activates once', () => {
  const send = surface();
  send('pointerdown');
  send('pointerup');
  assert.ok(send('click'));
  assert.equal(send('click'), false);
  assert.ok(send('click', {pointerId: -1, detail: 0}), 'keyboard still works');
  send('pointerdown', {pointerId: 7});
  send('pointerup', {pointerId: 7});
  assert.ok(send('click', {pointerType: 'touch', pointerId: 7}));
});

test('compatibility click cannot bypass drag, cancellation, target or pointer checks', () => {
  for (const [type, props] of [['pointermove', {clientY: 100}], ['pointercancel'], ['pagehide'],
    ['pointerdown', {isPrimary: false}], ['pointerup', {pointerId: 8}]]) {
    const send = surface();
    send('pointerdown');
    send(type, props);
    if (type !== 'pointerup') send('pointerup');
    assert.equal(send('click'), false, type);
  }
  for (const props of [{pointerType: 'touch'}, {clientX: 75}, {control: {closest: () => ({})}}]) {
    const send = surface();
    send('pointerdown');
    send('pointerup');
    assert.equal(send('click', props), false);
  }
  const desktop = surface(false);
  desktop('pointerdown');
  desktop('pointercancel');
  assert.ok(desktop('click'));
});

function silentAudio(mobile = true) {
  const page = new EventTarget();
  const doc = new EventTarget();
  const log = [];
  const track = name => ({
    paused: false, currentTime: 9.5,
    pause() { log.push('pause ' + name); this.paused = true; },
    async play() {
      log.push('play ' + name);
      if (this.blocked) throw new Error('autoplay denied');
      this.paused = false;
    }
  });
  const audio = {
    currentBgm: track('music'),
    ctx: {
      state: 'running',
      async suspend() { log.push('suspend'); this.state = 'suspended'; },
      async resume() { log.push('resume'); this.state = 'running'; }
    }
  };
  const events = bindMobileAudio({audio, mobile: () => mobile, suppressed: () => audio.muted,
    syncMusic: () => log.push('sync')}, page, doc);
  const emit = name => (['freeze','resume','visibilitychange'].includes(name) ? doc : page).dispatchEvent(new Event(name));
  return {audio, doc, emit, log, track, events};
}

test('overlapping visibility, page cache and freeze events restore only live audio once', () => {
  const {audio, doc, emit, log, track, events} = silentAudio();
  audio.splash = track('menu');
  audio.deathSample = track('death');
  audio.victorySample = {...track('victory'), ended: true};
  audio.finalGameOverSample = {...track('final'), paused: true};
  doc.hidden = true;
  emit('visibilitychange');
  emit('pagehide');
  emit('freeze');
  events.forget(audio.splash);
  emit('resume');
  emit('pageshow');
  emit('pointerup');
  assert.deepEqual(log, ['pause music','pause menu','pause death','suspend']);
  doc.hidden = false;
  emit('visibilitychange');
  emit('pageshow');
  assert.deepEqual(log.slice(4), ['resume','play music','play death']);
  assert.equal(audio.currentBgm.currentTime, 9.5);
});

test('blocked playback retries on gesture, preserving position and the mute preference', async () => {
  const {audio, emit, log} = silentAudio();
  audio.currentBgm.blocked = true;
  emit('pagehide');
  emit('pageshow');
  await Promise.resolve();
  audio.currentBgm.blocked = false;
  emit('pointerup');
  await Promise.resolve();
  emit('pointerup');
  assert.deepEqual(log, ['pause music','suspend','resume','play music','play music']);
  assert.equal(audio.currentBgm.currentTime, 9.5);
  emit('pagehide');
  audio.muted = true;
  emit('pageshow');
  emit('keydown');
  assert.deepEqual(log.slice(5), ['pause music','suspend']);
  assert.equal(audio.muted, true);
});

test('hidden music changes use current selection on return, desktop is unaffected', () => {
  const {emit, events, log} = silentAudio();
  emit('pagehide');
  events.deferMusic();
  emit('pageshow');
  assert.deepEqual(log, ['pause music','suspend','sync','resume']);
  const desktop = silentAudio(false);
  desktop.emit('pagehide');
  desktop.emit('pageshow');
  assert.deepEqual(desktop.log, []);
});

test('mobile cooldown sectors handle pact extensions, charged shields and empty timers', () => {
  const {cooldownFraction} = require('../render/mobile-experience.js');
  assert.equal(cooldownFraction(5, 10), .5);
  assert.equal(cooldownFraction(12, 20), .6);
  assert.equal(cooldownFraction(16, 10), 1);
  assert.equal(cooldownFraction(0, 0), 0);
  assert.equal(cooldownFraction(-1, 10), 0);
});

test('the mobile player marker follows the rendered position and preserves the desktop draw', () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const source = fs.readFileSync(require.resolve('../render/hd-renderer-layers.js'), 'utf8');
  let touch = false;
  const window = {document: {body: {classList: {contains: name => touch && name === 'mobile-touch'}}}};
  vm.runInNewContext(source, {window, Map});
  const layers = window.DungeonHDRendererLayers;
  const player = Object.freeze({x:4, y:3, hp:90, facing:'east', _tweenT:60, _tweenFromX:48, _tweenFromY:48});
  const snapshot = Object.freeze({player, phase:'playing', nowMs:80});
  const assets = new Map([[layers.selectPlayerVisual(snapshot).key, {}]]);
  function render() {
    const images = [], rings = [];
    let depth = 0;
    const ctx = {
      save() { depth++; }, restore() { depth--; assert.ok(depth >= 0); },
      translate() {}, scale() {}, fillRect() {}, beginPath() {}, stroke() {},
      createRadialGradient() { return {addColorStop() {}}; },
      ellipse(...args) { rings.push(args); },
      drawImage(...args) { images.push(args); }
    };
    assert.ok(layers.drawPlayerLayer(ctx, snapshot, assets));
    assert.equal(depth, 0);
    return {images, rings};
  }
  const desktop = render();
  assert.equal(desktop.rings.length, 0);
  touch = true;
  const mobile = render();
  assert.deepEqual(mobile.images, desktop.images);
  assert.equal(mobile.rings.length, 1);
  const [,x,,width] = mobile.images[0];
  assert.equal(mobile.rings[0][0], x + width / 2);
});
