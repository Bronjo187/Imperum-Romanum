# IMPERIUM ROMANUM – Vollständige Aufgaben-, Bugfix- & Ausbau-Spezifikation

> **Anweisung für Claude:** Diese Markdown-Datei ist deine vollständige, selbsttragende Arbeitsgrundlage im Repository `Romanum-Imperum`. Lies zuerst ausschließlich `GEMINI.md` und diese Datei (`IMPERIUM_ROMANUM_AUFGABEN_UND_FIXES.md`) sowie `git log -n 10 --oneline` (kein globales Repo-Scanning).
> **Ausführungs-Modus:**
> - Wenn du als **einzelner großer Auftrag** gestartet wirst, arbeite die Aufgabenblöcke (`Teil 1` bis `Teil 5`) sauber von oben nach unten in klaren, logisch getrennten Commits ab (oder – falls du über *Geplante Aufgaben* läufst – pro Start jeweils exakt den nächsten noch nicht gemergten `Teil X` auf einem eigenen Feature-Branch `feat/...` mit PR gegen `main` und `gh pr merge --auto --merge`).
> - Alle Anforderungen, Maße, Farben, SVG-Piktogramme und Formeln sind hier direkt ausgeschrieben – du brauchst keine externen Dokumente.

---

## 0. Unverrückbare Architektur- & Schutzregeln (`GEMINI.md`)

1. **Zero-Build-Setup:** Reines ES-Module-JavaScript ohne Bundler/Transpiler (lauffähig auf `localhost:8080`, GitHub Pages und Raspberry Pi).
2. **Strikte 2D/3D-Trennung:**
   - Alle Spielregeln, Karten-Queries (`isPassable`, `getTerrainHeight`, `gridToWorld`, `worldToGrid`), Kämpfe, Wirtschaft, Forschung, Politik und KI liegen ausschließlich in den 2D-Modulen (`gameplayLoop.js`, `commandDispatcher.js`, `unitsModule.js`, `buildingsModule.js`, `researchModule.js`, `politicsModule.js`, `diplomacyModule.js`, `heroesModule.js`, `campaignModule.js`, `fogOfWar.js`).
   - 3D-Renderer (`terrainRenderer.js`, `cityRenderer.js`, `unitRenderer.js`, `fogRenderer.js` etc.) lesen nur den Zustand und verändern niemals Spielzustand-Daten.
3. **Chronicle Engine & Zeitsystem:**
   - Strikte Trennung zwischen `realDeltaTime` (Kamera, UI, Hover-Tooltips, Befehle auch im Pause-Modus) und `gameDeltaTime` (Simulation mit `BASE_TIME_SCALE = 0.7`).
   - Fixed-Tick-Accumulator: `0,1 s` Basis-Tick (`10` Basis-Ticks = `1` Tages-Tick; `70` Basis-Ticks = `1` Politischer Tick).
   - Pause-Stack: `isPaused = isManualPaused || modalPauseCount > 0`. Jedes Modal erhöht `modalPauseCount` beim Öffnen und dekrementiert es beim Schließen.
4. **Determinismus & Savegame-Sicherheit:**
   - **Verbot von `Math.random()`** in der gesamten 2D-Logik – ausschließlich `prng.js` verwenden.
   - Alle Timer, Bauzeiten, Forschungsdauern, Mandate und Cooldowns als **Integer-Ziel-Ticks** (`readyAtBaseTick`, `expiresAtBaseTick`) speichern.
   - Alle Spieler- und KI-Aktionen als JSON-Commands über `dispatchCommand()`.
   - Alt-State-Kompatibilität über sichere Default-Fallbacks bewahren.
5. **Performance- & Test-Regeln:**
   - WebGL Draw-Calls niedrig halten (`THREE.InstancedMesh` für wiederkehrende 3D-Elemente) und Geometrien/Materialien bei Updates mit `.dispose()` aufräumen.
   - Keine Objekt-/Array-Neuerzeugungen (`filter`, `map`, `new THREE.Vector3`) in Hot-Loops der Basis-Ticks.
   - Bei 2D-Logik-Änderungen vor dem Push einmalig `node --test --test-reporter=dot` lokal ausführen und eventuelle Fehler sofort beheben; bei reinen UI-/3D-Änderungen keine lokalen Node-Tests ausführen.

