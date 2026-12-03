'use strict';

const STORE_KEY = 'dagbok.v1';
const POS_KEY = 'dagbok.plats';

const $ = (id) => document.getElementById(id);

const editor = Paper.createEditor($('f-text'), $('fmt'), () => scheduleSave());


let entries = normalizeAll(load());
let current = todayKey();
let saveTimer = null;
let photos = [];        // bilderna för dagen som visas
let people = [];        // personerna som är taggade i dagen

/* Lagring */

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

// Körs när datan läses in, innan MARKS finns, så märkena står här
function cleanMark(m) {
  return ['birthday', 'anniversary', 'holiday', 'party', 'travel', 'milestone', 'memorial', 'home'].includes(m) ? m : null;
}

// Humöret är 1 till 10. Det som sparades på den tidigare skalan 1 till 5 dubblas.
function cleanMood(e) {
  const m = e.mood;
  if (!Number.isInteger(m)) return null;
  if (e.moodScale === 10) return m >= 1 && m <= 10 ? m : null;
  return m >= 1 && m <= 5 ? m * 2 : null;
}

// Gör om ett inlägg till dagens format. Äldre inlägg hade två textfält.
function normalize(e) {
  const text = typeof e.text === 'string'
    ? e.text
    : [e.highlight, e.notes].filter(Boolean).map(String).join('\n\n');
  const w = e.weather;
  return {
    text,
    mood: cleanMood(e),
    moodScale: 10,
    weather: w && (typeof w.code === 'number' || typeof w.temp === 'number')
      ? {
        code: typeof w.code === 'number' ? w.code : null,
        temp: typeof w.temp === 'number' ? w.temp : null,
        time: typeof w.time === 'string' ? w.time : null,
      }
      : null,
    photos: Array.isArray(e.photos) ? e.photos.filter((id) => /^[A-Za-z0-9_-]{8,64}$/.test(id)) : [],
    people: cleanPeople(e.people),
    training: cleanTraining(e.training),
    mark: cleanMark(e.mark),
    // Egen text för märkningen, till exempel Farfars 90-årsfirande i stället för Födelsedag
    markText: cleanMark(e.mark) && typeof e.markText === 'string' ? e.markText.trim().slice(0, 80) : '',
    star: e.star === true,
    media: cleanMedia(e),
    updated: typeof e.updated === 'string' ? e.updated : new Date().toISOString(),
  };
}

function normalizeAll(data) {
  const out = {};
  for (const [k, e] of Object.entries(data)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && e && typeof e === 'object') out[k] = normalize(e);
  }
  return out;
}

// Be webbläsaren att inte rensa datan när det blir ont om utrymme.
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

/* Datum */

function pad(n) { return String(n).padStart(2, '0'); }

function keyOf(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function todayKey() { return keyOf(new Date()); }

function parseKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function shiftKey(key, days) {
  const d = parseKey(key);
  d.setDate(d.getDate() + days);
  return keyOf(d);
}

const dateFmt = new Intl.DateTimeFormat('sv-SE', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});
const monthFmt = new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit', hour12: false });

function fmtDate(key) { return dateFmt.format(parseKey(key)); }
// Kort datum som används överallt: 22 oktober, med år om det inte är i år
function shortDate(key) {
  const d = parseKey(key);
  const s = `${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
  return key.slice(0, 4) === todayKey().slice(0, 4) ? s : `${s} ${key.slice(0, 4)}`;
}
const MONTH_NAMES = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];

/* Väder från Open-Meteo, utan konto eller nyckel */

const WEATHER_TEXT = {
  0: 'Klart', 1: 'Mest klart', 2: 'Halvklart', 3: 'Mulet',
  45: 'Dimma', 48: 'Dimma med rimfrost',
  51: 'Lätt duggregn', 53: 'Duggregn', 55: 'Kraftigt duggregn',
  56: 'Underkylt duggregn', 57: 'Underkylt duggregn',
  61: 'Lätt regn', 63: 'Regn', 65: 'Kraftigt regn',
  66: 'Underkylt regn', 67: 'Underkylt regn',
  71: 'Lätt snöfall', 73: 'Snöfall', 75: 'Kraftigt snöfall', 77: 'Snökorn',
  80: 'Lätta regnskurar', 81: 'Regnskurar', 82: 'Kraftiga regnskurar',
  85: 'Snöbyar', 86: 'Kraftiga snöbyar',
  95: 'Åska', 96: 'Åska med hagel', 99: 'Åska med hagel',
  // Egen kod, inte en av Open-Meteos väderkoder
  1000: 'Storm',
};

// Väder som valts för hand i artifact-versionen saknar klockslag och kan sakna kod eller temperatur.
function fmtWeather(w) {
  const parts = [];
  if (w.code != null) parts.push(w.code === 0 ? 'Sol' : WEATHER_TEXT[w.code] || 'Okänt väder');
  if (w.temp != null) parts.push(`${String(Math.round(w.temp)).replace('-', '\u2212')}\u00a0°C`);
  return parts.join(', ');
}

function getPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (saved && Date.now() - saved.at < 60 * 60 * 1000) return Promise.resolve(saved);
  } catch {}
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('ingen plats')); return; }
    navigator.geolocation.getCurrentPosition((p) => {
      const pos = {
        lat: Math.round(p.coords.latitude * 100) / 100,
        lon: Math.round(p.coords.longitude * 100) / 100,
        at: Date.now(),
      };
      try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch {}
      resolve(pos);
    }, reject, { timeout: 15000, maximumAge: 30 * 60 * 1000 });
  });
}

// Vädret kl 12 den dagen, eller just nu om man skriver dagens inlägg före kl 12.
function wantsNow(key) {
  return key === todayKey() && new Date().getHours() < 12;
}

// SMHI kallar medelvind från 24,5 m/s för storm. Då sparas Storm i stället för vädret.
function stormOr(code, wind) {
  return typeof wind === 'number' && wind >= 24.5 ? 1000 : code;
}

async function fetchWeather(key) {
  const { lat, lon } = await getPosition();
  const base = `latitude=${lat}&longitude=${lon}&timezone=auto`;
  if (wantsNow(key)) {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${base}&current=temperature_2m,weather_code,wind_speed_10m&wind_speed_unit=ms`);
    if (!res.ok) throw new Error('väder');
    const data = await res.json();
    return {
      code: stormOr(data.current.weather_code, data.current.wind_speed_10m),
      temp: data.current.temperature_2m,
      time: timeFmt.format(new Date()),
    };
  }
  // Prognos-API:t har de senaste månaderna, arkivet allt äldre.
  const old = (Date.now() - parseKey(key).getTime()) / 864e5 > 80;
  const host = old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const res = await fetch(`${host}?${base}&start_date=${key}&end_date=${key}&hourly=temperature_2m,weather_code,wind_speed_10m&wind_speed_unit=ms`);
  if (!res.ok) throw new Error('väder');
  const data = await res.json();
  const i = data.hourly.time.indexOf(`${key}T12:00`);
  if (i === -1 || data.hourly.temperature_2m[i] == null) throw new Error('väder');
  return {
    code: stormOr(data.hourly.weather_code[i], data.hourly.wind_speed_10m[i]),
    temp: data.hourly.temperature_2m[i],
    time: '12:00',
  };
}

const weatherBusy = new Set();

async function updateWeather(key) {
  const e = entries[key];
  if (!e || weatherBusy.has(key) || !settings.weather) return;
  // Före kl 12 uppdateras vädret vid varje sparning, högst var 15:e minut.
  // Annars hämtas 12-vädret en gång.
  // Väder som valts för hand skrivs inte över
  if (e.weather && !e.weather.time) return;
  if (e.weather && !wantsNow(key) && e.weather.time === '12:00') return;
  if (wantsNow(key) && e.weatherAt && Date.now() - e.weatherAt < 15 * 60 * 1000) return;

  weatherBusy.add(key);
  try {
    const w = await fetchWeather(key);
    if (!entries[key]) return;
    entries[key].weather = w;
    if (wantsNow(key)) entries[key].weatherAt = Date.now();
    persist();
    if (key === current) showWeather(entries[key]);
  } catch (err) {
    if (key === current && !entries[key]?.weather) {
      $('weather').textContent = err && err.code === 1
        ? 'Tillåt plats för att spara vädret.'
        : 'Vädret kunde inte hämtas.';
    }
  } finally {
    weatherBusy.delete(key);
  }
}

function showWeather(e) {
  $('weather').textContent = e && e.weather ? fmtWeather(e.weather) : '';
}

/* Inställningar */

const SETTINGS_KEY = 'dagbok.installningar';
const settings = { memories: true, weather: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch {}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
}

/* Huvudfärgen: vinröd, blå, grön, lila, orange eller rosa */
const ACCENT_KEY = 'dagbok.farg';
const ACCENTS = ['', 'bla', 'gron', 'lila', 'orange', 'rosa'];
function applyAccent(a) {
  if (a) document.documentElement.dataset.accent = a;
  else delete document.documentElement.dataset.accent;
  document.querySelectorAll('#set-accent [data-accent]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.accent === a)));
}
let accent = '';
try { accent = localStorage.getItem(ACCENT_KEY) || ''; } catch {}
if (!ACCENTS.includes(accent)) accent = '';
applyAccent(accent);
$('set-accent').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-accent]');
  if (!b) return;
  accent = b.dataset.accent;
  try { localStorage.setItem(ACCENT_KEY, accent); } catch {}
  applyAccent(accent);
  syncTop();
});

// Sparar en dag som ändrats utanför skrivytan
function saveEntry() { persist(); }
/* Bokmärkta dagar. Bokmärket finns på korten i flödet, i läsläget och i dagsvyn, och sorteringen
   Bokmärkta visar bara dem. */
const STAR_SVG = '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>';
function starBtn(key) {
  const on = !!(entries[key] && entries[key].star);
  return `<button type="button" class="star-btn${on ? ' on' : ''}" data-star="${key}" aria-pressed="${on}" aria-label="${on ? 'Ta bort bokmärket' : 'Bokmärk dagen'}"><svg viewBox="0 0 24 24" aria-hidden="true">${STAR_SVG}</svg></button>`;
}
function setStarBtn(b, on, pop) {
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? 'Ta bort bokmärket' : 'Bokmärk dagen');
  b.classList.remove('pop');
  if (on && pop) {
    void b.offsetWidth;
    b.classList.add('pop');
  }
}
function toggleStar(key) {
  const on = !(entries[key] && entries[key].star);
  if (key === current) {
    // I dagsvyn går det att bokmärka en tom dag. Dagen sparas då med bara bokmärket,
    // och tas bort igen om bokmärket tas bort och inget annat är ifyllt.
    clearTimeout(saveTimer);
    if (entries[key]) entries[key].star = on;
    else entries[key] = { star: on, weather: null };
    save();
  } else {
    const e = entries[key];
    if (!e) return;
    e.star = on;
    e.updated = new Date().toISOString();
    saveEntry(key);
  }
  buzz(8);
  document.querySelectorAll(`.star-btn[data-star="${key}"]`).forEach((b) => setStarBtn(b, on, true));
  if (sortBy === 'starred') renderList();
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('.star-btn[data-star]');
  if (b) toggleStar(b.dataset.star);
});

function renderSettings() {
  $('set-memories').checked = settings.memories;
  if ($('set-weather')) $('set-weather').checked = settings.weather;
  const keys = Object.keys(entries).sort();
  const pics = keys.reduce((n, k) => n + entries[k].photos.length, 0);
  $('stats').textContent = keys.length
    ? `${keys.length} ${keys.length === 1 ? 'dag' : 'dagar'} och ${pics} ${pics === 1 ? 'bild' : 'bilder'}, sedan ${shortDate(keys[0])}.`
    : 'Inget skrivet ännu.';
  $('wipe').hidden = !keys.length;
  $('set-lock').checked = !!lockData;
  $('change-code').hidden = !lockData;
  $('wipe-confirm').hidden = true;
  syncRemind();
  renderBackupNotice();
}

$('set-memories').addEventListener('change', (ev) => {
  settings.memories = ev.target.checked;
  saveSettings();
});
if ($('set-weather')) {
  $('set-weather').addEventListener('change', (ev) => {
    settings.weather = ev.target.checked;
    saveSettings();
  });
}
$('wipe').addEventListener('click', () => {
  $('wipe').hidden = true;
  $('wipe-confirm').hidden = false;
});
$('wipe-no').addEventListener('click', () => {
  $('wipe-confirm').hidden = true;
  $('wipe').hidden = false;
});

$('wipe-yes').addEventListener('click', async () => {
  clearTimeout(saveTimer);
  saveTimer = null;
  const keys = Object.keys(entries);
  for (const k of keys) entryAssets(entries[k]).forEach(removeAsset);
  entries = {};
  persist();
  Object.values(shelf).forEach((x) => { if (x.cover) removeAsset(x.cover); });
  shelf = {};
  persistShelf();
  photos = [];
  try { await photoTx('readwrite', (st) => st.clear()); } catch {}
  renderSettings();
  $('wipe-msg').textContent = `Tog bort ${keys.length} dagar.`;
});

/* Kodlås */

// Koden sparas inte, bara en hash av den. Det skyddar mot den som lånar
// telefonen, men själva dagboken krypteras inte.
const LOCK_KEY = 'dagbok.kodlas';
let lockData = null;
try { lockData = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); } catch {}

async function hashCode(code, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const LOCK_TITLES = {
  unlock: 'Skriv din kod',
  new: 'Välj en kod med fyra siffror',
  confirm: 'Skriv koden igen',
  'verify-off': 'Skriv din kod för att stänga av låset',
  'verify-change': 'Skriv din nuvarande kod',
};
let lockMode = null;
let entered = '';
let firstCode = '';
let fails = 0;
let waitUntil = 0;
let busy = false;

function renderDots() {
  [...$('lock-dots').children].forEach((d, i) => d.classList.toggle('on', i < entered.length));
}

function setLockMode(mode) {
  lockMode = mode;
  entered = '';
  $('lock-title').textContent = LOCK_TITLES[mode];
  $('lock-cancel').hidden = mode === 'unlock';
  $('lock-help').hidden = mode !== 'unlock';
  $('lock-help-text').hidden = true;
  renderDots();
}

function showLock(mode) {
  flushSave();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  if (document.activeElement) document.activeElement.blur();
  setLockMode(mode);
  $('lock-msg').textContent = '';
  $('lock').hidden = false;
}

function hideLock() {
  $('lock').hidden = true;
  lockMode = null;
  entered = '';
}

function lockError(text) {
  $('lock-msg').textContent = text;
  const dots = $('lock-dots');
  dots.classList.remove('shake');
  void dots.offsetWidth;
  dots.classList.add('shake');
  buzz([40, 60, 40]);
  setTimeout(() => {
    dots.classList.remove('shake');
    entered = '';
    renderDots();
  }, 450);
}

async function submitCode() {
  const code = entered;
  if (lockMode === 'new') {
    firstCode = code;
    setLockMode('confirm');
    $('lock-msg').textContent = '';
    return;
  }
  if (lockMode === 'confirm') {
    if (code !== firstCode) {
      setLockMode('new');
      lockError('Koderna var olika. Välj en kod igen.');
      return;
    }
    const salt = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((b) => b.toString(16).padStart(2, '0')).join('');
    lockData = { salt, hash: await hashCode(code, salt) };
    try { localStorage.setItem(LOCK_KEY, JSON.stringify(lockData)); } catch {}
    hideLock();
    renderSettings();
    return;
  }
  const ok = lockData && (await hashCode(code, lockData.salt)) === lockData.hash;
  if (!ok) {
    fails++;
    if (fails >= 5) {
      fails = 0;
      waitUntil = Date.now() + 30000;
      lockError('Fel kod fem gånger. Vänta 30 sekunder.');
    } else {
      lockError('Fel kod.');
    }
    return;
  }
  fails = 0;
  if (lockMode === 'unlock') {
    hideLock();
  } else if (lockMode === 'verify-off') {
    lockData = null;
    try { localStorage.removeItem(LOCK_KEY); } catch {}
    hideLock();
    renderSettings();
  } else if (lockMode === 'verify-change') {
    setLockMode('new');
    $('lock-msg').textContent = '';
  }
}

async function pressDigit(d) {
  if (busy || entered.length >= 4) return;
  if (Date.now() < waitUntil) {
    $('lock-msg').textContent = `Vänta ${Math.ceil((waitUntil - Date.now()) / 1000)} sekunder.`;
    return;
  }
  entered += d;
  renderDots();
  if (entered.length === 4) {
    busy = true;
    try { await submitCode(); } finally { busy = false; }
  }
}

function cancelLock() {
  if (lockMode === 'unlock') return;
  hideLock();
  renderSettings();
}

$('keypad').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.d) pressDigit(b.dataset.d);
  else if (b.id === 'lock-back') {
    entered = entered.slice(0, -1);
    renderDots();
  } else if (b.id === 'lock-cancel') cancelLock();
});
$('lock-help').addEventListener('click', () => {
  $('lock-help-text').hidden = !$('lock-help-text').hidden;
});
document.addEventListener('keydown', (ev) => {
  if ($('lock').hidden) return;
  if (/^[0-9]$/.test(ev.key)) pressDigit(ev.key);
  else if (ev.key === 'Backspace') {
    entered = entered.slice(0, -1);
    renderDots();
  } else if (ev.key === 'Escape') cancelLock();
  else return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, true);

$('set-lock').addEventListener('change', (ev) => {
  if (ev.target.checked) showLock('new');
  else if (lockData) showLock('verify-off');
});
$('change-code').addEventListener('click', () => showLock('verify-change'));

// Låser igen om appen har legat i bakgrunden mer än en minut
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
  } else if (lockData && $('lock').hidden && Date.now() - hiddenAt > 60000) {
    showLock('unlock');
  }
});

if (lockData) showLock('unlock');

/* Dagvy */

function readForm() {
  return {
    text: editor.get(),
    mood: moodValue,
    moodScale: 10,
    mark: markValue,
    markText: markValue ? $('mark-text').value.trim().slice(0, 80) : '',
    star: !!(entries[current] && entries[current].star),
    photos: photos.slice(),
    people: people.slice(),
    training: cleanTraining(training),
    media: currentMedia(),
  };
}

// Veckodag, datum och år som separata delar så att de kan få olika storlek
const dayPartFmt = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long' });
function setDateLabel(key) {
  const d = parseKey(key);
  $('date-label').innerHTML = `<span class="wd">${weekdayFmt.format(d)}</span>` +
    `<span class="dm">${dayPartFmt.format(d)} <span class="yr">${d.getFullYear()}</span></span>`;
  $('date-label').setAttribute('aria-label', fmtDate(key));
}

function showDay(key) {
  flushSave();
  const today = todayKey();
  if (key > today) key = today;
  current = key;

  const e = entries[key];
  editor.set(e ? e.text : '');
  photos = e ? e.photos.slice() : [];
  renderPhotos();
  $('photo-msg').textContent = '';
  people = e && e.people ? e.people.slice() : [];
  training = e && e.training ? e.training.map((t) => ({ ...t })) : [];
  renderTraining();
  $('people-input').value = '';
  renderPeople();
  setDayMedia(e && e.media ? e.media : []);
  setMood(e ? e.mood : null);
  if (!moodValue) moodHint();
  setMark(e ? e.mark : null, e ? e.markText : '');
  showWeather(e);

  $('day-star').dataset.star = key;
  setStarBtn($('day-star'), !!(e && e.star), false);
  setDateLabel(key);
  renderDayNames(key);
  toggleDatePop(false);
  $('next').disabled = key >= today;
  $('to-today').hidden = key === today;
  $('text-label').textContent = key === today ? 'Vad har hänt idag?' : 'Vad som hände';
  $('delete').hidden = !e;
  setStatus(e ? savedText(e.updated) : '');
  renderMemories(key);
  renderStreak();
}

function savedText(iso) {
  const d = new Date(iso);
  const time = timeFmt.format(d);
  return keyOf(d) === todayKey() ? `Sparad ${time}` : `Sparad ${shortDate(keyOf(d))}`;
}

function setStatus(text) { $('status').textContent = text; }

function save() {
  saveTimer = null;
  const data = readForm();
  if (!data.text && data.mood == null && !data.mark && !data.star && !data.photos.length && !data.people.length && !data.training.length && !data.media.length) {
    if (!entries[current]) return;
    delete entries[current];
    persist();
    showWeather(null);
    setStatus('');
    $('delete').hidden = true;
    renderStreak();
    return;
  }
  const old = entries[current];
  entries[current] = {
    ...data,
    weather: old ? old.weather : null,
    weatherAt: old ? old.weatherAt : undefined,
    updated: new Date().toISOString(),
  };
  if (persist()) {
    setStatus(savedText(entries[current].updated));
  } else {
    setStatus('Kunde inte spara. Lagringen kan vara full eller avstängd.');
  }
  $('delete').hidden = false;
  updateWeather(current);
  renderStreak();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    save();
  }
}

/* Humöret väljs genom att dra längs en färgskala från rött till grönt.
   Ett tryck på skalan väljer, ett tryck på det valda tar bort. */
const moodEl = $('f-mood');
let moodValue = null;
let moodDrag = null;
const MOOD_PAD = 22;

function moodGeom() {
  const w = moodEl.clientWidth;
  return { w, x0: MOOD_PAD, x1: w - MOOD_PAD, y0: 28 };
}
// Punkten på skalan för ett humör
function moodPoint(v, g) {
  return [g.x0 + ((v - 1) / 9) * (g.x1 - g.x0), g.y0];
}
function drawMood() {
  const g = moodGeom();
  if (!g.w) return;
  $('mood-path').setAttribute('d', `M${g.x0} ${g.y0} H${g.x1}`);
  const grad = $('mood-grad');
  grad.setAttribute('x1', g.x0);
  grad.setAttribute('x2', g.x1);
  if (moodValue) {
    const [x, y] = moodPoint(moodValue, g);
    $('mood-thumb').style.transform = `translate(${x}px, ${y}px)`;
  }
}
// Siffran i knappen rullar till det nya värdet, uppåt när humöret ökar och nedåt när det minskar
function rollMood(knob, v, prev) {
  knob.querySelectorAll('.num.out').forEach((n) => n.remove());
  let cur = knob.querySelector('.num');
  if (!cur) {
    cur = document.createElement('span');
    cur.className = 'num';
    knob.appendChild(cur);
  }
  if (!v || !prev || v === prev || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    cur.className = 'num';
    cur.innerHTML = v ? moodFace(v) : '';
    return;
  }
  const up = v > prev;
  cur.className = `num out ${up ? 'out-up' : 'out-down'}`;
  const next = document.createElement('span');
  next.className = `num ${up ? 'in-up' : 'in-down'}`;
  next.innerHTML = moodFace(v);
  knob.appendChild(next);
  setTimeout(() => cur.remove(), 220);
}
function setMood(v) {
  const prev = moodValue;
  moodValue = v || null;
  moodEl.classList.toggle('set', !!moodValue);
  moodEl.setAttribute('aria-valuenow', moodValue || '');
  moodEl.setAttribute('aria-valuetext', moodValue ? `${moodValue} av 10` : 'Inget humör valt');
  const thumb = $('mood-thumb');
  rollMood(thumb.firstElementChild, moodValue, prev);
  thumb.dataset.m = moodValue || '';
  if (moodValue) thumb.style.setProperty('--m', `var(--m${moodValue})`);
  // Knoppen visar ansiktet, siffran står vid rubriken
  $('mood-face-now').textContent = moodValue || '';
  // Utan valt humör står ett neutralt ansikte på knoppen i mitten
  if (!moodValue && !$('mood-hint').firstChild) $('mood-hint').innerHTML = moodFace(6);
  drawMood();
}
// Utan humör står en knopp i mitten. Den vickar kort när dagen öppnas, så att det syns att skalan går att dra.
function moodHint() {
  moodEl.classList.remove('hinting');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  void moodEl.offsetWidth;
  moodEl.classList.add('hinting');
}
$('mood-hint').addEventListener('animationend', () => moodEl.classList.remove('hinting'));
function pickMood(v) {
  if (v === moodValue) return;
  setMood(v);
  buzz(5);
}
function moodFromX(clientX) {
  const g = moodGeom();
  const t = (clientX - moodEl.getBoundingClientRect().left - g.x0) / (g.x1 - g.x0);
  return Math.max(1, Math.min(10, Math.round(1 + t * 9)));
}
function moodPop() {
  const s = $('mood-thumb').firstElementChild;
  s.classList.remove('pop');
  void s.offsetWidth;
  s.classList.add('pop');
}
// Ett tryck väljer först när fingret släpps, så att man kan scrolla förbi utan att välja
moodEl.addEventListener('pointerdown', (ev) => {
  moodEl.classList.remove('hinting');
  moodDrag = { id: ev.pointerId, x: ev.clientX, start: moodValue, moved: false, onThumb: !!ev.target.closest('.mood-thumb') };
  moodEl.setPointerCapture(ev.pointerId);
});
moodEl.addEventListener('pointermove', (ev) => {
  if (!moodDrag || ev.pointerId !== moodDrag.id) return;
  if (!moodDrag.moved && Math.abs(ev.clientX - moodDrag.x) > 6) {
    moodDrag.moved = true;
    moodEl.classList.add('dragging');
  }
  if (moodDrag.moved) pickMood(moodFromX(ev.clientX));
});
function endMoodDrag(ev, cancelled) {
  if (!moodDrag || ev.pointerId !== moodDrag.id) return;
  const d = moodDrag;
  moodDrag = null;
  moodEl.classList.remove('dragging');
  if (!cancelled && !d.moved) {
    if (d.onThumb) setMood(null);
    else pickMood(moodFromX(ev.clientX));
  }
  if (moodValue !== d.start) {
    if (moodValue) moodPop();
    scheduleSave();
  }
}
moodEl.addEventListener('pointerup', (ev) => endMoodDrag(ev, false));
moodEl.addEventListener('pointercancel', (ev) => endMoodDrag(ev, true));
moodEl.addEventListener('keydown', (ev) => {
  const v = moodValue || 0;
  const next = { ArrowRight: v ? v + 1 : 6, ArrowUp: v ? v + 1 : 6, ArrowLeft: v ? v - 1 : 5, ArrowDown: v ? v - 1 : 5, Home: 1, End: 10, Backspace: null, Delete: null }[ev.key];
  if (next === undefined) return;
  ev.preventDefault();
  const n = next === null ? null : Math.max(1, Math.min(10, next));
  if (n === moodValue) return;
  setMood(n);
  scheduleSave();
});
if (window.ResizeObserver) new ResizeObserver(drawMood).observe(moodEl);

