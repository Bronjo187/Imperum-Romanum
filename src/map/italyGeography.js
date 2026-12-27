// @ts-check

/**
 * Reine 2D-Geografie-Definition des Vertical-Slice-Ausschnitts:
 * Italien, Sizilien, Mittelmeer, unpassierbare Alpen (mit Pässen) sowie das
 * passierbare Apennin-Hügelland entlang der italienischen Halbinsel.
 *
 * Koordinatenkonvention:
 * - Geografische Eingabe: [lon, lat] in Grad Ost / Nord
 * - Weltkoordinaten: X = West(-60) .. Ost(+210), Z = Nord(-65) .. Süd(+115); der Nullpunkt liegt bei Italien
 *   und nicht in der Kartenmitte, damit die Karte nach Osten und Süden wachsen konnte
 */

export const MAP_BOUNDS = Object.freeze({
  WORLD_WIDTH: 270,
  WORLD_HEIGHT: 180,
  GRID_COLS: 270,
  GRID_ROWS: 180,
  /** Abstand vom Weltnullpunkt zum West- und Nordrand. */
  ORIGIN_X: 60,
  ORIGIN_Z: 65,
  /** Kernraum (Italien bis Karthago): hier gilt die handgebaute Karte, nur hier entstehen Piraten- und Barbarenlager. */
  CORE_COLS: 120,
  CORE_ROWS: 130,
  CELL_SIZE: 1.0,
  WATER_SURFACE_Y: 0.12,
  LON_CENTER: 12.6,
  LON_SPAN: 12.6,
  LAT_CENTER: 41.7,
  LAT_SPAN: 11.4,
});

/**
 * Projiziert geografische Koordinaten [lon, lat] proportional in 2D-Weltkoordinaten [x, z].
 * @param {number} lon
 * @param {number} lat
 * @returns {[number, number]}
 */
export function geoToWorld(lon, lat) {
  const x = ((lon - MAP_BOUNDS.LON_CENTER) / MAP_BOUNDS.LON_SPAN) * 108;
  const z = ((MAP_BOUNDS.LAT_CENTER - lat) / MAP_BOUNDS.LAT_SPAN) * 116;
  return [x, z];
}

/**
 * @param {Array<[number, number]>} geoPoints
 * @returns {Array<[number, number]>}
 */
function polyGeo(geoPoints) {
  return geoPoints.map(([lon, lat]) => geoToWorld(lon, lat));
}

/** Wüste: Hinterland von Karthago sowie der ganze Süden der Karte (Libyen, Ägypten, Sinai). */
export const isDesertAt = (x, z) => (x < -8 && z > 43.5) || z > 83.5;

/**
 * Landmassen-Polygone im Vertical Slice (Italienischer Stiefel + Nordrand, Sizilien, Sardinien, Korsika).
 */
export const LAND_POLYGONS = Object.freeze({
  /** Italienische Halbinsel inkl. Po-Ebene, Alpenbogen & Adriaküste */
  italyMainland: polyGeo([
    // Nordwest- bis Nordost-Rand (Alpenhinterland)
    [6.1, 47.6],
    [17.6, 47.6],
    [17.6, 45.1],
    // Istrien / Golf von Triest / Venetien
    [14.3, 45.25],
    [13.65, 45.7],
    [12.9, 45.65],
    [12.35, 45.42],
    [12.52, 44.85],
    // Adriaküste (Romagna -> Marken -> Abruzzen)
    [12.58, 44.06],
    [13.52, 43.62],
    [13.9, 42.95],
    [14.28, 42.45],
    [14.95, 42.02],
    // Gargano-Sporn
    [16.18, 41.88],
    [15.92, 41.52],
    // Apulien & Absatz
    [16.87, 41.12],
    [17.95, 40.63],
    [18.52, 40.15],
    [18.38, 39.8],
    [17.98, 40.04],
    // Golf von Tarent
    [17.24, 40.48],
    [16.52, 39.78],
    [17.12, 39.1],
    [16.6, 38.82],
    // Kalabrien (Stiefelspitze)
    [16.1, 37.94],
    [15.66, 38.06],
    [15.88, 38.68],
    [16.02, 39.38],
    // Tyrrhenische Küste (Kampanien -> Latium -> Toskana -> Ligurien)
    [15.28, 40.04],
    [14.76, 40.66],
    [14.12, 40.82],
    [13.55, 41.22],
    [12.28, 41.73],
    [11.78, 42.1],
    [11.12, 42.42],
    [10.52, 42.94],
    [10.28, 43.58],
    [9.82, 44.1],
    [8.94, 44.42],
    [8.45, 44.28],
    [7.58, 43.82],
    [6.1, 43.45],
  ]),

  /** Sizilien (kompakt & maßstabsgetreu zum italienischen Festland, klare Straße von Messina) */
  sicily: polyGeo([
    [15.22, 38.12],
    [15.04, 37.54],
    [15.16, 37.1],
    [14.96, 36.84],
    [14.22, 37.1],
    [13.52, 37.36],
    [12.78, 37.76],
    [13.02, 38.08],
    [13.68, 38.05],
    [14.35, 38.0],
    [14.94, 38.08],
  ]),

  /** Sardinien (maßstabsgetreu im westlichen Tyrrhenischen Meer) */
  sardinia: polyGeo([
    [8.42, 40.98],
    [9.34, 41.02],
    [9.58, 40.36],
    [9.46, 39.28],
    [8.86, 39.06],
    [8.44, 39.48],
    [8.36, 40.34],
  ]),

  /** Korsika (kompakt & proportional nördlich von Sardinien) */
  corsica: polyGeo([
    [9.24, 42.72],
    [9.38, 42.16],
    [9.18, 41.58],
    [8.84, 41.72],
    [8.78, 42.26],
    [9.02, 42.64],
  ]),

  /**
   * Nordafrika / Karthago (historisch orientierte Küstenlinie: Ost-Numidien, Bizerte,
   * Bucht von Utica, Golf von Tunis mit Lagune, Halbinsel Kap Bon & Golf von Hammamet).
   * Süd- und Westrand ragen weit über die Kartengrenzen hinaus, damit am Diorama-Sockel
   * durchgehend echtes Binnenland ohne künstliche Südküste oder Wasserstreifen entsteht.
   */
  northAfrica: polyGeo([
    [3.6, 36.92],   // Überstand weit hinter Westrand (x < -75)
    [5.35, 36.94],
    [6.65, 37.04],
    [7.85, 36.98],
    [8.85, 37.02],
    [9.45, 37.24],
    [9.88, 37.3],   // Cap Blanc / Bizerte
    [10.04, 37.14], // Bucht von Utica
    [10.16, 36.96], // Nordwestufer Golf von Tunis
    [10.34, 36.87], // Halbinsel Karthago (Byrsa / Kothon-Spitze)
    [10.22, 36.74], // Lagune / innere Bucht von Tunis
    [10.48, 36.68], // Südufer Golf von Tunis
    [10.74, 36.85], // Westflanke Kap Bon
    [11.08, 37.09], // Nordspitze Kap Bon (gegenüber Sizilien)
    [11.2, 36.95],  // Ostküste Kap Bon (Kelibia)
    [10.96, 36.64], // Südostflanke Kap Bon
    [10.56, 36.38], // Golf von Hammamet
    [10.68, 35.92], // Hadrumetum / Sousse
    [11.06, 35.58], // Sahel-Küste
    [11.12, 35.05], // Südost-Küstenfortführung über Südrand hinaus
    [11.15, 33.2],  // Überstand weit hinter Südrand Ost (z > +85)
    [3.6, 33.2],    // Überstand weit hinter Südrand West
  ]),
});

