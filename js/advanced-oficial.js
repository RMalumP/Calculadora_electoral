/**
 * advanced-oficial.js
 * Datos oficiales de la noche electoral en el modo «Electoral».
 *
 * La web oficial de resultados sirve JSON en /backend-difu/…:
 *   - nomenclator/getPartidosColorAgrup → código de partido → siglas, nombre, color
 *     ({ elecciones: [{ eleccion, convocatoria: { "11-26": { partidos: {…} } } }] }).
 *   - scope/data/… → { scope, mapa }: el ámbito pedido (país o provincia) con
 *     su escrutinio, y en `mapa` una fila por circunscripción hija.
 * Cada cifra viene doble, { pro, def }: provisional y definitiva. Se usa la
 * provisional, que es la que avanza durante la noche.
 *
 * Esa web no deja que otra página lea sus datos (sin cabecera CORS), así que
 * llegan por un «puente» (un marcador que se pulsa en la web oficial y manda
 * los datos aquí cada minuto) o descargando la respuesta y cargando el
 * archivo, o pegándola: el formato es el mismo.
 *
 * Elección 2 = Congreso, 3 = Senado. Sólo se tocan los datos de la noche
 * (_advEdits del escenario por % y _elec.senado), como al meterlos a mano.
 */

const OFICIAL_BASE = 'https://resultados.29neleccionesgenerales.es/backend-difu/';
const OFICIAL_PARTIDOS_URL = OFICIAL_BASE + 'nomenclator/getPartidosColorAgrup';
const OFICIAL_SENADO_URL = OFICIAL_BASE + 'scope/data/getScopeDataCircunsTopPartidosGanadores/00000000000000000000000b/2/3/1/1';
const OFICIAL_CONGRESO_URL = OFICIAL_BASE + 'scope/data/getScopeDataTopPartidosGanadores/00000000000000000000000b/1/2/1/1/30';
const OFICIAL_CONVOCATORIA = '11-26';

let _oficialPartidos = null;      // { eleccion: Map(código → { siglas, nombre, color }) }

function oficialEstado() {
  if (!_elec.oficial) _elec.oficial = { ultima: null, avisos: [], puente: null };
  return _elec.oficial;
}

/* ── Lectura de los JSON ───────────────────────────────────── */

const _ofPro = v => (v && typeof v === 'object') ? (v.pro ?? v.def ?? 0) : (Number(v) || 0);

/** ¿Qué es este JSON? 'partidos', 'resultados' o null. */
function oficialTipo(json) {
  if (json && Array.isArray(json.circunscripciones) && Array.isArray(json.resultados)) return 'escrutinio';
  if (json && Array.isArray(json.elecciones)) return 'partidos';
  if (json && (json.scope || Array.isArray(json.mapa))) return 'resultados';
  return null;
}

function oficialCargarPartidos(json) {
  const out = {};
  (json.elecciones || []).forEach(e => {
    const conv = e.convocatoria?.[OFICIAL_CONVOCATORIA] || Object.values(e.convocatoria || {}).pop();
    const lista = conv?.partidos || {};
    const ficha = (cod, p) => ({ siglas: String(p.siglas || p.nombre || cod).trim(), nombre: String(p.nombre || '').trim(), color: p.color || '' });
    const m = new Map();
    // Cada candidatura cuenta con su agrupación, como en la web oficial: el
    // PSC con el PSOE, las listas «SDP (PSOE-…)» del Senado juntas, etc.
    const n = {};
    Object.values(lista).forEach(p => { n[p.agrupacion] = (n[p.agrupacion] || 0) + 1; });
    Object.entries(lista).forEach(([cod, p]) => {
      const f = ficha(cod, p);
      const cab = lista[p.agrupacion];
      if (cab && n[p.agrupacion] > 1) {
        const g = ficha(p.agrupacion, cab);
        // «SDP (PSOE, IU, MS, …)» → «SDP»: la cabecera junta varias listas.
        f.grupo = { siglas: g.siglas.replace(/\s*\(.*\)\s*$/, '') || g.siglas, nombre: g.nombre, color: g.color || f.color };
      }
      m.set(String(cod), f);
    });
    out[e.eleccion] = m;
  });
  _oficialPartidos = out;
  try { localStorage.setItem('oficial-partidos', JSON.stringify(json)); } catch (e) { /* sin almacenamiento */ }
  return out;
}

