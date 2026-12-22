# IMPERIUM ROMANUM – UI-Feinschliff: Diplomatie-Farben & Senats-Komposition

> **Anweisung für Claude:** Diese Datei ist eine fokussierte UI-Nachbesserung für das Repository `Romanum-Imperum`. Lies zuerst ausschließlich `GEMINI.md`, diese Datei (`IMPERIUM_ROMANUM_UI_ANTISLOP_OVERHAUL.md`), `uiManager.js` und `styles/ui.css` (kein globales Repo-Scanning, keine Änderungen an `research` oder `build`, keine 2D-Logik- oder 3D-Änderungen, keine lokalen Node-Tests ausführen).
> **Git-Workflow:** Starte vom aktuellen `main` auf einem neuen Branch `feat/ui-senate-and-diplomacy-calm`, setze die beiden unten stehenden UI-Anpassungen vollständig um, prüfe `localhost:8080` ohne Konsolenfehler, committe und pushe auf GitHub, erstelle einen Pull Request gegen `main` und aktiviere Auto-Merge (`gh pr merge --auto --merge`).
> **Schutzregeln (`GEMINI.md`):** Zero-Build, `realDeltaTime`-Bedienbarkeit im Pause-Modus, Pause-Stack `modalPauseCount`, flackerfreie In-Place-Updates bei 4x-Geschwindigkeit und exklusive Panel-Steuerung unverändert beibehalten.

---

## 1. Diplomatie & Verträge (`diplomacy`): Gedeckte Mittelmeer-Farben & einheitliche Typografie

**Problem im Ist-Stand:**
1. Die drei Aktions-Buttons unten beißen sich farblich stark (grelles Ockergelb, knalliges Neon-Lila und helles Rot) und erzeugen unruhigen Kontrast auf dem dunklen Walnuss-Hintergrund.
2. Die Schriftarten und Laufweiten auf den drei Buttons sind uneinheitlich (`KRIEG ERKLÄREN` nutzt gesperrte Großbuchstaben-Serifen, während *Grenzstreit provozieren* und *Kriegsgrund fingieren* in normaler Sans-Serif gesetzt sind).

**Umsetzung (`uiManager.js`, `styles/ui.css`):**
1. **Einheitliche Typografie auf allen 3 Aktions-Buttons:**
   - Alle drei Buttons nutzen **exakt dieselbe Schriftfamilie, Schriftgröße (`13.5px`), Schriftstärke (`600`) und normale Schreibweise** (kein `text-transform: uppercase` und kein extremes `letter-spacing` nur auf einem Button):
     - `Grenzstreit provozieren`
     - `Kriegsgrund fingieren`
     - `Krieg erklären`
2. **Harmonische, gedeckte Natur- & Metall-Palette (kein Neon-Lila / Knallgelb):**
   - Alle drei Buttons teilen sich dieselbe edle **Umbra-Bronze-Grundfläche** (`linear-gradient(180deg, #3a2719 0%, #2a1c12 100%)`, `border: 1px solid rgba(201, 162, 75, 0.38)`), die sich ruhig in das UI einfügt, und unterscheiden sich nur über einen **dezenten linken Farbakzent (`4px` Seitenstreifen) + farbiges Icon & Kosten-Pill**:
     - **Grenzstreit provozieren:** Linker Akzent & Icon in warmem **Antik-Ocker (`#c99a45`)**, rechts dezente dunkle Pill `20 Gold · −25 Bez.`.
     - **Kriegsgrund fingieren:** Linker Akzent & Icon in gedämpftem **Pergament-Schiefer / Elfenbein (`#a89f91`)**, rechts dezente Pill `30 Gold · 10 Tage`.
     - **Krieg erklären:** Dezenter, dunkler **Terrakotta-Karmin-Hintergrund** (`linear-gradient(180deg, #4a201c 0%, #331512 100%)`, `border: 1px solid rgba(185, 82, 72, 0.55)`), linker Akzent & Schwert-Icon in mattem **Römisch-Rot (`#c45b52`)**, rechts Pill `−6 Volk · −5 Opt. · −12 Nachbarn` (bzw. `0 Abzug (Casus Belli)` in mattem Salbeigrün `#6fa876`).

---