/**
 * Sanfte nordafrikanische Sanddünen-Ketten (passierbar, fließende Dünenkämme statt spitzer Berge).
 */
export const NORTH_AFRICA_DUNE_RIDGES = Object.freeze([
  {
    id: 'dunes-west-erg',
    name: 'Westliche Dünenkette',
    width: 4.8,
    duneHeight: 1.15,
    points: polyGeo([
      [5.9, 36.25],
      [7.15, 36.12],
      [8.35, 36.02],
      [9.4, 35.88],
    ]),
  },
  {
    id: 'dunes-central',
    name: 'Zentrale Dünenwellen',
    width: 4.2,
    duneHeight: 1.05,
    points: polyGeo([
      [8.1, 36.48],
      [9.15, 36.38],
      [9.95, 36.22],
    ]),
  },
  {
    id: 'dunes-sahel',
    name: 'Südliche Dünenzüge',
    width: 4.0,
    duneHeight: 0.95,
    points: polyGeo([
      [9.35, 35.62],
      [10.1, 35.55],
      [10.65, 35.42],
    ]),
  },
  {
    id: 'dunes-south-border-west',
    name: 'Südwestliche Erg-Dünen',
    width: 4.4,
    duneHeight: 0.78,
    points: polyGeo([
      [5.1, 35.38],
      [6.25, 35.28],
      [7.45, 35.34],
      [8.55, 35.22],
    ]),
  },
  {
    id: 'dunes-south-border-east',
    name: 'Südöstliche Sahara-Ausläufer',
    width: 4.0,
    duneHeight: 0.72,
    points: polyGeo([
      [8.6, 35.24],
      [9.55, 35.32],
      [10.35, 35.24],
      [10.95, 35.28],
    ]),
  },
]);

/**
 * Unpassierbare nordafrikanische Steildünen & Sandsteinklippen (klar im 2D-Grid markiert).
 * Lassen strategische Korridore zwischen Karthago, Utica, Kap Bon und Feldlagern frei.
 */
export const NORTH_AFRICA_STEEP_ZONES = Object.freeze([
  {
    id: 'steep-tell-cliffs',
    name: 'Sandsteinklippen des Tell',
    width: 2.05,
    cliffHeight: 2.35,
    points: polyGeo([
      [6.45, 36.74],
      [7.35, 36.78],
      [8.15, 36.7],
    ]),
  },
  {
    id: 'steep-southern-erg',
    name: 'Große Steildünen',
    width: 2.45,
    cliffHeight: 2.55,
    points: polyGeo([
      [6.55, 35.72],
      [7.65, 35.64],
      [8.75, 35.58],
    ]),
  },
]);

/**
 * Fruchtbare Oasen- & Küsten-Olivenstreifen in Nordafrika (Medjerda-Tal, Kap Bon, Hinterland-Oase).
 */
export const NORTH_AFRICA_OASES = Object.freeze([
  {
    id: 'oasis-medjerda',
    name: 'Medjerda-Flussoase',
    center: geoToWorld(9.88, 36.92),
    radius: 3.1,
  },
  {
    id: 'oasis-cap-bon',
    name: 'Gärten von Kap Bon',
    center: geoToWorld(10.82, 36.74),
    radius: 2.4,
  },
  {
    id: 'oasis-inland',
    name: 'Karawanen-Oase',
    center: geoToWorld(9.72, 36.22),
    radius: 2.3,
  },
]);

/**
 * Unpassierbare Hochgebirgszüge im einheitlichen 2D-Höhenfeld (DEM-Relief).
 * - Alpenwall: mächtiges, zusammenhängendes Hochgebirgsmassiv mit Schneegrenze
 * - Ätna: proportionaler, geschlossener Vulkan im Osten Siziliens (deutlich niedriger als Alpen)
 * - Sardinien: kompakter, niedriger Mittelgebirgskamm ohne Alpen-Spitzen
 */
