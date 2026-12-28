// Runs in <head>, before the page is drawn, so the wrong theme never flashes.
(() => {
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem('theme'); } catch { /* storage is off */ }
  root.dataset.theme = saved === 'dark' || saved === 'light' ? saved : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  // Grid or list, also known before the first game is drawn.
  try { root.dataset.view = localStorage.getItem('view') === 'list' ? 'list' : 'grid'; } catch { root.dataset.view = 'grid'; }

  root.dataset.js = '';

  document.addEventListener('DOMContentLoaded', () => {
    const menu = document.getElementById('menu');
    menu.addEventListener('click', () => { menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true')); });

    const button = document.getElementById('theme');
    const label = () => { button.title = button.lastElementChild.textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode'; };
    button.hidden = false;
    label();
    button.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch { /* storage is off */ }
      label();
    });
  });
})();
