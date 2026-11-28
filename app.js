const $app = document.getElementById('app');

// ---------- Головне меню ----------
async function renderHome() {
  const [folders, words] = await Promise.all([DB.all('folders'), DB.all('words')]);
  folders.sort((a, b) => a.createdAt - b.createdAt);

  const stats = {};
  for (const w of words) {
    const s = stats[w.folderId] ??= { known: 0, unknown: 0 };
    w.known ? s.known++ : s.unknown++;
  }

  $app.innerHTML = `
    <header class="top top-home">
      <h1>Мої папки</h1>
      <button class="icon-btn" id="more" aria-label="Експорт та імпорт">⋯</button>
    </header>
    <main class="list">
      ${folders.length ? folders.map(f => {
        const s = stats[f.id] || { known: 0, unknown: 0 };
        return `
          <div class="row">
            <button class="row-main" data-open="${f.id}">
              <span class="row-title">${esc(f.name)}</span>
              <span class="row-sub">знаю ${s.known} · не знаю ${s.unknown}</span>
            </button>
            <button class="icon-btn" data-menu="${f.id}" aria-label="Дії з папкою">⋯</button>
          </div>`;
      }).join('') : `<p class="empty">Поки що немає папок.<br>Натисни «+», щоб створити першу.</p>`}
    </main>
    <button class="fab" id="add" aria-label="Нова папка">+</button>`;

  $app.querySelector('#add').onclick = async () => {
    const name = await promptSheet({ title: 'Нова папка', placeholder: 'Назва, напр. «Німецька — їжа»', okText: 'Створити' });
    if (!name) return;
    await DB.put('folders', { id: uid(), name, createdAt: Date.now() });
    renderHome();
  };

  $app.querySelector('#more').onclick = async () => {
    const action = await actionSheet('Резервна копія', [
      { label: 'Експорт у файл', value: 'export' },
      { label: 'Імпорт з файлу', value: 'import' },
    ]);
    if (action === 'export') exportAll();
    else if (action === 'import') pickImportFile();
  };

  $app.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
    location.hash = '#/folder/' + b.dataset.open;
  });

  $app.querySelectorAll('[data-menu]').forEach(b => b.onclick = async () => {
    const f = folders.find(x => x.id === b.dataset.menu);
    const action = await actionSheet(f.name, [
      { label: 'Перейменувати', value: 'rename' },
      { label: 'Видалити', value: 'delete', danger: true },
    ]);
    if (action === 'rename') {
      const name = await promptSheet({ title: 'Перейменувати папку', value: f.name });
      if (!name) return;
      await DB.put('folders', { ...f, name });
      renderHome();
    } else if (action === 'delete') {
      if (await confirmSheet(`Видалити папку «${f.name}» і всі слова в ній?`)) {
        await DB.deleteFolder(f.id);
        renderHome();
      }
    }
  });
}

// ---------- Експорт / Імпорт ----------
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function exportAll() {
  const [folders, words] = await Promise.all([DB.all('folders'), DB.all('words')]);
  if (!folders.length) { toast('Немає що експортувати'); return; }
  folders.sort((a, b) => a.createdAt - b.createdAt);
  const data = { app: 'kartochki', version: 1, folders: [] };
  for (const f of folders) {
    const list = words.filter(w => w.folderId === f.id).sort((a, b) => a.createdAt - b.createdAt);
    const out = [];
    for (const w of list) {
      const item = { word: w.word, translation: w.translation, known: !!w.known };
      if (w.photoFront) item.photoFront = await blobToDataUrl(w.photoFront);
      if (w.photo) item.photo = await blobToDataUrl(w.photo);
      out.push(item);
    }
    data.folders.push({ name: f.name, words: out });
  }
  const date = new Date().toISOString().slice(0, 10);
  const file = new File([JSON.stringify(data)], `kartochki-${date}.json`, { type: 'application/json' });

  // На айфоні відкриваємо меню «Поділитися» (Зберегти у Файли, AirDrop…)
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* користувач закрив меню */ }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function pickImportFile() {
  const input = document.createElement('input');
  input.type = 'file';
  // Без фільтра типу: iOS іноді робить .json файли сірими. Вміст перевіряється після вибору
  input.onchange = () => input.files[0] && importFile(input.files[0]);
  input.click();
}

