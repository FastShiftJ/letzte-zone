// Winzige DOM-Helfer für die Oberfläche.

/** Erzeugt ein Element. props: class, text, on<Ereignis>, sonst Attribute. */
export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.flat(2).filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}

/** Schreibt Text nur bei Änderung; spart Layoutarbeit in jedem Bild. */
export function setText(n, value) {
  const s = String(value);
  if (n.__t !== s) {
    n.__t = s;
    n.textContent = s;
  }
}

/** Setzt eine Stileigenschaft nur bei Änderung. */
export function setStyle(n, name, value) {
  const c = n.__s || (n.__s = {});
  if (c[name] !== value) {
    c[name] = value;
    n.style.setProperty(name, value);
  }
}

export function toggle(n, name, on) {
  const c = n.__c || (n.__c = {});
  if (c[name] !== !!on) {
    c[name] = !!on;
    n.classList.toggle(name, !!on);
  }
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Schließen-Knopf. Bei Touch reagiert er schon beim Loslassen: Wurde zuvor etwas gezogen und dabei neu aufgebaut,
 * verschluckt der Browser den nächsten Klick.
 */
export const closeButton = (id, fn) => el('button', {
  type: 'button', class: 'close', id, text: 'Schließen', onclick: fn, onpointerup: (e) => { if (e.pointerType !== 'mouse') fn(); },
});
