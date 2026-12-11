// Finestre di scelta, richieste di testo e avvisi.
const $ = id => document.getElementById(id);

let closeCurrent = null;

function openSheet(title, build) {
  if (closeCurrent) closeCurrent(null);
  return new Promise(resolve => {
    const backdrop = $('sheet');
    const body = $('sheetBody');
    $('sheetTitle').textContent = title;
    body.innerHTML = '';
    const done = value => {
      if (closeCurrent !== done) return;
      closeCurrent = null;
      backdrop.hidden = true;
      backdrop.onclick = null;
      $('sheetCancel').onclick = null;
      resolve(value);
    };
    closeCurrent = done;
    build(body, done);
    $('sheetCancel').onclick = () => done(null);
    backdrop.onclick = e => { if (e.target === backdrop) done(null); };
    backdrop.hidden = false;
  });
}

/** Elenco di opzioni: [{label, sub, icon, value, danger}] → value scelto o null */
export function choose(title, options) {
  return openSheet(title, (body, done) => {
    for (const o of options) {
      const b = document.createElement('button');
      b.className = 'opt' + (o.danger ? ' danger' : '');
      b.innerHTML = `<span class="ic"></span><span><span class="l"></span><small></small></span>`;
      b.querySelector('.ic').textContent = o.icon || '';
      b.querySelector('.l').textContent = o.label;
      if (o.sub) b.querySelector('small').textContent = o.sub; else b.querySelector('small').remove();
      if (o.color) { b.querySelector('.ic').innerHTML = `<i style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${o.color}"></i>`; }
      b.onclick = () => done(o.value);
      body.appendChild(b);
    }
  });
}

/** Chiede un testo (e, se dato, un colore) → {text, color} o null */
export function ask(title, { value = '', placeholder = '', ok = 'OK', colors = null, color = null, note = '' } = {}) {
  return openSheet(title, (body, done) => {
    if (note) { const p = document.createElement('p'); p.className = 'note'; p.textContent = note; body.appendChild(p); }
    const input = document.createElement('input');
    input.className = 'field';
    input.value = value;
    input.placeholder = placeholder;
    input.enterKeyHint = 'done';
    body.appendChild(input);
    let picked = color;
    if (colors) {
      const pal = document.createElement('div');
      pal.className = 'palette';
      for (const c of colors) {
        const b = document.createElement('button');
        b.style.background = c;
        b.setAttribute('aria-label', 'colore');
        if (c === picked) b.classList.add('on');
        b.onclick = () => { picked = c; pal.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
        pal.appendChild(b);
      }
      body.appendChild(pal);
    }
    const row = document.createElement('div');
    row.className = 'row';
    const okBtn = document.createElement('button');
    okBtn.className = 'primary';
    okBtn.textContent = ok;
    const submit = () => { const t = input.value.trim(); if (t) done({ text: t, color: picked }); else input.focus(); };
    okBtn.onclick = submit;
    input.onkeydown = e => { if (e.key === 'Enter') submit(); };
    row.appendChild(okBtn);
    body.appendChild(row);
    setTimeout(() => { input.focus(); input.select(); }, 60);
  });
}

export function confirmBox(title, message, okLabel = 'Elimina') {
  return choose(title, [
    { label: okLabel, value: true, danger: true, icon: '🗑', sub: message },
  ]).then(v => v === true);
}

let toastTimer;
export function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/** Condivide (iPad: "Salva su File", AirDrop…) o scarica un file. */
export async function shareFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const touch = navigator.maxTouchPoints > 0;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
