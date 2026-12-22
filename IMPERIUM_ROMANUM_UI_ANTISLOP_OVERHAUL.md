# IMPERIUM ROMANUM – Anti-Slop UI-Overhaul & Panel-Exklusivität

> **Anweisung für Claude:** Diese Datei ist eine selbsttragende, hochdetaillierte UI-Spezifikation für das Repository `Romanum-Imperum`. Lies zuerst ausschließlich `GEMINI.md`, diese Datei (`IMPERIUM_ROMANUM_UI_ANTISLOP_OVERHAUL.md`), `index.html`, `uiManager.js` und `styles/ui.css` (kein globales Repo-Scanning, keine 2D-Logik- oder 3D-Renderer-Änderungen, keine lokalen Node-Tests ausführen).
> **Ausführungs-Modus:**
>
> * Arbeite die Abschnitte `Phase A` und `Phase B` nacheinander ab (oder setze zuerst `Phase A` vollständig auf einem eigenen Feature-Branch `feat/ui-antislop-research-and-exclusivity` um, erstelle PR gegen `main` und aktiviere `gh pr merge --auto --merge`).
>
> * Halte dich strikt an `GEMINI.md` (Zero-Build, `realDeltaTime` für UI auch im Pause-Modus, Pause-Stack `modalPauseCount`, flackerfreie In-Place-Updates für 4x-Geschwindigkeit, alle Befehle ausschließlich über `dispatchCommand()`).

## 0. Grundsatz-Regel: Weg vom „Web-Admin-Dashboard / KI-Slop-Look“

Die bisherigen UI-Panels (*Armee*, *Bauen*, *Senat*, *Forschung*, *Diplomatie*) leiden unter fünf typischen Web-/KI-UI-Mustern, die in dieser Spezifikation verbindlich beseitigt werden:

1. **Überlappende Panels:** Öffnet der Spieler oben rechts ein Panel (z. B. *Forschung*), bleiben andere Panels (z. B. *Senat*) im Hintergrund offen. **Pflicht:** Es darf zu jedem Zeitpunkt **maximal ein** Haupt-Panel geöffnet sein!

2. **Einheits-Kästen (`Web-Card-Syndrom`):** Bisher besteht alles aus identischen, glatten `#2d1d13`-Rechtecken mit `1px`-Rahmen und `border-radius`. **Pflicht:** Statt gleichförmiger Web-Karten nutzen wir **haptische Antike-Materialität** (kontraststarke Pergament-/Sandstein-Flächen, geprägte Bronze-Plaketten, abgeschrägte 45°-Ecken, feine Eck-Ornamente, `1px`-Oberkanten-Licht und echte Relief-Trennlinien mit Mittel-Diamant).

3. **Fehlende Piktogramme & Illustrationen:** Im *Bauen*-Tab gibt es kein einziges Gebäude-Bild, und in der *Diplomatie* stehen drei identische Text-Karten untereinander. **Pflicht:** Jedes Gebäude bekommt ein geprägtes **Architektur-Medaillon (SVG)**, und *Diplomatie* wird auf ein ruhiges **Master-Detail-Layout** mit Fraktions-Wappen umgestellt.

4. **Falsche Container-Größen:** Das Forschungsfenster ist aktuell zu klein (`~45 %` Bildschirmbreite), während der große *Senat* in einer schmalen 350-px-Seitenleiste eingequetscht ist und endloses Scrollen erzwingt.

5. **Text-Overload in Hauptkarten:** Lange Begründungen und Warnungen gehören in verzögerungsfreie **Hover-Tooltips**, nicht als Fließtext in jede Karte.

## Phase A (Priorität 1): Panel-Exklusivität & großes *Civ-IV*-Forschungsboard

* **Branch:** `feat/ui-antislop-research-and-exclusivity`

* **Betroffene Dateien:** `uiManager.js`, `styles/ui.css`, `index.html`, `researchModule.js`, `buildingsModule.js`

### A.1 Strikte Panel-Exklusivität (gegenseitiges Schließen aller Haupt-Panels)

* Führe eine zentrale UI-Zustandsfunktion `openTopPanel(panelId)` (`'army' | 'build' | 'senate' | 'research' | 'diplomacy' | null`) ein:

  * Klick auf eines der 5 Top-Icons oben rechts (*Armee*, *Bauen*, *Senat*, *Forschung*, *Diplomatie*):

    * Ist dieses Panel bereits offen $\rightarrow$ schließt es (`openTopPanel(null)`).

    * Ist ein anderes Panel (egal ob rechte Seitenleiste oder zentriertes Fenster wie *Forschung* oder *Senat*) offen $\rightarrow$ **schließt sofort jedes andere offene Panel**, aktualisiert alle 5 Top-Icon-Active-States sauber und öffnet nur das angeklickte Panel.

  * `ESC` schließt immer das aktuell aktive Panel (und passt `modalPauseCount` sauber an, falls es ein Modal mit Auto-Pause war).

