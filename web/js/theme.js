// Runs before the first paint so the theme never flashes. Choice: "system" (default), "light" or "dark".
(() => {
  const KEY = 'bloodfg.theme', root = document.documentElement, system = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = localStorage.getItem(KEY) || 'system'; } catch { /* private mode */ }
  const apply = () => {
    root.dataset.theme = choice === 'light' || choice === 'dark' ? choice : system.matches ? 'dark' : 'light';
    dispatchEvent(new Event('themechange'));
  };
  system.addEventListener('change', apply);
  window.bloodfgTheme = {
    get choice() { return choice; },
    set(v) { choice = v; try { localStorage.setItem(KEY, v); } catch { /* private mode */ } apply(); },
  };
  apply();
})();
