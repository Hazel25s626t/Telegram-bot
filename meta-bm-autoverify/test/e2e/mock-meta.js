// A stand-in for Meta's pages, built with React controlled inputs and the kinds of controls Meta uses
// (div radios, portal dropdowns, a hidden file input, aria labels). It is not a copy of Meta's site.
const { useState, useEffect, createElement: e } = React;
const S = window.__server = { submits: 0, codes: 0, values: null, file: null, code: '' };
const q = new URLSearchParams(location.search);
const scenario = () => sessionStorage.scenario || 'happy';

function TextField({ label, value, onChange, placeholder, required, optional, id, type = 'text', disabled, error }) {
  return e('div', { style: { margin: '10px 0' } }, e('span', { id: id + '-l' }, label + (optional ? ' (optional)' : '')),
    e('div', null, e('input', { type, 'aria-labelledby': id + '-l', 'aria-describedby': error ? id + '-e' : undefined, 'aria-invalid': error ? 'true' : undefined, value, placeholder, disabled, 'aria-required': required ? 'true' : undefined, onChange: (ev) => onChange(ev.target.value) })),
    error ? e('div', { id: id + '-e' }, error) : null);
}
function DivRadio({ title, desc, on, pick }) {
  return e('div', { role: 'radio', 'aria-checked': on ? 'true' : 'false', tabIndex: 0, onClick: pick, style: { padding: 6, border: '1px solid #ccc', margin: 4 } }, e('div', null, title), e('div', { style: { fontSize: 11 } }, desc));
}
function Dropdown({ label, value, options, onChange }) {
  const [open, setOpen] = useState(false); const id = 'dd-' + label.replace(/\W/g, '');
  return e('div', { style: { margin: '10px 0' } }, e('div', { id: id + 'l' }, label),
    e('div', { role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': open, 'aria-labelledby': id + 'l', 'aria-controls': id + 'x', tabIndex: 0, onMouseDown: () => setTimeout(() => setOpen((o) => !o), 60), style: { border: '1px solid #888', padding: 6, width: 260 } }, value || 'Select'),
    open ? ReactDOM.createPortal(e('div', { role: 'listbox', id: id + 'x', style: { border: '1px solid #000', maxHeight: 120, overflow: 'auto', width: 260 } }, options.map((o) => e('div', { key: o, role: 'option', 'aria-selected': o === value, onClick: () => { onChange(o); setOpen(false); } }, o))), document.body) : null);
}
function Typeahead({ label, value, options, onChange }) {
  const [text, setText] = useState(value); const [open, setOpen] = useState(false);
  const hits = options.filter((o) => o.toLowerCase().startsWith(text.toLowerCase()));
  return e('div', { style: { margin: '10px 0' } }, e('label', { htmlFor: 'ta' }, label),
    e('input', { id: 'ta', role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'tal', 'aria-expanded': open, value: text, onFocus: () => setOpen(false), onChange: (ev) => { setText(ev.target.value); onChange(''); setTimeout(() => setOpen(true), 150); } }),
    open && text ? e('ul', { id: 'tal', role: 'listbox' }, hits.map((o) => e('li', { key: o, role: 'option', onMouseDown: () => { onChange(o); setText(o); setOpen(false); } }, o))) : null);
}
const Btn = ({ children, onClick, disabled }) => e('div', { role: 'button', tabIndex: 0, 'aria-disabled': disabled ? 'true' : undefined, onClick: disabled ? undefined : onClick, style: { display: 'inline-block', padding: '6px 14px', border: '1px solid #000', margin: 6 } }, children);

function Dialog({ finish, close }) {
  const [step, setStep] = useState('type'); const [f, setF] = useState({ country: '', state: '', phoneCode: '1' }); const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const go = (s) => () => setTimeout(() => setStep(s), 250);
  const nav = (next, off, label = 'Next', act) => e('div', null, e(Btn, { onClick: close }, 'Cancel'), e(Btn, { disabled: off, onClick: act || go(next) }, label));
  const page = {
    type: () => ['Select your business type', e('div', { role: 'radiogroup', 'aria-label': 'Select your business type' }, [['Corporation', 'Owned by shareholders'], ['Sole proprietorship', 'Owned and run by one person'], ['Partnership', 'Two or more owners'], ['Private company', 'Privately held'], ['Institution', 'Government or non-profit']].map(([t, d]) => e(DivRadio, { key: t, title: t, desc: d, on: f.type === t, pick: () => set('type')(t) }))), nav('details', !f.type)],
    details: () => ['Add business details', e(TextField, { id: 'tax', label: 'Business Tax ID/Registration Number', value: f.tax || '', onChange: set('tax'), required: true }), e(TextField, { id: 'nm', label: 'Business name', value: f.name ?? (scenario() === 'conflict' ? 'Meera Textiles Old' : ''), onChange: set('name'), required: true }), e(TextField, { id: 'alt', label: 'Alternative business name', optional: true, value: f.alt || '', onChange: set('alt') }), nav('address', !f.tax || !(f.name || scenario() === 'conflict'))],
    address: () => ['Add business address and phone', e(Dropdown, { label: 'Country', value: f.country, options: ['Bangladesh', 'India', 'Nepal'], onChange: set('country') }),
      f.country ? [e(TextField, { key: 1, id: 'st', label: 'Street address', value: f.street || '', onChange: set('street'), required: true }), e(TextField, { key: 2, id: 'ct', label: 'City', value: f.city || '', onChange: set('city'), required: true }), e(Typeahead, { key: 3, label: 'State/Province', value: f.state, options: ['Assam', 'Bihar', 'Goa'], onChange: set('state') }), e(TextField, { key: 4, id: 'zip', label: 'ZIP/Postal code', value: f.zip || '', onChange: set('zip'), required: true })] : null,
      e('label', null, 'Country code', e('select', { value: f.phoneCode, onChange: (ev) => set('phoneCode')(ev.target.value) }, e('option', { value: '1' }, 'US +1'), e('option', { value: '91' }, 'IN +91'))), e(TextField, { id: 'ph', label: 'Business phone number', type: 'tel', value: f.phone || '', onChange: set('phone'), required: true }),
      e(TextField, { id: 'web', label: 'Website', value: f.web || '', placeholder: 'https://', onChange: set('web'), required: true }), nav('docs', !(f.country && f.street && f.city && f.state && f.zip && f.phone && f.web))],
    docs: () => ['Upload supporting documents', e('p', null, 'Upload a document that shows your legal business name.'), e('input', { type: 'file', style: { display: 'none' }, accept: '.pdf,.jpg,.png', onChange: async (ev) => { const x = ev.target.files[0]; const b = new Uint8Array(await crypto.subtle.digest('SHA-256', await x.arrayBuffer())); S.file = { name: x.name, sha: [...b].map((v) => v.toString(16).padStart(2, '0')).join('') }; set('file')(x.name); } }), e(Btn, {}, 'Upload file'), f.file ? e('p', null, 'Uploaded: ' + f.file) : null, nav('confirm', !f.file)],
    confirm: () => ['Review your information', e('p', null, `${f.name}, ${f.street}, ${f.city}, ${f.state} ${f.zip}`), e('label', null, e('input', { type: 'checkbox', checked: !!f.agree, onChange: (ev) => set('agree')(ev.target.checked) }), 'I certify that this information is true and correct'), nav('contact', !f.agree, 'Submit', () => { S.submits++; S.values = f; go('contact')(); })],
    contact: () => ['Get a verification code', e('div', { role: 'radiogroup', 'aria-label': 'Choose a contact method' }, ['Text message', 'Phone call'].map((t) => e(DivRadio, { key: t, title: t, desc: 'To ' + f.phone, on: f.how === t, pick: () => set('how')(t) }))), nav('otp', !f.how, 'Send code', () => { S.codes++; go('otp')(); })],
    otp: () => ['Enter your code', e(TextField, { id: 'otp', label: 'Enter the 6-digit code', value: f.code || '', onChange: (v) => { S.code = v; set('code')(v); } }), err ? e('div', { role: 'alert' }, err) : null, nav('', (f.code || '').length !== 6, 'Next', () => (f.code === '246810' ? finish() : setErr('That code is not right.')))],
  }[step]();
  return e('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': page[0], style: { border: '2px solid #333', padding: 16, background: '#fff', position: 'relative' } }, e('h2', null, page[0]), ...page.slice(1).map((x, i) => e(React.Fragment, { key: step + i }, x)));
}
function Security() {
  const [status, setStatus] = useState({ happy: 'Unverified', conflict: 'Unverified', ineligible: 'Unverified', verified: 'Verified' }[scenario()] || 'Unverified'); const [open, setOpen] = useState(false); const [captcha, setCaptcha] = useState(scenario() === 'captcha');
  if (captcha) return e('div', null, e('h1', null, 'Security check'), e('p', null, 'Enter the characters you see in the picture to continue using this page.'), e('input', { 'aria-label': 'Enter the characters you see' }), e('button', { id: 'solve', onClick: () => setCaptcha(false) }, 'Continue'));
  const ok = scenario() !== 'ineligible';
  return e('div', null, e('h1', null, 'Security Center'),
    e('section', null, e('h2', null, 'Business verification'), e('p', null, 'Once your business is verified, you can access more Meta products.'), e('div', null, status), status === 'Unverified' ? e('div', null, ok ? 'Eligible for verification' : 'Ineligible for verification') : null, status === 'Unverified' ? e(Btn, { disabled: !ok, onClick: () => setOpen(true) }, 'Start verification') : null),
    e('section', null, e('h2', null, 'Two-factor authentication'), e('p', null, 'Verified by text message. Domain verified.')), e('section', null, e('h2', null, 'Get Meta Verified'), e('p', null, 'Subscribe to be verified with a badge.'), e(Btn, { onClick: () => { S.wrong = 1; } }, 'Subscribe')),
    open ? ReactDOM.createPortal(e(Dialog, { close: () => setOpen(false), finish: () => { setOpen(false); setStatus('In review'); } }), document.body) : null);
}
function BusinessInfo() {
  // Read-only until Edit. The happy scenario has editable fields; the others show nothing to fill.
  const [edit, setEdit] = useState(false); const [f, setF] = useState({ name: '', tax: '' });
  if (scenario() !== 'happy') return e('div', null, e('h1', null, 'Business portfolio info'), e('p', null, 'Business name: Meera Looms'));
  return e('div', null, e('h1', null, 'Business portfolio info'),
    edit ? e('div', null, e(TextField, { id: 'bn', label: 'Business name', value: f.name, onChange: (v) => setF((x) => ({ ...x, name: v })) }), e(TextField, { id: 'bt', label: 'Business Tax ID/Registration Number', value: f.tax, onChange: (v) => setF((x) => ({ ...x, tax: v })) }),
      e(Btn, { onClick: () => { S.info = f; location.assign('/latest/settings/security_center?business_id=' + (q.get('business_id') || '102938475610')); } }, 'Save'))
      : e('div', null, e('p', null, 'Business name: Meera Looms'), e(Btn, { onClick: () => setEdit(true) }, 'Edit')));
}
function App() {
  const [loaded, setLoaded] = useState(false); useEffect(() => { setTimeout(() => setLoaded(true), 500); }, []);
  const sec = location.pathname.endsWith('/security_center');
  const info = location.pathname.endsWith('/business_info');
  return e('div', null, e('nav', null, e('div', { role: 'button', 'aria-haspopup': 'menu', tabIndex: 0, style: { width: 220, padding: 8, border: '1px solid #999' } }, scenario() === 'other' ? 'Kosi Agro Foods' : 'Meera Looms'), e('input', { type: 'search', placeholder: 'Search' }), e('a', { href: '/latest/settings/security_center?business_id=' + (q.get('business_id') || '102938475610') }, 'Security Center')),
    loaded ? (sec ? e(Security) : info ? e(BusinessInfo) : e('main', null, e('h1', null, 'Settings'), e('p', null, 'Manage people, accounts and security for this business portfolio.'))) : e('p', null, 'Loading'));
}
if (q.get('scenario')) sessionStorage.scenario = q.get('scenario');
ReactDOM.createRoot(document.getElementById('root')).render(e(App));
