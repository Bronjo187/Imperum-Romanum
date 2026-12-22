# IMPERIUM ROMANUM – Vollständige Aufgaben-, Bugfix- & Ausbau-Spezifikation

> **Anweisung für Claude:** Diese Markdown-Datei ist deine vollständige, selbsttragende Arbeitsgrundlage im Repository `Romanum-Imperum`. Lies zuerst ausschließlich `GEMINI.md`, diese Datei (`IMPERIUM_ROMANUM_AUFGABEN_UND_FIXES.md`) sowie `git log -n 10 --oneline` (kein globales Repo-Scanning).
> **Ausführungs-Modus:**
>
> * Arbeite die Aufgabenblöcke (`Teil 1` bis `Teil 5`) sauber von oben nach unten ab – pro Durchlauf jeweils exakt den nächsten noch nicht umgesetzten `Teil X` auf einem eigenen Feature-Branch (`feat/...`) mit PR gegen `main` und aktiviertem Auto-Merge (`gh pr merge --auto --merge`).
>
> * Alle Anforderungen, Maße, Farben, SVG-Piktogramme und Formeln sind hier direkt ausgeschrieben – du brauchst keine externen Dokumente.

## 0. Unverrückbare Architektur- & Schutzregeln (`GEMINI.md`)

1. **Zero-Build-Setup:** Reines ES-Module-JavaScript ohne Bundler/Transpiler (lauffähig auf `localhost:8080`, GitHub Pages und Raspberry Pi).

2. **Strikte 2D/3D-Trennung:**

   * Alle Spielregeln, Karten-Queries (`isPassable`, `getTerrainHeight`, `gridToWorld`, `worldToGrid`), Kämpfe, Wirtschaft, Forschung, Politik und KI liegen ausschließlich in den 2D-Modulen (`gameplayLoop.js`, `commandDispatcher.js`, `unitsModule.js`, `buildingsModule.js`, `researchModule.js`, `politicsModule.js`, `diplomacyModule.js`, `heroesModule.js`, `campaignModule.js`, `fogOfWar.js`).

   * 3D-Renderer (`terrainRenderer.js`, `cityRenderer.js`, `unitRenderer.js`, `fogRenderer.js` etc.) lesen nur den Zustand und verändern niemals Spielzustand-Daten.

3. **Chronicle Engine & Zeitsystem:**

   * Strikte Trennung zwischen `realDeltaTime` (Kamera, UI, Hover-Tooltips, Befehle auch im Pause-Modus) und `gameDeltaTime` (Simulation mit `BASE_TIME_SCALE = 0.7`).

   * Fixed-Tick-Accumulator: `0,1 s` Basis-Tick (`10` Basis-Ticks = `1` Tages-Tick; `70` Basis-Ticks = `1` Politischer Tick).

   * Pause-Stack: `isPaused = isManualPaused || modalPauseCount > 0`. Jedes Modal erhöht `modalPauseCount` beim Öffnen und dekrementiert es beim Schließen.

4. **Determinismus & Savegame-Sicherheit:**

   * **Verbot von `Math.random()`** in der gesamten 2D-Logik – ausschließlich `prng.js` verwenden.

   * Alle Timer, Bauzeiten, Forschungsdauern, Mandate und Cooldowns als **Integer-Ziel-Ticks** (`readyAtBaseTick`, `expiresAtBaseTick`) speichern.

   * Alle Spieler- und KI-Aktionen als JSON-Commands über `commandDispatcher.js` (`dispatchCommand`).

   * Alt-State-Kompatibilität über sichere Default-Fallbacks wahren.

5. **Performance- & Test-Regeln:**

   * WebGL Draw-Calls niedrig halten (`THREE.InstancedMesh` für wiederkehrende 3D-Elemente) und Geometrien/Materialien bei Updates mit `.dispose()` aufräumen.

   * Keine Objekt-/Array-Neuerzeugungen (`filter`, `map`, `new THREE.Vector3`) in Hot-Loops der Basis-Ticks.

   * Bei 2D-Logik-Änderungen vor dem Push einmalig `node --test --test-reporter=dot` lokal ausführen und eventuelle Fehler sofort beheben; bei reinen UI-/3D-Änderungen keine lokalen Node-Tests ausführen.

