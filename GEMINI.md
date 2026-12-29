# GEMINI.md — Verbindliche Projektdokumentation (Imperium Romanum / Chronicle Engine)

Diese Datei definiert die verbindlichen Regeln, Architektur-Invarianten und Arbeitsabläufe für alle Sessions im Repository `Romanum-Imperum`.

---

## 1. Sprache, Token-Effizienz & Vollautomatischer GitHub-Sync (Pflicht nach jeder Änderung)

- **Sprache & Stil:** Antworte, dokumentiere und kommentiere **immer auf Deutsch**. Halte Textantworten **extrem knapp und direkt** (ohne lange Einleitungen oder Wiederholungen) — Code-Qualität, Gründlichkeit bei Tests und die vollständige Umsetzung aller Anforderungen bleiben dabei unverändert hoch.
- **Kontext- & Token-Effizienz:** Nutze die im Repo installierten Skills (`.agents/skills/token-budget/SKILL.md` und `.agents/skills/context-compressor/SKILL.md`), um Dateien gezielt per Suche/Ausschnitt zu lesen statt unnötig komplett neu einzulesen.
- **Vollautomatische GitHub-Synchronisation (`main`):**
  - Führe nach jeder abgeschlossenen Änderung — sobald alle relevanten Tests/Checks grün sind — **ohne Rückfrage selbstständig** im Terminal folgende Schritte aus:
    ```bash
    git status
    git add -A
    git commit -m "<prägnante deutsche Beschreibung>"
    git pull --rebase origin main
    git push origin main
    ```
  - Zeige am Ende der Antwort kurz den ausgeführten **Commit-Hash** und die **Commit-Nachricht** zur Bestätigung an.
- **Automatischer GitHub-Sync nach Undo / Rollback (Pflicht):**
  - Ein lokales Undo im Editor/Client löst keinen eigenen Git-Push aus. Prüfe deshalb **zu Beginn jeder neuen Aufgabe bzw. bei Hinweis auf ein Undo** kurz `git status`:
  - Liegen nicht-committete Rücksetzungen gegenüber `HEAD` / `origin/main` vor (lokaler Arbeitsbaum wurde auf einen früheren Commit zurückgesetzt), übernimm diesen rückgesetzten Zustand **sofort selbstständig** als sauberen Rollback-Commit (`git add -A && git commit -m "Rückgängig: <Commit> auf Stand <Ziel-Commit> zurückgesetzt" && git pull --rebase origin main && git push origin main`) auf GitHub (`main`), statt ihn zu verwerfen — und fahre erst danach mit eventuellen neuen Änderungen fort.

---

## 2. Tech-Stack & Deployment (Zero-Build)

- **Striktes Zero-Build-Setup beibehalten:**
  - Reine ES-Module (`"type": "module"`), HTML5, CSS3 und lokal eingebundene Vendor-Bibliotheken (`./vendor/three/three.module.min.js`) mit ausschließlich relativen Pfaden in `index.html`.
  - **Kein Bundler, kein Transpiler, kein Build-Schritt** (kein Vite, Webpack, TypeScript-Compiler o. Ä.), damit das Spiel ohne Konfiguration **lokal** (`node scripts/serve.mjs` oder `python3 -m http.server 8080`), auf **GitHub Pages** (Branch `main`, Root `/`) und auf dem **Raspberry Pi** läuft.
