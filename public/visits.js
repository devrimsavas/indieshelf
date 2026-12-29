// Counts one visit in GoatCounter. A small version of its count.js that leaves out everything after the ? in an address,
// because that can hold what someone searched for.
(() => {
  const counter = document.currentScript.dataset.counter;
  const from = document.referrer && new URL(document.referrer);
  const count = () => navigator.sendBeacon(`${counter}?${new URLSearchParams({
    p: location.pathname,
    t: document.title,
    r: from && from.origin !== location.origin ? from.origin + from.pathname : '',
    s: screen.width,
    b: navigator.webdriver ? 153 : 0, // the code GoatCounter uses for an automated browser
    rnd: Math.random().toString(36).slice(2, 7),
  })}`);
  // A tab opened in the background counts when it is looked at.
  if (document.visibilityState === 'visible') count();
  else document.addEventListener('visibilitychange', count, { once: true });
})();