/* Märken för särskilda dagar, som födelsedagar, högtider och jubileum. En dag har högst ett märke. */
const MARKS = [
  { key: 'birthday', label: 'Födelsedag', plural: 'Födelsedagar', svg: '<path d="M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M5 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 5 0M12 12V8.5"/><path d="M12 6.5c-.9-.8-.9-1.9 0-3 .9 1.1.9 2.2 0 3z"/>' },
  { key: 'anniversary', label: 'Jubileum', plural: 'Jubileer', svg: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>' },
  { key: 'holiday', label: 'Högtid', plural: 'Högtider', svg: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>' },
  { key: 'party', label: 'Fest', plural: 'Fester', svg: '<path d="M8 3h8l-1 7a3 3 0 0 1-6 0zM12 13v7M8.5 20.5h7"/>' },
  { key: 'travel', label: 'Resa', plural: 'Resor', svg: '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="M21 3 10 13"/>' },
  { key: 'milestone', label: 'Milstolpe', plural: 'Milstolpar', svg: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>' },
  { key: 'memorial', label: 'Minnesdag', plural: 'Minnesdagar', svg: '<path d="M9 10h6v11H9zM12 10V7.5"/><path d="M12 5.5c-.9-.8-.9-1.9 0-3 .9 1.1.9 2.2 0 3z"/>' },
  { key: 'home', label: 'Nytt hem', plural: 'Nya hem', svg: '<path d="M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-5h4v5"/>' },
];
const MARK_OF = Object.fromEntries(MARKS.map((m) => [m.key, m]));
const markIcon = (k) => (MARK_OF[k] ? `<svg class="mk-ico" viewBox="0 0 24 24" aria-hidden="true">${MARK_OF[k].svg}</svg>` : '');
const markHtml = (k, cls, text) => (MARK_OF[k] ? `<span class="${cls}">${markIcon(k)}${escapeHtml(text || MARK_OF[k].label)}</span>` : '');
// Märkningens text: den egna om man skrivit en, annars märkningens namn
const markLabel = (e) => (e && MARK_OF[e.mark] ? e.markText || MARK_OF[e.mark].label : '');
let markValue = null;
// Märkningen väljs i en meny som fälls ut, första raden tar bort märket
$('f-mark').innerHTML = `<button type="button" class="pill" role="radio" aria-checked="false" data-mark=""><span class="mk-none" aria-hidden="true"></span>Ingen märkning</button>`
  + MARKS.map((m) => `<button type="button" class="pill" role="radio" aria-checked="false" data-mark="${m.key}">${markIcon(m.key)}${m.label}</button>`).join('');
function setMark(k, text) {
  markValue = MARK_OF[k] ? k : null;
  // Fältet för egen text syns när dagen har en märkning, med märkningens namn som förslag
  const input = $('mark-text');
  if (text !== undefined) input.value = text || '';
  input.hidden = !markValue;
  input.placeholder = markValue ? MARK_OF[markValue].label : '';
  $('f-mark').querySelectorAll('[data-mark]').forEach((b) => {
    const on = b.dataset.mark === (markValue || '');
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  $('mark-cur').innerHTML = markValue ? `${markIcon(markValue)}<span>${MARK_OF[markValue].label}</span>` : '<span class="mark-empty">Ingen märkning</span>';
}
$('mark-text').addEventListener('input', scheduleSave);
function markMenu(open) {
  $('f-mark').hidden = !open;
  $('mark-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    $('f-mark').querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    // Hela menyn ska synas ovanför menyraden längst ner
    $('f-mark').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}
$('mark-btn').addEventListener('click', () => markMenu($('f-mark').hidden));
document.addEventListener('click', (ev) => {
  if (!$('f-mark').hidden && !ev.target.closest('#mark-pick')) markMenu(false);
});
$('mark-pick').addEventListener('keydown', (ev) => {
  if ($('f-mark').hidden) return;
  if (ev.key === 'Escape') {
    ev.stopPropagation();
    markMenu(false);
    $('mark-btn').focus();
  }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const items = [...$('f-mark').querySelectorAll('[data-mark]')];
    const i = items.indexOf(document.activeElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});
$('f-mark').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-mark]');
  if (!b) return;
  const changed = (b.dataset.mark || null) !== markValue;
  setMark(b.dataset.mark || null);
  markMenu(false);
  $('mark-btn').focus();
  if (changed) {
    buzz(8);
    scheduleSave();
  }
});
setMark(null);

/* Träning i dagsvyn: en rad per pass med vad och hur många minuter */
let training = [];
function renderTraining() {
  const used = Object.values(entries).flatMap((e) => (e.training || []).map((t) => t.type));
  $('training-kinds').innerHTML = [...new Set([...TRAINING_KINDS, ...used])].map((k) => `<option value="${escapeHtml(k)}">`).join('');
  $('training-list').innerHTML = training.map((t, i) => `<div class="tr-row" data-i="${i}">
    <input class="tr-type" list="training-kinds" maxlength="40" autocomplete="off" placeholder="Vad" aria-label="Träning" value="${escapeHtml(t.type)}">
    <input class="tr-min" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="min" aria-label="Minuter" value="${t.min || ''}">
    <button type="button" class="icon tr-del" aria-label="Ta bort träningen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
  </div>`).join('');
}
$('training-list').addEventListener('input', (ev) => {
  const row = ev.target.closest('.tr-row');
  if (!row) return;
  const t = training[Number(row.dataset.i)];
  if (ev.target.classList.contains('tr-type')) t.type = ev.target.value;
  else {
    ev.target.value = ev.target.value.replace(/\D/g, '').slice(0, 4);
    t.min = Number(ev.target.value) || null;
  }
  scheduleSave();
});
$('training-list').addEventListener('click', (ev) => {
  const del = ev.target.closest('.tr-del');
  if (!del) return;
  training.splice(Number(del.closest('.tr-row').dataset.i), 1);
  renderTraining();
  scheduleSave();
});
$('training-add').addEventListener('click', () => {
  training.push({ type: '', min: null });
  renderTraining();
  $('training-list').lastElementChild.querySelector('.tr-type').focus();
});

function stepDay(dir) { go(`#/dag/${shiftKey(current, dir)}`); }

/* Svep åt höger eller vänster för att byta dag i dagvyn och månad i kalendern */

// area tar emot svepet, moving är det som följer fingret. canNext säger om det går
// att gå framåt, step(dir) byter med -1 eller 1. Svep som börjar i skip räknas inte.
function attachSwipe({ area, moving, skip, canNext, step, preview }) {
  const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const GAP = 24;
  let sx = 0;
  let sy = 0;
  let dx = 0;
  let mode = null; // null, 'start', 'x' (sidled) eller 'y' (vanlig scroll)
  let side = null; // grannen som glider in bredvid medan man drar
  let sideDir = 0;
  let hist = [];
  let busy = false;

  const width = () => moving.getBoundingClientRect().width + GAP;
  const place = (el, x, ease) => {
    el.style.transition = ease || 'none';
    el.style.transform = x ? `translateX(${x}px)` : '';
  };
  // Lägger ett element bredvid det som flyttas, utanför skärmen åt dir
  function beside(el, dir, x) {
    const parent = moving.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    Object.assign(el.style, {
      position: 'absolute', top: `${moving.offsetTop}px`, left: `${moving.offsetLeft + dir * width()}px`,
      width: `${moving.offsetWidth}px`, pointerEvents: 'none', margin: '0',
    });
    el.setAttribute('aria-hidden', 'true');
    el.inert = true;
    moving.after(el);
    place(el, x);
    return el;
  }
  function dropSide() {
    if (side) side.remove();
    side = null;
    sideDir = 0;
  }

  area.addEventListener('pointerdown', (ev) => {
    if (busy || ev.pointerType !== 'touch' || (skip && ev.target.closest(skip))) return;
    sx = ev.clientX;
    sy = ev.clientY;
    dx = 0;
    hist = [];
    mode = 'start';
  });

  area.addEventListener('pointermove', (ev) => {
    if (!mode || ev.pointerType !== 'touch') return;
    const mx = ev.clientX - sx;
    const my = ev.clientY - sy;
    if (mode === 'start') {
      if (Math.abs(mx) < 12 && Math.abs(my) < 12) return;
      // Bara tydligt sidledes rörelser byter, och inte när man markerar text
      mode = Math.abs(mx) > Math.abs(my) * 1.5 && window.getSelection().isCollapsed ? 'x' : 'y';
    }
    if (mode !== 'x') return;
    dx = mx;
    hist.push([ev.timeStamp, mx]);
    if (hist.length > 6) hist.shift();
    const dir = dx < 0 ? 1 : -1;
    const blocked = dir > 0 && !canNext();
    // Grannen visas bredvid redan medan man drar, som när man bläddrar
    if (blocked || (side && sideDir !== dir)) dropSide();
    if (!blocked && !side && preview && !reduce()) {
      const el = preview(dir);
      if (el) {
        side = beside(el, dir, dx);
        sideDir = dir;
      }
    }
    // Sidan följer fingret, med motstånd när det inte finns något åt det hållet
    const x = blocked ? dx * 0.15 : dx;
    place(moving, x);
    if (side) place(side, x);
  });

  function end() {
    if (mode !== 'x') {
      mode = null;
      return;
    }
    mode = null;
    const dir = dx < 0 ? 1 : -1;
    const w = width();
    // Fart i px per ms de sista rörelserna, så att en snabb snärt räcker
    const [t0, x0] = hist[0] || [0, 0];
    const [t1, x1] = hist[hist.length - 1] || [0, 0];
    const v = t1 > t0 ? (x1 - x0) / (t1 - t0) : 0;
    const go = !(dir > 0 && !canNext()) && (Math.abs(dx) > w * 0.22 || -v * dir > 0.35);
    if (!go) {
      const back = 'transform .24s cubic-bezier(.2, .8, .2, 1)';
      place(moving, 0, back);
      if (side) {
        const s = side;
        place(s, 0, back);
        side = null;
        sideDir = 0;
        setTimeout(() => s.remove(), 250);
      }
      return;
    }
    if (reduce()) {
      dropSide();
      place(moving, 0);
      step(dir);
      return;
    }
    busy = true;
    const target = -dir * w;
    const dur = Math.round(Math.min(340, Math.max(170, Math.abs(target - dx) / Math.max(Math.abs(v), 1.3))));
    const ease = `transform ${dur}ms cubic-bezier(.25, .8, .3, 1)`;
    if (side) {
      // Grannen glider på plats, sedan byts innehållet medan allt står still
      place(moving, target, ease);
      place(side, target, ease);
      setTimeout(() => {
        step(dir);
        place(moving, 0);
        dropSide();
        busy = false;
      }, dur);
      return;
    }
    // Utan förhandsvisning: en kopia av det gamla glider ut medan det nya glider in bredvid
    const ghost = moving.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    beside(ghost, 0, dx);
    step(dir);
    place(moving, dx + dir * w);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      place(ghost, target, ease);
      place(moving, 0, ease);
      setTimeout(() => {
        ghost.remove();
        place(moving, 0);
        busy = false;
      }, dur);
    }));
  }

  area.addEventListener('pointerup', end);
  area.addEventListener('pointercancel', end);
}

attachSwipe({
  area: $('view-day'),
  moving: $('view-day'),
  skip: '.photos, .fmt, .date-pop, .people-pick, .mark-pick, .film-list, .training-list, .mood-slider',
  canNext: () => current < todayKey(),
  step: (dir) => stepDay(dir),
});

$('prev').addEventListener('click', () => go(`#/dag/${shiftKey(current, -1)}`));
$('next').addEventListener('click', () => go(`#/dag/${shiftKey(current, 1)}`));
$('to-today').addEventListener('click', () => go('#/dag'));
// Egen datumväljare: en liten månadskalender under datumet
let dpMonth = '';

function renderDatePop() {
  const [y, m] = dpMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const today = todayKey();
  const t = monthFmt.format(first);
  $('dp-title').textContent = t.charAt(0).toUpperCase() + t.slice(1);
  $('dp-next').disabled = dpMonth >= today.slice(0, 7);
  let html = '<span></span>'.repeat((first.getDay() + 6) % 7);
  for (let d = 1; d <= days; d++) {
    const k = `${dpMonth}-${pad(d)}`;
    const cls = [entries[k] ? 'has' : '', k === current ? 'sel' : '', k === today ? 'today' : ''].filter(Boolean).join(' ');
    html += `<button type="button" data-key="${k}"${cls ? ` class="${cls}"` : ''}${k > today ? ' disabled' : ''} aria-label="${fmtDate(k)}">${d}</button>`;
  }
  $('dp-grid').innerHTML = html;
}

function toggleDatePop(open) {
  $('date-pop').hidden = !open;
  $('date-btn').setAttribute('aria-expanded', String(open));
  if (!open) return;
  dpMonth = current.slice(0, 7);
  renderDatePop();
}

$('date-btn').addEventListener('click', () => toggleDatePop($('date-pop').hidden));
$('dp-prev').addEventListener('click', () => { dpMonth = shiftYm(dpMonth, -1); renderDatePop(); });
$('dp-next').addEventListener('click', () => { dpMonth = shiftYm(dpMonth, 1); renderDatePop(); });
$('dp-grid').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-key]');
  if (!b || b.disabled) return;
  toggleDatePop(false);
  go(`#/dag/${b.dataset.key}`);
});
document.addEventListener('pointerdown', (ev) => {
  if (!$('date-pop').hidden && !ev.target.closest('.date')) toggleDatePop(false);
});
// Esc stänger bara väljaren, inte dagen
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || $('date-pop').hidden) return;
  ev.stopImmediatePropagation();
  toggleDatePop(false);
  $('date-btn').focus();
});

/* Underhållning: filmer, serier, böcker, spel och föreställningar med titel, betyg, recension och omslag */

const canUploadCover = () => true;
const uploadCover = (blob) => photoStore.upload(blob);

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.7 5.6 6.1.8-4.5 4.2 1.2 6.1L12 16.5l-5.5 3 1.2-6.1-4.5-4.2 6.1-.8z"/></svg>';
// Underhållning: film, serie, bok, spel eller föreställning. En dag kan ha flera.
const KINDS = { film: 'Film', serie: 'Serie', bok: 'Bok', spel: 'Spel', forestallning: 'Föreställning' };
const ASK = { film: 'Vilken film?', serie: 'Vilken serie?', bok: 'Vilken bok?', spel: 'Vilket spel?', forestallning: 'Vilken föreställning?' };
const THE = { film: 'filmen', serie: 'serien', bok: 'boken', spel: 'spelet', forestallning: 'föreställningen' };
// Små ikoner för typen, samma som i valet av typ
const KIND_SVG = {
  film: '<path stroke-linejoin="round" d="M4 10h16v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 10L3.3 7.2 18.8 3.1l.8 2.9zM8.2 6l2.6 2.8M13.2 4.7l2.6 2.8"/>',
  serie: '<rect x="3" y="6.5" width="18" height="13" rx="2.2"/><path stroke-linejoin="round" d="M8.5 2.8 12 6.3l3.5-3.5"/>',
  bok: '<path stroke-linejoin="round" d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/>',
  spel: '<path stroke-linejoin="round" d="M7.5 7h9a4.5 4.5 0 0 1 4.4 3.6l.9 4.6a2.6 2.6 0 0 1-4.5 2.2L15.5 15.5h-7l-1.8 1.9a2.6 2.6 0 0 1-4.5-2.2l.9-4.6A4.5 4.5 0 0 1 7.5 7z"/><path d="M8 9.9v3.2M6.4 11.5h3.2"/><path d="M15.6 10.6h.01M17.3 12.4h.01" stroke-width="2.4"/>',
  forestallning: '<path stroke-linejoin="round" d="M4 6.5h16a1 1 0 0 1 1 1V10a2 2 0 0 0 0 4v2.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V14a2 2 0 0 0 0-4V7.5a1 1 0 0 1 1-1z"/><path d="M15 8.6v.01M15 12v.01M15 15.4v.01" stroke-width="2.3"/>',
};
const kindIcon = (k) => `<svg class="ki-s" viewBox="0 0 24 24" aria-hidden="true">${KIND_SVG[k] || KIND_SVG.film}</svg>`;
const EMPTY_FILM = { kind: 'film', title: '', rating: null, cover: null, review: '', scale: 10 };
let film = { ...EMPTY_FILM };   // det som är öppet i fönstret
let media = [];                 // allt för dagen som visas
let editIdx = -1;               // var i listan det öppna hör hemma, -1 när fönstret är stängt
let coverUploading = false;

// Filmer, serier och böcker som inte hör till någon dag. Varje titel har ett id,
// dagen den lades till och när den ändrades senast.
const SHELF_KEY = 'dagbok.hylla';
let shelf = {};
let shelfStamp = '';
let shelfId = null;     // titeln utan dag som är öppen i fönstret
let shelfTimer = null;
function cleanShelf(data) {
  const out = {};
  const items = data && typeof data === 'object' && data.items && typeof data.items === 'object' ? data.items : {};
  for (const [id, raw] of Object.entries(items)) {
    const f = /^[a-z0-9]{6,24}$/.test(id) ? cleanFilm(raw) : null;
    if (!f) continue;
    f.added = typeof raw.added === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.added) ? raw.added : todayKey();
    f.updated = typeof raw.updated === 'string' ? raw.updated : new Date().toISOString();
    out[id] = f;
  }
  return out;
}
try {
  const raw = JSON.parse(localStorage.getItem(SHELF_KEY) || '{}');
  shelf = cleanShelf(raw);
  shelfStamp = typeof raw.updated === 'string' ? raw.updated : '';
} catch {}
function persistShelf() {
  shelfStamp = new Date().toISOString();
  try { localStorage.setItem(SHELF_KEY, JSON.stringify({ items: shelf, updated: shelfStamp })); } catch {}
}

function cleanFilm(f) {
  if (!f || typeof f !== 'object') return null;
  // Körs när datan läses in, innan KINDS finns, så typerna står här
  const kind = ['film', 'serie', 'bok', 'spel', 'forestallning'].includes(f.kind) ? f.kind : 'film';
  const title = typeof f.title === 'string' ? f.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  // Betyget är 1 till 10. Det som fick betyg på den tidigare skalan 1 till 5 räknas om.
  let rating = Number.isInteger(f.rating) && f.rating >= 1 && f.rating <= 10 ? f.rating : null;
  if (rating && f.scale !== 10) rating = Math.min(10, rating * 2);
  const cover = typeof f.cover === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(f.cover) ? f.cover : null;
  const review = typeof f.review === 'string' ? f.review.trim().slice(0, 4000) : '';
  return title || rating || cover || review ? { kind, title, rating, cover, review, scale: 10 } : null;
}

// Äldre inlägg hade bara en film
function cleanMedia(e) {
  const list = Array.isArray(e.media) ? e.media : e.film ? [e.film] : [];
  return list.map(cleanFilm).filter(Boolean).slice(0, 20);
}

// Alla bilder som hör till ett inlägg: dagens bilder och omslagen
function entryAssets(e) {
  return [...e.photos, ...(e.media || []).map((m) => m.cover).filter(Boolean)];
}

// Dagens lista, med det som är öppet i fönstret
function currentMedia() {
  const list = media.slice();
  if (editIdx >= 0) {
    const c = cleanFilm(film);
    if (c) list[editIdx] = c;
    else list.splice(editIdx, 1);
  }
  return list.filter(Boolean);
}

// Betyget att visa, en stjärna och siffran
function starsHtml(rating) {
  return `<span class="stars" aria-label="Betyg ${rating} av 10"><span class="on">${STAR}</span>${rating}/10</span>`;
}

function renderFilmCover() {
  const box = $('film-cover');
  box.classList.toggle('has', !!film.cover);
  box.innerHTML = film.cover
    ? `<img src="${escapeHtml(photoUrl(film.cover))}" data-id="${escapeHtml(film.cover)}" alt="">`
    : `<span>${coverUploading ? 'Sparar' : 'Lägg till omslag'}</span>`;
  box.hidden = !film.cover && !canUploadCover();
  box.setAttribute('aria-label', film.cover ? 'Byt omslag' : 'Lägg till omslag');
}

function renderFilmRating() {
  $('rw-track').querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-selected', String(Number(b.dataset.r) === (film.rating || 0)));
  });
}


// Hjulet: siffran i mitten är betyget, längst till vänster är inget betyg
const RW_ITEM = () => $('rw-track').firstElementChild.offsetWidth;
function wheelTo(n, smooth) {
  $('rw-track').scrollTo({ left: n * RW_ITEM(), behavior: smooth ? 'smooth' : 'instant' });
}
let wheelTimer = 0;
function wheelSettled() {
  const n = Math.max(0, Math.min(10, Math.round($('rw-track').scrollLeft / RW_ITEM())));
  if ((film.rating || 0) === n) return;
  film.rating = n || null;
  renderFilmRating();
  syncFilmClear();
  buzz(5);
  filmChanged();
}

function syncFilmClear() {
  $('film-clear').hidden = !(film.title.trim() || film.rating || film.cover || film.review.trim());
}

function renderKind() {
  $('film-kind').querySelectorAll('[data-kind]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.kind === film.kind));
  });
  $('film-title').placeholder = ASK[film.kind];
  $('film-clear').textContent = `Ta bort ${THE[film.kind]}`;
}

// I dagen syns en rad för varje film, serie eller bok, och knappen för att lägga till
function renderMediaList() {
  $('film-list').innerHTML = currentMedia().map((f, i) => `<button type="button" class="film-summary" data-i="${i}"
    aria-label="${KINDS[f.kind]}: ${escapeHtml(f.title || 'utan titel')}${f.rating ? `, betyg ${f.rating} av 10` : ''}. Ändra">
    ${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : ''}
    <span class="fs-text"><span class="fs-kind">${kindIcon(f.kind)}${KINDS[f.kind]}</span><span class="fs-title">${escapeHtml(f.title || 'Utan titel')}</span>${
      f.rating ? starsHtml(f.rating) : ''}</span></button>`).join('');
}

function setDayMedia(list) {
  media = list.slice();
  editIdx = -1;
  renderMediaList();
}

function setFilmForm(f) {
  film = f ? { ...EMPTY_FILM, ...f } : { ...EMPTY_FILM };
  $('film-title').value = film.title;
  $('film-review').value = film.review;
  renderKind();
  renderFilmCover();
  renderFilmRating();
  syncFilmClear();
}

// Fyll i i ett eget fönster. Allt sparas medan man ändrar, Klar stänger bara.
const filmDialog = $('film-dialog');
function openFilm(i) {
  shelfId = null;
  editIdx = i;
  setFilmForm(i < media.length ? media[i] : null);
  if (filmDialog.showModal) filmDialog.showModal();
  else filmDialog.setAttribute('open', '');
  // Hjulet står på betyget när fönstret öppnas
  wheelTo(film.rating || 0, false);
}
function closeFilm() {
  if (filmDialog.close) filmDialog.close();
  else filmDialog.removeAttribute('open');
}
$('film-add').addEventListener('click', () => openFilm(media.length));
$('film-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-i]');
  if (b) openFilmView(current, Number(b.dataset.i), currentMedia()[Number(b.dataset.i)]);
});
$('film-kind').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-kind]');
  if (!b) return;
  film.kind = b.dataset.kind;
  renderKind();
  filmChanged();
  if (document.activeElement === $('film-title')) lookupSoon();
});
$('film-done').addEventListener('click', closeFilm);
$('film-close').addEventListener('click', closeFilm);
filmDialog.addEventListener('close', () => {
  if (shelfId) {
    saveShelfItem();
    shelfId = null;
    renderMediaAll();
    if ($('search').value) renderList();
    return;
  }
  media = currentMedia();
  editIdx = -1;
  flushSave();
  renderMediaList();
});
filmDialog.addEventListener('click', (ev) => { if (ev.target === filmDialog) closeFilm(); });

$('rw-track').innerHTML = [...Array(11)].map((_, i) =>
  `<button type="button" role="option" data-r="${i}" aria-label="${i ? `${i} av 10` : 'Inget betyg'}">${i || '–'}</button>`).join('');