export const MOUNTAIN_RANGES = Object.freeze([
  {
    id: 'alps',
    name: 'Alpenwall',
    width: 6.4,
    peakHeight: 8.8,
    snowLine: 5.0,
    points: polyGeo([
      [6.4, 44.15],
      [6.95, 44.95],
      [7.15, 45.75],
      [8.3, 46.25],
      [9.7, 46.42],
      [11.35, 46.72],
      [12.95, 46.65],
      [14.25, 46.32],
      [15.4, 46.18],
      [16.8, 46.35],
    ]),
  },
  {
    id: 'etna',
    name: 'Ätna-Massiv',
    width: 2.05,
    peakHeight: 4.1,
    snowLine: 4.3,
    points: polyGeo([
      [14.8, 37.8],
      [14.92, 37.76],
    ]),
  },
  {
    id: 'sardinia-ridge',
    name: 'Gennargentu-Mittelgebirge',
    width: 1.75,
    peakHeight: 2.45,
    snowLine: 9.0,
    points: polyGeo([
      [9.16, 40.42],
      [9.22, 39.94],
      [9.14, 39.54],
    ]),
  },
]);

/**
 * Passierbare mediterrane Hügellandschaften entlang der italienischen Halbinsel
 * (Verteilung entlang des Apennin-Rückgrats von Ligurien über Mittelitalien bis Kalabrien)
 * sowie sanftes Mittelgebirgs-/Hügelrelief auf Korsika & Sizilien.
 */
export const HILL_RANGES = Object.freeze([
  {
    id: 'apennine-hills-north',
    width: 3.7,
    hillHeight: 1.45,
    points: polyGeo([
      [8.55, 44.46],
      [9.45, 44.36],
      [10.38, 44.14],
      [11.35, 43.88],
      [12.18, 43.55],
    ]),
  },
  {
    id: 'apennine-hills-central',
    width: 4.5,
    hillHeight: 1.8,
    points: polyGeo([
      [12.18, 43.55],
      [12.82, 43.02],
      [13.42, 42.46],
      [13.94, 41.88],
      [14.48, 41.36],
      [15.02, 40.88],
    ]),
  },
  {
    id: 'apennine-hills-south',
    width: 3.4,
    hillHeight: 1.45,
    points: polyGeo([
      [15.02, 40.88],
      [15.48, 40.42],
      [15.84, 39.88],
      [16.12, 39.28],
      [16.18, 38.68],
      [15.92, 38.18],
    ]),
  },
  {
    id: 'tuscan-foothills',
    width: 2.9,
    hillHeight: 1.0,
    points: polyGeo([
      [10.95, 43.44],
      [11.55, 43.08],
      [11.98, 42.68],
    ]),
  },
  {
    id: 'sicily-hills',
    width: 1.85,
    hillHeight: 0.95,
    points: polyGeo([
      [13.25, 37.88],
      [13.82, 37.78],
      [14.32, 37.62],
      [14.18, 37.34],
    ]),
  },
  {
    id: 'corsica-ridge',
    width: 1.45,
    hillHeight: 1.1,
    points: polyGeo([
      [9.06, 42.45],
      [9.12, 42.12],
      [9.06, 41.78],
    ]),
  },
]);

/**
 * Strukturierte 2D-Flussdaten für Italien:
 * - Norditalien als echtes baumartiges Einzugsgebiet: Alpen-Zuflüsse (Ticino, Adda, Mincio, Etsch)
 *   münden nacheinander in EINEN gemeinsamen Hauptstrom (Po), der sich erst kurz vor der
 *   Adria-Küste in kurze, eng beieinanderliegende Mündungsarme aufspaltet.
 * - Mittelitalien: Tiber (durch Mittelitalien an Rom vorbei zur Mündung bei Ostia) & Arno.
 * - Süditalien: dezente Küstenflüsse (Volturno, Ofanto).
 *
 * Reine 2D-Kartendaten ohne Einfluss auf isPassable() oder A*-Wegfindung.
 */
