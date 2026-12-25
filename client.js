/**
 * Image reference chips for the Web composer.
 *
 * Pasted images keep taking the shipped draft-attachment route (thumbnail rail,
 * admission and upload pipeline stay untouched). On top of that each pasted
 * image is also placed into the draft text as an inline reference chip at the
 * caret, so the composer reads like "测试测试 [Z型钢供用.png] 123" instead of
 * holding the picture only in the rail.
 *
 * The chip has to tell the model which picture it means, not just look right.
 * The Web composer submits `[...image blocks, {type:"text"}]` and encodes every
 * image without its name, so the prompt cannot show where an image sat and no
 * image can be told apart by name. The codec therefore serializes the chip to a
 * positional marker (`【图片2】`): the marker keeps its place in the text, the
 * images keep their submission order, and the two line up. The same marker is
 * parsed back in the transcript, where it renders as a chip again instead of
 * showing raw brackets.
 *
 * The chip stays a plain reference chip; the picture is one hover away. The
 * draft attachment's preview URL rides on the chip host element, so pointing at
 * the chip opens a large preview (with the pixel size in its caption) and the
 * composer text itself stays uncluttered. With the picture reachable from the
 * chip, the shipped 64px picture cards only duplicate it, so the stylesheet
 * hides them — a rail that once held nothing but pictures disappears, while a
 * rail that still holds a document keeps that document's card.
 *
 * Deleting a chip deletes its picture: the draft is the source of truth, so a
 * picture that no chip refers to any more is dropped from the draft and never
 * reaches the model. Pictures the composer received by another route (attach
 * button, drag and drop) were never chipped and are left alone.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-image-reference',
  factory(require) {
    'use strict';

    const React = require('react');

    /** Codec/roster key recorded on every chip this plugin inserts. */
    const SOURCE = 'image-reference';
    /** User-text rule id, also the Slot key of the transcript renderer. */
    const RULE_ID = 'image';
    /** Session identity attribute on the conversation root. */
    const SESSION_ATTR = 'data-conversation-session';
    /** Composer card opened by the shipped InputBar. */
    const CARD_ATTR = 'data-composer-card';
    /** Host element of one inline chip (set by the shipped ReferenceChipNode). */
    const CHIP_ATTR = 'data-composer-chip';
    /** Draft-attachment id a chip refers to (drives draft reconciliation). */
    const AID_ATTR = 'data-dsh-image-aid';
    /** Preview URL of the picture a chip refers to (drives the hover preview). */
    const SRC_ATTR = 'data-dsh-image-src';
    /** Set while the current selection covers this chip (drives the ring). */
    const SELECTED_ATTR = 'data-dsh-image-selected';
    /** Window slot a reload uses to dispose the previous plugin instance. */
    const INSTANCE_KEY = '__dshImageReferenceDispose';
    /** Marks one clipboard event as already handled, so a second listener never doubles it. */
    const EVENT_GUARD = '__dshImageReferenceHandled';
    /** Marker spelling on the transcript chip, so a copy keeps the marker. */
    const MARKER_ATTR = 'data-dsh-image-marker';
    /** Wait this long before opening a hover preview (avoids flicker on transit). */
    const HOVER_DELAY_MS = 240;
    /** Minimum gap between two reconcile passes for one composer. */
    const COOL_DOWN_MS = 240;
    /** Rail-side styles: drop the shipped picture cards. */
    const STYLES =
      '[class*="_imageItem"]{display:none !important}' +
      '[class*="_item"]:has(> [class*="_imageItem"]){display:none !important}' +
      '[class*="_rail"]:has([class*="_imageItem"]):not(:has([class*="_item"]:not(:has([class*="_imageItem"])))){display:none !important}';
    /**
     * Selection ring for a composer chip.
     *
     * A chip host is `contenteditable="false"`, so the browser's own selection
     * paint skips it: selecting across the sentence left the chip looking
     * untouched. The plugin marks the chips the selection currently covers and
     * draws the ring itself.
     */
    const SELECTED_STYLES =
      `[${SELECTED_ATTR}]{position:relative}` +
      `[${SELECTED_ATTR}]::after{content:"";position:absolute;inset:-1px;border-radius:999px;` +
      'box-shadow:0 0 0 2px var(--dsw-alias-state-business-primary,#2f7ff0);pointer-events:none}';
    /** Settings-surface styles for the plugin's own section. */
    const UI_STYLES =
      '.dsh-ir-section{display:flex;flex-direction:column;gap:12px;width:100%;max-width:760px;padding:2px 0}' +
      '.dsh-ir-title{font-size:1.02em;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}' +
      '.dsh-ir-text{font-size:0.92em;line-height:1.6;color:var(--dsw-alias-label-secondary,inherit)}' +
      '.dsh-ir-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px;border-radius:10px;background:rgba(127,127,127,0.09)}' +
      '.dsh-ir-row-main{display:flex;flex-direction:column;gap:3px;min-width:0}' +
      '.dsh-ir-row-label{font-size:0.95em;color:var(--dsw-alias-label-primary,inherit)}' +
      '.dsh-ir-row-hint{font-size:0.84em;line-height:1.5;color:var(--dsw-alias-label-secondary,inherit)}' +
      '.dsh-ir-switch{position:relative;flex:none;width:38px;height:22px;padding:0;border:0;border-radius:11px;background:rgba(127,127,127,0.45);cursor:pointer;transition:background 0.18s ease}' +
      '.dsh-ir-switch[aria-checked="true"]{background:#2f7ff0}' +
      '.dsh-ir-switch:focus-visible{outline:2px solid #2f7ff0;outline-offset:2px}' +
      '.dsh-ir-knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.3);transition:transform 0.18s ease}' +
      '.dsh-ir-switch[aria-checked="true"] .dsh-ir-knob{transform:translateX(16px)}';
    /** Fallback label when the platform reports an empty file name. */
    const FALLBACK_LABEL = '图片';
    /** Clipboard bitmaps arrive without a usable name; those read as an ordinal. */
    const GENERIC_NAME = /^(image|blob|clipboard|pasted|clipboard-image)([-_ .]?\d+)?\.(png|jpe?g|webp|gif|bmp|tiff?|dib)$/iu;
    /** Prompt spelling of one chip: `【图片2】` or `【图片2：name.png】`. */
    const MARKER = /【图片(?:(\d+))?(?:：([^】\n]{1,160}))?】/gu;

    /** Read the JSON payload a previous invocation stored in `ref`. */
    const readRef = (ref) => {
      if (typeof ref !== 'string') return {};
      try {
        const value = JSON.parse(ref);
        return value !== null && typeof value === 'object' ? value : {};
      } catch {
        return {};
      }
    };

    /** Ordinal of this image inside the message, or 0 when unknown. */
    const ordinalOf = (ref) => {
      const { index } = readRef(ref);
      return typeof index === 'number' && Number.isInteger(index) && index > 0 ? index : 0;
    };

    /** The reported file name, unless the platform made it up. */
    const nameOf = (ref) => {
      const { name } = readRef(ref);
      if (typeof name !== 'string') return '';
      const trimmed = name.trim();
      if (trimmed === '' || GENERIC_NAME.test(trimmed)) return '';
      return trimmed;
    };

    /**
     * Prompt marker for one chip; this is what reaches the model.
     *
     * `ordinal` overrides the insert-time number, so a draft that lost a picture
     * still numbers the surviving ones 1..n against the pictures actually sent.
     */
    const markerOf = (ref, ordinal = 0) => {
      const index = ordinal > 0 ? ordinal : ordinalOf(ref);
      const name = nameOf(ref);
      const head = index > 0 ? `【图片${index}` : '【图片';
      return name === '' ? `${head}】` : `${head}：${name}】`;
    };

    /** Composer pill text: the real name when there is one, else the ordinal. */
    const labelOf = (ref) => {
      const name = nameOf(ref);
      if (name !== '') return name;
      const index = ordinalOf(ref);
      return index > 0 ? `${FALLBACK_LABEL}${index}` : FALLBACK_LABEL;
    };

    /**
     * Image files carried by one clipboard or drop payload, in arrival order.
     *
     * One clipboard can list the same bitmap more than once (an app may publish
     * several formats, and each arrives as its own file item). Files that share
     * a name, a size and a type are the same picture and are folded here; the
     * same picture in *different* formats is folded once the payload is known to
     * come from one source (see foldScreenshotFormats).
     */
    const imageFiles = (data) => {
      if (!data) return [];
      const files = [];
      const seen = new Set();
      const take = (file) => {
        if (!file || typeof file.type !== 'string' || file.type.indexOf('image/') !== 0) return;
        const key = `${file.name}|${file.size}|${file.type}`;
        if (seen.has(key)) return;
        seen.add(key);
        files.push(file);
      };
      const { items } = data;
      if (items) {
        for (let index = 0; index < items.length; index += 1) {
          const item = items[index];
          if (item && item.kind === 'file') take(item.getAsFile());
        }
      }
      if (files.length === 0 && data.files) {
        for (let index = 0; index < data.files.length; index += 1) take(data.files[index]);
      }
      return files;
    };

    /** Small document glyph, drawn with the chip's own text color. */
    function ChipIcon() {
      return React.createElement(
        'svg',
        { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d: 'M4 1.5h5L13 5.5v9H4z',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinejoin: 'round',
        }),
        React.createElement('path', { d: 'M9 1.6V5.6h4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
      );
    }

    /** Transcript renderer: the sent marker reads back as a chip, not brackets. */
    function ImageReference(props) {
      const { node, raw } = props;
      const data = node && node.data ? node.data : {};
      const label = typeof data.label === 'string' && data.label !== '' ? data.label : labelOf(JSON.stringify(data));
      return React.createElement(
        'span',
        {
          title: raw,
          /* Carries the prompt spelling so a copied selection can put it back. */
          [MARKER_ATTR]: raw,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            maxWidth: '18em',
            margin: '0 2px',
            padding: '1px 8px 1px 6px',
            borderRadius: '999px',
            background: 'rgba(127, 127, 127, 0.14)',
            color: 'inherit',
            fontSize: '0.94em',
            lineHeight: '1.5',
            verticalAlign: 'baseline',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          },
        },
        React.createElement(ChipIcon, null),
        React.createElement('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
      );
    }

    /** Match the chip markers this plugin serialized into sent user text. */
    const rule = {
      id: RULE_ID,
      order: 30,
      match(text, from) {
        MARKER.lastIndex = from;
        const found = MARKER.exec(text);
        if (found === null) return undefined;
        const data = {};
        if (found[1] !== undefined) data.index = Number(found[1]);
        if (found[2] !== undefined) data.label = found[2];
        return { id: RULE_ID, start: found.index, end: found.index + found[0].length, data };
      },
    };

    /** Browser-scoped preference: dropping the shipped picture strip. */
    const PREF_KEY = 'dsh-image-reference.hideAttachmentRail';
    /** Settings section id (nav row) and its Switch/Wrapper class prefix. */
    const SECTION_ID = 'dsh-image-reference';

    /** Chinese UI copy, keyed for the settings section. */
    const COPY = {
      zh: {
        nav: '图片内联引用',
        title: '图片内联引用',
        intro: '粘贴到输入框的图片会留在文字里成为内联引用芯片，发送时写入【图片N】标记。',
        hideRail: '隐藏官方附件缩略图横条',
        hideRailHint: '打开后，输入框下方的图片缩略图不再显示；按 Delete 删除芯片时图片会一起撤回。',
        on: '已开启',
        off: '已关闭',
      },
      en: {
        nav: 'Image references',
        title: 'Image references',
        intro: 'Pasted pictures stay in the text as inline reference chips and are sent as 【图片N】 markers.',
        hideRail: 'Hide the shipped picture strip',
        hideRailHint:
          'When on, the thumbnail strip under the composer disappears; deleting a chip withdraws its picture too.',
        on: 'On',
        off: 'Off',
      },
    };

    /** Read the stored strip preference; undefined when the user never chose. */
    const readPref = () => {
      try {
        const raw = window.localStorage.getItem(PREF_KEY);
        if (raw === '1') return true;
        if (raw === '0') return false;
        return undefined;
      } catch {
        return undefined;
      }
    };

    /** Persist one strip choice; a blocked store simply keeps the session value. */
    const writePref = (value) => {
      try {
        window.localStorage.setItem(PREF_KEY, value ? '1' : '0');
      } catch {
        /* private mode or a denied origin: the switch still applies live */
      }
    };

    /** Pick copy from the browser language, without taking a locale dependency. */
    const copy = () => {
      let language = '';
      try {
        language = String(navigator.language || '');
      } catch {
        language = '';
      }
      return language.toLowerCase().indexOf('zh') === 0 ? COPY.zh : COPY.en;
    };

    return {
      inject: ['conversation', 'inputTriggers', 'slots', 'uiConversation', 'sessions'],
      apply(ctx, config) {
        /* A hot reload can leave the previous instance's listeners behind; drop
           them first, or one paste would run through several of them at once. */
        const previous = globalThis[INSTANCE_KEY];
        if (typeof previous === 'function') {
          try {
            previous();
          } catch {
            /* the previous instance is already gone */
          }
        }
        const instanceDisposers = [];
        /* The composition default; a stored switch choice always wins. */
        const configured = !(config && config.hideAttachmentRail === false);
        const stored = readPref();
        let hideRail = stored === undefined ? configured : stored;
        /** Style node that carries the rail rules, so the switch can repaint it. */
        let railStyle;
        /** Settings-surface subscribers; the switch repaints when it changes. */
        const railWatchers = new Set();
        /** Composer that most recently held the pointer, for page-wide drops. */
        let lastCard = null;
        const paintRail = () => {
          if (railStyle !== undefined) railStyle.textContent = (hideRail ? STYLES : '') + SELECTED_STYLES;
        };
        const setHideRail = (next) => {
          const value = next === true;
          if (value === hideRail) return;
          hideRail = value;
          writePref(value);
          paintRail();
          for (const notify of [...railWatchers]) {
            try {
              notify();
            } catch {
              /* one dead subscriber must not stop the others */
            }
          }
        };
        /**
         * Picture ids this plugin chipped.
         *
         * `seen` records that the chip really existed — it appeared in a draft
         * snapshot, or a mounted chip carried its id. A picture is only dropped
         * once it has been seen, so the frame between the insert call and the
         * chip mount can never drop it.
         */
        const chipped = new Map();
        /** Attachment id -> ordinal to spell in the prompt (surviving pictures). */
        const order = new Map();
        /**
         * Chips this plugin inserted, in insert order.
         *
         * Chip decoration reads the draft snapshot, but the snapshot trails the
         * editor by a frame and can be unreadable while a session boots. Keeping
         * the paste-time picture URL here means the hover preview still resolves
         * in that window (and after a Lexical remount that drops the attribute).
         */
        const inserted = [];
        const srcByAid = new Map();
        /**
         * Prompt-text projection of one chip: the positional marker.
         *
         * The ordinal comes from the live draft when it is known, so a draft
         * that lost a picture still numbers the surviving ones against the
         * pictures that are actually submitted.
         */
        const serialize = async (ref) => {
          const { aid } = readRef(ref);
          const live = typeof aid === 'string' ? order.get(aid) : undefined;
          return markerOf(ref, typeof live === 'number' ? live : 0);
        };

        /**
         * Roster entry whose only job is to own the `image-reference` source:
         * it provides the serializer the submit path asks for and contributes
         * nothing to the `@` candidate menu.
         */
        const source = {
          trigger: '@',
          name: SOURCE,
          showGroupTitle: false,
          codec: { clipboardText: markerOf, serialize },
          candidates: async () => [],
          /* Required by InputTriggerSource. Candidates stay empty, so the menu
             path never reaches this, but the contract still wants a function. */
          onPick: () => undefined,
        };

        ctx.inject(['inputTriggers'], (scope) => {
          const triggers = scope.get('inputTriggers');
          if (!triggers || typeof triggers.registerSource !== 'function') return;
          let off;
          try {
            off = triggers.registerSource(source);
          } catch (error) {
            /* A roster rejection must not take the paste intake down with it. */
            console.warn('[dsh-image-reference] registerSource failed', error);
            return;
          }
          if (typeof off === 'function') scope.effect(() => off, 'image-reference: source');
        });

        /* Sent markers come back as chips in the transcript. */
        ctx.inject(['uiConversation', 'slots'], (scope) => {
          const uiConversation = scope.get('uiConversation');
          const userText = uiConversation && uiConversation.userText;
          if (!userText || typeof userText.register !== 'function') return;
          let off;
          try {
            off = userText.register(rule);
          } catch (error) {
            /* The transcript simply keeps the raw brackets. */
            console.warn('[dsh-image-reference] userText.register failed', error);
            return;
          }
          if (typeof off === 'function') scope.effect(() => off, 'image-reference: rule');
          const slots = scope.get('slots');
          if (!slots || typeof slots.inject !== 'function') return;
          slots.inject('conversation.user.text.node', function* renderImageReference() {
            yield slots.register(
              { name: 'conversation.user.text.node', key: RULE_ID, priority: 100 },
              ImageReference,
            );
          });
        });

        /**
         * Session id carried by the current Session standard binding.
         *
         * 0.3.0-rc.1 publishes the current binding through `uiSession.adapter`
         * (the class field `uiSession.current` is private) and its snapshot is a
         * `StandardSourceBinding`: the Session id lives in `props.sessionId`,
         * with `key` as the scope identity and no top-level `sessionId` field.
         */
        const sessionIdOfBinding = (binding) => {
          if (!binding || typeof binding !== 'object') return undefined;
          const props = binding.props;
          if (props && typeof props.sessionId === 'string') return props.sessionId;
          if (typeof binding.key === 'string' && binding.key !== '') return binding.key;
          return undefined;
        };

        /**
         * Resolve the input shell whose composer contains this card.
         *
         * The card always lives under the conversation root that owns the
         * session, so the DOM attribute is the authority; the active Session
         * binding is the fallback for markup that omits it.
         */
        const shellAt = (card) => {
          let conversation;
          try {
            conversation = ctx.get('conversation');
          } catch {
            return undefined;
          }
          const input = conversation && conversation.input;
          if (!input || typeof input.shell !== 'function') return undefined;
          const host = card.closest(`[${SESSION_ATTR}]`);
          const id = host === null || host === undefined ? undefined : host.getAttribute(SESSION_ATTR);
          if (id) {
            try {
              return input.shell(id);
            } catch {
              /* session not retained any more: fall through */
            }
          }
          let current;
          try {
            const uiSession = ctx.get('uiSession');
            const binding = uiSession && uiSession.adapter && uiSession.adapter.current
              ? uiSession.adapter.current.getSnapshot()
              : undefined;
            current = sessionIdOfBinding(binding);
          } catch {
            return undefined;
          }
          if (current) {
            try {
              return input.shell(current);
            } catch {
              /* no usable composer */
            }
          }
          return undefined;
        };

        /**
         * Image drafts the composer already carries, in submission order.
         *
         * Draft attachments are submitted in order, so the position in this
         * list is the ordinal the model sees for the picture just pasted.
         */
        const draftImages = (shell) => {
          try {
            const conversation = ctx.get('conversation');
            if (!conversation || typeof conversation.resolveDraftAttachments !== 'function') return [];
            /* `snapshot.attachmentIds` is the public face; the shell field is a
               private mirror that a future host may drop. */
            const snapshotIds = shell.snapshot?.attachmentIds;
            const ids = Array.isArray(snapshotIds)
              ? snapshotIds
              : Array.isArray(shell.attachmentIds)
                ? shell.attachmentIds
                : [];
            if (ids.length === 0) return [];
            const resolved = conversation.resolveDraftAttachments(ids) || [];
            const images = [];
            for (const attachment of resolved) if (attachment && attachment.kind === 'image') images.push(attachment);
            return images;
          } catch {
            return [];
          }
        };

        /**
         * The chips the draft currently holds, in reading order.
         *
         * Read from the shell's own draft snapshot rather than from the DOM:
         * that snapshot is what submit serializes, so pruning follows the same
         * truth the model receives. Returns `null` when the snapshot does not
         * have the shape we expect, and then nothing is pruned at all.
         */
        const draftReferences = (shell) => {
          try {
            const snapshot = shell.snapshot;
            if (!snapshot) return null;
            /* The shell snapshot exposes chips as `occurrences`; the narrower
               `references` shape only exists on the persisted draft. */
            const references = Array.isArray(snapshot.occurrences)
              ? snapshot.occurrences
              : Array.isArray(snapshot.references)
                ? snapshot.references
                : null;
            if (references === null) return null;
            const chips = [];
            for (const reference of references) {
              if (!reference || reference.source !== SOURCE) continue;
              chips.push(reference);
            }
            return chips;
          } catch {
            return null;
          }
        };

        /**
         * Give each chip the picture it points at.
         *
         * The chip host element belongs to the shipped decorator node, so this
         * plugin can only decorate it: the attachment id drives draft
         * reconciliation, the preview URL drives the hover preview. Draft
         * references and DOM chips are both in reading order, so they are zipped
         * rather than matched by label — that also repairs chips that Lexical
         * remounted or restored from a persisted draft.
         */
        const syncChips = (card, shell) => {
          const references = draftReferences(shell);
          if (references === null) return;
          const nodes = card.querySelectorAll(`[${CHIP_ATTR}="${SOURCE}"]`);
          if (nodes.length !== references.length) return;
          const images = draftImages(shell);
          const byId = new Map();
          for (const image of images) byId.set(image.id, image);
          for (let index = 0; index < references.length; index += 1) {
            const node = nodes[index];
            const { aid } = readRef(references[index].ref);
            if (typeof aid !== 'string' || aid === '') continue;
            if (node.getAttribute(AID_ATTR) !== aid) node.setAttribute(AID_ATTR, aid);
            /* A mounted chip proves the insert landed, so a later absence is a
               deletion even if no snapshot ever showed this chip. */
            const tracked = chipped.get(aid);
            if (tracked !== undefined) tracked.seen = true;
            const image = byId.get(aid);
            const reported = image && typeof image.previewUrl === 'string' ? image.previewUrl : '';
            const src = reported !== '' ? reported : srcByAid.get(aid) || '';
            if (src !== '' && node.getAttribute(SRC_ATTR) !== src) node.setAttribute(SRC_ATTR, src);
          }
        };

        /**
         * Drop the pictures the draft no longer points at.
         *
         * Deleting a chip is how a picture is taken back, so the draft is
         * reconciled against its own chips: a picture that lost its chip is
         * removed from the draft and never submitted. Only attachment ids this
         * plugin chipped are considered, so pictures added through the attach
         * button or drag and drop keep working. Surviving chips are renumbered
         * so the prompt still numbers the pictures that are actually sent.
         */
        const reconcile = (shell) => {
          const references = draftReferences(shell);
          if (references === null) return;
          const images = draftImages(shell);
          const live = new Set();
          for (const image of images) live.add(image.id);
          const alive = new Set();
          let ordinal = 0;
          for (const reference of references) {
            const { aid } = readRef(reference.ref);
            if (typeof aid !== 'string' || aid === '') continue;
            alive.add(aid);
            ordinal += 1;
            order.set(aid, ordinal);
          }
          for (const id of [...order.keys()]) if (!alive.has(id)) order.delete(id);
          for (const id of [...chipped.keys()]) {
            const entry = chipped.get(id);
            if (alive.has(id)) {
              entry.seen = true;
              continue;
            }
            /* The attachment itself is gone: sent, cleared, or already pruned. */
            if (!live.has(id)) {
              chipped.delete(id);
              continue;
            }
            /* Absence only means "deleted" once the chip has actually been seen:
               the frame between insertReference and the chip mount must not count. */
            if (!entry.seen) continue;
            /* The shell refuses removals while a send is being admitted; keeping
               the record means the next pass retries instead of leaking a
               picture into the submission. */
            let dropped = false;
            try {
              /* InputActions.removeAttachment returns void (the boolean lives on
                 SessionInput), so confirm the removal through the draft snapshot. */
              shell.actions.removeAttachment(id);
              const remaining = shell.snapshot?.attachmentIds;
              dropped = !Array.isArray(remaining) || !remaining.includes(id);
            } catch {
              dropped = true;
            }
            if (!dropped) continue;
            chipped.delete(id);
            order.delete(id);
            srcByAid.delete(id);
            const at = inserted.findIndex((item) => item.aid === id);
            if (at >= 0) inserted.splice(at, 1);
          }
        };

        /**
         * Decorate the composer for one card, now and after the draft settles.
         *
         * Lexical mounts a chip a frame or two after `insertReference`, and the
         * draft snapshot trails the keystroke that changed it, so the same pass
         * runs twice: once immediately, once after the trailing edge.
         */
        const runReconcile = (card) => {
          const shell = shellAt(card);
          if (!shell || !shell.actions) return;
          ensureSubscribed(card, shell);
          try {
            syncChips(card, shell);
            reconcile(shell);
          } catch (error) {
            /* a transient draft state must not take the composer down */
            console.warn('[dsh-image-reference] reconcile skipped', error);
          }
        };

        /**
         * Queue one reconcile pass for a card.
         *
         * Passes are throttled, never debounced. The shipped rail keeps mutating
         * while an upload reports progress, and a debounce keyed on those
         * mutations would postpone the pass forever — which is exactly how a
         * deleted chip could leave its picture in the draft.
         */
        const queuedPass = new WeakSet();
        const lastPass = new WeakMap();
        const scheduleReconcile = (card, immediate = false) => {
          if (queuedPass.has(card)) return;
          queuedPass.add(card);
          const since = Date.now() - (lastPass.get(card) ?? 0);
          const wait = immediate || since >= COOL_DOWN_MS ? 0 : COOL_DOWN_MS - since;
          setTimeout(() => {
            queuedPass.delete(card);
            if (card.isConnected === false) return;
            lastPass.set(card, Date.now());
            runReconcile(card);
          }, wait);
        };

        const observed = new WeakSet();
        const ensureObserved = (card) => {
          if (observed.has(card) || typeof MutationObserver !== 'function') return;
          observed.add(card);
          const observer = new MutationObserver(() => scheduleReconcile(card));
          observer.observe(card, { childList: true, subtree: true, characterData: true });
        };

        /**
         * Follow the draft store of the composer that owns a card.
         *
         * The store publishes on every draft change, so a chip deletion reaches
         * us even when the DOM observer misses it (a replaced card, a rail that
         * mutates on its own, or a chip removed without a layout change).
         */
        const unsubscribes = new Set();
        const subscribed = new WeakSet();
        const ensureSubscribed = (card, shell) => {
          const store = shell && shell.state;
          if (!store || typeof store.subscribe !== 'function' || subscribed.has(card)) return;
          subscribed.add(card);
          let last = 0;
          try {
            const off = store.subscribe(() => {
              const now = Date.now();
              if (now - last < COOL_DOWN_MS) return;
              last = now;
              scheduleReconcile(card);
            });
            if (typeof off === 'function') unsubscribes.add(off);
          } catch {
            /* the store shape changed: the DOM observer still covers us */
          }
        };

        /** Floating picture preview shared by every chip; built on first hover. */
        let preview;
        let previewTimer = 0;

        const previewNode = () => {
          if (preview !== undefined) return preview;
          const box = document.createElement('div');
          box.setAttribute('data-plugin', 'dsh-image-reference-preview');
          box.style.cssText =
            'position:fixed;z-index:2147483000;display:none;flex-direction:column;gap:6px;padding:8px;' +
            'border-radius:12px;background:var(--dsw-alias-bg-elevated,rgba(30,30,32,.96));' +
            'box-shadow:0 12px 32px rgba(0,0,0,.32);pointer-events:none;max-width:min(360px,80vw)';
          const image = document.createElement('img');
          image.style.cssText =
            'display:block;max-width:min(344px,78vw);max-height:344px;border-radius:8px;object-fit:contain';
          const caption = document.createElement('div');
          caption.style.cssText =
            'font:12px/1.4 system-ui,sans-serif;color:var(--dsw-alias-label-secondary,#c9c9ce);' +
            'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:min(344px,78vw)';
          box.append(image, caption);
          document.body.appendChild(box);
          preview = { box, image, caption };
          return preview;
        };

        const placePreview = (chip) => {
          const { box } = previewNode();
          const rect = chip.getBoundingClientRect();
          box.style.left = '0px';
          box.style.top = '0px';
          const size = box.getBoundingClientRect();
          const width = window.innerWidth;
          const height = window.innerHeight;
          const centred = rect.left + rect.width / 2 - size.width / 2;
          const left = Math.max(8, Math.min(centred, width - size.width - 8));
          /* Above the chip when it fits, below it otherwise, always on screen. */
          const above = rect.top - size.height - 8;
          const top = above >= 8 ? above : Math.min(rect.bottom + 8, height - size.height - 8);
          box.style.left = `${Math.round(left)}px`;
          box.style.top = `${Math.round(Math.max(8, top))}px`;
        };

        const hidePreview = () => {
          if (previewTimer !== 0) {
            clearTimeout(previewTimer);
            previewTimer = 0;
          }
          if (preview !== undefined) preview.box.style.display = 'none';
        };

        /**
         * Picture URL behind one chip.
         *
         * The attribute is the normal answer; the paste-time record covers the
         * frame before decoration runs and a composer that remounted the chip.
         */
        const srcOfChip = (chip) => {
          const direct = chip.getAttribute(SRC_ATTR);
          if (typeof direct === 'string' && direct !== '') return direct;
          const aid = chip.getAttribute(AID_ATTR);
          if (typeof aid === 'string' && aid !== '' && srcByAid.has(aid)) return srcByAid.get(aid);
          const card = chip.closest(`[${CARD_ATTR}]`);
          if (card === null) return '';
          const nodes = card.querySelectorAll(`[${CHIP_ATTR}="${SOURCE}"]`);
          const index = Array.prototype.indexOf.call(nodes, chip);
          const entry = index >= 0 ? inserted[index] : undefined;
          return entry !== undefined && typeof entry.src === 'string' ? entry.src : '';
        };

        const showPreview = (chip) => {
          const src = srcOfChip(chip);
          if (src === '') return;
          const { box, image, caption } = previewNode();
          const label = (chip.textContent || '').trim();
          const spell = () => {
            const natural = image.naturalWidth > 0 ? `${image.naturalWidth}×${image.naturalHeight}` : '';
            caption.textContent = natural === '' ? label : label === '' ? natural : `${label} · ${natural}`;
          };
          if (image.getAttribute('src') !== src) {
            image.setAttribute('src', src);
            image.onload = () => {
              spell();
              if (box.style.display !== 'none') placePreview(chip);
            };
          }
          spell();
          box.style.display = 'flex';
          placePreview(chip);
        };

        const onPointerOver = (event) => {
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          const chip = target.closest(`[${CHIP_ATTR}="${SOURCE}"]`);
          if (chip === null) return;
          /* A chip the mouse reaches is proof the card holds chips: watch it,
             which also covers a draft restored from storage after a reload. */
          const host = chip.closest(`[${CARD_ATTR}]`);
          if (host !== null) {
            ensureObserved(host);
            scheduleReconcile(host);
          }
          if (previewTimer !== 0) clearTimeout(previewTimer);
          previewTimer = setTimeout(() => {
            previewTimer = 0;
            showPreview(chip);
          }, HOVER_DELAY_MS);
        };

        const onPointerOut = (event) => {
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          if (target.closest(`[${CHIP_ATTR}="${SOURCE}"]`) === null) return;
          hidePreview();
        };

        const onKeyDown = (event) => {
          if (event.key === 'Escape') hidePreview();
        };

        /**
         * Keep the marker in copied conversation text.
         *
         * A rendered chip shows only its label ("图片1", or a file name), so a
         * plain selection copy would drop the `【图片1】` spelling the prompt
         * uses. When the selection holds transcript chips, the copy is rebuilt
         * from a clone with every chip replaced by its marker.
         */
        const onCopy = (event) => {
          const data = event.clipboardData;
          if (!data || typeof data.setData !== 'function') return;
          const selection = typeof document.getSelection === 'function' ? document.getSelection() : null;
          if (!selection || selection.isCollapsed === true || selection.rangeCount === 0) return;
          const range = selection.getRangeAt(0);
          const anchor = range.commonAncestorContainer;
          const host = anchor && anchor.nodeType === 1 ? anchor : anchor && anchor.parentElement;
          if (!host || typeof host.closest !== 'function') return;
          /* The composer owns its clipboard: Lexical already serializes chips. */
          if (host.closest('[contenteditable="true"]') !== null) return;
          if (typeof host.querySelector !== 'function' || host.querySelector(`[${MARKER_ATTR}]`) === null) return;
          const fragment = range.cloneContents();
          const chips = fragment.querySelectorAll(`[${MARKER_ATTR}]`);
          if (chips.length === 0) return;
          for (const chip of chips) chip.replaceWith(document.createTextNode(chip.getAttribute(MARKER_ATTR) || ''));
          data.setData('text/plain', fragment.textContent || '');
          event.preventDefault();
        };

        /** Place one chip per pasted image at the caret, in paste order. */
        const insertChips = (card, files) => {
          const shell = shellAt(card);
          if (!shell || !shell.actions || typeof shell.actions.captureInsertion !== 'function') return;
          const images = draftImages(shell);
          const counted = images.length >= files.length;
          const base = counted ? images.length - files.length : 0;
          files.forEach((file, offset) => {
            const draft = counted ? images[base + offset] : undefined;
            const aid = draft && typeof draft.id === 'string' ? draft.id : '';
            const payload = { name: file.name, size: file.size, type: file.type };
            if (counted) payload.index = base + offset + 1;
            if (aid !== '') payload.aid = aid;
            const ref = JSON.stringify(payload);
            const span = shell.actions.captureInsertion();
            const placed = shell.insertReference(
              {
                source: SOURCE,
                ref,
                label: labelOf(ref),
                appearance: 'file',
                clipboardText: markerOf(ref),
              },
              span,
            );
            if (placed === false) return;
            /* Remember the bytes: a later paste of this marker restores the picture. */
            rememberImage(markerOf(ref), file);
            if (aid !== '') {
              chipped.set(aid, { seen: false });
              const src = draft && typeof draft.previewUrl === 'string' ? draft.previewUrl : '';
              inserted.push({ aid, src });
              if (src !== '') srcByAid.set(aid, src);
            } else {
              inserted.push({ aid: '', src: '' });
            }
          });
          ensureObserved(card);
          /* One immediate pass proves the chip mounted, so a later absence is a deletion. */
          scheduleReconcile(card, true);
        };

        /**
         * Observe image pastes and drops without taking the event away from the
         * shipped intake: the capture listener runs first, then the composer's
         * own handler receives the same event and registers the draft
         * attachment. The chip is inserted a task later so it is placed against
         * the post-intake draft revision and can bind the attachment it names.
         */
        /**
         * Fold one clipboard screenshot back into one picture.
         *
         * Screenshot tools (WeChat, the Windows Snipping Tool) publish the same
         * bitmap in several formats at once — png plus bmp plus a raw device
         * bitmap — and the browser hands each format over as its own file. Two
         * things identify that: every item carries a placeholder name, or every
         * item carries the *same* name (a real capture such as
         * `ScreenShot_2026-11-29_223608_231.png` repeated per format). One
         * clipboard cannot hold several distinct files under one name, so the
         * best format wins and the rest go back.
         */
        const CLIPBOARD_PREFERENCE = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/x-ms-bmp', 'image/tiff'];
        const placeholderName = (name) => {
          if (typeof name !== 'string' || name === '') return true;
          return GENERIC_NAME.test(name);
        };
        const foldScreenshotFormats = (files) => {
          if (files.length < 2) return { chosen: files, discarded: [] };
          const firstName = files[0].name;
          const oneName = files.every((file) => file.name === firstName);
          const placeholders = files.every((file) => placeholderName(file.name));
          if (!oneName && !placeholders) return { chosen: files, discarded: [] };
          const rank = (file) => {
            const at = CLIPBOARD_PREFERENCE.indexOf(file.type);
            return at < 0 ? CLIPBOARD_PREFERENCE.length : at;
          };
          const sorted = [...files].sort((left, right) => rank(left) - rank(right));
          return { chosen: [sorted[0]], discarded: sorted.slice(1) };
        };

        /** Hand back the attachments the shipped intake made for folded formats. */
        const releaseDiscarded = (shell, discarded) => {
          if (discarded.length === 0) return;
          const folded = new Set(discarded);
          let conversation;
          try {
            conversation = ctx.get('conversation');
          } catch {
            conversation = undefined;
          }
          for (const image of draftImages(shell)) {
            if (!folded.has(image.file)) continue;
            try {
              shell.actions.removeAttachment(image.id);
              if (conversation && typeof conversation.releaseDraftAttachment === 'function') {
                conversation.releaseDraftAttachment(image.id);
              }
            } catch {
              /* the draft already dropped it */
            }
          }
        };

        const intakeThenChips = (card, files, retry) => {
          setTimeout(() => {
            try {
              const shell = shellAt(card);
              if (shell === null) return;
              if (retry && draftImages(shell).length < files.length) {
                intakeThenChips(card, files, false);
                return;
              }
              const { chosen, discarded } = foldScreenshotFormats(files);
              releaseDiscarded(shell, discarded);
              insertChips(card, chosen);
            } catch {
              /* the composer or the session went away before the insert */
            }
          }, retry ? 0 : 80);
        };

        /**
         * Images this page pasted, keyed by the marker they produced.
         *
         * A copied marker is only text, so pasting it back can restore the chip
         * but not the bytes. Remembering the picture the same page pasted under
         * that marker closes the round trip for copy → paste inside one session.
         */
        const remembered = new Map();
        const rememberImage = (marker, file) => {
          if (typeof marker !== 'string' || marker === '' || !file) return;
          remembered.set(marker, file);
          if (remembered.size > 32) remembered.delete(remembered.keys().next().value);
        };

        /** Split pasted text into plain runs and marker runs. */
        const splitMarkers = (text) => {
          const parts = [];
          const scanner = new RegExp(MARKER.source, 'gu');
          let cursor = 0;
          let found;
          while ((found = scanner.exec(text)) !== null) {
            if (found.index > cursor) parts.push({ kind: 'text', value: text.slice(cursor, found.index) });
            parts.push({
              kind: 'marker',
              raw: found[0],
              index: found[1] === undefined ? 0 : Number(found[1]),
              label: found[2] === undefined ? '' : found[2],
            });
            cursor = found.index + found[0].length;
          }
          if (cursor < text.length) parts.push({ kind: 'text', value: text.slice(cursor) });
          return parts;
        };

        /** Session the composer card belongs to (needed to create draft images). */
        const sessionIdAt = (card) => {
          const host = card.closest(`[${SESSION_ATTR}]`);
          const id = host === null || host === undefined ? undefined : host.getAttribute(SESSION_ATTR);
          if (id) return id;
          try {
            const uiSession = ctx.get('uiSession');
            const binding = uiSession && uiSession.adapter && uiSession.adapter.current
              ? uiSession.adapter.current.getSnapshot()
              : undefined;
            const current = sessionIdOfBinding(binding);
            if (current !== undefined) return current;
          } catch {
            /* no uiSession on this surface */
          }
          return undefined;
        };

        /**
         * Whether the target Session stages image uploads.
         *
         * rc.5's `conversation.createDrafts(sessionId, files, uploadImages)`
         * makes this a required third argument: an ordinary Session uploads
         * its image drafts, a subagent continuation sends them inline. Use
         * the same Session snapshot the shipped composer's intake reads.
         */
        const stagesImageUploads = (sessionId) => {
          try {
            const sessions = ctx.get('sessions');
            const binding = sessions && typeof sessions.binding === 'function'
              ? sessions.binding(sessionId)
              : undefined;
            const snapshot = binding && binding.session && typeof binding.session.getSnapshot === 'function'
              ? binding.session.getSnapshot()
              : undefined;
            return snapshot !== undefined && snapshot.subagent === null;
          } catch {
            /* Unknown: fall back to inline images, which every Session accepts. */
            return false;
          }
        };

        /**
         * Paste text that carries markers back as chips, picture included.
         *
         * The default paste would leave `【图片1】` as literal brackets. This path
         * takes the paste over: each marker becomes a chip again, and its picture
         * is restored — from the clipboard when the copy carried image data,
         * otherwise from the picture this page pasted under the same marker.
         */
        const pasteMarkers = (card, text, files, event) => {
          const shell = shellAt(card);
          if (!shell || !shell.actions || typeof shell.actions.insertText !== 'function') return false;
          const parts = splitMarkers(text);
          if (parts.length === 0) return false;
          let conversation;
          try {
            conversation = ctx.get('conversation');
          } catch {
            conversation = undefined;
          }
          const sessionId = sessionIdAt(card);
          event.preventDefault();
          event.stopPropagation();
          let fileIndex = 0;
          let afterMarker = false;
          for (const part of parts) {
            if (part.kind === 'text') {
              let value = part.value;
              /* insertReference already appends its separating space. */
              if (afterMarker && value.startsWith(' ')) value = value.slice(1);
              if (value !== '') {
                const span = shell.actions.captureInsertion();
                if (shell.actions.insertText(value, span) === false) return true;
              }
              afterMarker = false;
              continue;
            }
            const file = files[fileIndex] || remembered.get(part.raw);
            let draft;
            if (file && conversation && typeof conversation.createDrafts === 'function' && typeof sessionId === 'string') {
              try {
                const drafts = conversation.createDrafts(sessionId, [file], stagesImageUploads(sessionId));
                if (drafts.length > 0 && shell.actions.addAttachments([drafts[0].id]) !== false) {
                  draft = drafts[0];
                  fileIndex += 1;
                }
              } catch {
                /* the picture stays out of the draft; the chip still lands */
              }
            }
            const payload = {
              name: draft && draft.file ? draft.file.name : part.label,
              type: draft && draft.file ? draft.file.type : '',
            };
            if (part.index > 0) payload.index = part.index;
            if (draft) payload.aid = draft.id;
            const ref = JSON.stringify(payload);
            const marker = markerOf(ref);
            const span = shell.actions.captureInsertion();
            const placed = shell.insertReference(
              { source: SOURCE, ref, label: labelOf(ref), appearance: 'file', clipboardText: marker },
              span,
            );
            if (placed === false) continue;
            if (draft) {
              chipped.set(draft.id, { seen: false });
              const src = typeof draft.previewUrl === 'string' ? draft.previewUrl : '';
              inserted.push({ aid: draft.id, src });
              if (src !== '') srcByAid.set(draft.id, src);
              rememberImage(marker, file);
            } else {
              inserted.push({ aid: '', src: '' });
            }
            afterMarker = true;
          }
          ensureObserved(card);
          scheduleReconcile(card, true);
          return true;
        };

        /** The composer that owns this intake: nearest ancestor, else the focused one. */
        const cardFor = (target) => {
          if (target && typeof target.closest === 'function') {
            const near = target.closest(`[${CARD_ATTR}]`);
            if (near !== null) return near;
          }
          const active = document.activeElement;
          if (active && typeof active.closest === 'function') {
            const focused = active.closest(`[${CARD_ATTR}]`);
            if (focused !== null) return focused;
          }
          if (lastCard !== null && lastCard.isConnected !== false) return lastCard;
          const cards = document.querySelectorAll(`[${CARD_ATTR}]`);
          return cards.length === 1 ? cards[0] : null;
        };

        /**
         * Claim one clipboard event for this instance.
         *
         * A stale listener from an earlier load must not add a second chip for
         * the same paste, so the first instance to see the event owns it.
         */
        const claimEvent = (event) => {
          if (event === null || typeof event !== 'object') return true;
          if (event[EVENT_GUARD] === true) return false;
          try {
            event[EVENT_GUARD] = true;
          } catch {
            /* a frozen event behaves as claimed */
          }
          return true;
        };

        const onPaste = (event) => {
          if (!claimEvent(event)) return;
          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          const card = target.closest(`[${CARD_ATTR}]`);
          if (card === null) return;
          const data = event.clipboardData;
          const files = imageFiles(data);
          const text = data && typeof data.getData === 'function' ? data.getData('text/plain') || '' : '';
          /* Copied markers come back as chips (and their pictures, when known). */
          if (text !== '' && new RegExp(MARKER.source, 'u').test(text)) {
            lastCard = card;
            ensureObserved(card);
            if (pasteMarkers(card, text, files, event)) return;
          }
          if (files.length === 0) return;
          ensureObserved(card);
          lastCard = card;
          intakeThenChips(card, files, true);
        };

        /**
         * Dropped pictures go through the same shipped intake (a document-level
         * listener that already calls preventDefault), so a drop aimed anywhere
         * still lands on the composer that most recently had focus.
         */
        const onDrop = (event) => {
          if (!claimEvent(event)) return;
          const files = imageFiles(event.dataTransfer);
          if (files.length === 0) return;
          const card = cardFor(event.target);
          if (card === null) return;
          ensureObserved(card);
          lastCard = card;
          intakeThenChips(card, files, true);
        };

        /**
         * Ring every composer chip the current selection covers.
         *
         * The chip host is `contenteditable="false"`, so the browser paints its
         * own selection highlight around it and the chip looks untouched. This
         * pass marks the covered chips and the stylesheet draws the ring.
         */
        let selectionTimer = 0;
        const markSelection = () => {
          const chips = document.querySelectorAll(`[${CHIP_ATTR}="${SOURCE}"]`);
          if (chips.length === 0) return;
          let range = null;
          try {
            const selection = typeof document.getSelection === 'function' ? document.getSelection() : null;
            if (selection !== null && selection.isCollapsed !== true && selection.rangeCount > 0) {
              range = selection.getRangeAt(0);
            }
          } catch {
            range = null;
          }
          for (const chip of chips) {
            let covered = false;
            if (range !== null && typeof range.intersectsNode === 'function') {
              try {
                covered = range.intersectsNode(chip);
              } catch {
                covered = false;
              }
            }
            if (covered) {
              if (chip.getAttribute(SELECTED_ATTR) === null) chip.setAttribute(SELECTED_ATTR, '1');
            } else if (chip.getAttribute(SELECTED_ATTR) !== null) {
              chip.removeAttribute(SELECTED_ATTR);
            }
          }
        };
        const onSelectionChange = () => {
          if (selectionTimer !== 0) return;
          selectionTimer = setTimeout(() => {
            selectionTimer = 0;
            markSelection();
          }, 40);
        };

        /** Remember the composer the user last worked in, for page-wide drops. */
        const onPointerDown = (event) => {          const target = event.target;
          if (!target || typeof target.closest !== 'function') return;
          const card = target.closest(`[${CARD_ATTR}]`);
          if (card === null) return;
          lastCard = card;
          /* Clicking into a composer that already shows our chips (restored
             draft, session switched back) arms the same watch as a paste. */
          if (card.querySelector(`[${CHIP_ATTR}="${SOURCE}"]`) !== null) {
            ensureObserved(card);
            scheduleReconcile(card);
          }
        };

        const offHooks = ctx.effect(() => {
          document.addEventListener('paste', onPaste, true);
          document.addEventListener('drop', onDrop, true);
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('pointerover', onPointerOver, true);
          document.addEventListener('pointerout', onPointerOut, true);
          document.addEventListener('copy', onCopy, true);
          document.addEventListener('keydown', onKeyDown, true);
          document.addEventListener('selectionchange', onSelectionChange);
          window.addEventListener('scroll', hidePreview, true);
          window.addEventListener('resize', hidePreview);
          return () => {
            document.removeEventListener('paste', onPaste, true);
            document.removeEventListener('drop', onDrop, true);
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('pointerover', onPointerOver, true);
            document.removeEventListener('pointerout', onPointerOut, true);
            document.removeEventListener('copy', onCopy, true);
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('selectionchange', onSelectionChange);
            window.removeEventListener('scroll', hidePreview, true);
            window.removeEventListener('resize', hidePreview);
            if (selectionTimer !== 0) {
              clearTimeout(selectionTimer);
              selectionTimer = 0;
            }
            for (const chip of document.querySelectorAll(`[${SELECTED_ATTR}]`)) chip.removeAttribute(SELECTED_ATTR);
            lastCard = null;
            for (const off of unsubscribes) {
              try {
                off();
              } catch {
                /* the draft store is already gone */
              }
            }
            unsubscribes.clear();
            hidePreview();
            const node = preview;
            preview = undefined;
            if (node !== undefined && node.box.isConnected) node.box.remove();
          };
        }, 'image-reference: composer hooks');
        if (typeof offHooks === 'function') instanceDisposers.push(offHooks);

        /* Drops the shipped picture cards beside the composer. */
        const offStyles = ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-plugin', 'dsh-image-reference');
          railStyle = style;
          paintRail();
          document.head.appendChild(style);
          return () => {
            if (railStyle === style) railStyle = undefined;
            style.remove();
          };
        }, 'image-reference: styles');
        if (typeof offStyles === 'function') instanceDisposers.push(offStyles);

        /* Let the next load of this module tear this instance down first. */
        const disposeInstance = () => {
          for (const off of instanceDisposers.splice(0)) {
            try {
              off();
            } catch {
              /* the fiber is already disposed */
            }
          }
          if (globalThis[INSTANCE_KEY] === disposeInstance) delete globalThis[INSTANCE_KEY];
        };
        globalThis[INSTANCE_KEY] = disposeInstance;

        /**
         * One row in Settings: the switch that owns the attachment strip.
         *
         * The preference is browser-local, so the switch writes straight to
         * storage and repaints the injected rules without a Host round trip.
         */
        const SettingsSection = () => {
          const [, bump] = React.useState(0);
          React.useEffect(() => {
            const notify = () => bump((value) => value + 1);
            railWatchers.add(notify);
            return () => railWatchers.delete(notify);
          }, []);
          const text = copy();
          return React.createElement(
            'div',
            { className: 'dsh-ir-section' },
            React.createElement('div', { className: 'dsh-ir-title' }, text.title),
            React.createElement('div', { className: 'dsh-ir-text' }, text.intro),
            React.createElement(
              'div',
              { className: 'dsh-ir-row' },
              React.createElement(
                'div',
                { className: 'dsh-ir-row-main' },
                React.createElement('div', { className: 'dsh-ir-row-label' }, text.hideRail),
                React.createElement('div', { className: 'dsh-ir-row-hint' }, text.hideRailHint),
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'dsh-ir-switch',
                  role: 'switch',
                  'aria-checked': hideRail,
                  'aria-label': text.hideRail,
                  title: hideRail ? text.on : text.off,
                  onClick: () => setHideRail(!hideRail),
                },
                React.createElement('span', { className: 'dsh-ir-knob' }),
              ),
            ),
          );
        };

        /* The plugin's own Settings section (nav row in the settings panel). */
        ctx.inject(['slots'], (scope) => {
          const slots = scope.get('slots');
          if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
          scope.effect(() => {
            const style = document.createElement('style');
            style.setAttribute('data-plugin', 'dsh-image-reference-ui');
            style.textContent = UI_STYLES;
            document.head.appendChild(style);
            return () => style.remove();
          }, 'image-reference: settings styles');
          slots.inject('settings.section', function* imageReferenceSettings() {
            yield slots.register(
              { name: 'settings.section', id: SECTION_ID, order: 60, label: () => copy().nav },
              SettingsSection,
            );
          });
        });
      },
    };
  },
});