## Teil 1 (Priorität 1 – ZUERST ERLEDIGEN): Horizontaler *Civ-IV*-Technologiebaum & Pergament-Optik

* **Ziel-Branch:** `feat/ui-civ4-research-tree`

* **Betroffene Dateien:** `uiManager.js`, `styles/ui.css`, `researchModule.js`, `buildingsModule.js` (reiner UI-Schritt, keine 2D-Logik- oder 3D-Änderungen; keine lokalen Node-Tests ausführen).

* **Ausgangslage:** Das Top-Icon (Erlenmeyer-Kolben) und die Kopfzeile stehen bereits, aber das Forschungsfenster selbst nutzt noch eine tab-basierte vertikale Liste mit zu viel dunklem Einheitsbraun und leerer unterer rechter Hälfte. Baue es jetzt in einen echten **horizontalen *Civilization-IV*-Technologieschirm** um, auf dem alle 3 Zweige gleichzeitig von links nach rechts sichtbar sind.

### 1.1 Horizontaler *Civ-IV*-Technologie-Baum (alle 3 Bahnen gleichzeitig sichtbar)

Ersetze die Zweig-Tabs und die vertikale Liste durch ein breites, übersichtliches Tech-Board (`width: min(1060px, 95vw)`):

1. **Kopfzeile & Status-Band (beibehalten & veredeln):**

   * Links Titel `REFORMEN & FORSCHUNG` in gesperrter klassischer Serifenschrift (`letter-spacing: 0.08em`), rechts das **Akademie-Medaillon** (`Keine Akademie (0 %)` / `Schola (−30 %)` / `Bibliotheca (−50 %)` / `Athenaeum (−65 %)` / `Magna Bibliotheca (−78 %)`) + Schließen-Button `×`.

   * Darunter das schmale Status-Band (`height: 34px`): entweder goldener Punkt + `Forschungsplatz frei · Alle Reformen kosten 0 Gold` oder laufende Reform mit glattem Fortschrittsbalken und exakten Resttagen (`tabular-nums`).

2. **3 parallele Horizontal-Bahnen (untereinander, alle 12 Technologien auf einen Blick):**

   * **Bahn 1 – WIRTSCHAFT & STAAT:** Farbakzent Antikes Gold (`#d4a84b`) · Links festes Bahn-Banner (`120 px` breit) mit Waage-/Ähren-SVG, Titel `WIRTSCHAFT` und Fortschritt `X/4`.

   * **Bahn 2 – HEER & LOGISTIK:** Farbakzent Römisch-Rot (`#9e2a2b`) · Links festes Bahn-Banner (`120 px` breit) mit Schild-/Gladius-SVG, Titel `HEER` und Fortschritt `X/4`.

   * **Bahn 3 – FLOTTE & SEEFAHRT:** Farbakzent Mittelmeer-Blau (`#3b6e8c`) · Links festes Bahn-Banner (`120 px` breit) mit Triremen-/Anker-SVG, Titel `FLOTTE` und Fortschritt `X/4`.

3. **4 Spalten (`I` → `II` → `III` → `IV`) mit echten horizontalen Gold-Pfeilen:**

   * In jeder Bahn liegen die 4 Technologie-Karten nebeneinander von links (`I`) nach rechts (`IV`), verbunden durch **echte horizontale Verbindungspfeile (`→`) mit Pfeilspitze** (`24 px` breit, SVG-Linie + Dreiecksspitze): leuchtend gold (`#d4a84b`) bei abgeschlossenen/startbereiten Übergängen, gedämpft bronze (`rgba(201, 162, 75, 0.28)`) bei gesperrten.

   * **Design jeder Tech-Karte (*Civ-IV*-Plakette statt runder Web-Box):**

     * Kompakte Plakette (`~195 px` breit, `~74 px` hoch) mit leicht abgeschrägten 45°-Ecken (`clip-path: polygon(8px 0, calc(100% - 8px) 0, 100% 8px, 100% calc(100% - 8px), calc(100% - 8px) 100%, 8px 100%, 0 calc(100% - 8px), 0 8px)`) und feinem goldenem Innenrahmen.

     * **Links auf der Karte:** Geprägtes Kategorie-Medaillon (`34 × 34 px`) mit eigenem thematischem SVG-Piktogramm pro Tech (z. B. Ähre, Pflug, Münze, Aquädukt, Legionärshelm, Pilum, Legionsadler, Rammsporn, Triremen-Segel, Leuchtturm).

     * **Mitte/Rechts auf der Karte:** Römische Stufe (`I`–`IV`) + Reform-Titel (max. 2 Zeilen, gut lesbar) und oben rechts ein klares Status-Symbol (`✓` grün = Abgeschlossen, pulsierender Goldring = Läuft, goldener Glanzrahmen = Bereit, kleines Schloss = Gesperrt).

     * Klick auf eine Karte markiert sie mit einem hellen goldenen Auswahlrahmen (`#f0d48a`) und lädt ihre Daten sofort in die untere Detail-Konsole.

