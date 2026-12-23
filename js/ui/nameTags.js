// Namen über den Figuren in der Lobby.
import { el, setText } from './dom.js';

export class NameTags {
  constructor(root) {
    this.root = root;
    this.tags = [];
  }

  /** people = [{ actor, name, color, note }]; eine leere Liste blendet alle aus. */
  set(people) {
    this.root.hidden = !people.length;
    this.root.replaceChildren();
    this.tags = people.map((p) => {
      const node = el('div', { class: 'name-tag' }, el('b', { text: p.name }), p.note && el('small', { text: p.note }));
      this.root.append(node);
      return { ...p, node };
    });
  }

  rename(actor, name) {
    const t = this.tags.find((q) => q.actor === actor);
    if (t) setText(t.node.firstChild, name);
  }

  /** Setzt die Schilder an die Bildschirmposition über den Köpfen. */
  update(camera) {
    const e = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements;
    for (const { actor: a, node } of this.tags) {
      const x = a.x, y = a.y + 1.86, z = a.z;
      const vx = e[0] * x + e[4] * y + e[8] * z + e[12], vy = e[1] * x + e[5] * y + e[9] * z + e[13], vz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const sx = ((p[0] * vx + p[8] * vz) / -vz) * 0.5 + 0.5, sy = 0.5 - ((p[5] * vy + p[9] * vz) / -vz) * 0.5;
      node.style.transform = `translate(${(sx * innerWidth).toFixed(1)}px, ${(sy * innerHeight).toFixed(1)}px) translate(-50%, -100%)`;
      node.style.visibility = vz < -0.3 ? '' : 'hidden';
    }
  }
}
