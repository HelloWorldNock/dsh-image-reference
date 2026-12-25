/**
 * Regression tests for the Web Client artifact, runnable with `node test.mjs`.
 *
 * `client.js` is loaded as the real browser artifact: a fake
 * `window.__ModuleLoader__` captures its factory, fake Cordis services capture
 * the slot/source/rule registrations, and a minimal fake DOM lets the plugin's
 * apply path (styles, listeners, paste handling) run without React DOM.
 *
 * Covered invariants:
 *  - module factory id, exports and injected service names;
 *  - `image-reference` input-trigger source and its marker codec;
 *  - prompt-marker rule matching (offsets, names, repeatability);
 *  - transcript renderer + settings section slot registration and styles;
 *  - marker paste round-trip and the rc.5 `createDrafts` upload flag;
 *  - disposal removes listeners, styles and registrations.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'client.js'), 'utf8');
const PACKAGE_ID = '@local/dsh-image-reference';
const SOURCE = 'image-reference';

/** Strip the vm realm's prototypes so assertions compare plain data. */
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function makeElement(tag, onRemove) {
  return {
    tagName: tag.toUpperCase(),
    attrs: {},
    style: {},
    textContent: '',
    children: [],
    parent: null,
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
    append(...nodes) {
      for (const node of nodes) this.appendChild(node);
    },
    appendChild(node) {
      if (node.parent) node.remove();
      node.parent = this;
      this.children.push(node);
      return node;
    },
    remove() {
      if (this.parent === null) return;
      const at = this.parent.children.indexOf(this);
      if (at >= 0) this.parent.children.splice(at, 1);
      this.parent = null;
      if (onRemove) onRemove(this);
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    closest() {
      return null;
    },
  };
}

function createHarness({ language = 'zh-CN', subagent = null } = {}) {
  const state = {
    registration: undefined,
    required: [],
    documentListeners: new Map(),
    windowListeners: new Map(),
    sources: [],
    removedSources: [],
    rules: [],
    removedRules: [],
    slotInjects: [],
    slotEntries: [],
    disposedSlotEntries: [],
    rootDisposers: [],
    scopeDisposers: [],
    slotDisposers: [],
    timers: [],
    injections: [],
    sessionBindingIds: [],
    shells: new Map(),
    calls: { createDrafts: [], shellIds: [] },
  };

  const addListener = (map, type, fn, capture) => {
    const list = map.get(type) || [];
    list.push({ fn, capture: capture === true });
    map.set(type, list);
  };
  const removeListener = (map, type, fn, capture) => {
    const list = map.get(type) || [];
    const at = list.findIndex((item) => item.fn === fn && item.capture === (capture === true));
    if (at >= 0) list.splice(at, 1);
  };

  const head = makeElement('head');
  const body = makeElement('body');
  state.head = head;
  state.body = body;
  const document = {
    head,
    body,
    visibilityState: 'visible',
    activeElement: null,
    createElement: (tag) => makeElement(tag),
    addEventListener: (type, fn, capture) => addListener(state.documentListeners, type, fn, capture),
    removeEventListener: (type, fn, capture) => removeListener(state.documentListeners, type, fn, capture),
    querySelectorAll: () => [],
    getSelection: () => ({ isCollapsed: true, rangeCount: 0 }),
  };

  const sandbox = {
    console,
    document,
    navigator: { language },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (key) => (state.storage?.has(key) ? state.storage.get(key) : null),
      setItem: (key, value) => state.storage?.set(key, String(value)),
    },
    addEventListener: (type, fn, capture) => addListener(state.windowListeners, type, fn, capture),
    removeEventListener: (type, fn, capture) => removeListener(state.windowListeners, type, fn, capture),
    setTimeout: (fn, ms) => {
      const id = state.timers.length + 1;
      state.timers.push({ id, fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      const at = state.timers.findIndex((timer) => timer.id === id);
      if (at >= 0) state.timers.splice(at, 1);
    },
  };
  state.storage = new Map();
  sandbox.window = sandbox;
  sandbox.__ModuleLoader__ = {
    load(registration) {
      state.registration = registration;
    },
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: 'client.js' });

  const fakeReact = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useState(initial) {
      return [initial, () => {}];
    },
    useEffect() {},
  };
  const require = (name) => {
    state.required.push(name);
    if (name === 'react') return fakeReact;
    throw new Error(`unexpected require: ${name}`);
  };

  const makeEffect = (fn) => {
    const cleanup = fn();
    let disposed = false;
    return () => {
      if (disposed) return undefined;
      disposed = true;
      return typeof cleanup === 'function' ? cleanup() : undefined;
    };
  };

  const makeShell = (id) => {
    const calls = { insertReference: [], insertText: [], addAttachments: [], removeAttachment: [], captureInsertion: 0 };
    return {
      id,
      snapshot: { attachmentIds: [], occurrences: [], draft: '', draftRev: 0, phase: 'plain', queue: [] },
      state: { subscribe: () => () => {} },
      actions: {
        captureInsertion() {
          calls.captureInsertion += 1;
          return { start: 0, end: 0, draftRev: 7 };
        },
        insertText(text, span) {
          calls.insertText.push({ text, span });
          return true;
        },
        addAttachments(ids) {
          calls.addAttachments.push([...ids]);
          return true;
        },
        removeAttachment(id) {
          calls.removeAttachment.push(id);
        },
      },
      insertReference(ref, span) {
        calls.insertReference.push({ ref, span });
        return true;
      },
      calls,
    };
  };
  const shellFor = (id) => {
    if (!state.shells.has(id)) state.shells.set(id, makeShell(id));
    return state.shells.get(id);
  };

  let draftSeq = 0;
  const conversation = {
    input: {
      shell(id) {
        state.calls.shellIds.push(id);
        return shellFor(id);
      },
    },
    createDrafts(sessionId, files, uploadImages) {
      state.calls.createDrafts.push({ sessionId, files: [...files], uploadImages });
      return files.map((file) => {
        draftSeq += 1;
        return { kind: 'image', id: `draft-${draftSeq}`, file, previewUrl: `blob:draft-${draftSeq}` };
      });
    },
    resolveDraftAttachments: (ids) => ids.map((id) => ({ kind: 'image', id, previewUrl: `blob:${id}` })),
    releaseDraftAttachment() {},
  };

  const sessions = {
    binding(id) {
      state.sessionBindingIds.push(id);
      if (id !== 's1') return undefined;
      return { sessionId: id, session: { getSnapshot: () => ({ sessionId: id, subagent, removed: false }) } };
    },
  };

  const inputTriggers = {
    registerSource(source) {
      state.sources.push(source);
      return () => {
        const at = state.sources.indexOf(source);
        if (at >= 0) state.sources.splice(at, 1);
        state.removedSources.push(source);
      };
    },
  };

  const uiConversation = {
    userText: {
      register(rule) {
        state.rules.push(rule);
        return () => {
          const at = state.rules.indexOf(rule);
          if (at >= 0) state.rules.splice(at, 1);
          state.removedRules.push(rule);
        };
      },
    },
  };

  const slots = {
    inject(name, callback) {
      state.slotInjects.push(name);
      const result = callback();
      const disposers = result && typeof result[Symbol.iterator] === 'function'
        ? [...result]
        : typeof result === 'function'
          ? [result]
          : [];
      state.slotDisposers.push(...disposers);
      return () => {
        for (const dispose of disposers) dispose();
      };
    },
    register(options, component) {
      const entry = { options, component };
      state.slotEntries.push(entry);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        const at = state.slotEntries.indexOf(entry);
        if (at >= 0) state.slotEntries.splice(at, 1);
        state.disposedSlotEntries.push(entry);
      };
    },
  };

  const uiSession = {
    adapter: { current: { getSnapshot: () => ({ key: 's1', props: { sessionId: 's1' } }) } },
  };

  const services = { conversation, inputTriggers, slots, uiConversation, uiSession, sessions };
  const makeScope = () => ({
    get: (name) => services[name],
    effect(fn) {
      const dispose = makeEffect(fn);
      state.scopeDisposers.push(dispose);
      return dispose;
    },
  });
  const ctx = {
    get: (name) => services[name],
    inject(deps, callback) {
      state.injections.push([...deps]);
      for (const dep of deps) {
        if (!(dep in services)) throw new Error(`missing service: ${dep}`);
      }
      callback(makeScope());
      return { dispose() {} };
    },
    effect(fn) {
      const dispose = makeEffect(fn);
      state.rootDisposers.push(dispose);
      return dispose;
    },
  };

  const makeCard = (sessionId = 's1') => {
    const host = {
      getAttribute: (name) => (name === 'data-conversation-session' ? sessionId : null),
    };
    const card = {
      isConnected: true,
      closest(selector) {
        if (selector === '[data-composer-card]') return card;
        if (selector === '[data-conversation-session]') return host;
        return null;
      },
      querySelectorAll: () => [],
      querySelector: () => null,
      getAttribute: () => null,
      setAttribute() {},
    };
    return card;
  };

  const firePaste = (card, text, files = []) => {
    const event = {
      target: card,
      clipboardData: {
        items: files.map((file) => ({ kind: 'file', getAsFile: () => file })),
        files,
        getData: (type) => (type === 'text/plain' ? text : ''),
      },
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.propagationStopped = true;
      },
    };
    for (const listener of state.documentListeners.get('paste') || []) {
      if (listener.capture) listener.fn(event);
    }
    return event;
  };

  const teardown = () => {
    vm.runInContext(
      'typeof globalThis.__dshImageReferenceDispose === "function" ? globalThis.__dshImageReferenceDispose() : undefined',
      context,
    );
    for (const dispose of [...state.scopeDisposers]) dispose();
    for (const dispose of [...state.slotDisposers]) dispose();
  };

  return {
    state,
    sandbox,
    context,
    fakeReact,
    shellFor,
    makeCard,
    firePaste,
    teardown,
    load() {
      assert.equal(state.registration?.id, PACKAGE_ID, 'client.js must register the package module id');
      assert.equal(typeof state.registration?.factory, 'function', 'module registration must carry a factory');
      state.exports = state.registration.factory(require);
      return state.exports;
    },
    apply(config) {
      return state.exports.apply(ctx, config);
    },
  };
}

