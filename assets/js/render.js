/*!
 * PixelPeek – render.js
 *
 * Turns the models from view.js into page elements: cards, key/value rows,
 * raw tag tables, the summary checklist, warnings and preview badges, plus
 * copy buttons, the toast and screen reader announcements.
 * Text from files is only ever set with textContent; innerHTML is used for
 * the static, trusted icons below and nothing else.
 *
 * Global: PixelPeekRender (DOM, not loaded in Node).
 */
(function (global) {
  'use strict';

  const {
    LARGE_FILE_SIZE, formatBytes, hasValue, hasExif, plural, summaryModel, cameraName
  } = global.PixelPeekView;

  /* ------------------------------------------------------------------ *
   * Icons (static, trusted markup)
   * ------------------------------------------------------------------ */
  const svg = (paths) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

  const CHEVRON_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const ICONS = {
    chevron: CHEVRON_ICON,
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
    layers: svg('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    aperture: svg('<circle cx="12" cy="12" r="9"/><path d="M14.3 3.3L9 12.5M20.6 9.5H10M18 19l-5.3-9.2M9.7 20.7L15 11.5M3.4 14.5H14M6 5l5.3 9.2"/>'),
    camera: svg('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>'),
    pin: svg('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    tag: svg('<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
    text: svg('<path d="M4 6h16M4 12h16M4 18h10"/>'),
    summary: svg('<path d="M9 11l2 2 4-4"/><rect x="4" y="4" width="16" height="16" rx="3"/>'),
    ok: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    none: svg('<path d="M6 12h12"/>'),
    warn: svg('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>'),
    high: svg('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/>'),
    medium: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>'),
    image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  };

  /* ------------------------------------------------------------------ *
   * DOM helpers
   * ------------------------------------------------------------------ */
  /** Build an element. Untrusted strings are only ever set via textContent. */
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'icon') node.innerHTML = ICONS[v] || '';
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : String(child));
    }
    return node;
  }

  const $ = (sel) => document.querySelector(sel);
  const els = {
    summaryBody: $('#summary-body'),
    warnings: $('#warnings'),
    cards: $('#cards'),
    previewBadges: $('#preview-badges'),
    toast: $('#toast'),
    live: $('#live-region'),
    privacySummary: $('#privacy-summary'),
    privacyList: $('#privacy-list'),
    privacyChecking: $('#privacy-checking'),
    privacyNote: $('#privacy-note'),
    hiddenData: $('#hidden-data'),
  };

  /* ------------------------------------------------------------------ *
   * Feedback: toast and live region
   * ------------------------------------------------------------------ */
  let toastTimer = null;
  function toast(message, tone = 'default') {
    els.toast.textContent = message;
    els.toast.dataset.tone = tone;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2200);
  }

  function announce(message) {
    els.live.textContent = '';
    requestAnimationFrame(() => {
      els.live.textContent = message;
    });
  }

  /* ------------------------------------------------------------------ *
   * Clipboard
   * ------------------------------------------------------------------ */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      /* fall through to legacy path */
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  function flashCopied(btn) {
    btn.classList.add('is-copied');
    btn.innerHTML = ICONS.check;
    clearTimeout(btn._timer);
    btn._timer = setTimeout(() => {
      btn.classList.remove('is-copied');
      btn.innerHTML = ICONS.copy;
    }, 1500);
  }

  function copyButton(label, value) {
    const btn = h('button', {
      type: 'button',
      class: 'icon-btn copy-btn',
      'aria-label': `Copy ${label}`,
      title: 'Copy value',
      icon: 'copy',
    });
    btn.addEventListener('click', async () => {
      const ok = await copyText(value);
      if (ok) {
        flashCopied(btn);
        toast(`Copied ${label}`);
        announce(`${label} copied to clipboard`);
      } else {
        toast('Copy failed – your browser blocked clipboard access', 'error');
      }
    });
    return btn;
  }

  /* ------------------------------------------------------------------ *
   * Card building blocks
   * ------------------------------------------------------------------ */
  /**
   * Which cards are open: set by app.js, from the remembered layout.
   * { isOpen(key) → boolean, toggled(key, open) } (key: 'exif' for #card-exif).
   */
  const layout = { isOpen: () => true, toggled: () => {} };
  const setLayout = (l) => Object.assign(layout, l);

  /** Open or fold a card, as its button says. */
  function setCardOpen(article, open) {
    const toggle = article.querySelector(':scope > .card-header .card-toggle');
    const body = article.querySelector(':scope > .card-body');
    if (!toggle || !body) return;
    toggle.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    article.dataset.open = String(open);
  }

  /**
   * Make a card foldable: its title becomes a button (with a chevron and
   * aria-expanded) that shows or hides everything below the header. While
   * folded, `hint` shows in place of the subtitle. A native button, so Enter
   * and Space work.
   */
  function collapsible(article, key, hint = '') {
    const header = article.querySelector(':scope > .card-header');
    const heading = header.querySelector('h3');
    let body = article.querySelector(':scope > .card-body');
    if (!body) {
      body = h('div', { class: 'card-body', id: `${article.id || `card-${key}`}-body` });
      body.append(...[...article.children].filter((c) => c !== header));
      article.append(body);
      const toggle = h('button', { type: 'button', class: 'card-toggle', 'aria-controls': body.id }, h('span', { class: 'card-title-text', text: heading.textContent }), h('span', { class: 'card-chevron', icon: 'chevron' }));
      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        setCardOpen(article, open);
        layout.toggled(key, open);
      });
      heading.replaceChildren(toggle);
      const hintEl = h('p', { class: 'card-hint' });
      header.querySelector('.card-heading').append(hintEl);
    }
    article.dataset.card = key;
    setHint(article, hint);
    setCardOpen(article, layout.isOpen(key));
    return article;
  }

  function setHint(article, hint) {
    const el = article.querySelector(':scope > .card-header .card-hint');
    if (el) el.textContent = hint || '';
  }

  /** Open or fold every card on the page. */
  function setAllCards(open) {
    for (const article of document.querySelectorAll('#results article[data-card]')) {
      setCardOpen(article, typeof open === 'function' ? open(article.dataset.card) : open);
    }
  }

  function card({ id, title, icon, subtitle, badge, wide, hint, children }) {
    const article = h(
      'article',
      { class: `card${wide ? ' card-wide' : ''}`, id, 'aria-labelledby': `${id}-title` },
      h(
        'header',
        { class: 'card-header' },
        h('span', { class: 'card-icon', icon }),
        h('div', { class: 'card-heading' }, h('h3', { id: `${id}-title`, text: title }), subtitle && h('p', { class: 'card-subtitle', text: subtitle })),
        badge && h('span', { class: `badge badge-${badge.tone || 'neutral'}` }, badge.icon && h('span', { class: 'btn-icon', icon: badge.icon }), h('span', { text: badge.text })),
      ),
      children,
    );
    return collapsible(article, id.replace(/^card-/, ''), hint);
  }


  function kvRow({ label, value, empty, swatch, mono = true }) {
    const present = hasValue(value);
    const text = present ? String(value) : empty || 'Not available';
    return h(
      'div',
      { class: 'kv-row' },
      h('dt', { text: label }),
      h(
        'dd',
        { class: present ? (mono ? 'mono' : '') : 'na' },
        swatch && h('span', { class: 'swatch', style: `background:${swatch}`, 'aria-hidden': 'true' }),
        h('span', { class: 'kv-value', text }),
      ),
      present ? copyButton(label, text) : h('span', { class: 'copy-spacer', 'aria-hidden': 'true' }),
    );
  }

  const kvList = (rows) => h('dl', { class: 'kv' }, rows.map(kvRow));

  function emptyState(title, body) {
    return h('div', { class: 'empty-state' }, h('span', { class: 'empty-icon', icon: 'info' }), h('div', {}, h('p', { class: 'empty-title', text: title }), h('p', { class: 'empty-body', text: body })));
  }

  /** A notice; `action` ({ label, onclick }) adds a button after the text. */
  function notice(tone, text, action) {
    return h(
      'div',
      { class: `notice notice-${tone}`, role: tone === 'warn' ? 'note' : null },
      h('span', { class: 'notice-icon', icon: tone === 'warn' ? 'warn' : 'info' }),
      h('div', { class: 'notice-body' }, h('p', { text }), action && h('button', { type: 'button', class: 'btn notice-action', onclick: action.onclick, text: action.label })),
    );
  }

  /* ------------------------------------------------------------------ *
   * Privacy: findings, hidden data and the Remove metadata panel
   * ------------------------------------------------------------------ */
  const { LEVEL_WORDS, NOTHING_FOUND, DISCLAIMER } = global.PixelPeekPrivacy;

  /** Findings as list items: an icon and the word for the level (never only a color), a title and a line. */
  function findingItems(findings) {
    return findings.map((f) =>
      h(
        'li',
        { class: `finding finding-${f.level}` },
        h('span', { class: 'level' }, h('span', { class: 'level-icon', icon: f.level }), h('span', { text: LEVEL_WORDS[f.level] })),
        h('div', { class: 'finding-text' }, h('p', { class: 'finding-title', text: f.title }), h('p', { class: 'finding-detail', text: f.detail })),
      ),
    );
  }

  /** The counts line: "2 High · 3 Medium · 4 Info", or that nothing personal was found. */
  function countsLine(report) {
    if (report.nothingPersonal) return `${NOTHING_FOUND}.`;
    return ['high', 'medium', 'info'].filter((l) => report.counts[l]).map((l) => `${report.counts[l]} ${LEVEL_WORDS[l]}`).join(' · ');
  }

  function renderPrivacy(report) {
    els.privacySummary.textContent = countsLine(report);
    setHint(document.querySelector('#privacy-card'), countsLine(report));
    els.privacyList.replaceChildren(...findingItems(report.findings));
    els.privacyChecking.textContent = report.checking ? 'Checking for hidden data…' : '';
    els.privacyNote.textContent = DISCLAIMER;
  }

  const sizeOf = (n) => formatBytes(n);

  /**
   * The Hidden data card: thumbnails (shown, with whether they match), extra
   * images, data after the end, unknown segments. Empty when there is none.
   * `thumbUrls` are object URLs of the thumbnails, in the same order.
   */
  function renderHidden(result, checks, thumbUrls) {
    const parts = [];
    if (result.thumbnails.length) {
      const verdicts = checks.thumbnails || [];
      parts.push(
        h('h4', { class: 'subsection-title', text: 'Embedded thumbnails' }),
        h(
          'ul',
          { class: 'thumbs' },
          result.thumbnails.map((t, i) => {
            const v = verdicts[i];
            const verdict = !v || v.same === null ? 'Could not be compared with the image' : v.same ? 'Shows the same picture as the image' : 'Shows a different picture';
            const img = h('img', { src: thumbUrls[i], alt: `${t.source} thumbnail embedded in the file`, width: 160 });
            // HEIC thumbnails, for one, show only where the browser can decode them.
            img.addEventListener('error', () => img.replaceWith(h('p', { class: 'thumb-missing', text: "This browser can't show it" })), { once: true });
            return h(
              'li',
              { class: `thumb${v && v.same === false ? ' thumb-differs' : ''}` },
              img,
              h('p', { class: 'thumb-label' }, v && v.same === false && h('span', { class: 'level-icon', icon: 'high' }), h('span', { text: `${t.source} thumbnail, ${sizeOf(t.bytes.length)}` })),
              h('p', { class: 'thumb-verdict', text: verdict }),
            );
          }),
        ),
      );
    }
    const rows = [];
    for (const m of (result.multiPicture || []).slice(1)) rows.push({ label: 'Extra image', value: `${m.type}, ${sizeOf(m.size)}`, mono: false });
    if (checks.hidden && checks.hidden.trailing) rows.push({ label: 'Data after the end', value: `${sizeOf(checks.hidden.trailing.size)}, looks like ${checks.hidden.trailing.type} (not opened)`, mono: false });
    for (const u of (checks.hidden && checks.hidden.unknown) || []) rows.push({ label: 'Unrecognized', value: `${u.name}${u.count > 1 ? ` ×${u.count}` : ''}, ${sizeOf(u.size)}`, mono: false });
    if (rows.length) parts.push(kvList(rows));
    if (!parts.length) {
      els.hiddenData.replaceChildren();
      return;
    }
    const hint = [
      result.thumbnails.length && plural(result.thumbnails.length, 'thumbnail'),
      (result.multiPicture || []).length > 1 && plural(result.multiPicture.length - 1, 'extra image'),
      checks.hidden && checks.hidden.trailing && 'data after the end',
      checks.hidden && checks.hidden.unknown.length && plural(checks.hidden.unknown.length, 'unrecognized segment'),
    ].filter(Boolean).join(' · ');
    els.hiddenData.replaceChildren(card({ id: 'card-hidden', title: 'Hidden data', icon: 'image', subtitle: 'Thumbnails, extra images and data stored out of sight', wide: true, hint, children: parts }));
  }

  /** The preset buttons and option checkboxes; `onchange()` is called on every change. */
  /** What the page does for buttons inside cards: { removeLocation() }. */
  const handlers = {};
  const setHandlers = (h2) => Object.assign(handlers, h2);

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */
  function renderSummary(file, result, model) {
    const { headline, items } = summaryModel(file, result, model);
    setHint(document.querySelector('#card-summary'), headline);

    els.summaryBody.replaceChildren(
      h('p', { class: 'summary-headline mono', text: headline }),
      h(
        'ul',
        { class: 'checklist' },
        items.map((it) =>
          h(
            'li',
            { class: `check check-${it.status}` },
            h('span', { class: 'check-icon', icon: it.status === 'ok' ? 'ok' : it.status === 'warn' ? 'warn' : 'none' }),
            h('span', { class: 'check-label', text: it.label }),
            h('span', { class: 'check-detail', text: it.detail }),
          ),
        ),
      ),
    );
  }

  function rawTagsDetails(exif) {
    return h(
      'details',
      { class: 'raw-tags' },
      h('summary', {}, h('span', { text: exif.tagCount === 1 ? 'Show the raw tag' : `Show all ${plural(exif.tagCount, 'raw tag')}` })),
      exif.groups.map((g) =>
        h(
          'div',
          { class: 'raw-group' },
          h('h4', { text: `${g.name} · ${g.tags.length}` }),
          h(
            'div',
            { class: 'table-scroll' },
            h(
              'table',
              { class: 'raw-table' },
              h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Tag' }), h('th', { scope: 'col', text: 'Value' }), h('th', { scope: 'col' }, h('span', { class: 'visually-hidden', text: 'Copy' })))),
              h(
                'tbody',
                {},
                g.tags.map((t) =>
                  h(
                    'tr',
                    {},
                    h('th', { scope: 'row' }, h('span', { class: 'tag-name', text: t.name }), h('span', { class: 'tag-id mono', text: t.id })),
                    h('td', { class: 'mono', text: t.value }),
                    h('td', { class: 'td-copy' }, copyButton(t.name, t.value)),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function renderCards(file, result, model, pixels) {
    const cards = [];

    cards.push(card({ id: 'card-basic', title: 'Basic information', icon: 'file', subtitle: 'File and image properties', hint: [result.format, model.w && model.h ? `${model.w} × ${model.h} px` : null, formatBytes(file.size)].filter(Boolean).join(' · '), children: kvList(model.basic) }));

    const extraChildren = [kvList(model.additional)];
    if (model.analysis) {
      extraChildren.push(
        h('div', { class: 'subsection' }, h('h4', { class: 'subsection-title', text: 'Pixel analysis' }), h('p', { class: 'subsection-note', text: pixels ? `Computed with the Canvas API from ${pixels.wholeImage ? 'every pixel' : `a ${pixels.sampleSize} sample`}${result.animation ? ' of the first frame' : ''}.` : 'Checking the pixels…' })),
        kvList(model.analysis),
      );
    }
    cards.push(card({ id: 'card-encoding', title: 'File type & encoding', icon: 'layers', subtitle: 'Read directly from the file headers', hint: [result.colorDepth, plural(model.additional.length, 'property', 'properties')].filter(Boolean).join(' · '), children: extraChildren }));

    // EXIF
    let exifChildren;
    if (result.exif) {
      const rows = model.exifVisible.slice();
      if (!model.hasCamera) {
        rows.unshift(
          { label: 'Camera manufacturer', value: null, empty: 'Not recorded' },
          { label: 'Camera model', value: null, empty: 'Not recorded' },
          { label: 'Lens model', value: null, empty: 'Not recorded' },
        );
      }
      if (!result.gps) rows.push({ label: 'GPS coordinates', value: null, empty: 'Not present' });
      exifChildren = [kvList(rows)];
      if (result.exif.tagCount) exifChildren.push(rawTagsDetails(result.exif));
    } else {
      exifChildren = [
        emptyState(
          'No EXIF metadata found',
          'Camera, exposure, capture date and GPS details are unavailable for this file. Many apps, social networks, messaging services and editors strip EXIF data on export or upload, and screenshots or generated graphics usually never had any.',
        ),
      ];
    }
    cards.push(
      card({
        id: 'card-exif',
        title: result.exif && !hasExif(result) ? 'TIFF tags' : 'EXIF metadata',
        icon: 'aperture',
        subtitle: result.kind !== 'tiff' ? 'Capture and processing details' : hasExif(result) ? 'TIFF and EXIF tags' : 'No EXIF metadata in this file',
        badge: result.exif ? { tone: 'accent', text: plural(result.exif.tagCount, 'tag') } : { tone: 'neutral', text: 'Not found' },
        hint: result.exif ? `${hasExif(result) ? 'EXIF' : 'TIFF'} · ${plural(result.exif.tagCount, 'tag')}` : 'No EXIF',
        wide: true,
        children: exifChildren,
      }),
    );

    if (model.hasCamera) {
      cards.push(card({ id: 'card-camera', title: 'Camera information', icon: 'camera', subtitle: 'Device and lens', hint: cameraName(result.exif.fields.make, result.exif.fields.model) || 'Lens and serial details', children: kvList(model.camera.filter((r) => hasValue(r.value) || ['make', 'model', 'lensModel'].includes(r.key))) }));
    }

    if (model.gps) {
      cards.push(
        card({
          id: 'card-gps',
          title: 'GPS information',
          icon: 'pin',
          subtitle: 'Location embedded in the file',
          hint: result.gps.coordinates ? `GPS · ${result.gps.coordinates}` : 'GPS data, no position',
          badge: result.gps.coordinates ? { tone: 'warn', icon: 'pin', text: 'Location data' } : null,
          children: [
            result.gps.coordinates
              ? notice('warn', 'This image reveals where it was taken. Consider removing location data before sharing it publicly. Coordinates are shown here only – they are never sent anywhere.', handlers.removeLocation && { label: 'Remove location', onclick: handlers.removeLocation })
              : null,
            result.gps.coordinates && handlers.gpsMap ? handlers.gpsMap(result.gps) : null,
            kvList(model.gps),
          ],
        }),
      );
    }

    if (result.xmp) {
      cards.push(
        card({
          id: 'card-xmp',
          title: 'XMP metadata',
          icon: 'tag',
          subtitle: `Selected fields · ${formatBytes(result.xmp.size)} packet`,
          hint: `XMP · ${plural(result.xmp.fields.length, 'field')}`,
          children: result.xmp.fields.length
            ? kvList(result.xmp.fields.map((f) => ({ label: f.label, value: f.value })))
            : emptyState('No common fields recognized', 'An XMP packet is present, but it does not contain any of the common fields PixelPeek reads (creator tool, dates, title, creator, rights…).'),
        }),
      );
    }

    if (result.iptc) {
      cards.push(
        card({
          id: 'card-iptc',
          title: 'IPTC metadata',
          icon: 'tag',
          subtitle: `Common fields · ${result.iptc.charset} text`,
          hint: model.iptc.length ? `IPTC · ${plural(model.iptc.length, 'field')}` : 'IPTC · no common fields',
          children: model.iptc.length
            ? kvList(model.iptc)
            : emptyState('No common fields found', 'IPTC data is present, but it holds none of the common fields PixelPeek shows (title, caption, keywords, creator, places, date…).'),
        }),
      );
    }

    if (result.text.length) {
      cards.push(
        card({
          id: 'card-text',
          title: 'Embedded text',
          icon: 'text',
          subtitle: result.kind === 'png' ? 'PNG text chunks' : 'Comments stored in the file',
          hint: plural(result.text.length, 'entry', 'entries'),
          children: kvList(result.text.map((t) => ({ label: t.key, value: t.value }))),
        }),
      );
    }

    // Cards whose text is unchanged stay as they are, so focus and open sections survive an update.
    const old = [...els.cards.children];
    const sameCards = old.length === cards.length && old.every((c, i) => c.id === cards[i].id);
    if (!sameCards) {
      els.cards.replaceChildren(...cards);
      return;
    }
    old.forEach((c, i) => {
      if (c.textContent !== cards[i].textContent) c.replaceWith(cards[i]);
    });
  }

  function renderPreviewBadges(result, model, file) {
    const badges = [result.format, model.w && model.h ? `${model.w} × ${model.h}` : null, formatBytes(file.size)].filter(Boolean);
    els.previewBadges.replaceChildren(...badges.map((b) => h('span', { class: 'pill', text: b })));
  }

  function renderWarnings(result, file) {
    const list = result.warnings.slice();
    if (file.size > LARGE_FILE_SIZE) list.unshift(`Large file (${formatBytes(file.size)}). Everything was still processed locally.`);
    els.warnings.replaceChildren(...list.map((w) => notice('warn', w)));
    els.warnings.hidden = list.length === 0;
  }

  global.PixelPeekRender = {
    ICONS, h, toast, announce, copyText, flashCopied, copyButton, card, collapsible, setHint, setLayout, setAllCards, setCardOpen, kvRow, kvList, emptyState, notice,
    renderSummary, rawTagsDetails, renderCards, renderPreviewBadges, renderWarnings,
    setHandlers, findingItems, countsLine, renderPrivacy, renderHidden,
  };
})(window);