### 1.2 Haptische Pergament- & Bronze-Materialität (weg vom dunklen Einheitsbraun)

* Hebe die Tech-Baum-Fläche optisch deutlich vom dunklen Holzrahmen (`#24160e`) ab: Gib dem Baum-Hintergrund einen warmen, spürbar helleren **antiken Pergament-/Sandstein-Ton** (`radial-gradient(circle at 50% 45%, #4a3423 0%, #362417 100%)` mit subtiler inline SVG-Papyrus-Körnung), während die einzelnen Tech-Karten als edle, kontraststarke **Bronze-/Walnuss-Plaketten** (`#261810` / `#332115`) darauf liegen.

### 1.3 Untere Detail- & Aktions-Konsole für die ausgewählte Technologie (ohne leere Flächen)

Unterhalb der 3 Baum-Bahnen (getrennt durch eine gravierte Goldlinie mit Mittel-Diamant) liegt eine kompakte, dreigeteilte **Detail-Konsole (`height: 132px`)**:

* **Links (`34 %` Breite – Titel & Geschichte):** Zweig-Kicker + römische Stufe (`WIRTSCHAFT · STUFE II`), Reform-Titel in Antiqua und 1–2 Zeilen historischer Text in kursiver Sandstein-Schrift (`#eadcc3`).

* **Mitte (`36 %` Breite – Effekte & Dauer):** Strukturierte Aufzählung der konkreten Boni/Freischaltungen (`• Landgüter, Marktplätze & Kornspeicher bis Stufe II`, Werte in Gold/Grün) + Dauer-Zeile (`Dauer: 14 Tage · Basis 14 Tage · Akademie 0 % · 0 Gold`).

* **Rechts (`30 %` Breite – Meilenstein-Checkliste & Start-Button):**

  * Direkte Meilenstein-Checkliste **nur dieser** Stufe (keine geerbten Alt-Voraussetzungen) mit visuellem Mini-Balken und Zähler (`2 Wirtschaftsgebäude auf Stufe I · 0 / 2`, `✓` grün bei erfüllt).

  * Darunter der volle, geprägte Button **`Reform starten (0 Gold)`** (`dispatchCommand({ type: 'START_RESEARCH', faction: 'rome', researchId })`, auch im Pause-Modus klickbar) bzw. ein klar lesbarer Status-Balken (`Meilensteine offen (0/2)` / `Bereits erforscht` / `Forschung läuft…`).

## Teil 2: 3D-Stadtringe, Maßstab, Kultur-Archetypen & echte Küstenhäfen

* **Ziel-Branch:** `feat/3d-city-ensembles-detailed`

* **Betroffene Dateien:** 3D-Stadt-/Terrain-/Vegetations-Renderer (reiner 3D-Darstellungs-Schritt, keine 2D-Logik-Änderungen; keine lokalen Node-Tests).

### 2.1 Behebung der konkreten 3D-Mängel im Ist-Stand

1. **Bäume mitten in Städten (z. B. *Veii*):** Bäume wachsen mitten durch Dächer und Stadtmauern hindurch.

2. **Überdimensionierter Tempel & Riesenschiff in *Roma*:** Der Kapitol-Tempel ragt wie ein Wolkenkratzer über winzige Häuschen auf, und das Schiff im Hafen ist fast so groß wie der Tempel selbst.

3. **Abgeschnittener runder Kothon-Teller unter *Roma*:** Ein runder, im Meer abgeschnittener Insel-Sockel liegt unpassend vor Rom im Wasser.

