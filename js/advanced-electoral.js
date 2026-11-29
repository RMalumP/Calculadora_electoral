/**
 * advanced-electoral.js
 * Modo «Electoral» de la calculadora avanzada: la noche de las elecciones.
 *
 * Se fija el sistema una vez (elección base, circunscripción, fórmula y
 * barrera), se pliega, y a partir de ahí sólo se meten porcentajes provincia
 * a provincia. Todo se apoya en lo que ya hay:
 *   · los porcentajes son el escenario por % de la avanzada (_advEdits con
 *     vacio/pct/validRef), así que el mapa, el pactómetro y el resto de la
 *     avanzada ven los mismos datos;
 *   · los escaños por provincia son las ediciones de escaños de siempre;
 *   · la «elección anterior» es el cálculo sin ediciones (_advPristine).
 *
 * Lo que este modo añade por su cuenta (escrutado, chinchetas, instantáneas,
 * nombres de partido, proyección) vive en _elec y se guarda con la sesión.
 * La proyección de las provincias sin datos se calcula aparte y sólo se
 * enseña en el marcador: nunca entra en _advResult, ni por tanto en el mapa.
 */

const ELEC_FILAS_VISIBLES_MIN = 1;   // % mínimo en la anterior para salir de serie en la tarjeta

let _elec = elecEstadoVacio();
let _elecModal = null;           // 'partidos' | 'escanos' | 'filo' | 'varias' | 'instantaneas' | 'pegar' | null
let _elecFoco = null;            // { k, sel } casilla a recuperar tras repintar
let _elecProyeccion = null;      // resultado aparte con las provincias sin datos estimadas
let _elecNuevoPartido = null;    // siglas pendientes de dar de alta en la tarjeta
let _elecVerTodos = false;       // la tarjeta enseña todas las candidaturas
let _elecBusca = '';
let _elecVerBloques = false;
let _elecMarcadorTodos = false;
let _elecAgrTodos = false;       // votos escrutados: todas las candidaturas
let _elecPartidosFiltro = null;  // lista de partidos: 'congreso' | 'senado' | 'todos' (null = la cámara abierta)  // el marcador enseña también los que no tienen escaño
let _elecEditPartido = null;   // clave del partido que se está modificando en la lista

function elecEstadoVacio() {
  return {
    fijado: false,
    sel: '',
    escrutado: {},
    pins: [],
    renombres: {},
    instantaneas: [],
    compara: null,
    proyeccion: false,
    // Elección con la que se comparan subidas y bajadas (panel y mapa).
    // null = la elección base, que es la más reciente al abrir.
    comparaEleccion: null,
    camara: 'congreso',
    senado: { asientos: {}, votos: {} },
    // Bloques del pactómetro (izquierda/derecha) puestos desde aquí.
    bloques: {},
    // Partidos quitados de la lista (los de la elección base no se pueden
    // borrar del todo: se ocultan y vuelven si se escriben sus siglas).
    ocultos: [],
    // Mapa fijo en la pantalla principal, bajo el marcador. Apagado de serie:
    // el mapa también se puede abrir en su ventana con «🗺 Mapa».
    mapaEnPantalla: false,
    // El mapa sólo con el escrutinio, sin subidas, bajadas ni vuelcos.
    mapaSinComparar: false,
    // Lo mismo en el panel (marcador y tarjeta): sin ▲▼ ni columna «Ant.».
    panelSinComparar: false,
    // Partidos que cuentan dentro de otro mayor: { pequeño: mayor }.
    juntos: {},
    // Cuadro extra con los totales: null | 'ccaa' | 'nacional' | 'ambos'.
    agregados: null,
    agregadoCcaa: null
  };
}

/* ── Estado: sesión y modo ─────────────────────────────────── */

function elecActivo() {
  return select('.adv-workspace')?.dataset.mode === 'electoral';
}

/** Lo que se guarda con la sesión de la avanzada. */
function elecAnotar() {
  return JSON.parse(JSON.stringify(_elec));
}

function elecRecuperar(e) {
  _elec = { ...elecEstadoVacio(), ...(e || {}) };
  if (!_elec.senado) _elec.senado = { asientos: {}, votos: {} };
  if (!_elec.bloques) _elec.bloques = {};
  if (!Array.isArray(_elec.ocultos)) _elec.ocultos = [];
  if (!_elec.juntos || typeof _elec.juntos !== 'object') _elec.juntos = {};
  // El puente con la web oficial hay que volver a abrirlo tras recargar.
  if (_elec.oficial) _elec.oficial.puente = null;
  Object.entries(_elec.bloques).forEach(([k, b]) => elecBloqueAlPactometro(k, b));
  _elecRef = null;
  if (_elec.comparaEleccion) elecCargarReferencia(_elec.comparaEleccion);
}

/** Al cargar otra elección los datos de la noche dejan de valer. */
function elecOlvidar() {
  const { renombres, senado, camara, bloques, ocultos, mapaEnPantalla, mapaSinComparar, panelSinComparar, juntos, oficial, agregados, agregadoCcaa } = _elec;
  _elec = { ...elecEstadoVacio(), renombres, senado, camara, bloques, ocultos, mapaEnPantalla, mapaSinComparar, panelSinComparar, juntos, agregados, agregadoCcaa, agrSumarJuntos: _elec.agrSumarJuntos,
            oficial: oficial ? { ...oficial, ultima: null, real: null } : undefined };
  _elecProyeccion = null;
  _elecRef = null;
}

/**
 * Nombres y siglas cambiados en el menú de partidos. Se aplican sobre la lista
 * de candidaturas antes de calcular, así que la clave (y con ella la elección
 * anterior, los colores y las comparaciones) sigue siendo la misma.
 */
function elecAplicarRenombres(parties) {
  const r = _elec.renombres || {};
  if (!Object.keys(r).length) return parties;
  return parties.map(p => r[p.key] ? { ...p, ...r[p.key] } : p);
}

/* ── Elección de referencia para las comparaciones ─────────── */

let _elecRef = null;   // { key, etiqueta, porCodigo: Map(código → { validos, votos: Map, escanos: Map }) }

/** Convocatorias del ámbito cargado, de la más reciente a la más antigua. */
function elecConvocatorias() {
  if (typeof advElectionDates !== 'function' || !_advParties) return [];
  return [...advElectionDates(_advParties)].reverse();
}

function elecEtiquetaConv(key) {
  const e = elecConvocatorias().find(x => String(x.key) === String(key));
  return e ? advElectionLabel(e) : String(key || '');
}

/** Elige con qué elección se comparan subidas y bajadas (null = la base). */
async function elecSetComparaEleccion(key) {
  const base = _advParties?.eleccion?.key;
  _elec.comparaEleccion = (!key || String(key) === String(base)) ? null : String(key);
  _elecRef = null;
  if (_elec.comparaEleccion) await elecCargarReferencia(_elec.comparaEleccion);
  if (typeof MAPA_SIM !== 'undefined') MAPA_SIM.actualizar();
  elecRender();
  if (typeof _advPopupKind !== 'undefined' && _advPopupKind === 'mapa') advPopupRender();
}

async function elecCargarReferencia(key) {
  try {
    const ambito = select('#adv-election')?.value;
    const datos = await advGetElectionData(ambito, key);
    if (_elec.comparaEleccion !== String(key)) return;
    const porCodigo = new Map();
    (datos.rows || []).forEach(r => {
      const c = MAPA_NORM_CODIGO(r.provCode);
      let x = porCodigo.get(c);
      if (!x) { x = { validos: 0, votos: new Map(), escanos: new Map() }; porCodigo.set(c, x); }
      x.validos += r.votosValidos || 0;
      r.parties.forEach(p => {
        const s = p.siglas || p.key;
        if (p.votes) x.votos.set(s, (x.votos.get(s) || 0) + p.votes);
        if (p.realSeats) x.escanos.set(s, (x.escanos.get(s) || 0) + p.realSeats);
      });
    });
    _elecRef = { key: String(key), etiqueta: elecEtiquetaConv(key), porCodigo };
    if (typeof MAPA_SIM !== 'undefined') MAPA_SIM.actualizar();
    elecRender();
    if (typeof _advPopupKind !== 'undefined' && _advPopupKind === 'mapa') advPopupRender();
  } catch (e) {
    _elec.comparaEleccion = null;
    _elecRef = null;
    elecAviso('No se ha podido cargar esa elección para comparar');
    elecRender();
  }
}

const MAPA_NORM_CODIGO = c => String(c ?? '').trim().replace(/^0+(?=\d)/, '');

/** Siglas de la referencia → clave de la candidatura actual que les toca. */
function elecClaveDe(siglas) {
  const n = elecNorm(siglas);
  const p = elecPartidos().find(q => q.key === siglas || elecNorm(q.siglas) === n || elecNorm(q.key) === n);
  return p ? p.key : siglas;
}

/**
 * Con qué se compara una circunscripción: escaños y % por clave de partido.
 * Sin elección elegida, la base (el cálculo sin ediciones); con una, sus
 * resultados reales en los mismos códigos de provincia.
 */
function elecRefDistrito(d) {
  if (_elec.comparaEleccion && _elecRef) {
    const escanos = new Map(), votos = new Map();
    let validos = 0, hay = false;
    (d.codigos || []).forEach(c => {
      const x = _elecRef.porCodigo.get(MAPA_NORM_CODIGO(c));
      if (!x) return;
      hay = true;
      validos += x.validos;
      x.escanos.forEach((n, s) => { const k = elecDentroDe(elecClaveDe(s)); escanos.set(k, (escanos.get(k) || 0) + n); });
      x.votos.forEach((n, s) => { const k = elecDentroDe(elecClaveDe(s)); votos.set(k, (votos.get(k) || 0) + n); });
    });
    if (!hay) return null;
    return { escanos, validos, votos, pct: k => validos ? (votos.get(k) || 0) / validos * 100 : 0, tiene: k => votos.has(k) };
  }
  const a = elecAnterior(d.id);
  if (!a) return null;
  return {
    escanos: new Map(a.results.map(p => [p.key, p.seats])),
    validos: a.validVotes || 0,
    votos: a.partyVotes,
    pct: k => a.validVotes ? (a.partyVotes.get(k) || 0) / a.validVotes * 100 : 0,
    tiene: k => a.partyVotes.has(k)
  };
}

/**
 * Para el mapa (mapa-simulacion.js): los escaños «de antes» de una
 * circunscripción por siglas, de la elección elegida. null = los de la base.
 */
function elecReferenciaMapa(d) {
  if (!_elec.comparaEleccion || !_elecRef) return null;
  const out = {};
  (d.codigos || []).forEach(c => {
    const x = _elecRef.porCodigo.get(MAPA_NORM_CODIGO(c));
    x?.escanos.forEach((n, s) => {
      const p = elecPartidos().find(q => q.key === elecDentroDe(elecClaveDe(s)));
      const sig = p ? (p.siglas || p.key) : s;
      out[sig] = (out[sig] || 0) + n;
    });
  });
  return out;
}

/** Texto corto de con qué se compara. */
function elecTextoReferencia() {
  if (_elec.comparaEleccion) return _elecRef ? _elecRef.etiqueta : 'cargando…';
  return `${elecEtiquetaConv(_advParties?.eleccion?.key)} (base)`;
}

/* ── Utilidades ────────────────────────────────────────────── */

const elecNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^A-Z0-9+]/g, '');

const elecFmtPct = n => (Math.round((n || 0) * 100) / 100).toLocaleString('es-ES', { maximumFractionDigits: 2 });

function elecDistritos() {
  return _advResult ? _advResult.districts : [];
}

function elecDistrito(id) {
  return elecDistritos().find(d => d.id === id) || null;
}

function elecAnterior(id) {
  return _advPristine?.districts.find(d => d.id === id) || null;
}

function elecTieneDatos(id) {
  return Object.keys(_advEdits[id]?.pct || {}).length > 0;
}

function elecEstado(id) {
  if (!elecTieneDatos(id)) return 'vacia';
  return (Number(_elec.escrutado[id]) || 0) >= 100 ? 'completa' : 'parcial';
}

/** Todas las candidaturas conocidas, ya con los nombres cambiados. */
function elecPartidos() {
  return elecAplicarRenombres(advAllParties());
}

function elecPartidoPorTexto(txt) {
  const n = elecNorm(txt);
  if (!n) return null;
  const todos = elecPartidos();
  const exacto = todos.find(p => elecNorm(p.siglas) === n)
    || todos.find(p => elecNorm(p.key) === n)
    || todos.find(p => elecNorm(p.name) === n);
  if (exacto) return elecMostrarPartido(exacto);
  // «JUNTS» → «JxCAT - JUNTS»: casa con una parte de las siglas o del nombre.
  // Si casan varias, la que más votos tuvo en la base.
  const partes = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .split(/[^A-Z0-9+]+/).filter(Boolean);
  const cand = todos.filter(p => partes(p.siglas).includes(n) || partes(p.name).includes(n));
  if (!cand.length) return null;
  const votos = new Map((_advPristine?.national || []).map(p => [p.key, p.votes]));
  return elecMostrarPartido(cand.sort((x, y) => (votos.get(y.key) || 0) - (votos.get(x.key) || 0))[0]);
}

/* ── Partidos dentro de otro ─────────────────────────────── */

/** { pequeño: mayor } para el cálculo, sólo en el modo electoral fijado. */
function elecAbsorciones() {
  return elecActivo() && _elec.fijado ? { ...(_elec.juntos || {}) } : {};
}

/** Clave en la que cuenta un partido (la suya o la del mayor que lo incluye). */
function elecDentroDe(key) {
  let x = key;
  for (let i = 0; i < 10 && _elec.juntos?.[x]; i++) x = _elec.juntos[x];
  return x;
}

/** Mete `key` dentro de `mayor` (o lo saca con mayor vacío). */
function elecJuntar(key, mayor) {
  if (!_elec.juntos) _elec.juntos = {};
  if (!mayor || mayor === key) delete _elec.juntos[key];
  else {
    const fin = elecDentroDe(mayor);
    if (fin === key) return;                       // sin vueltas: A en B y B en A
    _elec.juntos[key] = fin;
    // Los que estaban dentro del pequeño pasan directamente al mayor.
    Object.keys(_elec.juntos).forEach(k => { if (_elec.juntos[k] === key) _elec.juntos[k] = fin; });
  }
  advRun();
}

/** Un partido quitado de la lista que se vuelve a escribir vuelve a salir. */
function elecMostrarPartido(p) {
  if (p && _elec.ocultos?.includes(p.key)) _elec.ocultos = _elec.ocultos.filter(k => k !== p.key);
  return p;
}

/** ¿En cuántas provincias (Congreso o Senado) tiene datos este partido? */
function elecUsosPartido(key) {
  let n = 0;
  Object.values(_advEdits).forEach(e => { if (e?.vacio && e.pct?.[key] > 0) n++; });
  Object.values(_elec.senado?.votos || {}).forEach(v => { if (v?.[key] > 0) n++; });
  return n;
}

/**
 * Quita un partido de la lista y sus datos de la noche (%, senadores y
 * bloque). Los creados aquí se borran del todo; los de la elección base se
 * ocultan, porque sus votos anteriores siguen haciendo falta para comparar.
 */
function elecEliminarPartido(key) {
  const p = elecPartidos().find(x => x.key === key);
  if (!p) return;
  const usos = elecUsosPartido(key);
  const nombre = p.siglas || p.name;
  if (usos && !confirm(`${nombre} tiene datos en ${usos} provincia${usos === 1 ? '' : 's'}. ¿Quitarlo y borrar esos datos?`)) return;
  const custom = !!_advCustomParties[key];
  Object.values(_advEdits).forEach(e => {
    if (!e?.vacio) return;
    if (e.pct) delete e.pct[key];
    if (custom && e.votes) delete e.votes[key];
    if (e.orden) e.orden = e.orden.filter(k => k !== key);
  });
  Object.values(_elec.senado?.votos || {}).forEach(v => { if (v) delete v[key]; });
  const kb = elecClaveBloque(p);
  if (elecBloqueDe(p)) { _elec.bloques[kb] = ''; elecBloqueAlPactometro(kb, ''); }
  if (custom) {
    delete _advCustomParties[key];
    delete _advPartyColors[key];
  } else {
    if (!_elec.ocultos.includes(key)) _elec.ocultos.push(key);
    // Si vuelve (al escribir sus siglas), que vuelva con su nombre de la base.
    delete _elec.renombres[key];
  }
  if (_elecEditPartido === key) _elecEditPartido = null;
  elecAviso(`${nombre} quitado`);
  advRun();
}

function elecGuardarPartido(key) {
  const fila = select(`#elec-panel tr[data-editando="${CSS.escape(key)}"]`);
  if (!fila) { _elecEditPartido = null; elecRender(); return; }
  const sig = fila.querySelector('.elec-p-sig')?.value.trim();
  const nom = fila.querySelector('.elec-p-nom')?.value.trim();
  if (!sig) { elecAviso('Las siglas no pueden quedar vacías'); return; }
  const otro = elecPartidos().find(p => p.key !== key && elecNorm(p.siglas) === elecNorm(sig));
  if (otro) { elecAviso(`Ya hay un partido con las siglas ${sig}`); return; }
  _elecEditPartido = null;
  elecRenombrar(key, { siglas: sig, name: nom || sig });
}

function elecColor(p) {
  return advPartyColor(p);
}

/** Orden estable de la tarjeta: el de la elección anterior y luego los nuevos. */
let _elecOrdenTecleo = null;   // { id, keys }: orden congelado mientras se teclean % en la tarjeta

