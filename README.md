# Letzte Zone

Battle-Royale-Shooter für den Browser: ein Mensch gegen bis zu 59 KI-Gegner, gebaut mit Three.js und WebGL2.
Kein Build-Schritt, keine Bild-, Modell- oder Tondateien. Alles entsteht beim Laden aus Code.

## Starten

Im Projektordner einen lokalen Server starten und <http://localhost:8080> öffnen:

```bash
node tools/server.mjs
```

Ohne Node.js geht auch:

```bash
python3 -m http.server 8080
```

Ein Doppelklick auf `index.html` genügt nicht, weil Browser ES-Module nur über einen Server laden.
Beim Start werden Three.js 0.187.0 und zwei Schriften von cdn.jsdelivr.net geladen. Empfohlen: Chrome oder Edge mit
eingeschalteter Hardwarebeschleunigung, dazu Tastatur und Maus oder ein Handy oder Tablet mit Touchscreen.

## Ziel

Aus dem Bus abspringen, Ausrüstung finden, in der schrumpfenden Zone bleiben und als letzte Person oder letztes Team stehen.

## Steuerung

| Taste | Wirkung |
| --- | --- |
| W A S D | Bewegen, im Fahrzeug fahren und lenken |
| Maus | Umsehen |
| Linke / rechte Maustaste | Feuern, werfen, heilen / zielen |
| Mausrad | Platz wechseln |
| R | Nachladen |
| E | Aufheben, Kiste öffnen |
| Tab | Inventar (ziehen, klicken, Rechtsklick legt ab) |
| Leertaste | Springen, aus dem Bus abspringen, Fallschirm öffnen, Handbremse |
| Strg / Y | Ducken / hinlegen (Y auf deutscher, Z auf englischer Tastatur) |
| Umschalt | Sprinten |
| F / C | Fahrzeug ein- und aussteigen / Sitzplatz wechseln |
| 1 bis 5 | Primär, Sekundär, Wurf, Heilung, Fäuste |
| M / Q | Karte / Blickziel markieren |
| B | Emote-Auswahl (halten) |
| V / G | Ego- oder Schulterkamera / Waffe ablegen |
| Esc | Pause |

Alle Tasten lassen sich in den Einstellungen ändern. Ducken schaltet um, statt gehalten zu werden, weil Strg+W in
Browsern den Tab schließt; auch das ist umstellbar.

### Touch

Auf Handy und Tablet erscheint die Touchsteuerung von selbst. Quer gehalten ist mehr zu sehen.

| Geste | Wirkung |
| --- | --- |
| Linker Daumen | Bewegen, fahren und lenken; weit nach vorn gezogen: sprinten |
| Rechts wischen | Umsehen, auch vom Feuerknopf aus |
| Knöpfe rechts | Feuern, zielen (schaltet um), springen, ducken, hinlegen, nachladen, markieren |
| Knöpfe oben links | Pause, Inventar, Kamera, Emotes |
| Antippen | Plätze unten: Waffe wählen; Minimap: Karte; Hinweis in der Mitte: abspringen, aufheben, einsteigen |

Empfindlichkeit, Größe der Tasten und Zielhilfe stehen in den Einstellungen. Touchgeräte beginnen auf der Grafikstufe „Niedrig“.

## Projektstruktur

```
letzte-zone/
├── index.html                 Einstieg, Importmap, Kurzanleitung, Fehlermeldungen
├── css/style.css              Menüs und HUD
├── js/
│   ├── main.js                WebGL2-Prüfung, Laden, Fehlerbehandlung
│   ├── app.js                 Zustände (Lobby, Spiel, Pause, Ergebnis), Hauptschleife
│   ├── cameraRig.js           Bus-, Flug-, Ego-, Schulter-, Fahrzeug- und Zuschauerkamera
│   ├── config.js              alle Spielwerte: Waffen, Gegenstände, Zone, Fahrzeuge, Schwierigkeit
│   ├── core/                  Mathematik und Zufall, Ereignisse, Einstellungen, Eingabe
│   ├── net/session.js         Schnittstelle zwischen Anwendung und Simulation
│   ├── sim/                   Spiellogik ohne Grafik und ohne Browser
│   │   ├── match.js           Ablauf, Aktionen, Schaden, Platzierung, Zustandsabbild
│   │   ├── movement.js        Laufen, Springen, Schwimmen, Fall und Fallschirm
│   │   ├── combat.js          Schuss, Ballistik, Durchschlag, Rückstoß, Granaten
│   │   ├── vehicles.js        Fahrphysik, Sitze, Aufprall, Explosion
│   │   ├── zone.js  loot.js  inventory.js  bus.js  actor.js
│   │   ├── ai/                Bot-Zustandsmaschine und Wegfindung
│   │   └── world/             Gelände, Orte und Straßen, Gebäude, Kollision
│   ├── render/                Darstellung: Himmel, Gelände, Wasser, Gras, Bäume, Gebäude, Figuren,
│   │                          Waffen, Fahrzeuge, Effekte, Nachbearbeitung, Grafikstufen
│   ├── audio/                 Klangerzeugung und Zuordnung von Ereignissen zu Klängen
│   └── ui/                    HUD, Minimap, Karte, Inventar, Menüs
├── tests/headless.mjs         vollständige Bot-Partien ohne Browser
└── tools/server.mjs           kleiner Entwicklungsserver ohne Abhängigkeiten
```