---

## Teil 1 (Priorität 1 – Bugfix): Top-Navigation (Erlenmeyer-Kolben & Abstände) + Forschungsfenster-Redesign

* **Ziel-Branch:** `feat/ui-research-and-topbar-polish`
* **Betroffene Dateien:** `index.html`, `uiManager.js`, `styles/ui.css`, `researchModule.js`, `buildingsModule.js` (reiner UI-Schritt, keine 2D-Logik-Änderungen).

### 1.1 Korrektur der 5 Top-Navigations-Piktogramme oben rechts
Im aktuellen Stand sitzt auf Position 4 (Forschung) noch ein falsches Buch-/Spalten-Icon und Position 5 (Diplomatie) berührt rechts fast die Rahmenkante. Behebe beides präzise:
1. **Saubere Abstände & Einpassung:**
   - Gib der rechten Button-Leiste `padding-right: 18px` und `gap: 8px`, damit alle 5 runden Buttons (`36 × 36 px`) harmonisch sitzen und der 5. Button rechts mindestens `16 px` Luft zum äußeren Goldrahmen hat.
2. **Eindeutige Monoline-SVGs (`20 × 20 px`, `stroke="currentColor"`, `stroke-width="1.75"`, `fill="none"`, `stroke-linecap="round"`, `stroke-linejoin="round"`):**
   - **Button 1 (Armee & Flotte):** Römischer Legionärshelm (*Galea*) mit Wangenklappen und Helmbusch.
   - **Button 2 (Bauen):** Klassischer Bau-Hammer (klarer Hammerkopf + schräger Holzstiel).
   - **Button 3 (Senat / *Curia Iulia*):** Geschwungener halbkreisförmiger **Senats-Sitzbogen (*Cavea*)** mit zwei konzentrischen Sitzreihen und kleinem Rednerpult unten in der Mitte.
   - **Button 4 (Forschung – Pflicht-Fix):** Klassischer **Erlenmeyer-Kolben** (`viewBox="0 0 24 24"`): schmaler Hals mit obiger Randlippe (`M9 3h6`, `M10 3v5`), konisch nach unten verbreiterter Glaskörper mit abgerundeter Bodenkante (`L4.5 18.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 8V3`) und waagerechte Flüssigkeitslinie im unteren Drittel (`M6.5 15.5h11`).
     - **Freier-Forschungsplatz-Indikator:** Sitzt oben rechts am Kreisrand dieses Buttons als kleiner goldener Punkt (`8 × 8 px`, `#e6c980` mit dunklem Rand `#2d1d13`). Leuchtet ruhig, solange `activeOrder === null` und mindestens eine Reform startbereit ist (`canStart`); pulsiert sanft während einer laufenden Forschung.
   - **Button 5 (Diplomatie):** Klassische **Schriftrolle mit Wachssiegel** (oder ineinandergreifender Handschlag) – klar unterscheidbar von Vollbild-Pfeilen.

### 1.2 Umbau des Forschungsfensters vom „Web-Card-Overload“ zum Römischen Reform-Archiv
Das aktuelle Forschungsfenster hat links drei zu hohe Kästen (`Wirtschaft`, `Heer`, `Flotte`), unruhige Knoten-Boxen und rechts eine halb leere Detail-Spalte. Gestalte es (`width: min(860px, 92vw)`) nach der **3-Stufen-Pyramide (Progressive Disclosure)** um:
1. **Kopfzeile & Status-Band:**
   - Links Titel `REFORMEN & FORSCHUNG` in gesperrter klassischer Serifenschrift (`letter-spacing: 0.08em`).
   - Rechts oben (mit Abstand links neben dem `×`-Button) ein haptisches Bronze-Medaillon mit dem echten ausgebauten Gebäuderang aus `buildingsModule.js`:
     - Stufe 0: `Keine Akademie (0 %)`
     - Stufe 1: `Schola (−30 % Forschungszeit)`
     - Stufe 2: `Bibliotheca (−50 % Forschungszeit)`
     - Stufe 3: `Athenaeum (−65 % Forschungszeit)`
     - Stufe 4: `Magna Bibliotheca (−78 % Forschungszeit)`
   - Direkt unter der Kopfzeile ein schmales Status-Band (`height: 36px`):
     - Wenn frei: Goldener Punkt + `Forschungsplatz frei · Alle Reformen kosten 0 Gold`
     - Wenn aktiv: Reform-Titel + glatter antik-goldener Fortschrittsbalken (`height: 6px`, `#c9a24b`) + exakte Resttage (`Noch X,X Tage`, `tabular-nums`).
