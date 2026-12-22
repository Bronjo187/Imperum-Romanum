# IMPERIUM ROMANUM – Kapitel 9: Grafik-, Licht-, Reflexions- & 5–10× Zoom-LOD-Overhaul

> **Anweisung für Claude:** Diese Datei ist die vollständige, selbsttragende Spezifikation für den großen Grafik-Ausbau (Kapitel 9 / Etappe 4) im Repository `Romanum-Imperum` – optimiert für hohe visuelle Qualität (RTX 4070 Super / WebGL2) unter strikter Einhaltung des Zero-Build-ES-Module-Setups (`GEMINI.md`).
> **Arbeitsweise (4 aufeinander aufbauende Phasen):** Arbeite pro Durchlauf genau **eine** abgeschlossene Phase (`Phase 1` bis `Phase 4`) von oben nach unten ab. Prüfe vorab `git log -n 12 --oneline`, welche Phasen bereits auf `main` gemergt sind, halte alle Schutzregeln ein, prüfe `localhost:8080` ohne Konsolen-/WebGL-Fehler (keine lokalen Node-Tests bei reinen 3D-/Shader-Phasen) und erstelle pro Phase einen eigenen Feature-Branch (`feat/gfx-...`) + Pull Request gegen `main` mit aktiviertem Auto-Merge (`gh pr merge --auto --merge`).

---

## 0. Unverrückbare Architektur- & Schutzregeln (`GEMINI.md`)

1. **Zero-Build & WebGL2-Kompatibilität:**
   - Reines ES-Module-JavaScript ohne Bundler, ohne externe Shader-Compiler-Builds und ohne Desktop-only-APIs (kein WebGPU/DX12/DLSS). Alle Normal-/Roughness-/AO-/Noise-Texturen werden entweder deterministisch per Offscreen-`HTMLCanvasElement` / `THREE.DataTexture` (mit seedbarem Rauschen) erzeugt oder aus bestehenden Assets geladen.
2. **Strikte 2D/3D-Trennung:**
   - Keine Änderungen an `gameplayLoop.js`, `commandDispatcher.js`, `unitsModule.js`, `buildingsModule.js`, `researchModule.js`, `politicsModule.js`, `diplomacyModule.js` oder `campaignModule.js`.
   - 3D-Renderer lesen nur Weltkoordinaten (`gridToWorld`), Höhen (`getTerrainHeight`) und Passierbarkeit (`isPassable`).
3. **Chronicle Engine & Zeitsystem:**
   - Alle visuellen Animationen (Wasserwellen, Uferschaum, Fluss-Strömung, Baum-/Gras-Wind, Fischschwärme, ziehende Wolkenschatten, Sonnenwinkel) laufen ausschließlich über `gameDeltaTime` (frieren bei manueller Pause `Space` oder offenem `modalPauseCount > 0` vollständig ein!).
   - Kamera-Steuerung und LOD-Umschaltung beim Zoomen laufen über `realDeltaTime` (reagieren auch in der Pause flüssig).