/**
 * Orden de la tabla de una provincia: por los votos de ahora (y, a igualdad,
 * por los de la elección anterior, que es lo que ordena las que aún no tienen
 * datos). Mientras se teclean % a mano el orden se queda quieto, para que las
 * filas no salten debajo del cursor.
 */
function elecOrdenPartidos(d) {
  const ant = elecAnterior(d.id);
  const votosAnt = k => ant?.partyVotes.get(k) || 0;
  const orden = (_advEdits[d.id]?.orden) || [];
  const tecleando = _elecFoco?.k?.startsWith(`pct|${d.id}|`);
  if (tecleando && _elecOrdenTecleo?.id === d.id) {
    const pos = new Map(_elecOrdenTecleo.keys.map((k, i) => [k, i]));
    return [...d.results].sort((a, b) => (pos.get(a.key) ?? 1e6) - (pos.get(b.key) ?? 1e6));
  }
  const res = [...d.results].sort((a, b) => {
    const ia = orden.indexOf(a.key), ib = orden.indexOf(b.key);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
    return (b.votes || 0) - (a.votes || 0) || votosAnt(b.key) - votosAnt(a.key);
  });
  _elecOrdenTecleo = { id: d.id, keys: res.map(p => p.key) };
  return res;
}

/**
 * Margen del último escaño de una circunscripción: quién lo gana, quién se
 * queda a las puertas y cuántos votos (y puntos) le faltan al aspirante.
 */
function elecFilo(d) {
  const info = d.lastSeat;
  const formula = d.analysis?.formula;
  if (!info || !info.loser || !d.validVotes || info.loser.name === info.winner) return null;
  if (['majority', 'majority_round2', 'limited_vote'].includes(formula)) return null;
  let votos;
  if (['dhondt', 'highest_avg', 'saintlague', 'saintlague_m'].includes(formula)) {
    const div = getDivFn(formula)(info.loser.currentSeats ?? 0);
    votos = Math.floor(info.winnerQuotient * div) + 1 - info.loser.votes;
  } else {
    const dif = info.winnerQuotient - info.loser.quotient;
    votos = info.quota && dif > 0 ? Math.ceil(dif * info.quota) + 1 : Math.abs(info.winnerVotes - info.loser.votes);
  }
  votos = Math.max(0, votos);
  // Con siglas se lee mejor que con el nombre largo.
  const corto = nombre => {
    const p = d.results.find(x => x.name === nombre || x.siglas === nombre);
    return p ? (p.siglas || p.name) : nombre;
  };
  return { ganador: corto(info.winner), aspirante: corto(info.loser.name), votos, puntos: votos / d.validVotes * 100 };
}

/** Siguiente provincia sin datos, a partir de la seleccionada. */
function elecSiguienteVacia(desde) {
  const ds = elecDistritos();
  const i = ds.findIndex(d => d.id === desde);
  for (let n = 1; n <= ds.length; n++) {
    const d = ds[(i + n) % ds.length];
    if (!elecTieneDatos(d.id)) return d.id;
  }
  return null;
}

/* ── Lectura de porcentajes pegados ────────────────────────── */

/**
 * «PP 33,1 PSOE 28,8 VOX 14,2%» → [{texto:'PP', pct:33.1}, …]. Admite
 * separadores, dos puntos, tabuladores y saltos de línea.
 */
function elecLeerLinea(txt) {
  const out = [];
  const re = /([^\d\s:;=,.%|\t][^\d:;=|\t]*?)\s*[:;=|\t]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%?/g;
  let m;
  while ((m = re.exec(String(txt || '')))) {
    const texto = m[1].replace(/[-–·,;]+$/, '').trim();
    const pct = Number(m[2].replace(',', '.'));
    if (texto && Number.isFinite(pct) && pct <= 100) out.push({ texto, pct });
  }
  return out;
}

/** Da de alta una candidatura que no está en los datos. */
function elecCrearPartido(siglas, nombre, color) {
  const sig = String(siglas || '').trim().toUpperCase();
  const name = String(nombre || '').trim() || sig;
  if (!sig) return null;
  const ya = elecPartidoPorTexto(sig);
  if (ya) return ya;
  const taken = new Set(advAllParties().map(p => p.key));
  let key = sig, n = 2;
  while (taken.has(key)) key = `${sig} (${n++})`;
  _advCustomParties[key] = { key, name, siglas: sig };
  if (color) _advPartyColors[key] = color;
  return _advCustomParties[key];
}

/**
 * Escribe porcentajes en una circunscripción. Los partidos que no existen se
 * crean con sus siglas. Devuelve los textos que no se han podido usar.
 */
function elecAplicarPcts(id, pares) {
  const entry = _advEdits[id];
  if (!entry || !entry.vacio) return pares.map(p => p.texto);
  if (!entry.pct) entry.pct = {};
  pares.forEach(({ texto, pct }) => {
    const p = elecPartidoPorTexto(texto) || elecCrearPartido(texto);
    if (!p) return;
    if (entry.removed) entry.removed = entry.removed.filter(k => k !== p.key);
    if (entry.votes[p.key] === undefined) entry.votes[p.key] = 0;
    if (pct > 0) entry.pct[p.key] = Math.min(100, pct); else delete entry.pct[p.key];
  });
  return [];
}

/* ── Acciones ──────────────────────────────────────────────── */

function elecFijar() {
  if (!_advResult) return;
  if (!advEscenarioPct(_advEdits)) {
    advPctEmpezar();
    if (!advEscenarioPct(_advEdits)) return;  // ha dicho que no
  }
  _elec.fijado = true;
  if (!_elec.sel || !elecDistrito(_elec.sel)) _elec.sel = elecSiguienteVacia('') || elecDistritos()[0]?.id || '';
  if (typeof advCajonAbrir === 'function') advCajonAbrir(false);
  advRun();
}

function elecCambiarSistema() {
  _elec.fijado = false;
  elecRender();
  if (window.matchMedia?.(ADV_CAJON_MQ).matches) advCajonAbrir(true);
}

function elecSeleccionar(id, enfocarPrimera) {
  if (!elecDistrito(id)) return;
  _elec.sel = id;
  _elecVerTodos = false;
  _elecNuevoPartido = null;
  if (enfocarPrimera) _elecFoco = { k: `pct|${id}|`, primera: true };
  elecRender();
}

/** Provincia pinchada en el mapa → la misma en la lista y la tarjeta. */
function elecSeleccionarPorCodigo(codigo) {
  if (!elecActivo() || !_elec.fijado || _elec.camara === 'senado') return;
  const c = MAPA_NORM_CODIGO(codigo);
  const d = elecDistritos().find(x => (x.codigos || []).some(k => MAPA_NORM_CODIGO(k) === c));
  if (d && d.id !== _elec.sel) { _elecBusca = ''; elecSeleccionar(d.id); }
}

function elecSetEscrutado(id, raw) {
  const v = advLeerPct(raw);
  if (v == null || v === 0) delete _elec.escrutado[id]; else _elec.escrutado[id] = v;
  advRun();
}

function elecPin(id) {
  const i = _elec.pins.indexOf(id);
  if (i >= 0) _elec.pins.splice(i, 1); else _elec.pins.push(id);
  elecRender();
}

function elecSetEscanos(id, valor) {
  const v = Math.max(0, Math.round(Number(valor) || 0));
  advSetEdit(id, 'seats', null, v);
}

function elecEscanosAnteriores() {
  Object.entries(_advEdits).forEach(([id, e]) => { delete e.seats; });
  advRun();
}

function elecInstantanea() {
  if (!_advResult) return;
  const ahora = new Date();
  const hora = ahora.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const escanos = {};
  _advResult.national.forEach(p => { if (p.seats) escanos[p.key] = p.seats; });
  _elec.instantaneas.unshift({
    id: String(ahora.getTime()), hora,
    conDatos: elecDistritos().filter(d => elecTieneDatos(d.id)).length,
    escanos, ediciones: JSON.parse(JSON.stringify(_advEdits)), escrutado: { ..._elec.escrutado }
  });
  _elec.instantaneas = _elec.instantaneas.slice(0, 30);
  elecAviso(`Instantánea de las ${hora} guardada`);
  elecRender();
}

function elecVolverA(id) {
  const s = _elec.instantaneas.find(x => x.id === id);
  if (!s || !confirm(`¿Volver a los datos de las ${s.hora}? Se pierden los cambios hechos después (puedes guardar antes una instantánea).`)) return;
  _advEdits = JSON.parse(JSON.stringify(s.ediciones));
  _elec.escrutado = { ...s.escrutado };
  advRun();
}

function elecAviso(txt) {
  if (typeof autoToast === 'function') autoToast(txt);
}

/* ── Proyección de las provincias sin datos ────────────────── */

/**
 * Las provincias sin datos toman su resultado anterior movido por la
 * tendencia de las que ya tienen: para cada partido, su % en las provincias
 * con datos dividido por el % que tuvo en esas mismas provincias la vez
 * anterior. Es un cálculo aparte: no toca los datos ni el mapa.
 */
function elecCalcularProyeccion() {
  _elecProyeccion = null;
  if (!_elec.proyeccion || !_advResult || !_advPristine) return;
  const conDatos = elecDistritos().filter(d => elecTieneDatos(d.id));
  const sinDatos = elecDistritos().filter(d => !elecTieneDatos(d.id) && _advEdits[d.id]?.vacio);
  if (!conDatos.length || !sinDatos.length) return;

  const ahora = new Map(), antes = new Map();
  let validAhora = 0, validAntes = 0;
  conDatos.forEach(d => {
    const a = elecAnterior(d.id);
    if (!a) return;
    validAhora += d.validVotes; validAntes += a.validVotes;
    d.partyVotes.forEach((v, k) => ahora.set(k, (ahora.get(k) || 0) + v));
    a.partyVotes.forEach((v, k) => antes.set(k, (antes.get(k) || 0) + v));
  });
  if (!validAhora || !validAntes) return;
  const factor = new Map();
  ahora.forEach((v, k) => {
    const pa = (antes.get(k) || 0) / validAntes;
    if (pa > 0) factor.set(k, Math.min(5, (v / validAhora) / pa));
  });

  const ediciones = JSON.parse(JSON.stringify(_advEdits));
  sinDatos.forEach(d => {
    const a = elecAnterior(d.id);
    if (!a || !a.validVotes) return;
    const pct = {};
    a.partyVotes.forEach((v, k) => {
      const f = factor.has(k) ? factor.get(k) : (ahora.size ? 0 : 1);
      // Un partido que no ha salido en ninguna provincia con datos conserva lo suyo
      // sólo si es de ámbito propio (no se presenta en las que tienen datos).
      const propio = !conDatos.some(c => elecAnterior(c.id)?.partyVotes.get(k));
      const p = v / a.validVotes * 100 * (propio ? 1 : f);
      if (p > 0.005) pct[k] = Math.round(p * 100) / 100;
    });
    ediciones[d.id] = { ...(ediciones[d.id] || {}), vacio: true, pct, validRef: ediciones[d.id]?.validRef || a.validVotes };
  });
  try {
    const parties = elecAplicarRenombres([..._advParties.parties, ...Object.values(_advCustomParties)]);
    _elecProyeccion = advCalculate({ ..._advParties, parties, rows: advSelectedRows() }, _advConfig, ediciones, _advLocks);
    _elecProyeccion.estimadas = sinDatos.length;
  } catch (e) {
    _elecProyeccion = null;
  }
}

/* ── Pegar una tabla de varias provincias ──────────────────── */

/**
 * Admite dos formas:
 *   · una tabla con cabecera de siglas («Provincia  PP  PSOE  VOX» y debajo
 *     «Madrid  33,1  28,8  14,2»), separada por tabuladores, «;» o «|»;
 *   · una línea por provincia: «Madrid: PP 33,1 PSOE 28,8 VOX 14,2».
 */
