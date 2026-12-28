(() => {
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

  // Turns the comma separated groups into tags. The form still sends one plain text field.
  const field = document.querySelector('[data-groups]');
  const input = field.querySelector('input');
  const sent = document.createElement('input');
  sent.type = 'hidden';
  sent.name = input.name;
  input.removeAttribute('name');
  const tags = document.createElement('div');
  tags.className = 'row chips';
  field.append(sent, tags);
  let list = [];

  const draw = () => {
    sent.value = [...list, input.value.trim()].filter(Boolean).join(', ');
    tags.replaceChildren(...list.map((name) => {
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
  input.addEventListener('input', () => { if (input.value.includes(',')) take(); else draw(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(); } });
  input.addEventListener('blur', take);
  take();
})();
