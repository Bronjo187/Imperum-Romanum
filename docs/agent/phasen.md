# Phasenplan: Punische Kriege (500–270 v. Chr. und folgende)

Quelle: Video-Übersicht des Nutzers (Zeitmarken in Klammern), abgeglichen mit dem Code (nur gelesen, nicht gespielt).
Status: `[ ]` offen · `[~]` in Arbeit · `[x]` fertig. Nach jedem Schritt hier abhaken.

## Phase 1 – Verträge & Messana-Krise

- [ ] **1. Verträge & Interessensphären** [03:07], Aufwand mittel
  - Ziel: Karthago ist zuerst Handelspartner mit Nichtangriffspakt. Erst wenn Rom Italien eint und Syrakus/Messana berührt, kippt die Beziehung in eine Krise (Messana-Ereignis). Übergang Akt I → Akt II.
  - Vorhanden: Karthago startet neutral (`diplomacyModule.js`), Krisen-Dialoge (`data/crisisEvents.js`, `politicsModule._activateCrisis`), Akt-II-Auslöser `campaignModule._checkSicilyCaravanUnlock` (Italien geeint + Syrakus-Hafen erkundet).
  - Fehlt: Pakt-/Handelsstatus, Messana-Ereignis, Kriegserklärung durch die KI.
  - Achtung: Die KI erklärt heute nie selbst Krieg. Ohne das greifen Punkt 3 und 4 kaum.

## Phase 2 – Treue, Cato, Colonia

- [ ] **5. Bundesgenossen-Treue & Nachschub** [08:21], klein bis mittel
  - Ziel: Feindliche Armee in Italien senkt die Loyalität eroberter italischer Städte. Wahl: Geiseln/Garnisonen (teuer) oder Abfall an Karthago riskieren.
  - Vorhanden: Loyalität, Garnisonen, Aufstände (`_updateOccupiedCitiesDaily`, `_triggerCityRevolt`).
  - Fehlt: Geiseln, Abfall an Karthago.
  - Achtung: Nach der Einigung sind die italischen Hauptstädte `italianCore` und ohne Unruhe. Invasionen brauchen eine Ausnahme.
- [ ] **7. Catos „Ceterum censeo“** [10:56], klein
  - Ziel: Nach dem ersten großen Sieg fordern Hardliner im Senat die Zerstörung Karthagos, auch wenn Karthago harmlos ist.
  - Vorhanden: Fraktionen Optimaten/Militaristen, Mandate (`politicsModule.issueSenateMandate`), `razeCity`.
  - Fehlt: Mandat „Karthago zerstören“.
  - Achtung: Mandate laufen nach 210 Ticks (21 Tagen) ab. Dieses braucht eine längere Frist.
- [ ] **8. Zerstörung & Neugründung** [11:52], klein
  - Ziel: Zerstörte Großstadt ist Ruine (kein Unterhalt, hohe Beute). Spät: „Colonia neu gründen“, teuer, sehr ertragreich.
  - Vorhanden: Zerstören mit Beute (`razed`), Wiederaufbau (`rebuildCity`, `_processRebuilds`).
  - Fehlt: Colonia-Variante.
  - Achtung: Es gibt keine Kaiserzeit. Möglicher Auslöser: entmachteter Senat (`senateMode: 'autocracy'`).

## Phase 3 – Seekrieg & Söldner

- [ ] **3. Seekrieg & Corvus** [04:40], mittel
  - Ziel: Karthago beherrscht anfangs das Meer und überfällt Italiens Küsten. Roms Seekampf-Malus endet mit dem Corvus.
  - Vorhanden: Forschung `navy_corvus` (+20 %, braucht 2 versenkte karthagische Schiffe), Patrouillen, Überfall-Logik `_raidCity` (nur Barbaren/Piraten).
  - Fehlt: Anfangs-Malus, Küstenüberfälle Karthagos.
  - Achtung: Der Malus darf die 2 Versenkungen nicht praktisch unmöglich machen.
- [ ] **2. Bundesgenossen vs. Söldner** [05:03], mittel
  - Ziel: Karthago wirbt schnell teure Söldner; bei leerer Kasse Söldneraufstand im Hinterland. Rom erhält aus treuen italischen Städten billigeren Nachschub.
  - Vorhanden: KI-Wirtschaft mit Sold (`_updateAiFactionsEconomyDaily`), Rebellen-Spawns.
  - Fehlt: Söldneraufstand (leere Kasse ist heute folgenlos), billiger Nachschub.

## Phase 4 – Numidien & Hannibal

- [ ] **6. Salami-Taktik & Vertragsbruch-Vorwand** [10:12], mittel
  - Ziel: Friedensoption „Entmilitarisierung / Kriegsverbot“; über Numidien (Massinissa) Provokationen fördern, die einen Kriegsgrund ohne Volks-/Senats-Malus liefern.
  - Vorhanden: Vasallen-Frieden `subjugate`, Tribut, `fabricateCasusBelli`, `offerPeace`.
  - Fehlt: Rüstungsverbot, Provokation.
  - Vorschlag: Aktion „Numider anstiften“ statt neuer Fraktion (es gibt nur ein karthagisches Lager `numidianCamp`).
- [ ] **4. Hannibals Alpen-Krise** [07:01], groß
  - Ziel: Geskriptetes Ereignis in Akt II: Elite-Armee mit Elefanten (Bonus gegen Moral/Garnison) zieht über die Alpen, verliert dabei HP, bindet Norditalien.
  - Vorhanden: Alpenpässe (`MOUNTAIN_PASS`, `map/passRoutes.js`).
  - Fehlt: Ereignis, Übergangsverluste, Elefanten samt Modell. Ein „Hannibal-Faktor“ wurde im Code nicht gefunden.