function elecPegarTabla(txt) {
  const lineas = String(txt || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const ds = elecDistritos();
  const porNombre = d => elecNorm(d.name);
  const buscarProv = s => {
    const n = elecNorm(s);
    return ds.find(d => porNombre(d) === n) || null;
  };
  const sep = l => l.includes('\t') ? l.split('\t') : l.includes(';') ? l.split(';') : l.includes('|') ? l.split('|') : null;
  const hechas = new Set(), fallos = [];

  const cab = lineas.length > 1 ? sep(lineas[0]) : null;
  const esCabecera = cab && cab.length > 2 && cab.slice(1).every(c => !/\d/.test(c) || !/^\s*\d/.test(c));
  if (esCabecera) {
    const siglas = cab.slice(1).map(s => s.trim());
    lineas.slice(1).forEach(l => {
      const celdas = sep(l) || l.split(/\s{2,}/);
      const d = buscarProv(celdas[0]);
      if (!d) { fallos.push(celdas[0]); return; }
      const pares = siglas.map((s, i) => ({ texto: s, pct: Number(String(celdas[i + 1] || '').replace('%', '').replace(',', '.')) }))
        .filter(p => p.texto && Number.isFinite(p.pct) && p.pct > 0);
      elecAplicarPcts(d.id, pares);
      hechas.add(d.id);
    });
  } else {
    lineas.forEach(l => {
      // El nombre de la provincia es lo más largo del principio que case con una.
      const sinNum = l.split(/\d/)[0];
      const palabras = sinNum.replace(/[:;|]/g, ' ').trim().split(/\s+/);
      let d = null, usadas = 0;
      for (let n = palabras.length; n > 0 && !d; n--) {
        d = buscarProv(palabras.slice(0, n).join(' '));
        if (d) usadas = n;
      }
      if (!d) { fallos.push(l.slice(0, 30)); return; }
      let resto = l;
      palabras.slice(0, usadas).forEach(p => { resto = resto.replace(p, ''); });
      elecAplicarPcts(d.id, elecLeerLinea(resto.replace(/^[\s:;|]+/, '')));
      hechas.add(d.id);
    });
  }
  return { hechas: hechas.size, fallos };
}

/* ── Exportar el marcador como imagen ──────────────────────── */

/** Lo que comparan el marcador y la imagen: sólo las provincias con datos. */
function elecResumenConDatos() {
  const conDatos = elecDistritos().filter(d => elecTieneDatos(d.id));
  const validos = conDatos.reduce((s, d) => s + d.validVotes, 0);
  const votos = new Map(), ant = new Map();
  conDatos.forEach(d => {
    d.partyVotes.forEach((v, k) => votos.set(k, (votos.get(k) || 0) + v));
    elecRefDistrito(d)?.escanos.forEach((n, k) => ant.set(k, (ant.get(k) || 0) + n));
  });
  return { conDatos, validos, votos, ant, pct: k => validos ? (votos.get(k) || 0) / validos * 100 : 0 };
}

function elecExportarImagen() {
  if (!_advResult) return;
  const res = elecResumenConDatos();
  const partidos = _advResult.national.filter(p => p.seats > 0).sort((a, b) => b.seats - a.seats);
  const total = _advResult.summary.totalSeats || 1;
  const W = 1200, filaH = 46, H = 210 + partidos.length * filaH + 60;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  c.fillStyle = '#faf7f2'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#8b1f1f'; c.fillRect(0, 0, W, 8);
  c.fillStyle = '#1f1a17';
  c.font = 'bold 38px Georgia, serif';
  c.fillText('Reparto de escaños', 48, 70);
  c.font = '22px sans-serif';
  c.fillStyle = '#6b625b';
  const conDatos = elecDistritos().filter(d => elecTieneDatos(d.id)).length;
  const hora = new Date().toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
  c.fillText(`${conDatos} de ${elecDistritos().length} circunscripciones con datos · ${hora}`, 48, 108);

  // Barra apilada con la mayoría.
  let x = 48;
  const bw = W - 96;
  partidos.forEach(p => {
    const w = p.seats / total * bw;
    c.fillStyle = elecColor(p); c.fillRect(x, 136, w, 34);
    x += w;
  });
  const may = Math.floor(total / 2) + 1;
  const mx = 48 + may / total * bw;
  c.fillStyle = '#1f1a17'; c.fillRect(mx - 1, 128, 2, 50);
  c.font = '16px sans-serif'; c.fillText(`Mayoría ${may}`, Math.min(mx + 6, W - 130), 196);

  partidos.forEach((p, i) => {
    const y = 230 + i * filaH;
    c.fillStyle = elecColor(p); c.fillRect(48, y, 26, 26);
    c.fillStyle = '#1f1a17'; c.font = 'bold 24px sans-serif';
    c.fillText(p.siglas || p.name, 88, y + 22);
    c.font = '20px sans-serif'; c.fillStyle = '#6b625b';
    c.fillText(`${res.pct(p.key).toFixed(2).replace('.', ',')} %`, 420, y + 22);
    const dif = p.seats - (res.ant.get(p.key) || 0);
    c.fillStyle = dif > 0 ? '#2e7d32' : dif < 0 ? '#b3261e' : '#6b625b';
    c.fillText(dif ? `${dif > 0 ? '+' : ''}${dif}` : '=', 600, y + 22);
    c.fillStyle = '#1f1a17'; c.font = 'bold 28px sans-serif';
    c.fillText(String(p.seats), 700, y + 24);
  });
  c.font = '15px sans-serif'; c.fillStyle = '#6b625b';
  c.fillText('Calculadora electoral · % sobre las circunscripciones con datos · diferencias con la elección base en ellas', 48, H - 24);

  const a = document.createElement('a');
  a.download = `reparto_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
  a.href = cv.toDataURL('image/png');
  a.click();
}

/* ── Bloques del pactómetro ────────────────────────────────── */

/**
 * Los bloques se guardan en el mismo sitio que usa el pactómetro (pactBloques,
 * por siglas normalizadas), así que al abrirlo con la avanzada como fuente ya
 * salen puestos. Si su tabla está a la vista, se marca también la fila.
 */
function elecClaveBloque(p) {
  return typeof pactClave === 'function' ? pactClave({ name: p.name, siglas: p.siglas || p.key })
    : elecNorm(p.siglas || p.name);
}

function elecBloqueDe(p) {
  const k = elecClaveBloque(p);
  if (_elec.bloques[k]) return _elec.bloques[k];
  return (typeof pactBloques !== 'undefined' && pactBloques.get(k)) || '';
}

function elecBloqueAlPactometro(k, bloque) {
  if (typeof pactBloques === 'undefined') return;
  if (bloque) pactBloques.set(k, bloque); else pactBloques.delete(k);
  document.querySelectorAll('#pactometer-body tr').forEach(tr => {
    const pk = pactClave({ name: tr.querySelector('.pact-name-input')?.value.trim() || '',
                           siglas: tr.querySelector('.pact-siglas-input')?.value.trim() || '' });
    if (pk !== k || (tr.dataset.block || '') === bloque) return;
    const btn = tr.querySelector(bloque === 'right' ? '.block-btn-right' : '.block-btn-left');
    if (btn && typeof setBlock === 'function') setBlock(btn, bloque || tr.dataset.block);
  });
}

function elecSetBloque(key, bloque) {
  const p = elecPartidos().find(x => x.key === key);
  if (!p) return;
  const k = elecClaveBloque(p);
  const nuevo = elecBloqueDe(p) === bloque ? '' : bloque;
  if (nuevo) _elec.bloques[k] = nuevo; else { _elec.bloques[k] = ''; }
  elecBloqueAlPactometro(k, nuevo);
  elecRender();
}

function elecEtiquetasBloques() {
  return {
    left: typeof currentLeftLabel !== 'undefined' ? currentLeftLabel : 'IZQ',
    right: typeof currentRightLabel !== 'undefined' ? currentRightLabel : 'DER'
  };
}

/** Escaños por bloque con un reparto nacional { key → escaños }. */
function elecSumaBloques(escanos) {
  const out = { left: 0, right: 0, hay: false };
  elecPartidos().forEach(p => {
    const b = elecBloqueDe(p);
    if (b !== 'left' && b !== 'right') return;
    out.hay = true;
    out[b] += escanos.get(p.key) || 0;
  });
  return out;
}

function elecHtmlBloques(escanos, total) {
  const b = elecSumaBloques(escanos);
  if (!b.hay) return '';
  const et = elecEtiquetasBloques();
  const may = Math.floor(total / 2) + 1;
  const fila = (lado, n) => `<span class="elec-bloque ${n >= may ? 'mayoria' : ''}">
      <b>${advEscape(et[lado])}</b> ${n}${n >= may ? ' ✓' : ` <small>(faltan ${may - n})</small>`}</span>`;
  return `<div class="elec-bloques" title="Bloques del pactómetro">${fila('left', b.left)}${fila('right', b.right)}
    <span class="elec-bloque-resto">resto ${Math.max(0, total - b.left - b.right)}</span></div>`;
}

/* ── Senado rápido ─────────────────────────────────────────── */

/**
 * Recuento a mano de senadores por provincia, aparte del Congreso: no toca
 * ni sus porcentajes ni su reparto. Los senadores de cada partido se meten
 * con número o pulsando su botón (+1 cada pulsación).
 */
function elecProvinciasSenado() {
  const vistas = new Map();
  (_advParties?.rows || []).forEach(r => {
    const id = String(r.provCode || r.provName);
    if (!vistas.has(id)) vistas.set(id, { id, name: r.provName, ccaa: r.ccaaName, codigo: r.provCode });
  });
  return [...vistas.values()];
}

/** Senadores en juego por provincia en España: 4, salvo islas, Ceuta y Melilla. */
function elecAsientosSenadoPorDefecto(nombre) {
  const n = elecNorm(nombre);
  if (/CEUTA|MELILLA/.test(n)) return 2;
  if (/BALEAR/.test(n) || n === 'LASPALMAS') return 5;
  if (/TENERIFE/.test(n)) return 6;
  return 4;
}

function elecAsientosSenado(prov) {
  const a = _elec.senado.asientos[prov.id];
  return a != null ? a : elecAsientosSenadoPorDefecto(prov.name);
}

function elecSenadoresDe(id) {
  return _elec.senado.votos[id] || {};
}

function elecTotalSenado() {
  const tot = new Map();
  Object.values(_elec.senado.votos).forEach(v => Object.entries(v).forEach(([k0, n]) => {
    const k = elecDentroDe(k0);
    tot.set(k, (tot.get(k) || 0) + n);
  }));
  return tot;
}

function elecSetSenadores(id, key, n) {
  const prov = elecProvinciasSenado().find(p => p.id === id);
  if (!prov) return;
  const v = { ...elecSenadoresDe(id) };
  const otros = Object.entries(v).reduce((s, [k, x]) => s + (k === key ? 0 : x), 0);
  const tope = Math.max(0, elecAsientosSenado(prov) - otros);
  const valor = Math.max(0, Math.min(tope, Math.round(Number(n) || 0)));
  if (valor) v[key] = valor; else delete v[key];
  _elec.senado.votos[id] = v;
  elecRender();
}

/** Con los % del Congreso en esa provincia: 3 al primero y 1 al segundo. */
function elecSenadoSugerir(id) {
  const prov = elecProvinciasSenado().find(p => p.id === id);
  const d = elecDistritos().find(x => (x.codigos || []).map(String).includes(String(prov?.codigo)) && elecTieneDatos(x.id));
  if (!prov || !d) { elecAviso('Esa provincia aún no tiene % del Congreso'); return; }
  const orden = d.results.filter(p => p.votes > 0).sort((a, b) => b.votes - a.votes);
  const asientos = elecAsientosSenado(prov);
  const v = {};
  if (orden[0]) v[orden[0].key] = asientos > 1 ? asientos - 1 : asientos;
  if (orden[1] && asientos > 1) v[orden[1].key] = 1;
  _elec.senado.votos[id] = v;
  elecRender();
}

function elecHtmlSenado() {
  const provs = elecProvinciasSenado();
  if (!_elec.senadoSel || !provs.some(p => p.id === _elec.senadoSel)) _elec.senadoSel = provs[0]?.id || '';
  const tot = elecTotalSenado();
  const total = provs.reduce((s, p) => s + elecAsientosSenado(p), 0);
  const asignados = [...tot.values()].reduce((a, b) => a + b, 0);
  const may = Math.floor(total / 2) + 1;
  const partidos = elecPartidos();
  const meta = k => partidos.find(p => p.key === k) || { key: k, siglas: k, name: k };
  const filas = [...tot.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const barra = filas.map(([k, n]) => `<span class="elec-barra-seg" style="width:${n / total * 100}%;background:${elecColor(meta(k))}" title="${advEscape(meta(k).siglas || k)}: ${n}"></span>`).join('');
  const completas = provs.filter(p => Object.values(elecSenadoresDe(p.id)).reduce((a, b) => a + b, 0) >= elecAsientosSenado(p)).length;

  const marcador = `<section class="elec-marcador" aria-label="Marcador del Senado">
    <div class="elec-marcador-cab">
      <span><b>${asignados}</b> de ${total} senadores electos · ${completas} de ${provs.length} provincias completas</span>
      <span>Mayoría absoluta: <b>${may}</b></span>
    </div>
    <div class="elec-barra">${barra}<span class="elec-barra-may" style="left:${may / total * 100}%"></span></div>
    <div class="elec-marcador-filas">${filas.map(([k, n]) => `<div class="elec-chip">
        <span class="elec-chip-color" style="background:${elecColor(meta(k))}"></span>
        <span class="elec-chip-sig">${advEscape(meta(k).siglas || k)}</span><span class="elec-chip-esc">${n}</span></div>`).join('')
      || '<p class="elec-nota">Todavía no hay senadores metidos.</p>'}</div>
    ${elecHtmlBloques(tot, total)}
    <p class="elec-nota">Senado aparte del Congreso: lo que metas aquí no cambia el reparto del Congreso. Sólo los senadores elegidos en las urnas (sin los autonómicos).</p>
  </section>`;

  const icono = p => {
    const n = Object.values(elecSenadoresDe(p.id)).reduce((a, b) => a + b, 0);
    return n === 0 ? '○' : n >= elecAsientosSenado(p) ? '●' : '◐';
  };
  const filtro = elecNorm(_elecBusca);
  const lista = `<nav class="elec-lista" aria-label="Provincias">
    <input type="search" class="elec-busca" data-k="busca" placeholder="Buscar ( / )" value="${advEscape(_elecBusca)}" aria-label="Buscar provincia">
    <div class="elec-items">${provs.filter(p => !filtro || elecNorm(p.name).includes(filtro)).map(p => {
      const v = elecSenadoresDe(p.id);
      const lider = Object.entries(v).sort((a, b) => b[1] - a[1])[0];
      return `<button type="button" class="elec-item${p.id === _elec.senadoSel ? ' active' : ''}" data-accion="sen-sel" data-id="${advEscape(p.id)}">
        <span class="elec-item-est" aria-hidden="true">${icono(p)}</span>
        <span class="elec-item-nom">${advEscape(p.name)}</span>
        ${lider ? `<span class="elec-item-lider" style="background:${colorLegibleParaBlanco(elecColor(meta(lider[0])))}">${advEscape(meta(lider[0]).siglas || lider[0])} ${lider[1]}</span>` : ''}
      </button>`;
    }).join('')}</div>
    <div class="elec-lista-movil">
      <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="sen-prev" aria-label="Anterior">◀</button>
      <select class="elec-select" data-accion="sen-sel-select" aria-label="Provincia">${provs.map(p => `<option value="${advEscape(p.id)}"${p.id === _elec.senadoSel ? ' selected' : ''}>${icono(p)} ${advEscape(p.name)}</option>`).join('')}</select>
      <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="sen-next" aria-label="Siguiente">▶</button>
    </div>
  </nav>`;

  const prov = provs.find(p => p.id === _elec.senadoSel);
  let tarjeta = '<section class="elec-tarjeta"><p class="elec-nota">No hay provincias.</p></section>';
  if (prov) {
    const v = elecSenadoresDe(prov.id);
    const asientos = elecAsientosSenado(prov);
    const puestos = Object.values(v).reduce((a, b) => a + b, 0);
    // Primero los que ya tienen senador, luego los más votados del Congreso en
    // esa provincia y después el resto por votos en la base.
    const d = elecDistritos().find(x => (x.codigos || []).map(String).includes(String(prov.codigo)));
    const votosCong = new Map((d?.results || []).map(p => [p.key, p.votes]));
    const antVotos = new Map((_advPristine?.national || []).map(p => [p.key, p.votes]));
    const quitados = new Set(_elec.ocultos || []);
    const orden = partidos.filter(p => !quitados.has(p.key) || v[p.key]).sort((a, b) => (v[b.key] || 0) - (v[a.key] || 0)
      || (votosCong.get(b.key) || 0) - (votosCong.get(a.key) || 0)
      || (antVotos.get(b.key) || 0) - (antVotos.get(a.key) || 0));
    const visibles = _elecVerTodos ? orden : orden.filter((p, i) => v[p.key] || i < 8);
    tarjeta = `<section class="elec-tarjeta elec-senado" aria-label="${advEscape(prov.name)}">
      <div class="elec-tarjeta-cab">
        <h3>${advEscape(prov.name)}</h3>
        <span class="elec-sen-quedan ${puestos >= asientos ? 'completa' : ''}">${puestos} de ${asientos}${puestos < asientos ? ` · quedan ${asientos - puestos}` : ' ✓'}</span>
        <span class="elec-tarjeta-meta">
          <label>En juego <input type="number" min="0" class="elec-num" data-k="senas|${advEscape(prov.id)}" data-accion="sen-asientos" data-id="${advEscape(prov.id)}" value="${asientos}"></label>
          ${asientos >= 2 ? `<button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="sen-sugerir" data-id="${advEscape(prov.id)}" title="Con los % del Congreso de esta provincia: ${asientos - 1} al primero y 1 al segundo">Sugerir ${asientos - 1}+1</button>` : ''}
          <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="sen-vaciar" data-id="${advEscape(prov.id)}">Vaciar</button>
        </span>
      </div>
      <p class="elec-nota">Pulsa un partido para sumarle un senador, o escribe el número.</p>
      <div class="elec-sen-grid">${visibles.map(p => {
        const n = v[p.key] || 0;
        return `<div class="elec-sen-part${n ? ' con' : ''}">
          <button type="button" class="elec-sen-mas" data-accion="sen-mas" data-id="${advEscape(prov.id)}" data-party="${advEscape(p.key)}"
                  style="--c:${elecColor(p)}" title="Un senador más para ${advEscape(p.name)}" ${puestos >= asientos ? 'disabled' : ''}>
            <span class="elec-sw" style="background:${elecColor(p)}"></span>${advEscape(p.siglas || p.name)}</button>
          <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="sen-menos" data-id="${advEscape(prov.id)}" data-party="${advEscape(p.key)}" aria-label="Un senador menos" ${n ? '' : 'disabled'}>−</button>
          <input type="number" min="0" class="elec-num" data-k="sen|${advEscape(prov.id)}|${advEscape(p.key)}" data-accion="sen-num" data-id="${advEscape(prov.id)}" data-party="${advEscape(p.key)}" value="${n || ''}" placeholder="0" aria-label="Senadores de ${advEscape(p.siglas || p.name)}">
        </div>`;
      }).join('')}</div>
      <div class="elec-entrada elec-entrada-sen">
        <input type="text" class="elec-siglas" data-k="sen-siglas" data-id="${advEscape(prov.id)}" list="elec-siglas-lista" placeholder="+ Siglas" aria-label="Añadir partido por siglas" autocomplete="off">
        <datalist id="elec-siglas-lista">${partidos.map(p => `<option value="${advEscape(p.siglas || p.key)}">${advEscape(p.name)}</option>`).join('')}</datalist>
        ${orden.length > visibles.length ? `<button type="button" class="elec-link" data-accion="ver-todos">▼ Ver ${orden.length - visibles.length} partidos más</button>`
          : _elecVerTodos ? '<button type="button" class="elec-link" data-accion="ver-todos">▲ Ver menos</button>' : ''}
      </div>
    </section>`;
  }
  return marcador + `<div class="elec-cuerpo">${lista}${tarjeta}</div>`;
}

/* ── Mapa ──────────────────────────────────────────────────── */

/** Abre el mapa de la avanzada (provincias, comunidades, puntos de escaños). */
function elecAbrirMapa(btn) {
  if (typeof advPopupOpen !== 'function') return;
  if (typeof MAPA_POPUP !== 'undefined') {
    MAPA_POPUP.puntos = true;
    if (MAPA_POPUP.modo === 'ganador' && _elec.comparaEleccion) MAPA_POPUP.modo = 'escanos';
  }
  advPopupOpen('mapa', btn);
}

/** Desplegable «Comparar con» (lo usan el panel y la ventana del mapa). */
/** `conNinguna`: además deja quitar la comparación; `sin`: si está quitada. */
function elecHtmlSelectCompara(attr, conNinguna = false, sin = _elec.mapaSinComparar) {
  const base = _advParties?.eleccion?.key;
  const ninguna = conNinguna && sin;
  const actual = ninguna ? '' : (_elec.comparaEleccion || String(base || ''));
  return `<select ${attr} aria-label="Elección con la que comparar">${conNinguna
    ? `<option value="${ELEC_SIN_COMPARAR}"${ninguna ? ' selected' : ''}>Sin comparar (solo el escrutinio)</option>` : ''}${elecConvocatorias().map(e =>
    `<option value="${advEscape(e.key)}"${String(e.key) === actual ? ' selected' : ''}>${advEscape(advElectionLabel(e))}${String(e.key) === String(base) ? ' (base)' : ''}</option>`).join('')}</select>`;
}

const ELEC_SIN_COMPARAR = '__sin-comparar';

/** ¿El mapa enseña sólo el escrutinio, sin comparar con otra elección? */
function elecMapaSinComparar() {
  return elecActivo() && !!_elec.mapaSinComparar;
}

/** Cambio en el «Comparar con» del mapa. */
function elecMapaCompara(valor) {
  _elec.mapaSinComparar = valor === ELEC_SIN_COMPARAR;
  if (_elec.mapaSinComparar) { if (typeof mapaRepintarTodo === 'function') mapaRepintarTodo(); return; }
  elecSetComparaEleccion(valor);
}

/* ── Pintado ───────────────────────────────────────────────── */

function elecRender() {
  const panel = select('#elec-panel');
  if (!panel) return;
  const ws = select('.adv-workspace');
  if (!elecActivo()) { panel.innerHTML = ''; ws?.removeAttribute('data-fijado'); return; }
  if (ws) ws.dataset.fijado = _elec.fijado ? '1' : '0';

  // Se recuerda qué casilla tenía el foco para devolvérselo tras repintar.
  const act = document.activeElement;
  if (!_elecFoco && act && panel.contains(act) && act.dataset.k) {
    _elecFoco = { k: act.dataset.k, sel: [act.selectionStart, act.selectionEnd] };
  }

  if (!_advResult) { panel.innerHTML = '<div class="elec-aviso">Cargando datos…</div>'; return; }

  if (!_elec.fijado) {
    panel.innerHTML = elecHtmlFijar();
  } else {
    if (!elecDistrito(_elec.sel)) _elec.sel = elecSiguienteVacia('') || elecDistritos()[0]?.id || '';
    if (_elec.camara === 'senado') {
      panel.innerHTML = `${elecHtmlSistema()}${elecHtmlSenado()}${elecHtmlModal()}`;
    } else {
      elecCalcularProyeccion();
      panel.innerHTML = `
        ${elecHtmlSistema()}
        ${elecHtmlMarcador()}
        ${_elec.mapaEnPantalla ? `<section class="elec-mapa" aria-label="Mapa">
          <div class="elec-mapa-cab"><b>Mapa</b><span class="elec-nota">Se actualiza con cada dato. Pulsa una provincia para ver su reparto.</span>
            <button type="button" class="elec-link" data-accion="mapa-pantalla" title="Quitar el mapa de la pantalla">Ocultar</button></div>
          <div id="elec-mapa-hueco"></div></section>` : ''}
        <div class="elec-cuerpo">
          ${elecHtmlLista()}
          ${elecHtmlTarjeta(elecDistrito(_elec.sel))}
        </div>
        ${elecHtmlAgregados()}
        ${elecHtmlModal()}`;
    }
  }
  elecRecuperarFoco(panel);
  elecMapaRepintar();
}

/* ── Mapa en la pantalla principal ─────────────────────────── */

// El mapa vive en un nodo propio que se vuelve a colgar en su hueco tras cada
// repintado del panel: así no parpadea, y se redibuja una vez por fotograma.
let _elecMapaNodo = null;
let _elecMapaPendiente = 0;

function elecMapaRepintar() {
  const hueco = select('#elec-mapa-hueco');
  if (!hueco || typeof mapaPintarEn !== 'function') return;
  if (!_elecMapaNodo) {
    _elecMapaNodo = document.createElement('div');
    _elecMapaNodo.className = 'elec-mapa-cuerpo';
  }
  if (_elecMapaNodo.parentNode !== hueco) hueco.appendChild(_elecMapaNodo);
  if (_elecMapaPendiente) return;
  _elecMapaPendiente = requestAnimationFrame(() => {
    _elecMapaPendiente = 0;
    if (_elecMapaNodo.isConnected) mapaPintarEn(_elecMapaNodo, elecMapaRepintar);
  });
}

let _elecUltimoFoco = null;

function elecRecuperarFoco(panel) {
  let f = _elecFoco;
  _elecFoco = null;
  // Un segundo repintado seguido (p. ej. por un «change» rezagado) no debe
  // dejar la casilla recién enfocada sin foco.
  if (!f && _elecUltimoFoco && Date.now() - _elecUltimoFoco.t < 400 && !panel.contains(document.activeElement)) {
    // En el buscador, el cursor al final: seleccionarlo todo haría que la
    // siguiente letra borrase lo escrito.
    f = _elecUltimoFoco.k === 'busca' ? { k: 'busca', fin: true } : { k: _elecUltimoFoco.k, select: true };
  }
  if (!f) return;
  _elecUltimoFoco = { k: f.primera ? null : f.k, t: Date.now() };
  let el;
  if (f.primera) el = panel.querySelector(`[data-k^="${CSS.escape(f.k)}"]`);
  else el = [...panel.querySelectorAll('[data-k]')].find(x => x.dataset.k === f.k);
  if (!el) return;
  if (f.primera) _elecUltimoFoco = { k: el.dataset.k, t: Date.now() };
  el.focus({ preventScroll: !f.primera });
  if (f.primera || f.select) el.select?.();
  else if ((f.sel || f.fin) && el.setSelectionRange && (el.type === 'text' || el.type === 'search')) {
    // Sin esto el buscador (type="search") dejaba el cursor al principio
    // tras cada letra y escribía al revés: «mad» → «dam».
    const fin = el.value.length;
    try { el.setSelectionRange(f.fin ? fin : f.sel[0], f.fin ? fin : f.sel[1]); } catch (e) { /* no admite selección */ }
  }
}

function elecHtmlFijar() {
  return `<div class="elec-fijar">
    <h3>Modo electoral</h3>
    <p>Elige en la configuración la <b>elección base</b> (la anterior, de la que salen los totales de votos y los escaños de cada provincia),
       la <b>circunscripción</b>, la <b>fórmula</b> y la <b>barrera</b>. Después fíjalo: la configuración se pliega y ya sólo metes porcentajes.</p>
    <p class="elec-fijar-actual">${advEscape(select('#adv-cfg-barra-txt')?.textContent || '')}</p>
    <div class="elec-fijar-botones">
      <button type="button" class="elec-btn elec-btn-sec" data-accion="abrir-config">⚙ Configuración</button>
      <button type="button" class="elec-btn" data-accion="fijar">Fijar el sistema y empezar</button>
    </div>
    ${advEscenarioPct(_advEdits) ? '<p class="elec-nota">Ya hay porcentajes metidos: se conservan.</p>'
      : '<p class="elec-nota">Al fijarlo se vacían los votos para meter porcentajes. Los datos originales no se tocan.</p>'}
  </div>`;
}

function elecHtmlSistema() {
  const anio = _advParties?.eleccion?.anio || _advParties?.meta?.idEleccion || '';
  const txt = [`Base ${anio}`, select('#adv-cfg-barra-txt')?.textContent || ''].filter(Boolean).join(' · ');
  const b = (accion, txt, titulo) =>
    `<button type="button" class="elec-tool${_elecModal === accion ? ' active' : ''}" data-accion="modal" data-modal="${accion}" title="${advEscape(titulo)}">${txt}</button>`;
  const sen = _elec.camara === 'senado';
  const camara = `<div class="adv-mode elec-camara" role="group" aria-label="Cámara">
      <button type="button" class="adv-mode-btn${sen ? '' : ' active'}" data-accion="camara" data-camara="congreso" aria-pressed="${!sen}">Congreso</button>
      <button type="button" class="adv-mode-btn${sen ? ' active' : ''}" data-accion="camara" data-camara="senado" aria-pressed="${sen}">Senado</button>
    </div>`;
  const cab = `<div class="elec-sistema">
      ${camara}
      <span class="elec-sistema-txt" title="${advEscape(txt)}">🔒 ${advEscape(txt)}</span>
      <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="cambiar">Cambiar</button>
    </div>`;
  if (sen) {
    return cab + `<div class="elec-tools" role="toolbar" aria-label="Herramientas del Senado">
      ${b('partidos', 'Partidos y bloques', 'Lista de partidos con siglas, nombre, color y bloque del pactómetro')}
      ${b('oficial', '🛰 Datos oficiales', 'Cargar los resultados de la web oficial del escrutinio, por provincia')}
    </div>`;
  }
  return cab + `<div class="elec-tools" role="toolbar" aria-label="Herramientas de la noche electoral">
      <label class="elec-tool elec-compara" title="Elección con la que se comparan subidas y bajadas, en el panel y en el mapa">Comparar con
        ${elecHtmlSelectCompara('data-accion="compara-eleccion"', true, _elec.panelSinComparar)}</label>
      <button type="button" class="elec-tool" data-accion="mapa" title="Mapa por provincias o comunidades, con puntos de escaños, en una ventana">🗺 Mapa</button>
      <label class="elec-tool elec-tool-check" title="Deja el mapa fijo en la pantalla, bajo el marcador">
        <input type="checkbox" data-accion="mapa-pantalla" ${_elec.mapaEnPantalla ? 'checked' : ''}> Mapa en pantalla
      </label>
      <label class="elec-tool elec-tool-check" title="Cuadro extra con los resultados sumados por comunidad, nacionales o los dos">
        <input type="checkbox" data-accion="agregados" ${_elec.agregados ? 'checked' : ''}> Σ Totales
      </label>
      ${b('partidos', 'Partidos y bloques', 'Lista de partidos con siglas, nombre, color y bloque del pactómetro')}
      ${b('oficial', '🛰 Datos oficiales', 'Cargar los resultados de la web oficial del escrutinio, por provincia')}
      ${b('escanos', 'Escaños por provincia', 'Escaños de cada provincia, con los de la elección anterior de base')}
      ${b('filo', 'Escaños en el filo', 'Últimos escaños más ajustados de todas las provincias')}
      ${b('varias', `Varias provincias${_elec.pins.length ? ` (${_elec.pins.length})` : ''}`, 'Cocientes de las provincias marcadas con chincheta, lado a lado')}
      ${b('pegar', 'Pegar tabla', 'Pegar los porcentajes de varias provincias de una vez')}
      ${b('guardados', `💾 Guardar escrutinio${elecEscrutiniosGuardados().length ? ` (${elecEscrutiniosGuardados().length})` : ''}`, 'Guardar el escrutinio en este navegador y abrirlo en la calculadora avanzada')}
      ${b('instantaneas', `📸 Instantáneas${_elec.instantaneas.length ? ` (${_elec.instantaneas.length})` : ''}`, 'Guardar y comparar el reparto a distintas horas')}
      <button type="button" class="elec-tool" data-accion="exportar" title="Descargar el marcador como imagen">⬇ Imagen</button>
      <label class="elec-tool elec-tool-check" title="Estima las provincias sin datos con la tendencia de las que ya tienen. Sólo se ve en el marcador: no cambia los datos ni el mapa.">
        <input type="checkbox" data-accion="proyeccion" ${_elec.proyeccion ? 'checked' : ''}> Proyección
      </label>
    </div>`;
}

function elecDifHtml(dif) {
  if (!dif) return '<span class="elec-dif">=</span>';
  return `<span class="elec-dif ${dif > 0 ? 'up' : 'down'}">${dif > 0 ? '▲' : '▼'}${Math.abs(dif)}</span>`;
}

function elecHtmlMarcador() {
  const r = _advResult;
  const total = r.summary.totalSeats || 0;
  const may = Math.floor(total / 2) + 1;
  const ds = elecDistritos();
  // % sólo sobre las provincias con datos (las vacías no tienen votos), y la
  // comparación con lo que sacó cada partido en la base en esas mismas: con
  // datos parciales, la del total no dice nada.
  const { conDatos, validos, votos, ant } = elecResumenConDatos();
  const comp = _elec.compara ? _elec.instantaneas.find(s => s.id === _elec.compara) : null;

  const quitados = new Set(_elec.ocultos || []);
  const sinComp = !!_elec.panelSinComparar;
  const filas = r.national.filter(p => p.seats > 0 || votos.get(p.key) || (!sinComp && ant.get(p.key) && !quitados.has(p.key))).sort((a, b) => b.seats - a.seats || (votos.get(b.key) || 0) - (votos.get(a.key) || 0));
  const proy = _elecProyeccion ? new Map(_elecProyeccion.national.map(p => [p.key, p.seats])) : null;
  // De serie sólo los que tienen escaño (o lo tendrían en la proyección).
  const conEscano = filas.filter(p => p.seats > 0 || proy?.get(p.key) > 0);
  const sinEscano = filas.length - conEscano.length;
  const chips = _elecMarcadorTodos ? filas : conEscano;

  const barra = filas.filter(p => p.seats > 0).map(p =>
    `<span class="elec-barra-seg" style="width:${p.seats / total * 100}%;background:${elecColor(p)}" title="${advEscape(p.siglas || p.name)}: ${p.seats}"></span>`).join('');
  const escrutados = conDatos.map(d => Number(_elec.escrutado[d.id]) || 0);
  // Media ponderada por el tamaño de cada provincia (votos válidos de la base):
  // la media simple daba el mismo peso a Soria que a Madrid y salía de más,
  // porque las pequeñas se escrutan antes. Con datos oficiales, su cifra.
  const pesos = conDatos.map(d => Number(d.validVotes) || 1);
  const sumaPesos = pesos.reduce((a, b) => a + b, 0);
  const oficial = _elec.oficial?.ultima?.congreso;
  const mediaEsc = oficial != null ? oficial
    : sumaPesos ? escrutados.reduce((a, v, i) => a + v * pesos[i], 0) / sumaPesos : 0;

  return `<section class="elec-marcador" aria-label="Marcador">
    <div class="elec-marcador-cab">
      <span><b>${conDatos.length}</b> de ${ds.length} con datos${escrutados.some(Boolean) || oficial != null ? ` · ${oficial != null ? 'escrutado (oficial)' : 'escrutado'} ${elecFmtPct(mediaEsc)} %` : ''}</span>
      <span>Mayoría absoluta: <b>${may}</b>${comp ? ` · comparando con las <b>${advEscape(comp.hora)}</b> <button type="button" class="elec-link" data-accion="no-comparar">quitar</button>` : ''}</span>
    </div>
    <div class="elec-barra">${barra}<span class="elec-barra-may" style="left:${may / total * 100}%"></span></div>
    <div class="elec-marcador-filas">
      ${chips.map(p => {
        const dif = p.seats - (ant.get(p.key) || 0);
        const difComp = comp ? p.seats - (comp.escanos[p.key] || 0) : null;
        const pv = validos ? (votos.get(p.key) || 0) / validos * 100 : 0;
        return `<div class="elec-chip" title="${advEscape(p.name)}">
          <span class="elec-chip-color" style="background:${elecColor(p)}"></span>
          <span class="elec-chip-sig">${advEscape(p.siglas || p.name)}</span>
          <span class="elec-chip-esc">${p.seats}</span>
          ${sinComp ? '' : elecDifHtml(dif)}
          ${comp ? `<span class="elec-chip-comp" title="Respecto a las ${advEscape(comp.hora)}">${difComp ? (difComp > 0 ? '+' : '') + difComp : '='}</span>` : ''}
          <span class="elec-chip-pct">${elecFmtPct(pv)} %</span>
          ${proy ? `<span class="elec-chip-proy" title="Con las ${_elecProyeccion.estimadas} provincias sin datos estimadas">≈${proy.get(p.key) || 0}</span>` : ''}
        </div>`;
      }).join('') || '<p class="elec-nota">Todavía no hay porcentajes metidos.</p>'}
      ${sinEscano ? `<button type="button" class="elec-link elec-marcador-mas" data-accion="marcador-todos">${_elecMarcadorTodos
        ? '▲ Sólo los que tienen escaño' : `▼ ${sinEscano} sin escaño`}</button>` : ''}
    </div>
    ${elecHtmlBloques(new Map(r.national.map(p => [p.key, p.seats])), total)}
    <p class="elec-nota">${sinComp ? '' : `▲▼ respecto a ${advEscape(elecTextoReferencia())} en las mismas provincias. `}% sobre las provincias con datos.${proy ? ' ≈ proyección con las provincias sin datos estimadas (no cambia los datos ni el mapa).' : ''}</p>
  </section>`;
}

function elecHtmlLista() {
  const ds = elecDistritos();
  const filtro = elecNorm(_elecBusca);
  const icono = { vacia: '○', parcial: '◐', completa: '●' };
  const items = ds.filter(d => !filtro || elecNorm(d.name).includes(filtro)).map(d => {
    const est = elecEstado(d.id);
    const lider = elecTieneDatos(d.id) ? d.results.filter(p => p.seats > 0).sort((a, b) => b.seats - a.seats)[0] : null;
    const esc = Number(_elec.escrutado[d.id]) || 0;
    return `<button type="button" class="elec-item${d.id === _elec.sel ? ' active' : ''} est-${est}" data-accion="sel" data-id="${advEscape(d.id)}">
      <span class="elec-item-est" aria-hidden="true">${icono[est]}</span>
      <span class="elec-item-nom">${advEscape(d.name)}${_elec.pins.includes(d.id) ? ' 📌' : ''}</span>
      ${lider ? `<span class="elec-item-lider" style="background:${colorLegibleParaBlanco(elecColor(lider))}">${advEscape(lider.siglas || lider.name)}</span>` : ''}
      <span class="elec-item-esc">${esc ? elecFmtPct(esc) + '%' : ''}</span>
    </button>`;
  }).join('');
  const opciones = ds.map(d => `<option value="${advEscape(d.id)}"${d.id === _elec.sel ? ' selected' : ''}>${{ vacia: '○', parcial: '◐', completa: '●' }[elecEstado(d.id)]} ${advEscape(d.name)}</option>`).join('');
  return `<nav class="elec-lista" aria-label="Circunscripciones">
    <input type="search" class="elec-busca" data-k="busca" placeholder="Buscar ( / )" value="${advEscape(_elecBusca)}" aria-label="Buscar circunscripción">
    <div class="elec-items">${items || '<p class="elec-nota">Ninguna coincide.</p>'}</div>
    <div class="elec-lista-movil">
      <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="prev" aria-label="Anterior">◀</button>
      <select class="elec-select" data-accion="sel-select" aria-label="Circunscripción">${opciones}</select>
      <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="next" aria-label="Siguiente">▶</button>
    </div>
  </nav>`;
}

function elecHtmlCocientes(d, compacto) {
  const an = d.analysis;
  if (!an || !an.parties.length || !an.toAllocate) return '<p class="elec-nota">Sin escaños que repartir todavía.</p>';
  const formula = an.formula;
  const filo = elecFilo(d);
  const filoHtml = filo ? `<p class="elec-filo-txt">Último escaño: <b>${advEscape(filo.ganador)}</b>. A <b>${advEscape(filo.aspirante)}</b> le faltan
      <b>${advNum(filo.votos)} votos</b> (<b>${elecFmtPct(filo.puntos)} puntos</b>).</p>` : '';
  if (!['dhondt', 'highest_avg', 'saintlague', 'saintlague_m'].includes(formula)) {
    return filoHtml + `<p class="elec-nota">Fórmula de cuota: cuota ${an.quota ? advNum(Math.round(an.quota)) : '—'} votos.</p>`;
  }
  const divFn = getDivFn(formula);
  const ps = [...an.parties].filter(p => p.votes > 0).sort((a, b) => b.votes - a.votes).slice(0, compacto ? 6 : 12);
  const maxS = Math.max(...ps.map(p => p.seats), 0);
  const cols = Math.min(maxS + 2, compacto ? 8 : 40);
  const todos = [];
  ps.forEach(p => { for (let s = 0; s < cols; s++) todos.push({ k: p.key, s, q: p.votes / divFn(s) }); });
  todos.sort((a, b) => b.q - a.q);
  const gana = new Set(todos.slice(0, an.toAllocate).map(x => `${x.k}|${x.s}`));
  const ultimo = todos[an.toAllocate - 1], primeroFuera = todos[an.toAllocate];
  const fmt = q => q >= 1000 ? Math.round(q).toLocaleString('es-ES') : q.toLocaleString('es-ES', { maximumFractionDigits: 1 });
  // Los que no pasan la barrera no entran en el reparto, pero se enseñan
  // (en gris) para ver cuánto les faltaría.
  const bloq = (d.results || []).filter(p => p.blockedReason && p.votes > 0).sort((a, b) => b.votes - a.votes).slice(0, compacto ? 3 : 8);
  const filaBloq = p => `<tr class="bloq"><th><span class="elec-sw" style="background:${elecColor(p)}"></span>${advEscape(p.siglas || p.name)}
      <span class="elec-t-barrera">barrera</span></th>${Array.from({ length: cols }, (_, s) => `<td>${fmt(p.votes / divFn(s))}</td>`).join('')}</tr>`;
  const notaBloq = bloq.length ? `<p class="elec-nota">En gris, los que no llegan a la barrera: por ley no entran en el reparto aunque su cociente fuera mayor.</p>` : '';
  return filoHtml + `<div class="elec-coef-scroll"><table class="elec-coef">
    <thead><tr><th></th>${Array.from({ length: cols }, (_, i) => `<th>÷${divFn(i)}</th>`).join('')}</tr></thead>
    <tbody>${ps.map(p => `<tr><th><span class="elec-sw" style="background:${elecColor(p)}"></span>${advEscape(p.siglas || p.name)}</th>${
      Array.from({ length: cols }, (_, s) => {
        const key = `${p.key}|${s}`;
        const cls = [gana.has(key) ? 'gana' : '', ultimo && ultimo.k === p.key && ultimo.s === s ? 'ultimo' : '',
          primeroFuera && primeroFuera.k === p.key && primeroFuera.s === s ? 'aspirante' : ''].filter(Boolean).join(' ');
        return `<td class="${cls}">${fmt(p.votes / divFn(s))}</td>`;
      }).join('')}</tr>`).join('')}${bloq.map(filaBloq).join('')}</tbody>
  </table></div>${notaBloq}`;
}

function elecHtmlTarjeta(d) {
  if (!d) return '<section class="elec-tarjeta"><p class="elec-nota">No hay circunscripciones.</p></section>';
  const entry = _advEdits[d.id] || {};
  const sinComp = !!_elec.panelSinComparar;
  const ant = sinComp ? null : elecRefDistrito(d);
  const antSeats = ant ? ant.escanos : new Map();
  const antPct = k => ant ? ant.pct(k) : 0;
  const quitados = new Set(_elec.ocultos || []);
  const orden = elecOrdenPartidos(d).filter(p => !quitados.has(p.key) || entry.pct?.[p.key] > 0);
  const visibles = _elecVerTodos ? orden
    : orden.filter(p => entry.pct?.[p.key] != null || entry.votes?.[p.key] !== undefined || p.seats > 0 || antPct(p.key) >= ELEC_FILAS_VISIBLES_MIN || !elecAnterior(d.id)?.partyVotes.has(p.key));
  const ocultos = orden.length - visibles.length;
  const metido = d.results.reduce((s, p) => s + (d.validVotes ? p.votes / d.validVotes * 100 : 0), 0);
  const seats = d.seats + (d.bonoSeats || 0);
  const asignados = d.results.reduce((s, p) => s + p.seats, 0);
  const editable = !!entry.vacio;

  // Los partidos metidos dentro de otro ya no tienen fila propia en el
  // resultado: se pintan debajo del mayor, con su % editable y sin escaños.
  const metas = new Map(elecPartidos().map(p => [p.key, p]));
  const dentroDe = mayor => Object.keys(_elec.juntos || {})
    .filter(k => elecDentroDe(k) === mayor && !quitados.has(k) && (entry.pct?.[k] != null || antPct(k) > 0 || elecAnterior(d.id)?.partyVotes.has(k)))
    .map(k => {
      const m = metas.get(k) || { key: k, name: k, siglas: k };
      const pct = entry.pct?.[k] || 0;
      return { ...m, key: k, pct, votes: Math.round(pct / 100 * (d.validVotes || 0)), seats: 0, dentro: true };
    });
  const fila = p => {
    const v = entry.pct?.[p.key];
    const dif = p.seats - (antSeats.get(p.key) || 0);
    return `<tr class="${[p.blockedReason ? 'bloq' : '', p.dentro ? 'elec-fila-dentro' : ''].filter(Boolean).join(' ')}">
      <td class="elec-t-part"><span class="elec-sw" style="background:${elecColor(p)}"></span>
        <b>${advEscape(p.siglas || p.name)}</b> <span class="elec-t-nom">${advEscape(p.siglas && p.name !== p.siglas ? p.name : '')}</span>
        ${p.blockedReason ? `<span class="elec-t-barrera" title="No llega a la barrera">barrera</span>` : ''}
        ${_elec.juntos?.[p.key] ? `<span class="elec-t-dentro" title="Sus votos cuentan con este partido">→ ${advEscape(elecPartidos().find(q => q.key === elecDentroDe(p.key))?.siglas || elecDentroDe(p.key))}</span>` : ''}</td>
      <td class="elec-t-pct">${editable ? `<input type="text" inputmode="decimal" autocomplete="off" class="elec-pct${v != null ? ' changed' : ''}"
            data-k="pct|${advEscape(d.id)}|${advEscape(p.key)}" data-id="${advEscape(d.id)}" data-party="${advEscape(p.key)}"
            value="${advFmtPctInput(v)}" placeholder="0" aria-label="% de ${advEscape(p.siglas || p.name)}">` : advPct(p.pct)}</td>
      ${sinComp ? '' : `<td class="elec-t-ant">${ant && !p.dentro ? elecFmtPct(antPct(p.key)) : ''}</td>`}
      <td class="elec-t-votos">${advNum(p.votes)}</td>
      <td class="elec-t-esc">${p.seats > 0 ? `<span class="adv-seat-badge" style="background:${colorLegibleParaBlanco(elecColor(p))}">${p.seats}</span>` : '—'}</td>
      ${sinComp ? '' : `<td class="elec-t-dif">${ant && !p.dentro ? elecDifHtml(dif) : ''}</td>`}
    </tr>`;
  };

  const lista = elecPartidos().map(p => `<option value="${advEscape(p.siglas || p.key)}">${advEscape(p.name)}</option>`).join('');
  const nuevo = _elecNuevoPartido ? `<div class="elec-nuevo">
      <span>«${advEscape(_elecNuevoPartido)}» no está en la lista:</span>
      <input type="text" class="elec-nuevo-nom" data-k="nuevo-nom" placeholder="Nombre del partido" aria-label="Nombre del partido nuevo">
      <input type="color" class="elec-nuevo-color" value="${PALETTE[Object.keys(_advCustomParties).length % PALETTE.length]}" aria-label="Color">
      <button type="button" class="elec-btn elec-btn-mini" data-accion="crear-partido">Crear</button>
      <button type="button" class="elec-link" data-accion="cancelar-partido">cancelar</button>
    </div>` : '';

  return `<section class="elec-tarjeta" aria-label="${advEscape(d.name)}">
    <div class="elec-tarjeta-cab">
      <h3>${advEscape(d.name)}</h3>
      <button type="button" class="elec-link" data-accion="pin" data-id="${advEscape(d.id)}" title="Marcar para verla junto a otras">${_elec.pins.includes(d.id) ? '📌 Quitar chincheta' : '📌 Chincheta'}</button>
      <span class="elec-tarjeta-meta">
        <label>Escaños <input type="number" min="0" class="elec-num" data-k="esc|${advEscape(d.id)}" data-accion="escanos" data-id="${advEscape(d.id)}" value="${d.seats}"></label>
        <label>Escrutado <input type="text" inputmode="decimal" class="elec-num" data-k="escr|${advEscape(d.id)}" data-accion="escrutado" data-id="${advEscape(d.id)}" value="${advFmtPctInput(_elec.escrutado[d.id])}" placeholder="0">%</label>
        ${editable ? `<label title="Votos válidos sobre los que se calculan los %">Total <input type="text" inputmode="numeric" class="elec-num elec-num-ancho" data-k="ref|${advEscape(d.id)}" data-accion="ref" data-id="${advEscape(d.id)}" value="${advNum(d.validVotes)}"></label>` : ''}
      </span>
    </div>
    ${editable ? `<div class="elec-entrada">
      <input type="text" class="elec-linea" data-k="linea|${advEscape(d.id)}" data-id="${advEscape(d.id)}" placeholder="Pega o escribe: PP 33,1 PSOE 28,8 VOX 14,2 …" aria-label="Porcentajes en una línea">
      <input type="text" class="elec-siglas" data-k="siglas|${advEscape(d.id)}" data-id="${advEscape(d.id)}" list="elec-siglas-lista" placeholder="+ Siglas" aria-label="Añadir partido por siglas" autocomplete="off">
      <datalist id="elec-siglas-lista">${lista}</datalist>
    </div>${nuevo}` : '<p class="elec-nota">Esta circunscripción está fuera de la edición (excepciones).</p>'}
    <div class="elec-tabla-scroll"><table class="elec-tabla${sinComp ? ' elec-tabla-sin' : ''}">
      <thead><tr><th>Partido</th><th>%</th>${sinComp ? '' : `<th title="% en ${advEscape(elecTextoReferencia())}">Ant.</th>`}<th>Votos</th><th>Esc.</th>${sinComp ? '' : '<th></th>'}</tr></thead>
      <tbody>${visibles.map(p => fila(p) + dentroDe(p.key).map(fila).join('')).join('')}</tbody>
      <tfoot><tr class="${metido > 100.005 ? 'excede' : ''}"><td>Introducido · <span class="elec-otros">otros ${elecFmtPct(Math.max(0, 100 - metido))} % (no reparten)</span></td>
        <td class="elec-t-pct">${elecFmtPct(metido)} %</td>${sinComp ? '' : '<td></td>'}<td></td><td class="elec-t-esc">${asignados}/${seats}</td>${sinComp ? '' : '<td></td>'}</tr></tfoot>
    </table></div>
    ${ocultos > 0 ? `<button type="button" class="elec-link" data-accion="ver-todos">▼ Ver ${ocultos} candidatura${ocultos === 1 ? '' : 's'} más</button>`
      : _elecVerTodos ? '<button type="button" class="elec-link" data-accion="ver-todos">▲ Ver menos</button>' : ''}
    <h4 class="elec-sub">Cocientes</h4>
    ${elecHtmlCocientes(d)}
  </section>`;
}

/* ── Totales por comunidad y nacional ──────────────────────── */

const ELEC_AGREGADOS = [['ccaa', 'Comunidad'], ['nacional', 'Nacional'], ['ambos', 'Los dos']];

function elecComunidades() {
  return [...new Set(elecDistritos().map(d => d.ccaaName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
}

/** La comunidad del cuadro: la elegida, o la de la provincia abierta. */
function elecComunidadAgregada() {
  const cs = elecComunidades();
  if (_elec.agregadoCcaa && cs.includes(_elec.agregadoCcaa)) return _elec.agregadoCcaa;
  return elecDistrito(_elec.sel)?.ccaaName || cs[0] || '';
}

/**
 * Suma de un grupo de provincias. Los votos y el % salen de las que tienen
 * datos (como en el marcador); los escaños, de todas.
 */
function elecAgregar(ds) {
  const conDatos = ds.filter(d => elecTieneDatos(d.id));
  const partidos = new Map();
  const de = p => {
    let x = partidos.get(p.key);
    if (!x) { x = { key: p.key, name: p.name, siglas: p.siglas, color: p.color, votes: 0, seats: 0, antVotos: 0, antEsc: 0 }; partidos.set(p.key, x); }
    return x;
  };
  const antVotos = new Map(), antEsc = new Map();
  let validos = 0, validosAnt = 0, total = 0, peso = 0, escr = 0;
  ds.forEach(d => {
    total += d.seats + (d.bonoSeats || 0);
    d.results.forEach(p => { if (p.seats > 0) de(p).seats += p.seats; });
    const w = Number(elecAnterior(d.id)?.validVotes) || Number(d.validVotes) || 1;
    peso += w; escr += w * (Number(_elec.escrutado[d.id]) || 0);
  });
  const sinComp = !!_elec.panelSinComparar;
  conDatos.forEach(d => {
    validos += d.validVotes || 0;
    d.results.forEach(p => { if (p.votes > 0) de(p).votes += p.votes; });
    const ref = sinComp ? null : elecRefDistrito(d);
    if (!ref) return;
    validosAnt += ref.validos || 0;
    ref.votos.forEach((n, k) => antVotos.set(k, (antVotos.get(k) || 0) + n));
    ref.escanos.forEach((n, k) => antEsc.set(k, (antEsc.get(k) || 0) + n));
  });
  // Los que sacaron escaño antes y ahora no tienen votos también salen.
  const metas = new Map(elecPartidos().map(p => [p.key, p]));
  antEsc.forEach((n, k) => { if (n > 0 && !partidos.has(k)) de(metas.get(k) || { key: k, name: k, siglas: k }); });
  partidos.forEach(x => { x.antVotos = antVotos.get(x.key) || 0; x.antEsc = antEsc.get(x.key) || 0; });
  const lista = [...partidos.values()].map(x => ({
    ...x,
    pct: validos ? x.votes / validos * 100 : 0,
    antPct: validosAnt ? x.antVotos / validosAnt * 100 : 0
  })).sort((a, b) => b.seats - a.seats || b.votes - a.votes);
  return { conDatos: conDatos.length, provincias: ds.length, validos, total, escrutado: peso ? escr / peso : 0, lista, hayAnt: validosAnt > 0 };
}

/** Votos reales de la web oficial sumados en unas provincias (las que tienen el detalle). */
function elecRealDe(ds) {
  const prov = _elec.oficial?.real?.prov || {};
  const con = ds.filter(d => prov[d.id]);
  if (!con.length) return null;
  const resumen = {}, partidos = {};
  con.forEach(d => {
    const r = prov[d.id];
    Object.entries(r.resumen || {}).forEach(([k, v]) => { if (k !== 'participacion') resumen[k] = (resumen[k] || 0) + (Number(v) || 0); });
    Object.entries(r.partidos || {}).forEach(([k, x]) => { const y = partidos[k] || (partidos[k] = { ...x, votos: 0 }); y.votos += x.votos; });
  });
  resumen.participacion = resumen.censo ? resumen.contados / resumen.censo * 100 : 0;
  return { resumen, partidos, provincias: con.length };
}

/** Tabla absoluta: votos escrutados de verdad, blancos, nulos y participación. */
function elecHtmlVotosReales(real, total) {
  if (!real) return '';
  const r = real.resumen || {};
  const metas = new Map(elecPartidos().map(p => [p.key, p]));
  // Con «sumar», los partidos puestos «Dentro de» otro cuentan con el mayor.
  const hayJuntos = Object.keys(_elec.juntos || {}).length > 0;
  const sumar = hayJuntos && _elec.agrSumarJuntos;
  const agrupados = {};
  Object.entries(real.partidos || {}).forEach(([k, x]) => {
    const kk = sumar && !k.startsWith('of:') ? elecDentroDe(k) : k;
    const y = agrupados[kk] || (agrupados[kk] = { ...x, votos: 0, dentro: [] });
    y.votos += x.votos;
    if (kk !== k) y.dentro.push(metas.get(k)?.siglas || k);
  });
  const filas = Object.entries(agrupados).map(([k, x]) => {
    const m = metas.get(k);
    return { siglas: m ? (m.siglas || m.name) : x.siglas, name: m?.name || '', color: m ? elecColor(m) : (x.color || '#999'), votos: x.votos, dentro: x.dentro || [] };
  }).sort((a, b) => b.votos - a.votos);
  const validos = r.validos || filas.reduce((s, f) => s + f.votos, 0) + (r.blancos || 0);
  const pct = n => validos ? `${elecFmtPct(n / validos * 100)} %` : '';
  const ver = _elecAgrTodos ? filas : filas.slice(0, 10);
  const dato = (t, v, extra = '') => `<div><dt>${t}</dt><dd>${v}${extra ? ` <small>${extra}</small>` : ''}</dd></div>`;
  return `<div class="elec-agr-real">
    <div class="elec-agr-real-cab"><h4 class="elec-sub">Votos escrutados (oficial)${real.provincias != null && real.provincias < total ? ` · ${real.provincias} de ${total} provincias` : ''}</h4>
      ${hayJuntos ? `<label class="elec-tool-check" title="Los partidos puestos «Dentro de» otro en la lista de partidos suman sus votos al mayor">
        <input type="checkbox" data-accion="agr-sumar-juntos" ${sumar ? 'checked' : ''}> Sumar los de «Dentro de»</label>` : ''}</div>
    <dl class="elec-agr-resumen">
      ${dato('Votantes', advNum(r.contados))}${dato('Participación', `${elecFmtPct(r.participacion)} %`)}
      ${dato('Válidos', advNum(r.validos))}${dato('Blancos', advNum(r.blancos), pct(r.blancos))}
      ${dato('Nulos', advNum(r.nulos))}${dato('Abstención', advNum(r.abstencion))}
    </dl>
    <div class="elec-tabla-scroll"><table class="elec-tabla elec-agr-votos">
      <thead><tr><th>Partido</th><th>Votos</th><th>% válidos</th></tr></thead>
      <tbody>${ver.map(f => `<tr><td class="elec-t-part" title="${advEscape(f.name)}"><span class="elec-sw" style="background:${f.color}"></span><b>${advEscape(f.siglas)}</b>${f.dentro.length ? ` <span class="elec-t-dentro" title="Suma también sus votos">+ ${advEscape(f.dentro.join(', '))}</span>` : ''}</td>
        <td>${advNum(f.votos)}</td><td>${pct(f.votos)}</td></tr>`).join('')}</tbody>
    </table></div>
    ${filas.length > 10 ? `<button type="button" class="elec-link" data-accion="agr-todos">${_elecAgrTodos ? '▲ Ver menos' : `▼ Ver las ${filas.length} candidaturas`}</button>` : ''}
  </div>`;
}

function elecHtmlAgregado(nombre, ds, oficial, real) {
  const a = elecAgregar(ds);
  const sinComp = !!_elec.panelSinComparar;
  const ant = !sinComp && a.hayAnt;
  const visibles = a.lista.filter(p => p.seats > 0 || p.pct >= 1 || (ant && p.antEsc > 0));
  const otros = Math.max(0, 100 - visibles.reduce((s, p) => s + p.pct, 0));
  const asignados = a.lista.reduce((s, p) => s + p.seats, 0);
  const escr = oficial != null ? oficial : a.escrutado;
  const fila = p => `<tr>
      <td class="elec-t-part"><span class="elec-sw" style="background:${elecColor(p)}"></span><b>${advEscape(p.siglas || p.name)}</b>
        <span class="elec-t-nom">${advEscape(p.siglas && p.name !== p.siglas ? p.name : '')}</span></td>
      <td class="elec-t-pct">${elecFmtPct(p.pct)} %</td>
      ${sinComp ? '' : `<td class="elec-t-ant">${ant ? elecFmtPct(p.antPct) : ''}</td>`}
      <td class="elec-t-votos">${advNum(p.votes)}</td>
      <td class="elec-t-esc">${p.seats > 0 ? `<span class="adv-seat-badge" style="background:${colorLegibleParaBlanco(elecColor(p))}">${p.seats}</span>` : '—'}</td>
      ${sinComp ? '' : `<td class="elec-t-dif">${ant ? elecDifHtml(p.seats - p.antEsc) : ''}</td>`}
    </tr>`;
  return `<div class="elec-agr-bloque">
    <div class="elec-agr-tit"><b>${advEscape(nombre)}</b>
      <span class="elec-nota">${a.conDatos} de ${a.provincias} provincia${a.provincias === 1 ? '' : 's'} con datos${escr ? ` · escrutado${oficial != null ? ' (oficial)' : ''} ${elecFmtPct(escr)} %` : ''} · ${a.total} escaños</span></div>
    ${a.conDatos ? `<div class="elec-tabla-scroll"><table class="elec-tabla${sinComp ? ' elec-tabla-sin' : ''}">
      <thead><tr><th>Partido</th><th>%</th>${sinComp ? '' : `<th title="% en ${advEscape(elecTextoReferencia())}, en las mismas provincias">Ant.</th>`}<th title="Estimados: el % de cada provincia sobre sus votos válidos de la base. Los contados de verdad, en «Votos escrutados».">Votos est.</th><th>Esc.</th>${sinComp ? '' : '<th></th>'}</tr></thead>
      <tbody>${visibles.map(fila).join('')}</tbody>
      <tfoot><tr><td>Votos válidos ${advNum(a.validos)} · <span class="elec-otros">otros ${elecFmtPct(otros)} %</span></td>
        <td></td>${sinComp ? '' : '<td></td>'}<td></td><td class="elec-t-esc">${asignados}/${a.total}</td>${sinComp ? '' : '<td></td>'}</tr></tfoot>
    </table></div>` : '<p class="elec-nota">Todavía no hay datos en sus provincias.</p>'}
    ${elecHtmlVotosReales(real, a.provincias)}
  </div>`;
}

function elecHtmlAgregados() {
  const modo = _elec.agregados;
  if (!modo) return '';
  const ccaa = elecComunidadAgregada();
  const ds = elecDistritos();
  const opciones = elecComunidades().map(c => `<option value="${advEscape(c)}"${c === ccaa ? ' selected' : ''}>${advEscape(c)}</option>`).join('');
  const botones = ELEC_AGREGADOS.map(([k, txt]) =>
    `<button type="button" class="adv-mode-btn${modo === k ? ' active' : ''}" data-accion="agregados" data-modo="${k}" aria-pressed="${modo === k}">${txt}</button>`).join('');
  const verCcaa = modo === 'ccaa' || modo === 'ambos';
  const verNac = modo === 'nacional' || modo === 'ambos';
  return `<section class="elec-agregados" aria-label="Resultados agregados">
    <div class="elec-agr-cab">
      <b>Resultados agregados</b>
      <div class="adv-mode" role="group" aria-label="Qué sumar">${botones}</div>
      ${verCcaa ? `<select class="elec-select elec-agr-ccaa" data-accion="agregado-ccaa" aria-label="Comunidad">
        <option value="">La de la provincia abierta</option>${opciones}</select>` : ''}
      <button type="button" class="elec-link" data-accion="agregados" data-modo="" title="Quitar este cuadro">Ocultar</button>
    </div>
    <div class="elec-agr-cuerpo${modo === 'ambos' ? ' dos' : ''}">
      ${verCcaa ? elecHtmlAgregado(ccaa, ds.filter(d => d.ccaaName === ccaa), null, elecRealDe(ds.filter(d => d.ccaaName === ccaa))) : ''}
      ${verNac ? elecHtmlAgregado('Total nacional', ds, _elec.oficial?.ultima?.congreso, _elec.oficial?.real?.nacional || elecRealDe(ds)) : ''}
    </div>
  </section>`;
}

/* ── Ventanas ──────────────────────────────────────────────── */

function elecHtmlModal() {
  if (!_elecModal) return '';
  const titulos = {
    partidos: 'Partidos', escanos: 'Escaños por provincia', filo: 'Escaños en el filo',
    varias: 'Varias provincias', pegar: 'Pegar tabla', instantaneas: 'Instantáneas',
    oficial: 'Datos oficiales', guardados: 'Guardar escrutinio'
  };
  const cuerpo = {
    partidos: elecHtmlPartidos, escanos: elecHtmlEscanos, filo: elecHtmlFiloLista,
    varias: elecHtmlVarias, pegar: elecHtmlPegar, instantaneas: elecHtmlInstantaneas,
    oficial: typeof elecHtmlOficial === 'function' ? elecHtmlOficial : null,
    guardados: elecHtmlGuardados
  }[_elecModal];
  if (!cuerpo) return '';
  return `<div class="elec-modal-velo" data-accion="cerrar-modal"></div>
    <div class="elec-modal${_elecModal === 'varias' || _elecModal === 'partidos' ? ' ancho' : ''}" role="dialog" aria-label="${titulos[_elecModal]}">
      <div class="elec-modal-cab"><span>${titulos[_elecModal]}</span>
        <button type="button" class="elec-modal-x" data-accion="cerrar-modal" aria-label="Cerrar">✕</button></div>
      <div class="elec-modal-cuerpo">${cuerpo()}</div>
    </div>`;
}

function elecHtmlPartidos() {
  const ds = elecDistritos();
  const presencia = new Map();
  ds.forEach(d => Object.keys(_advEdits[d.id]?.pct || {}).forEach(k => presencia.set(k, (presencia.get(k) || 0) + 1)));
  const antVotos = new Map((_advPristine?.national || []).map(p => [p.key, p.votes]));
  const quitados = new Set(_elec.ocultos || []);
  // Senado: provincias con senadores y senadores de cada partido.
  const senProv = new Map(), senTot = new Map();
  Object.values(_elec.senado?.votos || {}).forEach(v => Object.entries(v).forEach(([k, n]) => {
    if (!n) return;
    senProv.set(k, (senProv.get(k) || 0) + 1);
    senTot.set(k, (senTot.get(k) || 0) + n);
  }));
  const filtro = _elecPartidosFiltro || (_elec.camara === 'senado' ? 'senado' : 'congreso');
  const sen = filtro === 'senado';
  // Un partido sin datos en ninguna cámara (recién creado) sale en las dos.
  const sinDatos = k => !antVotos.get(k) && !presencia.get(k) && !senProv.get(k);
  const enFiltro = p => filtro === 'todos' || sinDatos(p.key)
    || (sen ? senProv.has(p.key) : (antVotos.get(p.key) > 0 || presencia.has(p.key)));
  // Partidos de la base con las siglas o el nombre cambiados: se enseña cómo
  // se llamaban, para ver de un vistazo un cambio hecho sin querer.
  const base = new Map(advAllParties().map(p => [p.key, p]));
  const orig = p => {
    if (_advCustomParties[p.key] || !_elec.renombres?.[p.key]) return null;
    const b = base.get(p.key);
    return b && (b.siglas !== p.siglas || b.name !== p.name) ? b : null;
  };
  // Lo que se está escribiendo en la fila en edición no se pierde si los datos
  // oficiales repintan la ventana a mitad.
  const filaEd = _elecEditPartido ? select(`#elec-panel tr[data-editando="${CSS.escape(_elecEditPartido)}"]`) : null;
  const tecleado = { sig: filaEd?.querySelector('.elec-p-sig')?.value, nom: filaEd?.querySelector('.elec-p-nom')?.value };
  const ps = elecPartidos().filter(p => !quitados.has(p.key) && enFiltro(p))
    .sort((a, b) => (sen ? (senTot.get(b.key) || 0) - (senTot.get(a.key) || 0) : 0)
      || (antVotos.get(b.key) || 0) - (antVotos.get(a.key) || 0));
  const ocultos = elecPartidos().filter(p => quitados.has(p.key));
  const botonFiltro = (f, txt) => `<button type="button" class="adv-mode-btn${filtro === f ? ' active' : ''}" data-accion="p-filtro" data-filtro="${f}" aria-pressed="${filtro === f}">${txt}</button>`;
  return `<p class="elec-nota">Al escribir unas siglas en una provincia sale el nombre y el color de aquí. Cambiar el nombre o las siglas de un partido de la base
      sirve para <b>enlazarlo</b> con su sucesor: conserva su resultado anterior para comparar y proyectar.
      En <b>Dentro de</b> eliges un partido mayor: el pequeño cuenta con él en todas las provincias (Congreso, Senado y comparación).</p>
    <div class="elec-nuevo elec-nuevo-modal">
      <input type="text" class="elec-np-sig" data-k="np-sig" placeholder="Siglas" aria-label="Siglas">
      <input type="text" class="elec-np-nom" data-k="np-nom" placeholder="Nombre" aria-label="Nombre">
      <input type="color" class="elec-np-color" value="${PALETTE[Object.keys(_advCustomParties).length % PALETTE.length]}" aria-label="Color">
      <button type="button" class="elec-btn elec-btn-mini" data-accion="np-crear">Añadir</button>
    </div>
    <div class="elec-p-filtro">
      <div class="adv-mode" role="group" aria-label="Qué partidos ver">${botonFiltro('congreso', 'Congreso')}${botonFiltro('senado', 'Senado')}${botonFiltro('todos', 'Todos')}</div>
      <span class="elec-nota">${ps.length} partido${ps.length === 1 ? '' : 's'}${sen ? ' con senadores metidos' : filtro === 'congreso' ? ' del Congreso' : ''}</span>
    </div>
    <button type="button" class="elec-link elec-bloques-toggle" data-accion="ver-bloques" aria-expanded="${!!_elecVerBloques}">${_elecVerBloques ? '▼' : '▶'} Bloques del pactómetro (${advEscape(elecEtiquetasBloques().left)} / ${advEscape(elecEtiquetasBloques().right)})</button>
    ${_elecVerBloques ? '<p class="elec-nota">Son los mismos bloques del pactómetro: lo que marques aquí sale allí al usar la calculadora avanzada como fuente, y al revés.</p>' : ''}
    <div class="elec-tabla-scroll"><table class="elec-tabla elec-partidos">
      <thead><tr><th>Color</th><th>Siglas</th><th>Nombre</th>${_elecVerBloques ? '<th>Bloque</th>' : ''}<th title="Partido mayor en el que cuenta">Dentro de</th>${sen ? '<th class="elec-t-votos" title="Provincias con senadores">Prov.</th><th class="elec-t-votos" title="Senadores metidos">Senad.</th>'
          : '<th class="elec-t-votos" title="Provincias con % metido">Prov.</th><th class="elec-t-votos" title="Votos en la elección base">Base</th>'}<th></th></tr></thead>
      <tbody>${ps.map(p => {
        const k = advEscape(p.key);
        const nom = advEscape(p.siglas || p.name);
        const editando = _elecEditPartido === p.key;
        const celdas = editando
          ? `<td><input type="text" class="elec-p-sig" value="${advEscape(tecleado.sig ?? p.siglas ?? '')}" data-k="psig|${k}" data-party="${k}" aria-label="Siglas"></td>
             <td><input type="text" class="elec-p-nom" value="${advEscape(tecleado.nom ?? p.name ?? '')}" data-k="pnom|${k}" data-party="${k}" aria-label="Nombre"></td>`
          : `<td><b>${advEscape(p.siglas || '')}</b></td><td>${advEscape(p.name || '')}${orig(p) ? `
              <span class="elec-p-antes" title="Siglas y nombre de la elección base">antes ${advEscape(orig(p).siglas || orig(p).name)}
              <button type="button" class="elec-link" data-accion="p-original" data-party="${k}" title="Volver a las siglas y el nombre de la base">↺ deshacer</button></span>` : ''}</td>`;
        const acciones = editando
          ? `<button type="button" class="elec-btn elec-btn-mini" data-accion="p-guardar" data-party="${k}">Guardar</button>
             <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="p-cancelar">Cancelar</button>`
          : `<button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="p-editar" data-party="${k}" aria-label="Modificar ${nom}" title="Modificar siglas y nombre">✎<span class="elec-p-txt"> Modificar</span></button>
             <button type="button" class="elec-btn elec-btn-sec elec-btn-mini elec-btn-peligro" data-accion="p-borrar" data-party="${k}" aria-label="Eliminar ${nom}" title="Quitar de la lista y borrar sus datos de esta noche">🗑<span class="elec-p-txt"> Eliminar</span></button>`;
        const clases = [editando ? 'editando' : '', _elec.juntos?.[p.key] ? 'elec-p-dentro-de' : ''].filter(Boolean).join(' ');
        return `<tr${clases ? ` class="${clases}"` : ''}${editando ? ` data-editando="${k}"` : ''}>
          <td><input type="color" value="${elecColor(p)}" data-accion="p-color" data-party="${k}" aria-label="Color de ${nom}"></td>
          ${celdas}
          ${_elecVerBloques ? `<td class="elec-bloque-btns">${['left', 'right'].map(l => `<button type="button" class="elec-bloque-btn${elecBloqueDe(p) === l ? ' on' : ''}"
              data-accion="bloque" data-bloque="${l}" data-party="${k}">${advEscape(elecEtiquetasBloques()[l])}</button>`).join('')}</td>` : ''}
          <td class="elec-p-dentro">${elecHtmlSelectDentro(p, ps)}</td>
          ${sen ? `<td class="elec-t-votos">${senProv.get(p.key) || ''}</td><td class="elec-t-votos">${senTot.get(p.key) || ''}</td>`
            : `<td class="elec-t-votos">${presencia.get(p.key) || ''}</td>
          <td class="elec-t-votos">${antVotos.get(p.key) ? advNum(antVotos.get(p.key)) : _elec.juntos?.[p.key] ? 'en el mayor' : 'nuevo'}</td>`}
          <td class="elec-p-acciones">${acciones}</td>
        </tr>`;
      }).join('')}</tbody></table></div>
    ${ocultos.length ? `<p class="elec-nota">Quitados de la lista: ${ocultos.map(p => advEscape(p.siglas || p.name)).join(', ')}.
      Vuelven solos si escribes sus siglas en una provincia.
      <button type="button" class="elec-link" data-accion="p-restaurar">Devolverlos a la lista</button></p>` : ''}`;
}

/** Desplegable «Dentro de»: ninguno o el partido mayor en el que cuenta. */
function elecHtmlSelectDentro(p, ps) {
  const actual = _elec.juntos?.[p.key] || '';
  // No se puede meter en uno que ya está dentro de él (daría la vuelta).
  const opciones = ps.filter(q => q.key !== p.key && elecDentroDe(q.key) !== p.key && !_elec.juntos?.[q.key]);
  return `<select class="elec-select elec-p-dentro-sel" data-accion="p-juntar" data-party="${advEscape(p.key)}" aria-label="Partido mayor en el que cuenta ${advEscape(p.siglas || p.name)}">
      <option value="">—</option>${opciones.map(q => `<option value="${advEscape(q.key)}"${q.key === actual ? ' selected' : ''}>${advEscape(q.siglas || q.name)}</option>`).join('')}</select>`;
}

function elecHtmlEscanos() {
  const ds = elecDistritos();
  const total = ds.reduce((s, d) => s + d.seats, 0);
  const base = ds.reduce((s, d) => s + (elecAnterior(d.id)?.seats ?? d.seats), 0);
  return `<p class="elec-nota">De base, los escaños de cada provincia en la elección anterior. Cambia los que se hayan movido.</p>
    <div class="elec-tabla-scroll elec-escanos-scroll"><table class="elec-tabla elec-escanos">
      <thead><tr><th>Circunscripción</th><th>Anterior</th><th>Ahora</th></tr></thead>
      <tbody>${ds.map(d => {
        const a = elecAnterior(d.id)?.seats ?? d.seats;
        return `<tr class="${a !== d.seats ? 'cambiada' : ''}"><td>${advEscape(d.name)}</td><td class="elec-t-votos">${a}</td>
          <td class="elec-esc-ctrl"><button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="esc-menos" data-id="${advEscape(d.id)}" aria-label="Un escaño menos">−</button>
            <input type="number" min="0" class="elec-num" data-k="escm|${advEscape(d.id)}" data-accion="escanos" data-id="${advEscape(d.id)}" value="${d.seats}" aria-label="Escaños de ${advEscape(d.name)}">
            <button type="button" class="elec-btn elec-btn-sec elec-btn-mini" data-accion="esc-mas" data-id="${advEscape(d.id)}" aria-label="Un escaño más">+</button></td></tr>`;
      }).join('')}</tbody>
      <tfoot><tr class="${total !== base ? 'excede' : ''}"><td>Total</td><td class="elec-t-votos">${base}</td><td class="elec-t-votos"><b>${total}</b>${total !== base ? ` (${total > base ? '+' : ''}${total - base})` : ''}</td></tr></tfoot>
    </table></div>
    <button type="button" class="elec-btn elec-btn-sec" data-accion="esc-anteriores">Volver a los de la elección anterior</button>`;
}

function elecHtmlFiloLista() {
  const filas = elecDistritos().filter(d => elecTieneDatos(d.id)).map(d => ({ d, f: elecFilo(d) }))
    .filter(x => x.f).sort((a, b) => a.f.puntos - b.f.puntos);
  if (!filas.length) return '<p class="elec-nota">Aún no hay provincias con datos.</p>';
  return `<p class="elec-nota">Provincias con datos ordenadas por lo que le falta al aspirante para quitar el último escaño. Pulsa una para abrirla.</p>
    <div class="elec-tabla-scroll"><table class="elec-tabla">
      <thead><tr><th>Circunscripción</th><th>Último escaño</th><th>Aspirante</th><th>Le faltan</th></tr></thead>
      <tbody>${filas.map(({ d, f }) => `<tr class="elec-clic" data-accion="sel-cerrar" data-id="${advEscape(d.id)}">
        <td>${advEscape(d.name)}</td><td>${advEscape(f.ganador)}</td><td>${advEscape(f.aspirante)}</td>
        <td class="elec-t-votos"><b>${elecFmtPct(f.puntos)} pt</b> · ${advNum(f.votos)}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

function elecHtmlVarias() {
  const ds = _elec.pins.map(elecDistrito).filter(Boolean);
  if (!ds.length) return '<p class="elec-nota">Marca provincias con «📌 Chincheta» en su tarjeta y aquí se ven juntas, con sus cocientes.</p>';
  return `<div class="elec-varias">${ds.map(d => `<div class="elec-mini">
      <div class="elec-mini-cab"><b>${advEscape(d.name)}</b> · ${d.seats} esc.
        <button type="button" class="elec-link" data-accion="sel-cerrar" data-id="${advEscape(d.id)}">abrir</button>
        <button type="button" class="elec-link" data-accion="pin" data-id="${advEscape(d.id)}" title="Quitar la chincheta">✕</button></div>
      <div class="elec-mini-esc">${d.results.filter(p => p.seats > 0).map(p =>
        `<span class="adv-seat-badge" style="background:${colorLegibleParaBlanco(elecColor(p))}" title="${advEscape(p.name)}">${advEscape(p.siglas || p.name)} ${p.seats}</span>`).join(' ') || '<span class="elec-nota">sin datos</span>'}</div>
      ${elecHtmlCocientes(d, true)}
    </div>`).join('')}</div>`;
}

function elecHtmlPegar() {
  return `<p class="elec-nota">Pega una tabla con las siglas en la primera fila y una provincia por fila (de una web o de una hoja de cálculo),
      o una línea por provincia: «Madrid: PP 33,1 PSOE 28,8 VOX 14,2». Sólo cambia las provincias que aparezcan.</p>
    <textarea class="elec-pegar" data-k="pegar" rows="8" placeholder="Provincia&#9;PP&#9;PSOE&#9;VOX&#10;Madrid&#9;33,1&#9;28,8&#9;14,2"></textarea>
    <div class="elec-fijar-botones"><button type="button" class="elec-btn" data-accion="pegar-aplicar">Aplicar</button></div>
    <p class="elec-nota" id="elec-pegar-res"></p>`;
}

function elecHtmlInstantaneas() {
  const xs = _elec.instantaneas;
  const nombre = k => { const p = elecPartidos().find(q => q.key === k); return p ? (p.siglas || p.name) : k; };
  return `<div class="elec-fijar-botones"><button type="button" class="elec-btn" data-accion="foto">📸 Guardar ahora</button></div>
    ${xs.length ? `<div class="elec-tabla-scroll"><table class="elec-tabla">
      <thead><tr><th>Hora</th><th>Con datos</th><th>Reparto</th><th></th></tr></thead>
      <tbody>${xs.map(s => `<tr>
        <td><b>${advEscape(s.hora)}</b></td><td class="elec-t-votos">${s.conDatos}</td>
        <td>${Object.entries(s.escanos).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${advEscape(nombre(k))} ${v}`).join(' · ')}</td>
        <td class="elec-inst-acc">
          <button type="button" class="elec-link" data-accion="comparar" data-snap="${s.id}">${_elec.compara === s.id ? 'comparando' : 'comparar'}</button>
          <button type="button" class="elec-link" data-accion="volver" data-snap="${s.id}">volver a esta</button>
          <button type="button" class="elec-link" data-accion="snap-borrar" data-snap="${s.id}" title="Borrar">✕</button></td>
      </tr>`).join('')}</tbody></table></div>`
      : '<p class="elec-nota">Guarda el reparto a distintas horas para ver cómo cambia. Al comparar, el marcador enseña la diferencia con esa hora.</p>'}`;
}

/* ── Escrutinios guardados (para la calculadora avanzada) ─── */

// Cada escrutinio guardado es una elección completa con el formato de la base
// local (datos/generado), así que la avanzada lo abre como una convocatoria
// más de su ámbito: con todos sus sistemas, comparaciones y exportaciones.
const ELEC_ESC_LS = 'ce-escrutinios-v1';
const ELEC_ESC_MAX = 12;

function elecEscrutiniosGuardados() {
  try {
    const xs = JSON.parse(localStorage.getItem(ELEC_ESC_LS) || '[]');
    return Array.isArray(xs) ? xs.filter(x => x && x.id && Array.isArray(x.resultados)) : [];
  } catch (e) { return []; }
}

function elecEscrutiniosEscribir(xs) {
  // Si no cabe, se van quitando los más antiguos.
  const lista = [...xs];
  for (;;) {
    try { localStorage.setItem(ELEC_ESC_LS, JSON.stringify(lista)); return lista.length; } catch (e) { /* lleno */ }
    if (!lista.length) return 0;
    lista.shift();
  }
}

/** La avanzada ve el escrutinio como una convocatoria más de su ámbito. */
function elecRegistrarEscrutinio(datos) {
  if (!datos?.id || typeof ADV_ELECTIONS === 'undefined') return null;
  (window.CE_DATOS_ELECCIONES = window.CE_DATOS_ELECCIONES || {})[datos.id] = datos;
  const cfg = ADV_ELECTIONS.find(e => e.local && e.ambito === datos.pestana);
  if (!cfg) return null;
  if (!cfg.elecciones.some(e => e.id === datos.id)) {
    cfg.elecciones.push({ id: datos.id, archivo: datos.id, pais: datos.pais, clase: datos.clase, tipo: datos.tipo,
                          fecha: datos.fecha, fecha2: null, escrutinio: true });
    cfg.elecciones.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))
      || (a.escrutinio ? 1 : 0) - (b.escrutinio ? 1 : 0) || String(a.id).localeCompare(String(b.id)));
  }
  if (typeof _advCache !== 'undefined' && _advCache[cfg.key]) delete _advCache[cfg.key].index;
  return cfg;
}

function elecOlvidarEscrutinio(id) {
  elecEscrutiniosEscribir(elecEscrutiniosGuardados().filter(x => x.id !== id));
  ADV_ELECTIONS.forEach(cfg => {
    if (!cfg.local || !cfg.elecciones.some(e => e.id === id)) return;
    cfg.elecciones = cfg.elecciones.filter(e => e.id !== id);
    if (_advCache[cfg.key]) delete _advCache[cfg.key].index;
  });
}

/** Escrutado global: el oficial, o la media ponderada por el tamaño de cada provincia. */
function elecEscrutadoGlobal() {
  const oficial = _elec.oficial?.ultima?.congreso;
  if (oficial != null) return oficial;
  const con = elecDistritos().filter(d => elecTieneDatos(d.id));
  const peso = con.reduce((s, d) => s + (Number(d.validVotes) || 1), 0);
  return peso ? con.reduce((s, d) => s + (Number(_elec.escrutado[d.id]) || 0) * (Number(d.validVotes) || 1), 0) / peso : null;
}

/**
 * El escrutinio de ahora como elección de la base local. Los votos de cada
 * partido son los que usa el modo electoral (el % de la provincia sobre sus
 * votos válidos), así que la avanzada reparte exactamente lo mismo.
 */
function elecDatosEscrutinio() {
  const base = window.CE_DATOS_ELECCIONES?.[_advParties?.eleccion?.key] || null;
  const cfg = ADV_ELECTIONS.find(e => e.key === select('#adv-election')?.value);
  const pestana = base?.pestana || cfg?.ambito;
  if (!pestana) throw new Error('Esta elección no viene de la base local: no se puede guardar para la avanzada.');
  const ahora = new Date();
  const dos = n => String(n).padStart(2, '0');
  const fecha = `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
  const hora = `${dos(ahora.getHours())}:${dos(ahora.getMinutes())}`;
  const escr = elecEscrutadoGlobal();
  const tipoBase = base?.tipo || _advParties?.meta?.subtipo || 'Congreso';
  const id = `ES-${tipoBase}-${fecha}-escrutinio-${hora.replace(':', '')}`;

  const baseCirc = new Map((base?.circunscripciones || []).map(c => [MAPA_NORM_CODIGO(c.codigo), c]));
  const circunscripciones = [], resultados = [], partidos = {};
  elecDistritos().forEach(d => {
    const cod = String((d.codigos || [])[0] ?? d.id);
    const b = baseCirc.get(MAPA_NORM_CODIGO(cod)) || {};
    const con = elecTieneDatos(d.id);
    const validos = con ? Math.round(d.validVotes || 0) : 0;
    const enPartidos = con ? d.results.reduce((s, p) => s + Math.round(p.votes || 0), 0) : 0;
    const blanco = con ? Math.max(0, Math.min(b.votosBlanco || 0, validos - enPartidos)) : 0;
    const nulos = con ? (b.votosNulos || 0) : 0;
    const codigo = b.codigo ?? cod;
    circunscripciones.push({
      ...b, codigo, nombre: b.nombre || d.name, region: b.region || d.ccaaName || '', codigoRegion: b.codigoRegion || d.ccaaCode || '',
      escanos: d.seats, votosValidos: validos, votosCandidaturas: enPartidos, votosBlanco: blanco, votosNulos: nulos,
      votantesTotal: validos + nulos, escrutado: Number(_elec.escrutado[d.id]) || 0
    });
    if (!con) return;
    d.results.forEach(p => {
      const votos = Math.round(p.votes || 0);
      if (!(votos > 0)) return;
      const s = p.siglas || p.key;
      resultados.push([codigo, 1, s, p.name || s, votos, p.seats || 0]);
      if (!partidos[s]) partidos[s] = { nombre: p.name || s, color: elecColor(p) };
    });
  });

  const porDefecto = { magnitud: 'Plurinominal', circBase: 'Provincia', prorrateo: 'Combinado', minimo: 2, formaVoto: '',
    formula: 'dhondt', barreras: [{ ambito: 'Provincia', porcentaje: 3 }] };
  const conDatos = elecDistritos().filter(d => elecTieneDatos(d.id)).length;
  return {
    ...porDefecto, ...(base || {}),
    id, archivo: id, pestana, pais: base?.pais || 'España', clase: base?.clase || 'Generales',
    tipo: `${tipoBase} · escrutinio ${hora}${escr != null ? ` (${elecFmtPct(escr)} %)` : ''}`,
    fecha, fecha2: null, escanosTotales: null, escanosReales: null,
    circunscripciones, resultados, partidos,
    fuente: _elec.oficial?.ultima ? 'Web oficial de resultados (escrutinio provisional)' : 'Datos metidos en el modo electoral',
    notas: `Guardado el ${fecha} a las ${hora} desde el modo electoral, con ${conDatos} de ${elecDistritos().length} circunscripciones con datos. ` +
      'Votos: el % de cada provincia sobre sus votos válidos de la elección base; escaños «reales»: el reparto de ese momento.',
    escrutinio: { hora, escrutado: escr, conDatos, guardado: ahora.toISOString() }
  };
}

function elecGuardarEscrutinio(datos) {
  datos = datos || elecDatosEscrutinio();
  const xs = elecEscrutiniosGuardados().filter(x => x.id !== datos.id);
  xs.push(datos);
  while (xs.length > ELEC_ESC_MAX) xs.shift();
  const n = elecEscrutiniosEscribir(xs);
  elecRegistrarEscrutinio(datos);
  elecAviso(n ? `Escrutinio de las ${datos.escrutinio?.hora || ''} guardado` : 'No cabe en el navegador: descarga el archivo para no perderlo');
  return datos;
}

function elecEnlaceEscrutinio(id) {
  const base = location.origin === 'null' ? location.href.split('#')[0] : location.origin + location.pathname;
  return `${base}#avanzada&esc=${encodeURIComponent(id)}`;
}

/** En otra pestaña, para no tocar la noche electoral de esta. */
function elecAbrirEscrutinio(id) {
  const w = window.open(elecEnlaceEscrutinio(id), '_blank');
  if (!w) elecAviso('El navegador ha bloqueado la pestaña nueva: permite las ventanas emergentes de esta página');
}

function elecDescargarEscrutinio(id) {
  const datos = elecEscrutiniosGuardados().find(x => x.id === id);
  if (!datos || typeof advExpDescargar !== 'function') return;
  advExpDescargar(JSON.stringify(datos), `${id}.json`, 'application/json');
}

/** Un archivo descargado con «⬇ Archivo» se vuelve a guardar en este navegador. */
function elecImportarEscrutinio(datos) {
  if (!datos?.id || !Array.isArray(datos.resultados) || !Array.isArray(datos.circunscripciones)) throw new Error('No es un escrutinio guardado.');
  elecGuardarEscrutinio(datos);
  return `Escrutinio ${datos.tipo || datos.id} guardado: ábrelo en la avanzada desde «💾 Guardar escrutinio».`;
}

/* Al abrir la calculadora con #avanzada&esc=…: se carga ese escrutinio. */
function elecEscrutinioDeUrl() {
  const m = /[&?]esc=([^&]+)/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

async function elecAbrirEscrutinioDeUrl() {
  const id = elecEscrutinioDeUrl();
  const datos = id && elecEscrutiniosGuardados().find(x => x.id === id);
  if (!datos) {
    if (typeof autoToast === 'function') autoToast('Ese escrutinio no está guardado en este navegador');
    return advLoadElection(false);
  }
  const cfg = elecRegistrarEscrutinio(datos);
  const sel = select('#adv-election');
  if (sel && cfg) sel.value = cfg.key;
  // El modo se elige sin recordarlo: la otra pestaña sigue en el electoral.
  const modo = advStoreGet(ADV_MODE_KEY);
  advSetMode('advanced');
  if (modo) advStoreSet(ADV_MODE_KEY, modo);
  await advLoadElection(false, id);
  Object.entries(datos.partidos || {}).forEach(([s, x]) => { if (x?.color && !_advPartyColors[s]) _advPartyColors[s] = x.color; });
  advRun();
  if (typeof autoToast === 'function') autoToast(`Escrutinio de las ${datos.escrutinio?.hora || ''} abierto. Esta pestaña no guarda la sesión.`);
}

// Los guardados se ven en la avanzada desde el arranque.
elecEscrutiniosGuardados().forEach(elecRegistrarEscrutinio);

function elecHtmlGuardados() {
  const xs = elecEscrutiniosGuardados().slice().reverse();
  const reparto = x => {
    const esc = {};
    x.resultados.forEach(r => { if (r[5]) esc[r[2]] = (esc[r[2]] || 0) + r[5]; });
    return Object.entries(esc).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s, n]) => `${advEscape(s)} ${n}`).join(' · ');
  };
  return `<p class="elec-nota">Guarda el escrutinio de ahora en este navegador como una convocatoria más del Congreso. En la
      calculadora avanzada se abre con todo: otros sistemas, barreras, comparaciones y exportar. Se abre en <b>otra pestaña</b>
      para no tocar la noche electoral de esta.</p>
    <div class="elec-fijar-botones">
      <button type="button" class="elec-btn" data-accion="esc-guardar">💾 Guardar ahora</button>
      <button type="button" class="elec-btn elec-btn-sec" data-accion="esc-guardar-abrir">Guardar y abrir en la avanzada ↗</button>
    </div>
    ${xs.length ? `<div class="elec-tabla-scroll"><table class="elec-tabla">
      <thead><tr><th>Guardado</th><th>Escrutado</th><th>Reparto</th><th></th></tr></thead>
      <tbody>${xs.map(x => `<tr>
        <td><b>${advEscape(x.escrutinio?.hora || '')}</b> <span class="elec-nota">${advEscape(String(x.fecha || '').split('-').reverse().slice(0, 2).join('/'))}</span></td>
        <td class="elec-t-votos">${x.escrutinio?.escrutado != null ? `${elecFmtPct(x.escrutinio.escrutado)} %` : '—'}</td>
        <td>${reparto(x)}</td>
        <td class="elec-inst-acc">
          <button type="button" class="elec-link" data-accion="esc-abrir" data-esc="${advEscape(x.id)}">abrir en la avanzada ↗</button>
          <button type="button" class="elec-link" data-accion="esc-descargar" data-esc="${advEscape(x.id)}" title="Descargar el archivo">⬇ archivo</button>
          <button type="button" class="elec-link" data-accion="esc-borrar" data-esc="${advEscape(x.id)}" title="Borrar">✕</button></td>
      </tr>`).join('')}</tbody></table></div>
      <p class="elec-nota">Se guardan los ${ELEC_ESC_MAX} últimos. Para llevar uno a otro navegador, descarga el archivo y cárgalo allí en
        «🛰 Datos oficiales» → archivos.</p>`
      : '<p class="elec-nota">Todavía no hay ninguno guardado.</p>'}`;
}

