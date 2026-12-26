/* Schaltet zwischen den abgegriffenen Zuständen um. Keine Spiellogik. */
{
  const Z = window.ZUSTAENDE;
  const drawer = document.getElementById('right-drawer');
  const slot = document.getElementById('rf-slot');
  const css = document.getElementById('overhaul');
  const gemalt = document.getElementById('gemalt');
  const start = { senate: 'senate:mandate', research: 'research:0:4', diplomacy: 'diplomacy:etruscans', build: 'build', army: 'army:land' };
  let now = '';

  /* Vorschlagswerte für die neue Geschenk-Mechanik */
  const GESCHENK = { proGold: 0.3, proKorn: 0.15, max: 25, pauseTage: 10 };
  const AN = { etruscans: 'die Etrusker', samnites: 'die Samniten', magna_graecia: 'Magna Graecia' };
  const rom = { gold: 200, korn: 120 };
  const bez = { etruscans: -15, samnites: -10, magna_graecia: -5 };
  const gesperrt = new Set();
  const vz = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);

  /* Sitzplätze je Partei, aus der 3D-Curia projiziert (Bühne 840 × 250), spaltenweise vom linken Rand */
  const SITZE = [
    [[325.9, 182.4], [287.2, 164.7], [248.3, 146.8], [265.9, 127.8], [339.3, 167.2], [308.0, 143.1], [290.0, 111.7], [359.8, 155.2], [339.1, 126.6], [319.1, 99.0]],
    [[394.0, 145.8], [382.3, 115.5], [371.1, 86.5], [403.6, 83.3], [420.0, 143.9], [420.0, 112.7], [436.4, 83.3], [446.0, 145.8], [457.7, 115.5], [468.9, 86.5]],
    [[480.2, 155.2], [500.9, 126.6], [520.9, 99.0], [550.0, 111.7], [500.7, 167.2], [532.0, 143.1], [574.1, 127.8], [514.1, 182.4], [552.8, 164.7], [591.7, 146.8]],
  ];
  const PARTEI = [['Optimaten', 'gold', '#d9a94c'], ['Populares', 'silber', '#cfcdc6'], ['Militaristen', 'rot', '#b8433a']];

  /* Jede Partei sitzt geschlossen in ihrer Farbe; der Zustand steht im Zeichen: voll, leer, Kreuz */
  function setzeSenat() {
    const svg = drawer.querySelector('.curia-svg');
    if (!svg) return;
    const stufe = { Loyal: 'loyal', Unentschlossen: 'undecided', Opposition: 'opposition' };
    const reihe = Object.values(stufe);
    const g = PARTEI.map(([name, muenze, farbe], p) => {
      const st = [...svg.querySelectorAll('circle > title')].filter((t) => t.textContent.startsWith(name + ':'))
        .map((t) => stufe[t.textContent.split(': ')[1]]).sort((a, b) => reihe.indexOf(a) - reihe.indexOf(b));
      return st.map((z, i) => {
        const [x, y] = SITZE[p][i];
        return `<g class="sitz is-${z}" style="--partei:${farbe}" transform="translate(${(x - 190).toFixed(1)} ${y})"><title>${name}: ${Object.keys(stufe)[reihe.indexOf(z)]}</title>
          <circle class="muenze" r="9.5" fill="url(#muenze-${muenze})"/><circle class="rand" r="8.6"/>${z === 'opposition' ? '<path class="kreuz" d="M-3.4-3.4 3.4 3.4M3.4-3.4-3.4 3.4"/>' : ''}</g>`;
      }).join('');
    }).join('');
    svg.insertAdjacentHTML('beforeend', `<g class="sitze">${g}</g>`);
  }

  /* Neue Fassung: gleiche Fenster, aber ohne doppelte Angaben */
  function entschlacke(win) {
    if (gemalt.disabled) return;
    if (win === 'senate') setzeSenat();
    if (win === 'research') slot.querySelector('.rf-title').after(slot.querySelector('.rt-tabs'));
    if (win !== 'diplomacy') return;
    drawer.querySelector('.right-drawer-header-actions').prepend(drawer.querySelector('.dip-tension-pill'));
    for (const b of drawer.querySelectorAll('[data-dip-select]')) {
      const r = bez[b.dataset.dipSelect];
      b.querySelector('.dip-status-badge').textContent = 'Neutral (' + vz(r) + ')';
      b.querySelector('.dip-rel-fill').style.width = (r + 100) / 2 + '%';
    }
    const id = now.split(':')[1], zu = gesperrt.has(id);
    drawer.querySelector('.dip-action-head').insertAdjacentHTML('afterend', `<button type="button" class="dip-act is-geschenk" data-geschenk="${id}" ${zu ? 'disabled' : ''}>
      <span class="dip-act-face"><span class="dip-act-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-5-7-4-5-1 1 1 3 1 5 1zM12 7c2-5 7-4 5-1-1 1-3 1-5 1z"/></svg></span>
      <strong class="dip-act-title">Beziehungen verbessern</strong><span class="dip-act-pill">${zu ? 'Wieder in ' + GESCHENK.pauseTage + ' Tagen' : 'Gold oder Getreide'}</span></span></button>`);
  }

  function schenke(id) {
    const alt = bez[id];
    const g = document.createElement('div');
    g.className = 'geschenk-grund';
    const regler = (k, name, max) => `<div class="gabe"><label for="gabe-${k}">${name}</label><output for="gabe-${k}"></output><input id="gabe-${k}" type="range" min="0" max="${max}" step="5" value="0"></div>`;
    g.innerHTML = `<div class="rf-modal geschenk" role="dialog" aria-modal="true" aria-label="Geschenk an ${AN[id]}">
      <header class="rf-header"><h3 class="rf-title">Geschenk an ${AN[id]}</h3><button type="button" class="rf-close" data-zu aria-label="Schließen">✕</button></header>
      <div class="geschenk-inhalt">${regler('gold', 'Gold', rom.gold)}${regler('korn', 'Getreide', rom.korn)}
        <div class="wirkung"><span>Beziehung</span><strong></strong><div class="dip-rel-track"><i class="vorher"></i><i class="nachher"></i></div><p></p></div>
        <div class="geschenk-knoepfe"><button type="button" class="btn" data-zu>Abbrechen</button><button type="button" class="btn is-haupt" data-senden>Geschenk senden</button></div>
      </div></div>`;
    document.body.append(g);
    const q = (s) => g.querySelector(s), gold = q('#gabe-gold'), korn = q('#gabe-korn');
    let plus = 0;
    const rechne = () => {
      const roh = Math.round(gold.value * GESCHENK.proGold + korn.value * GESCHENK.proKorn);
      plus = Math.min(roh, GESCHENK.max, 100 - alt);
      for (const r of [gold, korn]) {
        r.style.setProperty('--anteil', (r.value / r.max) * 100 + '%');
        r.previousElementSibling.innerHTML = r.value + ' <small>von ' + r.max + '</small>';
      }
      q('.wirkung strong').textContent = plus ? vz(alt) + ' → ' + vz(alt + plus) : vz(alt);
      q('.vorher').style.left = (alt + 100) / 2 + '%';
      q('.nachher').style.left = (alt + plus + 100) / 2 + '%';
      q('.wirkung p').textContent = roh > plus ? 'Mehr als +' + plus + ' bringt ein einzelnes Geschenk nicht.' : '';
      q('[data-senden]').disabled = !plus;
    };
    const zu = () => { g.remove(); removeEventListener('keydown', taste); drawer.querySelector('[data-geschenk]')?.focus(); };
    const taste = (e) => { if (e.key === 'Escape') zu(); };
    addEventListener('keydown', taste);
    g.addEventListener('input', rechne);
    g.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === g || e.target.closest('[data-zu]')) return zu();
      if (!e.target.closest('[data-senden]')) return;
      rom.gold -= gold.value; rom.korn -= korn.value; bez[id] += plus; gesperrt.add(id);
      document.querySelector('#hud-badge-gold .res-badge-val').textContent = rom.gold;
      document.querySelector('#hud-badge-grain .res-badge-val, #hud-res-grain').textContent = rom.korn;
      zu(); zeige(now);
    });
    rechne();
    gold.focus();
  }

  function zeige(key) {
    document.querySelector('.geschenk-grund')?.remove();
    const z = key && Z[key];
    now = z ? key : '';
    const win = now.split(':')[0];
    const reform = win === 'research';
    drawer.hidden = !z || reform;
    drawer.className = z && !reform ? z.cls : 'right-drawer';
    drawer.innerHTML = z && !reform ? z.html : '';
    slot.innerHTML = reform ? z.html : '';
    document.body.classList.toggle('has-research-panel', reform);
    for (const b of document.querySelectorAll('.submenu-icon-btn')) b.classList.toggle('is-active', b.id === 'btn-submenu-' + win);
    entschlacke(win);
    parent.postMessage({ fenster: win }, '*');
  }

  addEventListener('click', (e) => {
    const t = (s) => e.target.closest(s);
    let b;
    if (t('[data-drawer-close], [data-rt-close]')) return zeige('');
    if ((b = t('.submenu-icon-btn'))) { const w = b.id.replace('btn-submenu-', ''); return zeige(now.startsWith(w) ? '' : start[w]); }
    if ((b = t('[data-geschenk]'))) return schenke(b.dataset.geschenk);
    if ((b = t('[data-senate-tab]'))) return zeige('senate:' + b.dataset.senateTab);
    if ((b = t('[data-dip-select]'))) return zeige('diplomacy:' + b.dataset.dipSelect);
    if ((b = t('[data-army-subtab]'))) return zeige('army:' + b.dataset.armySubtab);
    if ((b = t('.rt-tab'))) return zeige('research:' + [...document.querySelectorAll('.rt-tab')].indexOf(b) + ':0');
    if ((b = t('.rt-card'))) return zeige('research:' + now.split(':')[1] + ':' + [...document.querySelectorAll('.rt-card')].indexOf(b));
  });

  addEventListener('message', (e) => {
    if (!e.data) return;
    if ('stil' in e.data) { css.disabled = e.data.stil === 'alt'; gemalt.disabled = e.data.stil !== 'gemalt'; zeige(now); }
    if ('oeffne' in e.data) zeige(start[e.data.oeffne] || Z[e.data.oeffne] && e.data.oeffne || '');
  });
  zeige('senate:mandate');
  parent.postMessage({ bereit: true }, '*');
}