$('rw-track').addEventListener('scroll', () => {
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(wheelSettled, 120);
}, { passive: true });
// Ett tryck på en siffra rullar dit
$('rw-track').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-r]');
  if (b) wheelTo(Number(b.dataset.r), true);
});
$('rw-track').addEventListener('keydown', (ev) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  wheelTo(Math.max(0, Math.min(10, (film.rating || 0) + step)), true);
});
$('film-review').addEventListener('input', (ev) => {
  film.review = ev.target.value;
  syncFilmClear();
  filmChanged();
});
$('film-title').addEventListener('input', (ev) => {
  film.title = ev.target.value;
  syncFilmClear();
  filmChanged();
  lookupSoon();
});
$('film-title').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    ev.target.blur();
  }
});
$('film-cover').addEventListener('click', () => {
  if (canUploadCover() && !coverUploading) $('film-file').click();
});
$('film-file').addEventListener('change', (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (file) saveCover(file);
});
// Sök omslag och titel medan man skriver
// All underhållning söks i Wikipedia, utan konto eller nyckel
// Beskrivningen ska säga att artikeln är rätt sorts verk, inte en person eller ett ämne
const PEOPLE = /skådespelare|skådespelerska|actor|actress|regissör|director|producent|producer|manusförfatt|screenwriter|fotograf|kompositör|composer|musiker|singer|sångare|född|born|lista över|list of|filmografi|filmography|bibliografi|bibliography|bolag|company|studio|festival|utmärkelse|award/i;
const WIKI_KIND = {
  film: { sv: 'film', en: 'film', match: /(^|[^\p{L}])\p{L}*film(?!\p{L})/iu, title: /\((\d{4} )?film/i, not: PEOPLE },
  serie: { sv: 'tv-serie', en: 'TV series', match: /(tv-serie|tv-?serie|miniserie|dramaserie|komediserie|television series|tv series|miniseries|sitcom|web series|animated series)(?!\p{L})/iu, title: /\((tv-serie|tv series|miniseries)/i, not: PEOPLE },
  bok: { sv: 'roman', en: 'novel', match: /(^|[^\p{L}])\p{L}*(roman|bok|novell|diktsamling|novel|novella|book|memoir|biografi|biography|manga)(?!\p{L})/iu, title: /\((roman|bok|novel|book)/i, not: /född|born|lista över|list of|bibliografi|bibliography|förlag|publisher|serie av|series of|film|tv-serie/i },
  spel: { sv: 'spel', en: 'video game', match: /(^|[^\p{L}])\p{L}*(spel|game)(?!\p{L})/iu, title: /\((datorspel|tv-spel|spel|video game|game)/i, not: /spelare|player|skådespel|utvecklare|developer|född|born|lista över|list of|bolag|company|studio|konsol|console|motor|engine/i },
  forestallning: { sv: '', en: '', match: /(^|[^\p{L}])\p{L}*(pjäs|skådespel|musikal|opera|operett|balett|revy|show|föreställning|konsertturné|turné|play|musical|ballet|revue|stand-up|tour)(?!\p{L})/iu, title: /\((pjäs|musikal|opera|play|musical|show)/i, not: /född|born|skådespelare|actor|actress|sångare|singer|lista över|list of|tv-serie|television series|film|programledare|presenter/i },
};
const wikiIsKind = (p, k) => !k.not.test(`${p.description || ''} ${p.title}`) && (k.match.test(p.description || '') || k.title.test(p.title));
// Tal skrivs som siffror när titlar jämförs, så att "part 2" hittar "Part Two" och "del två"
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ett: 1, en: 1, två: 2, tre: 3, fyra: 4, fem: 5, sex: 6, sju: 7, åtta: 8, nio: 9, tio: 10, ii: 2, iii: 3, iv: 4 };
const wikiTokens = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).map((w) => String(NUM_WORDS[w] || w));
const EN_NUM = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const SV_NUM = ['', 'ett', 'två', 'tre', 'fyra', 'fem', 'sex', 'sju', 'åtta', 'nio', 'tio'];
async function wikiQuery(lang, gen) {
  const url = `https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({
    action: 'query', format: 'json', origin: '*', ...gen,
    prop: 'pageimages|description', piprop: 'thumbnail', pithumbsize: '500', pilicense: 'any',
  })}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return Object.values(((await r.json()).query || {}).pages || {}).sort((a, b) => a.index - b.index);
}
// Svenska och engelska Wikipedia samtidigt, med vanlig sökning och sökning på titelns början.
// Siffror prövas också utskrivna. Träffarna sorteras efter hur många av orden som finns i titeln.
async function wikiSearch(q, kind) {
  const k = WIKI_KIND[kind];
  const spelled = (words) => q.replace(/\b([1-9]|10)\b/g, (d) => words[Number(d)]);
  const jobs = [];
  for (const lang of ['sv', 'en']) {
    const variants = [...new Set([q, spelled(lang === 'en' ? EN_NUM : SV_NUM)])];
    for (const v of variants) jobs.push(wikiQuery(lang, { generator: 'search', gsrsearch: `${v} ${k[lang]}`.trim(), gsrlimit: '10' }));
    jobs.push(wikiQuery(lang, { generator: 'prefixsearch', gpssearch: q, gpslimit: '10' }));
  }
  const lists = await Promise.all(jobs.map((j) => j.catch(() => [])));
  const want = wikiTokens(q);
  const seen = new Set();
  const hits = [];
  lists.flat().forEach((p, order) => {
    if (!p.thumbnail || !wikiIsKind(p, k) || seen.has(p.thumbnail.source)) return;
    const title = p.title.replace(/\s*\([^)]*\)\s*$/, '');
    const yr = ((p.description || '').match(/\b(19|20)\d\d\b/) || p.title.match(/\b(19|20)\d\d\b/) || [''])[0];
    // Samma film från svenska och engelska Wikipedia visas en gång
    const same = `${wikiTokens(title).join(' ')}|${yr}`;
    if (seen.has(same)) return;
    seen.add(p.thumbnail.source);
    seen.add(same);
    const have = new Set(wikiTokens(title));
    const score = want.filter((w) => have.has(w)).length - (have.size > want.length ? 0.1 * (have.size - want.length) : 0);
    hits.push({
      order, score, title,
      year: ((p.description || '').match(/\b(19|20)\d\d\b/) || p.title.match(/\b(19|20)\d\d\b/) || [''])[0],
      extra: '',
      thumb: p.thumbnail.source,
      big: p.thumbnail.source,
    });
  });
  return hits.sort((a, b) => b.score - a.score || a.order - b.order);
}
let lookupTimer = 0;
let lookupSeq = 0;
let lookupHits = [];
function lookupHide() {
  lookupHits = [];
  $('lookup').hidden = true;
  $('lookup').innerHTML = '';
}
async function lookupRun(q, kind) {
  const seq = ++lookupSeq;
  let hits;
  try {
    hits = await wikiSearch(q, kind);
  } catch {
    return;
  }
  if (seq !== lookupSeq || film.kind !== kind) return;
  showHits(hits);
}
function showHits(hits) {
  lookupHits = hits.slice(0, 5);
  if (!lookupHits.length) {
    lookupHide();
    return;
  }
  $('lookup').innerHTML = lookupHits.map((h, i) => `<button type="button" role="option" data-hit="${i}">
    <img src="${escapeHtml(h.thumb)}" alt="" loading="lazy"><span class="lk-text"><span class="lk-title">${escapeHtml(h.title)}</span>
    <span class="lk-meta">${escapeHtml([h.year, h.extra].filter(Boolean).join(', '))}</span></span></button>`).join('');
  $('lookup').hidden = false;
}
function lookupSoon() {
  clearTimeout(lookupTimer);
  const q = $('film-title').value.trim();
  if (q.length < 2 || !WIKI_KIND[film.kind] || !navigator.onLine) {
    lookupSeq++;
    lookupHide();
    return;
  }
  lookupTimer = setTimeout(() => lookupRun(q, film.kind), 350);
}
// Sparar en bild som omslag, från filväljaren eller från en träff
async function saveCover(blob) {
  const key = shelfId || current;
  coverUploading = true;
  renderFilmCover();
  try {
    const res = await uploadCover(await shrink(blob));
    if (key === (shelfId || current)) {
      const old = film.cover;
      film.cover = res.id;
      if (old) removeAsset(old);
      filmChanged();
    } else {
      removeAsset(res.id);
    }
  } catch {
    $('photo-msg').textContent = 'Omslaget kunde inte sparas.';
  }
  coverUploading = false;
  renderFilmCover();
  syncFilmClear();
}
$('lookup').addEventListener('pointerdown', (ev) => ev.preventDefault());
$('lookup').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-hit]');
  const h = b && lookupHits[Number(b.dataset.hit)];
  if (!h) return;
  lookupSeq++;
  lookupHide();
  film.title = h.title;
  $('film-title').value = h.title;
  syncFilmClear();
  filmChanged();
  buzz(6);
  try {
    const r = await fetch(h.big);
    if (!r.ok) throw new Error();
    await saveCover(await r.blob());
  } catch {
    coverUploading = false;
    renderFilmCover();
  }
});
$('film-title').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('film-title')) lookupHide(); }, 150));
filmDialog.addEventListener('close', lookupHide);
$('film-clear').addEventListener('click', () => {
  if (film.cover) removeAsset(film.cover);
  film = { ...EMPTY_FILM, kind: film.kind };
  filmChanged();
  closeFilm();
});


// Ändringar i fönstret sparas i dagen, eller bland titlarna utan dag
function filmChanged() {
  if (!shelfId) {
    scheduleSave();
    return;
  }
  clearTimeout(shelfTimer);
  shelfTimer = setTimeout(saveShelfItem, 400);
}
function saveShelfItem() {
  clearTimeout(shelfTimer);
  shelfTimer = null;
  if (!shelfId) return;
  const c = cleanFilm(film);
  const old = shelf[shelfId];
  if (c) shelf[shelfId] = { ...c, added: old ? old.added : todayKey(), updated: new Date().toISOString() };
  else if (old) delete shelf[shelfId];
  else return;
  persistShelf();
}
// Utan id läggs en ny titel till
function openShelfFilm(id, kind) {
  shelfId = id || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  editIdx = -1;
  setFilmForm(shelf[shelfId] || { kind });
  if (filmDialog.showModal) filmDialog.showModal();
  else filmDialog.setAttribute('open', '');
  wheelTo(film.rating || 0, false);
}
// En rad i listan öppnar titeln för läsning, från en dag eller utan dag
function openMediaRow(b) {
  if (b.dataset.shelf) openFilmView(null, -1, shelf[b.dataset.shelf], b.dataset.shelf);
  else openFilmView(b.dataset.key, Number(b.dataset.i));
}

/* Personer som taggas i dagen, separat från texten */

function cleanName(s) {
  return String(s).replace(/\s+/g, ' ').trim().slice(0, 40);
}
/* Träning: vad man gjorde och hur länge. Fylls i i dagsvyn och visas bara i läsläget. */
function cleanTraining(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const type = t && typeof t.type === 'string' ? t.type.trim().slice(0, 40) : '';
    if (!type) continue;
    const min = Math.round(Number(t.min));
    out.push({ type, min: min >= 1 && min <= 1440 ? min : null });
  }
  return out.slice(0, 10);
}
const TRAINING_KINDS = ['Promenad', 'Löpning', 'Gym', 'Cykling', 'Simning', 'Yoga', 'Fotboll', 'Padel', 'Dans', 'Skidor'];

function cleanPeople(list) {
  const out = [];
  for (const n of Array.isArray(list) ? list : []) {
    const c = cleanName(n);
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out.slice(0, 30);
}
// Sara, Erik och Anna
function joinNames(list) {
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} och ${list[list.length - 1]}` : list[0] || '';
}

// Alla namn i dagboken, de vanligaste först
function knownPeople() {
  const count = {};
  for (const e of Object.values(entries)) {
    for (const n of e.people || []) count[n] = (count[n] || 0) + 1;
  }
  return Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b, 'sv'));
}

const PERSON_SVG = '<svg class="mk-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M15.5 14.2c2.3.1 4.1 1.6 4.8 4.3"/></svg>';
const CHECK_SVG = '<svg class="pp-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// Fältet visar vilka som är taggade. Menyn under listar alla namn i dagboken.
function renderPeople() {
  $('people-list').innerHTML = people.length
    ? `${PERSON_SVG}<span>${escapeHtml(joinNames(people))}</span>`
    : '<span class="mark-empty">Ingen taggad</span>';
  if (!$('people-menu').hidden) renderPeopleSuggest();
}

// Taggade först, sedan de vanligaste. Det man skriver filtrerar listan.
function renderPeopleSuggest() {
  const q = $('people-input').value.trim();
  const ql = q.toLowerCase();
  const has = (n) => people.some((p) => p.toLowerCase() === n.toLowerCase());
  const names = [...people, ...knownPeople().filter((n) => !has(n))]
    .filter((n) => !ql || n.toLowerCase().split(/\s+/).some((w) => w.startsWith(ql)) || n.toLowerCase().startsWith(ql));
  const exact = names.some((n) => n.toLowerCase() === ql);
  let html = names.map((n) => `<button type="button" class="pill" role="checkbox" aria-checked="${has(n)}" data-name="${escapeHtml(n)}">${escapeHtml(n)}${CHECK_SVG}</button>`).join('');
  if (q && !exact) html += `<button type="button" class="pill pp-add" data-add="${escapeHtml(q)}"><svg class="mk-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>Lägg till ${escapeHtml(cleanName(q) || q)}</button>`;
  if (!html) html = '<p class="pp-empty">Skriv ett namn för att lägga till.</p>';
  $('people-suggest').innerHTML = html;
}

function addPerson(raw) {
  const name = cleanName(raw);
  $('people-input').value = '';
  if (name && !people.some((p) => p.toLowerCase() === name.toLowerCase())) {
    // Samma stavning som tidigare om namnet redan finns i dagboken
    people.push(knownPeople().find((n) => n.toLowerCase() === name.toLowerCase()) || name);
    renderPeople();
    scheduleSave();
  }
  renderPeopleSuggest();
}

function togglePerson(name) {
  const i = people.findIndex((p) => p.toLowerCase() === name.toLowerCase());
  if (i < 0) {
    addPerson(name);
    return;
  }
  people.splice(i, 1);
  renderPeople();
  scheduleSave();
  renderPeopleSuggest();
}

function peopleMenu(open) {
  $('people-menu').hidden = !open;
  $('people-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    $('people-input').value = '';
    renderPeopleSuggest();
    $('people-menu').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else if ($('people-input').value.trim()) {
    addPerson($('people-input').value);
  }
}
$('people-btn').addEventListener('click', () => peopleMenu($('people-menu').hidden));
document.addEventListener('click', (ev) => {
  // Listan ritas om vid varje val, så det tryckta kan redan vara borta ur sidan
  if (!$('people-menu').hidden && !ev.composedPath().includes($('people-pick'))) peopleMenu(false);
});
$('people-pick').addEventListener('keydown', (ev) => {
  if ($('people-menu').hidden) return;
  if (ev.key === 'Escape') {
    ev.stopPropagation();
    $('people-input').value = '';
    peopleMenu(false);
    $('people-btn').focus();
  }
});
$('people-input').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  // Enter väljer det enda namnet som passar, annars läggs det skrivna till
  const q = ev.target.value.trim();
  const rows = [...$('people-suggest').querySelectorAll('[data-name]')];
  if (q && rows.length === 1 && !$('people-suggest').querySelector('[data-add]')) togglePerson(rows[0].dataset.name);
  else if (q) addPerson(q);
});
$('people-input').addEventListener('input', (ev) => {
  // Komma lägger till namnet, som Enter
  const parts = ev.target.value.split(',');
  if (parts.length > 1) {
    parts.slice(0, -1).forEach(addPerson);
    ev.target.value = parts[parts.length - 1].trimStart();
  }
  renderPeopleSuggest();
});
$('people-suggest').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-name], [data-add]');
  if (!b) return;
  if (b.dataset.add) addPerson(b.dataset.add);
  else togglePerson(b.dataset.name);
  buzz(6);
});
renderPeople();

/* Kort meddelande längst ner, med en knapp för att ångra */
let toastTimer = 0;
let toastDone = null;
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  const done = toastDone;
  toastDone = null;
  if (done) done();
}
function showToast(text, action, onAction, onDone) {
  hideToast();
  $('toast-text').textContent = text;
  $('toast-action').textContent = action;
  $('toast-action').onclick = () => {
    toastDone = null;
    hideToast();
    onAction();
  };
  toastDone = onDone || null;
  $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, 6000);
}

// Lätt vibration där telefonen stöder det. Safari gör det inte.
function buzz(ms = 10) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch {}
}

/* Daglig påminnelse som en återkommande händelse i telefonens kalender */
const REMIND_KEY = 'dagbok.paminnelse';
let remindAt = '21:00';
try { remindAt = localStorage.getItem(REMIND_KEY) || '21:00'; } catch {}

