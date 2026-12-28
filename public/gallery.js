// Clicking a small picture shows it large. Without JavaScript the link simply opens it.
(() => {
  const gallery = document.querySelector('[data-gallery]');
  const big = gallery.querySelector('.big');
  gallery.addEventListener('click', (e) => {
    const link = e.target.closest('.thumbs a');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    big.width = link.dataset.width;
    big.height = link.dataset.height;
    big.src = link.href;
    gallery.querySelector('[aria-current]')?.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'true');
  });
})();