/* ── Eventos (delegados en el panel) ───────────────────────── */

function elecInit() {
  const panel = select('#elec-panel');
  if (!panel || panel.dataset.listo) return;
  panel.dataset.listo = '1';

  panel.addEventListener('click', e => {
    const t = e.target.closest('[data-accion]');
    if (!t || !panel.contains(t)) return;
    const acc = t.dataset.accion, id = t.dataset.id;
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
    switch (acc) {
      case 'fijar': elecFijar(); break;
      case 'camara': _elec.camara = t.dataset.camara === 'senado' ? 'senado' : 'congreso'; _elecModal = null; _elecVerTodos = false; elecRender(); break;
      case 'mapa': elecAbrirMapa(t); break;
      case 'ver-bloques': _elecVerBloques = !_elecVerBloques; elecRender(); break;
      case 'p-filtro': _elecPartidosFiltro = t.dataset.filtro; _elecEditPartido = null; elecRender(); break;
      case 'agregados': _elec.agregados = t.dataset.modo || null; elecRender(); break;
      case 'esc-guardar': case 'esc-guardar-abrir':
        try {
          const datos = elecGuardarEscrutinio();
          if (acc === 'esc-guardar-abrir') elecAbrirEscrutinio(datos.id);
        } catch (err) { elecAviso(err.message); }
        elecRender(); break;
      case 'esc-abrir': elecAbrirEscrutinio(t.dataset.esc); break;
      case 'esc-descargar': elecDescargarEscrutinio(t.dataset.esc); break;
      case 'esc-borrar': elecOlvidarEscrutinio(t.dataset.esc); elecRender(); break;
      case 'agr-todos': _elecAgrTodos = !_elecAgrTodos; elecRender(); break;
      case 'marcador-todos': _elecMarcadorTodos = !_elecMarcadorTodos; elecRender(); break;
      case 'bloque': elecSetBloque(t.dataset.party, t.dataset.bloque); break;
      case 'sen-sel': _elec.senadoSel = id; _elecVerTodos = false; elecRender(); break;
      case 'sen-prev': case 'sen-next': {
        const ps = elecProvinciasSenado();
        const i = ps.findIndex(p => p.id === _elec.senadoSel);
        _elec.senadoSel = ps[(i + (acc === 'sen-next' ? 1 : ps.length - 1)) % ps.length].id;
        _elecVerTodos = false; elecRender(); break;
      }
      case 'sen-mas': elecSetSenadores(id, t.dataset.party, (elecSenadoresDe(id)[t.dataset.party] || 0) + 1); break;
      case 'sen-menos': elecSetSenadores(id, t.dataset.party, (elecSenadoresDe(id)[t.dataset.party] || 0) - 1); break;
      case 'sen-vaciar': delete _elec.senado.votos[id]; elecRender(); break;
      case 'sen-sugerir': elecSenadoSugerir(id); break;
      case 'cambiar': elecCambiarSistema(); break;
      case 'abrir-config':
        if (window.matchMedia?.(ADV_CAJON_MQ).matches) advCajonAbrir(true);
        else select('#adv-config')?.scrollIntoView({ behavior: 'smooth' });
        break;
      case 'sel': elecSeleccionar(id); break;
      case 'sel-cerrar': _elecModal = null; elecSeleccionar(id); break;
      case 'prev': case 'next': {
        const ds = elecDistritos();
        const i = ds.findIndex(d => d.id === _elec.sel);
        elecSeleccionar(ds[(i + (acc === 'next' ? 1 : ds.length - 1)) % ds.length].id);
        break;
      }
      case 'pin': elecPin(id); break;
      case 'mapa-pantalla': if (t.tagName === 'BUTTON') { _elec.mapaEnPantalla = false; elecRender(); } break;
      case 'ver-todos': _elecVerTodos = !_elecVerTodos; elecRender(); break;
      case 'modal': _elecModal = _elecModal === t.dataset.modal ? null : t.dataset.modal; elecRender(); break;
      case 'cerrar-modal': _elecModal = null; elecRender(); break;
      case 'foto': elecInstantanea(); break;
      case 'exportar': elecExportarImagen(); break;
      case 'no-comparar': _elec.compara = null; elecRender(); break;
      case 'comparar': _elec.compara = _elec.compara === t.dataset.snap ? null : t.dataset.snap; elecRender(); break;
      case 'volver': elecVolverA(t.dataset.snap); break;
      case 'snap-borrar':
        _elec.instantaneas = _elec.instantaneas.filter(s => s.id !== t.dataset.snap);
        if (_elec.compara === t.dataset.snap) _elec.compara = null;
        elecRender(); break;
      case 'esc-menos': case 'esc-mas': {
        const d = elecDistrito(id);
        if (d) { _elecFoco = null; elecSetEscanos(id, d.seats + (acc === 'esc-mas' ? 1 : -1)); }
        break;
      }
      case 'esc-anteriores': elecEscanosAnteriores(); break;
      case 'crear-partido': elecCrearDesdeTarjeta(); break;
      case 'cancelar-partido': _elecNuevoPartido = null; elecRender(); break;
      case 'np-crear': {
        const sig = panel.querySelector('.elec-np-sig')?.value;
        // Las siglas de un partido de la base que se había renombrado: se le
        // devuelve su nombre (escribir «PACMA» deshace «PACMA → AA»).
        const base = advAllParties().find(q => !_advCustomParties[q.key] && _elec.renombres?.[q.key]
          && (elecNorm(q.siglas) === elecNorm(sig) || elecNorm(q.key) === elecNorm(sig)));
        if (base) { delete _elec.renombres[base.key]; elecMostrarPartido(base); advRun(); break; }
        const p = elecCrearPartido(sig, panel.querySelector('.elec-np-nom')?.value, panel.querySelector('.elec-np-color')?.value);
        if (p) advRun();
        break;
      }
      case 'p-borrar': elecEliminarPartido(t.dataset.party); break;
      case 'p-editar':
        _elecEditPartido = t.dataset.party;
        _elecFoco = { k: `psig|${t.dataset.party}`, select: true };
        elecRender(); break;
      case 'p-cancelar': _elecEditPartido = null; elecRender(); break;
      case 'p-original': delete _elec.renombres[t.dataset.party]; advRun(); break;
      case 'p-guardar': elecGuardarPartido(t.dataset.party); break;
      case 'p-restaurar': _elec.ocultos = []; elecRender(); break;
      case 'oficial-abrir': oficialAbrirWeb(); break;
      case 'oficial-puente-aqui':
        // El marcador se arrastra a la barra; pulsado aquí no hace nada.
        e.preventDefault();
        oficialEstado().avisos = ['Ese botón no se pulsa aquí: arrástralo a la barra de marcadores y púlsalo en la web oficial.'];
        elecRender();
        break;
      case 'oficial-copiar':
        navigator.clipboard?.writeText(oficialCodigoPuente())
          .then(() => { oficialEstado().avisos = ['Código copiado. Pégalo en la consola de la web oficial abierta con el botón.']; elecRender(); })
          .catch(() => { oficialEstado().avisos = ['No se pudo copiar: arrastra el botón a la barra de marcadores.']; elecRender(); });
        break;
      case 'oficial-pegar': {
        const txt = panel.querySelector('.elec-oficial-pegar')?.value || '';
        try { oficialAplicarVarios([JSON.parse(oficialLimpiar(txt))]); }
        catch (err) { oficialEstado().avisos = ['Lo pegado no es un JSON válido de la web oficial.']; elecRender(); }
        break;
      }
      case 'pegar-aplicar': {
        const r = elecPegarTabla(panel.querySelector('.elec-pegar')?.value);
        advRun();
        updateText(select('#elec-pegar-res'), `Aplicado en ${r.hechas} circunscripcion${r.hechas === 1 ? '' : 'es'}.` +
          (r.fallos.length ? ` Sin reconocer: ${r.fallos.join(', ')}.` : ''));
        break;
      }
    }
  });

  panel.addEventListener('change', e => {
    const t = e.target;
    // Al repintar se quita la casilla que tenía el foco y el navegador lanza
    // su «change» ya fuera de la página: ese valor ya se ha guardado.
    if (!t.isConnected) return;
    if (t.classList.contains('elec-pct')) { advSetPct(t.dataset.id, t.dataset.party, t.value); return; }
    const acc = t.dataset.accion;
    if (acc === 'escanos') elecSetEscanos(t.dataset.id, t.value);
    else if (acc === 'escrutado') elecSetEscrutado(t.dataset.id, t.value);
    else if (acc === 'ref') advSetRef(t.dataset.id, t.value);
    else if (acc === 'sel-select') elecSeleccionar(t.value);
    else if (acc === 'compara-eleccion') {
      _elec.panelSinComparar = t.value === ELEC_SIN_COMPARAR;
      if (_elec.panelSinComparar) elecRender(); else elecSetComparaEleccion(t.value);
    }
    else if (acc === 'sen-sel-select') { _elec.senadoSel = t.value; _elecVerTodos = false; elecRender(); }
    else if (acc === 'sen-num') elecSetSenadores(t.dataset.id, t.dataset.party, t.value);
    else if (acc === 'sen-asientos') {
      const v = Math.max(0, Math.round(Number(t.value) || 0));
      _elec.senado.asientos[t.dataset.id] = v;
      elecRender();
    }
    else if (acc === 'proyeccion') { _elec.proyeccion = t.checked; elecRender(); }
    else if (acc === 'mapa-pantalla') { _elec.mapaEnPantalla = t.checked; elecRender(); }
    else if (acc === 'agr-sumar-juntos') { _elec.agrSumarJuntos = t.checked; elecRender(); }
    else if (acc === 'agregados') { _elec.agregados = t.checked ? 'ambos' : null; elecRender(); }
    else if (acc === 'agregado-ccaa') { _elec.agregadoCcaa = t.value || null; elecRender(); }
    else if (acc === 'oficial-archivo') { if (t.files?.length) oficialCargarArchivos(t.files); }
    else if (acc === 'p-juntar') elecJuntar(t.dataset.party, t.value);
    else if (acc === 'p-color') { _advPartyColors[t.dataset.party] = t.value; advRun(); }
  });

  panel.addEventListener('input', e => {
    if (e.target.classList.contains('elec-busca')) {
      _elecBusca = e.target.value;
      _elecFoco = { k: 'busca', sel: [e.target.selectionStart, e.target.selectionEnd] };
      elecRender();
    }
  });

  panel.addEventListener('focusin', e => {
    const t = e.target;
    if (t.dataset.accion === 'ref') { t.value = String(parseVoteValue(t.value) || ''); t.select(); }
    else if (t.classList.contains('elec-pct') || t.classList.contains('elec-num')) t.select?.();
  });

  panel.addEventListener('keydown', e => {
    const t = e.target;
    if (t.classList.contains('elec-pct') && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault();
      const lista = [...panel.querySelectorAll('.elec-tarjeta .elec-pct')];
      const i = lista.indexOf(t);
      const otro = lista[i + (e.shiftKey ? -1 : 1)];
      const id = t.dataset.id;
      if (otro) _elecFoco = { k: otro.dataset.k, select: true };
      else if (!e.shiftKey && e.key === 'Enter') {
        // Al terminar una provincia se pasa a la siguiente que no tenga datos.
        const sig = elecSiguienteVacia(id);
        if (sig && sig !== id) { _elec.sel = sig; _elecVerTodos = false; _elecFoco = { k: `pct|${sig}|`, primera: true }; }
      }
      advSetPct(id, t.dataset.party, t.value);  // recalcula, repinta y recupera el foco
      return;
    }
    if (t.classList.contains('elec-busca') && e.key === 'Enter') {
      // Intro en el buscador abre la primera que coincide.
      e.preventDefault();
      const primera = panel.querySelector('.elec-items .elec-item');
      if (primera) { _elecFoco = { k: 'busca', fin: true }; elecSeleccionar(primera.dataset.id); }
      return;
    }
    if (t.classList.contains('elec-linea') && e.key === 'Enter') {
      e.preventDefault();
      const pares = elecLeerLinea(t.value);
      if (pares.length) { elecAplicarPcts(t.dataset.id, pares); _elecFoco = { k: t.dataset.k }; advRun(); }
      return;
    }
    if (t.classList.contains('elec-siglas') && e.key === 'Enter') {
      e.preventDefault();
      if (t.dataset.k === 'sen-siglas') {
        const p = elecPartidoPorTexto(t.value) || elecCrearPartido(t.value);
        if (p) { _elecFoco = { k: `sen|${t.dataset.id}|${p.key}`, select: true }; elecSetSenadores(t.dataset.id, p.key, (elecSenadoresDe(t.dataset.id)[p.key] || 0) + 1); }
        return;
      }
      elecAnadirPorSiglas(t.dataset.id, t.value);
      return;
    }
    if (t.dataset.k === 'nuevo-nom' && e.key === 'Enter') { e.preventDefault(); elecCrearDesdeTarjeta(); return; }
    if (t.closest('tr[data-editando]') && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopPropagation();   // que Esc no cierre la ventana, sólo la edición
      if (e.key === 'Enter') elecGuardarPartido(t.dataset.party);
      else { _elecEditPartido = null; elecRender(); }
      return;
    }
    if (t.classList.contains('elec-num') && e.key === 'Enter') {
      e.preventDefault(); _elecFoco = { k: t.dataset.k, select: true }; t.blur();
    }
  });

  // Atajos: «/» busca provincia y Esc cierra la ventana abierta.
  document.addEventListener('keydown', e => {
    if (!elecActivo() || !_elec.fijado) return;
    const escribiendo = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (e.key === '/' && !escribiendo) {
      e.preventDefault();
      panel.querySelector('.elec-busca')?.focus();
    } else if (e.key === 'Escape' && _elecModal) {
      _elecModal = null; elecRender();
    }
  });
}

