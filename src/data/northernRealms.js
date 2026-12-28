// @ts-check

/**
 * Völker Nordeuropas: eine Liste für Namen, Farben, Wappen, Hauptort und Startheer.
 * Die Namen sind überwiegend durch griechische und römische Autoren überliefert (Caesar, Tacitus,
 * Ptolemaios), teils erst Jahrhunderte nach der Spielzeit.
 */

export const NORTHERN_REALMS = Object.freeze([
  { id: 'britons', name: 'Catuvellaunen', article: 'die Catuvellaunen', capitalId: 'camulodunum', capitalName: 'Camulodunum', army: 'Streitwagen der Catuvellaunen', culture: 'Britannien, Südosten', color: '#32657b', light: '#72b0ca', emblem: 0 },
  { id: 'brigantes', name: 'Briganten', article: 'die Briganten', capitalId: 'isurium', capitalName: 'Isurium', army: 'Krieger der Briganten', culture: 'Britannien, Norden', color: '#983e63', light: '#d590ac', emblem: 1 },
  { id: 'silures', name: 'Silurer', article: 'die Silurer', capitalId: 'isca', capitalName: 'Isca', army: 'Bergkrieger der Silurer', culture: 'Bergland von Wales', color: '#306529', light: '#68c15c', emblem: 4 },
  { id: 'caledonians', name: 'Kaledonier', article: 'die Kaledonier', capitalId: 'devana', capitalName: 'Devana', army: 'Hochlandschar', culture: 'Das Hochland im Norden', color: '#3f327b', light: '#8272ca', emblem: 2 },
  { id: 'iverni', name: 'Iverner', article: 'die Iverner', capitalId: 'iernis', capitalName: 'Iernis', army: 'Gefolge der Iverner', culture: 'Die grüne Insel', color: '#98683e', light: '#d5b090', emblem: 0 },
  { id: 'belgae', name: 'Belger', article: 'die Belger', capitalId: 'durocortorum', capitalName: 'Durocortorum', army: 'Belgischer Heerbann', culture: 'Land zwischen Seine und Rhein', color: '#296557', light: '#5cc1a9', emblem: 1 },
  { id: 'veneti', name: 'Veneter', article: 'die Veneter', capitalId: 'darioritum', capitalName: 'Darioritum', army: 'Küstenkrieger der Veneter', culture: 'Seefahrer der Aremorica', color: '#7b3277', light: '#ca72c5', emblem: 3 },
  { id: 'frisii', name: 'Friesen', article: 'die Friesen', capitalId: 'flevum', capitalName: 'Flevum', army: 'Friesisches Aufgebot', culture: 'Marschland an der Küste', color: '#79983e', light: '#bdd590', emblem: 3 },
  { id: 'chauci', name: 'Chauken', article: 'die Chauken', capitalId: 'treva', capitalName: 'Treva', army: 'Aufgebot der Chauken', culture: 'Zwischen Ems und Elbe', color: '#293f65', light: '#5c81c1', emblem: 3 },
  { id: 'germans', name: 'Chatten', article: 'die Chatten', capitalId: 'mattium', capitalName: 'Mattium', army: 'Chattische Gefolgschaft', culture: 'Bergwälder an Eder und Fulda', color: '#7b3238', light: '#ca7279', emblem: 2 },
  { id: 'cherusci', name: 'Cherusker', article: 'die Cherusker', capitalId: 'cheruskia', capitalName: 'Weserburg', army: 'Cheruskische Gefolgschaft', culture: 'Wälder an der Weser', color: '#3e9852', light: '#90d59f', emblem: 4 },
  { id: 'suebi', name: 'Sueben', article: 'die Sueben', capitalId: 'semnonia', capitalName: 'Semnonenhain', army: 'Suebischer Heerbann', culture: 'Bund an der Elbe', color: '#482965', light: '#905cc1', emblem: 2 },
  { id: 'cimbri', name: 'Kimbern', article: 'die Kimbern', capitalId: 'borremose', capitalName: 'Borremose', army: 'Kimbrische Schar', culture: 'Die Halbinsel im Norden', color: '#7b6d32', light: '#cab872', emblem: 4 },
  { id: 'suiones', name: 'Suionen', article: 'die Suionen', capitalId: 'skara', capitalName: 'Skara', army: 'Gefolge der Suionen', culture: 'Seefahrer des Nordens', color: '#3e9098', light: '#90ced5', emblem: 3 },
  { id: 'gutones', name: 'Gutonen', article: 'die Gutonen', capitalId: 'gothiscandza', capitalName: 'Gothiscandza', army: 'Gutonische Speerschar', culture: 'Weichselmündung', color: '#65294e', light: '#c15c9a', emblem: 0 },
  { id: 'lugii', name: 'Lugier', article: 'die Lugier', capitalId: 'calisia', capitalName: 'Calisia', army: 'Lugischer Kampfverband', culture: 'Zwischen Oder und Weichsel', color: '#4a7b32', light: '#8fca72', emblem: 1 },
  { id: 'boii', name: 'Boier', article: 'die Boier', capitalId: 'boiohaemum', capitalName: 'Závist', army: 'Boische Krieger', culture: 'Kelten in Böhmen', color: '#3e4198', light: '#9092d5', emblem: 1 },
  { id: 'aestii', name: 'Ästier', article: 'die Ästier', capitalId: 'sambia', capitalName: 'Sambia', army: 'Bernsteinwacht', culture: 'Sammler des Bernsteins', color: '#653929', light: '#c1775c', emblem: 0 },
  { id: 'venedi', name: 'Venether', article: 'die Venether', capitalId: 'venedia', capitalName: 'Venedenburg', army: 'Venethische Schar', culture: 'Wälder östlich der Weichsel', color: '#327b5b', light: '#72caa3', emblem: 4 },
  { id: 'bastarnae', name: 'Bastarnen', article: 'die Bastarnen', capitalId: 'clepidava', capitalName: 'Clepidava', army: 'Bastarnische Reiter', culture: 'Karpatenvorland', color: '#8a3e98', light: '#ca90d5', emblem: 4 },
  { id: 'sarmatians', name: 'Sarmaten', article: 'die Sarmaten', capitalId: 'gelonus', capitalName: 'Gelonos', army: 'Sarmatische Panzerreiter', culture: 'Steppenreiter am Dnepr', color: '#5d6529', light: '#b4c15c', emblem: 2 },
]);

/** Wappenzeichnungen (SVG-Pfade im Feld 40×44), `emblem` ist die Nummer. */
export const NORTHERN_EMBLEMS = Object.freeze([
  '<circle cx="20" cy="21" r="10"/><path d="M20 11v20M10 21h20"/>',
  '<path d="M20 8l11 5v9c0 7-5 11-11 13-6-2-11-6-11-13v-9zM20 8v27"/>',
  '<path d="M20 34V8M20 16l-8-6M20 16l8-6M20 24l-10-7M20 24l10-7"/>',
  '<path d="M8 27h24l-5 7H13zM20 27V9M20 11c7 2 9 8 9 12H20"/>',
  '<path d="M9 9l22 24M31 9L9 33M9 9h7M9 9v7M31 9h-7M31 9v7"/>',
]);

/** Nachschlagetabelle `Reich -> Wert`. */
export const northern = (pick) => Object.fromEntries(NORTHERN_REALMS.map((r) => [r.id, pick(r)]));