export const RIVER_DEFINITIONS = Object.freeze([
  // --- Norditalien: EIN gemeinsamer Hauptstrom (Po) von West nach Ost ---
  Object.freeze({
    id: 'po-main',
    name: 'Po',
    region: 'north-delta',
    kind: 'main',
    widthStart: 0.34,
    widthEnd: 1.12,
    points: polyGeo([
      [7.65, 44.88],
      [8.38, 45.05],
      [9.22, 45.12],
      [10.15, 45.05],
      [11.05, 44.99],
      [11.82, 45.02],
      [12.34, 45.01],
      [12.82, 44.99],
    ]),
  }),

  // --- Alpen-Zuflüsse von Norden in den EINEN Hauptstrom (Po) ---
  Object.freeze({
    id: 'ticino',
    name: 'Ticino',
    region: 'north-delta',
    kind: 'tributary',
    widthStart: 0.24,
    widthEnd: 0.44,
    points: polyGeo([
      [8.68, 45.58],
      [8.88, 45.33],
      [9.16, 45.12],
    ]),
  }),
  Object.freeze({
    id: 'adda',
    name: 'Adda',
    region: 'north-delta',
    kind: 'tributary',
    widthStart: 0.24,
    widthEnd: 0.46,
    points: polyGeo([
      [9.46, 45.6],
      [9.62, 45.34],
      [9.88, 45.08],
    ]),
  }),
  Object.freeze({
    id: 'mincio',
    name: 'Mincio',
    region: 'north-delta',
    kind: 'tributary',
    widthStart: 0.24,
    widthEnd: 0.46,
    points: polyGeo([
      [10.64, 45.52],
      [10.74, 45.25],
      [10.94, 45.0],
    ]),
  }),
  Object.freeze({
    id: 'adige',
    name: 'Etsch',
    region: 'north-delta',
    kind: 'tributary',
    widthStart: 0.26,
    widthEnd: 0.54,
    points: polyGeo([
      [11.13, 45.494],
      [11.46, 45.36],
      [11.74, 45.02],
    ]),
  }),

  // --- Kurzer, enger Küsten-Deltafächer erst unmittelbar vor der Adria ---
  Object.freeze({
    id: 'po-delta-north',
    name: 'Po-Delta (Nordarm)',
    region: 'north-delta',
    kind: 'delta',
    widthStart: 0.54,
    widthEnd: 0.86,
    points: polyGeo([
      [12.14, 45.02],
      [12.44, 45.16],
      [12.78, 45.22],
    ]),
  }),
  Object.freeze({
    id: 'po-delta-venice',
    name: 'Venedig-Lagunenarm',
    region: 'north-delta',
    kind: 'delta',
    widthStart: 0.44,
    widthEnd: 0.82,
    points: polyGeo([
      [12.34, 45.12],
      [12.52, 45.3],
      [12.76, 45.38],
    ]),
  }),
  Object.freeze({
    id: 'po-delta-south',
    name: 'Po-Delta (Südarm)',
    region: 'north-delta',
    kind: 'delta',
    widthStart: 0.52,
    widthEnd: 0.84,
    points: polyGeo([
      [12.16, 45.0],
      [12.46, 44.84],
      [12.78, 44.78],
    ]),
  }),

  // --- Mittelitalien: Tiber (durch Mittelitalien bis Rom/Ostia) & Arno ---
  Object.freeze({
    id: 'tiber',
    name: 'Tiber',
    region: 'central',
    kind: 'main',
    widthStart: 0.3,
    widthEnd: 0.78,
    points: polyGeo([
      [12.06, 43.76],
      [12.34, 43.28],
      [12.44, 42.78],
      [12.489, 42.339],
      // Westlich an der Stadtmauer vorbei, südlich des Hafens ins Meer
      [12.367, 42.093],
      [12.349, 41.936],
      [12.367, 41.818],
      [12.262, 41.671],
      [12.098, 41.572],
    ]),
  }),
  Object.freeze({
    id: 'arno',
    name: 'Arno',
    region: 'central',
    kind: 'tributary',
    widthStart: 0.26,
    widthEnd: 0.58,
    points: polyGeo([
      [11.72, 43.72],
      [11.24, 43.78],
      [10.74, 43.72],
      [10.12, 43.68],
    ]),
  }),

  // --- Süditalien: dezente Neben-/Küstenflüsse ---
  Object.freeze({
    id: 'volturno',
    name: 'Volturno',
    region: 'south',
    kind: 'tributary',
    widthStart: 0.24,
    widthEnd: 0.52,
    points: polyGeo([
      [14.32, 41.42],
      [14.15, 41.16],
      [13.84, 40.98],
    ]),
  }),
  Object.freeze({
    id: 'ofanto',
    name: 'Ofanto',
    region: 'south',
    kind: 'tributary',
    widthStart: 0.24,
    widthEnd: 0.54,
    points: polyGeo([
      [15.32, 40.96],
      [15.78, 41.18],
      [16.3, 41.44],
    ]),
  }),
]);

/**
 * Bewusst ausgearbeitete strategische Gebirgspässe (Engpässe durch den Alpenwall).
 * Schneiden schmale, passierbare Korridore durch die unpassierbare Alpenmauer.
 */
export const MOUNTAIN_PASSES = Object.freeze([
  {
    id: 'pass-mont-cenis',
    name: 'Mont-Cenis-Pass (Westalpen)',
    center: geoToWorld(6.95, 45.22),
    radius: 2.55,
  },
  {
    id: 'pass-brenner',
    name: 'Brennerpass (Nordalpen)',
    center: geoToWorld(11.45, 46.72),
    radius: 2.6,
  },
  {
    id: 'pass-isonzo',
    name: 'Isonzo-Engpass (Ostalpen)',
    center: geoToWorld(14.1, 46.18),
    radius: 2.55,
  },
]);

/**
 * Benannte Regionen & Wahrzeichen für Karten-Inspektion und spätere Provinzen/Städte.
 */
/** Östlich davon liegen alle Städte der erweiterten Karte, westlich davon alle des Kernraums. */
export const EAST_X = 60;