function elecAnadirPorSiglas(id, txt) {
  const s = String(txt || '').trim();
  if (!s) return;
  const p = elecPartidoPorTexto(s);
  if (!p) { _elecNuevoPartido = s.toUpperCase(); _elecFoco = { k: 'nuevo-nom' }; elecRender(); return; }
  _elecFoco = { k: `pct|${id}|${p.key}`, select: true };
  advAddPartyToDistrict(id, p.key);
}

function elecCrearDesdeTarjeta() {
  const panel = select('#elec-panel');
  const sig = _elecNuevoPartido;
  if (!sig) return;
  const p = elecCrearPartido(sig, panel.querySelector('.elec-nuevo-nom')?.value, panel.querySelector('.elec-nuevo-color')?.value);
  _elecNuevoPartido = null;
  if (!p) return;
  _elecFoco = { k: `pct|${_elec.sel}|${p.key}`, select: true };
  advAddPartyToDistrict(_elec.sel, p.key);
}

/** Cambia siglas y/o nombre: `cambios` = { siglas?, name? }. */
function elecRenombrar(key, cambios) {
  Object.entries(cambios).forEach(([campo, valor]) => {
    const v = String(valor || '').trim();
    const final = campo === 'siglas' ? v.toUpperCase() : v;
    if (_advCustomParties[key]) {
      _advCustomParties[key][campo] = final;
    } else {
      _elec.renombres[key] = { ...(_elec.renombres[key] || {}), [campo]: final };
    }
  });
  advRun();
}