### A.2 Großzügiges, vollflächiges *Civ-IV*-Forschungsfenster (`width: min(1240px, 92vw)`, `min-height: 640px`)

Vergrößere das zentrierte Forschungsfenster deutlich, damit es wie ein echter, würdevoller Strategie-Schirm wirkt statt wie ein kleines Pop-up:

1. **Edle Kopfzeile (`60 px` hoch) & Status-Band (`42 px` hoch):**

   * Links: Gesperrte Antiqua-Überschrift `REFORMEN & FORSCHUNG` (`font-size: 1.25rem; letter-spacing: 0.1em; color: #f0d794`) mit kleinem goldenem Lorbeer-/Diamant-Ornament.

   * Rechts (mit großzügigem Abstand vor `×`): Geprägtes Bronze-Medaillon für die höchste ausgebaute **Akademie** aus `buildingsModule.js` (`Keine Akademie (0 %)` / `Schola (−30 %)` / `Bibliotheca (−50 %)` / `Athenaeum (−65 %)` / `Magna Bibliotheca (−78 %)`).

   * Status-Leiste darunter: Entweder leuchtender Goldpunkt + `Forschungsplatz frei · Alle Reformen kosten 0 Gold` oder laufende Reform mit breitem graviertem Fortschrittsbalken (`height: 8px`) und exakten Resttagen (`tabular-nums`).

2. **Großzügiger Pergament- & Bronze-Tech-Tree (`3 Bahnen × 4 Stufen`):**

   * **Haptischer Hintergrund-Kontrast:** Die Tech-Baum-Fläche erhält eine spürbar hellere, warme **antike Papyrus-/Sandstein-Oberfläche** (`radial-gradient(ellipse at 50% 45%, #563d28 0%, #3d291a 100%)` mit feiner SVG-Papyrus-Körnung und doppeltem Bronze-Innenrahmen), sodass sich die dunklen Tech-Plaketten reliefartig abheben.

   * **3 großzügige Horizontal-Bahnen (je `~104 px` hoch, Abstand `14 px`):**

     * **Bahn 1 – WIRTSCHAFT & STAAT:** Links festes Kategorie-Banner (`148 px` breit) mit geprägtem Waage-/Ähren-Medaillon, Gold-Akzent (`#d4a84b`) und Fortschritt `X/4`.

     * **Bahn 2 – HEER & LOGISTIK:** Links festes Kategorie-Banner (`148 px` breit) mit geprägtem Scutum-/Gladius-Medaillon, Römisch-Rot-Akzent (`#a63232`) und Fortschritt `X/4`.

     * **Bahn 3 – FLOTTE & SEEFAHRT:** Links festes Kategorie-Banner (`148 px` breit) mit geprägtem Triremen-/Anker-Medaillon, Mittelmeer-Blau-Akzent (`#3d7699`) und Fortschritt `X/4`.

   * **Große, gut lesbare Tech-Plaketten (`flex: 1`, `min-width: 225px`, `height: 92px`):**

     * Abgeschrägte 45°-Ecken (`clip-path`), doppelte Bronze-Zierlinie und geprägtes **42 × 42 px SVG-Piktogramm-Medaillon** links (Ähre, Pflug, Münze, Aquädukt, Legionärshelm, Pilum, Legionsadler, Rammsporn, Triremen-Segel, Leuchtturm).

     * Rechts daneben: Römische Stufe (`I`–`IV`) in Gold, großer Reform-Titel (`0.98rem`, gut lesbar ohne gequetschte Umbrüche) und **1 kompakte Effekt-Kurz-Pill** darunter (z. B. `Wirtschaftsgeb. II` oder `+15 % Marschtempo`).

     * Rechts oben auf der Plakette: Klares Status-Badge (`✓` grün = Abgeschlossen, pulsierender Gold-Ring = Läuft, goldener Rahmen = Bereit, Schloss = Gesperrt).

   * **Markante horizontale Gold-Pfeile (`32 px` breit) zwischen den Stufen:** Echte SVG-Pfeile mit breitem Schaft und Pfeilspitze – leuchtend gold (`#e5be62`) bei freigeschalteten/laufenden Übergängen, warmes Bronze (`rgba(201, 162, 75, 0.32)`) bei gesperrten.