function oficialPartidosGuardados() {
  if (_oficialPartidos) return _oficialPartidos;
  try {
    const t = localStorage.getItem('oficial-partidos');
    if (t) return oficialCargarPartidos(JSON.parse(t));
  } catch (e) { /* nada guardado */ }
  return null;
}

/**
 * Candidatura oficial → partido de la calculadora. Primero por sus propias
 * siglas (el PSC con el PSC de la base); si no está y forma parte de una
 * agrupación, con la agrupación (todas las «SDP (PSOE-…)» del Senado en
 * «SDP»); si tampoco, se crea.
 */
function oficialCandidatura(info) {
  const propia = !/[()]/.test(info.siglas) && elecPartidoPorTexto(info.siglas);
  const g = info.grupo;
  const p = propia || (g && elecPartidoPorTexto(g.siglas))
    || (g ? elecCrearPartido(g.siglas, g.nombre, g.color) : elecCrearPartido(info.siglas, info.nombre, info.color));
  const color = g && !propia ? g.color : info.color;
  if (p && color && _advCustomParties[p.key] && !_advPartyColors[p.key]) _advPartyColors[p.key] = color;
  return p;
}

/**
 * Filas de circunscripción de un JSON de resultados:
 * [{ codigo, nombre, escrutado, partidos: [{ codigo, votos, pct, cargos }] }].
 * Vale tanto para el ámbito pedido (si es una provincia) como para su `mapa`.
 */
function oficialFilas(json) {
  const fila = (codigo, nombre, esc) => ({
    codigo: String(codigo || ''),
    nombre: nombre || '',
    // «Escrutado» de la web oficial = % del censo escrutado (no el de mesas,
    // que va unos puntos por delante porque las mesas pequeñas acaban antes).
    escrutado: _ofPro(esc?.porcCensoNocheEscrutado) || _ofPro(esc?.porcMesasEscrutadas) || 0,
    completo: false,
    // Escaños en juego de la circunscripción (pueden cambiar de una elección
    // a otra: Madrid pasa de 37 a 38 en 2026).
    escanos: _ofPro(esc?.cargos) || 0,
    partidos: (esc?.partidos || []).map(p => ({
      codigo: String(p.codigo), votos: _ofPro(p.votos), pct: _ofPro(p.porcentaje), cargos: _ofPro(p.cargos)
    })),
    resumen: oficialResumen(esc)
  });
  const filas = [];
  const s = json.scope;
  // Una provincia pedida sola trae en `scope` todas sus candidaturas.
  if (s && s.escrutinio && String(s.codigo || '').length >= 2 && s.nivel !== 1) {
    const f = fila(s.codigo, s.nombre, s.escrutinio);
    f.completo = true;
    filas.push(f);
  }
  (json.mapa || []).forEach(m => { if (m && m.escrutinio) filas.push(fila(m.codigo, m.nombre, m.escrutinio)); });
  return filas;
}

/** Recuento absoluto de un ámbito: votantes, válidos, blancos, nulos… */
function oficialResumen(esc) {
  if (!esc) return null;
  return {
    censo: _ofPro(esc.censoNocheEscrutado), contados: _ofPro(esc.votosTotales), validos: _ofPro(esc.votosValidos),
    blancos: _ofPro(esc.votosBlancos), nulos: _ofPro(esc.votosNulos), abstencion: _ofPro(esc.abstencion),
    participacion: _ofPro(esc.participacion)
  };
}

/**
 * Votos reales (escrutados) por partido de un ámbito, con las claves de la
 * calculadora. Los que no están en la lista se guardan con sus siglas
 * oficiales, sin darlos de alta (el ámbito nacional trae más de 80).
 */
