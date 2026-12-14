# Grand Strategy Game — Schritt 1: Modulare Projektstruktur & Zeitsystem

Ein modulares Echtzeit-Strategiespiel (pausierbare Echtzeit) als **Zero-Build Web-Applikation** (reine ES-Module, HTML5, CSS3). Dadurch läuft das Projekt ohne Build-Pipeline:
- **Lokal** auf jedem Rechner
- **GitHub Pages** direkt aus dem Repository
- **Raspberry Pi** über Nginx, Caddy, Python oder Node.js

---

## Projektstruktur

```text
grand-strategy-game/
├── index.html                  # Einstiegspunkt (nur relative Pfade)
├── package.json                # Optionale Skripte (keine Laufzeit-Abhängigkeiten)
├── scripts/
│   └── serve.mjs               # Minimaler lokaler / Pi-Webserver (Node)
├── styles/
│   ├── tokens.css              # Design-Tokens (Farben, Typografie, Abstände)
│   ├── base.css                # Basis-Layout & Reset
│   └── ui.css                  # Topbar, Pause-Banner, Telemetrie-HUD, Modals
├── src/
│   ├── main.js                 # Bootstrap & Verdrahtung aller Module
│   ├── core/
│   │   ├── eventBus.js         # Entkoppelter Event-Bus für Modulkommunikation
│   │   └── engine.js           # Main-Loop: strikte Trennung realDeltaTime / gameDeltaTime
│   ├── time/
│   │   ├── timeConfig.js       # Speed-Stufen (1/2/3) & Fixed-Tick-Konstanten
│   │   ├── pauseStack.js       # Pause-Stack (isManualPaused + modalPauseCount)
│   │   └── timeSystem.js       # Pausierbare Uhr & Fixed-Tick-Accumulator
│   ├── state/
│   │   └── gameState.js        # Zentraler Spielzustand (Zeit, Kalender, Modul-Slots)
│   ├── map/
│   │   └── mapModule.js        # Karten-/Kamera-Modul (arbeitet auf realDeltaTime)
│   ├── units/
│   │   └── unitsModule.js      # Einheiten-Modul-Stub (arbeitet auf gameDeltaTime & Ticks)
│   └── ui/
│       ├── hotkeyController.js # Hotkeys: Leertaste (Pause), 1/2/3 (Speed)
│       ├── pauseBanner.js      # Sichtbares Pause-Banner mit Pause-Grund
│       ├── timeControlsBar.js  # Zeitsteuerungsleiste in der Topbar
│       └── uiManager.js        # UI-Koordination, Telemetrie & Modal-Stack-Demo
└── tests/
    └── timeSystem.test.mjs     # Automatisierte Unit-Tests für Zeit- & Pause-Logik
```

---

## Lokal starten

Da Browser ES-Module nicht direkt über `file://` laden dürfen, starte einen beliebigen lokalen statischen Webserver im Projektordner:

- **Mit Node.js:**
  ```bash
  node scripts/serve.mjs
  ```
  Danach öffnen: `http://localhost:8080`

- **Mit Python 3 (auch ideal auf Raspberry Pi):**
  ```bash
  python3 -m http.server 8080
  ```

- **Mit VS Code:**
  Erweiterung *Live Server* auf `index.html` ausführen.

## Deployment

### GitHub Pages
1. Repository auf GitHub pushen.
2. Unter **Settings → Pages** als Quelle den Branch `main` und den Ordner `/ (root)` wählen.
3. Alle Pfade sind relativ (`./styles/...`, `./src/...`) — kein Build-Schritt erforderlich.

### Raspberry Pi
- Dateien in `/var/www/html/game/` kopieren (Nginx/Apache/Caddy) **oder** direkt per `node scripts/serve.mjs 8080` bzw. `python3 -m http.server 8080` ausliefern.

---

## Steuerung (Schritt 1)

| Taste | Aktion |
|---|---|
| `Leertaste` | Manuelle Pause umschalten (`isManualPaused`) |
| `1` | Geschwindigkeit 1 (`1×`) |
| `2` | Geschwindigkeit 2 (`2×`) |
| `3` | Geschwindigkeit 3 (`4×`) |
| `Maus ziehen / WASD` | Kamera auf dem Karten-Canvas bewegen (funktioniert dank `realDeltaTime` auch in Pause!) |

## Tests ausführen

```bash
node --test tests/timeSystem.test.mjs
```
