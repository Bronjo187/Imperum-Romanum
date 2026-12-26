/* Schaltet zwischen den abgegriffenen Zuständen um. Keine Spiellogik. */
{
  const Z = window.ZUSTAENDE;
  const drawer = document.getElementById('right-drawer');
  const slot = document.getElementById('rf-slot');
  const css = document.getElementById('overhaul');
  const gemalt = document.getElementById('gemalt');
  const start = { senate: 'senate:mandate', research: 'research:0:4', diplomacy: 'diplomacy:etruscans', build: 'build', army: 'army:land' };
  let now = '';

  function zeige(key) {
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
    parent.postMessage({ fenster: win }, '*');
  }

  addEventListener('click', (e) => {
    const t = (s) => e.target.closest(s);
    let b;
    if (t('[data-drawer-close], [data-rt-close]')) return zeige('');
    if ((b = t('.submenu-icon-btn'))) { const w = b.id.replace('btn-submenu-', ''); return zeige(now.startsWith(w) ? '' : start[w]); }
    if ((b = t('[data-senate-tab]'))) return zeige('senate:' + b.dataset.senateTab);
    if ((b = t('[data-dip-select]'))) return zeige('diplomacy:' + b.dataset.dipSelect);
    if ((b = t('[data-army-subtab]'))) return zeige('army:' + b.dataset.armySubtab);
    if ((b = t('.rt-tab'))) return zeige('research:' + [...document.querySelectorAll('.rt-tab')].indexOf(b) + ':0');
    if ((b = t('.rt-card'))) return zeige('research:' + now.split(':')[1] + ':' + [...document.querySelectorAll('.rt-card')].indexOf(b));
  });

  addEventListener('message', (e) => {
    if (!e.data) return;
    if ('stil' in e.data) { css.disabled = e.data.stil === 'alt'; gemalt.disabled = e.data.stil !== 'gemalt'; }
    if ('oeffne' in e.data) zeige(start[e.data.oeffne] || Z[e.data.oeffne] && e.data.oeffne || '');
  });
  zeige('senate:mandate');
  parent.postMessage({ bereit: true }, '*');
}