// Tider varje halvtimme mellan 06:00 och 23:30
const REMIND_TIMES = [...Array(36)].map((_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
if (!REMIND_TIMES.includes(remindAt)) remindAt = '21:00';

function syncRemind() {
  const i = REMIND_TIMES.indexOf(remindAt);
  $('remind-label').textContent = remindAt;
  $('remind-earlier').disabled = i === 0;
  $('remind-later').disabled = i === REMIND_TIMES.length - 1;
}
function stepRemind(n) {
  const i = Math.min(REMIND_TIMES.length - 1, Math.max(0, REMIND_TIMES.indexOf(remindAt) + n));
  remindAt = REMIND_TIMES[i];
  try { localStorage.setItem(REMIND_KEY, remindAt); } catch {}
  syncRemind();
}
$('remind-earlier').addEventListener('click', () => stepRemind(-1));
$('remind-later').addEventListener('click', () => stepRemind(1));

function reminderIcs(url) {
  const now = new Date();
  const [h, m] = remindAt.split(':').map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (start <= now) start.setDate(start.getDate() + 1);
  const p2 = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}T${p2(d.getHours())}${p2(d.getMinutes())}00`;
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Daysake//Daysake//SV', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', `UID:daysake-paminnelse-${stamp}@daysake`, `DTSTAMP:${stamp}`,
    `DTSTART:${local(start)}`, 'DURATION:PT5M', 'RRULE:FREQ=DAILY', 'SUMMARY:Skriv i Daysake',
    ...(url ? [`URL:${url}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Skriv i Daysake', 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
syncRemind();

$('delete').addEventListener('click', () => {
  const key = current;
  const entry = entries[key];
  if (!entry) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  delete entries[key];
  persist();
  showDay(key);
  buzz(15);
  // Bilderna tas bort först när det inte längre går att ångra
  showToast(`${cap(dayPartFmt.format(parseKey(key)))} är borttagen.`, 'Ångra', () => {
    if (entries[key]) return;
    entries[key] = entry;
    persist();
    if (current === key) showDay(key);
    buzz(10);
  }, () => entryAssets(entry).forEach(removeAsset));
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});
window.addEventListener('pagehide', flushSave);

/* Bilder, sparade i webbläsarens databas på den här enheten */

const photoUrls = {};
// Genomskinlig bild tills bilden har lästs in från databasen
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const photoUrl = (id) => photoUrls[id] || BLANK;

let photoDb = null;
function openPhotoDb() {
  if (!photoDb) {
    photoDb = new Promise((resolve, reject) => {
      const req = indexedDB.open('dagbok-bilder', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('bilder');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return photoDb;
}

async function photoTx(mode, fn) {
  const db = await openPhotoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bilder', mode);
    const req = fn(tx.objectStore('bilder'));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const photoStore = {
  async upload(blob) {
    const id = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((b) => b.toString(16).padStart(2, '0')).join('');
    await photoTx('readwrite', (st) => st.put(blob, id));
    photoUrls[id] = URL.createObjectURL(blob);
    return { id, url: photoUrls[id] };
  },
  delete(id) {
    if (photoUrls[id]) URL.revokeObjectURL(photoUrls[id]);
    delete photoUrls[id];
    return photoTx('readwrite', (st) => st.delete(id));
  },
  get: (id) => photoTx('readonly', (st) => st.get(id)),
};

// Läser in alla bilder en gång och fyller i de bilder som redan visas
async function loadPhotos() {
  const db = await openPhotoDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('bilder');
    const req = tx.objectStore('bilder').openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      if (!photoUrls[c.key]) photoUrls[c.key] = URL.createObjectURL(c.value);
      c.continue();
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  document.querySelectorAll('img[data-id]').forEach((img) => { img.src = photoUrl(img.dataset.id); });
}

function thumbs(list, cls) {
  if (!list || !list.length) return '';
  return `<div class="${cls}">${list.map((id) =>
    `<button type="button" data-photo="${escapeHtml(id)}" aria-label="Visa bild">
      <img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="" loading="lazy"></button>`).join('')}</div>`;
}

let uploading = 0;

function renderPhotos() {
  const box = $('photos');
  box.innerHTML = photos.map((id) =>
    `<button type="button" data-photo="${escapeHtml(id)}" aria-label="Visa bild">
      <img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt=""></button>`).join('') +
    '<div class="uploading">Sparar</div>'.repeat(uploading);
}

// Förminskar stora foton innan de laddas upp, så att de går snabbt att visa
async function shrink(file) {
  const MAX = 2048;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    if (scale === 1 && /^image\/(jpeg|png|webp|gif)$/.test(file.type) && file.size < 3e6) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
    return blob || file;
  } catch {
    return file;
  }
}

async function addPhotos(files) {
  if (!files.length) return;
  const key = current;
  $('photo-msg').textContent = '';
  uploading += files.length;
  renderPhotos();
  for (const file of files) {
    try {
      const blob = await shrink(file);
      const res = await photoStore.upload(blob);
      if (key === current) {
        photos.push(res.id);
      } else {
        // Användaren har bytt dag under uppladdningen
        const e = entries[key];
        if (e) {
          e.photos.push(res.id);
          e.updated = new Date().toISOString();
          persist();
        }
      }
    } catch (err) {
      $('photo-msg').textContent = err && err.name === 'QuotaExceededError'
        ? 'Det finns inte plats för fler bilder på enheten. Ta bort några och försök igen.'
        : 'Bilden kunde inte sparas.';
    }
    uploading--;
    if (key === current) {
      renderPhotos();
      scheduleSave();
    }
  }
}

function removeAsset(id) {
  photoStore.delete(id).catch(() => {});
}

$('add-photo').addEventListener('click', () => $('photo-file').click());
$('photo-file').addEventListener('change', (ev) => {
  const files = [...ev.target.files];
  ev.target.value = '';
  addPhotos(files);
});

const viewer = $('photo-viewer');
let viewing = null;

function openPhoto(id, editable) {
  viewing = id;
  $('viewer-img').src = photoUrl(id);
  $('photo-delete').hidden = !editable;
  $('photo-confirm').hidden = true;
  if (viewer.showModal) viewer.showModal();
  else viewer.setAttribute('open', '');
}

function closePhoto() {
  if (viewer.close) viewer.close();
  else viewer.removeAttribute('open');
}

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-photo]');
  if (!btn) return;
  // I flödet och läsläget öppnas dagens alla bilder som ett bildspel. +N börjar på den första dolda.
  const day = !btn.closest('#photos') && btn.closest('.post[data-key], .reader-pane[data-key]');
  const e = day && entries[day.dataset.key];
  const at = e && e.photos && e.photos.length ? [...btn.parentNode.querySelectorAll('[data-photo]')].indexOf(btn) : -1;
  if (at >= 0) openGallery(day.dataset.key, btn.querySelector('.extra') ? at + 1 : at);
  else openPhoto(btn.dataset.photo, !!btn.closest('#photos'));
});
$('viewer-close').addEventListener('click', closePhoto);
viewer.addEventListener('click', (ev) => { if (ev.target === viewer) closePhoto(); });
$('photo-delete').addEventListener('click', () => {
  $('photo-delete').hidden = true;
  $('photo-confirm').hidden = false;
});
$('photo-delete-no').addEventListener('click', () => {
  $('photo-confirm').hidden = true;
  $('photo-delete').hidden = false;
});
$('photo-delete-yes').addEventListener('click', () => {
  photos = photos.filter((id) => id !== viewing);
  removeAsset(viewing);
  renderPhotos();
  scheduleSave();
  closePhoto();
});

/* Bildspelet: alla bilder från en dag i helskärm. Man sveper eller använder pilarna,
   trycker på en miniatyr för att hoppa dit och drar nedåt för att stänga. */
const gallery = $('gallery');
let gList = [];
let gIndex = 0;

function openGallery(key, start) {
  const e = entries[key];
  if (!e || !e.photos || !e.photos.length) return;
  gList = e.photos.slice();
  gIndex = Math.max(0, Math.min(start, gList.length - 1));
  const many = gList.length > 1;
  $('g-date').textContent = `${WEEKDAY_CAP[parseKey(key).getDay()]} ${shortDate(key)}`;
  $('g-track').innerHTML = gList.map((id, i) =>
    `<figure class="g-slide"><img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="Bild ${i + 1} av ${gList.length}" draggable="false"${Math.abs(i - gIndex) > 1 ? ' loading="lazy"' : ''}></figure>`).join('');
  $('g-strip').innerHTML = many ? gList.map((id, i) =>
    `<button type="button" class="g-thumb" data-i="${i}" aria-label="Bild ${i + 1}"><img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="" loading="lazy" draggable="false"></button>`).join('') : '';
  gallery.classList.toggle('single', !many);
  if (gallery.showModal) gallery.showModal();
  else gallery.setAttribute('open', '');
  gallery.classList.remove('closing');
  gallery.style.removeProperty('--drag');
  const track = $('g-track');
  track.scrollLeft = gIndex * track.clientWidth;
  syncGallery(true);
}

function closeGallery() {
  if (!gallery.open) return;
  const done = () => {
    gallery.classList.remove('closing');
    gallery.style.removeProperty('--drag');
    if (gallery.close) gallery.close();
    else gallery.removeAttribute('open');
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return done();
  gallery.classList.add('closing');
  setTimeout(done, 180);
}

function syncGallery(instant) {
  $('g-count').textContent = gList.length > 1 ? `${gIndex + 1} av ${gList.length}` : '';
  $('g-prev').disabled = gIndex === 0;
  $('g-next').disabled = gIndex === gList.length - 1;
  $('g-strip').querySelectorAll('.g-thumb').forEach((t, i) => {
    const on = i === gIndex;
    t.classList.toggle('on', on);
    if (on) t.setAttribute('aria-current', 'true');
    else t.removeAttribute('aria-current');
  });
  const cur = $('g-strip').children[gIndex];
  if (cur) cur.scrollIntoView({ inline: 'center', block: 'nearest', behavior: instant ? 'auto' : 'smooth' });
}

function goGallery(i) {
  if (i < 0 || i >= gList.length) return;
  const track = $('g-track');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  track.scrollTo({ left: i * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  gIndex = i;
  syncGallery();
}

let gFrame = 0;
$('g-track').addEventListener('scroll', () => {
  cancelAnimationFrame(gFrame);
  gFrame = requestAnimationFrame(() => {
    const track = $('g-track');
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    if (i !== gIndex && i >= 0 && i < gList.length) {
      gIndex = i;
      syncGallery();
    }
  });
});
$('g-prev').addEventListener('click', () => goGallery(gIndex - 1));
$('g-next').addEventListener('click', () => goGallery(gIndex + 1));
$('g-close').addEventListener('click', closeGallery);
$('g-strip').addEventListener('click', (ev) => {
  const t = ev.target.closest('.g-thumb');
  if (t) goGallery(Number(t.dataset.i));
});
gallery.addEventListener('cancel', (ev) => { ev.preventDefault(); closeGallery(); });
gallery.addEventListener('keydown', (ev) => {
  if (ev.key === 'ArrowLeft') { ev.preventDefault(); goGallery(gIndex - 1); }
  if (ev.key === 'ArrowRight') { ev.preventDefault(); goGallery(gIndex + 1); }
});
// Ett tryck bredvid bilden stänger
$('g-track').addEventListener('click', (ev) => { if (ev.target.classList.contains('g-slide')) closeGallery(); });
window.addEventListener('resize', () => {
  if (!gallery.open) return;
  const track = $('g-track');
  track.scrollLeft = gIndex * track.clientWidth;
});

// Dra bilden nedåt för att stänga
(() => {
  const track = $('g-track');
  let sx = 0;
  let sy = 0;
  let mode = null;
  let dy = 0;
  track.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 1) { mode = null; return; }
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
    dy = 0;
    mode = 'start';
  }, { passive: true });
  track.addEventListener('touchmove', (ev) => {
    if (!mode || mode === 'none') return;
    const mx = ev.touches[0].clientX - sx;
    const my = ev.touches[0].clientY - sy;
    if (mode === 'start') {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      mode = my > 0 && my > Math.abs(mx) * 1.3 ? 'drag' : 'none';
      if (mode !== 'drag') return;
      gallery.classList.add('dragging');
    }
    ev.preventDefault();
    dy = Math.max(0, my);
    gallery.style.setProperty('--drag', `${dy}px`);
  }, { passive: false });
  const end = () => {
    if (mode === 'drag') {
      gallery.classList.remove('dragging');
      if (dy > 110) closeGallery();
      else gallery.style.removeProperty('--drag');
    }
    mode = null;
  };
  track.addEventListener('touchend', end);
  track.addEventListener('touchcancel', end);
})();

/* Den här dagen tidigare år */

// Inlägg från samma datum tidigare år, det senaste först
function renderMemories(key) {
  const md = key.slice(4);
  const year = Number(key.slice(0, 4));
  const keys = settings.memories
    ? Object.keys(entries).filter((k) => k.slice(4) === md && k < key).sort().reverse()
    : [];
  $('memories').hidden = !keys.length;
  $('memory-list').innerHTML = keys.map((k) => {
    const e = entries[k];
    const n = year - Number(k.slice(0, 4));
    // Rader slås ihop till ett utdrag, med punkt efter rubriker och listpunkter
    const text = Paper.mdToText(e.text).split('\n').map((l) => l.trim()).filter(Boolean)
      .map((l) => (/[.!?:…]$/.test(l) ? l : l + '.')).join(' ');
    const dot = e.mood ? `<span class="dot" style="--m: var(--m${e.mood})"></span>` : '';
    const pics = e.photos.slice(0, 4).map((id) =>
      `<img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="" loading="lazy">`).join('');
    return `<button type="button" class="memory" data-key="${k}">
      <span class="ago">${dot}För ${n} år sedan</span>
      <span class="on">${shortDate(k)}${e.weather ? `, ${escapeHtml(fmtWeather(e.weather))}` : ''}</span>
      ${text ? `<span class="excerpt">${escapeHtml(text)}</span>` : ''}
      ${pics ? `<span class="mthumbs">${pics}</span>` : ''}
    </button>`;
  }).join('');
}

$('memory-list').addEventListener('click', (ev) => {
  const m = ev.target.closest('.memory');
  if (m) openReader(m.dataset.key);
});

/* Flöde */

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* Flöde: varje dag som ett inlägg med datum, väder, text och stora bilder */


// Bildens form styr hur stor del av raden den får, så att raderna fylls jämnt
document.addEventListener('load', (ev) => {
  const img = ev.target;
  if (img.tagName !== 'IMG' || !img.naturalHeight || !img.closest('.post .media')) return;
  img.parentElement.style.setProperty('--r', (img.naturalWidth / img.naturalHeight).toFixed(3));
}, true);
function postMedia(list) {
  if (!list || !list.length) return '';
  const shown = list.slice(0, 4);
  const extra = list.length - shown.length;
  const one = (id, i) => `<button type="button" data-photo="${escapeHtml(id)}" aria-label="Visa bild">
      <img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="" loading="lazy">${
      i === 3 && extra > 0 ? `<span class="extra">+${extra}</span>` : ''}</button>`;
  // Fyra bilder ligger två och två, med resten som +antal på den nere till höger
  // Tre bilder: två uppe och en nere
  if (shown.length === 3) {
    return `<div class="media n4 n3x"><div class="mrow">${one(shown[0], 0)}${one(shown[1], 1)}</div><div class="mrow">${one(shown[2], 2)}</div></div>`;
  }
  if (shown.length === 4) {
    return `<div class="media n4"><div class="mrow">${one(shown[0], 0)}${one(shown[1], 1)}</div><div class="mrow">${one(shown[2], 2)}${one(shown[3], 3)}</div></div>`;
  }
  return `<div class="media n${shown.length}">${shown.map(one).join('')}</div>`;
}

// Ett ansikte för varje steg på skalan, från ledset vid 1 till glatt vid 10
const EYES = '<path d="M9.2 10h.01M14.8 10h.01" stroke-width="2.4"/>';
const MOOD_FACES = [
  // 1: gråter, med ledsna ögonbryn och en tår
  '<path d="M7.4 9.3l2.8-1.2M16.6 9.3l-2.8-1.2"/><path d="M9.2 11h.01M14.8 11h.01" stroke-width="2.4"/><path d="M8.6 17.3Q12 13.4 15.4 17.3"/><path d="M8.4 12.9q-1 1.5-1 2.1a1 1 0 0 0 2 0q0-.6-1-2.1z" stroke-width="1.3"/>',
  // 2: mycket ledsen, med ledsna ögonbryn
  '<path d="M7.4 9.3l2.8-1.2M16.6 9.3l-2.8-1.2"/><path d="M9.2 11h.01M14.8 11h.01" stroke-width="2.4"/><path d="M8.4 16.9Q12 13 15.6 16.9"/>',
  // 3: ledsen
  EYES + '<path d="M8.6 16.4Q12 13.6 15.4 16.4"/>',
  // 4: lite ledsen
  EYES + '<path d="M8.8 15.9Q12 14.4 15.2 15.9"/>',
  // 5: neutral, åt det tunga hållet
  EYES + '<path d="M9 15.6l6-.5"/>',
  // 6: neutral
  EYES + '<path d="M9 15.2h6"/>',
  // 7: lite glad
  EYES + '<path d="M8.8 14.8Q12 16.4 15.2 14.8"/>',
  // 8: glad
  EYES + '<path d="M8.4 14.4Q12 17.6 15.6 14.4"/>',
  // 9: mycket glad, öppen mun
  EYES + '<path d="M8.4 14h7.2a3.6 3.8 0 0 1-7.2 0z"/>',
  // 10: skrattar, med glada ögon och stor öppen mun
  '<path d="M7.9 10.6q1.3-1.8 2.6 0M13.5 10.6q1.3-1.8 2.6 0"/><path d="M7.8 13.4h8.4a4.2 4.6 0 0 1-8.4 0z"/>',
];
function moodFace(m) {
  return `<svg class="mood-face" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/>${MOOD_FACES[Math.min(10, Math.max(1, m)) - 1]}</svg>`;
}

function postHtml(k, e, today, searching, showMonth) {
  const d = parseKey(k);
  const yesterday = shiftKey(today, -1);
  const rel = k === today ? 'Idag' : k === yesterday ? 'Igår' : '';
  // Vilken särskild dag det är: ens eget märke och helgdagen, om det finns
  // Märkningen står som en rubrik, en helgdag som en liten rad under
  const mark = markLabel(e);
  const holiday = holidays(d.getFullYear())[k] || '';
  const special = mark || holiday;
  // Humöret, vädret och personerna står på raden under texten
  const mood = e.mood ? `<span class="pf-s pf-mood" role="img" aria-label="Humör ${e.mood}" title="Humör"><span class="pf-v">${moodFace(e.mood)}${e.mood}</span></span>` : '';
  const foot = mood ? [mood] : [];
  if (e.weather) {
    const w = e.weather;
    const g = weatherGroup(w.code);
    const desc = w.code == null ? '' : w.code === 0 ? 'Sol' : WEATHER_TEXT[w.code] || 'Okänt väder';
    const temp = w.temp != null ? `${String(Math.round(w.temp)).replace('-', '\u2212')}\u00a0°C` : '';
    foot.push(`<span class="pf-s" role="img" aria-label="${escapeHtml([desc, temp].filter(Boolean).join(', '))}" title="${escapeHtml(desc || 'Väder')}"><span class="pf-v">${g != null ? `<svg viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg>` : ''}${temp}</span></span>`);
  }
  if (e.people && e.people.length) {
    // Namnen visas i en egen ruta när man trycker på personerna
    foot.push(`<button type="button" class="pf-s pf-people" aria-haspopup="dialog" aria-label="${e.people.length === 1 ? '1 person' : `${e.people.length} personer`}, visa vilka"><span class="pf-v"><svg viewBox="0 0 24 24" aria-hidden="true">${PEOPLE_ICON}</svg>${e.people.length}</span></button>`);
  }
  return `<article class="post${k === today ? ' today' : ''}" data-key="${k}">
    <div class="post-margin">
      <button type="button" class="when" aria-label="${WEEKDAY_CAP[d.getDay()]} ${shortDate(k)}${showMonth ? ` ${d.getFullYear()}` : ''}${rel ? `, ${rel.toLowerCase()}` : ''}${MARK_OF[e.mark] ? `, ${escapeHtml(markLabel(e))}` : ''}"><b>${d.getDate()}</b><span>${WEEKDAY_CAP[d.getDay()].slice(0, 3).toLowerCase()}</span>${showMonth ? `<span class="mo">${MONTH_SHORT[d.getMonth()]}<br>${d.getFullYear()}</span>` : ''}</button>
    </div>
    <div class="post-body">
      <header class="post-head${special ? '' : ' empty'}">${mark ? `<span class="special mark-head">${escapeHtml(mark)}</span>` : ''}${holiday ? `<span class="special">${escapeHtml(holiday)}</span>` : ''}${starBtn(k)}</header>
      ${e.text ? `<div class="prose">${Paper.mdToHtml(e.text)}</div>` : ''}
      ${(e.media || []).map((f) => `<div class="post-film-wrap"><div class="post-film">${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : ''}
        <span class="pf-text"><span class="pf-kind">${kindIcon(f.kind)}${KINDS[f.kind]}</span><span class="pf-title">${escapeHtml(f.title || 'Utan titel')}</span></span>${f.rating ? starsHtml(f.rating) : ''}</div></div>`).join('')}
      ${postMedia(e.photos)}
      ${e.training && e.training.length ? `<div class="post-training">${e.training.map((t) => `<div class="bib-wrap"><div class="bib" role="img" aria-label="${escapeHtml(trainingText(t))}"><span class="bib-ico" aria-hidden="true"><svg viewBox="0 0 24 24">${trainingIcon(t.type)}</svg></span><span class="bib-text"><span class="bib-kind">Träning</span><span class="bib-title">${escapeHtml(t.type)}</span></span>${t.min ? `<span class="bib-min"><b>${t.min}</b>min</span>` : ''}</div></div>`).join('')}</div>` : ''}
      ${foot.length ? `<div class="post-stats">${foot.join('')}</div>` : ''}
    </div>
  </article>`;
}
const WEEKDAY_CAP = ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'];
const MONTH_SHORT = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const PEOPLE_ICON = '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M15.5 14.2c2.3.1 4.1 1.6 4.8 4.3"/>';

$('list').addEventListener('click', (ev) => {
  // Ett tryck var som helst på inlägget öppnar det för läsning, utom på bilder och knappar
  const row = ev.target.closest('.media-row');
  if (row) openMediaRow(row);
  const post = ev.target.closest('.post');
  if (post && (ev.target.closest('.when') || !ev.target.closest('button, a')) && window.getSelection().isCollapsed) {
    openReader(post.dataset.key);
  }
  const ppl = ev.target.closest('.pf-people');
  if (ppl) {
    openPeopleView(ppl.closest('.post').dataset.key);
    return;
  }
});

/* @-sökning: datum, månader, år, veckodagar och helgdagar */

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const WEEKDAYS = ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag'];
const HOLIDAY_GROUPS = {
  Påsk: ['Långfredagen', 'Påskafton', 'Påskdagen', 'Annandag påsk'],
  Jul: ['Julafton', 'Juldagen', 'Annandag jul'],
  Midsommar: ['Midsommarafton', 'Midsommardagen'],
  Nyår: ['Nyårsafton', 'Nyårsdagen'],
};
const AT_DEFAULTS = ['Idag', 'Igår', 'Film', 'Serie', 'Bok', 'Spel', 'Föreställning', 'Julafton', 'Midsommarafton', 'Helgdagar'];
// @film, @serie, @bok, @spel och @föreställning söker i underhållningen
const AT_MEDIA = { film: 'film', filmer: 'film', serie: 'serie', serier: 'serie', bok: 'bok', böcker: 'bok', spel: 'spel', föreställning: 'forestallning', föreställningar: 'forestallning' };
const AT_MEDIA_LABEL = { film: ['Filmer', 'film', 'filmer'], serie: ['Serier', 'serie', 'serier'], bok: ['Böcker', 'bok', 'böcker'], spel: ['Spel', 'spel', 'spel'], forestallning: ['Föreställningar', 'föreställning', 'föreställningar'] };
const holidayCache = {};

const pad2 = (n) => String(n).padStart(2, '0');
const normAt = (s) => s.toLowerCase().replace(/[\s.\-]/g, '');

// Påskdagen enligt den gregorianska kalendern
function easter(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}

// Helgdagar för ett år, som datum (ÅÅÅÅ-MM-DD) till namn
function holidays(y) {
  if (holidayCache[y]) return holidayCache[y];
  const out = {};
  const put = (d, name) => { out[`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`] = name; };
  const on = (m, d, name) => put(new Date(y, m - 1, d), name);
  const fromEaster = (n, name) => { const d = easter(y); d.setDate(d.getDate() + n); put(d, name); };
  // Första veckodagen wd (0 = söndag) från och med ett datum
  const firstFrom = (m, d, wd) => { const x = new Date(y, m - 1, d); x.setDate(d + ((wd - x.getDay() + 7) % 7)); return x; };
  on(1, 1, 'Nyårsdagen');
  on(1, 6, 'Trettondedag jul');
  on(2, 14, 'Alla hjärtans dag');
  fromEaster(-2, 'Långfredagen');
  fromEaster(-1, 'Påskafton');
  fromEaster(0, 'Påskdagen');
  fromEaster(1, 'Annandag påsk');
  on(4, 30, 'Valborg');
  on(5, 1, 'Första maj');
  fromEaster(39, 'Kristi himmelsfärds dag');
  const mors = firstFrom(5, 25, 0);
  put(mors, 'Mors dag');
  fromEaster(49, 'Pingstdagen');
  on(6, 6, 'Nationaldagen');
  const msa = firstFrom(6, 19, 5);
  put(msa, 'Midsommarafton');
  put(new Date(y, 5, msa.getDate() + 1), 'Midsommardagen');
  const helgon = firstFrom(10, 31, 6);
  put(new Date(helgon.getFullYear(), helgon.getMonth(), helgon.getDate() - 1), 'Allhelgonaafton');
  put(helgon, 'Alla helgons dag');
  put(firstFrom(11, 8, 0), 'Fars dag');
  on(12, 13, 'Lucia');
  on(12, 24, 'Julafton');
  on(12, 25, 'Juldagen');
  on(12, 26, 'Annandag jul');
  on(12, 31, 'Nyårsafton');
  holidayCache[y] = out;
  return out;
}

const HOLIDAY_NAMES = [...new Set(Object.values(holidays(2026)))];

/* Namnsdagar och andra högtider */

// Svenska Akademiens namnlängd, en post per dag i ett skottår med början 1 januari.
// Tomt där dagen inte har några namn.
const NAMNSDAGAR = [
  '|Svea|Alfred, Alfrida|Rut|Hanna, Hannele|Kasper, Melker, Baltsar|August, Augusta|Erland|Gunnar, Gunder|Sigurd, Sigbritt|Jan, Jannike|Frideborg, Fridolf|Knut|Felix, Felicia|Laura, Lorentz|Hjalmar, Helmer|Anton, Tony|Hilda, Hildur|Henrik|Fabian, Sebastian|Agnes, Agneta|Vincent, Viktor|Frej, Freja|Erika|Paul, Pål|Bodil, Boel|Göte, Göta|Karl, Karla|Diana|Gunilla, Gunhild|Ivar, Joar',
  'Max, Maximilian||Disa, Hjördis|Ansgar, Anselm|Agata, Agda|Dorotea, Doris|Rikard, Dick|Berta, Bert|Fanny, Franciska|Iris|Yngve, Inge|Evelina, Evy|Agne, Ove|Valentin|Sigfrid|Julia, Julius|Alexandra, Sandra|Frida, Fritiof|Gabriella, Ella|Vivianne|Hilding|Pia|Torsten, Torun|Mattias, Mats|Sigvard, Sivert|Torgny, Torkel|Lage|Maria|',
  'Albin, Elvira|Ernst, Erna|Gunborg, Gunvor|Adrian, Adriana|Tora, Tove|Ebba, Ebbe|Camilla|Siv|Torbjörn, Torleif|Edla, Ada|Edvin, Egon|Viktoria|Greger|Matilda, Maud|Kristoffer, Christel|Herbert, Gilbert|Gertrud|Edvard, Edmund|Josef, Josefina|Joakim, Kim|Bengt|Kennet, Kent|Gerda, Gerd|Gabriel, Rafael||Emanuel|Rudolf, Ralf|Malkolm, Morgan|Jonas, Jens|Holger, Holmfrid|Ester',
  'Harald, Hervor|Gudmund, Ingemund|Ferdinand, Nanna|Marianne, Marlene|Irene, Irja|Vilhelm, William|Irma, Irmelin|Nadja, Tanja|Otto, Ottilia|Ingvar, Ingvor|Ulf, Ylva|Liv|Artur, Douglas|Tiburtius|Olivia, Oliver|Patrik, Patricia|Elias, Elis|Valdemar, Volmar|Olaus, Ola|Amalia, Amelie|Anneli, Annika|Allan, Glenn|Georg, Göran|Vega|Markus|Teresia, Terese|Engelbrekt|Ture, Tyra|Tyko|Mariana',
  'Valborg|Filip, Filippa|John, Jane|Monika, Mona|Gotthard, Erhard|Marit, Rita|Carina, Carita|Åke|Reidar, Reidun|Esbjörn, Styrbjörn|Märta, Märit|Charlotta, Lotta|Linnea, Linn|Halvard, Halvar|Sofia, Sonja|Ronald, Ronny|Rebecka, Ruben|Erik|Maj, Majken|Karolina, Carola|Konstantin, Conny|Hemming, Henning|Desideria, Desirée|Ivan, Vanja|Urban|Vilhelmina, Vilma|Beda, Blenda|Ingeborg, Borghild|Yvonne, Jeanette|Vera, Veronika|Petronella, Pernilla',
  'Gun, Gunnel|Rutger, Roger|Ingemar, Gudmar|Solbritt, Solveig|Bo|Gustav, Gösta|Robert, Robin|Eivor, Majvor|Börje, Birger|Svante, Boris|Bertil, Berthold|Eskil|Aina, Aino|Håkan, Hakon|Margit, Margot|Axel, Axelina|Torborg, Torvald|Björn, Bjarne|Germund, Görel|Linda|Alf, Alvar|Paulina, Paula|Adolf, Alice||David, Salomon|Rakel, Lea|Selma, Fingal|Leo|Peter, Petra|Elof, Leif',
  'Aron, Mirjam|Rosa, Rosita|Aurora|Ulrika, Ulla|Laila, Ritva|Esaias, Jessika|Klas|Kjell|Jörgen, Örjan|André, Andrea|Eleonora, Ellinor|Herman, Hermine|Joel, Judit|Folke|Ragnhild, Ragnvald|Reinhold, Reine|Bruno|Fredrik, Fritz|Sara|Margareta, Greta|Johanna|Magdalena, Madeleine|Emma, Emmy|Kristina, Kerstin|Jakob|Jesper, Jasmine|Marta|Botvid, Seved|Olof|Algot|Helena, Elin',
  'Per|Karin, Kajsa|Tage|Arne, Arnold|Ulrik, Alrik|Alfons, Inez|Dennis, Denise|Silvia, Sylvia|Roland|Lars|Susanna|Klara|Kaj|Uno|Stella, Estelle|Brynolf|Verner, Valter|Ellen, Lena|Magnus, Måns|Bernhard, Bernt|Jon, Jonna|Henrietta, Henrika|Signe, Signhild|Bartolomeus|Lovisa, Louise|Östen|Rolf, Raoul|Fatima, Leila|Hans, Hampus|Albert, Albertina|Arvid, Vidar',
  'Sam, Samuel|Justus, Justina|Alfhild, Alva|Gisela|Adela, Heidi|Lilian, Lilly|Kevin, Roy|Alma, Hulda|Anita, Annette|Tord, Turid|Dagny, Helny|Åsa, Åslög|Sture|Ida|Sigrid, Siri|Dag, Daga|Hildegard, Magnhild|Orvar|Fredrika|Elise, Lisa|Matteus|Maurits, Moritz|Tekla, Tea|Gerhard, Gert|Tryggve|Enar, Einar|Dagmar, Rigmor|Lennart, Leonard|Mikael, Mikaela|Helge',
  'Ragnar, Ragna|Ludvig, Love|Evald, Osvald|Frans, Frank|Bror|Jenny, Jennifer|Birgitta, Britta|Nils|Ingrid, Inger|Harry, Harriet|Erling, Jarl|Valfrid, Manfred|Berit, Birgit|Stellan|Hedvig, Hillevi|Finn|Antonia, Toini|Lukas|Tore, Tor|Sibylla|Ursula, Yrsa|Marika, Marita|Severin, Sören|Evert, Eilert|Inga, Ingalill|Amanda, Rasmus|Sabina|Simon, Simone|Viola|Elsa, Isabella|Edit, Edgar',
  '|Tobias|Hubert, Hugo|Sverker|Eugen, Eugenia|Gustav Adolf|Ingegerd, Ingela|Vendela|Teodor, Teodora|Martin, Martina|Mårten|Konrad, Kurt|Kristian, Krister|Emil, Emilia|Leopold|Vibeke, Viveka|Naemi, Naima|Lillemor, Moa|Elisabet, Lisbet|Pontus, Marina|Helga, Olga|Cecilia, Sissela|Klemens|Gudrun, Rune|Katarina, Katja|Linus|Astrid, Asta|Malte|Sune|Andreas, Anders',
  'Oskar, Ossian|Beata, Beatrice|Lydia|Barbara, Barbro|Sven|Nikolaus, Niklas|Angela, Angelika|Virginia|Anna|Malin, Malena|Daniel, Daniela|Alexander, Alexis|Lucia|Sten, Sixten|Gottfrid|Assar|Stig|Abraham|Isak|Israel, Moses|Tomas|Natanael, Jonatan|Adam|Eva||Stefan, Staffan|Johannes, Johan|Benjamin|Natalia, Natalie|Abel, Set|Sylvester',
].join('|').split('|');

// Namnen för ett datum. I skottår är 24 februari skottdagen och namnen
// 24 till 28 februari flyttas en dag framåt.
function namesOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  let day = d;
  if (leap && m === 2 && d >= 24) {
    if (d === 24) return [];
    day = d - 1;
  }
  const s = NAMNSDAGAR[Math.round((Date.UTC(2016, m - 1, day) - Date.UTC(2016, 0, 1)) / 864e5)];
  return s ? s.split(', ') : [];
}

// Dagar som inte är helgdagar men som står i almanackan eller firas ändå
const otherCache = {};
function otherDays(y) {
  if (otherCache[y]) return otherCache[y];
  const out = {};
  const put = (d, name) => {
    const k = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    (out[k] = out[k] || []).push(name);
  };
  const on = (m, d, name) => put(new Date(y, m - 1, d), name);
  const fromEaster = (n, name) => { const d = easter(y); d.setDate(d.getDate() + n); put(d, name); };
  const sundayFrom = (m, d, plus = 0) => { const x = new Date(y, m - 1, d); x.setDate(d + ((7 - x.getDay()) % 7) + plus); return x; };
  on(1, 13, 'Tjugondedag Knut');
  on(1, 28, 'Konungens namnsdag');
  on(2, 2, 'Kyndelsmässodagen');
  if ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) on(2, 24, 'Skottdagen');
  fromEaster(-47, 'Fettisdagen');
  fromEaster(-46, 'Askonsdagen');
  on(3, 8, 'Internationella kvinnodagen');
  on(3, 12, 'Kronprinsessans namnsdag');
  on(3, 25, 'Våffeldagen');
  put(sundayFrom(3, 25), 'Sommartid börjar');
  fromEaster(-7, 'Palmsöndagen');
  fromEaster(-3, 'Skärtorsdagen');
  on(4, 30, 'Konungens födelsedag');
  fromEaster(48, 'Pingstafton');
  on(6, 24, 'Johannes Döparens dag');
  on(7, 14, 'Kronprinsessans födelsedag');
  on(8, 8, 'Drottningens namnsdag');
  on(10, 4, 'Kanelbullens dag');
  on(10, 24, 'FN-dagen');
  put(sundayFrom(10, 25), 'Vintertid börjar');
  on(10, 31, 'Halloween');
  on(11, 6, 'Gustav Adolfsdagen');
  on(11, 10, 'Mårtensafton');
  on(11, 11, 'Mårtensdagen');
  ['Första advent', 'Andra advent', 'Tredje advent', 'Fjärde advent'].forEach((n, i) => put(sundayFrom(11, 27, i * 7), n));
  on(12, 10, 'Nobeldagen');
  on(12, 23, 'Lillejulafton');
  on(12, 23, 'Drottningens födelsedag');
  otherCache[y] = out;
  return out;
}

// De största högtiderna får en egen ikon i kalendern automatiskt
const BIG_HOLIDAYS = {
  Nyårsafton: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
  Påskafton: '<path d="M12 3c3.5 0 6 5.5 6 10a6 6 0 0 1-12 0c0-4.5 2.5-10 6-10z"/>',
  Valborg: '<path d="M12 21c-3.5 0-6-2.4-6-5.6 0-3.2 2.6-5 3.4-8.4 1.6 1.3 2.3 3 2.3 4.6 1-.8 1.6-2 1.7-3.3C16.2 10 18 12.5 18 15.4 18 18.6 15.5 21 12 21z"/>',
  Nationaldagen: '<path d="M3 7.5l4.5 4L12 4.5l4.5 7L21 7.5l-2 10H5zM5 20.5h14"/>',
  Midsommarafton: '<circle cx="12" cy="9" r="2"/><path d="M12 4.5v2M12 11v1.5M7.5 9h2.5M14 9h2.5M8.8 5.8l1.6 1.6M13.6 10.6l1.6 1.6M8.8 12.2l1.6-1.6M13.6 7.4l1.6-1.6M12 13v8M12 18c-1.5-1.5-3.5-1.5-4.5-1"/>',
  Lucia: '<path d="M9 10h6v11H9zM12 10V7.5"/><path d="M12 5.5c-.9-.8-.9-1.9 0-3 .9 1.1.9 2.2 0 3z"/>',
  Julafton: '<path d="M12 3 6.5 10H9l-4 6h14l-4-6h2.5zM12 16v4"/>',
};
// Små ifyllda ikoner för kalenderns rutor. Linjeikonerna blir för tunna i den storleken.
const MINI_ICONS = {
  birthday: '<path d="M2 14.5h12V10a1.5 1.5 0 0 0-1.5-1.5h-9A1.5 1.5 0 0 0 2 10z"/><rect x="7.2" y="5" width="1.6" height="3.5"/><path d="M8 .8c1.1 1.2 1.1 2.4 0 3.2C6.9 3.2 6.9 2 8 .8z"/>',
  anniversary: '<path d="M8 14.5S1.2 10.3 1.2 5.6A3.4 3.4 0 0 1 8 4a3.4 3.4 0 0 1 6.8 1.6c0 4.7-6.8 8.9-6.8 8.9z"/>',
  holiday: '<path d="M8 .8l2.2 4.5 4.9.7-3.6 3.5.9 4.9L8 12.1l-4.4 2.3.9-4.9L.9 6l4.9-.7z"/>',
  party: '<path d="M3.8 1.2h8.4l-1 5.6a3.2 3.2 0 0 1-6.4 0z"/><rect x="7.2" y="9.4" width="1.6" height="4"/><rect x="4.8" y="13.2" width="6.4" height="1.7" rx=".85"/>',
  travel: '<path d="M15.2.8.8 7l5.4 2 1.9 5.9z"/>',
  milestone: '<rect x="2.4" y="1" width="1.8" height="14" rx=".9"/><path d="M4 1.5h9.5l-2.2 3.8 2.2 3.8H4z"/>',
  memorial: '<rect x="5.4" y="6.2" width="5.2" height="8.8" rx="1"/><path d="M8 .6c1.4 1.5 1.4 3 0 4C6.6 3.6 6.6 2.1 8 .6z"/>',
  home: '<path d="M8 1 .8 7.6h2.3V15h3.7v-4.3h2.4V15h3.7V7.6h2.3z"/>',
  Nyårsafton: '<path d="M8 .5 9.5 6.5l6 1.5-6 1.5L8 15.5 6.5 9.5l-6-1.5 6-1.5z"/>',
  Påskafton: '<path d="M8 .8c3 0 5.3 4.6 5.3 8.6A5.3 5.3 0 0 1 2.7 9.4C2.7 5.4 5 .8 8 .8z"/>',
  Valborg: '<path d="M8 15.3c-3 0-5.2-2.2-5.2-5 0-2.3 1.2-3.6 2.4-5 .3 1.4 1 2.2 1.9 2.6C7 5.4 7.8 3 10 .8c.3 2.6 3.2 4.6 3.2 9.4 0 2.9-2.2 5.1-5.2 5.1z"/>',
  // Nationaldagen: en krona, flaggan är för detaljerad i den här storleken
  Nationaldagen: '<path d="M1.2 4.2 5 7.4 8 2l3 5.4 3.8-3.2-1.4 8.6H2.6z"/><rect x="2.6" y="13.2" width="10.8" height="1.8" rx=".6"/>',
  Midsommarafton: '<circle cx="8" cy="3.3" r="3.1"/><circle cx="12.6" cy="6.6" r="3.1"/><circle cx="10.8" cy="12" r="3.1"/><circle cx="5.2" cy="12" r="3.1"/><circle cx="3.4" cy="6.6" r="3.1"/>',
  Lucia: '<rect x="5.4" y="6.2" width="5.2" height="8.8" rx="1"/><path d="M8 .6c1.4 1.5 1.4 3 0 4C6.6 3.6 6.6 2.1 8 .6z"/>',
  Julafton: '<path d="M8 .6 3.2 6.6h2.2L2 11.6h12l-3.4-5h2.2z"/><rect x="7" y="11.4" width="2" height="3.6"/>',
};
const miniIcon = (k) => `<svg class="mk-mini" viewBox="0 0 16 16" aria-hidden="true">${MINI_ICONS[k] || ''}</svg>`;
function bigHoliday(key) {
  const h = holidays(Number(key.slice(0, 4)))[key];
  return BIG_HOLIDAYS[h] ? h : null;
}
const bigIcon = (h) => `<svg class="mk-ico" viewBox="0 0 24 24" aria-hidden="true">${BIG_HOLIDAYS[h]}</svg>`;

// Helgdagar och andra dagar för ett datum, helgdagen först
function dayNotes(key) {
  const y = Number(key.slice(0, 4));
  const list = [];
  const h = holidays(y)[key];
  if (h) list.push(h);
  for (const n of otherDays(y)[key] || []) if (!list.includes(n)) list.push(n);
  return list;
}

function dayNamesHtml(key) {
  const days = dayNotes(key);
  const names = namesOf(key);
  const big = bigHoliday(key);
  return (days.length ? `<span class="dn-day">${big ? bigIcon(big) : ''}${escapeHtml(days.join(', '))}</span>` : '') +
    (names.length ? `<span class="dn-names">Namnsdag: ${escapeHtml(joinNames(names))}</span>` : '');
}

// Överst i läsläget: dagens märke, högtider och namnsdag
function readerTop(key) {
  // Namnsdagen först bredvid knapparna, märkningen som rubrik under den
  const html = dayNamesHtml(key) + markHtml(entries[key] && entries[key].mark, 'dn-mark', entries[key] && entries[key].markText);
  return html ? `<p class="reader-names">${html}</p>` : '';
}

function renderDayNames(key) {
  const el = $('day-names');
  el.innerHTML = dayNamesHtml(key);
  el.hidden = !el.innerHTML;
}
const holidayOf = (k) => holidays(Number(k.slice(0, 4)))[k];

// Gör om texten efter @ till en etikett och ett test för datumnycklar
function parseAt(raw) {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  let year = null;
  const ym = s.match(/^(.*\D)\s+(\d{4})$/);
  if (ym) { s = ym[1].trim(); year = ym[2]; }
  const inYear = (k) => !year || k.startsWith(year);
  const withYear = (label) => (year ? `${label} ${year}` : label);
  const monthIdx = (w) => (w.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(w)) : -1);
  let m;

  if (s === 'idag' || s === 'igår') {
    const k = s === 'idag' ? todayKey() : shiftKey(todayKey(), -1);
    return { label: s === 'idag' ? 'Idag' : 'Igår', test: (x) => x === k };
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    const k = `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
    return { label: shortDate(k), test: (x) => x === k };
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})$/))) {
    const p = `${m[1]}-${pad2(m[2])}`;
    const name = monthFmt.format(parseKey(p + '-01'));
    return { label: name.charAt(0).toUpperCase() + name.slice(1), test: (x) => x.startsWith(p) };
  }
  if ((m = s.match(/^(\d{4})$/))) return { label: m[1], test: (x) => x.startsWith(m[1]) };
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/))) {
    const md = `-${pad2(m[2])}-${pad2(m[1])}`;
    const y = m[3] || year;
    if (Number(m[2]) < 1 || Number(m[2]) > 12) return null;
    return { label: `${Number(m[1])} ${MONTHS[m[2] - 1]}${y ? ` ${y}` : ''}`, test: (x) => x.endsWith(md) && (!y || x.startsWith(y)) };
  }
  if ((m = s.match(/^(\d{1,2})\s*([a-zåäö]+)$/)) && monthIdx(m[2]) >= 0) {
    const mi = monthIdx(m[2]);
    const md = `-${pad2(mi + 1)}-${pad2(m[1])}`;
    return { label: withYear(`${Number(m[1])} ${MONTHS[mi]}`), test: (x) => x.endsWith(md) && inYear(x) };
  }

  const n = normAt(s);
  if (AT_MEDIA[n]) {
    const kind = AT_MEDIA[n];
    return { label: withYear(AT_MEDIA_LABEL[kind][0]), kind, inYear, test: (x) => inYear(x) && (entries[x].media || []).some((f) => f.kind === kind) };
  }
  const mk = MARKS.find((x) => normAt(x.label) === n || normAt(x.plural) === n);
  if (mk) return { label: withYear(mk.plural), test: (x) => entries[x] && entries[x].mark === mk.key && inYear(x) };
  if (n === 'helgdagar' || n === 'helgdag' || n === 'rödadagar') {
    return { label: withYear('Helgdagar'), test: (x) => !!holidayOf(x) && inYear(x) };
  }
  const group = Object.keys(HOLIDAY_GROUPS).find((g) => normAt(g) === n);
  const exact = HOLIDAY_NAMES.filter((h) => normAt(h) === n);
  if (group || exact.length) {
    const names = group ? HOLIDAY_GROUPS[group] : exact;
    return { label: withYear(group || exact[0]), test: (x) => names.includes(holidayOf(x)) && inYear(x) };
  }
  const mi = monthIdx(s);
  if (/^[a-zåäö]+$/.test(s) && mi >= 0) {
    const mm = `-${pad2(mi + 1)}-`;
    const name = MONTHS[mi];
    return { label: withYear(name.charAt(0).toUpperCase() + name.slice(1)), test: (x) => x.slice(4, 8) === mm && inYear(x) };
  }
  const wd = WEEKDAYS.findIndex((w) => s.length >= 3 && (w.startsWith(s) || s === `${w}ar`));
  if (/^[a-zåäö]+$/.test(s) && wd >= 0) {
    const name = WEEKDAYS[wd];
    return { label: withYear(`${name.charAt(0).toUpperCase() + name.slice(1)}ar`), test: (x) => parseKey(x).getDay() === wd && inYear(x) };
  }
  const prefix = [...Object.keys(HOLIDAY_GROUPS).flatMap((g) => (normAt(g).startsWith(n) ? HOLIDAY_GROUPS[g] : [])),
    ...HOLIDAY_NAMES.filter((h) => normAt(h).startsWith(n))];
  if (prefix.length) {
    const names = [...new Set(prefix)];
    const label = names.length <= 2 ? names.join(' och ') : `${names.slice(0, 2).join(', ')} med flera`;
    return { label: withYear(label), test: (x) => names.includes(holidayOf(x)) && inYear(x) };
  }
  return null;
}

// Delar sökningen i en @-del och vanlig text. @-delen är så många ord efter @ som
// går att tolka som ett datum, resten och det som står före @ är vanlig text.
function splitAt(q) {
  const i = q.indexOf('@');
  if (i < 0) return null;
  const words = q.slice(i + 1).trim().split(/\s+/).filter(Boolean);
  for (let n = words.length; n > 0; n--) {
    const at = parseAt(words.slice(0, n).join(' '));
    if (at) return { at, text: `${q.slice(0, i)} ${words.slice(n).join(' ')}`.trim(), rest: words.length - n };
  }
  return { at: null, text: q.slice(0, i).trim(), rest: 0, after: words.join(' ') };
}

// Förslag under sökfältet medan man skriver efter @
function renderAtSuggest() {
  $('search-clear').hidden = !$('search').value;
  const box = $('at-suggest');
  const v = $('search').value;
  const i = v.lastIndexOf('@');
  const sp = i < 0 ? null : splitAt(v.slice(i));
  // Inga förslag när man redan skriver vanlig text efter datumet
  if (!sp || sp.rest > 0 || (sp.at && /\s$/.test(v))) {
    box.hidden = true;
    return;
  }
  const n = normAt(v.slice(i + 1));
  const all = [...AT_DEFAULTS, ...MARKS.map((x) => x.label), ...Object.keys(HOLIDAY_GROUPS), ...HOLIDAY_NAMES,
    ...MONTHS.map((x) => x.charAt(0).toUpperCase() + x.slice(1))];
  const pool = n ? [...new Set(all)].filter((x) => normAt(x).startsWith(n)) : AT_DEFAULTS;
  const list = pool.filter((x) => normAt(x) !== n).slice(0, 8);
  box.hidden = !list.length;
  box.innerHTML = list.map((x) => `<button type="button" class="pill" data-at="${escapeHtml(x)}">@${escapeHtml(x)}</button>`).join('');
}

$('at-suggest').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-at]');
  if (!b) return;
  const v = $('search').value;
  $('search').value = `${v.slice(0, v.lastIndexOf('@'))}@${b.dataset.at} `;
  $('search').focus();
  shownCount = PAGE;
  renderAtSuggest();
  renderList();
});

/* Sortering av flödet. Allt utom Senaste först gäller hela dagboken. */

const SORTS = {
  newest: { note: '', order: (a, b) => (a < b ? 1 : -1) },
  oldest: { note: 'Äldsta först i hela dagboken', order: (a, b) => (a < b ? -1 : 1) },
  best: { note: 'Bästa dagarna i hela dagboken', keep: (e) => e.mood != null, order: (a, b) => entries[b].mood - entries[a].mood || (a < b ? 1 : -1) },
  worst: { note: 'Sämsta dagarna i hela dagboken', keep: (e) => e.mood != null, order: (a, b) => entries[a].mood - entries[b].mood || (a < b ? 1 : -1) },
  words: { note: 'Mest skrivet i hela dagboken', keep: (e) => wordCount(e) > 0, order: (a, b) => wordCount(entries[b]) - wordCount(entries[a]) || (a < b ? 1 : -1) },
  photos: { note: 'Flest bilder i hela dagboken', keep: (e) => (e.photos || []).length > 0, order: (a, b) => entries[b].photos.length - entries[a].photos.length || (a < b ? 1 : -1) },
  starred: { note: 'Bokmärkta dagar', keep: (e) => e.star, order: (a, b) => (a < b ? 1 : -1) },
  marked: { note: 'Märkta dagar', keep: (e) => !!MARK_OF[e.mark], order: (a, b) => (a < b ? 1 : -1) },
};
const PAGE = 30;
let sortBy = 'newest';
let shownCount = PAGE;
let listMonth = '';
let feedFrom = '';     // äldsta månaden som visas i flödet, tomt för bara kalenderns månad

function wordCount(e) {
  return e.text ? Paper.mdToText(e.text).split(/\s+/).filter(Boolean).length : 0;
}

function renderList() {
  const q = $('search').value.trim();
  const lq = q.toLowerCase();
  const sort = SORTS[sortBy];
  const sp = splitAt(q);
  const isAt = !!sp;
  const at = sp ? sp.at : null;
  // Vanlig text att söka på, utan @-delen
  const text = sp ? sp.text : q;
  const lt = text.toLowerCase();
  // Utan sökning och sortering visas månaden i kalendern, annars hela dagboken
  const whole = !!lq || sortBy !== 'newest';
  // Byter kalendern månad börjar flödet om från den månaden
  if (!whole && listMonth && listMonth !== calMonth) feedFrom = '';
  const keys = Object.keys(entries).filter((k) => {
    const e = entries[k];
    if (!whole) return k.slice(0, 7) <= calMonth && k.slice(0, 7) >= (feedFrom || calMonth);
    if (sort.keep && !sort.keep(e)) return false;
    if (isAt && !(at && at.test(k))) return false;
    if (!lt) return true;
    return [Paper.mdToText(e.text), fmtDate(k), e.weather ? fmtWeather(e.weather) : '', (e.people || []).join(' '), (e.media || []).map((f) => `${f.title} ${f.review}`).join(' ')]
      .some((t) => t.toLowerCase().includes(lt));
  }).sort(sort.order);

  const count = `${keys.length} ${keys.length === 1 ? 'dag' : 'dagar'}`;
  const note = !at ? sort.note
    : !keys.length ? at.label
    : text ? `${at.label}, ${count} med ”${text}”` : `${at.label}, ${count}`;
  $('sort-note').hidden = !note;
  $('sort-note').textContent = note;

  const list = $('list');
  // Flödet tonar in när kalendern byter månad
  if (!whole && listMonth && listMonth !== calMonth) {
    list.classList.remove('list-in');
    void list.offsetWidth;
    list.classList.add('list-in');
  }
  if (!whole) listMonth = calMonth;
  // Bara @ visar förslagen och inget annat
  if (isAt && !at && !sp.after) {
    list.innerHTML = '';
    return;
  }
  if (at && at.kind) {
    renderMediaSearch(at, text, sortBy === 'oldest');
    return;
  }
  if (!keys.length) {
    list.innerHTML = `<p class="empty">${
      isAt && !at ? 'Känner inte igen det. Prova @julafton, @24 dec, @maj 2025, @lördagar eller @film.'
        : at && text ? 'Inga dagar matchar.'
        : at ? 'Inget skrivet då.'
        : sortBy === 'starred' && !lt ? 'Inga bokmärkta dagar ännu.'
        : sortBy === 'marked' && !lt ? 'Inga märkta dagar ännu.'
        : whole ? 'Inga dagar matchar.' : `Inget skrivet i ${monthFmt.format(parseKey(calMonth + '-01'))}.`
    }</p>${whole ? '' : moreMonthHtml()}`;
    return;
  }

  const today = todayKey();
  const byMonth = (whole && (sortBy === 'newest' || sortBy === 'oldest' || sortBy === 'starred' || sortBy === 'marked')) || (!whole && !!feedFrom);
  let html = '';
  let month = '';
  // Månaderna i flödet visas hela, sökningar en sida i taget
  const shown = whole ? keys.slice(0, shownCount) : keys;
  for (const k of shown) {
    const m = monthFmt.format(parseKey(k));
    if (byMonth && m !== month) {
      month = m;
      html += `<h2 class="month">${m}</h2>`;
    }
    html += postHtml(k, entries[k], today, !!text, whole && !byMonth);
  }
  if (whole && keys.length > shownCount) {
    html += `<button type="button" class="link show-more" id="show-more">Visa fler (${keys.length - shownCount} kvar)</button>`;
  }
  if (!whole) html += moreMonthHtml();
  list.innerHTML = html;
  if (text) list.querySelectorAll('.when, .prose, .post-stats').forEach((el) => Paper.highlight(el, text));
}

// Knappen längst ner i flödet går till den närmaste tidigare månaden man har skrivit i
function moreMonthHtml() {
  const before = `${feedFrom || calMonth}-01`;
  const prev = Object.keys(entries).filter((k) => k < before).sort().pop();
  if (!prev) return '';
  const ym = prev.slice(0, 7);
  const name = ym.slice(0, 4) === todayKey().slice(0, 4) ? MONTHS[Number(ym.slice(5)) - 1] : monthFmt.format(parseKey(ym + '-01'));
  return `<button type="button" class="more-month" data-ym="${ym}">Visa ${name}</button>`;
}

// Träffar för @film, @serie och @bok: en rad per titel med en bit av recensionen
function renderMediaSearch(at, text, oldest) {
  const lt = text.toLowerCase();
  const rows = [];
  for (const k of Object.keys(entries).sort()) {
    if (!at.inYear(k)) continue;
    (entries[k].media || []).forEach((f, i) => {
      if (f.kind === at.kind && (!lt || `${f.title} ${f.review}`.toLowerCase().includes(lt))) rows.push([k, f, i]);
    });
  }
  for (const [id, f] of Object.entries(shelf)) {
    if (f.kind === at.kind && at.inYear(f.added) && (!lt || `${f.title} ${f.review}`.toLowerCase().includes(lt))) rows.push([f.added, f, -1, id]);
  }
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (!oldest) rows.reverse();
  const [, one, many] = AT_MEDIA_LABEL[at.kind];
  const count = `${rows.length} ${rows.length === 1 ? one : many}`;
  $('sort-note').hidden = false;
  $('sort-note').textContent = !rows.length ? at.label : text ? `${count} med ”${text}”` : count;
  const list = $('list');
  if (!rows.length) {
    list.innerHTML = `<p class="empty">${text ? 'Inget matchar.' : `Inga ${many} ännu.`}</p>`;
    return;
  }
  list.innerHTML = `<div class="media-all">${rows.map(([k, f, i, id]) => `<button type="button" class="media-row" data-key="${k}" data-i="${i}"${id ? ` data-shelf="${id}"` : ''}>
    ${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : '<span class="mr-blank" aria-hidden="true"></span>'}
    <span class="fs-text"><span class="fs-title">${escapeHtml(f.title || 'Utan titel')}</span>
      <span class="mr-meta">${id ? '' : shortDate(k)}${f.rating ? starsHtml(f.rating) : ''}</span>
      ${f.review ? `<span class="mr-review">${escapeHtml(f.review)}</span>` : ''}</span></button>`).join('')}</div>`;
  if (text) list.querySelectorAll('.fs-title, .mr-review').forEach((el) => Paper.highlight(el, text));
}

$('search').addEventListener('input', () => {
  shownCount = PAGE;
  renderAtSuggest();
  renderList();
});
$('list').addEventListener('click', (ev) => {
  const more = ev.target.closest('.more-month');
  if (more) {
    feedFrom = more.dataset.ym;
    renderList();
    return;
  }
  if (!ev.target.closest('#show-more')) return;
  shownCount += PAGE;
  renderList();
});

$('search-clear').addEventListener('click', () => {
  $('search').value = '';
  shownCount = PAGE;
  renderAtSuggest();
  renderList();
  $('search').focus();
});

// Långt tryck på en bild ska inte öppna webbläsarens meny
document.addEventListener('contextmenu', (ev) => {
  if (ev.target.closest('img')) ev.preventDefault();
});

const sortBtn = $('sort-btn');
const sortPop = $('sort-pop');

function toggleSort(open) {
  sortPop.hidden = !open;
  // Hela menyn ska synas ovanför menyraden längst ner. Rullar sidan inte tillräckligt
  // fälls menyn ut uppåt i stället.
  if (open) {
    sortPop.classList.remove('up');
    sortPop.scrollIntoView({ block: 'nearest' });
    const nav = document.querySelector('nav');
    const limit = (nav ? nav.getBoundingClientRect().top : innerHeight) - 8;
    if (sortPop.getBoundingClientRect().bottom > limit) sortPop.classList.add('up');
  }
  sortBtn.setAttribute('aria-expanded', String(open));
  if (open) sortPop.querySelector('[aria-checked="true"]').focus({ preventScroll: true });
}

sortBtn.addEventListener('click', () => toggleSort(sortPop.hidden));
sortPop.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sort]');
  if (!b) return;
  sortBy = b.dataset.sort;
  shownCount = PAGE;
  sortPop.querySelectorAll('[data-sort]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  sortBtn.classList.toggle('on', sortBy !== 'newest');
  sortBtn.setAttribute('aria-label', `Sortera: ${b.textContent}`);
  toggleSort(false);
  renderList();
});
sortPop.addEventListener('keydown', (ev) => {
  const items = [...sortPop.querySelectorAll('[data-sort]')];
  const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
});
document.addEventListener('pointerdown', (ev) => {
  if (!sortPop.hidden && !$('sorter').contains(ev.target)) toggleSort(false);
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !sortPop.hidden) {
    toggleSort(false);
    sortBtn.focus();
  }
});

/* Kalender */

const SHOW_KEY = 'dagbok.kalendervisning';
// Små väderikoner för kalendern, ritade med samma linjer som menyikonerna
const CLOUD = '<path d="M7 15h10a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 7.6 9.1 3 3 0 0 0 7 15z"/>';
const WEATHER_ICONS = {
  0: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  2: '<path d="M8.5 4v1.5M3.5 9H5M4.9 5.4 6 6.5M12.1 5.4 11 6.5"/><path d="M5.6 11.2A3.5 3.5 0 1 1 11.6 7.6"/><path d="M8.5 19h9a3 3 0 0 0 .3-5.98A4.3 4.3 0 0 0 9.4 13.7 2.7 2.7 0 0 0 8.5 19z"/>',
  3: '<path d="M7 18h10a4 4 0 0 0 .4-7.98A5.6 5.6 0 0 0 6.6 11.1 3.5 3.5 0 0 0 7 18z"/>',
  63: CLOUD + '<path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  73: CLOUD + '<path d="M8.5 18v2.4M7.3 19.2h2.4M12 19.2v2.4M10.8 20.4h2.4M15.5 18v2.4M14.3 19.2h2.4"/>',
  95: CLOUD + '<path d="M12.5 15.5 10.5 19h3l-2 3.5"/>',
  // Storm: vindlinjer som virvlar
  1000: '<path d="M3 8h11a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 12h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M3 16h7a2 2 0 1 1-2 2"/>',
  45: '<path d="M4 9h16M6 13h12M4 17h16"/>',
};

// Samma grupper som väderknapparna: klart, halvklart, mulet, regn, snö, åska, dimma
function weatherGroup(code) {
  if (code == null) return null;
  if (code <= 1) return 0;
  if (code === 2 || code === 3) return code;
  if (code === 45 || code === 48) return 45;
  if (code === 1000) return 1000;
  if (code >= 95) return 95;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 73;
  return 63;
}

function weatherCell(w) {
  if (!w) return '';
  const g = weatherGroup(w.code);
  const icon = g != null
    ? `<svg viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg>` : '';
  const temp = w.temp != null ? `${String(Math.round(w.temp)).replace('-', '−')}°` : '';
  return icon || temp ? `<span class="wx">${icon}${temp}</span>` : '';
}

let calMonth = todayKey().slice(0, 7);
let calSel = todayKey();

// Vad kalendern visar utöver skrivna dagar. Humör och väder kan visas samtidigt.
const calShow = { mood: false, weather: false };
try {
  const saved = localStorage.getItem(SHOW_KEY);
  if (saved == null) {
    // Från de allra första kryssrutorna
    calShow.mood = localStorage.getItem('dagbok.humorfilter') === '1';
    calShow.weather = localStorage.getItem('dagbok.vaderfilter') === '1';
  } else if (saved.startsWith('{')) {
    const v = JSON.parse(saved);
    calShow.mood = !!v.mood;
    calShow.weather = !!v.weather;
  } else {
    // Från tiden då man bara kunde välja en: '', 'mood' eller 'weather'
    calShow.mood = saved === 'mood';
    calShow.weather = saved === 'weather';
  }
} catch {}

/* Lagerknappen: en ruta med reglage för humör och väder i kalendern */

const layersBtn = $('layers-btn');
const layersPop = $('layers-pop');

function syncShow() {
  $('show-mood').checked = calShow.mood;
  $('show-weather').checked = calShow.weather;
  layersBtn.classList.toggle('on', calShow.mood || calShow.weather);
}

function changeShow(key, on) {
  calShow[key] = on;
  try { localStorage.setItem(SHOW_KEY, JSON.stringify(calShow)); } catch {}
  syncShow();
  renderCal();
}

function toggleLayers(open) {
  layersPop.hidden = !open;
  layersBtn.setAttribute('aria-expanded', String(open));
}

$('show-mood').addEventListener('change', (ev) => changeShow('mood', ev.target.checked));
$('show-weather').addEventListener('change', (ev) => changeShow('weather', ev.target.checked));
layersBtn.addEventListener('click', () => toggleLayers(layersPop.hidden));
// Ett tryck utanför eller Esc stänger rutan
document.addEventListener('pointerdown', (ev) => {
  if (!layersPop.hidden && !$('layers').contains(ev.target)) toggleLayers(false);
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !layersPop.hidden) {
    toggleLayers(false);
    layersBtn.focus();
  }
});
syncShow();

// Hela året i kalendern, sparas mellan gångerna
const YEAR_KEY = 'dagbok.arsvy';
let calYear = false;
try { calYear = localStorage.getItem(YEAR_KEY) === '1'; } catch {}

function yearHtml(y, today) {
  let html = '';
  for (let m = 1; m <= 12; m++) {
    const ym = `${y}-${pad(m)}`;
    const first = new Date(y, m - 1, 1);
    const days = new Date(y, m, 0).getDate();
    let cells = '<i class="yd pad"></i>'.repeat((first.getDay() + 6) % 7);
    let written = 0;
    for (let d = 1; d <= days; d++) {
      const key = `${ym}-${pad(d)}`;
      const e = entries[key];
      if (e) written++;
      const cls = key > today ? 'future' : e && e.mood ? 'mood' : e ? 'has' : '';
      cells += `<i class="yd ${cls}${key === today ? ' today' : ''}"${e && e.mood ? ` style="--m: var(--m${e.mood})"` : ''}></i>`;
    }
    const future = ym > today.slice(0, 7);
    html += `<button type="button" class="ym${ym === today.slice(0, 7) ? ' now' : ''}" data-ym="${ym}"${future ? ' disabled' : ''}
      aria-label="${MONTHS[m - 1]} ${y}${future ? '' : `, ${written} ${written === 1 ? 'dag' : 'dagar'} skrivna`}"><span class="ym-name">${MONTHS[m - 1]}</span><span class="ym-days" aria-hidden="true">${cells}</span></button>`;
  }
  const dot = (n) => `<i class="yd mood" style="--m: var(--m${n})"></i>`;
  html += `<div class="y-legend" aria-hidden="true"><span>Tungt</span>${Array.from({ length: 10 }, (_, i) => dot(i + 1)).join('')}<span>Bra</span><i class="yd has"></i><span>Utan humör</span></div>`;
  return html;
}

// Bytet zoomar: månaden krymper in på sin plats i året, och växer ut därifrån igen
function setYearView(on) {
  const grid = $('cal-grid');
  const tileOf = () => {
    const t = grid.querySelector(`.ym[data-ym="${calMonth}"] .ym-days`);
    return t ? t.getBoundingClientRect() : null;
  };
  const before = on ? grid.getBoundingClientRect() : tileOf();
  calYear = on;
  try { localStorage.setItem(YEAR_KEY, on ? '1' : '0'); } catch {}
  renderCal();
  if (!before || !grid.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const g = grid.getBoundingClientRect();
  const center = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  let from;
  if (on) {
    // Året börjar inzoomat på månaden, så att den täcker där månaden nyss stod
    const tile = tileOf();
    if (!tile) return;
    const s = before.width / tile.width;
    const [tx, ty] = center(tile);
    const [bx, by] = center(before);
    from = { transformOrigin: `${tx - g.left}px ${ty - g.top}px`, transform: `translate(${bx - tx}px, ${by - ty}px) scale(${s})`, opacity: 0 };
  } else {
    // Månaden börjar lika liten som rutan den hade i året
    const s = before.width / g.width;
    const [tx, ty] = center(before);
    const [gx, gy] = center(g);
    from = { transformOrigin: '50% 50%', transform: `translate(${tx - gx}px, ${ty - gy}px) scale(${s})`, opacity: 0 };
  }
  grid.animate([from, { transformOrigin: from.transformOrigin, transform: 'none', opacity: 1 }],
    { duration: 340, easing: 'cubic-bezier(.2, .8, .2, 1)' });
}

// Rutnätet för en månad, eller hela året, utan att röra det som visas
function calGridHtml(ym, year) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const today = todayKey();
  const moods = calShow.mood;
  const weathers = calShow.weather;
  let html = year ? yearHtml(y, today) : ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön']
    .map((d) => `<div class="wd">${d}</div>`).join('');
  // Veckan börjar på måndag
  const offset = (first.getDay() + 6) % 7;
  if (!year) html += '<div></div>'.repeat(offset);
  for (let d = 1; d <= (year ? 0 : days); d++) {
    const key = `${ym}-${pad(d)}`;
    const e = entries[key];
    const cls = ['day'];
    if (e) cls.push('has');
    if (key === today) cls.push('today');
    if (key === calSel) cls.push('sel');
    const wx = weathers && e ? weatherCell(e.weather) : '';
    if (wx) cls.push('has-wx');
    const style = e && e.mood ? ` style="--m: var(--m${e.mood})"` : '';
    let label = fmtDate(key) + (e && e.mood ? `, humör ${e.mood}` : e ? ', skrivet' : '');
    if (e && MARK_OF[e.mark]) label += `, ${markLabel(e)}`;
    const big = bigHoliday(key);
    if (big) label += `, ${big.toLowerCase()}`;
    if (e && e.weather) label += `, ${fmtWeather(e.weather)}`;
    html += `<button type="button" class="${cls.join(' ')}" data-key="${key}"${style}
      aria-label="${escapeHtml(label)}"${key > today ? ' disabled' : ''}><span>${d}</span>${wx}${e && MARK_OF[e.mark] ? `<span class="mk">${miniIcon(e.mark)}</span>` : big ? `<span class="mk auto">${miniIcon(big)}</span>` : ''}</button>`;
  }
  // Alltid sex veckor, så att det under kalendern inte flyttar sig mellan månader
  if (!year) html += '<div class="day-pad" aria-hidden="true"></div>'.repeat(42 - offset - days);
  return html;
}

function renderCal() {
  const [y, m] = calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const today = todayKey();
  const moods = calShow.mood;
  const weathers = calShow.weather;

  document.querySelectorAll('#cal-mode [data-mode]').forEach((b) => {
    b.setAttribute('aria-checked', String((b.dataset.mode === 'year') === calYear));
  });
  // Lagren gäller bara månaden. Platsen behålls så att inget hoppar.
  $('layers').style.visibility = calYear ? 'hidden' : '';
  $('cal-grid').classList.toggle('year', calYear);
  $('cal-prev').setAttribute('aria-label', calYear ? 'Föregående år' : 'Föregående månad');
  $('cal-next').setAttribute('aria-label', calYear ? 'Nästa år' : 'Nästa månad');
  // Stor bokstav i koden, ::first-letter fungerar inte på knappen
  const monthName = monthFmt.format(first);
  $('cal-title').textContent = calYear ? String(y) : monthName.charAt(0).toUpperCase() + monthName.slice(1);
  $('cal-title').setAttribute('aria-label', calYear ? `${y}, visa månaden` : `${monthFmt.format(first)}, visa hela året`);
  $('cal-head').classList.toggle('year-view', calYear);
  $('cal-next').disabled = calYear ? String(y) >= today.slice(0, 4) : calMonth >= today.slice(0, 7);
  $('cal-grid').classList.toggle('moods', moods);
  $('cal-grid').classList.toggle('weathers', weathers);

  const html = calGridHtml(calMonth, calYear);
  $('cal-grid').innerHTML = html;
  renderList();
  renderStats();
  if (calPanel === 'media') renderMediaAll();
  renderBackupNotice();
}

// Visar dagen i ett fönster ovanpå kalendern. Man bläddrar mellan dagar man skrivit,
// med pilarna eller genom att svepa i sidled.
function writtenNeighbors(key) {
  const keys = Object.keys(entries).sort();
  let prev = null;
  let next = null;
  for (const k of keys) {
    if (k < key) prev = k;
    else if (k > key && !next) next = k;
  }
  return { prev, next };
}

// Bilderna i full bredd under texten, ett tryck öppnar bilden i helskärm
function bigPhotos(list) {
  if (!list || !list.length) return '';
  return `<div class="reader-photos">${list.map((id) =>
    `<button type="button" data-photo="${escapeHtml(id)}" aria-label="Visa bilden i helskärm">
      <img src="${escapeHtml(photoUrl(id))}" data-id="${escapeHtml(id)}" alt="" loading="lazy"></button>`).join('')}</div>`;
}

// Under sidan i läsläget: humöret som en liten skala, vädret och vem man var med
const PEOPLE_TINTS = ['#c9826b', '#8aa37a', '#7f97b5', '#c2a35a', '#a58bb4', '#6fa3a0'];
const TRAINING_ICON = '<path d="M2 12h1"/> <path d="M6 8h-2a1 1 0 0 0 -1 1v6a1 1 0 0 0 1 1h2"/> <path d="M6 7v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1 -1v-10a1 1 0 0 0 -1 -1h-1a1 1 0 0 0 -1 1z"/> <path d="M9 12h6"/> <path d="M15 7v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1 -1v-10a1 1 0 0 0 -1 -1h-1a1 1 0 0 0 -1 1z"/> <path d="M18 8h2a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-2"/> <path d="M22 12h-1"/>';
const trainingText = (t) => (t.min ? `${t.type} ${t.min} min` : t.type);
// Ikoner för träningssorterna från Tabler Icons (MIT-licens, tabler.io/icons).
// Sorten känns igen på ord i namnet, annars blir det en skivstång.
const TRAINING_ICONS = [
  [/löpband|treadmill/, '<path d="M10 3a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M3 14l4 1l.5 -.5"/> <path d="M12 18v-3l-3 -2.923l.75 -5.077"/> <path d="M6 10v-2l4 -1l2.5 2.5l2.5 .5"/> <path d="M21 22a1 1 0 0 0 -1 -1h-16a1 1 0 0 0 -1 1"/> <path d="M18 21l1 -11l2 -1"/>'],
  [/löp|jogg/, '<path d="M13 4m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/> <path d="M4 17l5 1l.75 -1.5"/> <path d="M15 21l0 -4l-4 -3l1 -6"/> <path d="M7 12l0 -3l5 -1l3 3l3 1"/>'],
  [/promenad|gå|vandr/, '<path d="M13 4m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/> <path d="M7 21l3 -4"/> <path d="M16 21l-2 -4l-3 -3l1 -6"/> <path d="M6 12l2 -3l4 -1l3 3l3 1"/>'],
  [/cykl|spinning/, '<path d="M5 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/> <path d="M19 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/> <path d="M12 19l0 -4l-3 -3l5 -4l2 3l3 0"/> <path d="M17 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/>'],
  [/sim/, '<path d="M16 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/> <path d="M6 11l4 -2l3.5 3l-1.5 2"/> <path d="M3 16.75a2.4 2.4 0 0 0 1 .25a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 1 -.25"/>'],
  [/yoga/, '<path d="M12 4m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/> <path d="M4 20h4l1.5 -3"/> <path d="M17 20l-1 -5h-5l1 -7"/> <path d="M4 10l4 -1l4 -1l4 1.5l4 1.5"/>'],
  [/stretch|pilates|rörlighet/, '<path d="M16 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/> <path d="M5 20l5 -.5l1 -2"/> <path d="M18 20v-5h-5.5l2.5 -6.5l-5.5 1l1.5 2"/>'],
  [/gymnastik/, '<path d="M7 7a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M13 21l1 -9l7 -6"/> <path d="M3 11h6l5 1"/> <path d="M11.5 8.5l4.5 -3.5"/>'],
  [/fotboll/, '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/> <path d="M12 7l4.76 3.45l-1.76 5.55h-6l-1.76 -5.55z"/> <path d="M12 7v-4m3 13l2.5 3m-.74 -8.55l3.74 -1.45m-11.44 7.05l-2.56 2.95m.74 -8.55l-3.74 -1.45"/>'],
  [/padel|pingis|bordtennis/, '<path d="M12.718 20.713a7.64 7.64 0 0 1 -7.48 -12.755l.72 -.72a7.643 7.643 0 0 1 9.105 -1.283l2.387 -2.345a2.08 2.08 0 0 1 3.057 2.815l-.116 .126l-2.346 2.387a7.644 7.644 0 0 1 -1.052 8.864"/> <path d="M14 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/> <path d="M9.3 5.3l9.4 9.4"/>'],
  [/tennis|badminton|squash/, '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/> <path d="M6 5.3a9 9 0 0 1 0 13.4"/> <path d="M18 5.3a9 9 0 0 0 0 13.4"/>'],
  [/basket/, '<path d="M10 4a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M5 21l3 -3l.75 -1.5"/> <path d="M14 21v-4l-4 -3l.5 -6"/> <path d="M5 12l1 -3l4.5 -1l3.5 3l4 1"/> <path d="M18.5 16a.5 .5 0 1 0 0 -1a.5 .5 0 0 0 0 1z" fill="currentColor"/>'],
  [/volleyboll/, '<path d="M13 4a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M20.5 10a.5 .5 0 1 0 0 -1a.5 .5 0 0 0 0 1z" fill="currentColor"/> <path d="M2 16l5 1l.5 -2.5"/> <path d="M11.5 21l2.5 -5.5l-5.5 -3.5l3.5 -4l3 4l4 2"/>'],
  [/handboll/, '<path d="M13 21l3.5 -2l-4.5 -4l2 -4.5"/> <path d="M7 6l2 4l5 .5l4 2.5l2.5 3"/> <path d="M4 20l5 -1l1.5 -2"/> <path d="M15 7a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M9.5 5a.5 .5 0 1 0 0 -1a.5 .5 0 0 0 0 1z" fill="currentColor"/>'],
  [/dans|zumba/, '<path d="M3 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/> <path d="M13 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/> <path d="M9 17v-13h10v13"/> <path d="M9 8h10"/>'],
  [/skridsko/, '<path d="M5.905 5h3.418a1 1 0 0 1 .928 .629l1.143 2.856a3 3 0 0 0 2.207 1.83l4.717 .926a2.084 2.084 0 0 1 1.682 2.045v.714a1 1 0 0 1 -1 1h-13.895a1 1 0 0 1 -1 -1.1l.8 -8a1 1 0 0 1 1 -.9z"/> <path d="M3 19h17a1 1 0 0 0 1 -1"/> <path d="M9 15v4"/> <path d="M15 15v4"/>'],
  [/skid|längd|slalom|snowboard/, '<path d="M15 3a1 1 0 1 0 2 0a1 1 0 0 0 -2 0"/> <path d="M7 19l4 -2.5l-.5 -1.5"/> <path d="M16 21l-1 -6l-4.5 -3l3.5 -6"/> <path d="M7 9l1.5 -3h5.5l2 4l3 1"/> <path d="M3 17c.399 1.154 .899 1.805 1.5 1.951c6 1.464 10.772 2.262 13.5 2.927c1.333 .325 2.333 0 3 -.976"/>'],
];
function trainingIcon(type) {
  const t = (type || '').toLowerCase();
  const hit = TRAINING_ICONS.find(([re]) => re.test(t));
  return hit ? hit[1] : TRAINING_ICON;
}

// Humör, väder, personer och träning i läsläget, en rad var
function readerDetails(e, key) {
  const rows = [];
  if (e.mood) {
    rows.push(`<div class="rd-row" role="img" aria-label="Humör ${e.mood} av 10">${moodFace(e.mood)}<span class="rd-v">${e.mood} av 10</span></div>`);
  }
  if (e.training && e.training.length) {
    // En rad per pass, med ikonen för sorten
    for (const t of e.training) rows.push(`<div class="rd-row"><svg viewBox="0 0 24 24" aria-hidden="true">${trainingIcon(t.type)}</svg><span class="rd-v">${escapeHtml(trainingText(t))}</span></div>`);
  }
  if (e.weather) {
    const w = e.weather;
    const g = weatherGroup(w.code);
    const what = w.code == null ? '' : w.code === 0 ? 'Sol' : WEATHER_TEXT[w.code] || '';
    const temp = w.temp != null ? `${String(Math.round(w.temp)).replace('-', '\u2212')}\u00a0°C` : '';
    rows.push(`<div class="rd-row">${g != null ? `<svg viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg>` : ''}<span class="rd-v">${[temp, escapeHtml(what.toLowerCase())].filter(Boolean).join(', ')}</span></div>`);
  }
  if (e.people && e.people.length) {
    rows.push(`<div class="rd-row"><svg viewBox="0 0 24 24" aria-hidden="true">${PEOPLE_ICON}</svg><span class="rd-v">${escapeHtml(joinNames(e.people))}</span></div>`);
  }
  return rows.length ? `<div class="rd-details">${rows.join('')}</div>` : '';
}

function readerInfo(e) {
  let html = '';
  if (e.mood) {
    // Samma färgskala som när man väljer humör, med knappen där dagen hamnade
    html += `<div class="ri-mood" role="img" aria-label="Humör ${e.mood} av 10"><span class="ri-track"></span>
      <span class="ri-thumb" data-m="${e.mood}" style="--m: var(--m${e.mood}); left: ${((e.mood - 1) / 9) * 100}%">${e.mood}</span></div>`;
  }
  const cells = [];
  let all = '';
  if (e.weather) {
    const g = weatherGroup(e.weather.code);
    const temp = e.weather.temp != null ? `${String(Math.round(e.weather.temp)).replace('-', '−')}°` : '';
    const what = e.weather.code != null ? (e.weather.code === 0 ? 'Sol' : WEATHER_TEXT[e.weather.code] || '') : '';
    cells.push(`<div class="ri-cell">${g != null ? `<svg class="ri-wx" viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg>` : ''}
      <div>${temp ? `<div class="ri-big">${temp}</div>` : ''}${what ? `<div class="ri-small">${escapeHtml(what)}</div>` : ''}</div></div>`);
  }
  if (e.people && e.people.length) {
    const tint = (n) => PEOPLE_TINTS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % PEOPLE_TINTS.length];
    // Högst tre cirklar. Med fler personer blir den sista en cirkel med resten och texten antalet.
    const many = e.people.length > 3;
    const shown = many ? e.people.slice(0, 2) : e.people;
    const rest = e.people.length - shown.length;
    const faces = shown.map((n) => `<span class="ri-face" style="background: ${tint(n)}">${escapeHtml(n.charAt(0).toUpperCase())}</span>`).join('') +
      (many ? `<span class="ri-face ri-more">+${rest}</span>` : '');
    const names = many ? `${e.people.length} personer` : escapeHtml(joinNames(e.people));
    // Ett tryck visar alla som var med
    cells.push(`<button type="button" class="ri-cell ri-people" aria-expanded="false"><span class="ri-faces" aria-hidden="true">${faces}</span>
      <span class="ri-small ri-names">Med ${names}</span></button>`);
    all = `<div class="ri-all" hidden>${e.people.map((n) => `<span class="ri-person"><span class="ri-face" style="background: ${tint(n)}">${escapeHtml(n.charAt(0).toUpperCase())}</span>${escapeHtml(n)}</span>`).join('')}</div>`;
  }
  if (cells.length) html += `<div class="ri-row${cells.length > 1 ? ' two' : ''}">${cells.join('')}</div>${all}`;
  return html ? `<div class="reader-info">${html}</div>` : '';
}

// Varje dag är en egen papperslapp som man sveper mellan, som korten i flödet.
// Stäng och bokmärket ligger på lappen så att de följer med när man sveper.
const READER_TILTS = [-0.7, 0.5, -0.3, 0.8, -0.5];
function readerPane(key) {
  const e = entries[key];
  const d = parseKey(key);
  const tilt = READER_TILTS[d.getDate() % READER_TILTS.length];
  const tools = `<header class="post-head reader-tools">${e ? starBtn(key) : ''}<button type="button" class="icon close-x reader-x" aria-label="Stäng"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>`;
  const margin = `<div class="post-margin"><span class="when"><b>${d.getDate()}</b><span>${WEEKDAY_CAP[d.getDay()].slice(0, 3).toLowerCase()}</span></span></div>`;
  const body = e ? `${readerTop(key)}
        ${e.text ? `<div class="prose">${Paper.mdToHtml(e.text)}</div>` : ''}
        ${(e.media || []).map((f, i) => `<button type="button" class="reader-film post-film-wrap" data-key="${key}" data-i="${i}"><span class="post-film">${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : ''}
          <span class="pf-text"><span class="pf-kind">${kindIcon(f.kind)}${KINDS[f.kind]}</span><span class="pf-title">${escapeHtml(f.title || 'Utan titel')}</span></span>${f.rating ? starsHtml(f.rating) : ''}</span></button>
`).join('')}
        ${bigPhotos(e.photos)}
        ${readerDetails(e, key)}
        <div class="reader-foot"><button type="button" class="link reader-edit" data-key="${key}">Redigera dagen</button></div>`
    : `${readerTop(key)}
        <p class="empty">Inget skrivet den här dagen.</p>
        <div class="reader-foot"><button type="button" class="link reader-edit" data-key="${key}">Skriv för den här dagen</button></div>`;
  return `<div class="reader-pane" data-key="${key}">
    <article class="post reader-card${key === todayKey() ? ' today' : ''}" style="rotate: ${tilt}deg">
      ${tools}
      ${margin}
      <div class="post-body">
        ${body}
      </div>
    </article>
  </div>`;
}

let readerKey = null;

function showReaderDay(key, fresh) {
  readerKey = key;
  const { prev, next } = writtenNeighbors(key);
  const keys = [prev, key, next].filter(Boolean);
  const track = $('reader-track');
  // Lapparna som redan finns återanvänds, annars blinkar de till efter varje svepning
  const have = fresh ? new Map() : new Map([...track.children].map((p) => [p.dataset.key, p]));
  track.replaceChildren(...keys.map((k) => {
    if (have.has(k)) return have.get(k);
    const t = document.createElement('template');
    t.innerHTML = readerPane(k).trim();
    return t.content.firstElementChild;
  }));
  // Panelen för dagen läggs i mitten så att man kan svepa åt båda hållen
  track.scrollLeft = keys.indexOf(key) * track.clientWidth;
  $('reader-title').textContent = shortDate(key);
  $('reader-star').innerHTML = entries[key] ? starBtn(key) : '';
  $('reader-prev').disabled = !prev;
  $('reader-next').disabled = !next;

  calSel = key;
  if (key.slice(0, 7) !== calMonth) calMonth = key.slice(0, 7);
  renderCal();
}

function openReader(key) {
  const reader = $('reader');
  if (reader.showModal) { if (!reader.open) reader.showModal(); }
  else reader.setAttribute('open', '');
  showReaderDay(key, true);
  // Lappen hoppar fram bara när rutan öppnas, inte när man sveper
  reader.classList.add('opening');
  setTimeout(() => reader.classList.remove('opening'), 200);
}

function stepReader(dir) {
  const { prev, next } = writtenNeighbors(readerKey);
  const target = dir < 0 ? prev : next;
  if (!target) return;
  const pane = $('reader-track').querySelector(`[data-key="${target}"]`);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (pane && !reduce) {
    $('reader-track').scrollTo({ left: pane.offsetLeft, behavior: 'smooth' });
  } else {
    showReaderDay(target);
  }
}

// När svepningen har stannat byts dagen om den hamnat på en annan panel
let snapTimer = null;
function onReaderScroll() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    const track = $('reader-track');
    const w = track.clientWidth;
    if (!w) return;
    const pane = track.children[Math.round(track.scrollLeft / w)];
    if (pane && pane.dataset.key !== readerKey) showReaderDay(pane.dataset.key);
  }, 120);
}

// Ett tryck på en film, serie eller bok visar den för läsning. Ändra öppnar fönstret för att redigera.
/* Rutan med vilka man var med, från personerna i flödet */
const peopleView = $('people-view');
function openPeopleView(key) {
  const e = entries[key];
  if (!e || !e.people || !e.people.length) return;
  $('pv-date').textContent = `${WEEKDAY_CAP[parseKey(key).getDay()]} ${shortDate(key)}`;
  $('pv-list').innerHTML = e.people.map((n) => `<li>${escapeHtml(n)}</li>`).join('');
  if (peopleView.showModal) peopleView.showModal();
  else peopleView.setAttribute('open', '');
}
function closePeopleView() {
  if (peopleView.close) peopleView.close();
  else peopleView.removeAttribute('open');
}
$('pv-close').addEventListener('click', closePeopleView);
peopleView.addEventListener('click', (ev) => { if (ev.target === peopleView) closePeopleView(); });

const filmView = $('film-view');
let filmViewing = null;
function openFilmView(key, i, item, id) {
  const f = item || ((entries[key] && entries[key].media) || [])[i];
  if (!f) return;
  filmViewing = { key, i, id };
  $('fv-kind').innerHTML = kindIcon(f.kind) + KINDS[f.kind];
  $('fv-title').textContent = f.title || 'Utan titel';
  $('fv-date').textContent = key ? shortDate(key) : '';
  $('fv-date').hidden = !key;
  $('fv-rating').innerHTML = f.rating ? starsHtml(f.rating) : '';
  $('fv-review').textContent = f.review;
  $('fv-review').hidden = !f.review;
  $('fv-cover').hidden = !f.cover;
  if (f.cover) $('fv-cover').src = photoUrl(f.cover);
  if (filmView.showModal) filmView.showModal();
  else filmView.setAttribute('open', '');
}
function closeFilmView() {
  if (filmView.close) filmView.close();
  else filmView.removeAttribute('open');
}
$('fv-close').addEventListener('click', closeFilmView);
filmView.addEventListener('click', (ev) => { if (ev.target === filmView) closeFilmView(); });
$('fv-edit').addEventListener('click', () => {
  const { key, i, id } = filmViewing;
  closeFilmView();
  if (id) {
    openShelfFilm(id);
    return;
  }
  if ($('reader').open) closeReader();
  if (!daySheet.hidden && current === key) {
    openFilm(i);
  } else {
    go(`#/dag/${key}`);
    setTimeout(() => openFilm(i), 60);
  }
});
// Personerna i läsläget fälls ut och ihop
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('.ri-people');
  if (!b) return;
  const list = b.closest('.reader-info').querySelector('.ri-all');
  const open = list.hidden;
  list.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('.reader-film[data-i]');
  if (b) openFilmView(b.dataset.key, Number(b.dataset.i));
});

