# Letzte Zone

Battle-Royale-Shooter für den Browser: allein oder mit bis zu drei Freunden gegen KI-Gegner, gebaut mit Three.js und WebGL2.
Zum Spielen ist kein Build-Schritt nötig, und es gibt keine Bild-, Modell- oder Tondateien. Alles entsteht beim Laden aus Code.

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
| E | Aufheben, Kiste öffnen, Mitspielern aufhelfen |
| Tab | Inventar (ziehen, klicken, Rechtsklick legt ab) |
| Leertaste | Springen, aus dem Bus abspringen, Fallschirm öffnen, Handbremse |
| Strg / Y | Ducken / hinlegen (Y auf deutscher, Z auf englischer Tastatur) |
| Umschalt | Sprinten |
| F / C | Fahrzeug ein- und aussteigen / Sitzplatz wechseln |
| 1 bis 3 | Waffen |
| 4 / 5 / 6 | Wurf / Heilung / Fäuste; erneut drücken blättert durch die Arten |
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
| Antippen | Plätze unten: Waffe wählen; Minimap: Karte; Hinweis in der Mitte: abspringen, aufheben, einsteigen, aufhelfen |

Empfindlichkeit, Größe der Tasten und Zielhilfe stehen in den Einstellungen. Touchgeräte beginnen auf der Grafikstufe „Niedrig“.

## Am Boden und Wiederbeleben

In Duo und Squad scheidet niemand sofort aus, solange noch jemand aus dem Team steht. Wer keine Lebenspunkte mehr hat, liegt
auf dem Rücken, kann langsam kriechen, aber nicht schießen, und verliert Kraft: beim ersten Mal 60 Sekunden lang, danach
40 und 25. Wer steht, geht hin und drückt E (Touch: Hinweis antippen). Aufhelfen dauert fünf Sekunden, Weglaufen bricht ab;
danach geht es mit 30 Lebenspunkten weiter. Bots helfen dir und einander ebenso. Liegt das ganze Team, ist es ausgeschieden.
Der Abschuss zählt für die Person, die jemanden zu Boden gebracht hat. Die Werte stehen in `config.js` unter `PLAYER.downed`.

## Mehrspieler

Bis zu vier Personen, ohne Anmeldung. **Das geht nur auf der Adresse, auf der auch der Cloudflare-Worker läuft**, nicht über
GitHub Pages oder `tools/server.mjs`; dort meldet das Spiel „Vermittler nicht erreichbar“ und bleibt allein spielbar.

1. In der Lobby „Raum erstellen“ antippen und den Link teilen, oder den vierstelligen Raumcode nennen.
2. Wer den Link öffnet, ist verbunden und steht mit Namen und Kleidung in der Lobby neben den anderen.
3. Der Gastgeber wählt Modus, Gegner und Tageszeit und startet für alle. Auf Touchgeräten geht es sofort los, am Rechner
   fehlt noch ein Klick, weil der Browser den Mausfang sonst nicht erlaubt.

Solo heißt jeder gegen jeden, Duo setzt die ersten beiden und die nächsten beiden zusammen, in Squad seid ihr ein Team.
Wer später dazukommt, übernimmt die Figur eines Bots; geht jemand, spielt ein Bot weiter. Die Partie rechnet der Browser des
Gastgebers. Wechselt er während der Partie den Tab oder schließt er ihn, ist sie für alle vorbei. In der Lobby darf er den Tab
wechseln, um den Link zu verschicken. Die Vorgaben eines Raums werden nicht gespeichert.

### Auf Cloudflare veröffentlichen

Nötig sind Node.js und ein Cloudflare-Konto. Im Projektordner:

```bash
npm install
```

```bash
npm run build
```

```bash
npx wrangler deploy
```

Beim ersten Mal öffnet `wrangler` den Browser zur Anmeldung und nennt am Ende die Adresse des Spiels
(`https://letzte-zone.<dein-name>.workers.dev`). Ohne eigenen Rechner geht es auch über das Cloudflare-Dashboard: Unter „Workers“
das GitHub-Repository verbinden, als Build-Befehl `npm run build` und als Deploy-Befehl `npx wrangler deploy` eintragen.

Lokal ausprobieren, dann <http://localhost:8787> öffnen:

```bash
npm run dev
```

