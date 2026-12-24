// Injected into business.facebook.com only while you are using the extension on that tab.
// It reports what is visible and carries out single instructions from the background worker.
// It holds no profile data, reads no codes or passwords, and decides nothing itself.
(() => {
  if (globalThis.__bmav) return;

  const MARK = 'data-bmav-mark';
  const norm = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const low = (s) => norm(s).toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- visibility and names ----
  function visible(el) {
    if (!el?.isConnected || el.closest('[aria-hidden="true"],[inert]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  // Styled checkboxes and radios are often a transparent input over a drawn one.
  const shown = (el) => visible(el) || (/^(checkbox|radio)$/.test(el.type) && [el.labels?.[0], el.parentElement].some((x) => x && visible(x)));
  const textOf = (el) => norm(el?.innerText ?? el?.textContent);
  const byIds = (el, attr) => norm((el.getAttribute(attr) || '').split(/\s+/).map((id) => id && el.getRootNode().getElementById?.(id)).filter(Boolean).map(textOf).join(' '));

  const NATIVE = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]),textarea,select';
  const CUSTOM = '[role=combobox],[role=checkbox],[role=switch],[role=radio],[role=textbox][contenteditable=true],[aria-haspopup=listbox]';
  const CONTROLS = `${NATIVE},${CUSTOM}`;

  /** Text printed beside a control that has no proper label. */
  function nearby(el) {
    let node = el;
    for (let i = 0; i < 5 && node.parentElement; i++) {
      node = node.parentElement;
      const others = [...node.querySelectorAll(CONTROLS)].filter((c) => c !== el && !el.contains(c) && !c.contains(el) && shown(c));
      if (others.length || node.querySelector('button,[role=button],h1,h2,h3,[role=heading]')) return '';
      const own = textOf(el); const t = norm(textOf(node).replace(own, ''));
      if (t && t.length <= 120) return t;
      if (t) return '';
    }
    return '';
  }
  function names(el) {
    const out = [];
    const add = (source, text) => { const t = norm(text); if (t && !out.some((o) => o.text === t)) out.push({ source, text: t }); };
    add('aria-labelledby', byIds(el, 'aria-labelledby'));
    add('aria-label', el.getAttribute('aria-label'));
    for (const l of el.labels || []) add('label', labelText(l, el));
    const wrap = el.closest('label');
    if (wrap && !el.labels?.length) add('label', labelText(wrap, el));
    add('placeholder', el.getAttribute('placeholder') || el.getAttribute('aria-placeholder'));
    add('title', el.getAttribute('title'));
    if (!out.some((o) => /label/.test(o.source))) add('nearby', nearby(el));
    add('name', (el.getAttribute('name') || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.[\]-]+/g, ' '));
    add('name', /^[a-z][a-z0-9_-]{2,40}$/i.test(el.id) && !/\d{3,}|^(js_|:r)/.test(el.id) ? el.id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ') : '');
    return out;
  }
  function labelText(label, control) {
    if (!label.contains(control)) return textOf(label);
    const copy = label.cloneNode(true);
    copy.querySelectorAll('select,textarea,input,[role=combobox],[role=listbox]').forEach((n) => n.remove());
    return norm(copy.textContent);
  }
  function group(el) {
    const g = el.closest('fieldset,[role=group],[role=radiogroup]');
    if (!g) return '';
    return norm(g.getAttribute('aria-label')) || byIds(g, 'aria-labelledby') || textOf(g.querySelector(':scope > legend'));
  }

  // ---- references: survive re-renders by remembering what the element looked like ----
  const refs = new Map(); const ids = new WeakMap(); let next = 1;
  function refFor(el, kind, label) {
    let id = ids.get(el);
    if (!id) { id = `r${next++}`; ids.set(el, id); }
    refs.set(id, { el, kind, label });
    return id;
  }
  function resolve(ref) {
    const r = refs.get(ref);
    if (!r) return null;
    if (r.el.isConnected) return r.el;
    const pool = r.kind === 'button' ? buttons(scope().root) : r.kind === 'option' ? [...document.querySelectorAll('[role=radio],input[type=radio]')] : controls(scope().root);
    const same = pool.filter((el) => (r.kind === 'button' ? buttonText(el) : r.kind === 'option' ? optionText(el) : names(el)[0]?.text) === r.label);
    if (same.length !== 1) return null;
    ids.set(same[0], ref); r.el = same[0];
    return r.el;
  }

  // ---- what is on the page ----
  function scope() {
    const open = [...document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true]')]
      .filter((d) => visible(d) && (d.querySelector(CONTROLS) || d.querySelector('button,[role=button]')));
    const top = open.filter((d) => !open.some((o) => o !== d && d.contains(o))).pop();
    return { root: top || document.body, dialog: top || null };
  }
  const controls = (root) => [...root.querySelectorAll(CONTROLS)].filter((el) => {
    if (el.closest('[role=listbox],[role=menu],[role=search]') || /^(search)$/.test(el.type) || el.getAttribute('role') === 'searchbox') return false;
    if (el.matches('[aria-haspopup=listbox]:not([role=combobox])') && el.querySelector('[role=combobox]')) return false;
    if (!el.matches(NATIVE) && el.parentElement?.closest('[role=combobox]')) return false;
    if (el.matches('input') && el.parentElement?.closest('[role=combobox],[role=checkbox],[role=radio],[role=switch]')) return false;
    return el.type === 'file' || shown(el);
  });
  const buttons = (root) => [...root.querySelectorAll('button,[role=button],input[type=submit],input[type=button],a[role=button]')].filter((b) => visible(b) && !b.matches('[aria-haspopup=listbox],[role=combobox]') && buttonText(b));
  const buttonText = (b) => norm(b.getAttribute('aria-label') || (b.matches('input') ? b.value : textOf(b))).slice(0, 90);
  const isDisabled = (el) => !!el.disabled || el.getAttribute('aria-disabled') === 'true' || !!el.closest('fieldset[disabled]');
  /** An option's own title: its first line, without the description under it. */
  const optionText = (el) => {
    const src = byIds(el, 'aria-labelledby') || norm(el.getAttribute('aria-label'));
    if (src) return src;
    const box = el.labels?.[0] || el.closest('label') || (el.matches('input') ? el.parentElement : el);
    return norm((box?.innerText || box?.textContent || el.value || '').trim().split('\n')[0]);
  };

  const SECRET = /pass(word|code)|one[- ]?time|\botp\b|(verification|confirmation|security|login) code|\bcvv\b/i;
  function describe(el) {
    const labels = names(el);
    const g = group(el);
    if (g) labels.push({ source: 'legend', text: g });
    const label = labels.find((l) => l.source !== 'name' && l.source !== 'legend')?.text || g || labels[0]?.text || '';
    const all = labels.map((l) => l.text).join(' | ');
    const role = el.getAttribute('role');
    const kind = el.matches('select') ? 'select' : el.type === 'checkbox' || role === 'checkbox' || role === 'switch' ? 'checkbox'
      : role === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox' ? 'combobox' : 'text';
    const f = {
      kind, label, labels, type: el.matches('input') ? el.type : '', placeholder: norm(el.getAttribute('placeholder')), autocomplete: el.getAttribute('autocomplete') || '',
      hint: byIds(el, 'aria-describedby').slice(0, 300), required: el.required === true || el.getAttribute('aria-required') === 'true' || /\*\s*$|\(required\)/i.test(label),
      optional: /\boptional\b/i.test(all), disabled: isDisabled(el) || el.readOnly === true, invalid: el.getAttribute('aria-invalid') === 'true',
    };
    if (kind === 'checkbox') { f.checked = el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true'; f.value = ''; }
    else if (kind === 'select') {
      f.options = [...el.options].slice(0, 400).map((o) => ({ label: norm(o.label || o.text), value: o.value }));
      const o = el.selectedOptions[0]; f.value = o && o.value !== '' ? norm(o.label || o.text) : '';
    } else if (kind === 'combobox') {
      f.typeable = el.matches('input') || !!el.querySelector('input');
      let v = el.matches('input') ? el.value : el.querySelector('input')?.value || textOf(el);
      if (low(v) === low(label) || low(v) === low(el.getAttribute('aria-placeholder'))) v = '';
      if (!el.matches('input') && v.toLowerCase().startsWith(label.toLowerCase())) v = norm(v.slice(label.length));
      f.value = norm(v);
    } else f.value = el.type === 'password' || SECRET.test(all) || el.autocomplete === 'one-time-code' ? '' : norm(el.isContentEditable ? textOf(el) : el.value);
    f.ref = refFor(el, kind, labels[0]?.text || '');
    return f;
  }

  function fields(root) {
    const out = []; const radios = new Map();
    for (const el of controls(root)) {
      if (el.type === 'file') continue;
      if (el.type === 'radio' || el.getAttribute('role') === 'radio') {
        const box = el.closest('[role=radiogroup],fieldset') || (el.name ? `${el.form ? 'f' : ''}${el.name}` : el.parentElement?.parentElement);
        if (!radios.has(box)) { const entry = { slot: out.length, els: [] }; radios.set(box, entry); out.push(null); }
        radios.get(box).els.push(el);
      } else out.push(describe(el));
    }
    for (const { slot, els } of radios.values()) {
      const options = els.map((el) => ({ ref: refFor(el, 'option', optionText(el)), label: optionText(el), value: el.value || '', checked: el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true' }));
      const g = group(els[0]);
      const near = g || norm(textOf(scope().dialog?.querySelector('h1,h2,h3,[role=heading]')));
      const chosen = options.find((o) => o.checked);
      out[slot] = { ref: options[0].ref, kind: 'radio', label: near || 'Choose one', labels: near ? [{ source: 'legend', text: near }] : [], type: 'radio', options, value: chosen?.label || '',
        required: els.some((e) => e.required) || els[0].closest('[role=radiogroup]')?.getAttribute('aria-required') === 'true', optional: /optional/i.test(near), disabled: els.every(isDisabled) };
    }
    return out.slice(0, 80);
  }

  const lines = (el, max = 60) => (el?.innerText || '').split('\n').map(norm).filter(Boolean).slice(0, max);

  /** Lines of the "Business verification" card, so unrelated text is not mistaken for a status. */
  function verificationLines() {
    const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,[role=heading],span,div')].filter((e) => {
      if (e.childElementCount > 1) return false;
      const t = low(e.textContent);
      return t.length < 60 && /^(business|portfolio) verification( status)?$|^verification status$/.test(t) && visible(e) && !e.closest('nav,[role=navigation],a,[role=link]');
    });
    const h = heads.find((e) => e.closest('h1,h2,h3,h4,h5,[role=heading]')) || heads[0];
    if (!h) return [];
    let box = h;
    for (let i = 0; i < 7 && box.parentElement && box.parentElement !== document.body; i++) {
      const up = box.parentElement;
      const other = [...up.querySelectorAll('h1,h2,h3,[role=heading]')].filter((x) => !x.contains(h) && !h.contains(x) && !box.contains(x) && /two-factor|add another|login alerts|domain|authentication|backup/i.test(textOf(x)));
      if (other.length || (up.innerText || '').length > 1800) break;
      box = up;
    }
    return lines(box, 40).filter((t) => t !== norm(textOf(h)));
  }

  function challenge(root) {
    const frame = [...document.querySelectorAll('iframe')].find((f) => visible(f) && f.getBoundingClientRect().height > 40 && /recaptcha|hcaptcha|arkose|funcaptcha|captcha|turnstile/i.test(`${f.src} ${f.title} ${f.name}`) && !/size=invisible/.test(f.src));
    if (frame) return { type: 'captcha', evidence: norm(frame.title) || 'CAPTCHA frame' };
    const text = low(root.innerText).slice(0, 8000);
    const inputs = controls(root).filter((e) => e.matches('input'));
    const pass = inputs.find((e) => e.type === 'password');
    if (pass) return { type: 'login', evidence: 'Password field' };
    const cap = inputs.find((e) => names(e).some((n) => /captcha|characters (you see|shown|in the)|text in the (image|picture)/i.test(n.text)));
    if (cap || (/enter the (characters|text|letters) (you see|shown|in)|i'?m not a robot|confirm (that )?you'?re (a )?human/.test(text) && text.length < 3000)) return { type: 'captcha', evidence: 'Security check on the page' };
    const code = inputs.find((e) => e.autocomplete === 'one-time-code' || names(e).some((n) => /one[- ]?time|\botp\b|(verification|confirmation|security|login|authentication|\d-digit) code|^(enter )?(the |your )?code$|enter (the |your )?(\d-digit )?code/i.test(n.text)));
    if (code) return { type: 'otp', evidence: names(code)[0]?.text || 'Code field' };
    const boxes = inputs.filter((e) => e.maxLength === 1);
    if (boxes.length >= 4 && /\bcode\b/.test(text)) return { type: 'otp', evidence: 'Code boxes' };
    if (/^\/(login|checkpoint|two_step|business\/loginpage)/.test(location.pathname) || (/two-factor authentication (is )?required|confirm your identity|log ?in to (facebook|meta|continue)/.test(text) && text.length < 2500)) return { type: 'login', evidence: document.title };
    return null;
  }

  function portfolio() {
    const q = new URL(location.href).searchParams;
    const id = q.get('business_id') || q.get('global_scope_id') || (document.querySelector('a[href*="business_id="]')?.href.match(/business_id=(\d+)/) || [])[1] || '';
    let name = ''; let source = '';
    const take = (t, s) => { const v = norm(String(t).split('\n')[0]).slice(0, 100); if (!name && v) { name = v; source = s; } };
    for (const el of document.querySelectorAll('[aria-label],[data-testid]')) {
      const l = el.getAttribute('aria-label') || '';
      const m = l.match(/^(?:selected |current |switch |change )?(?:business )?(?:portfolio|account)(?: selector| switcher)?[:,\-\s]+(.+)$/i);
      if (m && visible(el)) { take(m[1], 'account switcher'); break; }
      if (/(portfolio|business account|scope) (selector|switcher|menu)|switch (business )?(portfolio|account)/i.test(l) && visible(el)) { take(el.innerText, 'account switcher'); if (name) break; }
    }
    if (!name) {
      // Otherwise: a pop-up button in the top-left corner, where Meta shows the current portfolio.
      const b = [...document.querySelectorAll('[role=button][aria-haspopup],button[aria-haspopup],[role=combobox]')].find((e) => { const r = e.getBoundingClientRect(); return visible(e) && r.left < 420 && r.top < 200 && r.width > 90; });
      if (b) take(b.innerText, 'top-left menu');
    }
    return { id: /^\d{5,}$/.test(id) ? id : '', name, source };
  }

  /** Portfolios named by links on the page (Business settings links carry business_id). Read only. */
  function portfolioOptions() {
    const out = new Map();
    for (const a of document.querySelectorAll('a[href*="business_id="]')) {
      if (!visible(a)) continue;
      const id = (a.href.match(/business_id=(\d{5,})/) || [])[1];
      const name = norm(String(a.innerText || a.getAttribute('aria-label') || '').split('\n')[0]).slice(0, 100);
      if (id && name && !out.has(id)) out.set(id, name);
    }
    return [...out].slice(0, 30).map(([id, name]) => ({ id, name }));
  }

  /** Business cards on the page: each business link with the text of the row or card around it. Read only. */
  function bmCards() {
    const idOf = (a) => (a.href.match(/business_id=(\d{5,})/) || [])[1] || '';
    const distinct = (el) => new Set([...el.querySelectorAll('a[href*="business_id="]')].map(idOf).filter(Boolean)).size;
    const out = new Map();
    for (const a of document.querySelectorAll('a[href*="business_id="]')) {
      if (!visible(a)) continue;
      const id = idOf(a);
      if (!id || out.has(id)) continue;
      const name = norm(String(a.innerText || a.getAttribute('aria-label') || '').split('\n')[0]).slice(0, 100);
      let box = a;
      for (let up = a.parentElement, n = 0; up && up !== document.body && n < 8 && distinct(up) <= 1; up = up.parentElement, n++) box = up;
      out.set(id, { id, name, text: norm(box.innerText || '').slice(0, 400) });
    }
    return [...out.values()].slice(0, 40);
  }

  function errorsIn(root) {
    const out = [...root.querySelectorAll('[role=alert],[aria-live=assertive]')].filter(visible).map(textOf);
    for (const el of root.querySelectorAll('[aria-invalid=true]')) { const t = byIds(el, 'aria-errormessage') || byIds(el, 'aria-describedby'); if (t) out.push(`${names(el)[0]?.text || 'Field'}: ${t}`); }
    return [...new Set(out.filter((t) => t && t.length < 300))].slice(0, 6);
  }

  function scan() {
    if (innerWidth < 50 || innerHeight < 50) return null;       // tracking and helper frames
    const { root, dialog } = scope();
    const title = dialog ? norm(dialog.getAttribute('aria-label')) || byIds(dialog, 'aria-labelledby') || textOf(dialog.querySelector('h1,h2,h3,[role=heading]')) : '';
    const link = [...document.querySelectorAll('a,[role=link],[role=tab],[role=treeitem],[role=menuitem],[role=button]')].find((e) => /^security cent(er|re)$/i.test(textOf(e) || norm(e.getAttribute('aria-label'))) && visible(e));
    const check = challenge(root);
    const heads = [...root.querySelectorAll('h1,h2,h3,[role=heading]')].filter(visible).map(textOf).filter(Boolean).slice(0, 12);
    return {
      url: location.origin + location.pathname, path: location.pathname, top: window === window.top, lang: document.documentElement.lang || '',
      ready: document.readyState === 'complete' && (document.body?.innerText || '').trim().length > 40,
      portfolio: portfolio(), portfolioOptions: portfolioOptions(), bmCards: bmCards(), dialogTitle: title, headings: heads,
      onSecurityCenter: /\/security(_center)?\b/.test(location.pathname) || [...document.querySelectorAll('h1,h2,[role=heading]')].some((h) => visible(h) && /^security cent(er|re)$/i.test(textOf(h))),
      securityLink: link ? { ref: refFor(link, 'link', textOf(link)), text: textOf(link) || norm(link.getAttribute('aria-label')) } : null,
      verification: verificationLines(), dialogLines: dialog ? lines(dialog) : [],
      challenge: check, fields: check ? [] : fields(root),       // on a login, code or CAPTCHA page no field is read at all
      files: controls(root).filter((e) => e.type === 'file').map((e) => ({ ref: refFor(e, 'file', ''), label: names(e).find((n) => !['name', 'nearby'].includes(n.source))?.text || title || 'Upload document', accept: e.accept || '', multiple: e.multiple, disabled: isDisabled(e) })),
      buttons: buttons(root).slice(0, 80).map((b) => ({ ref: refFor(b, 'button', buttonText(b)), text: buttonText(b), disabled: isDisabled(b) })),
      errors: errorsIn(root), text: norm(root.innerText).slice(0, 6000),
    };
  }

  // ---- acting on the page ----
  function press(el) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerId: 1, isPrimary: true, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
    el.focus?.({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerId: 1, isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
  }
  /** Sets a value the way a framework such as React notices. */
  function setNative(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  }
  async function setText(el, value) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.focus({ preventScroll: true });
    if (el.isContentEditable) { getSelection().selectAllChildren(el); document.execCommand('insertText', false, value); } else {
      setNative(el, value);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: value }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.blur();
    await sleep(60);
    const now = el.isConnected ? (el.isContentEditable ? textOf(el) : el.value) : value;
    const flat = (s) => low(s).replace(/[\s()-]/g, '');
    if (flat(now) !== flat(value)) throw new Error(now ? 'the page changed the value' : 'the page did not keep the value');
  }
  const flatOpt = (s) => low(s).replace(/&/g, 'and').replace(/\([^)]*\)/g, '').replace(/[^\p{L}\p{N}+]/gu, '');
  function findOption(els, candidates) {
    const want = candidates.map(low); const label = (e) => norm(e.getAttribute('aria-label') || (e.innerText || e.textContent || '').trim().split('\n')[0]);
    return els.find((e) => want.includes(low(label(e)))) || els.find((e) => want.some((w) => w.length > 2 && flatOpt(w) === flatOpt(label(e)))) || null;
  }
  async function chooseCustom(el, candidates, typeable) {
    const input = el.matches('input') ? el : el.querySelector('input');
    const listFor = () => { const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || input?.getAttribute('aria-controls'); return id && document.getElementById(id); };
    const options = () => [...(listFor() || document).querySelectorAll('[role=option],[role=menuitemradio],[role=menuitem]')].filter(visible);
    const settle = async (ms) => { const end = Date.now() + ms; let o = []; while (Date.now() < end) { o = options(); if (o.length) return o; await sleep(80); } return o; };
    press(el);
    let hit = findOption(await settle(2000), candidates);
    if (!hit && typeable && input) {
      setNative(input, candidates[0]);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: candidates[0], inputType: 'insertText' }));
      for (let i = 0; i < 20 && !hit; i++) { await sleep(120); hit = findOption(options(), candidates); }
    }
    if (!hit) {
      (input || el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      if (options().length) press(el);
      throw new Error('its list has no matching option');
    }
    press(hit);
    await sleep(150);
  }
  async function doFill(op) {
    const el = resolve(op.type === 'radio' ? op.option : op.ref);
    if (!el) throw new Error('the field is no longer on the page');
    if (isDisabled(el)) throw new Error('the field is locked');
    if (op.type === 'text' || op.type === 'date') return setText(el, op.value);
    if (op.type === 'select') { setNative(el, op.value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60); if (el.isConnected && el.value !== op.value) throw new Error('the list did not keep the choice'); return; }
    if (op.type === 'combobox') return chooseCustom(el, op.candidates, op.typeable);
    if (op.type === 'radio' || op.type === 'check') {
      const on = () => (el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true');
      const want = op.type === 'radio' ? true : op.checked;
      if (on() !== want) { press(el); await sleep(80); }
      if (el.isConnected && on() !== want) throw new Error('the choice did not register');
      return;
    }
    throw new Error(`unknown instruction ${op.type}`);
  }
  async function fill(ops) {
    const out = [];
    for (const op of ops) { try { await doFill(op); out.push({ ref: op.ref, ok: true }); } catch (e) { out.push({ ref: op.ref, ok: false, error: e.message }); } }
    return out;
  }
  /** Presses a button or link, only if it still says what the caller expects and is enabled. */
  function click(ref, expected) {
    const el = resolve(ref);
    if (!el || !visible(el) || isDisabled(el)) return false;
    const now = refs.get(ref)?.kind === 'button' ? buttonText(el) : textOf(el) || norm(el.getAttribute('aria-label'));
    if (norm(now) !== norm(expected)) return false;
    press(el);
    return true;
  }
  /** Puts one of your original files into an upload field. */
  function attach(ref, { name, type, base64 }) {
    const el = resolve(ref) || document.querySelector('input[type=file]');
    if (!el || isDisabled(el)) return { ok: false, error: 'The upload field is no longer on the page.' };
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    el.files = dt.files;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: el.files.length === 1 || !el.isConnected };
  }

  // ---- highlights and banner ----
  const COLORS = { ok: '#1f8a5b', kept: '#6b7785', conflict: '#c2321f', missing: '#b86a00', manual: '#b86a00', forbidden: '#6b7785' };
  let style;
  function mark(items) {
    unmark();
    style ||= Object.assign(document.createElement('style'), { textContent: Object.entries(COLORS).map(([k, c]) => `[${MARK}="${k}"]{outline:2px solid ${c}!important;outline-offset:2px!important;border-radius:4px}`).join('') });
    document.head.append(style);
    for (const { ref, status } of items) {
      let el = resolve(ref);
      if (!el) continue;
      if (/^(radio|checkbox)$/.test(el.type) || el.getAttribute('role') === 'radio') el = (el.type === 'checkbox' ? el.closest('label') : el.closest('fieldset,[role=radiogroup]')) || el.parentElement;
      el.setAttribute(MARK, status);
    }
  }
  function unmark() { document.querySelectorAll(`[${MARK}]`).forEach((e) => e.removeAttribute(MARK)); }

  let host; let bannerRoot;
  function banner(info) {
    if (window !== window.top) return;
    if (!info) { host?.remove(); host = null; return; }
    if (!host) {
      host = document.createElement('div'); host.setAttribute('data-bmav-banner', '');
      host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483646';
      bannerRoot = host.attachShadow({ mode: 'closed' });   // closed: the page cannot read or press it
      document.documentElement.append(host);
    }
    const box = document.createElement('div'); const st = document.createElement('style');
    st.textContent = `:host{all:initial}.b{font:13px/1.45 system-ui,"Segoe UI",sans-serif;color:#eef2f4;background:#17242c;border-left:4px solid ${info.tone === 'wait' ? '#e0a030' : '#3fa3b5'};border-radius:6px;padding:12px 14px;max-width:300px;box-shadow:0 6px 24px rgba(0,0,0,.28)}.s{color:#a9b8c0;font-size:12px}.t{margin:2px 0 0;font-weight:600}button{margin-top:10px;font:600 12.5px system-ui,sans-serif;color:#17242c;background:#eef2f4;border:0;border-radius:4px;padding:6px 12px;cursor:pointer}button:hover{background:#fff}button:focus-visible{outline:2px solid #e0a030;outline-offset:2px}`;
    box.className = 'b'; box.setAttribute('role', 'status');
    const s = Object.assign(document.createElement('div'), { className: 's', textContent: `BM AutoVerify: ${info.step}` });
    const t = Object.assign(document.createElement('p'), { className: 't', textContent: info.text });
    box.append(s, t);
    if (info.tone === 'wait') {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Open dashboard' });
      b.addEventListener('click', (e) => { if (e.isTrusted) send({ type: 'open' }); });
      box.append(b);
    }
    bannerRoot.replaceChildren(st, box);
  }

  // ---- tell the background worker when the page changes, only while automation is running ----
  let active = false; let timer = 0; let beat = 0;
  const send = (m) => { try { chrome.runtime.sendMessage({ from: 'content', ...m }).catch(() => {}); } catch { stopWatching(); } };
  const changed = () => { if (active && !timer) timer = setTimeout(() => { timer = 0; if (active) send({ type: 'page' }); }, 700); };
  const observer = new MutationObserver((ms) => { if (ms.some((m) => !host?.contains(m.target) && m.attributeName !== MARK)) changed(); });
  function setActive(on) {
    if (on === active) return;
    active = on;
    if (on) { observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'aria-invalid', 'aria-hidden', 'hidden'] }); beat = setInterval(() => send({ type: 'page' }), 2500); } else stopWatching();
  }
  function stopWatching() { active = false; observer.disconnect(); clearInterval(beat); clearTimeout(timer); timer = 0; }
  function release() { stopWatching(); unmark(); style?.remove(); banner(null); }

  globalThis.__bmav = { scan, fill, click, attach, mark, banner, setActive, release };
})();
