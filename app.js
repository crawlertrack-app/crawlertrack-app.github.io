// Pantallas de la web para iPhone (ADR-0020).
import * as api from './api.js';
import { buildFile, deliver, FORMATS } from './export.js';
import { clearSaved, followScreen, savedRoute, savedRoutes, saveRoute } from './follow.js';
import { avatar, day, dot, drawRoute, h, icon, km, makeMap, meters, num, spinner, stat, thumb, time, toast } from './ui.js';

const view = document.getElementById('view'), tabs = document.getElementById('tabs');
const go = path => { location.hash = path; };
let cleanup = null; // cierra la pantalla anterior (mapa, GPS…)
let turn = 0; // número de pantalla: lo que llega tarde de otra pantalla se ignora

const routeCache = new Map(); // id -> ruta del listado
const remember = list => { for (const r of list) routeCache.set(r.id, r); return list; };

// --- Armazón -------------------------------------------------------------------

const TABS = [['rutas', 'Rutas', 'route'], ['mapa', 'Mapa', 'map'], ['retos', 'Retos', 'cup'], ['pilotos', 'Pilotos', 'people'], ['perfil', 'Perfil', 'user']];
function drawTabs(active) {
  tabs.hidden = !active;
  tabs.replaceChildren(...TABS.map(([id, name, ic]) =>
    h('a', { href: `#/${id}`, class: id === active ? 'on' : '', 'aria-current': id === active ? 'page' : null }, icon(ic), name)));
}

const goBack = () => (history.length > 1 ? history.back() : go('/rutas'));
const bar = (title, withBack) => h('header', { class: 'bar' },
  withBack && h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Volver', onclick: goBack }, icon('back')),
  h('h1', null, title));

function problem(e, retry) {
  return h('div', { class: 'box note' }, h('p', null, e.message || 'Algo ha fallado'),
    retry && h('button', { class: 'btn small', type: 'button', onclick: retry }, 'Probar otra vez'));
}

/** Pinta el resultado de una petición dentro de slot, con espera y errores. */
async function load(slot, ask, draw) {
  const mine = turn;
  slot.replaceChildren(spinner());
  try {
    const data = await ask();
    if (mine === turn) slot.replaceChildren(...[draw(data)].flat().filter(Boolean));
  } catch (e) {
    if (mine === turn) slot.replaceChildren(problem(e, () => load(slot, ask, draw)));
  }
}

function render() {
  turn++;
  cleanup?.();
  cleanup = null;
  const [, page = '', id = ''] = location.hash.split('/');
  const safe = /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  window.scrollTo(0, 0);
  if (page === 'seguir' && safe) {
    // También sin sesión ni cobertura: la ruta está guardada en el móvil
    drawTabs(null);
    return followPage(safe);
  }
  if (!api.uid()) {
    drawTabs(null);
    return page === 'recuperar' ? forgotPage() : accountPage();
  }
  if (page === 'ruta' && safe) {
    drawTabs('rutas');
    return routePage(safe);
  }
  if (page === 'piloto' && safe) {
    drawTabs(safe === api.uid() ? 'perfil' : 'pilotos');
    return pilotPage(safe);
  }
  if (page === 'coche' && (safe || id === 'nuevo')) {
    drawTabs('perfil');
    return carPage(safe);
  }
  if (page === 'mapa') {
    drawTabs('mapa');
    return routesPage(true);
  }
  if (page === 'retos') {
    drawTabs('retos');
    return challengesPage();
  }
  if (page === 'pilotos') {
    drawTabs('pilotos');
    return pilotsPage();
  }
  if (page === 'perfil') {
    drawTabs('perfil');
    return pilotPage(api.uid());
  }
  drawTabs('rutas');
  return routesPage();
}

// --- Entrar y registrarse --------------------------------------------------------

function field(label, props) {
  const input = h('input', { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', required: true, ...props });
  return [h('label', { class: 'field' }, h('span', null, label), input), input];
}
const logo = () => h('div', { class: 'logo' }, h('img', { src: 'icon-180.png', alt: '', width: 84, height: 84 }),
  h('h1', null, 'CRAWLER', h('em', null, 'TRACK')), h('p', null, 'Tus rutas. Tu inclinación. Tus vuelcos.'));

function savedBox() {
  const l = savedRoutes();
  return l.length > 0 && h('div', { class: 'box' }, h('h2', null, 'Guardadas en este móvil'),
    h('p', { class: 'dim' }, 'Las puedes seguir aunque no haya cobertura.'),
    l.map(r => h('a', { class: 'row', href: `#/seguir/${r.id}` },
      h('div', { class: 'grow' }, h('b', null, r.title), h('small', null, `${r.author} · ${km(r.meters)}`)), h('span', { class: 'go' }, 'Seguir'))));
}

/** Evita dos envíos a la vez y enseña el error debajo del formulario. */
function form(kids, label, submit) {
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { class: 'btn', type: 'submit' }, label);
  return h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault();
    if (btn.disabled) return;
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Un momento…';
    try {
      await submit();
    } catch (x) {
      err.textContent = x.message;
    }
    btn.disabled = false;
    btn.textContent = label;
  } }, kids, err, btn);
}