function closeReader() {
  const reader = $('reader');
  if (reader.close) reader.close();
  else reader.removeAttribute('open');
}

/* Svit och statistik */

// Svit: dagar i rad med inlägg. Nuvarande räknas från idag, eller från igår
// om dagens inlägg inte är skrivet än, så att sviten inte bryts på morgonen.
function streaks() {
  const keys = Object.keys(entries).sort();
  let longest = 0;
  let longestEnd = null;
  let run = 0;
  let prev = null;
  for (const k of keys) {
    run = prev && shiftKey(prev, 1) === k ? run + 1 : 1;
    if (run > longest) {
      longest = run;
      longestEnd = k;
    }
    prev = k;
  }
  const today = todayKey();
  let d = entries[today] ? today : shiftKey(today, -1);
  let current = 0;
  while (entries[d]) {
    current++;
    d = shiftKey(d, -1);
  }
  return { current, longest, longestEnd, todayDone: !!entries[today] };
}

const dagar = (n) => `${n} ${n === 1 ? 'dag' : 'dagar'}`;

function renderStreak() {
  const s = streaks();
  const el = $('streak');
  if (current !== todayKey() || s.current < 2) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = s.todayDone
    ? `${s.current} dagar i rad`
    : `${s.current} dagar i rad. Skriv idag för att hålla sviten.`;
}

