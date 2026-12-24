import { busy, button, command, confirm, dialog, download, fail, h, issueList, put, select, when } from './dom.js';
import { getProfile, listProfiles, syntheticRegistry, validateProfile } from '../business-manager.js';
import { loadAddressBook } from '../address-generator.js';
import { DOC_TYPES } from '../lib/field-extractor.js';
import { listDocuments } from '../document-manager.js';
import { getLog, getPortfolios, getSettings, getWorkflow } from '../lib/state.js';
import { STEP_LABEL, STEPS } from '../verification-workflow.js';

const CONTINUE = { portfolio: 'This is the right portfolio', captcha: 'I have completed it', otp: 'I have completed it', login: 'I have completed it', documents: 'Documents are attached', consistency: 'Continue anyway', 'use-case': 'I have chosen' };
const active = (s) => !!s && ['running', 'waiting', 'paused'].includes(s.status);

export async function dashboard(ctx) {
  const profiles = await listProfiles();
  if (!profiles.some((p) => p.id === ctx.profileId) && ctx.profileId !== (profiles[0]?.id || '')) await ctx.setProfile(profiles[0]?.id);
  const controls = h('div', { class: 'row' }); const now = h('div', { 'aria-live': 'polite' }); const steps = h('ol', { class: 'steps' }); const log = h('ul', { class: `log${ctx.inTab ? ' long' : ''}` });
  const picker = h('div', { class: 'grow' });
  let wf = await getWorkflow(); let seen = '';

  async function start() {
    const p = await getProfile(ctx.profileId);
    if (!p) { ctx.go('profiles', { create: true }); return; }
    const issues = validateProfile(p, { book: await loadAddressBook(), syntheticRegistry: await syntheticRegistry() });
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length) {
      const go = await dialog({ title: 'Fix the business profile first', body: [h('p', {}, `${p.legalName} is not ready to submit.`), issueList(errors)], actions: [{ label: 'Close', value: null }, { label: 'Edit profile', value: true, kind: 'primary' }] });
      if (go) ctx.go('profiles', { edit: p.id });
      return;
    }
    const warn = issues.filter((i) => i.level === 'warning');
    const ok = await confirm('Start verification?', [
      `This opens Meta Business settings and fills the verification form for ${p.legalName}.`,
      'It pauses for logins, codes and CAPTCHA, and submits only after you approve the final review.',
      ...(warn.length ? [h('h3', {}, 'Worth checking first'), issueList(warn)] : []),
    ], 'Start Automation');
    if (ok) await command('wf:start', { profileId: p.id });
  }
  const stop = async () => { if (await confirm('Stop automation?', 'The Meta page stays as it is. The next start begins from step 1.', 'Stop Automation', { danger: true })) await command('wf:stop'); };

  function drawControls() {
    const s = wf?.status; const on = active(wf);
    put(controls, 
      s === 'paused' ? busy('Resume Automation', () => command('wf:resume'), 'primary') : busy('Start Automation', start, 'primary', { disabled: on }),
      busy('Pause Automation', () => command('wf:pause'), '', { disabled: !['running', 'waiting'].includes(s) }),
      busy('Stop Automation', stop, on ? 'danger' : '', { disabled: !on }));
    const sel = select(profiles.length ? profiles.map((p) => [p.id, p.legalName]) : [['', 'No profiles yet']], on ? wf.profileId : ctx.profileId, { 'aria-label': 'Business profile', disabled: on || !profiles.length, onchange: () => ctx.setProfile(sel.value).then(() => { seen = ''; draw(); }).catch(fail) });
    put(picker, sel);
  }

  /** Portfolios on the open Meta page. The user picks one; the workflow then only works on that one. */
  async function portfolioSection() {
    const { list, readAt } = await getPortfolios(); const { selectedPortfolio: sel } = await getSettings();
    const rows = list.map((p) => h('li', {}, h('div', { class: 'row between' }, h('span', {}, `${p.name} (ID ${p.id})`),
      sel?.id === p.id ? h('span', { class: 'tag good' }, 'Selected') : busy('Use this portfolio', async () => { await command('portfolio:select', p); await drawNow(); }, 'small'))));
    return h('div', { class: 'section' }, h('h2', {}, 'Business portfolio'),
      h('p', { class: 'hint' }, 'Reads the portfolios named on the Meta tab you have open. Only the page is read: no cookies, tokens or network calls.'),
      h('div', { class: 'row' }, busy('Read portfolios from the Meta tab', async () => { await command('portfolios:refresh'); await drawNow(); }, 'primary'),
        sel ? busy('Clear selection', async () => { await command('portfolio:clear'); await drawNow(); }, 'small') : null),
      sel ? h('p', { class: 'hint' }, `Working on: ${sel.name || 'unnamed'} (ID ${sel.id}).`) : h('p', { class: 'hint' }, 'No portfolio chosen. The workflow uses whichever portfolio is open.'),
      list.length ? h('ul', { class: 'items' }, rows) : h('p', { class: 'hint' }, readAt ? 'No portfolio links were found on the Meta page. Open Business settings and read again.' : 'No list yet. Open Business settings in a Meta tab, then read the list.'));
  }

  async function idle() {
    const p = profiles.find((x) => x.id === ctx.profileId);
    if (!p) return h('div', { class: 'empty' }, h('h2', {}, 'Add your business to begin'), h('p', {}, 'Import a Udyam, GST or incorporation certificate and the details are read for you, or type them in.'),
      h('div', { class: 'row' }, button('Import a certificate', () => (ctx.inTab ? ctx.go('documents') : ctx.openTab('documents')), 'primary'), button('Enter details', () => ctx.go('profiles', { create: true }))));
    const docs = (await listDocuments(p.id)).filter((d) => d.kind === 'original');
    const issues = validateProfile(p, { book: await loadAddressBook(), syntheticRegistry: await syntheticRegistry() }); const errors = issues.filter((i) => i.level === 'error').length;
    const line = (ok, label, detail, to) => h('li', {}, h('div', { class: 'row between' }, h('span', {}, label), h('span', { class: `tag ${ok ? 'good' : 'warn'}` }, ok ? 'Ready' : 'To do')), h('div', { class: 'row between hint' }, h('span', {}, detail), to));
    return h('div', { class: 'section' }, h('h2', {}, 'Before you start'), h('ul', { class: 'items' },
      line(!errors, 'Business profile', errors ? `${errors} ${errors === 1 ? 'problem' : 'problems'} to fix` : 'All required details are filled in', button(errors ? 'Fix' : 'View', () => ctx.go('profiles', { edit: p.id }), 'small')),
      line(docs.length > 0, 'Supporting documents', docs.length ? `${docs.length} imported` : 'None imported yet', button('Documents', () => ctx.go('documents'), 'small'))),
    h('p', { class: 'hint' }, 'You also need full control of the portfolio, and to be logged in to Meta in this browser.'), await portfolioSection());
  }

  function fieldItems(s) {
    return h('ul', { class: 'items' }, s.wait.items.map((i) => {
      const choose = (label, value) => busy(label, () => command('wf:decide', { id: i.id, decision: value }), 'small', { 'aria-pressed': String(i.decision === value) });
      return h('li', {}, h('div', { class: 'row between' }, h('strong', {}, i.label), h('span', { class: `tag ${i.status === 'conflict' ? 'bad' : 'warn'}` }, { conflict: 'Different', missing: 'Missing', manual: 'Yours to fill' }[i.status])),
        h('p', {}, i.reason),
        i.status === 'conflict' ? h('p', { class: 'hint' }, `On the page: ${i.current}. In your profile: ${i.value || 'no match'}.`) : null,
        i.status === 'conflict' ? h('div', { class: 'row' }, i.op ? choose('Use profile value', 'use-profile') : null, choose('Keep page value', 'keep')) : null,
        i.status === 'missing' ? h('div', { class: 'row' }, button('Edit profile', () => ctx.go('profiles', { edit: s.profileId }), 'small')) : null);
    }));
  }
  async function attachList(s) {
    const docs = (await listDocuments(s.profileId)).filter((d) => d.kind === 'original');
    const slot = s.wait.files[0];
    if (!docs.length) return h('p', { class: 'hint' }, 'No documents are saved for this profile. Upload them on the Meta page, or add them in Document Manager.');
    return h('ul', { class: 'items' }, docs.map((d) => {
      const at = s.attachments.find((a) => a.docId === d.id);
      return h('li', {}, h('div', { class: 'row between' }, h('span', { class: 'grow' }, d.name, h('span', { class: 'hint' }, ` (${DOC_TYPES[d.type].label})`)), at ? h('span', { class: 'tag good' }, 'Attached') : null,
        busy(at ? 'Attach again' : 'Attach to form', async () => {
          if (await confirm('Send this document to Meta?', [`"${d.name}" will be placed in Meta's upload field. Meta may start uploading it straight away.`, 'The original file is used, unchanged.'], 'Attach document')) await command('wf:attach', { docId: d.id, ref: slot.ref });
        }, 'small')));
    }));
  }

  async function review(s, r = s.review) {
    const earlier = r.earlier || []; const attachments = r.attachments || []; const notes = r.notes || [];
    let open; const gate = (set) => { open = set; };
    const box = h('input', { type: 'checkbox', onchange: () => open(box.checked) });
    const pending = r.final ? 'I have checked these details. They are true and belong to my business.' : 'I have checked this page.';
    const ok = await dialog({ wide: true, title: r.final ? 'Final review' : 'Review this page', actions: [{ label: 'Go back', value: null }, { label: `Approve and press "${r.button}"`, value: true, kind: 'primary', gate }], body: [
      h('p', {}, `Portfolio: ${r.portfolio?.name || 'name not shown'}${r.portfolio?.id ? ` (ID ${r.portfolio.id})` : ''}. Business: ${r.business}.${r.dialogTitle ? ` Meta page: ${r.dialogTitle}.` : ''}`),
      r.items.length + earlier.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Field on Meta'), h('th', {}, 'Value to be sent'), h('th', {}, 'Compared with profile'))),
        [...earlier, { title: r.dialogTitle || 'This page', items: r.items }].filter((e) => e.items.length).map((e) => h('tbody', {}, h('tr', { class: 'group' }, h('th', { colspan: 3, scope: 'rowgroup' }, e.title || 'Earlier page')), e.items.map((i) => h('tr', {}, h('td', {}, i.label), h('td', {}, i.value || h('span', { class: 'muted' }, 'Empty')), h('td', {}, i.status === 'ok' ? h('span', { class: 'tag good' }, 'Same') : i.status === 'kept' ? h('span', { class: 'tag warn' }, i.profileValue ? `Different: ${i.profileValue}` : 'Yours, not compared') : h('span', { class: 'tag' }, i.status === 'forbidden' ? 'Not read' : 'Optional'))))))) : h('p', {}, 'This page has no fields.'),
      earlier.length ? h('p', { class: 'hint' }, 'Earlier pages show the values last read there. If you changed something and pressed Next yourself, check it on the Meta page too.') : null,
      attachments.length ? h('p', {}, `Documents attached from here: ${attachments.map((a) => a.name).join(', ')}.`) : null,
      notes.length ? h('div', { class: 'section' }, h('h3', {}, 'Open notes'), issueList(notes.map((m) => ({ level: 'warning', message: m })))) : null,
      h('p', { class: 'hint' }, 'If anything on the page changes before you approve, nothing is pressed and you get a new review.'),
      h('label', { class: 'check' }, box, h('span', {}, pending))] });
    if (ok) await command('wf:approve', { hash: r.hash });
  }

  async function drawNow() {
    const s = wf;
    if (!s) return put(now, await idle());
    const at = STEPS.findIndex((x) => x.id === s.step) + 1; const where = h('p', { class: 'hint' }, `Step ${at} of ${STEPS.length}: ${STEP_LABEL[s.step]}`);
    const meta = busy('Show Meta tab', () => command('wf:focus'));
    const pf = (s) => s.portfolio ? h('p', { class: 'hint' }, `Portfolio: ${s.portfolio.name || 'name not shown'}${s.portfolio.id ? ` (ID ${s.portfolio.id})` : ''}`) : null;
    if (s.status === 'running') return put(now, h('div', { class: 'panel' }, h('h2', {}, `${STEP_LABEL[s.step]}...`), where, pf(s), h('div', { class: 'row' }, meta)));
    if (s.status === 'paused') return put(now, h('div', { class: 'panel' }, h('h2', {}, 'Paused'), where, pf(s), h('p', {}, 'Nothing happens on the Meta page until you resume.'), h('div', { class: 'row' }, meta)));
    if (s.status === 'waiting') {
      const w = s.wait;
      const extra = w.kind === 'fields' ? fieldItems(s) : w.kind === 'documents' ? await attachList(s) : w.issues ? issueList(w.issues) : null;
      const next = w.kind === 'review' ? (s.businessReview ? busy('Review and approve', () => review(s, s.businessReview), 'primary') : busy(s.review.final ? 'Review and approve' : 'Review this page', () => review(s), 'primary')) : busy(CONTINUE[w.kind] || 'Continue', () => command('wf:continue'), 'primary');
      return put(now, h('div', { class: 'panel wait' }, h('h2', {}, w.title), where, pf(s), h('p', {}, w.detail), w.errors?.length ? h('div', {}, h('h3', {}, 'Meta says'), h('ul', {}, w.errors.map((e) => h('li', {}, e)))) : null, extra,
        h('div', { class: 'row' }, next, meta, w.kind === 'profile' ? button('Edit profile', () => ctx.go('profiles', { edit: s.profileId })) : null)));
    }
    const kind = s.status === 'error' ? 'bad' : '';
    put(now, h('div', { class: 'section' }, h('div', { class: `panel ${kind}` }, h('h2', {}, { done: 'Finished', stopped: 'Stopped', error: 'Stopped by an error' }[s.status]), h('p', {}, s.message),
      h('div', { class: 'row' }, s.statusRead ? button('Verification status', () => ctx.go('status')) : null)), await idle()));
  }
  function drawSteps() {
    put(steps, STEPS.map((x) => {
      const here = active(wf) && wf.step === x.id; const done = !here && wf?.done.includes(x.id);
      return h('li', { class: here ? `now${wf.status === 'waiting' ? ' waiting' : ''}` : done ? 'done' : '', 'aria-current': here ? 'step' : null }, x.label);
    }));
  }
  async function drawLog() {
    const xs = (await getLog()).slice().reverse();
    put(log, (xs.length ? xs.map((e) => h('li', { class: e.level }, h('time', {}, when(e.at)), h('span', {}, e.message))) : [h('li', { class: 'muted' }, 'Nothing yet.')]));
  }
  async function draw() {
    const sig = JSON.stringify(wf && [wf.status, wf.step, wf.done, wf.wait, wf.attachments, wf.review?.hash, wf.message]);
    if (sig === seen) return;
    seen = sig; drawControls(); drawSteps(); await drawNow();
  }
  await draw(); await drawLog();

  const exportLog = async () => download('bm-autoverify-log.txt', (await getLog()).map((e) => `${new Date(e.at).toISOString()} [${e.level}] ${e.step ? `${STEP_LABEL[e.step] || e.step}: ` : ''}${e.message}`).join('\n'), 'text/plain');
  return {
    el: h('div', { class: 'page' }, h('h1', {}, 'Dashboard'), h('div', { class: 'section' }, picker, controls),
      h('div', { class: 'run' }, h('div', { class: 'section' }, now, h('div', { class: 'section rule' }, h('div', { class: 'row between' }, h('h2', {}, 'Activity log'), h('div', { class: 'row' }, button('Export', () => exportLog().catch(fail), 'small quiet'),
        busy('Clear', async () => { if (await confirm('Clear the activity log?', 'This cannot be undone.', 'Clear log', { danger: true })) await command('log:clear'); }, 'small quiet'))), log)),
      h('nav', { 'aria-label': 'Workflow steps' }, steps))),
    async update(changes) {
      try { if (changes.workflow) { wf = changes.workflow.newValue || null; await draw(); } if (changes.log) await drawLog(); } catch (e) { fail(e); }
    },
  };
}
