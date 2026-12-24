// Small DOM helpers shared by every view. Text is always set as text, never as HTML.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (['value', 'checked', 'disabled', 'selected', 'indeterminate', 'htmlFor'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
/** Replaces an element's content, skipping empty entries. */
export const put = (el, ...kids) => el.replaceChildren(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
let uid = 0;
export const nextId = (p = 'f') => `${p}${++uid}`;
export const button = (label, onclick, kind = '', props = {}) => h('button', { type: 'button', class: `btn ${kind}`, onclick, ...props }, label);

/** Runs an async action from a button: disables it meanwhile and shows any error. */
export function busy(label, fn, kind = '', props = {}) {
  const b = button(label, async () => {
    if (b.disabled) return;
    b.disabled = true; b.setAttribute('aria-busy', 'true');
    try { await fn(b); } catch (e) { if (e?.name !== 'AbortError') fail(e); } finally { b.disabled = false; b.removeAttribute('aria-busy'); }
  }, kind, props);
  return b;
}

export function field(label, control, { hint, error, required, wide } = {}) {
  const id = control.id || (control.id = nextId());
  const notes = [];
  if (hint) notes.push(h('p', { class: 'hint', id: `${id}-h` }, hint));
  const err = h('p', { class: 'field-error', id: `${id}-e` }, error || '');
  control.setAttribute('aria-describedby', `${id}-e${hint ? ` ${id}-h` : ''}`);
  if (required) control.setAttribute('aria-required', 'true');
  return h('div', { class: `field${wide ? ' wide' : ''}` }, h('label', { for: id }, label, required ? h('span', { class: 'req' }, ' (required)') : null), control, err, ...notes);
}
export const select = (options, value, props = {}) => h('select', props, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));

// ---- dialogs ----
/** Opens a modal. Resolves with the pressed action's value, or null if closed. */
export function dialog({ title, body, actions, wide }) {
  return new Promise((resolve) => {
    const d = h('dialog', { class: wide ? 'wide' : '', 'aria-labelledby': 'dlg-title' });
    // Resolves directly: browsers delay the close event while the tab is hidden.
    const finish = (value) => { if (d.open) d.close(); d.remove(); resolve(value); };   // close() also puts focus back
    const buttons = actions.map((a) => {
      const b = button(a.label, async () => { if (a.check && !(await a.check())) return; finish(a.value); }, a.kind || '');
      if (a.gate) { b.disabled = true; a.gate((on) => { b.disabled = !on; }); }
      return b;
    });
    d.append(h('h2', { id: 'dlg-title', tabindex: wide ? -1 : null }, title), h('div', { class: 'dlg-body' }, body), h('div', { class: 'row end' }, buttons));
    d.addEventListener('close', () => finish(null));
    document.body.append(d);
    d.showModal();
    if (wide) { d.querySelector('h2').focus(); d.scrollTop = 0; }        // long content is read from the top
  });
}
export const confirm = (title, text, action, { danger } = {}) => dialog({
  title, body: [].concat(text).map((t) => (typeof t === 'string' ? h('p', {}, t) : t)),
  actions: [{ label: 'Cancel', value: false }, { label: action, value: true, kind: danger ? 'danger' : 'primary' }],
}).then((r) => r === true);

// ---- short messages ----
let toastTimer;
export function toast(text, kind = 'info') {
  let box = document.getElementById('toast');
  if (!box) { box = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  box.className = `show ${kind}`; box.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; }, kind === 'error' ? 9000 : 3500);
}
export const fail = (e) => { console.warn(e); toast(e?.message || String(e), 'error'); };

export async function command(cmd, args = {}) {
  const r = await chrome.runtime.sendMessage({ cmd, ...args });
  if (!r) throw new Error('The extension did not respond. Close and reopen this window.');
  if (!r.ok) throw Object.assign(new Error(r.error), { issues: r.issues });
  return r.data;
}

export async function copy(text, what = 'Copied') { await navigator.clipboard.writeText(text); toast(what); }
export function download(name, data, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const sameDay = (a, b) => a.toDateString() === b.toDateString();
export function when(t) {
  const d = new Date(t); const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return sameDay(d, new Date()) ? time : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${time}`;
}
export const fileSize = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

const LEVEL = { error: 'Error', warning: 'Check', info: 'Note' };
export const issueList = (issues, onpick) => h('ul', { class: 'issues' }, issues.map((i) => h('li', { class: i.level }, h('span', { class: 'tag' }, LEVEL[i.level] || 'Check'),
  onpick && i.field ? h('button', { type: 'button', class: 'link', onclick: () => onpick(i.field) }, i.message) : h('span', {}, i.message))));