3. **Vollflächig genutzte, dreigeteilte Detail-Konsole unten (`min-height: 156px`):**

   * Getrennt durch eine gravierte Goldlinie mit Mittel-Diamant, aufgeteilt in 3 saubere Spalten ohne toten Leerraum:

   * **Spalte 1 (`34 %` – Titel & Historischer Kontext):** Zweig-Kicker (`WIRTSCHAFT · STUFE II`), großer Reform-Titel in Antiqua und 2–3 Zeilen historische Einordnung in warmem Elfenbein (`#f2e6cf`).

   * **Spalte 2 (`36 %` – Freischaltungen & Effekte):** Strukturierte Liste mit Gold-Diamanten für **alle** Boni und freigeschalteten Stufen dieser Reform (Zahlenwerte farblich in Gold/Grün hervorgehoben) + unten hervorgehobene Zeit-/Kosten-Zeile (`Forschungsdauer: 14 Tage · Basis 14 Tage · Akademie 0 % · 0 Gold`).

   * **Spalte 3 (`30 %` – Meilenstein-Checkliste & Geprägter Aktions-Button):**

     * Direkte Meilenstein-Checkliste **nur dieser** Stufe (keine geerbten Alt-Voraussetzungen) mit grünem `✓` bzw. Fortschrittsbalken + Zähler (`2 Wirtschaftsgebäude auf Stufe I · 0 / 2`).

     * Unten ein großer, geprägter Bronze-Gold-Button **`Reform starten (0 Gold)`** (`dispatchCommand({ type: 'START_RESEARCH', faction: 'rome', researchId })`, auch im Pause-Modus klickbar) bzw. ein deutlich gerahmter Status-Balken (`Meilensteine offen (0/2)` / `Bereits erforscht`).

## Phase B (Priorität 2): Anti-Slop-Umbau für *Bauen*, *Senat*, *Diplomatie* & *Armee*

* **Branch:** `feat/ui-antislop-panels-overhaul`

* **Betroffene Dateien:** `uiManager.js`, `styles/ui.css`, `buildingsModule.js`, `politicsModule.js`, `diplomacyModule.js`

### B.1 Globale Materialitäts- & Stil-Upgrades (in `styles/ui.css`)

* Ersetze einfarbige Web-Cards durch eine gestufte antike Material-Hierarchie:

  * **Äußerer Rahmen:** Dunkles Zypressen-/Walnussholz (`#24160e`) mit doppelter Bronze-Zierlinie (`#8f6f36` außen, `rgba(230, 201, 128, 0.18)` innen).

  * **Inhaltsflächen:** Warmer Pergament-/Sandstein-Kontrast (`#362417` bis `#422d1d` mit subtiler SVG-Papyrus-Textur), damit Sektionen nicht mehr in einem dunklen Einheitsbrei versinken.

  * **Abgeschrägte Ecken & gravierte Trenner:** Statt generischer `border-radius: 8px`-Web-Boxen erhalten Primär-Buttons, Header-Plaketten und Wappen-Banner abgeschrägte 45°-Ecken und Trennlinien mit kleinem goldenem Mittel-Diamanten.

### B.2 „Bauwesen & Provinzen“ (*Bauen*-Tab) mit echten Gebäude-Medaillons

* Gib jeder der 5 Gebäude-Karten (*Landgüter / Villa Rustica*, *Kornspeicher / Horreum*, *Marktplatz / Macellum*, *Kaserne / Castra*, *Akademie / Schola–Magna Bibliotheca*) ein eigenes **44 × 44 px Architektur-Medaillon (SVG)** links neben Titel und Stufen-Punkten (`●●○○` statt nüchternem `St. 0/4`-Textbadge):

  1. *Landgüter:* Olivenzweig & Getreidegarben vor Villa-Giebel.

  2. *Kornspeicher:* Gewölbter römischer Speicherbau (*Horreum*) mit Amphoren.

  3. *Marktplatz:* Säulen-Kolonnade mit Waage & Münzstapel.

  4. *Kaserne:* Befestigtes Kastell-Tor (*Castra*) mit gekreuzten Pila & Scutum.

  5. *Akademie:* Klassische Säulenhalle mit Schriftrolle & Eule/Astrolabium.