## Architektur

**Logik und Darstellung sind getrennt.** `js/sim` kennt weder Three.js noch den Browser und läuft deshalb auch in
Node.js. Die Simulation rechnet mit festen 60 Schritten pro Sekunde; die Darstellung interpoliert dazwischen, liest
den Zustand und hört auf Ereignisse. Sie verändert ihn nie.

**Mensch und Bot benutzen dieselbe Steuerung.** Beide erzeugen pro Schritt ein Befehlsobjekt (Bewegung, Blick, Feuer)
und dazu einzelne Aktionen wie „aufheben“ oder „einsteigen“. Bots sehen über Sichtlinien und hören Schüsse, Schritte
und Motoren mit einem Ortungsfehler, der mit der Entfernung wächst.

**Mehrspieler ist vorbereitet, aber nicht eingebaut.** `net/session.js` bietet `command`, `act` und `advance`. Eine
Netzwerkvariante müsste dieselben Methoden anbieten, Befehle an einen Server schicken und `match.snapshot()` empfangen.

**Kollision:** Figuren (Zylinder als Kapselnäherung) gegen Quader, Keile für Treppen und Dächer, Zylinder und Höhenfeld, beschleunigt durch
ein Raster. Schüsse, Sichtlinien und Schallschutz nutzen dasselbe Raster.

## Grafik

- **WebGL2 statt WebGPU:** läuft in allen aktuellen Browsern, und die Nachbearbeitung über EffectComposer ist dort ausgereift.
- **Licht:** physikalische Materialien, Himmel mit Atmosphärenstreuung, Umgebungslicht über PMREM aus genau diesem Himmel,
  bis zu drei Schattenkaskaden, Tageszeit-Zyklus mit Mond, Straßenlampen und Scheinwerfern.
- **Material:** 16 prozedurale Oberflächen in einem Textur-Array mit Farbe, Rauheit, Metallanteil und Normalen. Das spart Zeichenaufrufe.
- **Nachbearbeitung:** Umgebungsverdeckung, Höhennebel, Lichtstrahlen, Bloom, ACES-Tonwerte, Farbkorrektur, Vignette, SMAA oder FXAA.
- **Leistung:** Instanzen für Vegetation und Gegenstände, drei Detailstufen für Bäume, Sichtkegelprüfung, Pools für Partikel
  und Lichter, Shader-Vorwärmung im Ladebildschirm und eine Auflösung, die sich der Bildrate anpasst.

`PCFSoftShadowMap` gibt es in aktuellen Three.js-Versionen nicht mehr; `PCFShadowMap` filtert dort selbst weich.

## Prüfen

```bash
node tests/headless.mjs
```

Spielt je eine Partie Solo, Duo und Squad nur mit Bots und prüft Ablauf und Zustände.

## Bekannte Einschränkungen

- **Bildrate auf echter Hardware nicht gemessen.** Entwickelt und geprüft wurde mit einem Software-Renderer. Das Ziel von
  60 Bildern pro Sekunde ist unbestätigt. Bei Ruckeln hilft eine niedrigere Grafikstufe.
- Kein echter Mehrspielermodus.
- Bots bleiben im Erdgeschoss. Fahrzeuge nutzen sie nur als Teammitglied: Sie steigen bei dir ein, feuern vom Beifahrersitz
  und übernehmen das Steuer, wenn du den Platz wechselst.
- Türöffnungen haben keine beweglichen Türen. Kein Niederschlagen und Wiederbeleben, keine Versorgungsabwürfe.
- Wasser spiegelt Himmel und Umgebungslicht, nicht Gebäude und Bäume.
- Kein Gamepad. Die Touchsteuerung ist in Chromium mit simulierten Berührungen geprüft, nicht auf echten Geräten.

## Nächste Schritte

1. Auf echter Hardware messen und die Grafikstufen danach abstimmen.
2. Mehrspieler: `js/sim` auf einem Node.js-Server laufen lassen, Befehle per WebSocket senden, Zustand 20-mal pro Sekunde verteilen.
3. Eigene Figur vorhersagen und mit dem Serverstand abgleichen, andere Figuren verzögert interpolieren.
4. Treffer auf dem Server prüfen und dabei die Laufzeit der Schießenden zurückrechnen.
5. Bots Treppen und Fahrzeuge beibringen, danach Wiederbeleben und Versorgungsabwürfe.