export const NAMED_REGIONS = Object.freeze([
  { id: 'illyria', name: 'Illyrien', subtitle: 'Bergland östlich der Adria', pos: geoToWorld(17.9, 43.8), radius: 17 },
  { id: 'danube', name: 'Donauraum', subtitle: 'Thraker und Daker', pos: geoToWorld(24.5, 44.5), radius: 26 },
  { id: 'macedonia', name: 'Makedonien', subtitle: 'Bergland nördlich des Olymp', pos: geoToWorld(22.2, 41.0), radius: 14 },
  { id: 'thrace', name: 'Thrakien', subtitle: 'Landbrücke nach Asien', pos: geoToWorld(26.3, 41.8), radius: 13 },
  { id: 'hellas', name: 'Griechenland', subtitle: 'Hellas und Thessalien', pos: geoToWorld(22.3, 39.0), radius: 11 },
  { id: 'peloponnese', name: 'Peloponnes', subtitle: 'Sparta und Korinth', pos: geoToWorld(22.2, 37.4), radius: 9 },
  { id: 'aegean', name: 'Ägäisches Meer', subtitle: 'Inselmeer zwischen Hellas und Asien', pos: geoToWorld(25.2, 38.4), radius: 14 },
  { id: 'crete', name: 'Kreta', subtitle: 'Insel am Südrand der Ägäis', pos: geoToWorld(24.9, 35.2), radius: 11 },
  { id: 'asia-minor', name: 'Kleinasien', subtitle: 'Hochland von Anatolien', pos: geoToWorld(31.5, 39.0), radius: 34 },
  { id: 'cyprus', name: 'Zypern', subtitle: 'Kupferinsel', pos: geoToWorld(33.2, 35.0), radius: 10 },
  { id: 'levant', name: 'Levante', subtitle: 'Phönizische Küste', pos: geoToWorld(35.6, 33.4), radius: 14 },
  { id: 'nile-delta', name: 'Nildelta', subtitle: 'Kornkammer Ägyptens', pos: geoToWorld(31.0, 31.0), radius: 12 },
  { id: 'egypt', name: 'Ägypten', subtitle: 'Wüste westlich des Nils', pos: geoToWorld(28.0, 30.8), radius: 18 },
  { id: 'cyrenaica', name: 'Kyrenaika', subtitle: 'Grünes Küstenland und Wüste', pos: geoToWorld(22.0, 32.2), radius: 15 },
  { id: 'tripolitania', name: 'Tripolitanien', subtitle: 'Küste der Syrten', pos: geoToWorld(13.5, 32.2), radius: 22 },
  { id: 'black-sea', name: 'Schwarzes Meer', subtitle: 'Pontos Euxeinos', pos: geoToWorld(31.5, 43.0), radius: 34 },
  { id: 'ionian', name: 'Ionisches Meer', subtitle: 'Zwischen Süditalien und Hellas', pos: geoToWorld(18.9, 37.8), radius: 14 },
  { id: 'levantine-sea', name: 'Östliches Mittelmeer', subtitle: 'Seeweg nach Ägypten', pos: geoToWorld(28.5, 33.6), radius: 34 },
  { id: 'alps', name: 'Alpenwall', subtitle: 'Nordgrenze mit drei Pässen', pos: geoToWorld(10.2, 46.5), radius: 18 },
  { id: 'po-valley', name: 'Po-Ebene', subtitle: 'Fruchtbares Tiefland', pos: geoToWorld(10.6, 45.15), radius: 14 },
  { id: 'tuscany', name: 'Toskana & Etrurien', subtitle: 'Hügelland & Zypressenhaine', pos: geoToWorld(11.1, 43.4), radius: 10 },
  { id: 'latium', name: 'Latium (Rom)', subtitle: 'Tyrrhenischer Korridor', pos: geoToWorld(12.5, 41.9), radius: 9 },
  { id: 'apennines', name: 'Apennin-Hügelland', subtitle: 'Passierbare Hügellandschaft', pos: geoToWorld(13.6, 42.45), radius: 10 },
  { id: 'campania', name: 'Kampanien', subtitle: 'Golf von Neapel', pos: geoToWorld(14.4, 40.9), radius: 8 },
  { id: 'apulia', name: 'Apulien', subtitle: 'Adriatischer Küstenkorridor', pos: geoToWorld(16.9, 40.85), radius: 11 },
  { id: 'messina', name: 'Straße von Messina', subtitle: 'Meerenge nach Sizilien', pos: geoToWorld(15.48, 38.14), radius: 5.5 },
  { id: 'sicily', name: 'Sizilien & Ätna', subtitle: 'Strategische Mittelmeerinsel', pos: geoToWorld(14.1, 37.55), radius: 13 },
  { id: 'sardinia', name: 'Sardinien', subtitle: 'Westliches Mittelmeer', pos: geoToWorld(9.0, 40.1), radius: 11 },
  { id: 'corsica', name: 'Korsika', subtitle: 'Ligurisches Meer', pos: geoToWorld(9.1, 42.15), radius: 8 },
  { id: 'carthage-region', name: 'Karthago & Byrsa', subtitle: 'Punische Hauptstadt am Golf von Tunis', pos: geoToWorld(10.22, 36.84), radius: 7.5 },
  { id: 'gulf-of-tunis', name: 'Golf von Tunis', subtitle: 'Zufahrt zum Kothon von Karthago', pos: geoToWorld(10.56, 37.02), radius: 7.5 },
  { id: 'cap-bon', name: 'Kap Bon', subtitle: 'Strategische Halbinsel vor Sizilien', pos: geoToWorld(10.94, 36.88), radius: 6.5 },
  { id: 'utica-plain', name: 'Utica & Medjerda', subtitle: 'Fruchtbare punische Küstenebene', pos: geoToWorld(9.88, 37.08), radius: 7.5 },
  { id: 'numidian-dunes', name: 'Numidische Dünen', subtitle: 'Wüsten-Hinterland & Steildünen', pos: geoToWorld(8.0, 36.05), radius: 14 },
  { id: 'strait-of-sicily', name: 'Straße von Sizilien', subtitle: 'Seeweg zwischen Sizilien und Karthago', pos: geoToWorld(11.95, 37.45), radius: 10 },
  { id: 'adriatic', name: 'Adriatisches Meer', subtitle: 'Östlicher Seeweg', pos: geoToWorld(15.5, 43.2), radius: 18 },
  { id: 'tyrrhenian', name: 'Tyrrhenisches Meer', subtitle: 'Zentrales Mittelmeer', pos: geoToWorld(11.8, 39.8), radius: 18 },
]);

/**
 * Geprüfte Ankerpunkte (POIs / Spawns) in den 2D-Kartendaten für Schritt 3–5.
 * Jeder POI wird beim Laden der MapGrid strikt gegen isPassable(col, row, domain) validiert.
 */
export const MAP_POI_DEFINITIONS = Object.freeze({
  rome: Object.freeze({
    id: 'rome',
    name: 'Roma',
    subtitle: 'Hauptstadt & Startpunkt der ersten Legion',
    domain: 'land',
    geo: Object.freeze([12.52, 41.92]),
  }),
  ostiaPort: Object.freeze({
    id: 'ostiaPort',
    name: 'Hafen von Ostia',
    subtitle: 'Flottillen-Startpunkt & Ziel der Getreide-Karawane',
    domain: 'sea',
    geo: Object.freeze([12.02, 41.72]),
  }),
  syracusePort: Object.freeze({
    id: 'syracusePort',
    name: 'Hafen von Syrakus',
    subtitle: 'Sizilien-Hafen & Start der Getreide-Karawane',
    domain: 'sea',
    geo: Object.freeze([15.38, 37.06]),
  }),
  pirateCove: Object.freeze({
    id: 'pirateCove',
    name: 'Piratenbucht',
    subtitle: 'Versteck an Sardiniens Ostküste',
    domain: 'sea',
    geo: Object.freeze([9.51, 39.59]),
  }),
  barbarianCamp: Object.freeze({
    id: 'barbarianCamp',
    name: 'Barbarenlager',
    subtitle: 'Norditalien nahe den Alpen-Pässen',
    domain: 'land',
    geo: Object.freeze([11.35, 45.62]),
  }),
});

