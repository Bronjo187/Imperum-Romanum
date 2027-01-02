# Sieben Phasen: Punische Kriege

Aufteilung der vier Pakete aus `pakete.md` (Nummern in Klammern = Elemente dort).
Status: `[ ]` offen · `[~]` in Arbeit · `[x]` fertig. Nur hier abhaken.
Je Phase: Logik mit kleinen Node-Tests, UI/3D mit Screenshot, dann committen.

| Phase | Paket | Inhalt | Braucht | Status |
|---|---|---|---|---|
| 1 | 1 | Verträge & KI-Krieg | – | `[x]` |
| 2 | 1 | Messana-Krise | 1 | `[x]` |
| 3 | 2 | Treue, Cato, Colonia | 1 | `[x]` |
| 4 | 3 | Seekrieg & Corvus | 1 | `[x]` |
| 5 | 3 | Söldner & Bundesgenossen | 1 | `[x]` |
| 6 | 4 | Numidien & Entmilitarisierung | 1 | `[x]` |
| 7 | 4 | Hannibals Alpenzug | 1, 2, 3 | `[x]` |

## Phase 1 – Verträge & KI-Krieg (1)
- [x] Status Nichtangriffspakt/Handel zwischen Rom und Karthago (`diplomacyModule.js`)
- [x] Handelsertrag und Anzeige im Diplomatie-Fenster
- [x] KI kann selbst den Krieg erklären (über `commandDispatcher.js`)
- Fertig, wenn: Karthago startet mit Pakt und kann ihn durch Krieg beenden.
- Umgesetzt: Feld `pact` je Beziehung, +1 Gold/Tag (`PACT_TRADE_GOLD_PER_DAY`), KI-Krieg gegen Rom ab Beziehung −75. Offen: ob Karthagos Truppen im Krieg tatsächlich Italien erreichen, ist nicht geprüft.

## Phase 2 – Messana-Krise (1)
- [x] Auslöser bei Start der Sizilien-Karawane (`_checkSicilyCaravanUnlock`)
- [x] Krisen-Dialog mit Entscheidungen (Muster `data/crisisEvents.js`)
- [x] Folgen: Pakt halten oder brechen, Übergang zu Akt II
- Fertig, wenn: Jede Entscheidung führt nachvollziehbar zu Frieden oder Krieg.
- Umgesetzt: Krise `messana` beim nächsten Wochen-Tick nach Karawanen-Start, nur bei bestehendem Pakt; Ergebnis in `campaign.messanaDecision`.

## Phase 3 – Treue, Cato, Colonia (5, 7, 8)
- [x] Feind in Italien senkt Loyalität, auch in Kernstädten
- [x] Geiseln als Befehl; Abfall an Karthago
- [x] Mandat „Karthago zerstören“ mit längerer Frist
- [x] „Colonia neu gründen“ nach entmachtetem Senat
- Fertig, wenn: Alle drei sind spielbar und getestet.
- Umgesetzt: `city.invader` (Heer in Italien), Befehle `TAKE_HOSTAGES` und `FOUND_COLONIA`, Mandat `destroy_carthage` (180 Tage). Messana steht als neutrale Stadt an Siziliens Nordostspitze (ohne Hafen); „Messana helfen“ bringt sie unter römische Besatzung.

## Phase 4 – Seekrieg & Corvus (3)
- [x] Römischer Seekampf-Malus bis `navy_corvus`
- [x] Karthagische Küstenüberfälle (Überfall-Logik `_raidCity`)
- Fertig, wenn: Corvus bleibt trotz Malus erreichbar.
- Umgesetzt: Seekampf ×0,8 gegen Karthago bis `navy_corvus`; Flotten Karthagos plündern im Krieg ungeschützte italische Küstenstädte (`_updateCarthageRaids`). Balance nicht in einer Partie erprobt.

## Phase 5 – Söldner & Bundesgenossen (2)
- [x] Schnell rekrutierte, teure Söldner für Karthago
- [x] Söldneraufstand bei leerer Kasse
- [x] Billiger Nachschub für Rom aus treuen italischen Städten
- Fertig, wenn: Eine leere Kasse löst deterministisch einen Aufstand aus.
- Umgesetzt: Karthago wirbt im Krieg Söldner (`HIRE_MERCENARIES`, 180 Gold, Sold 12); reicht die Kasse nicht, meutern sie (bekämpfen Heere, erobern keine Städte Karthagos). Rom zahlt in treuen italischen Städten (Loyalität ≥ 70) 30 % weniger. Nicht in einer Partie erprobt.

## Phase 6 – Numidien & Entmilitarisierung (6)
- [x] Friedensoption Kriegsverbot (keine Rekrutierung nach Vorgabe)
- [x] Aktion „Numider anstiften“: Kriegsgrund ohne Volks-/Senats-Malus
- Fertig, wenn: Beides läuft über Diplomatie-Befehle.
- Umgesetzt: `OFFER_PEACE` mit `demilitarize` (Kriegsstand ≥ 40, 120 Tage keine Rüstung und keine Kriegserklärung des Gegners); `INCITE_NUMIDIANS` (60 Gold, Kriegsgrund gegen Karthago). Beides im Diplomatie-Fenster, nicht im Eroberungs-Overlay.

## Phase 7 – Hannibals Alpenzug (4)
- [x] Geskriptetes Ereignis in Akt II, Armee jenseits der Alpen
- [x] HP-Verlust beim Passübergang
- [x] Elefanten: Bonus gegen Garnisonen, 3D-Modell
- Fertig, wenn: Die Armee erreicht über die Pässe Norditalien.
- Umgesetzt: `src/gameplay/hannibal.js`. Nach der Einigung Italiens und bei Krieg mit Karthago: 30 Tage Vorwarnung, dann Heer (320 HP, Angriff 30) über den Mont-Cenis, −8 HP je Passkachel, ×1,5 gegen Garnisonen, Elefanten (Blender: `tools/blender/build_elephant.py`, `elephantModel.js`); bei Frieden Abzug. Einmal pro Partie, nicht in einer Partie erprobt.

## Nachtrag: Etappen-Frieden (`src/gameplay/punicPeace.js`)
- Erster Krieg: Ohne Tross & Flotte 3 oder Senatsbeschluss (`AFRICA_DECREE`) verlieren römische Heere in Afrika täglich Stärke; keine Unterwerfung Karthagos.
- Jeder Frieden mit Karthago: 10 Jahre Waffenruhe. „Tribut“ = Reparationen (1 Jahr) plus punische Städte auf den Inseln.
- In der Ruhe: Illyrer (1 J.), Boier (3 J.), Barkiden in Hispanien (4 J.), Makedonien (6 J.); danach Revanche.
- Krieg gegen Karthago ≥ 1 Jahr: 2 Jahre Kriegsmüdigkeit; neue Kriegserklärung kostet Volk und Senat und löst die Krise `war_weariness` aus.
- Nicht in einer Partie erprobt.