* Reduziere den Text auf der Karte auf **Icon · Name · Stufen-Punkte (`●●○○`) · Kernwert (`+4 Getreide/T`) · Kosten/Dauer · Ausbauen-Button** – alle detaillierten Erträge pro Stufe wandern in den Hover-Tooltip.

### B.3 „Senat – Curia Iulia“ als würdevolles 2-Spalten-Staatsfenster (`width: min(940px, 92vw)`)

* Befreie den Senat aus der engen 350-px-Scroll-Schublade und mache ihn (genau wie *Forschung*) zu einem zentrierten **2-Spalten-Staatsfenster ohne endloses Scrollen**:

  * **Linke Spalte (`46 %` – Die Kammer & Akteure):**

    * Oben der große, majestätische **30-Sitze-Senatshalbkreis (`SPQR`)** mit Fraktions-Anteilen (*Optimaten*, *Populares*, *Militaristen*) auf kontraststarkem Marmor-/Pergament-Grund.

    * Darunter die **Fraktions-Loyalitätsleisten** und der **Kriegshelden-Einfluss-Balken** (z. B. *Scipio Africanus*: Politischer Einfluss `X/100` mit Warn-Badge ab `≥ 60`).

  * **Rechte Spalte (`54 %` – Mandate, Ausrichtung & Abstimmungen):**

    * **Aktives Senats-Mandat** als hervorgehobene Pergament-Urkunde mit Fortschrittsbalken, Resttagen (`noch 21T`), Belohnung & Strafe.

    * **Militär-Unterhaltsrahmen** & **Politische Ausrichtung** (3 klare Siegel-Buttons: *Optimaten*, *Populares*, *Militaristen*).

    * **Budget-Abstimmung & Korruption/Unmut** kompakt nebeneinander (Details im Hover-Tooltip statt als langer Fließtext) + ggf. offene **Veteranen-Forderung** mit Direkt-Buttons.

### B.4 „Diplomatie & Verträge“ als ruhiges Master-Detail-Fenster (`width: min(820px, 90vw)`)

* Beende die 3-fache Button-Wiederholung aus `image_b32f9f.jpg`:

  * **Oben (Master-Leiste):** Die Reiche (*Etrusker*, *Samniten*, *Magna Graecia*, später *Karthago*) stehen nebeneinander als kompakte **Fraktions-Wappen-Banner** mit Kultur-Emblem, Hauptstadt, Status-Badge (`Neutral`, `Krieg`, `Waffenstillstand`) und Beziehungs-Balken.

  * **Unten (Detail-Raum für genau 1 ausgewähltes Reich):** Zeigt großzügig und aufgeräumt das Wappen, die diplomatische Lage, den Beziehungs- & Kriegsstand-Balken sowie nur die Aktionen für **dieses eine ausgewählte Reich** (*Grenzstreit provozieren*, *Kriegsgrund fingieren*, *Krieg erklären* bzw. *Friedensangebot*) – mit Konsequenz-Vorschau im Hover-Tooltip.

### B.5 „Armee & Rekrutierung“ (schlanke rechte Schnell-Leiste, `360 px`)

* Bleibt am rechten Rand (damit man beim Ausheben die Karte sieht), erhält aber den gleichen warmen Pergament-/Bronze-Kontrast, abgeschrägte Register-Tabs (**Heer** | **Flotte**) und ein klares **Dilectus-Siegel-Banner** mit kompaktem Zustimmungs-Balken ohne überflüssigen Fließtext.

## Check & Abschluss

* **Keine lokalen Node-Tests ausführen** (reiner UI-Schritt).

* Prüfe `localhost:8080` ohne Konsolenfehler:

  1. Klick auf **Forschung** schließt sofort *Senat*, *Armee*, *Bauen* oder *Diplomatie* (und umgekehrt) – niemals überlappen sich zwei Panels.

  2. Das **Forschungsfenster** füllt ca. `1240 px` Breite großzügig aus, zeigt alle 3 Bahnen mit echten Gold-Pfeilen, Papyrus-Kontrast und dreigeteilter Detail-Konsole unten.

  3. *Bauen*, *Senat*, *Diplomatie* und *Armee* wirken durch Pergament-/Bronze-Materialität, Gebäude-Medaillons, 2-Spalten-Senat und Master-Detail-Diplomatie wie ein echtes PC-Strategiespiel statt wie Web-Cards.

* Committe sauber auf den Feature-Branch, pushe auf GitHub, erstelle einen Pull Request gegen `main` und aktiviere Auto-Merge (`gh pr merge --auto --merge`).