Kostenlose Cloudflare-Konten haben ein Tageskontingent an Anfragen. Über WebSocket reicht es weit. Der HTTP-Ersatzweg
braucht je Person etwa 10 Anfragen in der Sekunde, fast alle zum Senden, und kann es in langen Runden aufbrauchen.
In Netzen, die auch Dauerverbindungen zurückhalten, sind es etwa 20.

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
│   ├── net/                   Mehrspieler
│   │   ├── session.js         Schnittstelle zwischen Anwendung und Simulation
│   │   ├── relaySocket.js     WebSocket mit automatischem Wechsel auf HTTP (Dauerverbindung, sonst Abfragen)
│   │   ├── room.js            Raumcode, Verbindungsaufbau, Zerlegen großer Nachrichten, Fehlertexte
│   │   ├── party.js           Teilnehmer, Vorgaben, Start, Beitritt und Weggang
│   │   ├── hostSession.js  remoteSession.js   Partie beim Gastgeber und beim Mitspieler
│   │   └── codec.js  puppet.js                Kurzformat und flüssiges Nachführen fremder Figuren
│   ├── sim/                   Spiellogik ohne Grafik und ohne Browser
│   │   ├── match.js           Ablauf, Aktionen, Schaden, Am Boden, Platzierung
│   │   ├── movement.js        Laufen, Springen, Schwimmen, Fall und Fallschirm
│   │   ├── combat.js          Schuss, Ballistik, Durchschlag, Rückstoß, Granaten
│   │   ├── vehicles.js        Fahrphysik, Sitze, Aufprall, Explosion
│   │   ├── zone.js  loot.js  inventory.js  bus.js  actor.js
│   │   ├── ai/                Bot-Zustandsmaschine und Wegfindung
│   │   └── world/             Gelände, Orte und Straßen, Gebäude, Kollision
│   ├── render/                Darstellung: Himmel, Gelände, Wasser, Gras, Bäume, Gebäude, Figuren,
│   │                          Waffen, Fahrzeuge, Effekte, Nachbearbeitung, Grafikstufen
│   ├── audio/                 Klangerzeugung und Zuordnung von Ereignissen zu Klängen
│   └── ui/                    HUD, Minimap, Karte, Inventar, Menüs, Namen in der Lobby
├── worker/index.ts            Cloudflare-Worker und Durable Object: reiner Vermittler je Raumcode
├── wrangler.jsonc             Einstellungen für Cloudflare
├── tests/                     Bot-Partien, Mehrspieler-Partien und einzelne Aktionen, alles ohne Browser
└── tools/                     Entwicklungsserver ohne Abhängigkeiten, Zusammenstellen von dist/
```

## Architektur

**Logik und Darstellung sind getrennt.** `js/sim` kennt weder Three.js noch den Browser und läuft deshalb auch in
Node.js. Die Simulation rechnet mit festen 60 Schritten pro Sekunde; die Darstellung interpoliert dazwischen, liest
den Zustand und hört auf Ereignisse. Sie verändert ihn nie.

**Mensch und Bot benutzen dieselbe Steuerung.** Beide erzeugen pro Schritt ein Befehlsobjekt (Bewegung, Blick, Feuer)
und dazu einzelne Aktionen wie „aufheben“ oder „einsteigen“. Bots sehen über Sichtlinien und hören Schüsse, Schritte
und Motoren mit einem Ortungsfehler, der mit der Entfernung wächst.

**Mehrspieler: Der Gastgeber entscheidet.** Alle sind nur mit seinem Browser verbunden, der Worker reicht Nachrichten durch.
Die eigene Figur läuft, schießt und fährt sofort auf dem eigenen Rechner; Beute, Schaden, Zone, Bots und Fahrzeugplätze
bestimmt der Gastgeber. Beim Beitritt kommt der ganze Zustand (Startwert, Beute, Kisten, Scheiben, Figuren), danach etwa
zehn Lagemeldungen je Sekunde und einzelne Ereignisse. Fremde Figuren werden leicht verzögert und dadurch flüssig gezeigt.
Kommt in 4,5 Sekunden keine WebSocket-Antwort, wechselt die Verbindung auf gewöhnliches HTTP: Empfangen wird
über eine offene Dauerverbindung (`/h/stream`, Server-Sent Events), gesendet in Bündeln. Bleibt die Dauerverbindung stumm oder
reißt sie immer wieder ab, fragt der Browser stattdessen nach (`/h/poll`). Sendungen sind nummeriert und werden bis zur
Bestätigung aufbewahrt, deshalb geht beim Wechsel nichts verloren. Alle Wege lassen sich in einem Raum mischen.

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

```bash
node tests/multiplayer.mjs squad 7
```

Eine ganze Partie mit Gastgeber und drei Mitspielern bei schwankender Laufzeit, samt Weggang und Beitritt. Am Ende müssen alle
dasselbe Ergebnis haben.

```bash
node tests/actions.mjs
```

Prüft jede Aktion in beide Richtungen: Aufheben, Treffer, Granaten, Kisten, Glas, Fahrzeuge, Aufhelfen, Weggang.

```bash
node tests/rules.mjs
```

Prüft Heilen und Schild, die drei Waffenplätze und dass Bots in der Nähe eines Menschen auch einander bekämpfen.

## Bekannte Einschränkungen

- **Bildrate auf echter Hardware nicht gemessen.** Entwickelt und geprüft wurde mit einem Software-Renderer. Das Ziel von
  60 Bildern pro Sekunde ist unbestätigt. Bei Ruckeln hilft eine niedrigere Grafikstufe.
- Mehrspieler ist lokal mit `wrangler dev` und bis zu fünf Browsern geprüft, nicht im echten Cloudflare-Netz und nicht zwischen
  echten Geräten. Der Gastgeber braucht das schnellste Gerät; fällt er aus, endet die Partie. Mitspieler melden ihre Treffer
  selbst, der Gastgeber prüft sie nur grob. Gegen Schummeln unter Fremden schützt das nicht.
- Bots bleiben im Erdgeschoss. Autos nehmen sie vor allem, wenn die nächste Zone weit weg ist; aus dem fahrenden Auto
  schießen nur ihre Mitfahrer.
- Türöffnungen haben keine beweglichen Türen. Keine Versorgungsabwürfe.
- Wasser spiegelt Himmel und Umgebungslicht, nicht Gebäude und Bäume.
- Kein Gamepad. Die Touchsteuerung ist in Chromium mit simulierten Berührungen geprüft, nicht auf echten Geräten.

## Nächste Schritte

1. Auf echter Hardware messen und die Grafikstufen danach abstimmen.
2. Mehrspieler zwischen echten Geräten ausprobieren, Verzögerung und Datenmenge danach abstimmen.
3. Übergabe an einen anderen Gastgeber, wenn der bisherige geht.
4. Für Spiele unter Fremden: `js/sim` auf einem Server rechnen lassen und Treffer dort prüfen.
5. Bots Treppen beibringen, danach Versorgungsabwürfe.