const fmtDec = (n) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
const monthOnlyFmt = new Intl.DateTimeFormat('sv-SE', { month: 'long' });
const monthShortFmt = new Intl.DateTimeFormat('sv-SE', { month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('sv-SE', { weekday: 'long' });

function shiftYm(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthMoods(ym) {
  return Object.keys(entries).filter((k) => k.slice(0, 7) === ym && entries[k].mood)
    .map((k) => entries[k].mood);
}

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Statistiken gäller senaste veckan, månaden eller året som kalendern visar, eller hela dagboken
const PERIOD_KEY = 'dagbok.statperiod';
let statPeriod = 'month';
try {
  const p = localStorage.getItem(PERIOD_KEY);
  if (p === 'week' || p === 'year' || p === 'all') statPeriod = p;
} catch {}

function weekRange(start) {
  const a = parseKey(start);
  const b = parseKey(shiftKey(start, 6));
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${dayPartFmt.format(b)}`
    : `${dayPartFmt.format(a)}–${dayPartFmt.format(b)}`;
}


/* Vilken vecka, månad eller år statistiken gäller. 'latest' är de senaste 7 eller 30 dagarna
   eller de senaste tolv månaderna, annars en bestämd vecka (måndagens datum), månad eller år. */
const SEL_KEY = 'dagbok.statval';
let statSel = { week: 'latest', month: 'latest', year: 'latest' };
try { Object.assign(statSel, JSON.parse(localStorage.getItem(SEL_KEY) || '{}')); } catch {}
const mondayOf = (k) => shiftKey(k, -((parseKey(k).getDay() + 6) % 7));
// Veckonummer enligt ISO, som i svenska almanackor
function weekNumber(k) {
  const d = parseKey(k);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
// Dagarna som Vecka och Månad visar
function statDays() {
  const sel = statSel[statPeriod];
  if (statPeriod === 'week') {
    const start = sel === 'latest' ? shiftKey(todayKey(), -6) : sel;
    return [...Array(7)].map((_, i) => shiftKey(start, i));
  }
  if (sel === 'latest') return [...Array(30)].map((_, i) => shiftKey(todayKey(), i - 29));
  const [y, m] = sel.split('-').map(Number);
  return [...Array(new Date(y, m, 0).getDate())].map((_, i) => `${sel}-${pad(i + 1)}`);
}
// Månaderna som År visar
function statMonths() {
  const sel = statSel.year;
  if (sel === 'latest') return [...Array(12)].map((_, i) => shiftYm(todayKey().slice(0, 7), i - 11));
  return [...Array(12)].map((_, i) => `${sel}-${pad(i + 1)}`);
}
function periodKeys(period) {
  const all = Object.keys(entries).sort();
  if (period === 'all') return all;
  if (period === 'year') {
    const ms = new Set(statMonths());
    return all.filter((k) => ms.has(k.slice(0, 7)));
  }
  const days = statDays();
  return all.filter((k) => k >= days[0] && k <= days[days.length - 1]);
}
// Namnet på det som är valt, i menyn och i diagrammens rubriker
function selLabel(period, sel) {
  if (sel === 'latest') return { week: 'Senaste 7 dagarna', month: 'Senaste 30 dagarna', year: 'Senaste 12 månaderna' }[period];
  if (period === 'week') {
    const y = parseKey(sel).getFullYear();
    return `Vecka ${weekNumber(sel)}, ${weekRange(sel)}${String(y) !== todayKey().slice(0, 4) ? ` ${y}` : ''}`;
  }
  if (period === 'month') return cap(monthFmt.format(parseKey(sel + '-01')));
  return sel;
}
// Valen i menyn: det senaste först, sedan varje vecka, månad eller år som har inlägg, nyast först
function selOptions(period) {
  const keys = Object.keys(entries).sort().reverse();
  const of = period === 'week' ? mondayOf : period === 'month' ? (k) => k.slice(0, 7) : (k) => k.slice(0, 4);
  return ['latest', ...new Set(keys.map(of))];
}
function renderSelMenu() {
  const show = statPeriod !== 'all';
  $('range-pick').hidden = !show;
  if (!show) return;
  const opts = selOptions(statPeriod);
  if (!opts.includes(statSel[statPeriod])) statSel[statPeriod] = 'latest';
  const cur = statSel[statPeriod];
  $('range-cur').textContent = selLabel(statPeriod, cur);
  $('stat-range').innerHTML = opts.map((o) => `<button type="button" class="pill" role="radio" data-sel="${o}" aria-checked="${o === cur}">${escapeHtml(selLabel(statPeriod, o))}</button>`).join('');
}

const moodsOf = (keys) => keys.map((k) => entries[k].mood).filter(Boolean);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function renderStats() {
  renderSelMenu();
  const keys = periodKeys(statPeriod);

  document.querySelectorAll('#stat-period .pill').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.period === statPeriod));
    b.tabIndex = b.dataset.period === statPeriod ? 0 : -1;
  });
  // Fältet visar vald period med samma ikon som i menyn
  const curBtn = document.querySelector(`#stat-period [data-period="${statPeriod}"]`);
  $('period-cur').innerHTML = curBtn ? curBtn.innerHTML : '';

  // Datumen står ut när det senaste är valt, annars syns perioden redan i valet
  const latestDays = (statPeriod === 'week' || statPeriod === 'month') && statSel[statPeriod] === 'latest';
  $('month-stats-title').hidden = !latestDays;
  if (latestDays) {
    const d = statDays();
    $('month-stats-title').textContent = statPeriod === 'week' ? weekRange(d[0]) : `${shortDate(d[0])}–${shortDate(d[d.length - 1])}`;
  }

  $('stats-body').hidden = !keys.length;
  $('stats-empty').hidden = !!keys.length;
  if (!keys.length) {
    $('stats-empty').textContent = statPeriod === 'all' ? 'Inget skrivet ännu.' : 'Inget skrivet under perioden.';
    return;
  }

  const facts = [];
  const moods = moodsOf(keys);

  if (moods.length) {

    // Bästa månad för år och totalt, bara månader med minst fem dagar med humör
    if (statPeriod === 'year' || statPeriod === 'all') {
      const byMonth = {};
      for (const k of keys) {
        if (entries[k].mood) (byMonth[k.slice(0, 7)] = byMonth[k.slice(0, 7)] || []).push(entries[k].mood);
      }
      const best = Object.entries(byMonth).filter(([, v]) => v.length >= 5)
        .map(([m, v]) => [m, avg(v)]).sort((x, y) => y[1] - x[1])[0];
      if (best) {
        const d = parseKey(best[0] + '-01');
        const label = statPeriod === 'year' ? monthOnlyFmt.format(d) : monthFmt.format(d);
        facts.push(['Bästa månad', `${cap(label)}, snitt ${fmtDec(best[1])}`]);
      }
    }

    // Bästa och sämsta veckodag, bara veckodagar med minst två inlägg räknas
    const byDay = {};
    for (const k of keys) {
      const e = entries[k];
      if (!e.mood) continue;
      const wd = parseKey(k).getDay();
      (byDay[wd] = byDay[wd] || []).push(e.mood);
    }
    const days = Object.entries(byDay).filter(([, v]) => v.length >= 2)
      .map(([wd, v]) => [Number(wd), avg(v)]).sort((x, y) => y[1] - x[1]);
    const dayName = (wd) => `${cap(weekdayFmt.format(new Date(2026, 0, 4 + wd)))}ar`;
    if (days.length) facts.push(['Bästa veckodag', `${dayName(days[0][0])}, snitt ${fmtDec(days[0][1])}`]);
    // Sämsta visas bara när den skiljer sig från den bästa
    const worstDay = days[days.length - 1];
    if (days.length >= 2 && worstDay[1] < days[0][1]) facts.push(['Sämsta veckodag', `${dayName(worstDay[0])}, snitt ${fmtDec(worstDay[1])}`]);

  }

  // Den man oftast har varit med under perioden, om någon finns med minst två dagar
  const met = {};
  for (const k of keys) {
    for (const n of entries[k].people || []) met[n] = (met[n] || 0) + 1;
  }
  const top = Object.entries(met).sort((a, b) => b[1] - a[1])[0];
  // Övrigt: personer, träning och underhållning under perioden
  const other = [];
  if (top && top[1] >= 2) other.push(['Oftast med', `${top[0]}, ${dagar(top[1])}`]);

  // Träning under perioden, under en egen rubrik
  const passes = keys.flatMap((k) => entries[k].training || []);
  const tf = [];
  if (passes.length) {
    const hm = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
    const mins = passes.reduce((sum, t) => sum + (t.min || 0), 0);
    const trainDays = keys.filter((k) => (entries[k].training || []).length);
    tf.push(['Pass', `${passes.length} pass på ${dagar(trainDays.length)}`]);
    if (mins) tf.push(['Sammanlagt', hm(mins)]);
    // Vanligaste träningen, och hur mycket tid den fått
    const byType = {};
    for (const t of passes) {
      const k = t.type.toLowerCase();
      byType[k] = byType[k] || { name: t.type, n: 0, min: 0 };
      byType[k].n++;
      byType[k].min += t.min || 0;
    }
    const types = Object.values(byType).sort((x, y) => y.n - x.n || y.min - x.min);
    tf.push(['Vanligast', `${types[0].name}, ${types[0].n} pass${types[0].min ? `, ${hm(types[0].min)}` : ''}`]);
    if (types.length > 1) tf.push(['Per sort', joinNames(types.map((t) => `${t.name} ${t.n}`))]);
    // Humöret på dagar med och utan träning, när det finns minst två dagar av varje
    const moodOf = (list) => list.map((k) => entries[k].mood).filter(Boolean);
    const withT = moodOf(trainDays);
    const without = moodOf(keys.filter((k) => !(entries[k].training || []).length));
    if (withT.length >= 2 && without.length >= 2) {
      const avg = (v) => v.reduce((x, y) => x + y, 0) / v.length;
      tf.push(['Humör', `${fmtDec(avg(withT))} med träning, ${fmtDec(avg(without))} utan`]);
    }
  }
  $('training-facts').innerHTML = tf.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('');
  $('st-training').hidden = !tf.length;

  // Underhållning under perioden
  const seen = { film: 0, serie: 0, bok: 0, spel: 0, forestallning: 0 };
  for (const k of keys) {
    for (const f of entries[k].media || []) seen[f.kind]++;
  }
  const seenText = Object.entries(seen).filter(([, n]) => n)
    .map(([kind, n]) => `${n} ${KIND_COUNT[kind][n === 1 ? 0 : 1]}`);
  if (seenText.length) other.push(['Underhållning', joinNames(seenText)]);
  $('other-facts').innerHTML = other.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('');
  $('st-other').hidden = !other.length;


  $('facts').innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('');
  $('facts').hidden = !facts.length;

  // Fördelning av humöret, en stapel med tio delar
  const counts = Array.from({ length: 10 }, (_, i) => moods.filter((x) => x === i + 1).length);
  $('distr').hidden = !moods.length;
  $('distr-bar').innerHTML = counts.map((c, i) => (c
    ? `<span style="--m: var(--m${i + 1}); flex-grow: ${c}" title="Humör ${i + 1}: ${dagar(c)}">${c}</span>`
    : '')).join('');
  $('distr').setAttribute('aria-label', 'Humör: ' + counts.map((c, i) => `${c} med ${i + 1}`).join(', '));

  renderTrend();
  renderWeatherStats(keys);
}

/* Väder och temperatur under perioden */

const WX_NAME = { 0: 'Sol', 2: 'Halvklart', 3: 'Mulet', 45: 'Dimma', 63: 'Regn', 73: 'Snö', 95: 'Åska', 1000: 'Storm' };
const fmtTemp = (t, dec) => `${(dec ? fmtDec(t) : String(Math.round(t))).replace('-', '−')} °C`;

function renderWeatherStats(keys) {
  const withWx = keys.filter((k) => entries[k].weather);
  $('wx-stats').hidden = !withWx.length;
  if (!withWx.length) return;

  // Hur många dagar av varje sorts väder, vanligast först
  const groups = {};
  for (const k of withWx) {
    const g = weatherGroup(entries[k].weather.code);
    if (g != null) (groups[g] = groups[g] || []).push(k);
  }
  const order = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
  $('wx-chips').innerHTML = order.map((g) => `<span class="wx-chip" role="img" aria-label="${WX_NAME[g]}, ${dagar(groups[g].length)}" title="${WX_NAME[g]}"><svg viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg><b>${groups[g].length} d</b></span>`).join('');

  const facts = [];
  const temps = withWx.filter((k) => entries[k].weather.temp != null);
  if (temps.length) {
    const t = (k) => entries[k].weather.temp;
    const avgT = temps.reduce((s, k) => s + t(k), 0) / temps.length;
    const warm = temps.reduce((a, k) => (t(k) > t(a) ? k : a));
    const cold = temps.reduce((a, k) => (t(k) < t(a) ? k : a));
    facts.push(['Snittemperatur', fmtTemp(avgT, true)]);
    if (temps.length > 1) {
      facts.push(['Varmast', `${fmtTemp(t(warm))}, ${shortDate(warm)}`]);
      facts.push(['Kallast', `${fmtTemp(t(cold))}, ${shortDate(cold)}`]);
    }
  }
  // Snitthumöret i varje sorts väder som har dagar med humör
  const byWx = order.map((g) => [g, groups[g].map((k) => entries[k].mood).filter(Boolean)]).filter(([, m]) => m.length);
  if (byWx.length) {
    const avgOf = (m) => m.reduce((s, x) => s + x, 0) / m.length;
    byWx.sort((a, b) => avgOf(b[1]) - avgOf(a[1]));
    // Snitthumöret för varje sorts väder, bäst först, med humörets färg som en prick
    const html = byWx.map(([g, m]) => {
      const avg = avgOf(m);
      return `<span class="wx-mood" role="img" aria-label="${WX_NAME[g]}, snitthumör ${fmtDec(avg)}" title="${WX_NAME[g]}"><svg viewBox="0 0 24 24" aria-hidden="true">${WEATHER_ICONS[g]}</svg><i style="--m: var(--m${Math.min(10, Math.max(1, Math.round(avg)))})"></i>${fmtDec(avg)}</span>`;
    }).join('');
    facts.push(['Humör efter väder', html, true]);
  }
  $('wx-facts').innerHTML = facts.map(([k, v, raw]) => `<dt>${k}</dt><dd${raw ? ' class="wx-moods"' : ''}>${raw ? v : escapeHtml(v)}</dd>`).join('');
  renderTempTrend();
}

// Färgen för en temperatur, från blått när det är kallt till rött när det är varmt
const TEMP_COLORS = [[-15, '#3a63c8'], [-5, '#4a95dc'], [0, '#62bdd3'], [7, '#93cc8a'], [13, '#e6c34e'], [19, '#ee9840'], [27, '#d6553a']];

// Varje månad är en stapel från kallaste till varmaste dagen, färgad efter temperaturen
// på varje höjd, med snittet som en prick och siffran ovanför
function renderTempMonths(data) {
  const shown = data.filter((d) => d.v != null);
  $('temp-mode').hidden = true;
  // En enda stapel räcker, till exempel första året under Totalt
  $('temp-title').hidden = !shown.length;
  if (!shown.length) {
    $('temp-trend').innerHTML = '';
    return;
  }
  const W = 340;
  const H = 168;
  const x0 = 26;
  const x1 = W - 6;
  const top = 26;
  const bottom = H - 22;
  let lo = Math.floor(Math.min(...shown.map((d) => d.lo)) / 5) * 5;
  let hi = Math.ceil(Math.max(...shown.map((d) => d.hi)) / 5) * 5;
  if (hi === lo) hi = lo + 5;
  const yOf = (v) => top + ((hi - v) * (bottom - top)) / (hi - lo);
  const step = (x1 - x0) / data.length;
  const xOf = (i) => x0 + (i + 0.5) * step;
  const w = Math.min(16, step * 0.5);
  const tight = data.length > 6;
  const fmt = (v) => `${fmtDec(v).replace('-', '−')}${tight ? '' : '°'}`;
  // En gradient över hela höjden, så att varje stapel får färgen för sin temperatur
  const stops = TEMP_COLORS.map(([t, c]) => `<stop offset="${Math.max(0, Math.min(1, (hi - t) / (hi - lo))).toFixed(3)}" stop-color="${c}"/>`).reverse().join('');
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${$('temp-title').textContent}"><defs><linearGradient id="temp-grad" gradientUnits="userSpaceOnUse" x1="0" y1="${yOf(hi)}" x2="0" y2="${yOf(lo)}">${stops}</linearGradient></defs>`;
  // Stödlinjer på jämna tal, så att nollan alltid finns med när den ryms
  const gstep = hi - lo > 20 ? 10 : 5;
  for (let v = Math.ceil(lo / gstep) * gstep; v <= hi; v += gstep) {
    svg += `<line class="gl${v === 0 ? ' zero' : ''}" x1="${x0}" x2="${x1}" y1="${yOf(v)}" y2="${yOf(v)}"/>`;
    svg += `<text class="lbl" x="${x0 - 6}" y="${yOf(v) + 3.5}" text-anchor="end">${String(v).replace('-', '−')}°</text>`;
  }
  data.forEach((d, i) => {
    const x = xOf(i);
    if (d.v != null) {
      const yTop = yOf(d.hi);
      const h = Math.max(w, yOf(d.lo) - yTop);
      const y = Math.min(yTop, yOf(d.v) - w / 2);
      svg += `<rect class="tbar" x="${(x - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${(w / 2).toFixed(1)}" fill="url(#temp-grad)" style="animation-delay: ${Math.round(i * Math.min(40, 360 / data.length))}ms"><title>${d.name}: snitt ${fmtTemp(d.v, true)}, ${fmtTemp(d.lo, true)} till ${fmtTemp(d.hi, true)}</title></rect>`;
      svg += `<circle class="tavg" cx="${x}" cy="${yOf(d.v)}" r="${Math.max(2.5, w / 2 - 3)}"/>`;
      svg += `<text class="tval${tight ? ' sm' : ''}" x="${x}" y="${y - 5}" text-anchor="middle">${fmt(d.v)}</text>`;
    }
    if (d.label) svg += `<text class="lbl" x="${x}" y="${H - 4}" text-anchor="middle">${d.label}</text>`;
  });
  $('temp-trend').innerHTML = svg + '</svg>';
}

// Varje dag är en stapel från nollan upp till dagens temperatur, eller ner vid minusgrader,
// i samma färger som månaderna. Siffran står ovanför när det är få dagar.
// Temperatur per dag som staplar eller som en linje med fylld yta. Valet sparas.
const TEMP_MODE_KEY = 'dagbok.tempvy';
let tempMode = 'bars';
try { if (localStorage.getItem(TEMP_MODE_KEY) === 'line') tempMode = 'line'; } catch {}
$('temp-mode').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tmode]');
  if (!b || b.dataset.tmode === tempMode) return;
  tempMode = b.dataset.tmode;
  try { localStorage.setItem(TEMP_MODE_KEY, tempMode); } catch {}
  renderTempTrend();
});
// Mjuk kurva genom punkterna
function smoothPath(pts) {
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1];
    const [c, e] = pts[i];
    const m = (a + c) / 2;
    d += ` C${m.toFixed(1)} ${b.toFixed(1)} ${m.toFixed(1)} ${e.toFixed(1)} ${c.toFixed(1)} ${e.toFixed(1)}`;
  }
  return d;
}
function renderTempDays(data) {
  const shown = data.filter((d) => d.v != null);
  $('temp-title').hidden = shown.length < 2;
  $('temp-mode').hidden = shown.length < 2;
  $('temp-mode').querySelectorAll('[data-tmode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tmode === tempMode)));
  if (shown.length < 2) {
    $('temp-trend').innerHTML = '';
    return;
  }
  const W = 340;
  const H = 168;
  const x0 = 26;
  const x1 = W - 6;
  const top = 24;
  const bottom = H - 22;
  let lo = Math.min(0, Math.floor(Math.min(...shown.map((d) => d.v)) / 5) * 5);
  let hi = Math.max(0, Math.ceil(Math.max(...shown.map((d) => d.v)) / 5) * 5);
  if (hi === lo) hi = lo + 5;
  const yOf = (v) => top + ((hi - v) * (bottom - top)) / (hi - lo);
  const step = (x1 - x0) / data.length;
  const xOf = (i) => x0 + (i + 0.5) * step;
  const w = Math.min(14, step * 0.6);
  const few = data.length <= 7;
  const stops = TEMP_COLORS.map(([t, c]) => `<stop offset="${Math.max(0, Math.min(1, (hi - t) / (hi - lo))).toFixed(3)}" stop-color="${c}"/>`).reverse().join('');
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Temperatur per dag"><defs><linearGradient id="temp-grad-d" gradientUnits="userSpaceOnUse" x1="0" y1="${yOf(hi)}" x2="0" y2="${yOf(lo)}">${stops}</linearGradient></defs>`;
  const gstep = hi - lo > 20 ? 10 : 5;
  for (let v = Math.ceil(lo / gstep) * gstep; v <= hi; v += gstep) {
    svg += `<line class="gl${v === 0 ? ' zero' : ''}" x1="${x0}" x2="${x1}" y1="${yOf(v)}" y2="${yOf(v)}"/>`;
    svg += `<text class="lbl" x="${x0 - 6}" y="${yOf(v) + 3.5}" text-anchor="end">${String(v).replace('-', '−')}°</text>`;
  }
  if (tempMode === 'line') {
    // Linjen går vidare över dagar utan väder. Ytan mellan linjen och nollan fylls svagt.
    const runs = [data.map((d, i) => (d.v == null ? null : [xOf(i), yOf(d.v)])).filter(Boolean)];
    const z = yOf(0).toFixed(1);
    svg += '<g class="tline">';
    for (const r of runs) {
      if (r.length === 1) {
        svg += `<circle cx="${r[0][0].toFixed(1)}" cy="${r[0][1].toFixed(1)}" r="2.5" fill="url(#temp-grad-d)"/>`;
        continue;
      }
      const p = smoothPath(r);
      svg += `<path class="tarea" d="${p} L${r[r.length - 1][0].toFixed(1)} ${z} L${r[0][0].toFixed(1)} ${z} Z" fill="url(#temp-grad-d)"/>`;
      svg += `<path class="tstroke" d="${p}" stroke="url(#temp-grad-d)"/>`;
    }
    svg += '</g>';
    data.forEach((d, i) => {
      const x = xOf(i);
      if (d.v != null) {
        svg += `<rect class="thit" x="${(x - step / 2).toFixed(1)}" y="${top}" width="${step.toFixed(1)}" height="${bottom - top}"><title>${d.name}: ${fmtTemp(d.v, true)}</title></rect>`;
        if (few) svg += `<text class="tval" x="${x}" y="${(yOf(d.v) + (d.v >= 0 ? -7 : 15)).toFixed(1)}" text-anchor="middle">${fmtDec(d.v).replace('-', '−')}°</text>`;
      }
      if (d.label) svg += `<text class="lbl" x="${x}" y="${H - 4}" text-anchor="middle">${d.label}</text>`;
    });
    $('temp-trend').innerHTML = svg + '</svg>';
    return;
  }
  data.forEach((d, i) => {
    const x = xOf(i);
    if (d.v != null) {
      // Stapeln går från nollan och är minst lika hög som den är bred.
      // Den avrundade siffran styr riktningen, 0,0° blir en prick på nollstrecket.
      const r = Math.round(d.v * 10) / 10 || 0;
      let y1 = Math.min(yOf(0), yOf(r));
      let y2 = Math.max(yOf(0), yOf(r));
      if (y2 - y1 < w) {
        if (r > 0) y1 = y2 - w;
        else if (r < 0) y2 = y1 + w;
        else { y1 = yOf(0) - w / 2; y2 = yOf(0) + w / 2; }
      }
      svg += `<rect class="tbar${r < 0 ? ' neg' : ''}" x="${(x - w / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${w.toFixed(1)}" height="${(y2 - y1).toFixed(1)}" rx="${(w / 2).toFixed(1)}" fill="url(#temp-grad-d)" style="animation-delay: ${Math.round(i * Math.min(40, 360 / data.length))}ms"><title>${d.name}: ${fmtTemp(d.v, true)}</title></rect>`;
      if (few) svg += `<text class="tval" x="${x}" y="${(r >= 0 ? y1 - 5 : y2 + 12).toFixed(1)}" text-anchor="middle">${fmtDec(r).replace('-', '−')}°</text>`;
    }
    if (d.label) svg += `<text class="lbl" x="${x}" y="${H - 4}" text-anchor="middle">${d.label}</text>`;
  });
  $('temp-trend').innerHTML = svg + '</svg>';
}

// Temperatur per dag för vecka och månad, per månad för år och totalt
function renderTempTrend() {
  const tempOf = (k) => (entries[k] && entries[k].weather && entries[k].weather.temp != null ? entries[k].weather.temp : null);
  if (statPeriod === 'week' || statPeriod === 'month') {
    const days = statDays();
    const data = days.map((k, i) => ({ v: tempOf(k), label: dayLabel(k, i), name: shortDate(k) }));
    $('temp-title').textContent = 'Temperatur per dag';
    renderTempDays(data);
    return;
  }
  // Totalt har ett år per stapel, År och de senaste tolv månaderna en månad per stapel
  if (statPeriod === 'all') {
    const first = Object.keys(entries).sort()[0];
    const end = Number(todayKey().slice(0, 4));
    const data = [];
    for (let y = first ? Math.min(Number(first.slice(0, 4)), end) : end; y <= end; y++) {
      const ts = Object.keys(entries).filter((k) => k.startsWith(`${y}-`)).map(tempOf).filter((x) => x != null);
      data.push({
        v: ts.length ? ts.reduce((s, x) => s + x, 0) / ts.length : null,
        lo: ts.length ? Math.min(...ts) : null,
        hi: ts.length ? Math.max(...ts) : null,
        label: String(y),
        name: String(y),
      });
    }
    if (data.length > 8) data.forEach((d, i) => { if (i % 2 && i !== data.length - 1) d.label = ''; });
    $('temp-title').textContent = 'Temperatur per år';
    renderTempMonths(data);
    return;
  }
  const data = trendMonths().map((ym) => {
    const ts = Object.keys(entries).filter((k) => k.slice(0, 7) === ym).map(tempOf).filter((x) => x != null);
    return {
      v: ts.length ? ts.reduce((s, x) => s + x, 0) / ts.length : null,
      lo: ts.length ? Math.min(...ts) : null,
      hi: ts.length ? Math.max(...ts) : null,
      label: monthShortFmt.format(parseKey(ym + '-01')).replace('.', '').slice(0, 3),
      name: cap(monthFmt.format(parseKey(ym + '-01'))),
    };
  });
  if (data.length > 12) data.forEach((d, i) => { if (i % Math.ceil(data.length / 12)) d.label = ''; });
  $('temp-title').textContent = 'Temperatur per månad';
  renderTempMonths(data);
}

// Månaderna i diagrammet: senaste tolv, årets tolv eller alla sedan första inlägget
function trendMonths() {
  if (statPeriod === 'year') return statMonths();
  if (statPeriod === 'all') {
    const first = Object.keys(entries).sort()[0];
    const end = todayKey().slice(0, 7);
    const out = [];
    for (let m = first ? first.slice(0, 7) : end; m <= end; m = shiftYm(m, 1)) out.push(m);
    while (out.length < 2) out.unshift(shiftYm(out[0], -1));
    return out;
  }
  const out = [];
  for (let i = 11; i >= 0; i--) out.push(shiftYm(todayKey().slice(0, 7), -i));
  return out;
}

// Staplarna i diagrammet: dagar för Vecka och Månad, månader för År och Totalt
let trendItems = {};
let trendCur = '';
// Veckodagen under veckans staplar, annars datumet under den första och var femte dag
function dayLabel(k, i) {
  if (statPeriod === 'week') return weekdayFmt.format(parseKey(k)).slice(0, 3);
  const d = parseKey(k).getDate();
  return i === 0 || d % 5 === 0 ? String(d) : '';
}
function trendBuckets() {
  if (statPeriod === 'week' || statPeriod === 'month') {
    return statDays().map((k, i) => {
      const e = entries[k];
      return { id: k, ms: e && e.mood ? [e.mood] : [], label: dayLabel(k, i), name: shortDate(k), day: true, future: k > todayKey() };
    });
  }
  if (statPeriod === 'all') {
    const first = Object.keys(entries).sort()[0];
    const end = Number(todayKey().slice(0, 4));
    const out = [];
    for (let y = first ? Math.min(Number(first.slice(0, 4)), end) : end; y <= end; y++) {
      const ms = Object.keys(entries).filter((k) => k.startsWith(`${y}-`) && entries[k].mood).map((k) => entries[k].mood);
      out.push({ id: String(y), ms, label: String(y), name: String(y) });
    }
    return out;
  }
  return trendMonths().map((ym) => ({ id: ym, ms: monthMoods(ym), name: cap(monthFmt.format(parseKey(ym + '-01'))), future: ym > todayKey().slice(0, 7) }));
}

// Humör per dag som staplar eller som en linje med fylld yta. Valet sparas.
const MOOD_MODE_KEY = 'dagbok.humorvy';
let moodMode = 'bars';
try { if (localStorage.getItem(MOOD_MODE_KEY) === 'line') moodMode = 'line'; } catch {}
$('mood-mode').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-mmode]');
  if (!b || b.dataset.mmode === moodMode) return;
  moodMode = b.dataset.mmode;
  try { localStorage.setItem(MOOD_MODE_KEY, moodMode); } catch {}
  renderTrend();
});
function renderTrend() {
  $('trend-title').textContent = statPeriod === 'all' ? 'Snitthumör per år'
    : `${statPeriod === 'year' ? 'Snitthumör per månad' : 'Humör per dag'}, ${selLabel(statPeriod, statSel[statPeriod]).toLowerCase()}`;
  const data = trendBuckets().map((d) => ({ ...d, avg: d.ms.length ? avg(d.ms) : null }));
  trendItems = Object.fromEntries(data.map((d) => [d.id, d]));
  trendCur = statPeriod === 'week' || statPeriod === 'month' ? todayKey() : statPeriod === 'all' ? todayKey().slice(0, 4) : todayKey().slice(0, 7);
  const n = data.length;
  // Staplar för alla perioder, Totalt har ett år per stapel
  const bars = true;
  const many = !bars && n > 12;
  const W = 340;
  const H = 128;
  const x0 = 22;
  const x1 = W - 8;
  const yOf = (v) => 12 + ((10 - v) * 88) / 9; // 10 överst, 1 nederst
  const xOf = bars ? (i) => x0 + ((i + 0.5) * (x1 - x0)) / n : (i) => x0 + (i * (x1 - x0)) / (n - 1);
  const step = bars ? (x1 - x0) / n : (x1 - x0) / (n - 1);
  const base = yOf(1) + 8;

  const daily = statPeriod === 'week' || statPeriod === 'month';
  $('mood-mode').hidden = !daily || data.filter((d) => d.avg != null).length < 2;
  $('mood-mode').querySelectorAll('[data-mmode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mmode === moodMode)));
  const asLine = daily && moodMode === 'line' && !$('mood-mode').hidden;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Snitthumör per månad">`;
  if (asLine) {
    svg += `<defs><linearGradient id="mood-grad-l" gradientUnits="userSpaceOnUse" x1="0" y1="${yOf(10)}" x2="0" y2="${yOf(1)}">${
      [...Array(10)].map((_, k) => `<stop offset="${(k / 9).toFixed(3)}" style="stop-color: var(--m${10 - k})"/>`).join('')}</linearGradient></defs>`;
  }
  for (const v of [1, 4, 7, 10]) {
    svg += `<line class="gl" x1="${x0}" x2="${x1}" y1="${yOf(v)}" y2="${yOf(v)}"/>`;
    svg += `<text class="lbl" x="${x0 - 8}" y="${yOf(v) + 3.5}" text-anchor="end">${v}</text>`;
  }
  // Linjen bryts där en månad saknar humör
  let path = '';
  let pen = false;
  data.forEach((d, i) => {
    if (d.avg == null) {
      pen = false;
      return;
    }
    path += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(d.avg).toFixed(1)}`;
    pen = true;
  });
  if (path && !bars) svg += `<path class="ln" d="${path}"/>`;
  if (asLine) {
    // Linjen går vidare över dagar utan humör, ytan under fylls svagt i humörets färger
    const pts = data.map((d, i) => (d.avg == null ? null : [xOf(i), yOf(d.avg)])).filter(Boolean);
    const p = smoothPath(pts);
    svg += `<g class="tline"><path class="tarea" d="${p} L${pts[pts.length - 1][0].toFixed(1)} ${base} L${pts[0][0].toFixed(1)} ${base} Z" fill="url(#mood-grad-l)"/><path class="tstroke" d="${p}" stroke="url(#mood-grad-l)"/></g>`;
  }
  data.forEach((d, i) => {
    const cur = d.id === trendCur;
    if (asLine) {
      if (statPeriod === 'week' && d.avg != null) svg += `<text class="mval" x="${xOf(i)}" y="${yOf(d.avg) - 7}" text-anchor="middle">${d.avg}</text>`;
    } else if (bars) {
      const w = Math.min(statPeriod === 'all' ? 34 : 99, step * (n > 12 ? 0.7 : 0.56));
      const rx = Math.min(4, w / 2);
      // Snittets färg avrundas till närmaste humör
      if (d.avg != null) {
        svg += `<rect class="bar" x="${xOf(i) - w / 2}" y="${yOf(d.avg)}" width="${w}" height="${base - yOf(d.avg)}" rx="${rx}" style="fill: var(--m${Math.round(d.avg)}); animation-delay: ${Math.round(i * Math.min(40, 360 / n))}ms"/>`;
        // Snittet står över stapeln för År och Totalt
        if (!d.day) svg += `<text class="mval" x="${xOf(i)}" y="${yOf(d.avg) - 4}" text-anchor="middle">${fmtDec(d.avg)}</text>`;
      } else if (!d.future) {
        svg += `<line class="nobar" x1="${xOf(i) - w / 2}" x2="${xOf(i) + w / 2}" y1="${base}" y2="${base}"/>`;
      }
    } else if (d.avg != null) {
      const r = cur ? 5.5 : many ? 3 : 4;
      svg += `<circle class="pt${cur ? ' cur' : ''}" cx="${xOf(i)}" cy="${yOf(d.avg)}" r="${r}"/>`;
    }
    // Dagar har veckodag eller datum. Med många månader står bara årtalet vid januari, annars månadens förkortning
    let label = '';
    if (statPeriod === 'all') label = n > 8 && i % 2 && !cur ? '' : d.label;
    else if (d.label !== undefined) label = d.label;
    else if (!many) label = monthShortFmt.format(parseKey(d.id + '-01')).replace('.', '').slice(0, 3);
    else if (d.id.endsWith('-01') || i === 0) label = d.id.slice(0, 4);
    if (label) {
      svg += `<text class="lbl${cur && !many && !d.day ? ' cur' : ''}" x="${xOf(i)}" y="${H - 4}" text-anchor="${many && i === 0 ? 'start' : 'middle'}">${label}</text>`;
    }
    // Träffyta större än punkten: visar månadens siffror vid tryck och hovring
    svg += `<rect class="hit" x="${xOf(i) - step / 2}" y="0" width="${step}" height="${H - 14}" data-id="${d.id}" tabindex="0" aria-label="${d.name}${d.avg != null ? `, ${d.day ? 'humör' : 'snitthumör'} ${fmtDec(d.avg)}` : ', inget humör'}"/>`;
  });
  svg += '</svg>';
  $('trend').innerHTML = svg;
  trendRead(trendCur);
}

function choosePeriod(p) {
  statPeriod = p;
  try { localStorage.setItem(PERIOD_KEY, p); } catch {}
  renderStats();
}

// Perioden väljs i en meny som fälls ut, som Märk dagen
function periodMenu(open) {
  $('stat-period').hidden = !open;
  $('period-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    $('stat-period').querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    const menu = $('stat-period');
    menu.classList.remove('up');
    menu.scrollIntoView({ block: 'nearest' });
    // Rullar sidan inte tillräckligt fälls menyn ut uppåt i stället
    const nav = document.querySelector('nav');
    if (menu.getBoundingClientRect().bottom > (nav ? nav.getBoundingClientRect().top : innerHeight) - 8) menu.classList.add('up');
  }
}
$('period-btn').addEventListener('click', () => periodMenu($('stat-period').hidden));
document.addEventListener('click', (ev) => {
  if (!$('stat-period').hidden && !ev.target.closest('#period-pick')) periodMenu(false);
});
document.querySelectorAll('#stat-period .pill').forEach((b) => {
  b.addEventListener('click', () => {
    choosePeriod(b.dataset.period);
    periodMenu(false);
    $('period-btn').focus();
  });
});
// Andra menyn: vilken vecka, månad eller år, eller det senaste
function rangeMenu(open) {
  const menu = $('stat-range');
  menu.hidden = !open;
  $('range-btn').setAttribute('aria-expanded', String(open));
  if (!open) return;
  menu.classList.remove('up');
  menu.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  menu.scrollIntoView({ block: 'nearest' });
  const nav = document.querySelector('nav');
  if (menu.getBoundingClientRect().bottom > (nav ? nav.getBoundingClientRect().top : innerHeight) - 8) menu.classList.add('up');
}
$('range-btn').addEventListener('click', () => rangeMenu($('stat-range').hidden));
document.addEventListener('click', (ev) => {
  if (!$('stat-range').hidden && !ev.target.closest('#range-pick')) rangeMenu(false);
});
$('stat-range').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sel]');
  if (!b) return;
  statSel[statPeriod] = b.dataset.sel;
  try { localStorage.setItem(SEL_KEY, JSON.stringify(statSel)); } catch {}
  rangeMenu(false);
  renderStats();
  $('range-btn').focus();
});
$('range-pick').addEventListener('keydown', (ev) => {
  if ($('stat-range').hidden) return;
  if (ev.key === 'Escape') {
    ev.stopPropagation();
    rangeMenu(false);
    $('range-btn').focus();
  }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const items = [...$('stat-range').querySelectorAll('.pill')];
    const i = items.indexOf(document.activeElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});
$('period-pick').addEventListener('keydown', (ev) => {
  if ($('stat-period').hidden) return;
  if (ev.key === 'Escape') {
    ev.stopPropagation();
    periodMenu(false);
    $('period-btn').focus();
  }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    const items = [...$('stat-period').querySelectorAll('.pill')];
    const i = items.indexOf(document.activeElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});

function trendRead(id) {
  const d = trendItems[id];
  if (!d) return;
  if (d.day) {
    $('trend-read').textContent = `${d.name}: ${d.ms.length ? `humör ${d.ms[0]}` : 'inget humör'}`;
    return;
  }
  $('trend-read').textContent = d.ms.length
    ? `${d.name}: snitt ${fmtDec(avg(d.ms))}, ${dagar(d.ms.length)} med humör`
    : `${d.name}: inget humör`;
}

$('trend').addEventListener('pointerover', (ev) => {
  const r = ev.target.closest('.hit');
  if (r) trendRead(r.dataset.id);
});
$('trend').addEventListener('pointerleave', () => trendRead(trendCur));
$('trend').addEventListener('focusin', (ev) => {
  const r = ev.target.closest('.hit');
  if (r) trendRead(r.dataset.id);
});

/* Flöde, statistik eller underhållning under kalendern */

const PANEL_KEY = 'dagbok.kalenderpanel';
const PANELS = [['feed', 'seg-feed', 'feed-panel'], ['media', 'seg-media', 'media-panel'], ['stats', 'seg-stats', 'month-stats']];
let calPanel = 'feed';
try {
  const saved = localStorage.getItem(PANEL_KEY);
  if (PANELS.some(([p]) => p === saved)) calPanel = saved;
} catch {}

function syncPanel() {
  for (const [p, tab, panel] of PANELS) {
    $(tab).setAttribute('aria-selected', String(p === calPanel));
    $(tab).tabIndex = p === calPanel ? 0 : -1;
    $(panel).hidden = p !== calPanel;
  }
  if (calPanel === 'media') renderMediaAll();
}

function choosePanel(p) {
  calPanel = p;
  try { localStorage.setItem(PANEL_KEY, p); } catch {}
  syncPanel();
}

for (const [p, tab] of PANELS) $(tab).addEventListener('click', () => choosePanel(p));
document.querySelector('.seg').addEventListener('keydown', (ev) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  const i = PANELS.findIndex(([p]) => p === calPanel);
  const [p, tab] = PANELS[(i + step + PANELS.length) % PANELS.length];
  choosePanel(p);
  $(tab).focus();
});

/* Underhållning i hela dagboken, en typ i taget, det senaste först */

// Alla typer eller en i taget
let mediaKind = 'alla';
// Lista eller rutnät, och sortering på datum, betyg eller namn. Sparas till nästa gång.
const MEDIA_KEY = 'dagbok.settlast';
let mediaOpts = { view: 'list', sort: 'date' };
try { mediaOpts = { ...mediaOpts, ...JSON.parse(localStorage.getItem(MEDIA_KEY)) }; } catch {}
const byNewest = (a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0);
// d är 1 för standardordningen och -1 för omvänd
const MEDIA_SORTS = {
  date: (a, b, d) => byNewest(a, b) * d,
  // Utan betyg sist åt båda hållen, samma betyg med det senaste först
  rating: (a, b, d) => (!a[1].rating) - (!b[1].rating) || ((b[1].rating || 0) - (a[1].rating || 0)) * d || byNewest(a, b),
  // Utan titel sist åt båda hållen
  name: (a, b, d) => (!a[1].title) - (!b[1].title) || a[1].title.localeCompare(b[1].title, 'sv') * d || byNewest(a, b),
};
const KIND_COUNT = { film: ['film', 'filmer'], serie: ['serie', 'serier'], bok: ['bok', 'böcker'], spel: ['spel', 'spel'], forestallning: ['föreställning', 'föreställningar'], alla: ['titel', 'titlar'] };

function renderMediaAll() {
  // Antal per typ visas i menyn
  const counts = { alla: 0 };
  const tally = (f) => { counts.alla++; counts[f.kind] = (counts[f.kind] || 0) + 1; };
  for (const k of Object.keys(entries)) (entries[k].media || []).forEach(tally);
  Object.values(shelf).forEach(tally);
  document.querySelectorAll('#media-kind [data-kind]').forEach((b) => {
    const on = b.dataset.kind === mediaKind;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
    let n = b.querySelector('.kind-n');
    if (!n) {
      n = document.createElement('span');
      n.className = 'kind-n';
      b.append(n);
    }
    n.textContent = counts[b.dataset.kind] || '';
    // Knappen visar vald typ med den fyllda ikonen
    if (on) $('kind-cur').innerHTML = `${b.querySelector('.ki-f').outerHTML}<span>${b.textContent.replace(n.textContent, '').trim()}</span>`;
  });
  document.querySelectorAll('#media-sort [data-sort]').forEach((b) => {
    const on = b.dataset.sort === mediaOpts.sort;
    b.setAttribute('aria-checked', String(on));
    b.classList.toggle('rev', on && !!mediaOpts.rev);
    b.title = on ? 'Vänd ordningen' : '';
  });
  document.querySelectorAll('.media-views [data-view]').forEach((b) => {
    b.classList.toggle('on', b.dataset.view === mediaOpts.view);
    b.setAttribute('aria-pressed', String(b.dataset.view === mediaOpts.view));
  });
  const rows = [];
  const all = mediaKind === 'alla';
  for (const k of Object.keys(entries).sort().reverse()) {
    (entries[k].media || []).forEach((f, i) => { if (all || f.kind === mediaKind) rows.push([k, f, i]); });
  }
  for (const [id, f] of Object.entries(shelf)) if (all || f.kind === mediaKind) rows.push([f.added, f, -1, id]);
  const by = MEDIA_SORTS[mediaOpts.sort] || MEDIA_SORTS.date;
  rows.sort((a, b) => by(a, b, mediaOpts.rev ? -1 : 1));
  const grid = mediaOpts.view === 'grid';
  $('media-all').classList.toggle('grid-view', grid);
  const [one, many] = KIND_COUNT[mediaKind];
  $('media-add').setAttribute('aria-label', all ? 'Lägg till underhållning' : `Lägg till ${one}`);
  $('media-count').textContent = rows.length ? `${rows.length} ${rows.length === 1 ? one : many}` : all ? 'Inget ännu.' : `Inga ${many} ännu.`;
  // Under Alla har omslaget en rund bricka med typens ikon i typens färg
  $('media-all').innerHTML = grid ? rows.map(([k, f, i, id]) => `<button type="button" class="media-row media-tile${all ? ` kind-${f.kind}` : ''}" data-key="${k}" data-i="${i}"${id ? ` data-shelf="${id}"` : ''}
    aria-label="${all ? `${KINDS[f.kind]}: ` : ''}${escapeHtml(f.title || 'Utan titel')}${id ? '' : `, ${shortDate(k)}`}${f.rating ? `, betyg ${f.rating} av 10` : ''}">
    <span class="mt-cov">${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : `<span class="mt-blank">${escapeHtml(f.title || 'Utan titel')}</span>`}${all ? `<span class="mt-badge">${kindIcon(f.kind)}</span>` : ''}</span>
    <span class="mt-title">${escapeHtml(f.title || 'Utan titel')}</span>${f.rating ? starsHtml(f.rating) : ''}</button>`).join('')
    : rows.map(([k, f, i, id]) => `<button type="button" class="media-row${all ? ` kind-${f.kind}` : ''}" data-key="${k}" data-i="${i}"${id ? ` data-shelf="${id}"` : ''}>
    ${f.cover ? `<img src="${escapeHtml(photoUrl(f.cover))}" data-id="${escapeHtml(f.cover)}" alt="">` : '<span class="mr-blank" aria-hidden="true"></span>'}
    <span class="fs-text"><span class="fs-title">${escapeHtml(f.title || 'Utan titel')}</span>
      <span class="mr-meta">${all ? `<span class="mr-kind">${kindIcon(f.kind)}${KINDS[f.kind]}</span>` : ''}${id ? '' : shortDate(k)}${f.rating ? starsHtml(f.rating) : ''}</span></span></button>`).join('');
}

function setMediaOpt(key, value) {
  mediaOpts[key] = value;
  try { localStorage.setItem(MEDIA_KEY, JSON.stringify(mediaOpts)); } catch {}
  renderMediaAll();
}
$('media-sort').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sort]');
  if (!b) return;
  // Tryck på vald sortering vänder ordningen
  if (b.dataset.sort === mediaOpts.sort) setMediaOpt('rev', !mediaOpts.rev);
  else { mediaOpts.rev = false; setMediaOpt('sort', b.dataset.sort); }
});
document.querySelector('.media-views').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-view]');
  if (b) setMediaOpt('view', b.dataset.view);
});
// Typerna ligger i en meny som fälls ut under knappen
function kindMenu(open) {
  $('media-kind').hidden = !open;
  $('kind-btn').setAttribute('aria-expanded', String(open));
  if (open) $('media-kind').querySelector('[aria-checked="true"]')?.focus();
}
$('kind-btn').addEventListener('click', () => kindMenu($('media-kind').hidden));
document.addEventListener('click', (ev) => {
  if (!$('media-kind').hidden && !ev.target.closest('#kind-pick')) kindMenu(false);
});
$('kind-pick').addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('media-kind').hidden) {
    kindMenu(false);
    $('kind-btn').focus();
  }
  if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !$('media-kind').hidden) {
    ev.preventDefault();
    const items = [...$('media-kind').querySelectorAll('[data-kind]')];
    const i = items.indexOf(document.activeElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});
$('media-kind').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-kind]');
  if (!b) return;
  mediaKind = b.dataset.kind;
  kindMenu(false);
  $('kind-btn').focus();
  renderMediaAll();
});
$('media-all').addEventListener('click', (ev) => {
  const b = ev.target.closest('.media-row');
  if (b) openMediaRow(b);
});
$('media-add').addEventListener('click', () => openShelfFilm(null, mediaKind === 'alla' ? 'film' : mediaKind));
syncPanel();

function shiftMonth(n) {
  const [y, m] = calMonth.split('-').map(Number);
  // I årsvyn bläddrar man ett år i taget
  const d = new Date(y, m - 1 + (calYear ? 12 * n : n), 1);
  calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  if (calMonth > todayKey().slice(0, 7)) calMonth = todayKey().slice(0, 7);
  renderCal();
}

attachSwipe({
  area: $('view-cal'),
  moving: $('cal-grid'),
  skip: '.seg, #feed-panel, #month-stats, #media-panel, .layers',
  canNext: () => (calYear ? calMonth.slice(0, 4) < todayKey().slice(0, 4) : calMonth < todayKey().slice(0, 7)),
  step: (dir) => shiftMonth(dir),
  // Grannmånaden, eller grannåret, ritas bredvid medan man drar
  preview: (dir) => {
    const [y, m] = calMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + (calYear ? 12 * dir : dir), 1);
    const el = document.createElement('div');
    el.className = $('cal-grid').className;
    el.innerHTML = calGridHtml(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`, calYear);
    return el;
  },
});