function accountPage(create = false, mail = '') {
  const [fName, name] = field('Nombre', { autocomplete: 'name', autocapitalize: 'words', maxlength: 60 });
  const [fUser, user] = field('Usuario (@)', { autocomplete: 'off', maxlength: 24 });
  const [fMail, email] = field('Correo electrónico', { type: 'email', autocomplete: 'email', inputmode: 'email', value: mail });
  const [fPass, pass] = field('Contraseña', { type: 'password', autocomplete: create ? 'new-password' : 'current-password' });
  const keep = h('input', { type: 'checkbox', checked: true });

  async function submit() {
    const m = email.value.trim();
    if (create && name.value.trim().length < 2) throw new Error('Escribe tu nombre');
    if (!/^\S+@\S+\.\S+$/.test(m)) throw new Error('Correo no válido');
    if (pass.value.length < 6) throw new Error('La contraseña necesita 6 caracteres como mínimo');
    if (!create) {
      try {
        await api.signIn(m, pass.value, keep.checked);
      } catch (e) {
        if (e.message !== api.NOT_CONFIRMED) throw e;
        api.resend(m).catch(() => {});
        return codePage(m, keep.checked);
      }
      return render();
    }
    const u = user.value.trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9_.]{3,24}$/.test(u)) throw new Error('El usuario: de 3 a 24 letras sin acentos, números, punto o guion bajo');
    if (!await api.usernameAvailable(u)) throw new Error(`El usuario @${u} ya existe: elige otro`);
    if (await api.signUp(m, pass.value, name.value.trim(), u, keep.checked)) render();
    else codePage(m, keep.checked);
  }

  const tab = (text, on) => h('button', { type: 'button', class: create === on ? 'on' : '', 'aria-pressed': String(create === on),
    onclick: () => accountPage(on, email.value) }, text);
  view.replaceChildren(h('div', { class: 'page account' }, logo(),
    h('div', { class: 'seg' }, tab('Entrar', false), tab('Crear cuenta', true)),
    form([create && [fName, fUser], fMail, fPass,
      h('label', { class: 'check' }, keep, 'Mantener la sesión abierta en este móvil')], create ? 'Crear cuenta' : 'Entrar', submit),
    !create && h('button', { class: 'link', type: 'button', onclick: () => forgotPage(email.value.trim()) }, '¿Has olvidado la contraseña?'),
    create && h('p', { class: 'dim center' }, 'Te enviaremos un código al correo para activar la cuenta.'),
    savedBox()));
}

/** Contraseña olvidada: primero el correo y luego el código con la contraseña nueva. */
function forgotPage(mail = '') {
  const [fMail, email] = field('Correo electrónico', { type: 'email', autocomplete: 'email', inputmode: 'email', value: mail });
  view.replaceChildren(h('div', { class: 'page account' }, logo(),
    h('h2', { class: 'center' }, 'Recuperar la cuenta'),
    h('p', { class: 'center' }, 'Escribe el correo de tu cuenta y te enviaremos un código para poner otra contraseña.'),
    form([fMail], 'Enviar código', async () => {
      const m = email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(m)) throw new Error('Correo no válido');
      await api.recover(m);
      resetPage(m);
    }),
    h('button', { class: 'link', type: 'button', onclick: () => accountPage(false, email.value.trim()) }, 'Volver')));
}

function resetPage(mail) {
  const [fCode, code] = field('Código del correo', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 10 });
  const [fPass, pass] = field('Contraseña nueva', { type: 'password', autocomplete: 'new-password' });
  const [fAgain, again] = field('Repite la contraseña', { type: 'password', autocomplete: 'new-password' });
  let pending = null; // código ya aceptado, por si falla el guardado de la contraseña
  view.replaceChildren(h('div', { class: 'page account' }, logo(),
    h('h2', { class: 'center' }, 'Contraseña nueva'),
    h('p', { class: 'center' }, 'Si hay una cuenta con ', h('b', null, mail), ', te llegará un código. Si no lo ves, mira en el correo no deseado. Al cambiarla, en la app y en otros móviles tendrás que volver a entrar.'),
    form([fCode, fPass, fAgain], 'Guardar y entrar', async () => {
      const t = code.value.trim();
      if (!/^\d{6,10}$/.test(t)) throw new Error('Escribe el código que te ha llegado');
      if (pass.value.length < 6) throw new Error('La contraseña necesita 6 caracteres como mínimo');
      if (pass.value !== again.value) throw new Error('Las dos contraseñas no son iguales');
      pending ??= await api.checkRecovery(mail, t);
      code.disabled = true;
      await api.newPassword(pending, pass.value, true);
      toast('Contraseña cambiada');
      history.replaceState(null, '', '#/rutas');
      render();
    }),
    h('button', { class: 'link', type: 'button', onclick: () => forgotPage(mail) }, 'No me llega: pedir otro código'),
    h('button', { class: 'link', type: 'button', onclick: () => accountPage(false, mail) }, 'Volver')));
}