### 2.2 Strenge Baum-Ausschlusszone (`cityClearRadius`) & kultivierte Stadt-Flora

* Definiere um jede Stadtkoordinate (`col, row`) einen strikten Ausschlussradius `cityClearRadius = 1.15` Tiles.

* Alle wilden Wald-, Laub- und Nadelbäume aus dem Vegetations-Generator werden innerhalb von `cityClearRadius` vollständig unterdrückt (kein wilder Baum mehr innerhalb oder auf der Stadtmauer!).

* Platziere stattdessen gezielt gestaltete Stadt-Vegetation:

  * `2–4` schlanke **Zypressen** paarweise links und rechts außerhalb der Haupt-Stadttore.

  * Geordnete **Olivenhaine & kleine goldgelbe Getreidefelder** ausschließlich *außerhalb* der Stadtmauer (`radius 0.68..1.05`), skaliert nach der ausgebauten `villa_rustica`-Stufe der Stadt.

### 2.3 Harmonische Miniatur-Proportionen (Strict Scale Rules)

* **Gebäude-Höhen:** Zweistöckige Wohnhäuser (*Insulae*) haben Höhe `0.11–0.14`, Säulenhallen/Märkte `0.16`, und der Haupttempel/Akropolis-Bau maximal `0.21` (ca. `1,5×` eines Wohnhauses – niemals ein überdimensionaler Klotz).

* **Hafenschiffe:** Vor Anker liegende Deko-Schiffe im Hafen werden auf `0.35×` der regulären Weltkarten-Schiffsgröße skaliert, sodass sie glaubwürdig an der Kaimauer liegen.

### 2.4 Zusammenhängende 3-Zonen-Stadtringe & 4 Kultur-Archetypen

Jede Stadt wird deterministisch (über Stadt-ID als Seed) als organisch gewachsenes, dreizoniges Low-Poly-Diorama aufgebaut. **Pflicht für Hanglagen wie *Veii*:** Jedes Mauer-, Turm- und Gebäudeteil fragt seine genaue Bodenhöhe über `getTerrainHeight(worldX, worldZ)` ab und besitzt einen **`0.25` tief nach unten verlängerten Steinsockel**, damit am Hang nirgendwo Lücken schweben:

* **Zone A – Stadtkern & Akropolis (`radius 0..0.38`):**

  * Gepflasterter Forum-/Agora-Platz aus hellem Travertin/Sandstein (`#e6dcc8`) als leicht erhöhte Zentralterrasse (`+0.03`).

  * Darauf der kulturspezifische Haupttempel + `1–2` Nebengebäude (Basilika/Stoa), umgeben von `10–18` dicht gruppierten, unterschiedlich gedrehten Stadthäusern (*Insulae*) mit warmen **Terrakotta-Satteldächern** (`#b84a32`, `#c85a3a`, `#9e3b26`), die mit steigenden Ausbaustufen (`macellum`, `horreum`, `castra`, `akademie`) sichtbar dichter werden.

* **Zone B – Geschlossener polygonaler Stadtmauer-Ring (`radius 0.46–0.58`):**

  * Ein geschlossenes `10-Eck` aus hellen Kalkstein-/Tuff-Mauersegmenten mit Zinnenkranz, massiven **Eck-Wachtürmen** an jedem Eckpunkt und **2–3 überdachten Stadttoren** (ausgerichtet zu angrenzenden Land-Tiles/Straßen). Keine abgebrochenen Mauer-Stummel mehr!

* **Zone C – Kulturspezifische Architektur-Merkmale:**

  * **Rom (`rome` & eroberte römische Städte):** Kapitolinischer Podiumstempel mit Dreiecksgiebel & roten Dachziegeln, Forum, ab hohem Ausbau kleines Kolosseum/Aquädukt-Bogen.

  * **Etrusker (`veii`):** Hang-Terrassen aus dunklerem Tuffstein (`#cbb799`), charakteristischer etruskischer Podiumstempel mit tiefem Säulenvorhof und steilerem Terrakottadach (`#8c4a27`).

  * **Magna Graecia (`tarentum`, `syracuse`):** Helle Marmor-Akropolis (`#f2ede2`) mit Säulenkranz, kleines halbrundes Theater am Hang und blau-weiße Zierakzente (`#3d6b8e`).

  * **Karthago (`carthage`):** Punische Flachdach-Lehmziegelhäuser (`#d8be8e`), zinnenbewehrte Sandsteinmauern, Kuppelbau und Purpur-Akzente (`#6e2c4a`).