function oficialVotosReales(lista, partidos) {
  const out = {};
  const ocultos = [...(_elec.ocultos || [])];
  (lista || []).forEach(p => {
    const votos = Number(p.votos) || 0;
    if (!(votos > 0)) return;
    const info = partidos?.get(String(p.codigo));
    if (!info) return;
    const c = (!/[()]/.test(info.siglas) && elecPartidoPorTexto(info.siglas)) || (info.grupo && elecPartidoPorTexto(info.grupo.siglas));
    const k = c ? c.key : `of:${info.grupo?.siglas || info.siglas}`;
    const x = out[k] || (out[k] = { votos: 0, siglas: c ? null : (info.grupo?.siglas || info.siglas), color: c ? null : (info.grupo?.color || info.color) });
    x.votos += votos;
  });
  // Buscar no debe devolver a la lista los partidos quitados a mano.
  _elec.ocultos = ocultos;
  return out;
}

/** Código de provincia de una fila: las islas («071», «384») van a su provincia. */
function oficialProvincia(codigo) {
  const c = String(codigo || '');
  return MAPA_NORM_CODIGO(c.length === 3 ? c.slice(0, 2) : c);
}

/* ── Aplicar ───────────────────────────────────────────────── */

/** Senado: senadores (cargos) por partido y provincia; las islas se suman. */
function oficialAplicarSenado(json, partidos) {
  const provs = elecProvinciasSenado();
  const porProv = new Map();
  oficialFilas(json).forEach(f => {
    const cod = oficialProvincia(f.codigo);
    const acc = porProv.get(cod) || {};
    f.partidos.forEach(p => {
      if (!p.cargos) return;
      const info = partidos?.get(p.codigo);
      if (!info) return;
      const c = oficialCandidatura(info);
      if (c) acc[c.key] = (acc[c.key] || 0) + p.cargos;
    });
    porProv.set(cod, acc);
  });
  let hechas = 0;
  porProv.forEach((v, cod) => {
    const prov = provs.find(p => MAPA_NORM_CODIGO(p.codigo) === cod || MAPA_NORM_CODIGO(p.id) === cod);
    if (!prov) return;
    _elec.senado.votos[prov.id] = v;
    hechas++;
  });
  return hechas;
}

/**
 * Congreso: % de cada candidatura sobre los válidos y % escrutado. Sólo se
 * reescribe una provincia si la fila trae todas sus candidaturas (pedida
 * sola) o si aún no tenía datos; si sólo vienen las primeras, se avisa.
 */
function oficialAplicarCongreso(json, partidos, lote) {
  let hechas = 0, parciales = 0;
  const est = oficialEstado();
  if (!est.completas) est.completas = {};
  oficialFilas(json).forEach(f => {
    if (!f.partidos.some(p => p.pct > 0)) return;
    const cod = MAPA_NORM_CODIGO(f.codigo);
    const d = elecDistritos().find(x => (x.codigos || []).some(c => MAPA_NORM_CODIGO(c) === cod));
    const entry = d && _advEdits[d.id];
    if (!entry || !entry.vacio) return;
    // La fila de España (sólo con los que sacan escaño) no pisa una provincia
    // que ya tiene todas sus candidaturas con el mismo escrutado o más.
    if (!f.completo && est.completas[d.id] != null && est.completas[d.id] >= f.escrutado) { lote?.dists.add(d.id); return; }
    if (f.completo) { est.completas[d.id] = f.escrutado; lote?.completas.add(d.id); }
    else { delete est.completas[d.id]; parciales++; lote?.completas.delete(d.id); }
    lote?.dists.add(d.id);
    entry.pct = {};
    f.partidos.forEach(p => {
      const info = partidos?.get(p.codigo);
      if (!info || !(p.pct > 0)) return;
      const c = oficialCandidatura(info);
      if (!c) return;
      if (entry.removed) entry.removed = entry.removed.filter(k => k !== c.key);
      if (entry.votes[c.key] === undefined) entry.votes[c.key] = 0;
      entry.pct[c.key] = Math.min(100, (entry.pct[c.key] || 0) + p.pct);
    });
    if (f.escrutado > 0) _elec.escrutado[d.id] = Math.min(100, f.escrutado);
    // Votos reales para el cuadro de totales (sólo con todas las candidaturas).
    if (f.completo && f.resumen) {
      if (!est.real) est.real = { prov: {} };
      est.real.prov[d.id] = { resumen: f.resumen, partidos: oficialVotosReales(f.partidos, partidos) };
    } else if (est.real?.prov) delete est.real.prov[d.id];
    if (f.escanos > 0) {
      const original = advOriginalSeats(d.id);
      if (original != null && f.escanos === original) delete entry.seats;
      else entry.seats = f.escanos;
    }
    hechas++;
  });
  return { hechas, parciales };
}

