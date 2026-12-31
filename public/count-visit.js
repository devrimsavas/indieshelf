// Tells the site that this game's page was opened, and when someone goes on to the game. Only the creator sees the numbers.
(() => {
  if (navigator.webdriver) return; // an automated browser
  const send = (what) => navigator.sendBeacon(`${location.pathname.replace(/\/+$/, '')}/count/${what}`);
  const opened = () => send('opened');
  if (document.visibilityState === 'visible') opened();
  else document.addEventListener('visibilitychange', opened, { once: true });
  for (const link of document.querySelectorAll('a.play')) {
    link.addEventListener('click', () => send('went'));
    link.addEventListener('auxclick', (e) => { if (e.button === 1) send('went'); }); // opened in a new tab with the wheel
  }
})();