- **Qualitätssicherung & Performance:**
  - **Tokensparende Test-Regel:**
    - **Reine UI-/3D-Änderungen:** Keine Node-Tests schreiben oder ausführen (nur Browser-Check).
    - **Logik-Änderungen:** Alte Sammel-Testdateien **nicht** öffnen; bei Bedarf nur eine kleine, isolierte Mini-Testdatei für das neue Feature anlegen (z. B. `tests/<feature>.test.js` / `tests/<feature>.test.mjs`).
    - **Test-Ausführung immer mit minimaler Ausgabe** (Gesamt-Suite `npm test` nur auf ausdrücklichen Wunsch):
      ```bash
      node --test --test-reporter=dot <neue-testdatei>
      ```
  - **WebGL Draw-Calls niedrig halten** (z. B. `InstancedMesh`, zusammengeführte Geometrien, `DataTexture`-Updates nur bei Dirty-Flag).
  - **Schatten nur über `src/map/shadowCache.js`:** Unbewegtes liegt in einer dauerhaften Schattenkarte, je Bild werden nur die Felder unter Bewegtem ersetzt. Neue bewegte Schattenwerfer (oder ihre Wurzelgruppe) mit `userData.shadowMoves = true` kennzeichnen; formt erst der Shader die Instanzen, zusätzlich `userData.shadowBounds` (Weltkugel) setzen. Schwenken darf nie die ganze Schattenkarte neu zeichnen.
  - **GC-Allokationen in Ticks minimieren** (Zero-GC-Schleifen in Basis-Ticks, keine unnötigen temporären Objekte/Arrays/Closures pro Tick, Dirty-Flags nutzen).

---

## 3. Verbindliche Spiel-Architektur (Chronicle Engine)

### 3.1 Strikte Trennung: 2D-Logik vs. 3D-Rendering
- **2D-Logik-Schicht** (muss vollständig ohne Browser/DOM/Three.js in Node.js lauffähig und testbar bleiben):
  - Karte & Geodaten: `src/map/mapGrid.js` (`isPassable`, `getTerrainHeight`, `gridToWorld`, `worldToGrid`), `src/map/italyGeography.js`, `src/map/terrainTypes.js`
  - Kartengröße 406×300: Der Weltnullpunkt liegt bei Italien, nicht in der Mitte (`originX`/`originZ`, `centerX`/`centerZ`, `edgeDistance`). Kernraum (120 Spalten ab `CORE_COL_0` = 136, 130 Zeilen ab `CORE_ROW_0` = 120, Westrand `CORE_X_0`, Nordrand `CORE_Z_0`) = handgebautes Italien; Spalten nie als Weltkoordinate benutzen. Spanien, Gallien, Maghreb, Balkan, Kleinasien, Levante, Ägypten, Libyen und Nordeuropa (bis 59,9° Nord) kommen aus `src/map/frontierData.js` (`scripts/bake-ostkarte.py`), Kennung `isFrontier`. Flüsse der erweiterten Karte (`FRONTIER_RIVERS`) laufen durch dieselbe Darstellung wie die italienischen; `fork` = Mündungsarm, Wegpunkte jenseits der Karte = Fluss kommt breit vom Rand.
  - Städte außerhalb: am Ende von `CITY_DEFINITIONS` erst 14 im Osten, dann 17 im Westen dann 29 im Norden (Darioritum zählt zum Westen) (`z < NORTH_Z`) (Reihenfolge Pflicht: Bodenshader und Bodenbemalung trennen die Teile bei `EAST_X`/`WEST_X`/`NORTH_Z`; höchstens 64 zusammen). Reiche `EASTERN_FACTIONS` = Makedonien, Griechische Poleis, Ptolemäer, Seleukiden; `WESTERN_FACTIONS` = Gallier, Keltiberer, Iberer, Lusitaner; `NORTHERN_FACTIONS` = 21 Völker aus `src/data/northernRealms.js`; zusammen `FRONTIER_FACTIONS`. Frei: Byzantion, Rhodos, Knossos, Massilia, Emporion, Mastia, Gades, Tingis, Iol, Londinium, Eblana, Din Eidyn, Gesoriacum, Truso. Heerestyp je Reich nur über `landArmyTypeOf`.
  - Wüstenrand: nur `desertEdge(x)` (folgt im Westen dem Atlas); der Shader nutzt denselben Verlauf (`atlasEdgeGlsl`).
  - Bodenfarbe, Wald und Äcker: nur über das Landschaftsschema `src/map/landCover.js` (Klima → Höhe → Wasser → Wald → Äcker). Rauschen franst Ränder aus, setzt aber nie eine eigene Farbfläche (sonst Tarnmuster). Boden-Shader und Gras lesen dieselbe Textur (`uLand`, `PAINT_GLSL`); Bäume stehen, wo `wood()` es vorgibt. Auch Gras, Büsche, Blüten und Schotter der Nahansicht (`detailLod.js`) fragen das Schema über `at()`. Olivenhaine (`orchard()`, Reihen) und Baumweiden (`pasture()`) füllen trockenes Land. Die Wüste behält ihre eigenen Töne.
  - Echte Höhen je Feld in Metern: `assets/karte/hoehenkarte.json` (`hoehe`, `gipfel`, Aufbau steht in der Datei; `scripts/bake-hoehenkarte.py`). Sichtbar wird sie über `src/map/mountainData.js` (`scripts/bake-gebirge.mjs`): gleiche Erosion und gleicher Maßstab wie die Alpen (`UNITS_PER_M` in `alpineRelief.js`), Italien etwas gedämpft. Reine Darstellung, `isPassable`/A* und die 2D-Höhen bleiben. Alpen und ihr Vorland (`foreland` in `landRelief.js`) nutzen weiter ihre eigenen Daten.
  - Wegfindung & Einheiten: `src/units/pathfinding.js`, `src/units/unitsModule.js`, `src/units/unitTypes.js`, `src/units/patrolZone.js`
  - Kriegsnebel: `src/fog/fogOfWar.js` (flaches `Uint8Array` pro Fraktion unter `gameState.factions[factionId].fogOfWar`)
  - Spielzustand & Fraktionen: `src/state/gameState.js`, `src/gameplay/campaignModule.js`, `src/gameplay/politicsModule.js`