/**
 * Aplica cualquier JSON oficial. Devuelve un texto para el aviso. Con `lote`
 * (varios a la vez) el Congreso no recalcula ni avisa uno a uno: lo hace
 * oficialAplicarVarios al final.
 */
function oficialAplicar(json, lote) {
  const tipo = oficialTipo(json);
  if (tipo === 'partidos') {
    const p = oficialCargarPartidos(json);
    return `Lista de partidos cargada (${Object.values(p).reduce((n, m) => n + m.size, 0)} códigos).`;
  }
  if (tipo === 'escrutinio') return elecImportarEscrutinio(json);
  if (tipo !== 'resultados') throw new Error('No es un archivo de la web oficial de resultados.');
  const partidos = oficialPartidosGuardados();
  const eleccion = Number(json.scope?.id?.eleccion);
  if (!partidos) throw new Error('Falta la lista de partidos (getPartidosColorAgrup): cárgala primero.');
  const est = oficialEstado();
  const fecha = json.scope?.escrutinio?.fecha?.pro || '';
  const nac = _ofPro(json.scope?.escrutinio?.porcCensoNocheEscrutado) || _ofPro(json.scope?.escrutinio?.porcMesasEscrutadas);
  // El escrutado de España sólo lo da el ámbito nacional, no el de una provincia.
  const nacional = !json.scope || Number(json.scope.nivel) === 1;
  let txt;
  if (eleccion === 3) {
    const n = oficialAplicarSenado(json, partidos[3]);
    txt = `Senado: ${n} provincias actualizadas.`;
    if (!lote) elecRender();
  } else {
    if (!_elec.fijado) throw new Error('Fija antes el sistema del modo electoral.');
    const propio = lote || oficialLoteNuevo();
    oficialAplicarCongreso(json, partidos[eleccion] || partidos[2], propio);
    if (nacional && json.scope?.escrutinio) {
      if (!est.real) est.real = { prov: {} };
      const lista = (json.scope.escrutinio.partidos || []).map(p => ({ codigo: String(p.codigo), votos: _ofPro(p.votos) }));
      est.real.nacional = { resumen: oficialResumen(json.scope.escrutinio), partidos: oficialVotosReales(lista, partidos[eleccion] || partidos[2]) };
    }
    propio.congreso = true;
    txt = lote ? null : oficialTextoCongreso(propio);
    if (!lote) advRun();
  }
  // Escrutado de cada cámara por separado: avanzan a ritmos distintos.
  est.ultima = { ...(est.ultima || {}), hora: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                 ...(nacional ? { fecha, [eleccion === 3 ? 'senado' : 'congreso']: nac } : {}) };
  return txt;
}

const oficialLoteNuevo = () => ({ dists: new Set(), completas: new Set(), congreso: false });

function oficialTextoCongreso(lote) {
  const n = lote.dists.size, c = lote.completas.size;
  return `Congreso: ${n} circunscripcion${n === 1 ? '' : 'es'} con datos, ${c} con todas sus candidaturas.` +
    (c < n ? ' En las demás sólo vienen las que sacan escaño (vista de España): el reparto es el oficial, pero el filo no ve al resto.' : '');
}

/* ── Puente con la web oficial ─────────────────────────────── */

/*
 * La web oficial no deja que otra página lea sus datos (no manda la cabecera
 * CORS y además pide un testigo anti-robots). Pero una página sí puede
 * mandar mensajes a la ventana que la abrió. Así que:
 *   1. Desde aquí se abre la web oficial («Abrir la web oficial»).
 *   2. Allí se pulsa el marcador «Puente 29N» (o se pega el código en la
 *      consola): pide los datos a su propia web cada minuto y se los manda
 *      a esta ventana con postMessage.
 *   3. Aquí se aceptan sólo mensajes de ese origen y se aplican como si se
 *      hubiera cargado el archivo.
 */
const OFICIAL_ORIGEN = 'https://resultados.29neleccionesgenerales.es';
const OFICIAL_WEB = OFICIAL_ORIGEN + '/escrutinio/congreso';