/**
 * Getrenntes 2D-Datenmodell für Städte & Feldlager (liegen strikt auf domain: 'land').
 * Jede Hafenstadt verweist per portId auf einen eigenen Seehafen in PORT_DEFINITIONS.
 */
export const CITY_DEFINITIONS = Object.freeze({
  rome: Object.freeze({
    id: 'rome',
    name: 'Roma',
    faction: 'rome',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'portusOstiae',
    geo: Object.freeze([12.52, 41.92]),
    poiId: 'rome',
    maxGarrisonHp: 300,
    defenseAttack: 16,
    taxIncomePerDay: 0,
    upkeepGrainPerDay: 0,
    upkeepGoldPerDay: 0,
    loyalty: 100,
    razeLoot: 0,
    occupyLoot: 0,
    razeMilitaristsDelta: 0,
    occupyMilitaristsDelta: 0,
  }),
  syracuse: Object.freeze({
    id: 'syracuse',
    name: 'Syrakus',
    faction: 'neutral',
    type: /** @type {'city'} */ ('city'),
    portId: 'portusSyracusae',
    geo: Object.freeze([14.98, 37.14]),
    maxGarrisonHp: 180,
    defenseAttack: 12,
    taxIncomePerDay: 0,
    upkeepGrainPerDay: 0,
    upkeepGoldPerDay: 0,
    loyalty: 100,
    razeLoot: 0,
    occupyLoot: 0,
    razeMilitaristsDelta: 0,
    occupyMilitaristsDelta: 0,
  }),
  veii: Object.freeze({
    id: 'veii',
    name: 'Veii',
    faction: 'etruscans',
    type: /** @type {'capital'} */ ('capital'),
    portId: null,
    geo: Object.freeze([11.65, 43.15]),
    maxGarrisonHp: 130,
    defenseAttack: 11,
    taxIncomePerDay: 10,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 75,
    razeLoot: 120,
    occupyLoot: 35,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
  }),
  bovianum: Object.freeze({
    id: 'bovianum',
    name: 'Bovianum',
    faction: 'samnites',
    type: /** @type {'capital'} */ ('capital'),
    portId: null,
    geo: Object.freeze([14.48, 41.48]),
    maxGarrisonHp: 145,
    defenseAttack: 12,
    taxIncomePerDay: 9,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 75,
    razeLoot: 130,
    occupyLoot: 35,
    razeMilitaristsDelta: 10,
    occupyMilitaristsDelta: 4,
  }),
  tarentum: Object.freeze({
    id: 'tarentum',
    name: 'Tarentum',
    faction: 'magna_graecia',
    type: /** @type {'capital'} */ ('capital'),
    portId: null,
    geo: Object.freeze([17.15, 40.55]),
    maxGarrisonHp: 155,
    defenseAttack: 13,
    taxIncomePerDay: 14,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 80,
    razeLoot: 150,
    occupyLoot: 45,
    razeMilitaristsDelta: 11,
    occupyMilitaristsDelta: 5,
  }),
  barbarianCamp: Object.freeze({
    id: 'barbarianCamp',
    name: 'Barbarenlager',
    faction: 'barbarians',
    type: /** @type {'camp'} */ ('camp'),
    portId: null,
    geo: Object.freeze([11.35, 45.62]),
    poiId: 'barbarianCamp',
    maxGarrisonHp: 90,
    defenseAttack: 8,
    taxIncomePerDay: 5,
    upkeepGrainPerDay: 1,
    upkeepGoldPerDay: 1,
    loyalty: 60,
    razeLoot: 95,
    occupyLoot: 25,
    razeMilitaristsDelta: 8,
    occupyMilitaristsDelta: 3,
  }),
  carthage: Object.freeze({
    id: 'carthage',
    name: 'Karthago',
    faction: 'carthage',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'kothon',
    geo: Object.freeze([10.18, 36.86]),
    maxGarrisonHp: 220,
    defenseAttack: 15,
    taxIncomePerDay: 18,
    upkeepGrainPerDay: 4,
    upkeepGoldPerDay: 3,
    loyalty: 85,
    razeLoot: 220,
    occupyLoot: 60,
    razeMilitaristsDelta: 14,
    occupyMilitaristsDelta: 5,
  }),
  utica: Object.freeze({
    id: 'utica',
    name: 'Utica',
    faction: 'carthage',
    type: /** @type {'city'} */ ('city'),
    portId: 'uticaPort',
    geo: Object.freeze([9.92, 37.08]),
    maxGarrisonHp: 140,
    defenseAttack: 11,
    taxIncomePerDay: 12,
    upkeepGrainPerDay: 3,
    upkeepGoldPerDay: 2,
    loyalty: 75,
    razeLoot: 140,
    occupyLoot: 40,
    razeMilitaristsDelta: 10,
    occupyMilitaristsDelta: 4,
  }),
  capBonCamp: Object.freeze({
    id: 'capBonCamp',
    name: 'Lager Kap Bon',
    faction: 'carthage',
    type: /** @type {'camp'} */ ('camp'),
    portId: null,
    geo: Object.freeze([10.88, 36.84]),
    maxGarrisonHp: 100,
    defenseAttack: 9,
    taxIncomePerDay: 6,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 65,
    razeLoot: 105,
    occupyLoot: 30,
    razeMilitaristsDelta: 8,
    occupyMilitaristsDelta: 3,
  }),
  numidianCamp: Object.freeze({
    id: 'numidianCamp',
    name: 'Feldlager im Hinterland',
    faction: 'carthage',
    type: /** @type {'camp'} */ ('camp'),
    portId: null,
    geo: Object.freeze([9.45, 36.32]),
    maxGarrisonHp: 110,
    defenseAttack: 9,
    taxIncomePerDay: 7,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 65,
    razeLoot: 115,
    occupyLoot: 35,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 3,
  }),
  // ---- Erweiterte Karte. Immer hinter den Städten des Kernraums: der Bodenshader verlässt sich darauf.
  pella: Object.freeze({
    id: 'pella',
    name: 'Pella',
    faction: 'macedon',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'pellaPort',
    geo: Object.freeze([22.52, 40.76]),
    maxGarrisonHp: 210,
    defenseAttack: 15,
    taxIncomePerDay: 16,
    upkeepGrainPerDay: 3,
    upkeepGoldPerDay: 2,
    loyalty: 80,
    razeLoot: 200,
    occupyLoot: 55,
    razeMilitaristsDelta: 13,
    occupyMilitaristsDelta: 5,
    territoryRadius: 20,
  }),
  amphipolis: Object.freeze({
    id: 'amphipolis',
    name: 'Amphipolis',
    faction: 'macedon',
    type: /** @type {'city'} */ ('city'),
    portId: null,
    geo: Object.freeze([23.9, 40.95]),
    maxGarrisonHp: 140,
    defenseAttack: 12,
    taxIncomePerDay: 11,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 75,
    razeLoot: 140,
    occupyLoot: 40,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 14,
  }),
  athens: Object.freeze({
    id: 'athens',
    name: 'Athen',
    faction: 'hellas',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'piraeus',
    geo: Object.freeze([23.78, 38.05]),
    maxGarrisonHp: 190,
    defenseAttack: 14,
    taxIncomePerDay: 17,
    upkeepGrainPerDay: 3,
    upkeepGoldPerDay: 2,
    loyalty: 80,
    razeLoot: 210,
    occupyLoot: 60,
    razeMilitaristsDelta: 13,
    occupyMilitaristsDelta: 5,
  }),
  sparta: Object.freeze({
    id: 'sparta',
    name: 'Sparta',
    faction: 'hellas',
    type: /** @type {'city'} */ ('city'),
    portId: null,
    geo: Object.freeze([22.43, 37.1]),
    maxGarrisonHp: 170,
    defenseAttack: 16,
    taxIncomePerDay: 9,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 70,
    razeLoot: 120,
    occupyLoot: 35,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
  }),
  alexandria: Object.freeze({
    id: 'alexandria',
    name: 'Alexandria',
    faction: 'egypt',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'pharosPort',
    geo: Object.freeze([29.92, 31.1]),
    maxGarrisonHp: 230,
    defenseAttack: 15,
    taxIncomePerDay: 22,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 3,
    loyalty: 85,
    razeLoot: 260,
    occupyLoot: 75,
    razeMilitaristsDelta: 13,
    occupyMilitaristsDelta: 5,
    territoryRadius: 20,
  }),
  pelusion: Object.freeze({
    id: 'pelusion',
    name: 'Pelusion',
    faction: 'egypt',
    type: /** @type {'city'} */ ('city'),
    portId: 'pelusionPort',
    geo: Object.freeze([32.55, 31.0]),
    maxGarrisonHp: 140,
    defenseAttack: 11,
    taxIncomePerDay: 12,
    upkeepGrainPerDay: 1,
    upkeepGoldPerDay: 2,
    loyalty: 75,
    razeLoot: 140,
    occupyLoot: 40,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 14,
  }),
  cyrene: Object.freeze({
    id: 'cyrene',
    name: 'Kyrene',
    faction: 'egypt',
    type: /** @type {'city'} */ ('city'),
    portId: 'apollonia',
    geo: Object.freeze([21.86, 32.75]),
    maxGarrisonHp: 130,
    defenseAttack: 11,
    taxIncomePerDay: 11,
    upkeepGrainPerDay: 1,
    upkeepGoldPerDay: 2,
    loyalty: 65,
    razeLoot: 135,
    occupyLoot: 40,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 16,
  }),
  antioch: Object.freeze({
    id: 'antioch',
    name: 'Antiochia',
    faction: 'seleucids',
    type: /** @type {'capital'} */ ('capital'),
    portId: 'seleukeia',
    geo: Object.freeze([36.2, 36.2]),
    maxGarrisonHp: 220,
    defenseAttack: 15,
    taxIncomePerDay: 20,
    upkeepGrainPerDay: 3,
    upkeepGoldPerDay: 3,
    loyalty: 80,
    razeLoot: 240,
    occupyLoot: 65,
    razeMilitaristsDelta: 13,
    occupyMilitaristsDelta: 5,
    territoryRadius: 20,
  }),
  ephesus: Object.freeze({
    id: 'ephesus',
    name: 'Ephesos',
    faction: 'seleucids',
    type: /** @type {'city'} */ ('city'),
    portId: 'ephesusPort',
    geo: Object.freeze([27.4, 37.95]),
    maxGarrisonHp: 160,
    defenseAttack: 12,
    taxIncomePerDay: 15,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 70,
    razeLoot: 170,
    occupyLoot: 50,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 18,
  }),
  ancyra: Object.freeze({
    id: 'ancyra',
    name: 'Ankyra',
    faction: 'seleucids',
    type: /** @type {'city'} */ ('city'),
    portId: null,
    geo: Object.freeze([32.86, 39.93]),
    maxGarrisonHp: 130,
    defenseAttack: 11,
    taxIncomePerDay: 9,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 65,
    razeLoot: 115,
    occupyLoot: 35,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 24,
  }),
  tyros: Object.freeze({
    id: 'tyros',
    name: 'Tyros',
    faction: 'seleucids',
    type: /** @type {'city'} */ ('city'),
    portId: 'tyrosPort',
    geo: Object.freeze([35.25, 33.27]),
    maxGarrisonHp: 150,
    defenseAttack: 12,
    taxIncomePerDay: 15,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 65,
    razeLoot: 165,
    occupyLoot: 50,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
    territoryRadius: 14,
  }),
  byzantion: Object.freeze({
    id: 'byzantion',
    name: 'Byzantion',
    faction: 'neutral',
    type: /** @type {'city'} */ ('city'),
    portId: 'byzantionPort',
    geo: Object.freeze([28.75, 41.15]),
    maxGarrisonHp: 150,
    defenseAttack: 12,
    taxIncomePerDay: 14,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 70,
    razeLoot: 160,
    occupyLoot: 45,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
  }),
  rhodos: Object.freeze({
    id: 'rhodos',
    name: 'Rhodos',
    faction: 'neutral',
    type: /** @type {'city'} */ ('city'),
    portId: 'rhodosPort',
    geo: Object.freeze([28.05, 36.25]),
    maxGarrisonHp: 150,
    defenseAttack: 13,
    taxIncomePerDay: 14,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 2,
    loyalty: 70,
    razeLoot: 160,
    occupyLoot: 45,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
  }),
  knossos: Object.freeze({
    id: 'knossos',
    name: 'Knossos',
    faction: 'neutral',
    type: /** @type {'city'} */ ('city'),
    portId: 'knossosPort',
    geo: Object.freeze([25.15, 35.2]),
    maxGarrisonHp: 120,
    defenseAttack: 11,
    taxIncomePerDay: 9,
    upkeepGrainPerDay: 2,
    upkeepGoldPerDay: 1,
    loyalty: 70,
    razeLoot: 110,
    occupyLoot: 35,
    razeMilitaristsDelta: 9,
    occupyMilitaristsDelta: 4,
  }),
});

