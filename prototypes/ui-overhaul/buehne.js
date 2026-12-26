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

  /* Neue Fassung: gleiche Fenster, aber ohne doppelte Angaben */
  function entschlacke(win) {
    if (gemalt.disabled) return;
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