- **3D-Rendering-Schicht** (konsumiert ausschließlich die 2D-Logik, hält keine autoritative Spiellogik):
  - Three.js Diorama: `src/map/mapRenderer3D.js`, `src/map/cameraController3D.js`, `src/map/riverRenderer.js`
  - Visuelle Overlays & Einheiten: `src/fog/fogRenderer.js`, `src/units/unitRenderer.js`, `src/units/patrolRenderer.js`

### 3.2 Zeitsystem & Pause-Stack
- Dateien: `src/core/engine.js`, `src/time/timeSystem.js`, `src/time/timeConfig.js`, `src/time/pauseStack.js`.
- **Strikte Trennung der Zeitebenen:**
  - `realDeltaTime`: Kamera, Viewport, UI, Auswahl, Befehle, Hover/Tooltips und DEV-Toggles — läuft **immer** weiter, auch bei pausierter Simulation.
  - `gameDeltaTime`: Gesamte Simulation — ist bei Pause strikt `0`, sonst `realDeltaTime * speedMultiplier * BASE_TIME_SCALE`.
- **Verbindliche Konstanten (`src/time/timeConfig.js`):**
  - `BASE_TIME_SCALE = 0.7` (Speed-Stufen `1×`, `2×`, `4×` per Hotkeys `1`/`2`/`3`)
  - Fixed-Tick-Accumulator:
    - **Basis-Tick:** `0.1s` Spielzeit (`BASE_TICK_INTERVAL = 0.1`)
    - **Tages-Tick:** alle `10` Basis-Ticks (`BASE_TICKS_PER_DAY = 10`)
    - **Politischer Tick:** alle `7` Tage (`DAYS_PER_POLITICAL_TICK = 7`)
- **Pause-Stack (`src/time/pauseStack.js`):**
  - Effektive Pause ergibt sich aus `isManualPaused || modalPauseCount > 0`.
  - Modals/Dilemmata dürfen `isManualPaused` niemals überschreiben oder beim Schließen eine manuelle Pause aufheben.

### 3.3 Determinismus & Multiplayer-Readiness
- **Kein `Math.random()` in der Simulation:** Ausschließlich den deterministischen Mulberry32-PRNG aus `src/core/prng.js` (`SeededPRNG`, Zustand in `gameState.prngState`) verwenden.
- **Integer-Ziel-Ticks statt Float-Timer:** Alle Cooldowns, Respawns, Kampf- und Repath-Intervalle strikt als ganzzahlige Ziel-Ticks (`baseTickCount + intervalTicks`) speichern.
- **Command-Pattern:** Alle Spieleraktionen (Bewegung, Abbruch, Patrouille, Angriff, Dilemma-Entscheidung, Klientel-Bindung, Senatsaktionen) müssen als schlichte, JSON-fähige Befehlsobjekte über `src/core/commandDispatcher.js` (`dispatchCommand` / `CommandDispatcher.dispatch`) abgewickelt werden.