### 2.5 Echte Küstenhäfen statt abgeschnittenem Rund-Sockel bei Rom

* **Entferne den runden Kothon-Insel-Teller unter *Roma* komplett!**

* Prüfe für jede Stadt die umliegenden Wasser-Tiles (`!isPassable(..., 'land')`):

  * **Standard-Küstenstädte (`rome` Richtung Ostia-Küste, `tarentum`, `syracuse`):** Baue eine gerade oder leicht abgewinkelte, gemauerte **Steinkaimauer mit kleinem Holzsteg, Poller-Pfählen, Amphoren-Stapeln und einem kleinen Leuchtfeuer-Turm**, die bündig an der echten Uferlinie ins Wasser ragt, samt `1–2` verkleinerten (`0.35×`) vor Anker liegenden Schiffen.

  * **Binnenstädte (`veii`, `bovianum`):** Bekommen keinen Hafen, sondern ein kleines Vorstadt-Gehöft / Fuhrwerk vor dem Stadttor.

  * **Exklusiv für `carthage`:** Nur Karthago erhält seinen historischen **Doppelhafen (Kothon)**: ein rechteckiges Handelshafen-Becken am Ufer, verbunden mit einem runden, von Säulenhallen eingefassten Kriegshafen-Ring inklusive Admiralitätsinsel.

* **Performance-Pflicht:** Nutze `THREE.InstancedMesh` für Mauer-Segmente, Eck-Türme, *Insulae*-Häuser, Terrakotta-Dächer und Zypressen über alle Städte hinweg, sodass alle Städte zusammen **weniger als 25 zusätzliche WebGL Draw-Calls** erzeugen.

## Teil 3: Mittelmeer-Lichtstimmung, Küstenübergänge & Standort-Flora

* **Ziel-Branch:** `feat/3d-mediterranean-lighting-and-flora`

* **Betroffene Dateien:** Terrain-, Licht-, Wasser- und Vegetations-Renderer (reiner 3D-Schritt; keine lokalen Node-Tests).

### 3.1 Mittelmeer-Licht & Kontaktschatten

* **Wärmere Nachmittags-Sonne:** Haupt-`DirectionalLight` in warmem Sonnenlicht (`#fff1d6`, Intensität `1.45`), schräger Einfallswinkel (ca. `38°` Elevation aus Südwesten), kombiniert mit `HemisphereLight` (Himmel `#9ec5e8`, Boden-Bounce `#8c7352`, Intensität `0.65`), damit Berghänge keine harten schwarzen Schatten mehr werfen.

* **Tone Mapping & Schatten:** `ACESFilmicToneMapping` (`toneMappingExposure = 1.05`) und `PCFSoftShadowMap` mit sauberem `shadow.bias = -0.0004` und `shadow.normalBias = 0.02`.

### 3.2 Weiche Küsten-, Fluss- & Höhenübergänge

* **Sanfter Ufer-Farbverlauf im Terrain:**

  * Tiefsee (`#174c6e`) $\rightarrow$ türkisblaues Flachwasser (`#2d829e`) $\rightarrow$ feuchter Sand-/Ufersaum (`#d9c496` direkt an der Wasserlinie `-0.04..+0.04`) $\rightarrow$ mediterranes Küstengras (`#6f9948`) $\rightarrow$ warmes Hügel-Ocker (`#b59b5c`) $\rightarrow$ grauer Apennin-/Alpenfels (`#7c7a76`) $\rightarrow$ Schneegipfel (`#f4f6f8` nur ab Alpen-Hochlage).

* **Uferschaum & klares Flachwasser:** Dezente animierte Schaumlinie (`uTime` gekoppelt an `gameDeltaTime`, friert bei Pause ein) entlang der Küsten und Flussmündungen; leicht transluzentes Flachwasser.

### 3.3 Standortabhängige Flora & Alpen-Pass-Markierungen (`InstancedMesh`)

Alle Vegetations-Instanzen prüfen zwingend: `!isCityExclusionZone(x, z)`, `!isRiverOrRoad(x, z)` und `isPassable(col, row, 'land')`:

* **Norditalien / Alpen & hoher Apennin:** Dunkelgrüne **Alpen-Fichten / Koniferen** (`#2d5233`) unterhalb der Schneegrenze; deutliche Stein-Wegweiser / Grenzsteine an den begehbaren **Alpenpässen**, damit strategische Engpässe sofort erkennbar sind.

* **Mittel- & Süditalien (Latium, Etrurien, Kampanien, Sizilien):** Schlanke **Mittelmeer-Zypressen** entlang von Straßen und Hügeln sowie breite **Schirm-Pinien** und silbrig-grüne **Olivenhaine** in den Ebenen.

* **Nordafrika (Karthago-Küste):** Dattelpalmen an Oasen/Küste und trockene Macchia-Sträucher im Hinterland.

## Teil 4: Lebendiger Senat & Innenpolitik – 2D-Logik & Tests (Delta-Abgleich)

* **Ziel-Branch:** `feat/living-senate-logic`

* **Betroffene Dateien:** `politicsModule.js`, `heroesModule.js`, `commandDispatcher.js`, `gameplayLoop.js`, `campaignModule.js`, `tests/livingSenate.test.js` (reine 2D-Logik + Dot-Tests).

* **Wichtiger Delta-Hinweis:** Prüfe zuerst, was in `politicsModule.js` und `heroesModule.js` bereits existiert (z. B. Veteranen-Kosten wie `40 Gold` statt `60 Gold`), und passe **nur die fehlenden oder abweichenden Teilmechaniken** behutsam an, ohne bestehende Tests zu brechen:

  1. **Zeitgebundene Senats-Mandate (`activeMandate`):** Deterministische Vergabe im Politischen Tick (`70` Basis-Ticks via `prng.js`: z. B. *Stadt in Italien erobern*, *Getreide ≥ 75 %*, *Militärbudget einhalten*, *Flotte gegen Karthago ausbauen*) mit Integer-`expiresAtBaseTick`, Belohnung bei Erfüllung vor Frist und Strafe bei Fristablauf.

  2. **Politische Gegenreaktionen (`corruption: 0..100`):** `ADLECTIO`, Senats-Manipulation und Klientel-Legionen erhöhen `corruption` (klingt langsam ab); hohe Korruption dämpft `peopleDailyDrift` und erhöht Optimaten-Widerstand. Nach Friedensschluss (0 aktive Kriege) entsteht einmalig eine Veteranen-Forderung (`SETTLE_VETERANS` mit den im Spiel bereits definierten Werten).

  3. **Kriegshelden als politische Akteure (`politicalInfluence: 0..100`):** Siege und Eroberungen unter `unit.heroId` (insbesondere `scipio_africanus`) steigern `politicalInfluence` und stärken `populares`/`militarists`; ab `>= 60` reagieren die `optimates` mit Eifersucht (`-1` Sitz-Drift).

  4. Ergänze/aktualisiere `tests/livingSenate.test.js` und führe `node --test --test-reporter=dot` über die gesamte Suite aus.

## Teil 5: Lebendiger Senat – UI-Anbindung in der *Curia Iulia* (Delta-Abgleich)

* **Ziel-Branch:** `feat/ui-living-senate`

* **Betroffene Dateien:** `uiManager.js`, `styles/ui.css`, `politicsModule.js`, `heroesModule.js` (reiner UI-Schritt; keine lokalen Node-Tests).

* Prüfe den aktuellen Stand des Senats-Fensters (*Curia Iulia*) und ergänze nur noch fehlende UI-Anzeigen:

  1. **Mandats-Banner:** Aktives `activeMandate` mit Fortschrittsbalken, Resttagen (`tabular-nums`) und Belohnungs-/Straf-Hover-Tooltip.

  2. **Innenpolitische Spannungs-Leiste:** Anzeige von `corruption` % (mit Faktor-Tooltip) sowie ggf. aktiver Veteranen-Forderung mit Direkt-Buttons (`SETTLE_VETERANS`).

  3. **Kriegshelden-Einfluss-Karte:** Politischer Einfluss (`politicalInfluence / 100`) von Scipio Africanus als purpur-goldener Balken mit Warn-Indikator ab `≥ 60` (*„Senats-Argwohn aktiv“*).