function codePage(mail, keep) {
  const [fCode, code] = field('Código del correo', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 10 });
  const again = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
    again.disabled = true;
    try {
      await api.resend(mail);
      toast('Código enviado otra vez');
    } catch (e) {
      toast(e.message);
    }
    setTimeout(() => { again.disabled = false; }, 30000);
  } }, 'Enviar otra vez');
  view.replaceChildren(h('div', { class: 'page account' }, logo(),
    h('h2', { class: 'center' }, 'Activa tu cuenta'),
    h('p', { class: 'center' }, 'Escribe el código que hemos enviado a ', h('b', null, mail), '. Si no lo ves, mira en el correo no deseado.'),
    form([fCode], 'Activar', async () => {
      const c = code.value.replace(/\s/g, '');
      if (c.length < 6) throw new Error('Escribe el código completo');
      await api.verify(mail, c, keep);
      render();
    }), again, h('button', { class: 'link', type: 'button', onclick: () => accountPage(false, mail) }, 'Volver')));
}

// --- Rutas ------------------------------------------------------------------------

function routeCard(r) {
  return h('a', { class: 'box card', href: `#/ruta/${r.id}` }, thumb(r.pts),
    h('div', { class: 'grow' },
      h('b', { class: 'title' }, r.title),
      h('small', null, [r.author, r.place, day(r.date)].filter(Boolean).join(' · ')),
      h('div', { class: 'mini' },
        h('span', null, km(r.meters)), h('span', null, `${num(r.maxIncl)}°`),
        r.rollovers > 0 && h('span', { class: 'red' }, r.rollovers === 1 ? '1 vuelco' : `${r.rollovers} vuelcos`),
        h('span', { class: 'dim' }, icon('heart', 15), r.likes), h('span', { class: 'dim' }, icon('chat', 15), r.comments),
        !r.isPublic && h('span', { class: 'dim' }, 'Privada'))));
}

function installTip() {
  const ios = /iPhone|iPad/.test(navigator.userAgent), app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!ios || app || localStorage.getItem('ct_tip')) return null;
  const box = h('div', { class: 'box note' }, h('b', null, 'Ponla como una app'),
    h('p', null, 'En Safari: botón Compartir › Añadir a pantalla de inicio.'),
    h('button', { class: 'btn small', type: 'button', onclick: () => { localStorage.setItem('ct_tip', 1); box.remove(); } }, 'Entendido'));
  return box;
}

const state = { where: 'todas' }; // el filtro es el mismo en Rutas y en Mapa