async function importFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { data = null; }
  if (!data || !Array.isArray(data.folders)) { toast('Це не файл з картками'); return; }

  const existing = new Set((await DB.all('folders')).map(f => f.name));
  let nFolders = 0, nWords = 0;
  const now = Date.now();

  for (const [fi, src] of data.folders.entries()) {
    if (!src || !Array.isArray(src.words)) continue;
    // Якщо папка з такою назвою вже є, додаємо номер
    let name = String(src.name || 'Папка').trim() || 'Папка';
    if (existing.has(name)) {
      let k = 2;
      while (existing.has(`${name} (${k})`)) k++;
      name = `${name} (${k})`;
    }
    existing.add(name);
    const folderId = uid();
    const words = [];
    for (const [wi, w] of src.words.entries()) {
      if (!w || !w.word || !w.translation) continue;
      words.push({
        id: uid(),
        folderId,
        word: String(w.word),
        translation: String(w.translation),
        photoFront: w.photoFront ? await (await fetch(w.photoFront)).blob() : null,
        photo: w.photo ? await (await fetch(w.photo)).blob() : null,
        known: !!w.known,
        createdAt: now + wi,
      });
    }
    await DB.put('folders', { id: folderId, name, createdAt: now + fi });
    await DB.putMany('words', words);
    nFolders++;
    nWords += words.length;
  }
  toast(`Додано папок: ${nFolders}, слів: ${nWords}`);
  if (!location.hash) renderHome(); else location.hash = '';
}

// ---------- Екран папки ----------
let photoUrls = [];
function photoUrl(blob) {
  const u = URL.createObjectURL(blob);
  photoUrls.push(u);
  return u;
}
function freePhotoUrls() {
  photoUrls.forEach(u => URL.revokeObjectURL(u));
  photoUrls = [];
}

const MODES = [
  { id: 'cards', title: 'Картки', sub: 'Свайп: знаю / не знаю' },
  { id: 'quiz', title: 'Тест', sub: 'Обери з 4 варіантів' },
  { id: 'write', title: 'Написання', sub: 'Напиши слово сам' },
];

async function renderFolder(id) {
  const [f, words] = await Promise.all([DB.get('folders', id), DB.wordsIn(id)]);
  if (!f) { location.hash = ''; return; }
  freePhotoUrls();
  words.sort((a, b) => b.createdAt - a.createdAt);

  const onlyUnknown = !!f.onlyUnknown;
  const unknownCount = words.filter(w => !w.known).length;
  const studyCount = onlyUnknown ? unknownCount : words.length;

  $app.innerHTML = `
    <header class="top top-back">
      <button class="icon-btn" id="back" aria-label="Назад">‹</button>
      <h1>${esc(f.name)}</h1>
    </header>

    <div class="segment">
      <button class="seg-btn${onlyUnknown ? '' : ' active'}" data-filter="all">Усі · ${words.length}</button>
      <button class="seg-btn${onlyUnknown ? ' active' : ''}" data-filter="unknown">Не знаю · ${unknownCount}</button>
    </div>

    <div class="modes">
      ${MODES.map(m => `
        <button class="mode" data-mode="${m.id}" ${studyCount ? '' : 'disabled'}>
          <span class="mode-title">${m.title}</span>
          <span class="mode-sub">${m.sub}</span>
        </button>`).join('')}
    </div>

    <h2 class="section">Слова</h2>
    <main class="list">
      ${words.length ? words.map(w => `
        <button class="word" data-word="${w.id}">
          ${(w.photoFront || w.photo) ? `<img class="thumb" src="${photoUrl(w.photoFront || w.photo)}" alt="">` : `<span class="thumb thumb-empty"></span>`}
          <span class="word-text">
            <span class="word-main">${esc(w.word)}</span>
            <span class="word-tr">${esc(w.translation)}</span>
          </span>
          <span class="status ${w.known ? 'known' : ''}" title="${w.known ? 'знаю' : 'не знаю'}"></span>
        </button>`).join('') : `<p class="empty">Слів поки немає.<br>Натисни «+», щоб додати.</p>`}
    </main>
    <button class="fab" id="add" aria-label="Нове слово">+</button>`;

  $app.querySelector('#back').onclick = () => { location.hash = ''; };

  $app.querySelectorAll('[data-filter]').forEach(b => b.onclick = async () => {
    await DB.put('folders', { ...f, onlyUnknown: b.dataset.filter === 'unknown' });
    renderFolder(id);
  });

  $app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    location.hash = `#/folder/${id}/${b.dataset.mode}`;
  });

  $app.querySelector('#add').onclick = async () => {
    if (await wordSheet(null, id)) renderFolder(id);
  };

  $app.querySelectorAll('[data-word]').forEach(b => b.onclick = async () => {
    const w = words.find(x => x.id === b.dataset.word);
    if (await wordSheet(w, id)) renderFolder(id);
  });
}