const tests = [];
const test = (name, fn) => {
  tests.push({ name, fn });
};

test('client.js registers the package module factory and exports apply/inject', () => {
  const h = createHarness();
  assert.equal(h.state.registration.id, PACKAGE_ID);
  assert.equal(typeof h.state.registration.factory, 'function');
  const exports = h.load();
  assert.equal(typeof exports.apply, 'function');
  assert.deepEqual(plain(exports.inject), ['conversation', 'inputTriggers', 'slots', 'uiConversation', 'sessions']);
  assert.deepEqual(plain(h.state.required), ['react']);
});

test('apply registers the image-reference trigger source with a marker codec', async () => {
  const h = createHarness();
  h.load();
  h.apply();

  assert.equal(h.state.sources.length, 1);
  const source = h.state.sources[0];
  assert.equal(source.trigger, '@');
  assert.equal(source.name, SOURCE);
  assert.equal(source.showGroupTitle, false);
  assert.equal(typeof source.candidates, 'function');
  assert.equal(typeof source.onPick, 'function');
  assert.equal(typeof source.codec.clipboardText, 'function');
  assert.equal(typeof source.codec.serialize, 'function');
  assert.deepEqual(plain(await source.candidates({}, {})), []);
  assert.equal(source.onPick({}), undefined);

  const serialized = [
    [{ name: 'Z型钢供用.png', index: 2 }, '【图片2：Z型钢供用.png】'],
    [{ name: '  spaced.png  ', index: 3 }, '【图片3：spaced.png】'],
    [{ name: 'image.jpg', index: 1 }, '【图片1】'],
    [{ name: 'image.png', index: 1 }, '【图片1】'],
    [{ name: 'no-index.png' }, '【图片：no-index.png】'],
    [{ name: '', index: 0 }, '【图片】'],
  ];
  for (const [fields, marker] of serialized) {
    const ref = JSON.stringify(fields);
    assert.equal(source.codec.clipboardText(ref), marker, `clipboardText for ${ref}`);
    assert.equal(await source.codec.serialize(ref, new AbortController().signal), marker, `serialize for ${ref}`);
  }
});

