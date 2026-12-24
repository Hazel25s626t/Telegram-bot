// Runs before the first paint so the page never flashes the wrong theme.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => { const t = localStorage.getItem('theme') || 'system'; document.documentElement.dataset.theme = t === 'system' ? (dark.matches ? 'dark' : 'light') : t; };
  apply();
  dark.addEventListener('change', apply);
  addEventListener('storage', apply);
  globalThis.setTheme = (t) => { localStorage.setItem('theme', t); apply(); };
  if (new URLSearchParams(location.search).get('view') === 'tab' || location.pathname.endsWith('options.html')) document.documentElement.classList.add('in-tab');
})();
