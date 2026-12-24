// The verification workflow: a saved state machine driven by what is visible on the page.
//
// Rules it keeps:
//   - It presses "Next"-type buttons itself. Anything that submits, confirms or sends needs your approval first.
//   - An approval covers one exact page. If the page changes afterwards, the approval is void.
//   - OTP, CAPTCHA and login screens always pause it. It never reads or types a code.
//   - It never presses a disabled button and never works around an "ineligible" message.
//   - A status is only recorded together with the words Meta displayed.
import { fieldKey, matchFields, NEEDS_YOU, norm } from './lib/field-matcher.js';

export const STEPS = [
  ['open_settings', 'Open Meta Business Settings'],
  ['identify_portfolio', 'Identify the business portfolio'],
  ['fill_business_info', 'Fill in Business information'],
  ['open_security_center', 'Go to Security Center'],
  ['read_status', 'Read the verification status'],
  ['check_eligibility', 'Check that verification is available'],
  ['open_form', 'Open the verification form'],
  ['fill_details', 'Fill in business details'],
  ['prepare_documents', 'Prepare supporting documents'],
  ['check_consistency', 'Check that everything agrees'],
  ['review', 'Show the final review'],
  ['approval', 'Wait for your approval'],
  ['submit', 'Submit'],
  ['detect_challenge', 'Watch for OTP and CAPTCHA'],
  ['user_challenge', 'You complete the OTP or CAPTCHA'],
  ['resume', 'Continue after you confirm'],
  ['track_status', 'Track the resulting status'],
].map(([id, label]) => ({ id, label }));
const ORDER = Object.fromEntries(STEPS.map((x, i) => [x.id, i]));
export const STEP_LABEL = Object.fromEntries(STEPS.map((s) => [s.id, s.label]));

export const STATUS_LABEL = {
  verified: 'Verified', in_review: 'In review', rejected: 'Not approved', action_needed: 'Action needed', unverified: 'Not verified', unknown: 'Could not be read',
};
export const DEFAULT_URLS = { settings: 'https://business.facebook.com/latest/settings/', businessInfo: 'https://business.facebook.com/latest/settings/business_info', security: 'https://business.facebook.com/latest/settings/security_center' };

/** Identifies one Meta page, so the same field name on two pages is kept as two entries. */
function pageKey(scan) {
  return `${scan.path || ''}|${scan.dialogTitle || scan.headings?.[0] || ''}`;
}