// Зменшує фото, щоб не займало багато місця
async function resizeImage(file, max = 900) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
}

// Панель додавання / редагування слова. Повертає true, якщо щось змінилось
function wordSheet(w, folderId) {
  return new Promise(resolve => {
    let changed = false;
    // photoFront — фото до слова, photo — фото до перекладу
    const photos = { photoFront: w ? w.photoFront || null : null, photo: w ? w.photo || null : null };
    const previewUrls = {};

    const s = openSheet(`
      <h2 class="sheet-title">${w ? 'Редагувати слово' : 'Нове слово'}</h2>
      <form class="sheet-form">
        <input class="input" name="word" type="text" placeholder="Слово або речення" value="${esc(w ? w.word : '')}" autocomplete="off" autocapitalize="off">
        <input class="input" name="tr" type="text" placeholder="Переклад" value="${esc(w ? w.translation : '')}" autocomplete="off">
        <div class="photo-field" data-key="photoFront" data-label="Фото до слова"></div>
        <div class="photo-field" data-key="photo" data-label="Фото до перекладу"></div>
        <div class="sheet-actions">
          <button type="button" class="btn btn-ghost" data-cancel>Скасувати</button>
          <button type="submit" class="btn btn-primary">Зберегти</button>
        </div>
        ${w ? `<button type="button" class="link-danger" data-delete>Видалити слово</button>` : ''}
      </form>`, () => {
        Object.values(previewUrls).forEach(u => u && URL.revokeObjectURL(u));
        resolve(changed);
      });

    const form = s.el.querySelector('form');

    function drawPhoto(field) {
      const key = field.dataset.key;
      const label = field.dataset.label;
      const photo = photos[key];
      if (previewUrls[key]) URL.revokeObjectURL(previewUrls[key]);
      previewUrls[key] = photo ? URL.createObjectURL(photo) : null;
      field.innerHTML = photo
        ? `<div class="photo-label">${label}</div>
           <div class="photo-preview"><img src="${previewUrls[key]}" alt=""><button type="button" class="photo-remove" aria-label="Прибрати фото">×</button></div>`
        : `<label class="photo-pick">+ ${label}<input type="file" accept="image/*" hidden></label>`;
      if (photo) {
        field.querySelector('.photo-remove').onclick = () => { photos[key] = null; drawPhoto(field); };
      } else {
        field.querySelector('input').onchange = async e => {
          const file = e.target.files[0];
          if (!file) return;
          try { photos[key] = await resizeImage(file); } catch { photos[key] = file; }
          drawPhoto(field);
        };
      }
    }
    s.el.querySelectorAll('.photo-field').forEach(drawPhoto);

    if (!w) setTimeout(() => form.word.focus(), 50);
    s.el.querySelector('[data-cancel]').onclick = s.close;

    form.onsubmit = async e => {
      e.preventDefault();
      const word = form.word.value.trim();
      const translation = form.tr.value.trim();
      if (!word) { form.word.focus(); return; }
      if (!translation) { form.tr.focus(); return; }
      await DB.put('words', w
        ? { ...w, word, translation, ...photos }
        : { id: uid(), folderId, word, translation, ...photos, known: false, createdAt: Date.now() });
      changed = true;
      s.close();
    };

    const del = s.el.querySelector('[data-delete]');
    if (del) del.onclick = async () => {
      s.close();
      if (await confirmSheet(`Видалити слово «${w.word}»?`)) {
        await DB.del('words', w.id);
        changed = true;
        renderFolder(folderId);
      }
    };
  });
}

