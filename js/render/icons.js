// Gegenstandsbilder für Inventar und Schnellleiste: einmalig aus den 3D-Modellen gerendert.
import * as THREE from 'three';
import { GUN_KINDS } from '../config.js';
import { itemGeometries } from './itemModels.js';

const W = 192, H = 112;

/** Liefert { kind: dataURL }. */
export function renderIcons(renderer, materials) {
  const scene = new THREE.Scene();
  const key = new THREE.DirectionalLight(0xfff2e0, 3.6);
  key.position.set(3, 5, 2);
  const rim = new THREE.DirectionalLight(0xbfd8ff, 2.2);
  rim.position.set(-3, 2, -4);
  scene.add(key, rim, new THREE.HemisphereLight(0xdfeaff, 0x6b665c, 2.4));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
  const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
  const pixels = new Uint16Array(W * H * 4);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const image = g.createImageData(W, H);
  const mesh = new THREE.Mesh(undefined, materials.surface);
  scene.add(mesh);
  const box = new THREE.Box3(), size = new THREE.Vector3(), mid = new THREE.Vector3();
  const clear = renderer.getClearColor(new THREE.Color()).clone(), alpha = renderer.getClearAlpha();
  const auto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  const out = {};
  const half = THREE.DataUtils.fromHalfFloat;
  for (const [kind, { geometry }] of Object.entries(itemGeometries())) {
    mesh.geometry = geometry;
    const gun = GUN_KINDS.includes(kind);
    // Waffen exakt im Profil, übrige Gegenstände leicht von oben
    camera.position.set(...(gun ? [4, 0.35, 0] : [2.6, 1.7, 3]));
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    box.makeEmpty();
    const p = geometry.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(camera.matrixWorldInverse));
    box.getSize(size);
    box.getCenter(mid);
    const s = Math.max(size.x / W, size.y / H) * 1.1;
    camera.left = mid.x - (s * W) / 2;
    camera.right = mid.x + (s * W) / 2;
    camera.bottom = mid.y - (s * H) / 2;
    camera.top = mid.y + (s * H) / 2;
    camera.updateProjectionMatrix();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, W, H, pixels);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const a = ((H - 1 - y) * W + x) * 4, b = (y * W + x) * 4;
        const k = half(pixels[a + 3]);
        for (let c = 0; c < 3; c++) {
          const l = k > 0 ? Math.max(0, half(pixels[a + c]) / k) : 0;
          image.data[b + c] = 255 * Math.min(1, (l / (l + 0.55)) * 1.4) ** (1 / 2.2);
        }
        image.data[b + 3] = 255 * Math.min(1, k);
      }
    }
    g.putImageData(image, 0, 0);
    out[kind] = canvas.toDataURL('image/png');
  }
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear, alpha);
  renderer.shadowMap.autoUpdate = auto;
  target.dispose();
  return out;
}