## 2. Senat – *Curia Iulia* (`senate`): Ruhige Bühnen-Komposition ohne Reizüberflutung

**Problem im Ist-Stand:**
Der Senat zeigt derzeit 10 Kästen, Balken und Prozentreihen gleichzeitig in zwei dicht gepackten Spalten – das überflutet das Auge mit Schriftzeichen und Zahlen, obwohl der Senat das politische Zentrum sein soll.

**Neue Struktur („Curia-Bühne oben + 3 fokussierte Reiter darunter“, `width: min(840px, 94vw)`):**

### 2.1 Obere Hauptbühne (immer sichtbar, ruhig & großzügig)
1. **Kompakter Status-Kopf (`44px`):**
   - Links: `SENAT — CURIA IULIA` (Antiqua) + Pill `21 / 30 Loyale Senatoren` (grüner Punkt bei Mehrheit `≥ 16`, roter Punkt bei Blockade).
   - Rechts: Kompakte Kennzahlen-Leiste `Etat: 2 / 12 Gold/T` · `Kasse: 200 Gold` · `Truppen: 1 Senat · 0 Klientel` + Schließen-Button `×`.
2. **Zentrierter 30-Sitze-Halbkreis (`SPQR`):**
   - Steht prominent und luftig **oben in der Mitte** (nicht mehr links in die Ecke gequetscht), flankiert links und rechts von der klaren Legende (`● Loyal (21)` · `● Unent. (6)` · `● Opp. (3)`).

### 2.2 Drei übersichtliche Register-Tabs darunter (reduziert sichtbare Kästen um 65 %)
Direkt unter dem Halbkreis liegen **3 schlanke Register-Reiter** (`height: 38px`, im selben Folder-Tab-Stil wie *Heer / Flotte*), sodass immer nur **2–3 zusammengehörige Elemente** gleichzeitig auf dem Bildschirm stehen:

1. **Tab 1 – `Mandate & Etat` (Standard beim Öffnen):**
   - **Karte A – Aktives Senats-Mandat:** Zeigt den aktuellen Senatsauftrag (oder `Derzeit kein offenes Senats-Mandat`), Fortschrittsbalken, Resttage sowie Belohnung & Strafe.
   - **Karte B – Militär-Etat & Abstimmung (2-spaltig nebeneinander):**
     - Links: Aktueller **Militär-Unterhaltsrahmen** (`2 / 12 Gold/Tag` mit Balken) + Button **`Etat erhöhen (+6 Gold/Tag)`** (zeigt live die Erfolgschance `75 %`; die Einzel-Faktoren wie *Senat-Basis*, *Weltspannung* usw. verschwinden aus dem Haupttext und erscheinen nur noch im Hover-Tooltip des `ⓘ`-Icons!).
     - Rechts: **Rede halten (*Oratio* · 15 Gold)** mit kompakter Ziel-Wahl (*Optimaten* / *Populares* / *Militaristen*) und Button **`Oratio halten (+18 %)`**.

2. **Tab 2 – `Fraktionen & Stimmung`:**
   - **Obere Reihe – Politische Ausrichtung wählen:** Die 3 kompakten Toggle-Karten (*Optimaten +15 % Steuern*, *Populares +Volk · −Unruhe*, *Militaristen −15 % Unterhalt*) mit Rest-Cooldown.
   - **Untere Reihe – Die 3 Senatsblöcke & Korruption:** Nebeneinander die 3 Balken (*Optimaten*, *Populares*, *Militaristen*) sowie ein schlanker Balken für **Korruption & Unmut (`0 / 100`)** (Erklärung im Hover-Tooltip).

3. **Tab 3 – `Machtausbau & Staatsstreich`:**
   - Drei ruhige, untereinander liegende Aktionszeilen mit viel Luft zum Atmen:
     1. **Sitz unterwandern** (`+1 loyaler Sitz · −8 Optimaten · +6 Korruption`) · Button `80 Gold`
     2. **Senat erweitern (+3)** (`+3 loyale Sitze · −12 Optimaten · +8 Korruption`) · Button `110 Gold`
     3. **Dilectus / Klientel-Vollmacht & Senat entmachten** (Prinzipat ausrufen ab `≥ 1 Klientel-Armee`, mit klarem Warn-Tooltip).