2. **Linke Spalte (`370 px` breit) – Schlanke Register-Reiter & verbundener Tech-Pfad (`I` bis `IV`):**
   - **Kompakte Zweig-Tabs (`height: 42px`, nebeneinander):**
     - **Wirtschaft** (Akzent Gold `#d4a84b`, Zähler `X/4`)
     - **Heer** (Akzent Römisch-Rot `#9e2a2b`, Zähler `X/4`)
     - **Flotte** (Akzent Mittelmeer-Blau `#3b6e8c`, Zähler `X/4`)
   - **Vertikaler Technologie-Pfad (`I` → `II` → `III` → `IV`):**
     - Zeichne eine durchgehende senkrechte `2 px`-Verbindungslinie durch die Zentren der 4 Stufen-Medaillons (gold eingefärbt zwischen abgeschlossenen Stufen, gedämpft bei noch offenen).
     - Jede Stufe ist eine **kompakte Zeile (`height: 58px`)**: links ein rundes/oktogonales Bronze-Medaillon (`34 px`) mit römischer Ziffer (`I`, `II`, `III`, `IV`), in der Mitte nur Titel + **eine einzige** kurze Effekt-Vorschau (z. B. `Wirtschaftsgeb. II`), rechts ein schlichtes Status-Badge (`Abgeschlossen` grün, `Läuft` gold pulsierend, `Bereit` gold, `Gesperrt` gedämpft).
3. **Rechte Spalte (`flex: 1`) – Ausgewogene Detail-Tafel ohne leere untere Hälfte:**
   - Nutze `display: flex; flex-direction: column; justify-content: space-between;` und trenne die Sektionen mit feinen gravierten Linien (`1px solid rgba(201, 162, 75, 0.25)`):
     - **Sektion A (Kopf & Einordnung):** Zweig-Kicker + römische Stufe (z. B. `WIRTSCHAFT · STUFE II`), großer Reform-Titel und 2-zeiliger historischer Kontext in kursiver Sandstein-Schrift (`#eadcc3`).
     - **Sektion B („AUSWIRKUNGEN & FREISCHALTUNGEN“):** Gerahmte Pergament-/Umbra-Tafel mit klaren Aufzählungszeilen für jeden konkreten Bonus und jede freigeschaltete Einheit/Gebäudestufe (Zahlenwerte farblich in Gold/Grün hervorgehoben).
     - **Sektion C („DAUER & MEILENSTEIN-VORAUSSETZUNGEN“):**
       - Zeit-Zeile: `Forschungsdauer: X,X Tage` (darunter dezent `Basis Y Tage · Akademie-Bonus −Z % · Kosten: 0 Gold`).
       - Direkte Meilenstein-Checkliste für **genau diese** Stufe (keine geerbten Alt-Voraussetzungen): grünes `✓` bei erfüllten Bedingungen, offener Zähler + Mini-Fortschrittsbalken (`2 / 4 Landkampf-Siege`, `Akademie: Schola (Stufe 1) benötigt`) bei offenen Bedingungen.
     - **Sektion D (Unten verankerte Aktionsfläche):** Großer, geprägter Primär-Button **`Reform starten (0 Gold)`** (`dispatchCommand({ type: 'START_RESEARCH', faction: 'rome', researchId })`, auch im Pause-Modus klickbar) bzw. klarer Status-Balken (`Bereits erforscht`, `Forschung läuft…` oder konkreter Sperrgrund).

### 1.3 Materialität & Hover-Tooltips im restlichen UI (`Bauen`, `Senat`, `Diplomatie`)
- Ergänze in `styles/ui.css` eine dezente Pergament-/Steinkörnung (inline SVG-Noise-Filter ohne externe Bilddateien), `1 px`-Oberkanten-Glanz (`rgba(255, 232, 185, 0.14)`) und `tabular-nums` für alle Zähler.
- Stelle sicher, dass im **„Bauen“-Tab** alle 5 Gebäude (`villa_rustica`, `horreum`, `macellum`, `castra`, `akademie`) mit lateinischem Rangnamen (*Schola → Bibliotheca → Athenaeum → Magna Bibliotheca*), Effekt-Pill, Kosten und Ausbau-Button (`CONSTRUCT_BUILDING`) gleichberechtigt erscheinen, und lagere lange Erklärtexte/Warnungen in *Bauen*, *Senat* und *Diplomatie* in verzögerungsfreie **Hover-Tooltips** aus.