function locate() {
  return new Promise((ok, no) => navigator.geolocation.getCurrentPosition(p => ok(p.coords), e => no(new Error(e.code === 1
    ? `Sin permiso de ubicación. ${/iPhone|iPad/.test(navigator.userAgent)
      ? 'En Ajustes › Privacidad y seguridad › Localización › Sitios web de Safari.'
      : 'Pulsa el candado de la dirección, Permisos, y permite la ubicación.'}`
    : 'No encuentro tu ubicación. Prueba a cielo abierto.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }));
}

/** Botón «Dónde estoy»: va a mi posición; si se pulsa otra vez, vuelve a las rutas (home). La posición no sale del móvil. */
function meButton(map, home) {
  let me = null, ring = null, busy = false;
  const b = h('button', { class: 'mapbtn round', type: 'button', 'aria-label': 'Dónde estoy', onclick: async () => {
    if (busy) return;
    if (b.classList.contains('on')) {
      b.classList.remove('on');
      return home();
    }
    busy = true;
    b.classList.add('wait');
    try {
      const c = await locate(), at = [c.latitude, c.longitude];
      if (!b.isConnected) return; // ya se ha ido a otra pantalla
      me?.remove();
      ring?.remove();
      ring = L.circle(at, { radius: c.accuracy, color: '#1F7AFF', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
      me = L.marker(at, { icon: dot('me'), interactive: false, zIndexOffset: 1000 }).addTo(map);
      map.setView(at, Math.max(map.getZoom(), 15));
      b.classList.add('on');
    } catch (e) {
      if (b.isConnected) toast(e.message);
    } finally {
      busy = false;
      b.classList.remove('wait');
    }
  } }, icon('target', 22));
  map.on('dragstart', () => b.classList.remove('on'));
  return b;
}

/** Las mismas rutas y filtros en lista (Rutas) o en el mapa (Mapa). */
function routesPage(onMap = false) {
  const slot = h('div', { class: 'slot' });
  let list = null, map = null, asked = 0;
  cleanup = () => map?.remove();
  const chips = h('div', { class: 'chips' });
  const chip = (text, on, onclick) => h('button', { type: 'button', class: `chip ${on ? 'on' : ''}`, 'aria-pressed': String(on), onclick }, text);

  // Siguiendo, como en Inicio de la app: los círculos y el buscador para añadir gente aquí mismo
  const mates = h('div'), people = h('div');
  let count = null, finding = false;
  const findBtn = h('button', { class: 'btn ghost findbtn', type: 'button', onclick: () => {
    finding = !finding;
    people.replaceChildren(...(finding ? [pilotFinder(changed)] : []));
    findBtn.setAttribute('aria-expanded', String(finding));
    if (finding) people.querySelector('input')?.focus();
  } }, icon('search', 20), 'Buscar pilotos');
  const extra = h('div', null, findBtn, people, mates);
  async function drawMates() {
    const l = await api.followed().catch(() => null);
    if (!l) return;
    count = l.length;
    drawChips();
    mates.replaceChildren(...(l.length ? [h('div', { class: 'mates' }, l.map(p =>
      h('a', { href: `#/piloto/${p.id}` }, avatar(p.name, api.avatarUrl(p.avatar_path)), h('span', null, p.name))))] : []));
  }
  let again;
  function changed() {
    drawMates();
    clearTimeout(again);
    again = setTimeout(ask, 800); // espera por si sigue a varios seguidos
  }

  function drawChips() {
    chips.replaceChildren(
      chip('Todas', state.where === 'todas', () => { state.where = 'todas'; ask(); }),
      chip(count == null ? 'Siguiendo' : `Siguiendo · ${count}`, state.where === 'sigo', () => { state.where = 'sigo'; ask(); }),
      chip('Cerca de mí', state.where === 'cerca', () => { state.where = 'cerca'; ask(); }),
      chip('Mis rutas', state.where === 'mias', () => { state.where = 'mias'; ask(); }),
    );
    extra.hidden = onMap || state.where !== 'sigo';
  }

  function drawList(l) {
    list = l;
    map?.remove();
    map = null;
    if (!l.length) return h('div', { class: 'empty' }, h('h3', null, 'Aún no hay rutas'), h('p', { class: 'dim' }, {
      cerca: 'No hay rutas a menos de 100 km.',
      sigo: count === 0 ? `Todavía no sigues a nadie. ${onMap ? 'Añade gente en Pilotos.' : 'Pulsa «Buscar pilotos» para añadir gente.'}`
        : 'Los pilotos que sigues todavía no tienen rutas públicas. Cuando publiquen una, saldrá aquí.',
      mias: 'Todavía no has publicado ninguna ruta. Se graban con la app de Android.',
    }[state.where] ?? 'Todavía nadie ha publicado rutas.'));
    if (onMap) return h('div', { class: 'bigmap' });
    return l.map(routeCard);
  }

  function drawMap() {
    const el = slot.querySelector('.bigmap');
    if (!el) return;
    const m = makeMap(el);
    map = m.map;
    const all = L.featureGroup().addTo(map);
    const home = () => m.map.fitBounds(all.getBounds(), { padding: [30, 30], maxZoom: 16, animate: false });
    el.parentNode.append(h('div', { class: 'maptools' }, m.layerButton, meButton(m.map, home)));
    const open = h('div', { class: 'mapcard' });
    el.parentNode.append(open);
    // Las de más respetos, encima
    for (const r of [...list].sort((a, b) => a.score - b.score)) {
      const pick = () => open.replaceChildren(routeCard(r));
      drawRoute(all, r.pts, { width: 4, onclick: pick });
      L.marker([r.pts[0].lat, r.pts[0].lon], { icon: dot('start') }).on('click', pick).addTo(all);
    }
    home();
  }

  async function ask() {
    drawChips();
    list = null;
    const n = ++asked, inner = h('div', { class: 'slot' }); // lo que llega tarde de otro filtro se ignora
    slot.replaceChildren(inner);
    await load(inner, async () => {
      if (state.where === 'sigo') return remember(await api.followingFeed());
      if (state.where === 'mias') return remember(await api.pilotRoutes(api.uid()));
      if (state.where !== 'cerca') return remember(await api.feed());
      const p = await locate();
      return remember(await api.near(p.latitude, p.longitude));
    }, l => n === asked && drawList(l));
    if (n === asked && list && slot.isConnected) drawMap();
  }

  view.replaceChildren(bar(onMap ? 'Mapa' : 'Rutas'),
    h('div', { class: 'page' }, !onMap && installTip(), chips, extra, slot, !onMap && savedBox()));
  ask();
  drawMates();
}

// --- Una ruta -----------------------------------------------------------------------

function routePage(id) {
  const slot = h('div', { class: 'page' });
  const mine = turn;
  view.replaceChildren(bar('Ruta', true), slot);

  async function ask() {
    const r = await api.route(id);
    if (!r) throw new Error('Esta ruta ya no está, o su piloto la ha puesto privada.');
    remember([r]);
    return r;
  }

  load(slot, ask, r => {
    const mapEl = h('div', { class: 'map' }), tools = h('div', { class: 'maptools' });
    const extra = h('div', null, spinner());
    const like = h('button', { class: 'btn ghost', type: 'button' });
    const drawLike = () => {
      like.className = `btn ghost ${r.liked ? 'liked' : ''}`;
      like.setAttribute('aria-pressed', String(r.liked));
      like.replaceChildren(icon('heart', 20), r.likes === 1 ? '1 respeto' : `${r.likes} respetos`);
    };
    const flip = () => {
      r.liked = !r.liked;
      r.likes += r.liked ? 1 : -1;
      drawLike();
    };
    like.addEventListener('click', async () => {
      if (like.disabled) return;
      like.disabled = true;
      flip();
      try {
        await api.setLike(r.id, r.liked);
      } catch (e) {
        flip();
        toast(e.message);
      }
      like.disabled = false;
    });
    drawLike();

    // El mapa necesita estar ya en la pantalla para saber su tamaño
    queueMicrotask(async () => {
      if (mine !== turn) return;
      const m = makeMap(mapEl);
      cleanup = () => m.map.remove();
      let line = drawRoute(m.map, r.pts);
      const home = () => m.map.fitBounds(line.getBounds(), { padding: [24, 24], maxZoom: 18, animate: false });
      tools.append(m.layerButton, meButton(m.map, home));
      home();
      const a = r.pts[0], z = r.pts[r.pts.length - 1];
      L.marker([z.lat, z.lon], { icon: dot('end', 'B'), interactive: false }).addTo(m.map);
      L.marker([a.lat, a.lon], { icon: dot('start', 'A'), interactive: false }).addTo(m.map);
      load(extra, () => (r.details = api.details(r.id)), d => {
        for (const e of d.events) {
          if (e.type === 1) L.marker([e.at.lat, e.at.lon], { icon: dot('flip', '!'), interactive: false }).addTo(m.map);
        }
        for (const p of d.photos) {
          if (p.at) L.marker([p.at.lat, p.at.lon], { icon: dot('photo') }).on('click', () => bigPhoto(p)).addTo(m.map);
        }
        return [photoStrip(d.photos), commentsBox(r, d.comments)];
      });
      r.loading = api.fullTrack(r);
      const full = await r.loading;
      if (full && mine === turn) {
        r.full = full;
        line.remove();
        line = drawRoute(m.map, full);
      }
    });

    return [
      h('div', { class: 'mapwrap' }, mapEl, tools),
      h('h2', { class: 'big' }, r.title),
      h('a', { class: 'row author', href: `#/piloto/${r.owner}` }, avatar(r.author, r.avatar),
        h('div', { class: 'grow' }, h('b', null, r.author), h('small', null, [r.place, day(r.date), r.car].filter(Boolean).join(' · ')))),
      h('div', { class: 'two' },
        h('a', { class: 'btn', href: `#/seguir/${r.id}` }, icon('route', 20), 'Seguir ruta'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => (r.canDownload || r.owner === api.uid()
          ? downloadBox(r) : toast(`${r.author} no permite descargar esta ruta`)) }, icon('down', 20), 'Descargar')),
      h('div', { class: 'stats' },
        stat('Distancia', km(r.meters)), stat('Tiempo', time(r.seconds)), stat('Subida', `${num(r.gain)} m`),
        stat('Inclinación', `${num(r.maxIncl)}°`), stat('Vuelcos', num(r.rollovers)),
        stat('Origen', { modulo: 'Módulo', movil: 'Móvil', importada: 'Importada' }[r.origin] ?? '–')),
      like, extra,
    ];
  });
}

/** Elegir el formato, como en Exportar de la app. */
function downloadBox(r) {
  const close = () => d.close();
  const options = FORMATS.map(([f, text]) => h('button', { class: 'row format', type: 'button', onclick: async e => {
    const b = e.currentTarget;
    options.forEach(o => { o.disabled = true; });
    b.classList.add('busy');
    try {
      const [full, det] = await Promise.all([r.full ?? r.loading, r.details]);
      const file = await buildFile({ ...r, pts: full ?? r.pts, events: det?.events ?? [], photos: det?.photos ?? [] }, f);
      const how = await deliver(file);
      if (how === 'saved') toast(`Descargada: ${file.name}`);
      if (how !== 'cancelled') close();
    } catch {
      toast('No se ha podido descargar. Mira si tienes cobertura y prueba otra vez.');
      r.details = api.details(r.id); // por si lo que falló fue la carga
      r.details.catch(() => {});
    }
    options.forEach(o => { o.disabled = false; });
    b.classList.remove('busy');
  } }, h('span', { class: 'ext' }, f.toUpperCase()), h('small', null, text)));
  const d = h('dialog', { class: 'sheet', onclick: e => { if (e.target === d) close(); }, onclose: () => d.remove() },
    h('div', { class: 'in' }, h('h2', null, 'Descargar ruta'), options,
      h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancelar')));
  document.body.append(d);
  d.showModal();
}

function bigPhoto(p) {
  const d = h('dialog', { class: 'photo', onclick: () => d.close(), onclose: () => d.remove() },
    h('img', { src: p.src, alt: p.caption || 'Foto de la ruta' }), p.caption && h('p', null, p.caption));
  document.body.append(d);
  d.showModal();
}
const photoStrip = photos => photos.length > 0 && h('div', { class: 'strip' }, photos.map(p =>
  h('button', { type: 'button', 'aria-label': p.caption || 'Ver foto', onclick: () => bigPhoto(p) }, h('img', { src: p.src, alt: '', loading: 'lazy' }))));

function commentsBox(r, list) {
  const items = h('div');
  const draw = l => items.replaceChildren(...(l.length ? l.map(c => h('div', { class: 'row top' },
    avatar(c.user?.name, api.avatarUrl(c.user?.avatar_path)),
    h('div', { class: 'grow' }, h('b', null, c.user?.name || 'Piloto'), h('small', null, ` ${day(c.created_at)}`), h('p', null, c.text))))
    : [h('p', { class: 'dim' }, 'Todavía no hay comentarios.')]));
  draw(list);
  const [f, input] = field('Tu comentario', { autocapitalize: 'sentences', maxlength: 500, autocomplete: 'off' });
  return h('div', { class: 'box' }, h('h2', null, 'Comentarios'), items, form([f], 'Comentar', async () => {
    const t = input.value.trim();
    if (!t) throw new Error('Escribe algo primero');
    await api.comment(r.id, t);
    input.value = '';
    draw(await api.loadComments(r.id));
  }));
}

// --- Seguir una ruta -------------------------------------------------------------------

async function followPage(id) {
  const mine = turn;
  view.replaceChildren(spinner());
  const exit = () => (api.uid() ? go(`/ruta/${id}`) : go('/rutas'));
  const saved = savedRoute(id);
  const fresh = async () => {
    const base = routeCache.get(id) ?? await api.route(id);
    if (!base) return null;
    const pts = base.full ?? await api.fullTrack(base) ?? base.pts;
    saveRoute(base, pts);
    return { ...base, pts };
  };
  let r = null, failed = null;
  if (api.uid()) {
    try {
      // En el monte, con poca señal, no se espera si ya está guardada
      r = await Promise.race([fresh(), ...(saved ? [new Promise(ok => setTimeout(ok, 5000, null))] : [])]);
    } catch (e) {
      failed = e;
    }
  }
  r ??= saved;
  if (mine !== turn) return;
  if (r) cleanup = followScreen(view, r, exit);
  else view.replaceChildren(bar('Seguir ruta', true), h('div', { class: 'page' }, problem(failed ?? new Error('Esta ruta no está guardada en el móvil.'), render)));
}

// --- Retos --------------------------------------------------------------------------------

/** Se recorta, no se redondea: 9,96 km no debe verse como 10. */
const cut = (c, v) => num(Math.floor(v * 10 ** c.decimals + 1e-6) / 10 ** c.decimals, c.decimals) + (c.unit || '');
function left(ends) {
  const hours = (new Date(ends) - Date.now()) / 36e5;
  return hours < 0 ? 'Terminado' : hours < 24 ? 'Último día' : `Quedan ${Math.ceil(hours / 24)} días`;
}

function challenge(c) {
  const mine = Number(c.mine), goal = c.goal == null ? null : Number(c.goal), done = goal != null && mine >= goal;
  const status = goal != null
    ? (c.done ? `${c.done} ${c.done === 1 ? 'piloto lo ha' : 'pilotos lo han'} conseguido` : 'Nadie lo ha conseguido aún')
    : (c.top.length ? `Va primero: ${c.top[0].name}` : 'Todavía no ha empezado nadie');
  const prog = goal != null && h('progress', { max: goal, value: Math.min(mine, goal), class: done ? 'done' : '', 'aria-label': 'Lo que llevas' });
  return h('details', { class: 'box' },
    h('summary', null, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', { class: 'title' }, c.title), c.details && h('small', null, c.details)),
      h('b', { class: done ? 'val green' : 'val' }, cut(c, mine))), prog, h('small', null, `${status} · ${left(c.ends_at)}`)),
    c.top.length ? c.top.map(p => person(p.pos, p, cut(c, Number(p.value)))) : h('p', { class: 'dim' }, 'Todavía no ha empezado nadie.'));
}
const person = (pos, p, value) => h('a', { class: 'row', href: `#/piloto/${p.id}` },
  pos && h('span', { class: pos === 1 ? 'pos first' : 'pos' }, pos), avatar(p.name, api.avatarUrl(p.avatar ?? p.avatar_path), 's'),
  h('b', { class: 'grow' }, p.name, p.id === api.uid() && ' (tú)'), value && h('b', { class: 'val' }, value));

const BOARDS = [
  ['max_incl', 'Inclinación', v => `${num(v)}°`], ['km', 'Kilómetros', v => `${num(v, 1)} km`],
  ['rollovers', 'Vuelcos', v => num(v)], ['gain_m', 'Desnivel', v => `${num(v)} m`],
];

function challengesPage() {
  const a = h('div', { class: 'slot' }), b = h('div', { class: 'box' }), chips = h('div', { class: 'chips' });
  let asked = 0;
  function board(i) {
    const [key, , fmt] = BOARDS[i], n = ++asked;
    chips.replaceChildren(...BOARDS.map(([, name], k) =>
      h('button', { type: 'button', class: `chip ${k === i ? 'on' : ''}`, 'aria-pressed': String(k === i), onclick: () => board(k) }, name)));
    const slot = h('div');
    b.replaceChildren(slot);
    load(slot, () => api.leaderboard(key), l => n === asked && (l.length
      ? l.map((p, k) => person(k + 1, p, fmt(p[key]))) : h('p', { class: 'dim' }, 'Todavía nadie ha publicado rutas.')));
  }
  view.replaceChildren(bar('Retos'), h('div', { class: 'page' }, a, h('h2', null, 'Clasificación'), chips, b));
  load(a, api.challenges, l => (l.length
    ? [...l.map(challenge), h('p', { class: 'dim' }, 'Solo cuentan las rutas públicas. Las importadas no.')] : h('p', { class: 'dim' }, 'Ahora no hay retos.')));
  board(0);
}

// --- Pilotos --------------------------------------------------------------------------------

function followButton(id, on, changed) {
  const b = h('button', { type: 'button', onclick: async () => {
    b.disabled = true;
    try {
      await api.setFollow(id, !on);
      on = !on;
      draw();
      changed?.();
    } catch (e) {
      toast(e.message);
    }
    b.disabled = false;
  } });
  const draw = () => {
    b.textContent = on ? 'Siguiendo' : 'Seguir';
    b.className = on ? 'btn small ghost' : 'btn small';
  };
  draw();
  return b;
}

async function invite() {
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) return await navigator.share({ title: 'CrawlerTrack', text: 'Únete a CrawlerTrack, la app de rutas para crawlers RC', url });
    await navigator.clipboard.writeText(url);
    toast('Enlace copiado');
  } catch (e) {
    if (e.name !== 'AbortError') toast(url);
  }
}

/** Buscador de pilotos con el botón de seguir a la vista. */
function pilotFinder(changed) {
  const list = h('div', { class: 'box' });
  let wait, asked = 0;
  const find = h('input', { type: 'search', placeholder: 'Nombre, ciudad o club', 'aria-label': 'Buscar piloto', autocapitalize: 'none', autocorrect: 'off',
    oninput: () => { clearTimeout(wait); wait = setTimeout(search, 400); } });
  function search() {
    const n = ++asked, slot = h('div'), q = find.value.trim().replace(/^@/, '');
    list.replaceChildren(slot);
    load(slot, () => Promise.all([api.searchPilots(q), api.followingIds()]), ([l, mine]) => n === asked && (l.length
      ? l.map(p => h('div', { class: 'row' },
        h('a', { class: 'row grow', href: `#/piloto/${p.id}` }, avatar(p.name, api.avatarUrl(p.avatar_path), 's'),
          h('div', { class: 'grow' }, h('b', null, p.name), h('small', null, [`@${p.username}`, p.city].filter(Boolean).join(' · ')))),
        followButton(p.id, mine.has(p.id), changed)))
      : h('p', { class: 'dim' }, q ? 'No hay nadie con ese nombre.' : 'Todavía no hay más pilotos.')));
  }
  search();
  return h('div', { class: 'finder' }, find, list,
    h('button', { class: 'btn ghost', type: 'button', onclick: invite }, 'Invitar a un amigo'));
}

/** Todos los pilotos, con los que sigo arriba. */
function pilotsPage() {
  const mates = h('div');
  view.replaceChildren(bar('Pilotos'), h('div', { class: 'page' }, mates, pilotFinder(drawMates)));
  drawMates();

  /** Los que sigo, arriba, como en la app. */
  async function drawMates() {
    const l = await api.followed().catch(() => []);
    mates.replaceChildren(...(l.length ? [h('h2', null, `Siguiendo · ${l.length}`), h('div', { class: 'mates' }, l.map(p =>
      h('a', { href: `#/piloto/${p.id}` }, avatar(p.name, api.avatarUrl(p.avatar_path)), h('span', null, p.name))))] : []));
  }
}

function pilotPage(id) {
  const me = id === api.uid(), slot = h('div', { class: 'slot' }), list = h('div', { class: 'slot' });

  view.replaceChildren(bar(me ? 'Perfil' : 'Piloto', !me), h('div', { class: 'page' }, slot, h('h2', null, 'Rutas'), list,
    me && h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
      if (!confirm('¿Cerrar la sesión en este móvil?')) return;
      clearSaved();
      await api.signOut();
    } }, 'Cerrar sesión')));

  load(slot, async () => {
    const [p, following] = await Promise.all([api.pilot(id), me ? false : api.isFollowing(id)]);
    if (!p) throw new Error('Este piloto ya no está.');
    return { p, following };
  }, ({ p, following }) => {
    const s = p.stats;
    const btn = !me && h('button', { class: 'btn', type: 'button' });
    const draw = () => {
      btn.className = following ? 'btn ghost' : 'btn';
      btn.textContent = following ? 'Siguiendo' : 'Seguir a este piloto';
    };
    if (btn) {
      draw();
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api.setFollow(id, !following);
          following = !following;
          draw();
        } catch (e) {
          toast(e.message);
        }
        btn.disabled = false;
      });
    }
    return [
      h('div', { class: 'row who' }, avatar(p.name, api.avatarUrl(p.avatar_path), 'l'),
        h('div', { class: 'grow' }, h('h2', { class: 'big' }, p.name), h('small', null, `@${p.username}`),
          h('small', null, `Sigue a ${p.following}`))),
      btn,
      h('div', { class: 'stats' }, stat('Rutas', num(s?.routes ?? 0)), stat('Distancia', `${num(s?.km ?? 0, 1)} km`),
        stat('Subida', `${num(s?.gain_m ?? 0)} m`), stat('Inclinación', `${num(s?.max_incl ?? 0)}°`), stat('Vuelcos', num(s?.rollovers ?? 0)), stat('Seguidores', num(p.followers))),
      (me || p.cars.length > 0) && h('div', { class: 'box' }, h('h2', null, 'Garaje'), p.cars.map(c => carRow(c, me)),
        me && h('a', { class: 'btn ghost', href: '#/coche/nuevo' }, 'Añadir un coche')),
    ];
  });
  load(list, async () => remember(await api.pilotRoutes(id)), l => (l.length ? l.map(routeCard) : h('p', { class: 'dim' }, 'Todavía no hay rutas.')));
}

