(() => {
  // A game that is still being made may not be online yet. The server checks the same.
  const link = document.querySelector('[data-link]');
  const stage = document.querySelector('[data-stage]');
  const need = () => { link.required = stage.value !== 'in_development'; };
  stage.addEventListener('change', need);
  need();

  // The copyright line, ready to copy. The server writes the same one on the game's page.
  const rights = document.querySelector('[data-rights]');
  const said = { reserved: ' All rights reserved.', open_source: ' Open source, see its license.', creative_commons: ' Creative Commons, see its license.' };
  const made = document.querySelector('[name=release]');
  const line = () => {
    const holder = rights.querySelector('[name=rightsHolder]').value.trim() || rights.dataset.name;
    const year = /^\d{4}/.exec(made.value)?.[0] ?? rights.dataset.year;
    rights.querySelector('output').textContent = `© ${year} ${holder}.${said[rights.querySelector('[name=rights]:checked')?.value] ?? ''}`;
  };
  rights.addEventListener('input', line);
  made.addEventListener('input', line);
  rights.querySelector('.line-out').hidden = false;
  line();
  const copy = rights.querySelector('button');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(rights.querySelector('output').textContent);
      copy.lastChild.textContent = 'Copied';
    } catch { getSelection().selectAllChildren(rights.querySelector('output')); } // then it can be copied by hand
    setTimeout(() => { copy.lastChild.textContent = 'Copy'; }, 2000);
  });

  // Shows the chosen pictures before they are sent.
  const files = document.querySelector('[data-preview]');
  if (files) {
    const row = document.createElement('div');
    row.className = 'row previews';
    files.closest('.field').append(row);
    files.addEventListener('change', () => {
      row.replaceChildren(...[...files.files].slice(0, 6).map((file) => {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.alt = file.name;
        img.onload = () => URL.revokeObjectURL(img.src);
        return img;
      }));
    });
  }

  // Tags and groups: turns what is separated by commas into buttons. The form still sends one plain text field.
  for (const field of document.querySelectorAll('[data-chips]')) {
    const input = field.querySelector('input');
    const sent = document.createElement('input');
    sent.type = 'hidden';
    sent.name = input.name;
    input.removeAttribute('name');
    const chips = document.createElement('div');
    chips.className = 'row chips';
    field.append(sent, chips);
    let list = [];

    const draw = () => {
      sent.value = [...list, input.value.trim()].filter(Boolean).join(', ');
      chips.replaceChildren(...list.map((name) => {
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'chip';
        tag.textContent = name;
        tag.setAttribute('aria-label', `Remove ${name}`);
        tag.addEventListener('click', () => { list = list.filter((n) => n !== name); draw(); input.focus(); });
        return tag;
      }));
    };
    const take = () => {
      for (const name of input.value.split(',').map((n) => n.trim()).filter(Boolean)) {
        if (list.length < 5 && !list.some((n) => n.toLowerCase() === name.toLowerCase())) list.push(name);
      }
      input.value = '';
      draw();
    };
    // "insertReplacementText": one was picked from the list, so there is no comma to wait for.
    input.addEventListener('input', (e) => { if (input.value.includes(',') || e.inputType === 'insertReplacementText') take(); else draw(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(); } });
    input.addEventListener('blur', take);
    take();
  }
})();
