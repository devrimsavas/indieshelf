// The Grid / List switch, and filters that work as soon as one is changed.
(() => {
  const root = document.documentElement;
  for (const box of document.querySelectorAll('[data-view-switch]')) {
    const show = () => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.value === root.dataset.view)); };
    box.hidden = false;
    show();
    box.addEventListener('click', (e) => {
      const button = e.target.closest('button');
      if (!button) return;
      root.dataset.view = button.value;
      try { localStorage.setItem('view', button.value); } catch { /* storage is off */ }
      show();
    });
  }

  const filters = document.querySelector('[data-auto-submit]');
  filters?.addEventListener('change', (e) => {
    if (e.target.type === 'date' && e.target.value && e.target.value < '2000') return; // the year is still being typed
    const chosen = [...new FormData(filters)].filter(([k, v]) => v && !(k === 'sort' && v === 'random'));
    location.assign(chosen.length ? `/games?${new URLSearchParams(chosen)}` : '/games');
  });
})();

// Lists in random order are mixed again on every visit. Only someone who opens a game, or saves one, and comes back finds
// the same order: the address remembers it at that moment, and forgets it once they are back, so a reload mixes again.
(() => {
  const { mix } = document.currentScript.dataset;
  if (!mix) return;
  const address = (change) => {
    const url = new URL(location.href);
    change(url.searchParams);
    history.replaceState(history.state, '', url);
  };
  const forget = () => { if (!new URLSearchParams(location.search).has('page')) address((q) => q.delete('mix')); };
  const remember = (e) => { if (e.target.closest('.games')) address((q) => q.set('mix', mix)); };
  forget();
  addEventListener('pageshow', forget); // a page the browser kept as it was
  addEventListener('click', (e) => { if (e.target.closest('a')) remember(e); });
  addEventListener('submit', remember);
})();