---

## Teil 2 (Priorität 2 – Bugfix & Detail-Ausbau): 3D-Stadtringe, Maßstab, Kultur-Archetypen & echte Küstenhäfen

* **Ziel-Branch:** `feat/3d-city-ensembles-detailed`
* **Betroffene Dateien:** 3D-Stadt-/Terrain-/Vegetations-Renderer (reiner 3D-Darstellungs-Schritt, keine 2D-Logik-Änderungen).

### 2.1 Behebung der konkreten 3D-Mängel im Ist-Stand
Im aktuellen Build treten drei sichtbare Fehler auf, die hier restlos behoben werden:
1. **Bäume mitten in Städten (z. B. *Veii*):** Bäume wachsen mitten durch Dächer und Stadtmauern hindurch.
2. **Überdimensionierter Tempel & Riesenschiff in *Roma*:** Der Kapitol-Tempel ragt wie ein gigantischer Wolkenkratzer über winzige Häuschen auf, und das Schiff im Hafen ist fast so groß wie der Tempel selbst.
3. **Abgeschnittener runder Kothon-Teller unter *Roma*:** Ein runder, im Meer abgeschnittener Insel-Sockel liegt unpassend vor Rom im Wasser.

### 2.2 Strenge Baum-Ausschlusszone (`cityClearRadius`) & kultivierte Stadt-Flora
- Definiere um jede Stadtkoordinate (`col, row`) einen strikten Ausschlussradius `cityClearRadius = 1.15` Tiles.
- Alle wilden Wald-, Laub- und Nadelbäume aus dem Vegetations-Generator werden innerhalb von `cityClearRadius` vollständig unterdrückt (kein wilder Baum mehr innerhalb oder auf der Stadtmauer!).
- Platziere stattdessen gezielt gestaltete Stadt-Vegetation:
  - `2–4` schlanke **Zypressen** paarweise links und rechts außerhalb der Haupt-Stadttore.
  - Geordnete **Olivenhaine & kleine goldgelbe Getreidefelder** ausschließlich *außerhalb* der Stadtmauer (`radius 0.68..1.05`), skaliert nach der ausgebauten `villa_rustica`-Stufe der Stadt.

### 2.3 Harmonische Miniatur-Proportionen (Strict Scale Rules)
- **Gebäude-Höhen:** Zweistöckige Wohnhäuser (*Insulae*) haben Höhe `0.11–0.14`, Säulenhallen/Märkte `0.16`, und der Haupttempel/Akropolis-Bau maximal `0.21` (also ca. `1,5×` eines Wohnhauses – niemals ein überdimensionaler Klotz).
- **Hafenschiffe:** Vor Anker liegende Deko-Schiffe im Hafen werden auf `0.35×` der regulären Weltkarten-Schiffsgröße skaliert, sodass sie glaubwürdig an der Kaimauer liegen.

### 2.4 Zusammenhängende 3-Zonen-Stadtringe & 4 Kultur-Archetypen
Jede Stadt wird deterministisch (über Stadt-ID als Seed) als organisch gewachsenes, dreizoniges Low-Poly-Diorama aufgebaut. **Pflicht für Hanglagen wie *Veii*:** Jedes Mauer-, Turm- und Gebäudeteil fragt seine genaue Bodenhöhe über `getTerrainHeight(worldX, worldZ)` ab und besitzt einen **`0.25` tief nach unten verlängerten Steinsockel**, damit am Hang nirgendwo Lücken schweben:
- **Zone A – Stadtkern & Akropolis (`radius 0..0.38`):**
  - Gepflasterter Forum-/Agora-Platz aus hellem Travertin/Sandstein (`#e6dcc8`) als leicht erhöhte Zentralterrasse (`+0.03`).
  - Darauf der kulturspezifische Haupttempel + `1–2` Nebengebäude (Basilika/Stoa), umgeben von `10–18` dicht gruppierten, leicht unterschiedlich gedrehten Stadthäusern (*Insulae*) mit warmen **Terrakotta-Satteldächern** (`#b84a32`, `#c85a3a`, `#9e3b26`), die mit steigenden Ausbaustufen (`macellum`, `horreum`, `castra`, `akademie`) sichtbar dichter werden.
