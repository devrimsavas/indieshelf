// Shows every time in the visitor's own time zone. Without it the page says UTC.
(() => {
  const today = new Date(), tomorrow = new Date(Date.now() + 86_400_000);
  for (const time of document.querySelectorAll('time[data-at]')) {
    const at = new Date(time.dateTime);
    const day = at.toDateString() === today.toDateString() ? 'Today' : at.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : at.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    time.textContent = `${day}, ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
})();
