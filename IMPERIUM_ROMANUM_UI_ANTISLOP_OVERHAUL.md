# IMPERIUM ROMANUM – UI-Feinschliff & Kompositions-Update

> **Anweisung für Claude:** Diese Datei ist eine vollständige, selbsttragende UI-Spezifikation für das Repository `Romanum-Imperum`. Lies zuerst ausschließlich `GEMINI.md`, diese Datei (`IMPERIUM_ROMANUM_UI_ANTISLOP_OVERHAUL.md`), `uiManager.js` und `styles/ui.css` (kein globales Repo-Scanning, keine 2D-Logik- oder 3D-Renderer-Änderungen, keine lokalen Node-Tests ausführen).
> **Git-Workflow:** Starte vom aktuellen `main` auf einem neuen Branch `feat/ui-polish-v2`, setze alle 4 unten stehenden UI-Anpassungen vollständig um, prüfe `localhost:8080` ohne Konsolenfehler, committe und pushe auf GitHub, erstelle einen Pull Request gegen `main` und aktiviere Auto-Merge (`gh pr merge --auto --merge`).
> **Schutzregeln (`GEMINI.md`):** Zero-Build, `realDeltaTime`-Bedienbarkeit im Pause-Modus, Pause-Stack `modalPauseCount`, flackerfreie In-Place-Updates bei 4x-Geschwindigkeit und exklusive Panel-Steuerung (`openTopPanel`) unverändert beibehalten.

---

## 1. Bauwesen & Provinzen (`build`): Ultra-eindeutige, fette 1-Motiv-Piktogramme

**Problem im Ist-Stand:** Die aktuellen Gebäude-SVGs im *Bauen*-Tab sind zu kleinteilig (kombinierte Häuser, Pflanzen, Pfeile, kleine Eule) und lassen sich aus dem Augenwinkel nicht sofort erkennen.

**Umsetzung (`uiManager.js`, `styles/ui.css`):**
Ersetze die 5 Gebäude-Medaillons (`46 × 46 px`) durch **klare, ikonische Einzel-Silhouetten** (`viewBox="0 0 24 24"`, `stroke-width="2"`, `stroke-linecap="round"`, `stroke-linejoin="round"`) mit einem einzigen unmissverständlichen Motiv pro Gebäude:

1. **Landgüter (*Villa Rustica*):** Eine große, kräftige **Weizenähre** (zentraler Halm mit 3–4 paarweisen Kornblättern – sofort als Nahrung/Landwirtschaft erkennbar).
2. **Kornspeicher (*Horreum*):** Eine klassische, bauchige **römische Amphore** mit zwei Henkeln (oder ein zugebundener Getreidesack – sofort als Vorrat/Lager erkennbar).
3. **Marktplatz (*Macellum*):** Eine **Goldmünze / Denar-Münzstapel** (oder klassische Balkenwaage mit zwei großen Schalen – sofort als Geld/Handel erkennbar).
4. **Kaserne (*Castra*):** Ein **römischer Legionärsschild (*Scutum*) mit gekreuztem Kurzschwert (*Gladius*)** (sofort als Militär/Ausbildung erkennbar – keine Haus-Pfeil-Kombination mehr).
5. **Akademie (*Schola* – *Magna Bibliotheca*):** Eine geöffnete **antike Schriftrolle** mit gerollten Enden (sofort als Wissen/Forschung erkennbar).

---

## 2. Senat – *Curia Iulia* (`senate`): Ausgewogene Layout-Komposition ohne Leerraum

**Problem im Ist-Stand:** In der linken Spalte klafft unterhalb der 3 Fraktionsbalken (*Optimaten*, *Populares*, *Militaristen*) eine große leere braune Fläche, während die 3 Macht-Buttons (*Sitz unterwandern*, *Senat erweitern*, *Senat entmachten*) isoliert in einem abgeschnittenen Streifen ganz unten am Boden kleben.

**Umsetzung nach bewährten Layout- & Kompositionsregeln (ausgewogene visuelle Gewichtung, F-Pattern, klare Gruppierung):**
Strukturiere die **linke Spalte** des Senats-Fensters von oben nach unten in **4 harmonische Ebenen**, sodass der Leerraum verschwindet und alle Senats-Machtaktionen logisch direkt unter den Senatoren sitzen:

1. **Oben – Mehrheits-Header (`21 / 30 Loyale Senatoren`):** Wie bisher als edles Banner.
2. **Mitte oben – Der 30-Sitze-Halbkreis (`SPQR`):** Etwas kompakter in der vertikalen Außen-Padding-Höhe (`padding: 12px 16px`), damit darunter Luft für die Aktionen entsteht.
3. **Mitte unten – Die 3 Fraktions-Karten (*Optimaten*, *Populares*, *Militaristen*):** Wie bisher nebeneinander.
4. **Direkt darunter in der linken Spalte (füllt die bisher leere Fläche sinnvoll aus) – Sektion „MACHTAUSBAU & STAATSSTREICH“:**
   - Getrennt durch eine feine gravierte Goldlinie mit Mittel-Diamant.
   - Zeigt die 3 politischen Machthebel als **kompakte, gestufte Aktionszeilen** (jeweils links Titel + kurzer Effekt-Tag wie `+1 Sitz · −8 Opt.`, rechts geprägtes Kosten-/Status-Badge):
     1. **Sitz unterwandern** (`80 Gold`)
     2. **Senat erweitern (+3)** (`110 Gold`)
     3. **Senat entmachten** (`≥ 1 Klientel-Armee` – mit dezentem Römisch-Rot-Akzent)
   - Ganz unten schließt eine schlanke **Status-Fußzeile** (`Kasse: 200 Gold (−2/T)` · `Truppen: 1 Senat · 0 Klientel`) beide Spalten auf gleicher Höhe ab.

