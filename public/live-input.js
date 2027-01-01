// Runs inside the game. Turns what the player far away does into ordinary mouse and key events on the game's own page.
// It can do nothing else: no other page, no file and no program is within its reach.
(() => {
  if (window.parent === window) return;
  const held = new Map(); // keys that are down
  let over = null, pressed = null, captured = null, at = { x: 0, y: 0 }, buttons = 0;

  // A game may ask that all moves go to one element. The browser refuses that for a pointer it does not know.
  const capture = Element.prototype.setPointerCapture, release = Element.prototype.releasePointerCapture;
  Element.prototype.setPointerCapture = function (id) { if (buttons) captured = this; else capture.call(this, id); };
  Element.prototype.releasePointerCapture = function (id) { if (captured) captured = null; else release.call(this, id); };

  const place = (p) => { at = { x: Math.min(1, Math.max(0, Number(p.x) || 0)) * innerWidth, y: Math.min(1, Math.max(0, Number(p.y) || 0)) * innerHeight }; };
  const under = () => captured ?? document.elementFromPoint(at.x, at.y) ?? document.body;
  const fire = (target, type, extra = {}) => {
    const pointer = type.startsWith('pointer');
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y, buttons, ...extra };
    return target.dispatchEvent(pointer ? new PointerEvent(type, { pointerId: 1, isPrimary: true, pointerType: extra.touch ? 'touch' : 'mouse', pressure: buttons ? 0.5 : 0, ...init }) : new MouseEvent(type, init));
  };
  const both = (target, type, extra) => { const go = fire(target, `pointer${type}`, extra); return fire(target, `mouse${type}`, extra) && go; };
  const parents = (node) => { const all = []; for (let n = node; n; n = n.parentElement) all.push(n); return all; };

  function move(m) {
    place(m.move);
    const target = under();
    if (target !== over) {
      const [from, to] = [parents(over), parents(target)];
      if (over?.isConnected) { both(over, 'out', { relatedTarget: target }); for (const n of from) if (!to.includes(n)) both(n, 'leave', { bubbles: false }); }
      both(target, 'over', { relatedTarget: over });
      for (const n of to.reverse()) if (!from.includes(n)) both(n, 'enter', { bubbles: false });
      over = target;
    }
    both(target, 'move', { touch: m.touch });
  }
  // A finger is wider than a small button far away. If it lands just beside one, the button is meant.
  let shift = { x: 0, y: 0 };
  const pressable = (node) => node?.closest('button, a[href], input, select, textarea, label, summary, [role=button], [onclick]') ?? (node && getComputedStyle(node).cursor === 'pointer' ? node : null);
  function aim(p) {
    shift = { x: 0, y: 0 };
    place(p);
    const reach = Math.min(0.12, Number(p.near) || 0) * innerWidth;
    if (!reach || pressable(under())) return;
    for (const part of [0.35, 0.7, 1]) for (let i = 0; i < 12; i++) {
      const [x, y] = [Math.cos(i * Math.PI / 6) * reach * part, Math.sin(i * Math.PI / 6) * reach * part];
      if (pressable(document.elementFromPoint(at.x + x, at.y + y))) { shift = { x: x / innerWidth, y: y / innerHeight }; return; }
    }
  }
  const moved = (p) => ({ ...p, x: Number(p.x) + shift.x, y: Number(p.y) + shift.y });

  function down(m) {
    aim(m.down);
    move({ move: moved(m.down), touch: m.touch });
    const button = [0, 1, 2].includes(m.button) ? m.button : 0;
    buttons |= [1, 4, 2][button];
    pressed = under();
    if (both(pressed, 'down', { button, touch: m.touch, detail: 1 })) {
      const field = pressed.closest('a[href], button, input, select, textarea, [tabindex], [contenteditable]');
      if (field) field.focus({ preventScroll: true }); else document.activeElement?.blur?.();
    }
  }
  function up(m) {
    if (!buttons) return;
    place(moved(m.up));
    shift = { x: 0, y: 0 };
    const button = [0, 1, 2].includes(m.button) ? m.button : 0;
    const target = under();
    buttons &= ~[1, 4, 2][button];
    both(target, 'up', { button, touch: m.touch, detail: 1 });
    captured = null;
    // A click belongs to the nearest element that saw both the press and the release.
    const shared = pressed && parents(pressed).find((n) => n.contains(target));
    if (shared?.isConnected) fire(shared, button === 0 ? 'click' : button === 2 ? 'contextmenu' : 'auxclick', { button, detail: 1 });
    pressed = null;
  }
  const CODES = { Enter: 13, Escape: 27, ' ': 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Backspace: 8, Tab: 9, Shift: 16, Delete: 46 };
  function key(type, name, m) {
    const number = CODES[name] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0);
    const target = document.activeElement ?? document.body;
    const go = target.dispatchEvent(new KeyboardEvent(type, { key: name, code: String(m.code ?? ''), keyCode: number, which: number, shiftKey: Boolean(m.shift), repeat: Boolean(m.repeat), bubbles: true, cancelable: true, composed: true, view: window }));
    if (type !== 'keydown') return void held.delete(m.code);
    held.set(m.code, name);
    if (!go) return;
    // What the browser itself would do with a real key.
    if (target.matches('input, textarea, [contenteditable]')) {
      if (name.length === 1) document.execCommand('insertText', false, name);
      else if (name === 'Backspace') document.execCommand('delete');
    } else if ((name === 'Enter' || name === ' ') && target.matches('button, a[href], summary')) target.click();
  }
  function wheel(m) {
    place(m.wheel);
    const [dx, dy] = [Number(m.dx) || 0, Number(m.dy) || 0];
    const target = under();
    if (!target.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: dy, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true, composed: true, view: window }))) return;
    const box = parents(target).find((n) => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY));
    (box ?? document.scrollingElement)?.scrollBy(dx, dy);
  }
  function letGo() {
    for (const [code, name] of [...held]) key('keyup', name, { code });
    for (const button of [0, 1, 2]) if (buttons & [1, 4, 2][button]) { buttons &= ~[1, 4, 2][button]; both(under(), 'up', { button }); }
    pressed = captured = null;
  }

  addEventListener('message', (e) => {
    const m = e.source === window.parent && e.origin === location.origin ? e.data?.indieShelf : null;
    if (!m) return;
    if (m.move) move({ ...m, move: moved(m.move) });
    else if (m.down) down(m);
    else if (m.up) up(m);
    else if (m.wheel) wheel(m);
    else if (typeof m.keydown === 'string') key('keydown', m.keydown, m);
    else if (typeof m.keyup === 'string') key('keyup', m.keyup, m);
    else if (m.release) letGo();
  });
})();
