# Imperium Romanum – Regeln für Claude

- Deutsch, knapp. Gründlichkeit und vollständige Umsetzung bleiben.
- Zero-Build: reine ES-Module, relative Pfade, Vendor lokal; kein Bundler/TypeScript. Läuft lokal, auf GitHub Pages und Raspberry Pi.
- 2D-Logik läuft ohne DOM/Three.js in Node; 3D rendert nur und hält keine Spiellogik.
- Simulation: kein `Math.random()` (`src/core/prng.js`), Timer als ganzzahlige Ziel-Ticks, Spieleraktionen über `commandDispatcher.js`, wenig Allokationen pro Tick, wenige Draw-Calls.
- Bestehende Systeme (Kriegsnebel, Curia/Politik, Kampagne, Flüsse/Relief) nicht unaufgefordert ersetzen oder entfernen.
- Git: Branch-Vorgaben der Sitzung gelten (nicht die Sync-Regel aus `GEMINI.md`).

## Nur bei Bedarf lesen
| Aufgabe | Datei |
|---|---|
| Karte, Gelände, Städte, Reiche, Bodenfarbe, Modul-Zuordnung | `docs/agent/karte.md` |
| Zeit/Pause/Ticks, Determinismus, geschützte Systeme | `docs/agent/simulation.md` |
| Karthago/Punische Kriege: 7 Phasen und Stand | `docs/agent/phasen.md` |
| Karthago/Punische Kriege: Hintergrund der 4 Pakete | `docs/agent/pakete.md` |

`GEMINI.md` und `IMPERIUM_ROMANUM_*.md` nicht lesen (Fremd-Tool bzw. alte Pläne), außer der Nutzer nennt sie.

## Token sparen
- Große Dateien nie ganz lesen. Erst `node tools/agent/umriss.mjs <datei>` (Funktionen mit Zeilen) oder `-f <Name>` (nur diese Funktion), dann gezielt ändern.
- Dateiübersicht mit Kurzbeschreibung: `node tools/agent/umriss.mjs src/<ordner>`.
- `src/map/*Data.js`, `vendor/`, Modelle nie ausgeben; `.ignore` blendet sie in der Suche aus. Nach `git diff` erst `--stat`.
- Bekanntes nicht erneut lesen; keine Subagenten ohne Auftrag.

## Prüfen
- Logik: nur betroffene bzw. neue kleine Tests: `node --test --test-reporter=dot tests/<datei>` (`npm test` nur auf Wunsch).
- UI/3D: keine Node-Tests, sondern `node tools/agent/shot.cjs <scratchpad>/bild.png` (meldet auch Konsolenfehler).