/**
 * Getrenntes 2D-Datenmodell für gesonderte Seehäfen (liegen strikt auf direkt angrenzenden
 * Wasser-/Mündungs-Tiles mit domain: 'sea', bereit für Flottenbau & Hafenblockaden).
 */
export const PORT_DEFINITIONS = Object.freeze({
  portusOstiae: Object.freeze({
    id: 'portusOstiae',
    name: 'Portus Ostiae',
    cityId: 'rome',
    faction: 'rome',
    waterType: /** @type {'river'} */ ('river'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([12.02, 41.72]),
    poiId: 'ostiaPort',
  }),
  portusSyracusae: Object.freeze({
    id: 'portusSyracusae',
    name: 'Portus Syracusae',
    cityId: 'syracuse',
    faction: 'neutral',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([15.38, 37.06]),
    poiId: 'syracusePort',
  }),
  kothon: Object.freeze({
    id: 'kothon',
    name: 'Kothon von Karthago',
    cityId: 'carthage',
    faction: 'carthage',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'cothon'} */ ('cothon'),
    geo: Object.freeze([10.46, 36.88]),
  }),
  uticaPort: Object.freeze({
    id: 'uticaPort',
    name: 'Hafen von Utica',
    cityId: 'utica',
    faction: 'carthage',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([10.22, 37.14]),
  }),
  pellaPort: Object.freeze({
    id: 'pellaPort',
    name: 'Hafen von Pella',
    cityId: 'pella',
    faction: 'macedon',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([22.8, 40.45]),
  }),
  piraeus: Object.freeze({
    id: 'piraeus',
    name: 'Piräus',
    cityId: 'athens',
    faction: 'hellas',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([23.55, 37.8]),
  }),
  pharosPort: Object.freeze({
    id: 'pharosPort',
    name: 'Hafen von Alexandria',
    cityId: 'alexandria',
    faction: 'egypt',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([29.85, 31.4]),
  }),
  pelusionPort: Object.freeze({
    id: 'pelusionPort',
    name: 'Hafen von Pelusion',
    cityId: 'pelusion',
    faction: 'egypt',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([32.6, 31.35]),
  }),
  apollonia: Object.freeze({
    id: 'apollonia',
    name: 'Apollonia',
    cityId: 'cyrene',
    faction: 'egypt',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([21.95, 33.05]),
  }),
  seleukeia: Object.freeze({
    id: 'seleukeia',
    name: 'Seleukeia',
    cityId: 'antioch',
    faction: 'seleucids',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([35.8, 36.1]),
  }),
  ephesusPort: Object.freeze({
    id: 'ephesusPort',
    name: 'Hafen von Ephesos',
    cityId: 'ephesus',
    faction: 'seleucids',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([27.05, 37.9]),
  }),
  tyrosPort: Object.freeze({
    id: 'tyrosPort',
    name: 'Hafen von Tyros',
    cityId: 'tyros',
    faction: 'seleucids',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([35.0, 33.27]),
  }),
  byzantionPort: Object.freeze({
    id: 'byzantionPort',
    name: 'Hafen von Byzantion',
    cityId: 'byzantion',
    faction: 'neutral',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([28.85, 40.85]),
  }),
  rhodosPort: Object.freeze({
    id: 'rhodosPort',
    name: 'Hafen von Rhodos',
    cityId: 'rhodos',
    faction: 'neutral',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([28.35, 36.4]),
  }),
  knossosPort: Object.freeze({
    id: 'knossosPort',
    name: 'Hafen von Knossos',
    cityId: 'knossos',
    faction: 'neutral',
    waterType: /** @type {'mediterranean'} */ ('mediterranean'),
    harborStyle: /** @type {'standard'} */ ('standard'),
    geo: Object.freeze([25.2, 35.5]),
  }),
});

/**
 * Kamera-Fokuspunkte für schnelles Springen im Inspector.
 */
export const CAMERA_PRESETS = Object.freeze({
  overview: Object.freeze({ label: 'Gesamtansicht', x: 4, z: 23, distance: 145, yaw: 0.05, pitch: 0.95 }),
  mediterranean: Object.freeze({ label: 'Ganzer Mittelmeerraum', x: 75, z: 38, distance: 240, yaw: 0, pitch: 1.05 }),
  alps: Object.freeze({ label: 'Alpen & Po-Ebene', x: -6, z: -38, distance: 58, yaw: -0.18, pitch: 0.68 }),
  apennines: Object.freeze({ label: 'Rom & Apennin', x: 6, z: -4, distance: 50, yaw: 0.3, pitch: 0.66 }),
  sicily: Object.freeze({ label: 'Sizilien & Messina', x: 18, z: 38, distance: 46, yaw: -0.24, pitch: 0.65 }),
  carthage: Object.freeze({ label: 'Karthago & Kap Bon', x: -19, z: 49, distance: 46, yaw: 0.16, pitch: 0.66 }),
});
