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
    const chosen = [...new FormData(filters)].filter(([k, v]) => v && !(k === 'sort' && v === 'added'));
    location.assign(chosen.length ? `/games?${new URLSearchParams(chosen)}` : '/games');
  });
})();