test('user-text rule matches serialized markers and round-trips their data', () => {
  const h = createHarness();
  h.load();
  h.apply();

  assert.equal(h.state.rules.length, 1);
  const rule = h.state.rules[0];
  assert.equal(rule.id, 'image');
  assert.equal(rule.order, 30);
  assert.equal(typeof rule.match, 'function');

  const text = '看【图片2：Z型钢供用.png】再看【图片1】和【图片】';
  const first = rule.match(text, 0, {});
  assert.equal(first.id, 'image');
  assert.equal(text.slice(first.start, first.end), '【图片2：Z型钢供用.png】');
  assert.deepEqual(plain(first.data), { index: 2, label: 'Z型钢供用.png' });

  const second = rule.match(text, first.end, {});
  assert.equal(text.slice(second.start, second.end), '【图片1】');
  assert.deepEqual(plain(second.data), { index: 1 });

  const third = rule.match(text, second.end, {});
  assert.equal(text.slice(third.start, third.end), '【图片】');
  assert.deepEqual(plain(third.data), {});

  assert.equal(rule.match(text, third.end, {}), undefined);
  assert.deepEqual(plain(rule.match(text, 0, {})), plain(first), 'repeat reads from an offset');
  assert.deepEqual(
    plain(rule.match('【图片3：a：b.png】', 0, {}).data),
    { index: 3, label: 'a：b.png' },
  );
  assert.equal(rule.match('【图片1：a\nb】', 0, {}), undefined);
  assert.equal(rule.match('【图片1：】', 0, {}), undefined);
});