$('cal-prev').addEventListener('click', () => shiftMonth(-1));
$('cal-next').addEventListener('click', () => shiftMonth(1));
$('cal-title').addEventListener('click', () => setYearView(!calYear));
$('cal-mode').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-mode]');
  if (b && (b.dataset.mode === 'year') !== calYear) setYearView(b.dataset.mode === 'year');
});
$('cal-grid').addEventListener('click', (ev) => {
  // En månad i årsvyn öppnar den månaden
  const ym = ev.target.closest('.ym');
  if (ym && !ym.disabled) {
    calMonth = ym.dataset.ym;
    setYearView(false);
    return;
  }
  const btn = ev.target.closest('.day');
  if (!btn || btn.disabled) return;
  openReader(btn.dataset.key);
});
$('reader-close').addEventListener('click', closeReader);
$('reader-track').addEventListener('click', (ev) => { if (ev.target.closest('.reader-x')) closeReader(); });
$('reader-prev').addEventListener('click', () => stepReader(-1));
$('reader-next').addEventListener('click', () => stepReader(1));
$('reader-track').addEventListener('scroll', onReaderScroll);
document.addEventListener('keydown', (ev) => {
  if (!$('reader').open) return;
  if (ev.key === 'ArrowLeft') stepReader(-1);
  if (ev.key === 'ArrowRight') stepReader(1);
});
window.addEventListener('resize', () => {
  if ($('reader').open) showReaderDay(readerKey);
});
$('reader').addEventListener('click', (ev) => {
  const edit = ev.target.closest('.reader-edit');
  if (edit) {
    closeReader();
    openDay(edit.dataset.key);
    return;
  }
  // Ett tryck utanför rutan stänger den
  if (ev.target !== $('reader')) return;
  const r = $('reader').getBoundingClientRect();
  if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) closeReader();
});

