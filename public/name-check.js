// Tells people while they type whether a name is free, and offers others if not.
(() => {
  const field = document.querySelector('[data-name-check]');
  const input = field.querySelector('input');
  const status = field.querySelector('.status');
  const suggestions = field.querySelector('.suggestions');
  let timer;
  let latest = 0;

  const show = (state, message, names) => {
    status.dataset.state = state;
    status.textContent = message;
    suggestions.replaceChildren(...names.map((name) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button';
      button.textContent = name;
      return button;
    }));
  };

  const check = async () => {
    const id = ++latest;
    const name = input.value.trim();
    if (!name) return show('', '', []);
    try {
      const res = await fetch(`/names/check?name=${encodeURIComponent(name)}`);
      if (!res.ok) return;
      const result = await res.json();
      if (id === latest) show(result.ok ? 'ok' : 'bad', result.message, result.suggestions); // ignore answers that arrive late
    } catch { /* offline: the server checks again when the form is sent */ }
  };

  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(check, 250); });
  suggestions.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    input.value = button.textContent;
    input.focus();
    check();
  });
})();
