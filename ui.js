// Спільні елементи інтерфейсу: нижні панелі (меню, введення, підтвердження)

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Відкриває панель знизу екрана. Повертає { el, close }
function openSheet(innerHtml, onClose) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet">${innerHtml}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), 200);
    onClose && onClose();
  };
  wrap.querySelector('.sheet-backdrop').addEventListener('click', close);
  return { el: wrap.querySelector('.sheet'), close };
}

// Поле для введення тексту. Повертає рядок або null
function promptSheet({ title, value = '', placeholder = '', okText = 'Зберегти' }) {
  return new Promise(resolve => {
    let result = null;
    const s = openSheet(`
      <h2 class="sheet-title">${esc(title)}</h2>
      <form class="sheet-form">
        <input class="input" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">
        <div class="sheet-actions">
          <button type="button" class="btn btn-ghost" data-cancel>Скасувати</button>
          <button type="submit" class="btn btn-primary">${esc(okText)}</button>
        </div>
      </form>`, () => resolve(result));
    const input = s.el.querySelector('input');
    setTimeout(() => input.focus(), 50);
    s.el.querySelector('[data-cancel]').onclick = s.close;
    s.el.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      result = v;
      s.close();
    };
  });
}

// Меню дій. items: [{ label, value, danger }]. Повертає value або null
function actionSheet(title, items) {
  return new Promise(resolve => {
    let result = null;
    const s = openSheet(`
      <h2 class="sheet-title">${esc(title)}</h2>
      <div class="sheet-list">
        ${items.map((it, i) => `<button class="sheet-item${it.danger ? ' danger' : ''}" data-i="${i}">${esc(it.label)}</button>`).join('')}
      </div>
      <button class="btn btn-ghost btn-block" data-cancel>Скасувати</button>`, () => resolve(result));
    s.el.querySelector('[data-cancel]').onclick = s.close;
    s.el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
      result = items[+b.dataset.i].value;
      s.close();
    });
  });
}

// Підтвердження. Повертає true / false
function confirmSheet(text, okText = 'Видалити') {
  return new Promise(resolve => {
    let result = false;
    const s = openSheet(`
      <p class="sheet-text">${esc(text)}</p>
      <div class="sheet-actions">
        <button class="btn btn-ghost" data-cancel>Скасувати</button>
        <button class="btn btn-danger" data-ok>${esc(okText)}</button>
      </div>`, () => resolve(result));
    s.el.querySelector('[data-cancel]').onclick = s.close;
    s.el.querySelector('[data-ok]').onclick = () => { result = true; s.close(); };
  });
}

// Коротке повідомлення внизу екрана
function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 2600);
}