test('apply fills the transcript renderer and settings section slots', () => {
  const h = createHarness();
  h.load();
  h.apply();

  assert.deepEqual(plain(h.state.slotInjects), ['conversation.user.text.node', 'settings.section']);
  assert.equal(h.state.slotEntries.length, 2);

  const transcript = h.state.slotEntries.find((entry) => entry.options.name === 'conversation.user.text.node');
  assert.ok(transcript, 'transcript renderer must be registered');
  assert.equal(transcript.options.key, 'image');
  assert.equal(transcript.options.priority, 100);
  assert.equal(typeof transcript.component, 'function');

  const settings = h.state.slotEntries.find((entry) => entry.options.name === 'settings.section');
  assert.ok(settings, 'settings section must be registered');
  assert.equal(settings.options.id, 'dsh-image-reference');
  assert.equal(settings.options.order, 60);
  assert.equal(typeof settings.options.label, 'function');
  assert.equal(settings.options.label(), '图片内联引用');

  assert.equal(h.state.head.children.length, 2);
  const railStyle = h.state.head.children.find((node) => node.attrs['data-plugin'] === 'dsh-image-reference');
  assert.ok(railStyle, 'rail stylesheet must be injected');
  assert.match(railStyle.textContent, /\[class\*="_imageItem"\]\{display:none !important\}/);
  assert.match(railStyle.textContent, /\[class\*="_rail"\]/);
  const uiStyle = h.state.head.children.find((node) => node.attrs['data-plugin'] === 'dsh-image-reference-ui');
  assert.ok(uiStyle, 'settings stylesheet must be injected');
  assert.match(uiStyle.textContent, /\.dsh-ir-section/);

  // Render the transcript component directly (fake React, no React DOM).
  const raw = '【图片2：Z型钢供用.png】';
  const rendered = transcript.component({ node: { data: { index: 2, label: 'Z型钢供用.png' } }, raw });
  assert.equal(rendered.type, 'span');
  assert.equal(rendered.props['data-dsh-image-marker'], raw);
  assert.equal(rendered.props.title, raw);
  assert.equal(rendered.children[1].type, 'span');
  assert.equal(rendered.children[1].children[0], 'Z型钢供用.png');

  const ordinal = transcript.component({ node: { data: { index: 2 } }, raw: '【图片2】' });
  assert.equal(ordinal.children[1].children[0], '图片2');
  const bare = transcript.component({ node: { data: {} }, raw: '【图片】' });
  assert.equal(bare.children[1].children[0], '图片');
});