/**
 * Código del marcador. Cada minuto pide la lista de partidos, España (con una
 * fila por provincia) y el Senado; y además, una a una, las provincias cuyo
 * escrutado ha cambiado desde la vez anterior, que traen todas sus
 * candidaturas (la vista de España sólo trae las que sacan escaño). De cada
 * provincia se manda sólo su `scope`, sin los municipios.
 */
function oficialCodigoPuente() {
  const sin = u => u.replace(OFICIAL_ORIGEN, '');
  const prov = sin(OFICIAL_BASE) + 'scope/data/getScopeDataTopPartidosGanadores/';
  return `(()=>{const w=window.opener;if(!w||w.closed){alert('Abre esta web con el botón «Abrir la web oficial» de la calculadora.');return}` +
    `if(window.__puente29n)clearInterval(window.__puente29n);` +
    `const P=${JSON.stringify(sin(OFICIAL_PARTIDOS_URL))},N=${JSON.stringify(sin(OFICIAL_CONGRESO_URL))},S=${JSON.stringify(sin(OFICIAL_SENADO_URL))},C=${JSON.stringify(prov)};` +
    `const ya={};let suf='30',ocupado=false;` +
    `const get=u=>fetch(u,{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error(r.status);return r.json()});` +
    `const ok=j=>j&&j.scope&&j.scope.escrutinio&&(j.scope.escrutinio.partidos||[]).length;` +
    `const prov=async id=>{if(suf==='30'){try{const j=await get(C+id+'/1/2/1/1/30');if(ok(j))return j}catch(e){}suf='90'}return get(C+id+'/1/2/1/1/'+suf)};` +
    `const ir=async()=>{if(ocupado)return;ocupado=true;try{const[p,n,s]=await Promise.all([get(P),get(N),get(S)]);const out=[p,n,s];let k=0;` +
    `for(const m of n.mapa||[]){const e=m.escrutinio||{},id=m.id&&m.id.scopeId,v=JSON.stringify(e.porcCensoNocheEscrutado);` +
    `if(!id||!(e.partidos||[]).length||ya[id]===v)continue;document.title='… Puente: '+(m.nombre||id);` +
    `try{const j=await prov(id);if(ok(j)){out.push({scope:j.scope});ya[id]=v;k++}}catch(e){}}` +
    `w.postMessage({puente29n:1,jsons:out},'*');document.title='✓ Puente '+new Date().toLocaleTimeString()+(k?' · '+k+' prov.':'')}` +
    `catch(e){document.title='✕ Puente: '+e.message}finally{ocupado=false}};ir();window.__puente29n=setInterval(ir,60000)})()`;
}

function oficialAbrirWeb() {
  const w = window.open(OFICIAL_WEB, 'oficial29n');
  if (!w) { oficialEstado().avisos = ['El navegador ha bloqueado la ventana: deja abrir ventanas emergentes de esta página.']; elecRender(); }
}

let _oficialPuenteListo = false;
function oficialEscucharPuente() {
  if (_oficialPuenteListo) return;
  _oficialPuenteListo = true;
  window.addEventListener('message', e => {
    if (e.origin !== OFICIAL_ORIGEN || !e.data || e.data.puente29n !== 1 || !Array.isArray(e.data.jsons)) return;
    const jsons = e.data.jsons.filter(j => j && typeof j === 'object');
    if (!jsons.length) return;
    oficialEstado().puente = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    oficialAplicarVarios(jsons);
  });
}
oficialEscucharPuente();

/* ── Archivos y texto pegado ───────────────────────────────── */

async function oficialCargarArchivos(files) {
  const est = oficialEstado();
  const lista = [...files];
  // Primero la lista de partidos, si viene entre ellos.
  const textos = await Promise.all(lista.map(f => f.text()));
  const jsons = [];
  textos.forEach((t, i) => {
    try { jsons.push(JSON.parse(oficialLimpiar(t))); }
    catch (e) { est.avisos = [...(est.avisos || []), `${lista[i].name}: no es un JSON válido.`]; }
  });
  oficialAplicarVarios(jsons);
}