### 3.4 Schutz bestehender Systeme
Folgende bestehende Systeme dürfen **nicht unaufgefordert überschrieben, vereinfacht oder entfernt** werden:
- **Zweistufiger Kriegsnebel:** `src/fog/fogOfWar.js` (`FOG_UNEXPLORED = 0`, `FOG_EXPLORED = 1`, `FOG_VISIBLE = 2`, Dirty-Flag-Recompute) inkl. 3D-Pergament-Shader (`src/fog/fogRenderer.js`) und nicht-destruktivem DEV-Toggle (Taste `F`, auch in Pause).
- **Curia Iulia & Politiksystem:** `src/gameplay/politicsModule.js`, `src/data/dilemmas.js`, `src/ui/curiaModal.js`, `src/ui/dilemmaModal.js` (30 Senatoren, Fraktionen Optimaten / Populares / Militaristen, Senatsmandat vs. persönliche Klientel-Armee, Kriegskasse/Treasury, Dilemma-Auto-Pause).
- **Kampagnen-Kreislauf & Fraktionen:** `src/gameplay/campaignModule.js` und `src/units/patrolZone.js` (Getreide-Karawane Syrakus–Ostia, Piraten, Barbaren, Abfang/Kampf sowie geplante/integrierte Karthago-Mechaniken).
- **Flüsse & Geodaten-Relief:** `src/map/italyGeography.js`, `src/map/mapGrid.js`, `src/map/riverRenderer.js` (Italien, Sizilien, Sardinien, Korsika, Alpenwall inkl. Pässe, Apennin, Flüsse wie Tiber/Po/Arno ohne Störung von `isPassable`/A*).

---

## 4. Projektstruktur (Kurzübersicht)

```text
Romanum-Imperum/
├── GEMINI.md                   # Verbindliche Projektregeln (diese Datei)
├── index.html                  # Zero-Build Einstiegspunkt (relative Pfade)
├── package.json                # Skripte: start, dev, test (keine Runtime-Deps)
├── scripts/serve.mjs           # Statischer Node-Webserver (lokal / Raspberry Pi)
├── assets/                     # models, textures, ui (Oberflächen-Bilder), fonts (OFL-Schriften)
├── styles/                     # tokens.css, base.css, ui.css, theme.css (Erscheinungsbild, zuletzt geladen)
├── vendor/three/               # Lokales Three.js ES-Modul (Zero-Build)
├── src/
│   ├── main.js                 # Bootstrap & Modulverdrahtung
│   ├── core/                   # engine.js, eventBus.js, prng.js, commandDispatcher.js
│   ├── time/                   # timeConfig.js, pauseStack.js, timeSystem.js
│   ├── state/                  # gameState.js
│   ├── map/                    # italyGeography.js, terrainTypes.js, mapGrid.js, mapModule.js,
│   │                           # mapRenderer3D.js, riverRenderer.js, tableRenderer.js, cameraController3D.js,
│   │                           # frontierData.js (erweiterte Karte), terrainTiles.js (Geländekacheln)
│   ├── fog/                    # fogOfWar.js, fogRenderer.js
│   ├── units/                  # unitTypes.js, pathfinding.js, patrolZone.js, unitsModule.js,
│   │                           # unitRenderer.js, patrolRenderer.js, unitInput.js
│   ├── gameplay/               # campaignModule.js, politicsModule.js
│   ├── data/                   # dilemmas.js
│   └── ui/                     # uiManager.js, hotkeyController.js, timeControlsBar.js,
│                               # pauseBanner.js, unitHud.js, curiaModal.js, dilemmaModal.js, giftModal.js
└── tests/                      # Node-Testsuite (9 *.test.mjs Dateien, 48 Tests)
```
