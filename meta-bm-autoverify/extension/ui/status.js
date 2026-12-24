import { busy, command, confirm, h, put, when } from './dom.js';
import { getHistory, getWorkflow } from '../lib/state.js';
import { STATUS_LABEL, STEP_LABEL } from '../verification-workflow.js';

const KIND = { verified: 'good', in_review: 'info', rejected: 'bad', action_needed: 'warn', unverified: 'warn', unknown: '' };
export async function status(ctx) {
  const box = h('div', { class: 'section' });
  async function draw() {
    const all = (await getHistory()).slice().reverse(); const wf = await getWorkflow(); const on = ['running', 'waiting', 'paused'].includes(wf?.status);
    const latest = [...new Map(all.slice().reverse().map((e) => [e.portfolio?.id || e.portfolio?.name || '', e])).values()].sort((a, b) => b.at - a.at);
    const name = (e) => `${e.portfolio?.name || 'Portfolio name not shown'}${e.portfolio?.id ? ` (ID ${e.portfolio.id})` : ''}`;
    const current = on && wf ? h('div', { class: 'panel' }, h('h2', {}, 'Current automation'), h('p', {}, `${STEP_LABEL[wf.step] || wf.step}${wf.status === 'waiting' ? ` — ${wf.wait?.title || 'waiting for you'}` : ''}`),
      wf.portfolio ? h('p', { class: 'hint' }, `Detected portfolio: ${wf.portfolio.name || 'name not shown'}${wf.portfolio.id ? ` (ID ${wf.portfolio.id})` : ''}${wf.portfolio.confirmed ? ' — confirmed' : ''}`) : h('p', { class: 'hint' }, 'Looking for the business portfolio on the Meta page…')) : null;
    put(box, current, h('div', { class: 'row' }, busy('Check status on Meta', async () => { await command('wf:start', { mode: 'status', profileId: ctx.profileId || null }); ctx.go('dashboard'); }, 'primary', { disabled: on }), h('span', { class: 'hint grow' }, on ? 'Automation is in progress.' : 'Opens Security Center and reads what it says. Changes nothing.')),
      ...(latest.length ? latest.map((e) => h('div', { class: 'panel' }, h('div', { class: 'row between' }, h('h2', { class: 'grow' }, name(e)), h('span', { class: `tag ${KIND[e.state]}` }, STATUS_LABEL[e.state])), e.evidence ? h('p', { class: 'quote' }, `Meta displays: "${e.evidence}"`) : h('p', {}, 'Meta did not display a status that could be read.'), e.eligibilityEvidence ? h('p', {}, `Also displayed: "${e.eligibilityEvidence}"`) : null, h('p', { class: 'hint' }, `Read ${when(e.at)}. It may have changed since.`)))
        : [h('div', { class: 'empty' }, h('p', {}, 'No status has been read yet.'))]),
      ...(all.length > 1 ? [h('div', { class: 'section rule' }, h('div', { class: 'row between' }, h('h2', {}, 'History'), busy('Clear', async () => { if (await confirm('Clear the status history?', 'This cannot be undone.', 'Clear history', { danger: true })) await chrome.storage.local.set({ statusHistory: [] }); }, 'small quiet')),
        h('table', {}, h('thead', {}, h('tr', {}, ['Read', 'Portfolio', 'Status', 'Meta displayed'].map((t) => h('th', {}, t)))), h('tbody', {}, all.slice(0, 50).map((e) => h('tr', {}, h('td', { class: 'num nowrap' }, when(e.at)), h('td', {}, name(e)), h('td', {}, STATUS_LABEL[e.state]), h('td', {}, e.evidence || e.eligibilityEvidence || h('span', { class: 'muted' }, 'Nothing readable')))))))] : []));
  }
  await draw();
  return { el: h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Verification Status'), h('p', { class: 'muted' }, 'Only what Meta itself shows on its page. The extension never decides that you are verified.'))), box), update: (c) => { if (c.statusHistory || c.workflow) draw(); } };
}