/** Quita lo que a veces se pega delante (p. ej. un título) hasta la primera llave. */
function oficialLimpiar(t) {
  const s = String(t || '').trim();
  const i = s.search(/[[{]/);
  return i > 0 ? s.slice(i) : s;
}

function oficialAplicarVarios(jsons) {
  const est = oficialEstado();
  const avisos = [];
  jsons.sort((a, b) => (oficialTipo(a) === 'partidos' ? -1 : 0) - (oficialTipo(b) === 'partidos' ? -1 : 0));
  const lote = oficialLoteNuevo();
  jsons.forEach(j => { try { const t = oficialAplicar(j, lote); if (t) avisos.push(t); } catch (e) { if (!avisos.includes(e.message)) avisos.push(e.message); } });
  if (lote.congreso) { avisos.push(oficialTextoCongreso(lote)); advRun(); }
  est.avisos = avisos;
  elecRender();
}

/* ── Ventana ───────────────────────────────────────────────── */

function elecHtmlOficial() {
  const est = oficialEstado();
  const p = oficialPartidosGuardados();
  const u = est.ultima;
  const codigo = oficialCodigoPuente();
  return `<p class="elec-nota">Carga los resultados de la web oficial: el Congreso como % por provincia (con el escrutado) y el Senado
      como senadores por provincia. Cada carga sustituye los datos de esas provincias; las demás no se tocan.</p>
    <div class="elec-oficial-estado">
      <span class="${p ? 'ok' : 'falta'}">${p ? '✓ Lista de partidos cargada' : '✕ Falta la lista de partidos'}</span>
      ${est.puente ? `<span class="ok">● Puente activo (último envío ${advEscape(est.puente)})</span>` : ''}
      ${u ? `<span>Última carga ${advEscape(u.hora)} · escrutado: ${[['Congreso', u.congreso], ['Senado', u.senado]]
        .filter(([, v]) => v != null).map(([c, v]) => `${c} ${elecFmtPct(v)} %`).join(', ')}</span>` : ''}
    </div>
    ${(est.avisos || []).length ? `<ul class="elec-oficial-avisos">${est.avisos.map(a => `<li>${advEscape(a)}</li>`).join('')}</ul>` : ''}
    <h4 class="elec-oficial-tit">1 · En directo, cada minuto</h4>
    <ol class="elec-oficial-pasos">
      <li>Arrastra este botón a la barra de marcadores (sólo la primera vez):
        <a class="elec-oficial-puente" href="javascript:${encodeURIComponent(codigo)}" data-accion="oficial-puente-aqui"
           title="Arrástralo a la barra de marcadores">🛰 Puente 29N</a></li>
      <li><button type="button" class="elec-btn" data-accion="oficial-abrir">Abrir la web oficial</button>
        con este botón, para que pueda mandar los datos a esta pestaña.</li>
      <li>En la web oficial, pulsa el marcador <b>Puente 29N</b>. Su pestaña pondrá «✓ Puente» y la hora de cada envío.
        Deja las dos pestañas abiertas.</li>
    </ol>
    <p class="elec-nota">¿Sin barra de marcadores? <button type="button" class="elec-link" data-accion="oficial-copiar">Copia el código</button>
      y pégalo en la consola de la web oficial (F12 → Consola).</p>
    <h4 class="elec-oficial-tit">2 · Sin puente: archivos descargados</h4>
    <p class="elec-nota">Abre en otra pestaña <a href="${OFICIAL_PARTIDOS_URL}" target="_blank" rel="noopener">la lista de partidos</a>,
      <a href="${OFICIAL_CONGRESO_URL}" target="_blank" rel="noopener">el Congreso</a> o
      <a href="${OFICIAL_SENADO_URL}" target="_blank" rel="noopener">el Senado</a>, guárdalas (Ctrl+S)
      y cárgalas aquí. Puedes cargar varias a la vez, o pegar el texto.</p>
    <input type="file" accept=".json,application/json,text/plain" multiple class="elec-oficial-archivo" data-accion="oficial-archivo" aria-label="Archivos de la web oficial">
    <textarea class="elec-pegar elec-oficial-pegar" rows="4" placeholder="…o pega aquí la respuesta (empieza por { )"></textarea>
    <button type="button" class="elec-btn elec-btn-sec" data-accion="oficial-pegar">Aplicar lo pegado</button>`;
}