- **Zone B – Geschlossener polygonaler Stadtmauer-Ring (`radius 0.46–0.58`):**
  - Ein geschlossenes `10-Eck` aus hellen Kalkstein-/Tuff-Mauersegmenten mit Zinnenkranz, massiven **Eck-Wachtürmen** an jedem Eckpunkt und **2–3 überdachten Stadttoren** (ausgerichtet zu angrenzenden Land-Tiles/Straßen). Keine abgebrochenen Mauer-Stummel mehr!
- **Zone C – Kulturspezifische Architektur-Merkmale:**
  - **Rom (`rome` & eroberte römische Städte):** Kapitolinischer Podiumstempel mit Dreiecksgiebel & roten Dachziegeln, Forum, ab hohem Ausbau kleines Kolosseum/Aquädukt-Bogen.
  - **Etrusker (`veii`):** Hang-Terrassen aus dunklerem Tuffstein (`#cbb799`), charakteristischer etruskischer Podiumstempel mit tiefem Säulenvorhof und steilerem Terrakottadach (`#8c4a27`).
  - **Magna Graecia (`tarentum`, `syracuse`):** Helle Marmor-Akropolis (`#f2ede2`) mit Säulenkranz, kleines halbrundes Theater am Hang und blau-weiße Zierakzente (`#3d6b8e`).
  - **Karthago (`carthage`):** Punische Flachdach-Lehmziegelhäuser (`#d8be8e`), zinnenbewehrte Sandsteinmauern, Kuppelbau und Purpur-Akzente (`#6e2c4a`).

### 2.5 Echte Küstenhäfen statt abgeschnittenem Rund-Sockel bei Rom
- **Entferne den runden Kothon-Insel-Teller unter *Roma* komplett!**
- Prüfe für jede Stadt die umliegenden Wasser-Tiles (`!isPassable(..., 'land')`):
  - **Standard-Küstenstädte (`rome` Richtung Ostia-Küste, `tarentum`, `syracuse`):** Baue eine gerade oder leicht abgewinkelte, gemauerte **Steinkaimauer mit kleinem Holzsteg, Poller-Pfählen, Amphoren-Stapeln und einem kleinen Leuchtfeuer-Turm**, die bündig an der echten Uferlinie ins Wasser ragt, samt `1–2` verkleinerten (`0.35×`) vor Anker liegenden Schiffen.
  - **Binnenstädte (`veii`, `bovianum`):** Bekommen keinen Hafen, sondern ein kleines Vorstadt-Gehöft / Fuhrwerk vor dem Stadttor.
  - **Exklusiv für `carthage`:** Nur Karthago erhält seinen historischen **Doppelhafen (Kothon)**: ein rechteckiges Handelshafen-Becken am Ufer, verbunden mit einem runden, von Säulenhallen eingefassten Kriegshafen-Ring inklusive Admiralitätsinsel.
- **Performance-Pflicht:** Nutze `THREE.InstancedMesh` für Mauer-Segmente, Eck-Türme, *Insulae*-Häuser, Terrakotta-Dächer und Zypressen über alle Städte hinweg, sodass alle Städte zusammen **weniger als 25 zusätzliche WebGL Draw-Calls** erzeugen.

---

## Teil 3: Mittelmeer-Lichtstimmung, Küstenübergänge & Standort-Flora

* **Ziel-Branch:** `feat/3d-mediterranean-lighting-and-flora`
* **Betroffene Dateien:** Terrain-, Licht-, Wasser- und Vegetations-Renderer (reiner 3D-Schritt).