test('pasting copied markers rebuilds chips and passes the rc.5 uploadImages flag', () => {
  const h = createHarness();
  h.load();
  h.apply();
  const card = h.makeCard('s1');
  const shell = h.shellFor('s1');

  // Text only: each marker becomes a chip again; surrounding text is inserted
  // in order and the separating space is not duplicated.
  const textEvent = h.firePaste(card, '看【图片1：a.png】 这张');
  assert.equal(textEvent.defaultPrevented, true);
  assert.equal(textEvent.propagationStopped, true);
  assert.deepEqual(plain(shell.calls.insertText.map((call) => call.text)), ['看', '这张']);
  assert.equal(shell.calls.insertReference.length, 1);
  const chip = shell.calls.insertReference[0];
  assert.equal(chip.ref.source, SOURCE);
  assert.equal(chip.ref.appearance, 'file');
  assert.equal(chip.ref.label, 'a.png');
  assert.equal(chip.ref.clipboardText, '【图片1：a.png】');
  assert.deepEqual(plain(JSON.parse(chip.ref.ref)), { name: 'a.png', type: '', index: 1 });
  assert.equal(h.state.calls.createDrafts.length, 0);

  // Image data plus a marker: rc.5's createDrafts third argument must be true
  // for an ordinary Session so the restored picture takes the upload path.
  shell.calls.insertReference.length = 0;
  shell.calls.insertText.length = 0;
  const file = { name: 'photo.png', size: 4, type: 'image/png' };
  const fileEvent = h.firePaste(card, '【图片1】', [file]);
  assert.equal(fileEvent.defaultPrevented, true);
  assert.equal(h.state.calls.createDrafts.length, 1);
  const draftCall = h.state.calls.createDrafts[0];
  assert.equal(draftCall.sessionId, 's1');
  assert.equal(draftCall.uploadImages, true);
  assert.equal(draftCall.files.length, 1);
  assert.equal(draftCall.files[0], file);
  assert.deepEqual(plain(shell.calls.addAttachments), [['draft-1']]);
  const restored = shell.calls.insertReference[0];
  assert.equal(restored.ref.clipboardText, '【图片1：photo.png】');
  assert.deepEqual(plain(JSON.parse(restored.ref.ref)), { name: 'photo.png', type: 'image/png', index: 1, aid: 'draft-1' });
  assert.ok(h.state.sessionBindingIds.includes('s1'), 'upload capability must come from sessions.binding');

  // A subagent continuation session sends images inline: third argument false.
  const subagentHarness = createHarness({ subagent: { address: { mode: 'continuable', parentSessionId: 'p', childSessionId: 's1' } } });
  subagentHarness.load();
  subagentHarness.apply();
  subagentHarness.firePaste(subagentHarness.makeCard('s1'), '【图片1】', [file]);
  assert.equal(subagentHarness.state.calls.createDrafts.length, 1);
  assert.equal(subagentHarness.state.calls.createDrafts[0].uploadImages, false);
});

test('dispose removes listeners, styles and registrations', () => {
  const h = createHarness();
  h.load();
  h.apply();

  assert.equal(h.state.sources.length, 1);
  assert.equal(h.state.rules.length, 1);
  assert.equal(h.state.slotEntries.length, 2);
  assert.equal(h.state.head.children.length, 2);
  const documentListeners = () => [...h.state.documentListeners.values()].reduce((sum, list) => sum + list.length, 0);
  const windowListeners = () => [...h.state.windowListeners.values()].reduce((sum, list) => sum + list.length, 0);
  assert.equal(documentListeners(), 8);
  assert.equal(windowListeners(), 2);

  h.teardown();
  assert.equal(documentListeners(), 0);
  assert.equal(windowListeners(), 0);
  assert.equal(h.state.head.children.length, 0);
  assert.equal(h.state.sources.length, 0);
  assert.equal(h.state.rules.length, 0);
  assert.equal(h.state.slotEntries.length, 0);
  assert.equal(h.state.removedSources.length, 1);
  assert.equal(h.state.removedRules.length, 1);
});

let failed = 0;
let passed = 0;
for (const [index, entry] of tests.entries()) {
  try {
    await entry.fn();
    passed += 1;
    console.log(`ok ${index + 1} - ${entry.name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok ${index + 1} - ${entry.name}`);
    console.error(error?.stack || error);
  }
}
console.log(`\n${passed} passed, ${failed} failed, ${tests.length} total`);
if (failed > 0) process.exitCode = 1;