// ---------- Режим «Картки» ----------
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// onlyIds — якщо треба пройти лише певні слова (напр. «повторити не знаю»)
async function renderCards(folderId, onlyIds) {
  const [f, all] = await Promise.all([DB.get('folders', folderId), DB.wordsIn(folderId)]);
  if (!f) { location.hash = ''; return; }
  let words = all;
  if (onlyIds) words = all.filter(w => onlyIds.includes(w.id));
  else if (f.onlyUnknown) words = all.filter(w => !w.known);
  if (!words.length) { location.hash = '#/folder/' + folderId; return; }

  freePhotoUrls();
  const deck = shuffle(words);
  const res = { known: [], unknown: [] };
  let i = 0;
  let cur = null;
  let busy = false;

  $app.innerHTML = `
    <header class="top top-back">
      <button class="icon-btn" id="back" aria-label="Назад">‹</button>
      <h1>Картки</h1>
      <span class="counter" id="counter"></span>
    </header>
    <div class="stage" id="stage"></div>
    <div class="swipe-actions" id="actions">
      <button class="round-btn no" id="no" aria-label="Не знаю">✕</button>
      <button class="round-btn yes" id="yes" aria-label="Знаю">✓</button>
    </div>`;

  const stage = $app.querySelector('#stage');
  const counter = $app.querySelector('#counter');
  $app.querySelector('#back').onclick = () => { location.hash = '#/folder/' + folderId; };
  $app.querySelector('#no').onclick = () => decide(false);
  $app.querySelector('#yes').onclick = () => decide(true);

  function show() {
    if (i >= deck.length) return finish();
    const w = deck[i];
    counter.textContent = `${i + 1} / ${deck.length}`;
    const big = s => s.length > 40 ? ' long' : '';
    stage.innerHTML = `
      <div class="card enter">
        <div class="card-inner">
          <div class="face front">
            ${w.photoFront ? `<img class="card-photo" src="${photoUrl(w.photoFront)}" alt="" draggable="false">` : ''}
            <span class="card-word${big(w.word)}">${esc(w.word)}</span>
            <span class="hint">Натисни, щоб перевернути</span>
          </div>
          <div class="face back">
            ${w.photo ? `<img class="card-photo" src="${photoUrl(w.photo)}" alt="" draggable="false">` : ''}
            <span class="card-word${big(w.translation)}">${esc(w.translation)}</span>
            <span class="card-sub">${esc(w.word)}</span>
          </div>
        </div>
        <div class="stamp stamp-yes">ЗНАЮ</div>
        <div class="stamp stamp-no">НЕ ЗНАЮ</div>
      </div>`;
    cur = stage.querySelector('.card');
    attachSwipe(cur);
  }

  function setStamps(dx) {
    const k = v => Math.max(0, Math.min(1, v / 100));
    cur.querySelector('.stamp-yes').style.opacity = k(dx);
    cur.querySelector('.stamp-no').style.opacity = k(-dx);
  }

  function attachSwipe(card) {
    let sx = 0, dx = 0, down = false, moved = false;
    card.addEventListener('pointerdown', e => {
      if (busy) return;
      down = true; moved = false; sx = e.clientX; dx = 0;
      card.setPointerCapture(e.pointerId);
      card.style.transition = 'none';
    });
    card.addEventListener('pointermove', e => {
      if (!down) return;
      dx = e.clientX - sx;
      if (Math.abs(dx) > 6) moved = true;
      if (!moved) return;
      card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
      setStamps(dx);
    });
    const up = () => {
      if (!down) return;
      down = false;
      card.style.transition = '';
      if (!moved) { card.classList.toggle('flipped'); return; }
      if (Math.abs(dx) > 100) decide(dx > 0);
      else { card.style.transform = ''; setStamps(0); }
    };
    card.addEventListener('pointerup', up);
    card.addEventListener('pointercancel', () => { moved = true; dx = 0; up(); });
  }

  function decide(known) {
    if (busy || !cur || i >= deck.length) return;
    busy = true;
    const w = deck[i];
    const dir = known ? 1 : -1;
    setStamps(dir * 100);
    cur.style.transition = 'transform 0.28s ease-in';
    cur.style.transform = `translateX(${dir * window.innerWidth * 1.1}px) rotate(${dir * 18}deg)`;
    mark(w, known, res);
    setTimeout(() => { i++; busy = false; show(); }, 260);
  }

  function finish() {
    cur = null;
    counter.textContent = '';
    $app.querySelector('#actions').remove();
    doneScreen(stage, res, deck, folderId, ids => renderCards(folderId, ids));
  }

  show();
}

