// @ts-check

/** Handgezeichnete Inline-SVGs (nur `currentColor`) für Gebäude-Medaillons und Reichs-Wappen. */

/** @param {string} body */
const medallion = (body) =>
  `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const BUILDING_MEDALLIONS = Object.freeze({
  // Weizenähre: Halm mit drei Kornpaaren und Spitzenkorn
  villa_rustica: medallion(
    '<path d="M12 22V7"/><path d="M12 7c-2-1.5-2-4 0-6 2 2 2 4.5 0 6z"/>' +
      '<path d="M12 11C8.5 11 7 9 7 6c3 0 5 2 5 5zM12 11c3.500 0 5-2 5-5-3 0-5 2-5 5z"/>' +
      '<path d="M12 15.5c-3.500 0-5-2-5-5 3 0 5 2 5 5zM12 15.500c3.500 0 5-2 5-5-3 0-5 2-5 5z"/>' +
      '<path d="M12 20c-3.500 0-5-2-5-5 3 0 5 2 5 5zM12 20c3.500 0 5-2 5-5-3 0-5 2-5 5z"/>'
  ),
  // Bauchige Amphore mit zwei Henkeln
  horreum: medallion(
    '<path d="M8.500 2h7"/><path d="M10 2v4c-2.500 1.500-4 3.500-4 6.500 0 4 3 6.500 4.500 9.500h3c1.500-3 4.500-5.500 4.500-9.500 0-3-1.500-5-4-6.500V2"/>' +
      '<path d="M10 4C6 3 4 6 6.500 10M14 4c4-1 6 2 3.500 6"/>'
  ),
  // Zwei Denar-Stapel und eine stehende Münze
  macellum: medallion(
    '<circle cx="15.500" cy="8" r="6"/><path d="M15.500 5.500v5"/>' +
      '<ellipse cx="7.500" cy="14" rx="5.500" ry="2.200"/><path d="M2 14v6c0 1.200 2.500 2.200 5.500 2.200s5.500-1 5.500-2.200v-6"/><path d="M2 17c0 1.200 2.500 2.200 5.500 2.200S13 18.200 13 17"/>'
  ),
  // Scutum mit dahinter gekreuztem Gladius (Spitze oben rechts, Griff unten links)
  castra: medallion(
    '<path d="M5 6c3-1.500 8-1.500 11 0v13c-3 1.500-8 1.500-11 0z"/><circle cx="10.500" cy="12.500" r="2"/><path d="M10.500 5v5.500M10.500 14.500V20"/>' +
      '<path d="M16 7.500 19 4l3-2-2 3-4 4.500M5 17.500 2.500 21.500M2 17l5 5"/>'
  ),
  // Geöffnete Schriftrolle mit gerollten Enden
  akademie: medallion(
    '<rect x="2" y="3" width="4" height="18" rx="2"/><rect x="18" y="3" width="4" height="18" rx="2"/>' +
      '<path d="M6 5.500h12M6 18.500h12"/><path d="M9 9.500h6M9 12h6M9 14.500h4"/>'
  ),
});

/** @param {string} body */
const emblem = (body) =>
  `<svg viewBox="0 0 40 46" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="dip-shield" d="M4 3h32v23c0 9-8 15-16 18C12 41 4 35 4 26z"/>${body}</svg>`;

export const REALM_META = Object.freeze({
  etruscans: {
    color: '#c98a2e',
    culture: 'Etruskischer Städtebund',
    // Leier
    emblem: emblem('<path d="M13 11c-4 8-1 17 7 17s11-9 7-17"/><path d="M14 15h12M17 15v13M20 15v13M23 15v13M17 33h6"/>'),
  },
  samnites: {
    color: '#5f8f63',
    culture: 'Bergvölker des Apennin',
    // Rundschild über gekreuzten Speeren
    emblem: emblem('<path d="M10 9l20 26M30 9 10 35"/><circle cx="20" cy="22" r="8"/><circle cx="20" cy="22" r="2.4"/>'),
  },
  magna_graecia: {
    color: '#4c88b8',
    culture: 'Griechische Poleis',
    // Ionische Säule
    emblem: emblem('<path d="M11 13c0-3 4-3 4 0M29 13c0-3-4-3-4 0M11 13h18M15 16v17M20 16v17M25 16v17M12 35h16"/>'),
  },
  carthage: {
    color: '#a85597',
    culture: 'Punische Seemacht',
    // Zeichen der Tanit
    emblem: emblem('<circle cx="20" cy="13" r="4"/><path d="M11 21h18M11 21v-3M29 21v-3M20 21 12 34h16z"/>'),
  },
  macedon: {
    color: '#8468cf',
    culture: 'Königreich der Phalanx',
    // Stern von Vergina
    emblem: emblem('<circle cx="20" cy="21" r="3.4"/><path d="M20 9v7M20 26v7M8 21h7M25 21h7M11.5 12.500l5 5M23.500 24.500l5 5M28.500 12.500l-5 5M16.500 24.500l-5 5"/>'),
  },
  hellas: {
    color: '#3fa9a3',
    culture: 'Bund von Athen und Sparta',
    // Korinthischer Helm
    emblem: emblem('<path d="M11 24c0-9 4-14 9-14s9 5 9 14l-3 8-4-3v-7h-4v7l-4 3z"/><path d="M13.500 20.500h4M22.500 20.500h4M20 10V7"/>'),
  },
  egypt: {
    color: '#dcb53a',
    culture: 'Königreich am Nil',
    // Pyramide unter der Sonne
    emblem: emblem('<path d="M9 31 20 16l11 15z"/><path d="M20 16l3.500 15"/><circle cx="20" cy="9.500" r="2.600"/>'),
  },
  seleucids: {
    color: '#cf6a48',
    culture: 'Großreich in Asien',
    // Anker der Seleukiden
    emblem: emblem('<circle cx="20" cy="10.500" r="2.600"/><path d="M20 13v20M14 17h12M10 24c1 6 5 9 10 9s9-3 10-9M10 24l-1.500 3.500M30 24l1.500 3.500"/>'),
  },
  gauls: {
    color: '#93b03a',
    culture: 'Stämme unter den Arvernern',
    // Gedrehter Halsring mit offenen Enden
    emblem: emblem('<path d="M15.500 31a11.500 11.500 0 1 1 9 0"/><circle cx="15" cy="31.500" r="2.600"/><circle cx="25" cy="31.500" r="2.600"/><path d="M12 13.500l2.500 2M20 9.500v3M28 13.500l-2.500 2"/>'),
  },
  celtiberians: {
    color: '#b5804a',
    culture: 'Bergstämme der Hochebene',
    // Rundschild vor gekreuzten Speeren
    emblem: emblem('<path d="M9 9l6 6M31 9l-6 6M9 34l6-6M31 34l-6-6"/><circle cx="20" cy="21.500" r="8.500"/><circle cx="20" cy="21.500" r="2.600"/>'),
  },
  iberians: {
    color: '#6b7bcb',
    culture: 'Städte der Ostküste',
    // Falcata, das geschwungene Schwert
    emblem: emblem('<path d="M13 33c-3-2-3-6 0-7 2 1 4 0 5-3 2-6 6-11 11-14 1 6-1 12-6 16-3 2-5 3-6 6z"/><path d="M14 26l4 3"/>'),
  },
  lusitanians: {
    color: '#d0688f',
    culture: 'Stämme am Ozean',
    // Stierkopf
    emblem: emblem('<path d="M9 11c0 5 3 7 7 7h8c4 0 7-2 7-7M14 18l2 11 4 4 4-4 2-11M17.500 23h.01M22.500 23h.01"/>'),
  },
  britons: {
    color: '#7fb0dd',
    culture: 'Stämme der Insel',
    emblem: emblem('<circle cx="12" cy="28" r="6"/><circle cx="28" cy="28" r="6"/><path d="M12 28h16M20 28V12M14 14h12"/>'),
  },
  belgae: {
    color: '#a8c46c',
    culture: 'Stämme am Rhein',
    emblem: emblem('<path d="M20 8l11 5v9c0 7-5 11-11 13-6-2-11-6-11-13v-9zM20 8v27"/>'),
  },
  germans: {
    color: '#b4967b',
    culture: 'Stämme der Wälder',
    emblem: emblem('<path d="M20 34V8M20 16l-8-6M20 16l8-6M20 24l-10-7M20 24l10-7"/>'),
  },
  suiones: {
    color: '#a9bddc',
    culture: 'Seefahrer des Nordens',
    emblem: emblem('<path d="M8 27h24l-5 7H13zM20 27V9M20 11c7 2 9 8 9 12H20"/>'),
  },
});

export const DILECTUS_SEAL_SVG =
  '<svg viewBox="0 0 44 44" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="22" cy="22" r="19"/><circle cx="22" cy="22" r="15.5" stroke-dasharray="1.5 3"/><path d="M14 24a8 8 0 0 1 16 0v5l-3 2H17l-3-2z"/><path d="M17 15c2-4 8-4 10 0M22 23v8"/></svg>';