// --- Garaje -----------------------------------------------------------------------------------

const SPECS = [['motor', 'Motor'], ['esc', 'ESC (variador)'], ['servo', 'Servo'], ['wheels', 'Ruedas']];

function carRow(c, me) {
  const src = api.avatarUrl(c.photo_path);
  const pic = h('button', { class: 'carpic', type: 'button', disabled: !src, 'aria-label': `Ver la foto de ${c.name}`,
    onclick: () => bigPhoto({ src, caption: c.name }) }, src ? h('img', { src, alt: '', loading: 'lazy' }) : c.name.trim().charAt(0).toUpperCase());
  const specs = [...SPECS.map(([k]) => c[k]), c.weight_g && `${num(c.weight_g)} g`].filter(Boolean).join(' · ');
  return h('div', { class: 'row' }, pic,
    h('div', { class: 'grow' }, h('b', { class: 'title' }, c.name), h('small', null, `${c.scale} · ${c.cells}S ${c.capacity} mAh`), specs && h('small', null, specs)),
    me && h('a', { class: 'go', href: `#/coche/${c.id}`, 'aria-label': `Editar ${c.name}` }, 'Editar'));
}

/** Foto de 800 px como mucho, en JPG. Al volver a dibujarla se pierde el sitio donde se hizo. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.75));
    if (!blob) throw new Error();
    return blob;
  } catch {
    throw new Error('No puedo abrir esa foto. Prueba con otra.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function pick(label, values, value) {
  const s = h('select', null, values.map(([v, text]) => h('option', { value: v, selected: String(v) === String(value) }, text)));
  return [h('label', { class: 'field' }, h('span', null, label), s), s];
}

function carPage(id) {
  const slot = h('div', { class: 'page' }), mine = turn;
  view.replaceChildren(bar(id ? 'Editar coche' : 'Coche nuevo', true), slot);
  load(slot, async () => {
    if (!id) return { scale: '1:10', cells: 2, capacity: 2200 };
    const c = await api.car(id);
    if (!c) throw new Error('Este coche ya no está.');
    return c;
  }, c => {
    let photo, shown = null; // photo: undefined = sin cambios, null = quitarla
    const frame = h('div', { class: 'carphoto' });
    const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden', 'aria-label': 'Foto del coche' });
    const choose = h('button', { class: 'btn ghost', type: 'button', onclick: () => file.click() });
    const drop = h('button', { class: 'link', type: 'button', onclick: () => { photo = null; draw(); } }, 'Quitar la foto');
    function draw() {
      if (shown) URL.revokeObjectURL(shown);
      shown = photo ? URL.createObjectURL(photo) : null;
      const src = shown ?? (photo === null ? null : api.avatarUrl(c.photo_path));
      frame.replaceChildren(src ? h('img', { src, alt: 'Foto del coche' }) : h('span', { class: 'dim' }, 'Sin foto'));
      choose.textContent = src ? 'Cambiar la foto' : 'Poner una foto';
      drop.hidden = !src;
    }
    file.addEventListener('change', async () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      try {
        photo = await shrink(f);
        draw();
      } catch (e) {
        toast(e.message);
      }
    });
    draw();
    cleanup = () => { if (shown) URL.revokeObjectURL(shown); };

    const scales = ['1:6', '1:8', '1:10', '1:12', '1:14', '1:16', '1:18', '1:24'];
    if (!scales.includes(c.scale)) scales.push(c.scale);
    const [fName, name] = field('Nombre', { maxlength: 60, autocomplete: 'off', autocapitalize: 'words', value: c.name ?? '' });
    const [fScale, scale] = pick('Escala', scales.map(s => [s, s]), c.scale);
    const [fCells, cells] = pick('Batería', [1, 2, 3, 4, 5, 6].map(n => [n, `${n}S`]), c.cells);
    const [fCap, cap] = field('Capacidad (mAh)', { inputmode: 'numeric', autocomplete: 'off', value: c.capacity });
    const specs = SPECS.map(([k, label]) => [k, ...field(label, { maxlength: 60, autocomplete: 'off', autocapitalize: 'sentences', value: c[k] ?? '' })]);
    const [fWeight, weight] = field('Peso (gramos)', { inputmode: 'numeric', autocomplete: 'off', value: c.weight_g ?? '' });
    const whole = (input, label, min, max) => {
      const n = Number(input.value.trim());
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label}: un número entre ${num(min)} y ${num(max)}, sin puntos`);
      return n;
    };

    return [
      frame, file, choose, drop,
      form([fName, h('div', { class: 'inline' }, fScale, fCells), fCap, h('h2', null, 'Ficha (opcional)'), specs.map(s => s[1]), fWeight], 'Guardar', async () => {
        if (!name.value.trim()) throw new Error('Ponle un nombre al coche');
        const row = {
          name: name.value.trim(), scale: scale.value, cells: Number(cells.value), capacity: whole(cap, 'Capacidad', 100, 20000),
          weight_g: weight.value.trim() ? whole(weight, 'Peso', 1, 50000) : null,
        };
        for (const [k, , input] of specs) row[k] = input.value.trim();
        await api.saveCar(id ? c : null, row, photo);
        toast('Coche guardado');
        if (mine === turn) go('/perfil');
      }),
      id && h('button', { class: 'link', type: 'button', onclick: async e => {
        if (!confirm(`¿Borrar ${c.name} de tu garaje?`)) return;
        e.target.disabled = true;
        try {
          await api.deleteCar(c);
          if (mine === turn) go('/perfil');
        } catch (x) {
          toast(x.message);
          e.target.disabled = false;
        }
      } }, 'Borrar este coche'),
    ];
  });
}

// --- Arranque ---------------------------------------------------------------------------------

api.setOnLogout(() => {
  routeCache.clear();
  if (location.hash.startsWith('#/seguir/')) return; // no cortar a quien va siguiendo una ruta
  if (location.hash === '#/rutas') render();
  else go('/rutas');
});
window.addEventListener('hashchange', render);
render();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