### 3.1 Mittelmeer-Licht & Kontaktschatten
- **Wärmere Nachmittags-Sonne:** Haupt-`DirectionalLight` in warmem Sonnenlicht (`#fff1d6`, Intensität `1.45`), schräger Einfallswinkel (ca. `38°` Elevation aus Südwesten), kombiniert mit `HemisphereLight` (Himmel `#9ec5e8`, Boden-Bounce `#8c7352`, Intensität `0.65`), damit Berghänge keine harten schwarzen Schatten mehr werfen.
- **Tone Mapping & Schatten:** `ACESFilmicToneMapping` (`toneMappingExposure = 1.05`) und `PCFSoftShadowMap` mit sauberem `shadow.bias = -0.0004` und `shadow.normalBias = 0.02`.

### 3.2 Weiche Küsten-, Fluss- & Höhenübergänge
- **Sanfter Ufer-Farbverlauf im Terrain:**
  - Tiefsee (`#174c6e`) $\rightarrow$ türkisblaues Flachwasser (`#2d829e`) $\rightarrow$ feuchter Sand-/Ufersaum (`#d9c496` direkt an der Wasserlinie `-0.04..+0.04`) $\rightarrow$ mediterranes Küstengras (`#6f9948`) $\rightarrow$ warmes Hügel-Ocker (`#b59b5c`) $\rightarrow$ grauer Apennin-/Alpenfels (`#7c7a76`) $\rightarrow$ Schneegipfel (`#f4f6f8` nur ab Alpen-Hochlage).
- **Uferschaum & klares Flachwasser:** Dezente animierte Schaumlinie (`uTime` gekoppelt an `gameDeltaTime`, friert bei Pause ein) entlang der Küsten und Flussmündungen; leicht transluzentes Flachwasser.

### 3.3 Standortabhängige Flora & Alpen-Pass-Markierungen (`InstancedMesh`)
Alle Vegetations-Instanzen prüfen zwingend: `!isCityExclusionZone(x, z)`, `!isRiverOrRoad(x, z)` und `isPassable(col, row, 'land')`:
- **Norditalien / Alpen & hoher Apennin:** Dunkelgrüne **Alpen-Fichten / Koniferen** (`#2d5233`) unterhalb der Schneegrenze; deutliche Stein-Wegweiser / Grenzsteine an den begehbaren **Alpenpässen**, damit strategische Engpässe sofort erkennbar sind.
- **Mittel- & Süditalien (Latium, Etrurien, Kampanien, Sizilien):** Schlanke **Mittelmeer-Zypressen** entlang von Straßen und Hügeln sowie breite **Schirm-Pinien** und silbrig-grüne **Olivenhaine** in den Ebenen.
- **Nordafrika (Karthago-Küste):** Dattelpalmen an Oasen/Küste und trockene Macchia-Sträucher im Hinterland.

---

## Teil 4: Lebendiger Senat & Innenpolitik – 2D-Logik & Tests

* **Ziel-Branch:** `feat/living-senate-logic`
* **Betroffene Dateien:** `politicsModule.js`, `heroesModule.js`, `commandDispatcher.js`, `gameplayLoop.js`, `campaignModule.js`, `tests/livingSenate.test.js` (reine 2D-Logik + Dot-Tests).

### 4.1 Zeitgebundene Senats-Mandate (`activeMandate`)
Erweitere `state.factions['rome'].politics` um `activeMandate: null` und `mandateCooldownUntilTick: 0`:
- **Deterministische Vergabe (im Politischen Tick alle `70` Basis-Ticks via `prng.js`):**
  - Falls `activeMandate === null` und `currentBaseTick >= mandateCooldownUntilTick`: Wähle kontextabhängig ein Mandat (Laufzeit `280` bis `420` Basis-Ticks = `28–42` Spieltage):
    1. `EXPAND_ITALY` (*„Sicherung Latiums & Etruriens“* – erobere eine weitere italische Stadt; solange `!state.italyUnified`).
    2. `GRAIN_RESERVE` (*„Füllt die Speicher der Annona“* – erreiche `grain >= 0.75 * maxGrain`).
    3. `BUDGET_DISCIPLINE` (*„Sparsamkeit der Väter“* – halte den Truppenunterhalt unter `militaryBudgetCap`).
    4. `NAVAL_SUPREMACY` (*„Herrschaft über das Tyrrhenische Meer“* – unterhalte mind. 3 Kriegsschiffe oder besiege eine punische Flotte; ab Akt II / Kontakt mit Karthago).
