// @ts-check

/** Handgezeichnete Inline-SVGs (nur `currentColor`) für Gebäude-Medaillons und Reichs-Wappen. */

/** @param {string} body */
const medallion = (body) =>
  `<svg viewBox="0 0 44 44" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const BUILDING_MEDALLIONS = Object.freeze({
  // Villa-Giebel, Getreidegarben und Olivenzweig
  villa_rustica: medallion(
    '<path d="M11 21 22 13l11 8"/><path d="M14 20v11h16V20"/><path d="M20 31v-6h4v6"/>' +
      '<path d="M7 34v-9M7 27l-3-3M7 27l3-3M7 31l-3-3M7 31l3-3M37 34v-9M37 27l-3-3M37 27l3-3M37 31l-3-3M37 31l3-3"/>' +
      '<path d="M14 8c5-3 11-3 16 0"/><path d="M18 6.5l-1 3M22 5.8v3M26 6.5l1 3"/><path d="M4 35h36"/>'
  ),
  // Tonnengewölbe mit Amphoren
  horreum: medallion(
    '<path d="M7 35V19C11 8 33 8 39 19"/><path d="M39 19v16"/><path d="M7 19h32"/><path d="M4 35h36"/>' +
      '<path d="M16 22h4M17 22v3c-3 2-2 7 1 9 3-2 4-7 1-9v-3M25 22h4M26 22v3c-3 2-2 7 1 9 3-2 4-7 1-9v-3"/>'
  ),
  // Kolonnade mit Waage und Münzstapel
  macellum: medallion(
    '<path d="M6 12 22 6l16 6z"/><path d="M9 15v18M35 15v18"/><path d="M4 35h36"/>' +
      '<path d="M22 16v13M15 19h14M15 19l-3 6h6zM29 19l-3 6h6z"/><path d="M18 33h8M19 30h6"/>'
  ),
  // Kastell-Tor mit gekreuzten Pila und Scutum
  castra: medallion(
    '<path d="M8 36V16h5v-4h4v4h10v-4h4v4h5v20"/><path d="M4 36h36"/><path d="M5 7l12 12M39 7 27 19"/>' +
      '<path d="M5 7h4M5 7v4M39 7h-4M39 7v4"/><path d="M17 22h10v8c-2 3-8 3-10 0z"/><path d="M22 22v10M17 27h10"/>'
  ),
  // Säulenhalle mit Eule und Schriftrolle
  akademie: medallion(
    '<path d="M6 13 22 5l16 8z"/><path d="M9 16v16M35 16v16M6 34h32M4 38h36"/>' +
      '<path d="M17 19l2 2h6l2-2v7c0 3-2 5-5 5s-5-2-5-5z"/><circle cx="20" cy="24" r="1.3"/><circle cx="24" cy="24" r="1.3"/>' +
      '<path d="M21 27l1 1 1-1"/>'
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
});

export const DILECTUS_SEAL_SVG =
  '<svg viewBox="0 0 44 44" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="22" cy="22" r="19"/><circle cx="22" cy="22" r="15.5" stroke-dasharray="1.5 3"/><path d="M14 24a8 8 0 0 1 16 0v5l-3 2H17l-3-2z"/><path d="M17 15c2-4 8-4 10 0M22 23v8"/></svg>';
