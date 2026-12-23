// Einstieg: prüft die Voraussetzungen, zeigt den Ladefortschritt und startet die Anwendung.
import { App } from './app.js';

const $ = (id) => document.getElementById(id);

/** Verständliche Meldung statt leerer Seite. */
function fail(title, text) {
  $('loading').hidden = true;
  $('error').hidden = false;
  $('error-title').textContent = title;
  $('error-text').textContent = text;
}

function webgl2() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot() {
  clearTimeout(window.ladewache);
  if (!webgl2()) {
    fail('WebGL2 ist nicht verfügbar', 'Dieses Spiel braucht WebGL2. Aktualisiere den Browser und den Grafiktreiber und schalte die Hardwarebeschleunigung in den Browsereinstellungen ein. Getestet ist Chrome; aktuelle Versionen von Edge, Firefox und Safari bringen WebGL2 ebenfalls mit.');
    return;
  }
  const canvas = $('view');
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    fail('Die Grafikkarte hat die Verbindung verloren', 'Lade die Seite neu. Tritt das öfter auf, wähle in den Einstellungen eine niedrigere Grafikstufe.');
  });
  try {
    const app = new App(canvas);
    window.spiel = app;                          // Zugriff für Fehlersuche und automatische Tests
    await app.load((k, text) => {
      $('load-bar').style.width = `${Math.round(k * 100)}%`;
      $('load-text').textContent = text;
      // setTimeout statt requestAnimationFrame: läuft auch in Hintergrundregistern weiter
      return new Promise((r) => { setTimeout(r, 0); });
    });
    $('loading').hidden = true;
  } catch (err) {
    console.error(err);
    if (err.message === 'WEBGL2') fail('WebGL2 konnte nicht gestartet werden', 'Der Browser meldet WebGL2, öffnet aber keine Grafikausgabe. Schließe andere 3D-Seiten und lade neu.');
    else fail('Beim Laden ist ein Fehler aufgetreten', `${err.message}. Lade die Seite neu; einzelne Angaben stehen in der Browserkonsole.`);
  }
}

boot();