// ---------- Спільне для всіх режимів ----------

// Записує відповідь і оновлює позначку «знаю / не знаю»
function mark(w, known, res) {
  (known ? res.known : res.unknown).push(w.id);
  if (w.known !== known) {
    w.known = known;
    DB.put('words', { ...w });
  }
}

// Завантажує слова для навчання з урахуванням перемикача «Усі / Не знаю»
async function loadStudy(folderId, onlyIds) {
  const [f, all] = await Promise.all([DB.get('folders', folderId), DB.wordsIn(folderId)]);
  if (!f) { location.hash = ''; return null; }
  let words = all;
  if (onlyIds) words = all.filter(w => onlyIds.includes(w.id));
  else if (f.onlyUnknown) words = all.filter(w => !w.known);
  if (!words.length) { location.hash = '#/folder/' + folderId; return null; }
  return { f, all, words };
}

function studyHeader(title) {
  return `
    <header class="top top-back">
      <button class="icon-btn" id="back" aria-label="Назад">‹</button>
      <h1>${title}</h1>
      <span class="counter" id="counter"></span>
    </header>`;
}

// Екран підсумку. restart(ids) запускає режим заново з цими словами
function doneScreen(stage, res, deck, folderId, restart) {
  {
    const nk = res.known.length, nu = res.unknown.length;
    stage.innerHTML = `
      <div class="done">
        <div class="done-title">Готово</div>
        <div class="done-stats">
          <div><b>${nk}</b><span>знаю</span></div>
          <div><b>${nu}</b><span>не знаю</span></div>
        </div>
        <div class="done-actions">
          ${nu ? `<button class="btn btn-primary" id="again-unknown">Повторити «не знаю» · ${nu}</button>` : ''}
          <button class="btn btn-ghost" id="again-all">Ще раз усі</button>
          <button class="btn btn-ghost" id="to-folder">До папки</button>
        </div>
      </div>`;
    const ids = deck.map(w => w.id);
    if (nu) stage.querySelector('#again-unknown').onclick = () => restart(res.unknown.slice());
    stage.querySelector('#again-all').onclick = () => restart(ids);
    stage.querySelector('#to-folder').onclick = () => { location.hash = '#/folder/' + folderId; };
  }
}

// ---------- Режим «Тест» ----------
async function renderQuiz(folderId, onlyIds) {
  const d = await loadStudy(folderId, onlyIds);
  if (!d) return;
  freePhotoUrls();
  // Варіанти відповідей беремо з усіх слів папки
  const pool = [...new Set(d.all.map(w => w.translation))];

  $app.innerHTML = studyHeader('Тест') + `<div class="study" id="stage"></div>`;
  $app.querySelector('#back').onclick = () => { location.hash = '#/folder/' + folderId; };
  const stage = $app.querySelector('#stage');
  const counter = $app.querySelector('#counter');

  if (pool.length < 2) {
    stage.innerHTML = `<p class="empty">Для тесту потрібно хоча б 2 слова в папці.</p>`;
    return;
  }

  const deck = shuffle(d.words);
  const res = { known: [], unknown: [] };
  let i = 0;

  function show() {
    if (i >= deck.length) {
      counter.textContent = '';
      return doneScreen(stage, res, deck, folderId, ids => renderQuiz(folderId, ids));
    }
    const w = deck[i];
    counter.textContent = `${i + 1} / ${deck.length}`;
    const opts = shuffle([w.translation, ...shuffle(pool.filter(t => t !== w.translation)).slice(0, 3)]);
    let answered = false;

    stage.innerHTML = `
      <div class="q-card enter">
        ${w.photoFront ? `<img class="card-photo" src="${photoUrl(w.photoFront)}" alt="">` : ''}
        <span class="card-word${w.word.length > 40 ? ' long' : ''}">${esc(w.word)}</span>
      </div>
      <div class="options">
        ${opts.map((t, k) => `<button class="option" data-k="${k}">${esc(t)}</button>`).join('')}
      </div>`;

    stage.querySelectorAll('.option').forEach(b => b.onclick = () => {
      if (answered) return;
      answered = true;
      const ok = opts[+b.dataset.k] === w.translation;
      stage.querySelectorAll('.option').forEach(x => {
        if (opts[+x.dataset.k] === w.translation) x.classList.add('right');
        else if (x === b) x.classList.add('wrong');
        else x.classList.add('dim');
      });
      mark(w, ok, res);
      setTimeout(() => { i++; show(); }, ok ? 700 : 1600);
    });
  }
  show();
}