- **Auswertung im Tages-Tick:**
  - **Erfüllt vor `expiresAtBaseTick`:** `activeMandate = null`, `mandateCooldownUntilTick = currentBaseTick + 70`, Belohnung (`+2` loyale Senatssitze bzw. `+4` für die stärkste eigene Ausrichtung, `+4` `people` und `+50` Gold), Chronik-/Toast-Meldung.
  - **Frist abgelaufen (`currentBaseTick >= expiresAtBaseTick`):** `activeMandate = null`, `mandateCooldownUntilTick = currentBaseTick + 70`, Konsequenz (`-2` Sitze an die `optimates`, `-4` `people` und `14` Tage lang `+15 %` Sold-Aufschlag wegen Senatsmisstrauen).

### 4.2 Politische Gegenreaktionen & Veteranen-Forderungen
- **Korruptions- & Machtmissbrauchs-Drift (`corruption: 0..100`):**
  - Aktionen wie `ADLECTIO` (`+12`), Senat unterwandern/bestechen (`+10`) und Ausheben/Verschmelzen von Klientel-Legionen (`+8`) erhöhen `corruption` (klingt im Politischen Tick um `-2` ab, solange keine neuen Eingriffe erfolgen).
  - Ab `corruption >= 40` sinkt der tägliche `peopleDailyDrift` um `-0.15 %/Tag` und die `optimates` blockieren mit höherer Wahrscheinlichkeit Budget-Erhöhungen.
- **Veteranen-Forderung nach Friedensschluss:**
  - Wenn Rom mindestens einen Krieg geführt hat und die Zahl aktiver Kriege auf `0` fällt, entsteht einmalig `pendingVeteranDemand: { id, goldCost: 60, grainCost: 40, resolved: false }`.
  - Solange ungelöst, drückt dies den `peopleDailyDrift` um `-0.15 %/Tag`. Über den neuen Command `{ type: 'SETTLE_VETERANS', faction: 'rome', method: 'gold' | 'grain' }` kann der Spieler die Veteranen abfinden und erhält `+4` `people` sowie `+1` `militarists`-Sitz.

### 4.3 Kriegshelden als politische Akteure (`politicalInfluence`)
- Ergänze in `heroesModule.js` bei freigeschalteten Helden (insbesondere `scipio_africanus`) `politicalInfluence: 15` (`0..100`).
- Jeder gewonnene Kampf unter `unit.heroId` erhöht `politicalInfluence` um `+8` (Eroberung einer feindlichen Stadt um `+15`) und stärkt `populares` und `militarists`.
- Erreicht `politicalInfluence >= 60`, reagiert der Senat im Politischen Tick mit **Optimaten-Eifersucht** (`-1` Sitz-Drift zugunsten der `optimates`).
- Ergänze `tests/livingSenate.test.js` und führe `node --test --test-reporter=dot` über die gesamte Suite aus.

---

## Teil 5: Lebendiger Senat – UI-Anbindung in der *Curia Iulia*

* **Ziel-Branch:** `feat/ui-living-senate`
* **Betroffene Dateien:** `uiManager.js`, `styles/ui.css`, `politicsModule.js`, `heroesModule.js` (reiner UI-Schritt).

1. **Mandats-Banner oben in der Aktionsspalte der *Curia Iulia*:**
   - Zeigt das aktive `activeMandate` mit Titel, Fortschrittsbalken, Resttagen (`tabular-nums`), Belohnungs-Badge (grün) und Straf-Badge (rot) im Hover-Tooltip (bzw. *„Kein aktives Mandat – nächste Sitzung in X Tagen“*).
2. **Innenpolitische Spannungs-Leiste:**
   - Kompakte Anzeige von **Republikanischer Integrität / Korruption** (`corruption` % mit Faktor-Tooltip) und – falls `pendingVeteranDemand` aktiv ist – ein hervorgehobener Balken **„Veteranen-Forderung“** mit zwei Direkt-Buttons: `Mit Gold abfinden (60 G)` und `Mit Getreide versorgen (40 Getr.)` (`SETTLE_VETERANS`).
3. **Kriegshelden-Einfluss-Karte:**
   - Zeigt unter den freigeschalteten Feldherren (z. B. **Scipio Africanus**) dessen **Politischer Einfluss (`politicalInfluence / 100`)** als purpur-goldenen Balken mit Warn-Indikator ab `≥ 60` (*„Senats-Argwohn aktiv“*).