---

## 3. Reformen & Forschung (`research`): Klarer Farbkontrast für Erforscht vs. Offen

**Problem im Ist-Stand:** Abgeschlossene Technologien (*Grundversorgung*, *Küstenwache*) heben sich farblich noch zu wenig von gesperrten Technologien ab – man erkennt nicht auf den ersten Blick per Farbe, was bereits erforscht ist und was noch verschlossen ist.

**Umsetzung (`uiManager.js`, `styles/ui.css`):**
Verwende für die 12 Tech-Plaketten im horizontalen Baum eine **unverwechselbare 4-Stufen-Farbsprache**:

1. **Erforscht / Abgeschlossen (`isCompleted`):**
   - **Deutlicher Smaragd-/Lorbeer-Grün-Ton:** Kartenhintergrund `linear-gradient(135deg, #1f3a24 0%, #16291a 100%)`, Rahmen `1.5px solid #58a665`, linkes Piktogramm-Medaillon in kräftigem **Lorbeergrün mit Goldrand** (`#2f5e37`) und ein gut sichtbares **grünes Häkchen-Badge (`✓`)** oben rechts.
2. **Aktiv in Forschung (`isActive`):**
   - **Strahlendes Antik-Gold:** Warmer Gold-Verlauf (`#4a3518`), pulsierender Goldrahmen (`#f0c96b`) und goldener Fortschrittsstreifen am unteren Kartenrand.
3. **Startbereit (`isAvailable`):**
   - **Warmes Pergament-Bronze:** Gut lesbarer heller Bronze-Ton (`#3b2819`), leuchtender goldener Rahmen (`#d4a84b`) und goldener Status-Punkt oben rechts, damit sofort ins Auge springt, welche Reform jetzt gestartet werden kann.
4. **Gesperrt / Noch nicht verfügbar (`isLocked`):**
   - **Deutlich ausgegraut & zurückgenommen:** Dunkler, entsättigter Schiefer-Braun-Ton (`#1e1611`), `opacity: 0.52`, `filter: grayscale(0.75)`, gedämpfter Rahmen (`rgba(160, 145, 125, 0.22)`) und kleines Schloss-Symbol – tritt optisch klar hinter erforschte (grün) und verfügbare (gold) Reformen zurück.

---

## 4. Diplomatie & Verträge (`diplomacy`): Klarere Orientierung & haptische Aktions-Buttons

**Problem im Ist-Stand:** Im unteren Bereich der Diplomatie wirken die Aktionen (*Grenzstreit provozieren*, *Kriegsgrund fingieren*, *Krieg erklären*) noch wie dünne, schwer greifbare Textzeilen, sodass man sich auf den ersten Blick nicht sofort zurechtfindet.

**Umsetzung (`uiManager.js`, `styles/ui.css`):**
Behalte oben die 3 Wappen-Karten (*Etrusker*, *Samniten*, *Magna Graecia*, später *Karthago*) zum Anklicken bei, aber strukturiere den **Detail-Bereich darunter** klar und haptisch:

1. **Obere Informations-Zone (Status & Balken):**
   - Links großes Fraktions-Wappen (`56 × 56 px`), Reichsname, Hauptstadt und ein großes, farbiges **Kriegsgrund-Badge** (`✓ Gerechter Kriegsgrund vorhanden` in Grün oder `⚠ Kein Kriegsgrund (Abzug bei Kriegserklärung)` in Bernstein).
   - Rechts daneben sauber ausgerichtet die beiden Balken **Beziehung** (`-100` bis `+100` mit klarer Mittelmarkierung `0`) und **Kriegsstand**.
2. **Untere Aktions-Zone („DIPLOMATISCHE MASSNAHMEN“ – haptische, untereinander angeordnete Strategie-Buttons):**
   - Setze die verfügbaren Befehle als **markante, dreidimensional geprägte Aktions-Buttons** (`height: 46px`, abgeschrägte Ecken, `1px`-Oberkanten-Glanz, deutlicher Hover-Lift und Klick-Feedback) untereinander:
     - **Button 1 – Grenzstreit provozieren:** Geprägter **Bernstein-/Bronze-Button** mit gekreuzten Speeren-Icon links, Titel fett in der Mitte und rechts ein hervorgehobenes Kosten-/Effekt-Pill (`20 Gold · −25 Beziehung`).
     - **Button 2 – Kriegsgrund fingieren (*Casus Belli*):** Geprägter **Purpur-/Gold-Button** mit Wachssiegel-Icon links, Titel fett in der Mitte (bzw. laufender Fortschrittsbalken mit Resttagen, falls aktiv) und rechts Pill (`30 Gold · 10 Tage`).
     - **Button 3 – Krieg erklären:** Vollbreiter, wuchtiger **Römisch-Rot-Button** (`linear-gradient(180deg, #7a2020 0%, #521313 100%)`, Gold-/Rot-Rahmen) mit Schwert-Icon links, Titel **`KRIEG ERKLÄREN`** in gesperrter Antiqua und rechts direkter Konsequenz-Anzeige (`0 Abzug (Casus Belli)` in Grün bzw. `−6 Volk · −5 Opt.` in Hellrot).
   - Im Kriegszustand erscheinen an derselben Stelle ebenso haptische Buttons für **Weißer Frieden**, **Tribut fordern** und **Zum Klientelstaat unterwerfen**.