// ---------- Режим «Написання» ----------
function normalize(s) {
  return s.toLowerCase().normalize('NFC')
    .replace(/[.,!?;:"«»„“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function renderWrite(folderId, onlyIds) {
  const d = await loadStudy(folderId, onlyIds);
  if (!d) return;
  freePhotoUrls();

  $app.innerHTML = studyHeader('Написання') + `<div class="study" id="stage"></div>`;
  $app.querySelector('#back').onclick = () => { location.hash = '#/folder/' + folderId; };
  const stage = $app.querySelector('#stage');
  const counter = $app.querySelector('#counter');

  const deck = shuffle(d.words);
  const res = { known: [], unknown: [] };
  let i = 0;

  function show() {
    if (i >= deck.length) {
      counter.textContent = '';
      return doneScreen(stage, res, deck, folderId, ids => renderWrite(folderId, ids));
    }
    const w = deck[i];
    counter.textContent = `${i + 1} / ${deck.length}`;
    let checked = false;

    stage.innerHTML = `
      <div class="q-card enter">
        ${w.photo ? `<img class="card-photo" src="${photoUrl(w.photo)}" alt="">` : ''}
        <span class="card-word${w.translation.length > 40 ? ' long' : ''}">${esc(w.translation)}</span>
      </div>
      <form class="write-form">
        <input class="input" type="text" placeholder="Напиши слово" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
        <div class="write-result"></div>
        <div class="sheet-actions">
          <button type="button" class="btn btn-ghost" data-skip>Не знаю</button>
          <button type="submit" class="btn btn-primary">Перевірити</button>
        </div>
      </form>`;

    const form = stage.querySelector('form');
    const input = form.querySelector('input');
    const result = form.querySelector('.write-result');
    const submit = form.querySelector('[type=submit]');
    const skip = form.querySelector('[data-skip]');
    setTimeout(() => input.focus(), 50);

    function check(ok) {
      checked = true;
      input.readOnly = true;
      skip.style.display = 'none';
      mark(w, ok, res);
      if (ok) {
        input.classList.add('input-right');
        result.innerHTML = `<span class="res-right">Правильно</span>`;
        submit.disabled = true;
        setTimeout(() => { i++; show(); }, 700);
      } else {
        input.classList.add('input-wrong');
        result.innerHTML = `Правильно: <b>${esc(w.word)}</b>`;
        submit.textContent = 'Далі';
        submit.focus();
      }
    }

    form.onsubmit = e => {
      e.preventDefault();
      if (checked) { i++; show(); return; }
      if (!input.value.trim()) { input.focus(); return; }
      check(normalize(input.value) === normalize(w.word));
    };
    skip.onclick = () => { if (!checked) check(false); };
  }
  show();
}

function renderMode(folderId, mode) {
  if (mode === 'cards') return renderCards(folderId);
  if (mode === 'quiz') return renderQuiz(folderId);
  if (mode === 'write') return renderWrite(folderId);
  location.hash = '#/folder/' + folderId;
}

// ---------- Навігація ----------
function route() {
  document.querySelectorAll('.sheet-wrap').forEach(el => el.remove());
  let m;
  if ((m = location.hash.match(/^#\/folder\/([^/]+)\/(\w+)$/))) renderMode(m[1], m[2]);
  else if ((m = location.hash.match(/^#\/folder\/([^/]+)$/))) renderFolder(m[1]);
  else renderHome();
}
window.addEventListener('hashchange', route);
route();