function openDay(key) { go(`#/dag/${key}`); }

/* Säkerhetskopia */

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Bilderna följer med i filen, annars försvinner de om telefonen byts
$('export').addEventListener('click', async () => {
  flushSave();
  const images = {};
  const shelfCovers = Object.values(shelf).map((x) => x.cover).filter(Boolean);
  for (const e of [...Object.values(entries), { photos: shelfCovers }]) {
    for (const id of entryAssets(e)) {
      try {
        const b = await photoStore.get(id);
        if (b) images[id] = await blobToDataUrl(b);
      } catch {}
    }
  }
  const blob = new Blob([JSON.stringify({ app: 'dagbok', version: 3, entries, shelf: { items: shelf, updated: shelfStamp }, images }, null, 2)],
    { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `daysake-${todayKey()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  backupInfo.last = Date.now();
  delete backupInfo.later;
  saveBackupInfo();
  renderBackupNotice();
});

$('import').addEventListener('click', () => $('import-file').click());

$('import-file').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let incoming;
  let incomingShelf = null;
  let images = {};
  try {
    const data = JSON.parse(await file.text());
    incoming = data.entries || data;
    incomingShelf = data.shelf;
    if (data.images && typeof data.images === 'object') images = data.images;
    if (!incoming || typeof incoming !== 'object') throw new Error();
  } catch {
    alert('Filen gick inte att läsa. Välj en fil som exporterats från dagboken.');
    return;
  }
  let added = 0;
  let replaced = 0;
  for (const [k, e] of Object.entries(normalizeAll(incoming))) {
    const old = entries[k];
    if (!old) added++;
    else if (e.updated > old.updated) replaced++;
    else continue;
    // Bilder från filen sparas här på nytt, bilder som saknas i filen tas bort ur inlägget
    const kept = [];
    for (const id of e.photos) {
      if (photoUrls[id]) { kept.push(id); continue; }
      if (typeof images[id] !== 'string' || !images[id].startsWith('data:image/')) continue;
      try {
        const res = await photoStore.upload(await (await fetch(images[id])).blob());
        kept.push(res.id);
      } catch {}
    }
    e.photos = kept;
    for (const f of e.media) {
      if (!f.cover || photoUrls[f.cover]) continue;
      const src = images[f.cover];
      f.cover = null;
      if (typeof src === 'string' && src.startsWith('data:image/')) {
        try { f.cover = (await photoStore.upload(await (await fetch(src)).blob())).id; } catch {}
      }
    }
    entries[k] = e;
  }
  persist();
  // Titlar utan dag, den nyaste versionen av varje vinner
  if (incomingShelf) {
    for (const [id, x] of Object.entries(cleanShelf(incomingShelf))) {
      if (shelf[id] && shelf[id].updated >= x.updated) continue;
      if (x.cover && !photoUrls[x.cover]) {
        const src = images[x.cover];
        x.cover = null;
        if (typeof src === 'string' && src.startsWith('data:image/')) {
          try { x.cover = (await photoStore.upload(await (await fetch(src)).blob())).id; } catch {}
        }
      }
      shelf[id] = x;
    }
    persistShelf();
    renderMediaAll();
  }
  renderList();
  alert(`Importerade ${added} nya dagar och uppdaterade ${replaced}.`);
});

/* Navigering */

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

// Kalendern eller inställningarna ligger under, dagen öppnas som ett ark ovanpå
let baseView = 'cal';
let baseShown = false;

function showBase() {
  baseShown = true;
  for (const v of ['cal', 'set']) {
    $(`view-${v}`).hidden = v !== baseView;
    $(`tab-${v}`).classList.toggle('on', v === baseView);
  }
  refreshBase();
}

function refreshBase() {
  if (baseView === 'set') {
    renderSettings();
  } else {
    // Kalendern visar månaden för dagen som senast visades
    calSel = current;
    calMonth = current.slice(0, 7);
    renderCal();
  }
}

function closeSheet() { go(baseView === 'set' ? '#/installningar' : '#/kalender'); }

// Kalendern och inställningarna har ett färgat band överst, så statusraden får samma färg.
// Tonerna är bandets genomsnittliga färg med tygmönstret, uppmätt för varje huvudfärg.
const BAND_TONE = { '': '#7e0925', bla: '#234275', gron: '#225c3f', lila: '#4e2d6c', orange: '#9f4816', rosa: '#953c5c' };
function syncTop() {
  const band = baseView === 'cal' || baseView === 'set';
  document.body.classList.toggle('band-top', band);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = band ? BAND_TONE[accent] || BAND_TONE[''] : '#f3e6d5';
}

function route() {
  const hash = location.hash || '#/kalender';
  const day = hash.match(/^#\/dag(?:\/(\d{4}-\d{2}-\d{2}))?$/);
  if (day) {
    if (!baseShown) showBase();
    openSheet(day[1] || todayKey());
    return;
  }
  // Flödet ligger numera under kalendern, så gamla länkar dit öppnar kalendern
  baseView = hash.startsWith('#/installningar') ? 'set' : 'cal';
  syncTop();
  if (baseView === 'set') $('wipe-msg').textContent = '';
  if (daySheet.hidden) {
    showBase();
    window.scrollTo(0, 0);
  } else {
    for (const v of ['cal', 'set']) {
      $(`view-${v}`).hidden = v !== baseView;
      $(`tab-${v}`).classList.toggle('on', v === baseView);
    }
    hideSheet();
  }
}

/* Dagen som ett ark som rullar upp */

const daySheet = $('day-sheet');
const dayPanel = $('sheet-panel');

function openSheet(key) {
  const wasOpen = !daySheet.hidden;
  daySheet.classList.remove('closing');
  dayPanel.style.transform = '';
  daySheet.hidden = false;
  document.body.classList.add('sheet-open');
  $('tab-day').classList.add('on');
  $('tab-day').setAttribute('aria-label', 'Stäng dagen');
  showDay(key);
  if (!wasOpen) dayPanel.scrollTop = 0;
}

// Stänger arket och visar vyn under med det som just skrivits
function hideSheet() {
  if (daySheet.hidden) return;
  flushSave();
  if (dayPanel.contains(document.activeElement)) document.activeElement.blur();
  document.body.classList.remove('sheet-open');
  $('tab-day').classList.remove('on');
  $('tab-day').setAttribute('aria-label', 'Dag');
  refreshBase();
  const done = () => {
    daySheet.hidden = true;
    daySheet.classList.remove('closing');
    dayPanel.style.transform = '';
    dayPanel.style.transition = '';
  };
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) done();
  else {
    daySheet.classList.add('closing');
    setTimeout(done, 220);
  }
}

$('sheet-close').addEventListener('click', () => closeSheet());
// Dag-knappen stänger dagen när den är öppen
$('tab-day').addEventListener('click', (ev) => {
  if (daySheet.hidden) return;
  ev.preventDefault();
  closeSheet();
});
$('sheet-backdrop').addEventListener('click', () => closeSheet());
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || daySheet.hidden || !$('lock').hidden) return;
  if (document.querySelector('dialog[open]')) return;
  closeSheet();
});

// Håller markören ovanför tangentbordet när man skriver i dagen
(() => {
  const vv = window.visualViewport;
  const paper = $('f-text');
  if (!vv || !paper) return;
  let raf = 0;
  let lastKb = -1;
  function caretBottom() {
    const sel = window.getSelection();
    if (sel.rangeCount && paper.contains(sel.anchorNode)) {
      const rects = sel.getRangeAt(0).getClientRects();
      if (rects.length) return rects[rects.length - 1].bottom;
      const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      return el.getBoundingClientRect().bottom;
    }
    return paper.getBoundingClientRect().top + 60;
  }
  function keep() {
    raf = 0;
    if (document.activeElement !== paper || daySheet.hidden) return;
    // Tangentbordets höjd, så att arket kan rullas så långt att texten hamnar ovanför det
    const kb = Math.round(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    // Sätts bara när höjden ändras, annars räknas stilen om för hela dagen vid varje tangent
    if (kb !== lastKb) {
      lastKb = kb;
      dayPanel.style.setProperty('--kb', `${kb}px`);
    }
    const visible = Math.min(vv.offsetTop + vv.height, dayPanel.getBoundingClientRect().bottom) - 24;
    const over = caretBottom() - visible;
    if (over > 0) dayPanel.scrollTop += over;
  }
  const soon = () => { if (!raf) raf = requestAnimationFrame(keep); };
  paper.addEventListener('focus', () => {
    soon();
    // Tangentbordet glider upp en stund efter att rutan fått fokus
    setTimeout(soon, 300);
    setTimeout(soon, 650);
  });
  paper.addEventListener('input', soon);
  paper.addEventListener('blur', () => {
    lastKb = 0;
    dayPanel.style.setProperty('--kb', '0px');
  });
  vv.addEventListener('resize', soon);
  vv.addEventListener('scroll', soon);
})();

// Svep nedåt för att stänga: från greppet, eller var som helst när arket är rullat högst upp
(() => {
  const grab = $('sheet-grab');
  let sx = 0;
  let sy = 0;
  let dy = 0;
  let t0 = 0;
  let mode = null; // null, 'start', 'drag' eller 'none'

  function move(y) {
    dy = Math.max(0, y);
    dayPanel.style.transform = `translateY(${dy}px)`;
  }
  function release() {
    const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.5;
    if (dy > 110 || fast) {
      dayPanel.style.transition = 'transform .2s ease-in';
      dayPanel.style.transform = 'translateY(100%)';
      setTimeout(() => closeSheet(), 180);
    } else {
      dayPanel.style.transition = 'transform .18s ease-out';
      dayPanel.style.transform = '';
    }
  }

  dayPanel.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 1 || ev.target.closest('button, input, dialog')) {
      mode = null;
      return;
    }
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
    dy = 0;
    t0 = Date.now();
    mode = 'start';
  }, { passive: true });

  dayPanel.addEventListener('touchmove', (ev) => {
    if (!mode || mode === 'none') return;
    const mx = ev.touches[0].clientX - sx;
    const my = ev.touches[0].clientY - sy;
    if (mode === 'start') {
      if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
      const atTop = dayPanel.scrollTop <= 0 || grab.contains(ev.target);
      const down = my > 0 && my > Math.abs(mx) * 1.2;
      mode = atTop && down && window.getSelection().isCollapsed ? 'drag' : 'none';
      if (mode !== 'drag') return;
      sy = ev.touches[0].clientY;
      t0 = Date.now();
      dayPanel.style.transition = 'none';
    }
    ev.preventDefault();
    move(ev.touches[0].clientY - sy);
  }, { passive: false });

  const touchEnd = () => {
    if (mode === 'drag') release();
    mode = null;
  };
  dayPanel.addEventListener('touchend', touchEnd);
  dayPanel.addEventListener('touchcancel', touchEnd);

  // Med mus går det att dra i greppet
  let dragging = false;
  grab.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'touch' || ev.target.closest('button')) return;
    dragging = true;
    sy = ev.clientY;
    dy = 0;
    t0 = Date.now();
    grab.setPointerCapture(ev.pointerId);
    dayPanel.style.transition = 'none';
  });
  grab.addEventListener('pointermove', (ev) => {
    if (dragging) move(ev.clientY - sy);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    release();
  };
  grab.addEventListener('pointerup', end);
  grab.addEventListener('pointercancel', end);
})();

/* Påminnelse om säkerhetskopia, högst en gång i månaden */
const BACKUP_KEY = 'dagbok.kopia';
const DAY_MS = 864e5;
let backupInfo = {};
try { backupInfo = JSON.parse(localStorage.getItem(BACKUP_KEY)) || {}; } catch {}

function saveBackupInfo() {
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify(backupInfo)); } catch {}
}

function renderBackupNotice() {
  const keys = Object.keys(entries).sort();
  const now = Date.now();
  const since = backupInfo.last || (keys.length ? parseKey(keys[0]).getTime() : now);
  const days = Math.floor((now - since) / DAY_MS);
  const show = keys.length >= 5 && days >= 30 && now > (backupInfo.later || 0);
  $('backup-notice').hidden = !show;
  if (show) {
    $('backup-text').textContent = backupInfo.last
      ? `Det var ${days} dagar sedan du sparade en kopia av dagboken.`
      : 'Du har inte sparat någon kopia av dagboken än.';
  }
  if (backupInfo.last) {
    const d = new Date(backupInfo.last);
    $('backup-last').textContent = `Senaste kopian sparades ${shortDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)}.`;
  } else {
    $('backup-last').textContent = 'Ingen kopia sparad än.';
  }
}

$('backup-now').addEventListener('click', () => $('export').click());
$('backup-later').addEventListener('click', () => {
  backupInfo.later = Date.now() + 7 * DAY_MS;
  saveBackupInfo();
  renderBackupNotice();
});

$('remind-add').addEventListener('click', () => {
  const blob = new Blob([reminderIcs(location.href.split('#')[0])], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'daysake-paminnelse.ics';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('remind-msg').textContent = `Öppna filen för att lägga in påminnelsen kl. ${remindAt}.`;
});

// Startskärmen tonar bort när appen har ritats upp
setTimeout(() => {
  const s = $('splash');
  if (!s) return;
  s.classList.add('gone');
  setTimeout(() => s.remove(), 350);
}, Math.max(0, 450 - performance.now()));

window.addEventListener('hashchange', route);
route();
loadPhotos().catch(() => {});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    // Leta efter en ny version varje gång appen kommer fram igen
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  // När en ny version har tagit över laddas sidan om en gång, så att den syns direkt
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
}