// ---- reading the page ----
const NOT_A_STATUS = /meta verified|get verified|to be verified|once (you'?re|your|it'?s)? ?.{0,20}verified|verified (badge|businesses|domain)|domain|if (you|your)|when (you|your)|learn (more|how)|how to|need(s)? to be verified|must be|what is|why /;
const STATUS_RULES = [
  ['rejected', /\b(couldn'?t|could not|unable to|can'?t|cannot|wasn'?t able to) .{0,30}verif|verification .{0,20}(rejected|denied|failed|declined|unsuccessful)|\b(not approved|rejected|declined)\b/],
  ['action_needed', /(more|additional) (information|documents?|details) (is |are )?(needed|required)|action (is )?(needed|required)/],
  ['in_review', /\b(in|under) review\b|\breview(ing)? (is )?(pending|in progress)|verification (is )?(pending|submitted|in progress|request (was )?sent)|we('| a)re reviewing|(submission|request|information|details) (has been |have been |was |were )?(received|submitted)|submitted for review|^pending( review)?$/],
  ['unverified', /\b(un|not )verified\b|isn'?t verified|not yet verified/],
  ['verified', /^(business )?(verification )?(status:? ?)?verified$|^verified (on|since|by meta)\b|\b(is|has been|was) (successfully )?verified\b|verification (is )?(complete|completed|approved)\b/],
];

/** Reads a verification status from the visible lines of the Business verification section. */
export function readVerificationStatus(lines) {
  const hits = []; let eligibility = 'unknown'; let eligibilityEvidence = '';
  for (const raw of lines || []) {
    const t = norm(raw);
    if (!t || t.length > 260) continue;
    if (/ineligible|\b(not|isn'?t|aren'?t) (currently )?eligible/.test(t)) { eligibility = 'ineligible'; eligibilityEvidence = raw.trim(); continue; }
    if (/\beligible for (business )?verification/.test(t) && eligibility === 'unknown') { eligibility = 'eligible'; eligibilityEvidence = raw.trim(); continue; }
    if (NOT_A_STATUS.test(t)) continue;
    const rule = STATUS_RULES.find(([, re]) => re.test(t));
    if (rule) hits.push({ state: rule[0], evidence: raw.trim() });
  }
  const states = [...new Set(hits.map((h) => h.state))];
  // "Verified" must stand alone: beside any other status it is not trusted.
  if (states.includes('verified') && states.length > 1) return { state: 'unknown', evidence: hits.map((h) => h.evidence).join(' / '), eligibility, eligibilityEvidence };
  const pick = STATUS_RULES.map(([s]) => s).find((s) => states.includes(s));
  return { state: pick || 'unknown', evidence: hits.find((h) => h.state === pick)?.evidence || '', eligibility, eligibilityEvidence };
}

/** What pressing a button would do, judged from its text and the page around it. */
export function classifyAction(text, pageText = '') {
  const t = norm(text).replace(/[.…>›→]+$/, '').trim();
  if (/^(start|begin|continue|resume|restart) (business )?verification$|^(verify (now|business|your business))$|^get started$|^start( now)?$/.test(t)) return 'start';
  if (/^(send|text|call|e-?mail|message|whatsapp|resend|get)\b.*\b(code|me|now|message|call)\b|^send$/.test(t)) return 'send-code';
  if (/^(submit|finish|done|confirm|complete|agree|accept|request (a )?review|apply)\b/.test(t)) return 'commit';
  if (/^(next|continue|proceed|save and (continue|next))$/.test(t)) {
    const p = norm(pageText);
    if (/by (clicking|selecting|tapping|continuing|submitting|choosing).{0,120}\b(agree|confirm|certify|accept|submit)|(review|check|confirm) (your |the |these )?(business )?(details|information|submission) (before|and submit)|(will|to) (be )?submit(ted)?\b.{0,40}review/.test(p)) return 'commit';
    return 'advance';
  }
  return 'other';
}

export function pickPrimary(scan) {
  const all = (scan.buttons || []).map((b) => ({ ...b, action: classifyAction(b.text, scan.text) }));
  for (const kind of ['commit', 'send-code', 'advance']) {
    const xs = all.filter((b) => b.action === kind);
    const on = xs.filter((b) => !b.disabled);
    if (on.length === 1 || (on.length && new Set(on.map((b) => norm(b.text))).size === 1)) return on[on.length - 1];
    if (on.length > 1) return { ambiguous: on.map((b) => b.text), action: kind };
    if (xs.length) return { ...xs[xs.length - 1], disabled: true };
  }
  return null;
}

/** Identifies a page by its structure, not its values, to notice when a click moved on. */
export const pageSignature = (scan) => JSON.stringify([scan.path, scan.dialogTitle || '', scan.headings || [], (scan.fields || []).map((f) => fieldKey(f)), (scan.files || []).length, (scan.buttons || []).map((b) => norm(b.text))]);

async function hash(value) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Fingerprint of everything an approval covers. */
export const reviewHash = (scan, button, attachments = []) => hash([
  scan.path, scan.dialogTitle || '', norm(button.text),
  (scan.fields || []).map((f) => [fieldKey(f), f.value || '', !!f.checked]),
  attachments.map((a) => a.sha256),
]);

const PLACEHOLDER = /^(n\/a|-+|unknown|select.*|business (account|portfolio)s?|settings|meta business suite)$/;
export function portfolioMatches(name, profile) {
  const sq = (s) => norm(s).replace(/\b(pvt|private|ltd|limited|llp|m\/s|the|and)\b|[^a-z0-9]/g, '');
  const a = sq(name);
  return !!a && [profile.legalName, profile.tradingName].map(sq).filter((x) => x.length > 2).some((b) => a.includes(b) || b.includes(a));
}

const reviewItem = (r) => ({ id: r.id, label: r.label, value: r.current, profileValue: r.value ?? '', status: r.status });

// ---- the workflow ----
const SETTLE = 9000;        // how long to let a page load before asking for help
const CLICK_WAIT = 12000;   // how long a click may take to change the page
const RESULT_WAIT = 30000;  // how long to look for a confirmation after submitting
const MAX_ROUNDS = 4;

/**
 * deps: { load, save, log, now, settings, profile, documents, preflight, compare, page, recordStatus, notify }
 * deps.page: { open, navigate, scan, fill, click, mark, banner, focus, release }
 */
export class VerificationWorkflow {
  constructor(deps) { this.d = deps; }

  async #save(s) { s.updatedAt = this.d.now(); await this.d.save(s); return s; }
  async #log(level, msg, s) { await this.d.log(level, msg, s?.step); }
  #go(s, step) {
    if (s.step !== step) { if (ORDER[step] > ORDER[s.step] && !s.done.includes(s.step)) s.done.push(s.step); s.step = step; }
    s.stepAt = this.d.now(); s.pending = null; s.rounds = 0; s.attempts = {};
  }
  async #wait(s, kind, title, detail, extra = {}) {
    s.status = 'waiting';
    s.wait = { kind, title, detail, at: this.d.now(), ...extra };
    await this.#log('attention', title, s);
    await this.#save(s);
    await this.d.page.banner(s.tabId, { tone: 'wait', step: STEP_LABEL[s.step], text: title }).catch(() => {});
    await this.d.notify?.(s);
    return s;
  }
  async #finish(s, status, message, level = 'info') {
    s.status = status; s.wait = null; s.pending = null; s.message = message;
    if (status === 'done' && !s.done.includes(s.step)) s.done.push(s.step);
    await this.#log(level, message, s);
    await this.#save(s);
    await this.d.page.release(s.tabId).catch(() => {});
    await this.d.notify?.(s);
    return s;
  }

  /** mode 'full' runs the whole workflow, 'status' only reads the status. */
  async start({ profileId, mode = 'full', tabId = null }) {
    const now = this.d.now();
    const profile = profileId ? await this.d.profile(profileId) : null;
    if (mode === 'full') {
      if (!profile) throw new Error('Choose a business profile first.');
      const blocking = (await this.d.preflight(profile)).filter((i) => i.level === 'error');
      if (blocking.length) throw Object.assign(new Error(`Fix the business profile before starting: ${blocking.map((i) => i.message).join(' ')}`), { issues: blocking });
    }
    const s = { runId: crypto.randomUUID(), mode, profileId: profileId || null, status: 'running', step: 'open_settings', done: [], stepAt: now, startedAt: now,
      tabId: null, portfolio: null, statusRead: null, wait: null, pending: null, decisions: {}, acks: [], attachments: [], fields: [], entered: [], review: null, businessReview: null,
      triedInfo: false, infoEditing: false, infoDone: false, submitted: null, attempts: {}, rounds: 0, message: '' };
    const urls = await this.d.urls();
    s.tabId = await this.d.page.open(tabId, urls.settings);
    await this.#log('info', mode === 'full' ? `Started for ${profile.legalName}.` : 'Checking the verification status.', s);
    return this.#save(s);
  }

  async pause() {
    const s = await this.d.load();
    if (!s || !['running', 'waiting'].includes(s.status)) return s;
    s.resumeTo = s.status; s.status = 'paused';
    await this.#log('info', 'Paused by you.', s);
    await this.d.page.banner(s.tabId, { tone: 'wait', step: STEP_LABEL[s.step], text: 'Paused' }).catch(() => {});
    return this.#save(s);
  }
  async resume() {
    const s = await this.d.load();
    if (s?.status !== 'paused') return s;
    s.status = s.wait ? 'waiting' : 'running'; s.stepAt = this.d.now();
    if (s.pending) s.pending.at = this.d.now();
    await this.#log('info', 'Resumed by you.', s);
    await this.#save(s);
    return s.status === 'running' ? this.tick() : s;
  }
  async stop(message = 'Stopped by you.', level = 'info') {
    const s = await this.d.load();
    if (!s || ['stopped', 'done', 'error'].includes(s.status)) return s;
    return this.#finish(s, level === 'error' ? 'error' : 'stopped', message, level);
  }

  /** "I have done my part": leaves a waiting state and looks at the page again. */
  async continue() {
    const s = await this.d.load();
    if (s?.status !== 'waiting' || s.wait.kind === 'review') return s;
    const w = s.wait;
    if (w.kind === 'portfolio') s.portfolio = { ...(s.portfolio || {}), confirmed: true };
    if (w.kind === 'fields') for (const i of w.items || []) if (!i.required && !['conflict'].includes(i.status)) s.decisions[i.id] ||= 'skip';
    if (['consistency', 'documents', 'send-code', 'use-case'].includes(w.kind) && w.ack) s.acks.push(w.ack);
    if (['captcha', 'otp', 'login'].includes(w.kind)) { s.done.push('user_challenge', 'resume'); s.step = s.returnTo || s.step; s.returnTo = null; s.challengeCheck = true; }
    s.done = [...new Set(s.done)];
    s.wait = null; s.status = 'running'; s.stepAt = this.d.now(); s.pending = null; s.rounds = 0; s.attempts = {};
    await this.#log('info', 'You confirmed. Checking the page again.', s);
    await this.#save(s);
    return this.tick();
  }

  /** Records a choice for one field: 'use-profile', 'keep' or 'skip'. */
  async decide(id, decision) {
    const s = await this.d.load();
    if (!s) return s;
    s.decisions[id] = decision;
    if (s.wait?.items) s.wait.items = s.wait.items.map((i) => (i.id === id ? { ...i, decision } : i));
    return this.#save(s);
  }
  async attached(info) {
    const s = await this.d.load();
    if (!s) return s;
    s.attachments = [...s.attachments.filter((a) => a.sha256 !== info.sha256), info];
    await this.#log('info', `Attached ${info.name} to the form.`, s);
    return this.#save(s);
  }

  /** Presses the reviewed button, only if the page is still exactly what you approved. */
  async approve(approvedHash) {
    const s = await this.d.load();
    if (s?.status !== 'waiting' || s.wait?.kind !== 'review') throw new Error('There is nothing to approve right now.');
    if (s.businessReview) return this.#approveBusiness(approvedHash, s);
    if (!s.review) throw new Error('There is nothing to approve right now.');
    if (s.review.hash !== approvedHash) throw new Error('The review has changed. Read it again before approving.');
    await this.d.page.focus(s.tabId);
    const scan = await this.d.page.scan(s.tabId);
    if (scan.unavailable || scan.challenge) { s.wait = null; s.status = 'running'; s.review = null; await this.#save(s); return this.tick(); }
    const button = pickPrimary(scan);
    const same = button && !button.ambiguous && !button.disabled && (await reviewHash(scan, button, s.attachments)) === approvedHash;
    if (!same) {
      s.wait = null; s.status = 'running'; s.review = null; this.#go(s, 'fill_details');
      await this.#log('warning', 'The page changed after the review, so nothing was submitted. Preparing a new review.', s);
      await this.#save(s);
      return this.tick();
    }
    const final = s.review.final;
    s.done.push('review', 'approval');
    if (final) this.#go(s, 'submit');
    await this.#log('info', `You approved pressing "${button.text}".`, s);
    const ok = await this.d.page.click(s.tabId, button.ref, button.text);
    if (!ok) return this.#wait(s, 'button', `"${button.text}" could not be pressed`, 'Press it yourself on the Meta page, then continue here.');
    s.status = 'running'; s.wait = null; s.review = null;
    if (final) { s.submitted = { at: this.d.now(), button: button.text }; this.#go(s, 'track_status'); }
    s.pending = { sig: pageSignature(scan), at: this.d.now(), label: button.text, final };
    return this.#save(s);
  }

  /** Approves saving the Business information page that fill_business_info prepared. */
  async #approveBusiness(approvedHash, s) {
    if (s.businessReview.hash !== approvedHash) throw new Error('The review has changed. Read it again before approving.');
    await this.d.page.focus(s.tabId);
    const scan = await this.d.page.scan(s.tabId);
    if (scan.unavailable || scan.challenge) { s.wait = null; s.status = 'running'; s.businessReview = null; s.infoEditing = false; await this.#save(s); return this.tick(); }
    const button = (scan.buttons || []).find((b) => { const t = norm(b.text); return !b.disabled && (classifyAction(t) === 'commit' || /^save|update$/i.test(t)); });
    const same = button && (await reviewHash(scan, button)) === approvedHash;
    if (!same) {
      s.wait = null; s.status = 'running'; s.businessReview = null; this.#go(s, 'fill_business_info');
      await this.#log('warning', 'The business details changed after the review, so nothing was saved. Preparing a new review.', s);
      await this.#save(s);
      return this.tick();
    }
    await this.#log('info', `You approved saving the business details.`, s);
    const ok = await this.d.page.click(s.tabId, button.ref, button.text);
    if (!ok) return this.#wait(s, 'button', `"${button.text}" could not be pressed`, 'Press it yourself on the Meta page, then continue here.');
    s.status = 'running'; s.wait = null; s.businessReview = null; s.infoDone = true;
    this.#go(s, 'open_security_center');
    await this.#save(s);
    return this.tick();
  }

  /** Looks at the page and takes the next step. Safe to call at any time. */
  async tick() {
    for (let i = 0; i < 6; i++) {
      const s = await this.d.load();
      if (s?.status !== 'running') return s;
      const before = `${s.step}|${s.rounds}`;
      let after;
      try { after = await this.#step(s); } catch (e) {
        await this.#log('error', `${STEP_LABEL[s.step]}: ${e.message}`, s);
        s.errors = (s.errors || 0) + 1;
        if (s.errors >= 3) return this.#wait(s, 'error', 'Something went wrong on this page', `${e.message} Reload the Meta page, then continue here.`);
        return this.#save(s);
      }
      if (after.status !== 'running' || after.pending || `${after.step}|${after.rounds}` === before) return after;
    }
    return this.d.load();
  }

  async #step(s) {
    const { page, now } = this.d;
    const scan = await page.scan(s.tabId);
    const age = now() - s.stepAt;
    if (scan.closed) return this.#finish(s, 'stopped', 'The Meta tab was closed, so automation stopped.', 'warning');
    if (scan.loading) { if (age > 45000) return this.#wait(s, 'left-site', 'The Meta page is not loading', 'Check your internet connection and reload the page, then continue here.'); return s; }
    if (scan.unavailable) {
      if (age < SETTLE) return s;
      return this.#wait(s, 'left-site', 'Meta moved to a page outside Business settings', 'This is usually a login or security check. Complete it in the Meta tab, return to business.facebook.com, then continue here.');
    }
    if (scan.challenge) {
      s.done = [...new Set([...s.done, 'detect_challenge'])];
      if (s.step !== 'user_challenge') { s.returnTo = s.step; s.step = 'user_challenge'; }
      const c = scan.challenge; const again = s.challengeCheck; s.challengeCheck = false;
      const T = { captcha: ['Complete the CAPTCHA', 'Solve the security check in the Meta tab yourself. Then come back and confirm.'],
        otp: ['Enter the code from Meta', 'Type the code into the Meta page yourself and press its button there. The extension does not read, store or enter codes.'],
        login: ['Log in to Meta', 'Log in or finish the security check in the Meta tab yourself. Then come back and confirm.'] }[c.type];
      return this.#wait(s, c.type, T[0], again ? `The security check is still on the page. ${T[1]}` : T[1], { evidence: c.evidence });
    }
    s.challengeCheck = false;

    if (s.pending) {
      const moved = pageSignature(scan) !== s.pending.sig;
      if (!moved) {
        if (scan.errors?.length && now() - s.pending.at > 1500) { const l = s.pending.label; s.pending = null; if (s.step === 'track_status') this.#go(s, 'fill_details'); return this.#wait(s, 'unchanged', `Meta did not accept "${l}"`, 'Correct the problem on the Meta page or in your profile, then continue here.', { errors: scan.errors }); }
        if (now() - s.pending.at < (s.pending.final ? RESULT_WAIT : CLICK_WAIT)) return s;
        const l = s.pending.label; const final = s.pending.final; s.pending = null;
        if (final) return this.#wait(s, 'status-unknown', 'No confirmation from Meta yet', `"${l}" was pressed once, but Meta has not displayed a result. Check the Meta tab. Nothing will be pressed again without your approval.`);
        return this.#wait(s, 'unchanged', `"${l}" did not move the form on`, 'Look at the Meta page for a message or an empty field, then continue here.', { errors: scan.errors || [] });
      }
      s.pending = null; s.stepAt = now(); s.rounds = 0;
      await this.#save(s);
    }
    if (scan.portfolio?.name || scan.portfolio?.id) {
      const prev = s.portfolio || {};
      const clean = Object.fromEntries(Object.entries(scan.portfolio).filter(([, v]) => v));
      const next = { ...prev, ...clean };
      // If the open portfolio changed, forget the earlier confirmation and ask again.
      const changed = (prev.id && clean.id && prev.id !== clean.id) || (prev.name && clean.name && norm(prev.name) !== norm(clean.name));
      if (changed) next.confirmed = false;
      s.portfolio = next;
    }
    s.errors = 0;
    return this[`_${s.step}`](s, scan, now() - s.stepAt);
  }

  async _open_settings(s, scan) {
    if (!scan.ready) return this.#save(s);
    this.#go(s, 'identify_portfolio');
    return this.#save(s);
  }

  async _identify_portfolio(s, scan, age) {
    const p = s.portfolio;
    // A portfolio chosen by the user in the dashboard must be the one open on Meta.
    const chosen = (await this.d.settings())?.selectedPortfolio;
    if (s.mode === 'full' && chosen?.id && p?.id !== chosen.id) {
      if (!p?.id && age < SETTLE) return this.#save(s);
      return this.#wait(s, 'portfolio', 'Switch to the portfolio you chose', `You chose \"${chosen.name || `ID ${chosen.id}`}\" (ID ${chosen.id}). ${p?.id ? `Meta shows ID ${p.id}.` : 'Meta does not show a portfolio ID yet.'} Switch to it in the Meta tab, then continue here.`);
    } const name = p?.name && !PLACEHOLDER.test(norm(p.name)) ? p.name : '';
    // Wait for the name to appear even when the ID is already known: Meta loads the
    // switcher label a few seconds after the page, and the ID alone is not enough.
    if (!name && age < SETTLE) return this.#save(s);
    if (s.mode === 'full' && !p?.confirmed) {
      const profile = await this.d.profile(s.profileId);
      const id = p?.id ? ` (ID ${p.id})` : '';
      if (!name) return this.#wait(s, 'portfolio', 'Check the business portfolio', `The portfolio name could not be read${id}. Make sure the right portfolio is open in the Meta tab for ${profile.legalName}, then confirm.`);
      if (!portfolioMatches(name, profile)) return this.#wait(s, 'portfolio', 'Is this the right business portfolio?', `Meta shows "${name}"${id}. Your profile is for ${profile.legalName}. If this is the right portfolio, confirm. If not, switch portfolio in the Meta tab first.`);
    }
    await this.#log('info', name || p?.id ? `Portfolio: ${name || 'name not shown'}${p?.id ? ` (ID ${p.id})` : ''}.` : 'The portfolio could not be identified.', s);
    this.#go(s, 'fill_business_info');
    return this.#save(s);
  }

  /**
   * Fills the "Business information" / "Business portfolio info" page from the profile
   * (which was built from the MSME/Udyam certificate). It opens the page, clicks Edit if
   * needed, fills every field it recognises, and asks you to approve before Saving.
   * Editing business details does not submit verification, but the saved values must
   * match your documents, so it is treated as a commit that needs your approval.
   */
  async _fill_business_info(s, scan, age) {
    if (s.infoDone) { this.#go(s, 'open_security_center'); return this.#save(s); }
    const u = await this.d.urls();
    const target = new URL(u.businessInfo || DEFAULT_URLS.businessInfo);
    if (s.portfolio?.id) target.searchParams.set('business_id', s.portfolio.id);
    if (!scan.path.endsWith(target.pathname)) {
      if (!s.triedInfo) { s.triedInfo = true; s.stepAt = this.d.now(); await this.d.page.navigate(s.tabId, target.href); return this.#save(s); }
      if (age < SETTLE) return this.#save(s);
      return this.#wait(s, 'button', 'Open Business portfolio info yourself', 'Settings → Business portfolio info was not found automatically. Open it in the Meta tab, fill the business details, then continue here.');
    }
    // On the page: reveal the fields with Edit if Meta shows them read-only.
    const edit = (scan.buttons || []).find((b) => /^(edit|change|update)$/i.test(norm(b.text)) && !b.disabled);
    if (edit && !s.infoEditing) {
      s.infoEditing = true; s.stepAt = this.d.now();
      await this.#log('info', 'Opening the Business information editor.', s);
      await this.#save(s);
      await this.d.page.click(s.tabId, edit.ref, edit.text);
      return s;
    }
    const profile = await this.d.profile(s.profileId);
    if (!profile) return this.#finish(s, 'error', 'The business profile was deleted, so automation stopped.', 'error');
    const blocking = (await this.d.preflight(profile)).filter((i) => i.level === 'error');
    if (blocking.length) return this.#wait(s, 'profile', 'The business profile has errors', 'Fix these in Business Profiles, then continue here.', { issues: blocking });

    const results = await this.#match(s, scan, profile);
    s.fields = results;
    const todo = results.filter((r) => r.status === 'fill' && (s.attempts[r.id] || 0) < 2);
    if (todo.length && s.rounds < MAX_ROUNDS) {
      todo.sort((a, b) => (a.key === 'country' ? -1 : 0) - (b.key === 'country' ? -1 : 0));
      const batch = todo[0].key === 'country' && todo.length > 1 ? todo.slice(0, 1) : todo;
      const done = await this.d.page.fill(s.tabId, batch.map((r) => ({ ref: r.ref, ...r.op })));
      for (const r of batch) { s.attempts[r.id] = (s.attempts[r.id] || 0) + 1; const res = done.find((x) => x.ref === r.ref); await this.#log(res?.ok ? 'info' : 'warning', res?.ok ? `Filled "${r.label}" with ${r.keyLabel}.` : `Could not fill "${r.label}": ${res?.error || 'no response from the page'}.`, s); }
      s.rounds += 1;
      return this.#save(s);
    }
    this.#remember(s, scan, results);
    await this.d.page.mark(s.tabId, results.filter((r) => r.status !== 'optional').map((r) => ({ ref: r.ref, status: r.status === 'fill' ? 'manual' : r.status, note: r.reason })));

    const issues = results.filter((r) => NEEDS_YOU.has(r.status)).concat(results.filter((r) => r.status === 'fill').map((r) => ({ ...r, status: 'manual', reason: `Could not be filled automatically. Enter "${r.value}" yourself.` })));
    if (issues.length) return this.#wait(s, 'fields', `${issues.length} field${issues.length === 1 ? '' : 's'} in Business information need your attention`, 'They are highlighted in the Meta tab. Complete them, or choose what to do below, then continue.', { items: issues });

    const save = (scan.buttons || []).find((b) => { const t = norm(b.text); return !b.disabled && (classifyAction(t) === 'commit' || /^save|update$/i.test(t)); });
    if (save) {
      const hash = await reviewHash(scan, save);
      s.businessReview = { hash, button: save.text, items: results.map(reviewItem), url: scan.url, dialogTitle: scan.dialogTitle || '', portfolio: s.portfolio, business: profile.legalName, at: this.d.now() };
      return this.#wait(s, 'review', 'Review the business details before saving', 'These are about to be saved on the Business portfolio info page. They are not sent for verification yet, but they must match your documents. Nothing is saved until you approve.');
    }
    if (age < SETTLE) return this.#save(s);
    if (!scan.fields?.length) {
      // Nothing editable here, so there is nothing to save. Carry on to Security Center.
      await this.#log('info', 'The Business portfolio info page has no editable fields, so nothing needed saving.', s);
      s.infoDone = true; this.#go(s, 'open_security_center'); return this.#save(s);
    }
    return this.#wait(s, 'button', 'Save the business details', 'Press Save on the Business portfolio info page, then continue here.');
  }

  async _open_security_center(s, scan, age) {
    if (scan.onSecurityCenter) { this.#go(s, 'read_status'); return this.#save(s); }
    if (!s.triedLink && scan.securityLink) {
      s.triedLink = true; s.stepAt = this.d.now(); await this.#save(s);
      await this.d.page.click(s.tabId, scan.securityLink.ref, scan.securityLink.text);
      return s;
    }
    if (!s.triedUrl && (!s.triedLink || age > 5000)) {
      s.triedUrl = true; s.stepAt = this.d.now(); await this.#save(s);
      const u = new URL((await this.d.urls()).security);
      if (s.portfolio?.id) u.searchParams.set('business_id', s.portfolio.id);
      await this.d.page.navigate(s.tabId, u.href);
      return s;
    }
    if (age < SETTLE) return this.#save(s);
    return this.#wait(s, 'security-center', 'Open Security Center yourself', 'Security Center was not found. In the Meta tab, open Settings, then Security Center. If it is missing, you may not have full control of this portfolio.');
  }

  async _read_status(s, scan, age) {
    const r = readVerificationStatus(scan.verification);
    const start = (scan.buttons || []).find((b) => classifyAction(b.text) === 'start');
    if (r.state === 'unknown' && r.eligibility === 'unknown' && !start && age < SETTLE) return this.#save(s);
    s.statusRead = { ...r, at: this.d.now() };
    await this.d.recordStatus({ ...r, portfolio: s.portfolio, url: scan.url });
    await this.#log('info', r.evidence ? `Meta displays: "${r.evidence}".` : 'Meta does not display a verification status here.', s);
    this.#go(s, 'check_eligibility');
    return this.#save(s);
  }

  async _check_eligibility(s, scan, age) {
    const r = readVerificationStatus(scan.verification);
    const start = (scan.buttons || []).find((b) => classifyAction(b.text) === 'start');
    const said = r.evidence || s.statusRead?.evidence; const state = r.state !== 'unknown' ? r.state : s.statusRead?.state;
    if (s.mode === 'status') return this.#finish(s, 'done', said ? `Meta displays: "${said}".` : r.eligibilityEvidence ? `Meta displays: "${r.eligibilityEvidence}".` : 'No verification status could be read on this page.');
    if (state === 'verified') return this.#finish(s, 'done', `Nothing to submit. Meta displays: "${said}".`);
    if (state === 'in_review') return this.#finish(s, 'done', `A submission is already with Meta. It displays: "${said}".`);
    if (r.eligibility === 'ineligible') return this.#finish(s, 'done', `Meta says this portfolio cannot be verified here: "${r.eligibilityEvidence}". The extension does not work around this. If a Meta product asked you to verify, use the link in its email or notification.`, 'warning');
    if (start && !start.disabled) { this.#go(s, 'open_form'); return this.#save(s); }
    if (age < SETTLE) return this.#save(s);
    const pick = (scan.fields || []).some((f) => ['radio', 'select', 'combobox'].includes(f.kind));
    if (pick) return this.#wait(s, 'use-case', 'Choose why you need verification', 'Meta asks for a use case before it enables verification. Choose the one that is true for you in the Meta tab, then continue here.');
    return this.#wait(s, 'not-available', start ? 'Meta has disabled "Start verification"' : 'No "Start verification" button', 'Verification is not available for this portfolio right now. Meta enables it when a feature you use needs it, and only people with full control can start it.');
  }

  async _open_form(s, scan, age) {
    const start = (scan.buttons || []).find((b) => classifyAction(b.text) === 'start' && !b.disabled);
    if (!start) { if (scan.fields?.length || age > 2000) this.#go(s, 'fill_details'); return this.#save(s); }
    this.#go(s, 'fill_details');
    s.pending = { sig: pageSignature(scan), at: this.d.now(), label: start.text };
    await this.#log('info', `Pressing "${start.text}".`, s);
    await this.#save(s);
    if (!(await this.d.page.click(s.tabId, start.ref, start.text))) { s.pending = null; return this.#wait(s, 'button', `"${start.text}" could not be pressed`, 'Press it yourself in the Meta tab, then continue here.'); }
    return s;
  }

  /** Keeps what each page held, so the final review covers every page and not only the last one. */
  #remember(s, scan, results) {
    if (!results.length) return;
    const items = results.map(reviewItem); const key = pageKey(scan);
    const entry = { key, title: scan.dialogTitle || scan.headings?.[0] || '', items };
    const at = s.entered.findIndex((e) => e.key === key);
    if (at >= 0) s.entered[at] = entry; else s.entered.push(entry);
  }
  async #match(s, scan, profile) {
    const { customMatches = {} } = await this.d.settings();
    return matchFields(scan.fields || [], profile, { custom: customMatches, decisions: s.decisions });
  }

  async _fill_details(s, scan, age) {
    const profile = await this.d.profile(s.profileId);
    if (!profile) return this.#finish(s, 'error', 'The business profile was deleted, so automation stopped.', 'error');
    const blocking = (await this.d.preflight(profile)).filter((i) => i.level === 'error');
    if (blocking.length) return this.#wait(s, 'profile', 'The business profile has errors', 'Fix these in Business Profiles, then continue here.', { issues: blocking });

    // After a submission Meta can go straight to a result.
    if (s.submitted) { const r = readVerificationStatus([...(scan.verification || []), ...(scan.dialogLines || [])]); if (['in_review', 'verified', 'rejected'].includes(r.state)) { this.#go(s, 'track_status'); return this.#save(s); } }

    const results = await this.#match(s, scan, profile);
    s.fields = results;
    const todo = results.filter((r) => r.status === 'fill' && (s.attempts[r.id] || 0) < 2);
    if (todo.length && s.rounds < MAX_ROUNDS) {
      // Country first: other lists often depend on it.
      todo.sort((a, b) => (a.key === 'country' ? -1 : 0) - (b.key === 'country' ? -1 : 0));
      const batch = todo[0].key === 'country' && todo.length > 1 ? todo.slice(0, 1) : todo;
      const done = await this.d.page.fill(s.tabId, batch.map((r) => ({ ref: r.ref, ...r.op })));
      for (const r of batch) {
        s.attempts[r.id] = (s.attempts[r.id] || 0) + 1;
        const res = done.find((x) => x.ref === r.ref);
        await this.#log(res?.ok ? 'info' : 'warning', res?.ok ? `Filled "${r.label}" with ${r.keyLabel}.` : `Could not fill "${r.label}": ${res?.error || 'no response from the page'}.`, s);
      }
      s.rounds += 1;
      return this.#save(s);
    }
    this.#remember(s, scan, results);
    await this.d.page.mark(s.tabId, results.filter((r) => r.status !== 'optional').map((r) => ({ ref: r.ref, status: r.status === 'fill' ? 'manual' : r.status, note: r.reason })));

    const issues = results.filter((r) => NEEDS_YOU.has(r.status)).concat(results.filter((r) => r.status === 'fill').map((r) => ({ ...r, status: 'manual', reason: `Could not be filled automatically. Enter "${r.value}" yourself.` })));
    if (issues.length) {
      const n = issues.length;
      return this.#wait(s, 'fields', `${n} field${n === 1 ? ' needs' : 's need'} your attention`, 'They are highlighted in the Meta tab. Complete them there, or choose what to do below, then continue.', { items: issues, errors: scan.errors || [] });
    }

    const sig = await hash(pageSignature(scan));
    if (scan.files?.length && !s.acks.includes(`docs:${sig}`)) {
      if (s.step !== 'prepare_documents') this.#go(s, 'prepare_documents');
      return this.#wait(s, 'documents', 'Attach your supporting documents', 'Choose an original document below to attach it, or upload it yourself in the Meta tab. Then continue.', { ack: `docs:${sig}`, files: scan.files.map((f) => ({ ref: f.ref, label: f.label, accept: f.accept })) });
    }

    const button = pickPrimary(scan);
    if (!button) {
      const start = (scan.buttons || []).find((b) => classifyAction(b.text) === 'start' && !b.disabled);
      if (start && !results.length) { this.#go(s, 'open_form'); return this.#save(s); }
      if (age < SETTLE) return this.#save(s);
      return this.#wait(s, 'button', 'Choose the next step in the Meta tab', 'There is no Next or Submit button the extension recognises. Continue in the Meta tab, then come back here.');
    }
    if (button.ambiguous) return this.#wait(s, 'button', 'Choose which button to press', `The page offers ${button.ambiguous.map((t) => `"${t}"`).join(' and ')}. Press the right one yourself, then continue here.`);
    if (button.disabled) {
      if (age < 3000) return this.#save(s);
      return this.#wait(s, 'button', `Meta has disabled "${button.text}"`, 'Something on the page is still missing. Complete it in the Meta tab, then continue here.', { errors: scan.errors || [] });
    }
    if (button.action === 'send-code') {
      if (s.acks.includes(`code:${sig}`) && age < SETTLE) return this.#save(s);
      return this.#wait(s, 'send-code', 'Choose how Meta sends your code', `Pick a contact method in the Meta tab and press "${button.text}" yourself, so the code goes where you expect. Then continue here.`, { ack: `code:${sig}` });
    }
    const { confirmEachPage } = await this.d.settings();
    if (button.action === 'commit' || confirmEachPage) { this.#go(s, 'check_consistency'); return this.#save(s); }

    s.pending = { sig: pageSignature(scan), at: this.d.now(), label: button.text };
    await this.#log('info', `Pressing "${button.text}".`, s);
    await this.#save(s);
    if (!(await this.d.page.click(s.tabId, button.ref, button.text))) { s.pending = null; return this.#wait(s, 'button', `"${button.text}" could not be pressed`, 'Press it yourself in the Meta tab, then continue here.'); }
    return s;
  }

  // Documents are handled by the fill step, which re-reads the page each time.
  async _prepare_documents(s) { s.stepAt = this.d.now(); s.done.push('prepare_documents'); s.step = 'fill_details'; s.rounds += 1; return this.#save(s); }

  async _check_consistency(s) {
    const profile = await this.d.profile(s.profileId);
    const issues = await this.d.compare(profile);
    const id = `consistency:${await hash([issues, profile.updatedAt])}`;
    if (issues.length && !s.acks.includes(id)) {
      return this.#wait(s, 'consistency', 'Check these differences before submitting', 'Your profile and documents do not fully agree. Correct them, or continue if you are sure they are right.', { issues, ack: id });
    }
    this.#go(s, 'review');
    return this.#save(s);
  }

  async _review(s, scan) {
    const profile = await this.d.profile(s.profileId);
    const button = pickPrimary(scan);
    if (!button || button.ambiguous || button.disabled) { this.#go(s, 'fill_details'); return this.#save(s); }
    const items = (await this.#match(s, scan, profile)).map(reviewItem);
    if (items.some((i) => NEEDS_YOU.has(i.status) || i.status === 'fill')) { this.#go(s, 'fill_details'); return this.#save(s); }
    const final = button.action === 'commit';
    const key = pageKey(scan);
    const earlier = s.entered.filter((e) => e.key !== key);
    s.review = { hash: await reviewHash(scan, button, s.attachments), button: button.text, final, items, earlier, attachments: s.attachments, url: scan.url, dialogTitle: scan.dialogTitle || '', portfolio: s.portfolio, business: profile.legalName, notes: (await this.d.compare(profile)).map((i) => i.message), at: this.d.now() };
    s.done.push('review'); s.step = 'approval'; s.stepAt = this.d.now();
    return this.#wait(s, 'review', final ? 'Review and approve before submitting' : `Review before pressing "${button.text}"`, `Nothing is sent until you approve. Approving presses "${button.text}" on this page once.`);
  }
  async _approval(s) { s.review = null; this.#go(s, 'fill_details'); return this.#save(s); }
  async _submit(s) { this.#go(s, 'track_status'); return this.#save(s); }

  async _track_status(s, scan, age) {
    const r = readVerificationStatus([...(scan.dialogLines || []), ...(scan.verification || [])]);
    if (['in_review', 'verified', 'rejected', 'action_needed'].includes(r.state)) {
      s.statusRead = { ...r, at: this.d.now() };
      await this.d.recordStatus({ ...r, portfolio: s.portfolio, url: scan.url });
      return this.#finish(s, 'done', r.state === 'in_review' ? `Submitted. Meta displays: "${r.evidence}". Meta says a decision can take up to 14 business days.` : `Meta displays: "${r.evidence}".`);
    }
    const next = pickPrimary(scan);
    if (scan.fields?.length || scan.files?.length || (next && !next.ambiguous && scan.dialogTitle)) { this.#go(s, 'fill_details'); await this.#log('info', 'Meta is asking for more information.', s); return this.#save(s); }
    if (age < RESULT_WAIT) return this.#save(s);
    return this.#wait(s, 'status-unknown', 'No confirmation from Meta yet', `"${s.submitted?.button}" was pressed, but Meta has not displayed a result that could be read. Look at the Meta tab, then continue to check again.`);
  }
}