4. **Bestandsschutz für fertige 3D-Features:**
   - Die 3D-Stadt-Ensembles, Kultur-Archetypen, geschlossenen Stadtmauern, Tore mit Feldwegen, Feldlager, Küstenhäfen, der freigestellte Kothon von Karthago (PR #32 & PR #35), der dreistufige Kriegsnebel (`fogRenderer.js` + `DEV · Nebel`), die 3D-Reichsgrenzen (`Grenzen AN/AUS`) und die Einheiten-/Patrouillen-Renderer bleiben vollständig intakt.
5. **Speicher- & Performance-Hygiene:**
   - Konsequentes `THREE.InstancedMesh` / Buffer-Merging für alle Massenobjekte (Grasbüschel, Uferfelsen, Fische, Bäume).
   - Alle neu erzeugten Geometrien, Materialien und `DataTexture`s werden bei Neuaufbau oder Entsorgung sauber per `.dispose()` freigegeben; keine Objekt-Allokationen im Render-Frame.

---

## Phase 1: PBR-Materialien, IBL-Umgebungslicht, Weiche Schatten & Post-Processing

* **Branch:** `feat/gfx-pbr-lighting-and-postfx`
* **Ziel:** Beendet den flachen „Plastik-/Unlit-Look“ durch physikalisch basierte Oberflächen (PBR), echtes Umgebungslicht (IBL/PMREM), saubere weiche Schatten und subtiles Tabletop-Post-Processing.

### 1.1 Prozedurale PBR-Textur-Pipeline (`pbrTextureFactory.js`)
Erstelle ein kleines, wiederverwendbares Modul `pbrTextureFactory.js` (0 KB externe Asset-Last, deterministisch per Seed):
- Erzeugt kachelbare (`RepeatWrapping`), mit `anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())` und `generateMipmaps = true` ausgestattete `CanvasTexture`/`DataTexture`-Sets (`albedoMap`, `normalMap` aus Sobel-Heightmap, `roughnessMap`, `aoMap`) für:
  1. **Mediterranes Terrain (Gras, Erde, Ocker-Hügel):** Feine organische Bodenkörnung (`roughness: 0.88`, `metalness: 0.0`).
  2. **Alpen- & Apennin-Fels:** Scharfkantige Gesteins-Normalmap mit glitzernden Quarz-Sprenkeln (`roughness: 0.78`).
  3. **Travertin-Kalkstein & Marmor (Städte, Mauern, Tempel):** Feine Quaderfugen und verwitterte Steinstruktur (`roughness: 0.62`, subtiler `clearcoat` auf Marmor-Tempeln).
  4. **Terrakotta-Ziegel (Römische Dächer):** Gerippte Dachziegel-Normalmap (`roughness: 0.75`).
  5. **Geöltes Walnussholz & patiniertes Messing (Diorama-Podium):** Holzmaserung (`roughness: 0.48`) und gebürstetes Metall (`metalness: 0.85`, `roughness: 0.32`).

### 1.2 Mittelmeer-Sonne, IBL (PMREM) & Weiche Schatten
- **Image-Based Lighting (IBL / `PMREMGenerator`):**
  - Erzeuge einen prozeduralen mediterranen Himmels-Cube/Dome (warmgoldener Horizont `#f7e3ba`, azurblauer Zenit `#5c9ad2`, warmer Boden-Bounce `#8f7754`) und backe daraus eine `envMap` über `THREE.PMREMGenerator`, die als `scene.environment` gesetzt wird. Dadurch erhalten Schattenseiten von Bergen und Stadtmauern einen natürlichen kühlen Himmels-Blaustich statt toter grauer Flächen.
- **Nachmittags-Sonne & `HemisphereLight`:**
  - `DirectionalLight` in warmem Sonnenlicht (`#fff0d4`, Intensität `1.65`) aus Südwesten (`elevation ~36°`), ergänzt durch `HemisphereLight` (`#a6ccf0` / `#7d6648`, Intensität `0.55`).
  - Optionaler Jahreszeiten-/Kalender-Shift: Im Sommer etwas höherer, hellerer Sonnenstand; im Winter flacheres, goldeneres Licht.
- **Kontaktscharfe Schatten (`PCFSoftShadowMap`):**
  - Schatten-Map auf `2048 × 2048` (auf RTX 4070 Super mühelos), `shadow.bias = -0.00035`, `shadow.normalBias = 0.022`, eng gefasste `shadow.camera`-Frustum-Grenzen exakt über dem Italien-Diorama, damit Tempel, Stadtmauern, Bäume und Legionen gestochen scharfe Bodenschatten werfen.
- **Wandernde Wolkenschatten (Light Gobo / Projected Noise):**
  - Projiziere über einen weichen, großflächigen Noise-Layer (`gameDeltaTime`-animiert) subtile, langsam über Italien ziehende Wolkenschatten (`8–12 %` Abdunklung) auf Terrain und Meer.

### 1.3 Post-Processing & Anti-Aliasing (`EffectComposer` / Renderer-Pipeline)
- **Renderer-Einstellungen:** `ACESFilmicToneMapping`, `toneMappingExposure = 1.06`, `SRGBColorSpace`.
- **Dezent abgestimmtes Post-Processing** (falls `EffectComposer` aus Three.js-Examples im Repo/CDN verfügbar ist, sonst direkt über Custom-Full-Screen-Pass / Renderer-Settings):
  - **SMAA / MSAA** für glatte Kanten an Stadtmauern, Speeren und Rahmen.
  - **Subtiler Bloom** (`threshold: 0.92`, `strength: 0.22`, `radius: 0.45`) ausschließlich für helle Sonnenreflexe auf dem Meer, goldene Adler-Standarten und Fackeln/Brände.
  - **Sanfte Vignette** an den äußersten Ecken für den Tabletop-Diorama-Fokus (keine Chromatic Aberration, kein aggressiver Motion Blur).

---

## Phase 2: Lebendiges Mittelmeer, Flussbett-Kopplung & Veredeltes Diorama-Podium

* **Branch:** `feat/gfx-mediterranean-water-and-plinth`
* **Ziel:** Klares, tiefenbasiertes Mittelmeer mit Fresnel-Glanz, Uferschaum, sichtbarer Strömung in Tiber & Po-Delta sowie ein mehrschichtiges Walnuss-Marmor-Podium.

### 2.1 Tiefenbasiertes Wasser, Fresnel & Strömung
- **Tiefen-Farbverlauf & Transparenz:**
  - Berechne im Wasser-Shader die Wassertiefe aus dem Abstand zwischen Wasseroberfläche und `getTerrainHeight(x, z)`:
    - Flachwasser (`0.0 .. 0.35`): klares, leicht transluzentes Türkis (`#3696ad`), sodass der sandige Meeresboden und die in Phase 3 hinzukommenden Fischschwärme deutlich sichtbar sind.
    - Tiefsee (`> 0.35`): sattes Mittelmeer-Blau (`#14466b`).
- **Fresnel-Spiegelung & Sun Specular:**
  - Bei flachem Kamerawinkel glänzt das Meer über den Fresnel-Term (`pow(1.0 - max(dot(N, V), 0.0), 4.0)`) im Himmels- und Sonnenlicht; von steil oben bleibt es transparent.
  - **Specular Anti-Aliasing:** Dämpfe hochfrequente Wellen-Normalen in der Ferne abhängig von der Kamera-Distanz, damit das Meer beim Herauszoomen ruhig bleibt und nicht flimmert.
- **Küstendynamik, Uferschaum & Fluss-Flow-Map:**
  - Behalte das sanfte globale Heben/Senken am Ufer und die Ufernässe (`wetness` am Sandstrand) über `gameDeltaTime` bei.
  - Zeichne eine animierte, feine **Schaumlinie** entlang der Küstenlinie und um Hafenmolen/Felsen.
  - **Tiber & Nord-Flussdelta:** Nutze eine gerichtete UV-Strömung (Flow-Offset über `gameDeltaTime`) mit dezenten helleren Strömungslinien und eingebettetem Flussbett (ohne schwebende Flusskanten).

### 2.2 Mehrschichtiges Diorama-Podium & Geologische Querschnittswand
- Werte das äußere Kartenpodium zu einem edlen **römischen Kartentisch-Sockel** auf:
  - Geologische Querschnittswand (Erd-, Kalkstein- und dunkle Basaltschicht) direkt unter den Kartenkanten (inkl. lückenlosem Nordafrika-Südrand).
  - Darunter ein mehrstufig profilierter **Walnussholz-Rahmen** mit eingelassener **Marmor-Einlegeleiste**, **gebürsteten Messing-Eckbeschlägen** und kleinen gravierten Himmelsrichtungs-Plaketten (`SEPTENTRIO`, `MERIDIES`, `ORIENS`, `OCCIDENS`).

---

## Phase 3: 5–10× Kamera-Zoom mit Detail-LOD (3D-Gras, Uferfelsen & Fischschwärme)

* **Branch:** `feat/gfx-zoom-lod-nature-details`
* **Ziel:** Ermöglicht tiefes Heranzoomen (bis 5–10× Detail-Zoom) an Städte, Küsten und Truppen, wobei winzige Naturdetails erst im Nahbereich sanft einblenden und beim Herauszoomen 0 GPU-Last erzeugen.

### 3.1 Erweiterter 5–10× Kamera-Zoom & Weiches Kamera-Feel (`realDeltaTime`)
- Erweitere die minimale Zoom-Distanz der 3D-Kamera so, dass der Spieler bis nah an einzelne Stadtmauern, Hafenstege und marschierende Kohorten heranzoomen kann (inkl. sanftem automatischem Neigungswinkel-Übergang in die Tabletop-Perspektive im Nahbereich, ohne jemals unter das Terrain zu kippen).
- Glätte Pan, Zoom und Rotation über exponentielles `realDeltaTime`-Damping (auch im Pause-Modus butterweich).

### 3.2 Distanzgesteuertes Detail-LOD (`zoomDetailFactor: 0..1`)
Berechne im Render-Loop aus der aktuellen Kamera-Distanz einen sanften Blend-Faktor (`0` = strategische Übersicht, `1` = voller Nahzoom) und blende folgende `InstancedMesh`-Layer **dithered / skaliert** ein (komplett ausgeblendet bei `zoomDetailFactor === 0`):
1. **3D-Grasbüschel & Küsten-Macchia (`InstancedMesh`):**
   - Tausende kleine, leicht im Wind wiegende (`gameDeltaTime`) Grasbüschel und mediterrane Sträucher auf fruchtbaren Land-Tiles (streng außerhalb von Städten `cityClearRadius`, Straßen/Feldwegen, Flüssen und Hochgebirge).
   - Im Vertex-Shader leichtes Wind-Wiegen sowie sanftes Aufwachsen (`scale * zoomDetailFactor`) beim Heranzoomen.
2. **Uferfelsen, Kiesel & Brandungsgischt (`InstancedMesh`):**
   - Verwitterte Küstenfelsen und Klippenblöcke an Steilküsten (z. B. Amalfi, Ligurien, Sizilien, Korsika), die für plastische Silhouette und Schatten sorgen.
3. **Fischschwärme & Küstenvögel (`InstancedMesh`, animiert über `gameDeltaTime`):**
   - Im klaren Flachwasser vor Ostia, Kampanien, Sizilien und Karthago kreisen kleine Schwärme silbrig-blauer Mittelmeerfische knapp unter der Wasseroberfläche (nur im Nahzoom sichtbar, frieren bei Pause ein).
   - Optional 3–4 hoch kreisende Möwen / Adler über Häfen und Alpenpässen.

### 3.3 Triplanar-Felsdetail & Anti-Tiling auf dem Terrain
- Ergänze im Terrain-Material eine **Detail-Normalmap**, die erst bei nahem Zoom (`zoomDetailFactor > 0.2`) eingeblendet wird, sowie **Triplanar-/Slope-Blending**, damit steile Alpen- und Apennin-Hänge auch aus nächster Nähe scharfe Felsstrukturen statt gestreckter Texturen zeigen.

---

## Phase 4: Lebendige Städte, Einheiten-Details & Atmosphärische Effekte

* **Branch:** `feat/gfx-living-world-polish`
* **Ziel:** Setzt die letzten atmosphärischen Highlights auf die bestehenden Städte, Truppen und Regionen.

### 4.1 Lebendige Stadt- & Kampf-Atmosphäre
- **Subtile Rauchfahnen & Leuchtfeuer (`Particle Systems`):**
  - Feiner, langsamer Herdrauch aus einzelnen Wohnhäusern/Schmieden in ausgebauten Städten (nur im Nahzoom sichtbar), warmes Leuchtfeuer auf den Hafen-Leuchttürmen von Ostia, Tarent, Syrakus und Karthago, sowie dunkle Rauchschwaden über kürzlich geplünderten/eroberten Städten.
- **Emissive Fackeln & Fensterlichter:**
  - Warme, dezente Lichtakzente an Tempeln, Toren und Feldlagern, die mit dem subtilen Bloom harmonieren.
- **Einheiten-Sekundärbewegung & Staubfahnen:**
  - Sanftes Wehen der römischen Adler-Standarten (*Aquila*) und Schiffssegel über `gameDeltaTime`, plus dezente Staubwölkchen unter marschierenden Legionen auf Landstraßen und Bug-Gischt vor fahrenden Triremen/Quinqueremen.

### 4.2 Verifizierungs- & Performance-Check (Abschluss von Kapitel 9)
- Prüfe auf `localhost:8080` bei 1× und 4× Geschwindigkeit sowie im Pause-Modus:
  1. **Kein Zittern & keine Pausen-Lecks:** Bei `Space` (Pause) frieren Wellen, Strömung, Wolkenschatten, Graswind, Fische, Rauch und Segel sofort komplett ein; die Kamera zoomt weiter flüssig.
  2. **5–10× Zoom-Check:** Beim Heranzoomen an *Roma*, *Veii* oder *Karthago* blenden 3D-Gras, Uferfelsen, Fischschwärme und feine Stein-/Fels-Normalmaps nahtlos ein; beim Herauszoomen in die Gesamtübersicht verschwinden sie ohne Pop-in und die WebGL Draw-Calls bleiben niedrig (`< 60` Draw-Calls).
  3. **Kriegsnebel & UI-Kompatibilität:** Pergament-Nebel (`0/1/2`), `DEV · Nebel`, `Grenzen AN/AUS` und alle UI-Fenster funktionieren ohne Grafikfehler.