/**
 * tests/navegador.js
 * Prueba de humo en un navegador de verdad.
 *
 * Las pruebas de Node cubren el motor y las de Python el editor, pero nada
 * abría la página: un error de JavaScript al abrir una pestaña, o una tabla
 * que se sale de la pantalla en un móvil, pasaban el CI enteras. Esto abre
 * todas las pestañas en dos anchos, toca lo principal de cada una y falla si hay
 * un error de consola o un desborde horizontal.
 *
 * Necesita Playwright y un Chromium:
 *
 *     npx playwright install --with-deps chromium
 *     node tests/navegador.js
 *
 * Levanta su propio servidor; con BASE=http://… usa el que se le diga.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

/** Servidor de archivos mínimo, para no depender de nada instalado. */
function servir() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const f = path.join(RAIZ, rel);
      // Nada fuera del repositorio.
      if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(404); res.end('no está'); return;
      }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, base: `http://127.0.0.1:${s.address().port}` }));
  });
}

const espera = ms => new Promise(r => setTimeout(r, ms));

const ANCHOS = [
  ['móvil', { width: 390, height: 844 }],
  ['escritorio', { width: 1400, height: 900 }]
];
const PESTANAS = ['calculator', 'pactometer', 'advanced', 'map', 'systems', 'theory'];

/** Lo que se toca en cada pestaña, además de abrirla. */
async function usar(page, tab) {
  if (tab === 'calculator') {
    await page.evaluate(() => {
      document.querySelectorAll('#votes-body tr').forEach((tr, i) => {
        const n = tr.querySelector('.name-input'), v = tr.querySelector('.votes-input');
        if (n && v) { n.value = 'P' + (i + 1); v.value = String(900000 - i * 70000); v.dispatchEvent(new Event('input', { bubbles: true })); }
      });
      calculate();
    });
    await espera(400);
    const esc = await page.evaluate(() =>
      [...document.querySelectorAll('#results-body .result-badge')].reduce((s, b) => s + (parseInt(b.textContent) || 0), 0));
    if (esc !== 350) throw new Error(`la calculadora reparte ${esc} escaños y no 350`);
    // El porcentaje de un partido se puede escribir: los demás conservan sus votos.
    const pct = await page.evaluate(() => {
      const filas = [...document.querySelectorAll('#votes-body tr:not([data-is-otros])')];
      const segundo = filas[1].querySelector('.votes-input').value;
      const inp = filas[0].querySelector('.pct-input');
      inp.value = '30,5'; inp.dispatchEvent(new Event('change', { bubbles: true }));
      inp.blur();
      calculate();
      return { pct: inp.value, segundo, segundoDespues: filas[1].querySelector('.votes-input').value };
    });
    if (pct.pct !== '30.50%') throw new Error(`escribir un 30,5 % deja la casilla en «${pct.pct}»`);
    if (pct.segundo !== pct.segundoDespues) throw new Error('cambiar el % de un partido cambia los votos de otro');
    // Escenarios con nombre: guardar, cambiar algo y volver.
    const escenario = await page.evaluate(async () => {
      const antes = [...document.querySelectorAll('#results-body .result-badge')].map(b => b.textContent).join('/');
      const prompt0 = window.prompt, confirm0 = window.confirm;
      window.prompt = () => 'Prueba'; window.confirm = () => true;
      try {
        escGuardarActual();
        const seats = document.getElementById('seats');
        seats.value = '100'; seats.dispatchEvent(new Event('change', { bubbles: true }));
        calculate();
        await new Promise(r => setTimeout(r, 300));
        const otro = [...document.querySelectorAll('#results-body .result-badge')].map(b => b.textContent).join('/');
        const guardado = [...document.querySelectorAll('#esc-lista .esc-abrir')]
          .find(b => b.querySelector('.esc-nombre').textContent.trim() === 'Prueba');
        if (!guardado) return { error: 'el escenario guardado no sale en la lista' };
        guardado.click();
        await new Promise(r => setTimeout(r, 600));
        const vuelta = [...document.querySelectorAll('#results-body .result-badge')].map(b => b.textContent).join('/');
        document.querySelector('#esc-lista .esc-borrar')?.click();
        return { error: null, cambia: otro !== antes, vuelve: vuelta === antes };
      } finally { window.prompt = prompt0; window.confirm = confirm0; }
    });
    if (escenario.error) throw new Error(escenario.error);
    if (!escenario.cambia) throw new Error('bajar a 100 escaños no cambia el reparto');
    if (!escenario.vuelve) throw new Error('abrir el escenario guardado no devuelve su reparto');
  } else if (tab === 'advanced') {
    await page.waitForFunction(() => document.querySelectorAll('#adv-election option').length > 0, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll('#adv-results .adv-ccaa, #adv-results table').length > 0, { timeout: 60000 });
    await espera(500);
    const amb = await page.evaluate(() => document.getElementById('adv-election').value);
    if (!/Congreso/i.test(amb)) throw new Error(`la avanzada arranca en «${amb}» y no en el Congreso`);
    // Cambiar la barrera y desplegar una comunidad.
    await page.evaluate(() => { const e = document.getElementById('adv-b1-val'); e.value = '5'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    await espera(400);
    await page.evaluate(() => document.querySelector('.adv-ccaa-header')?.click());
    await espera(300);
    const dentro = await page.evaluate(() => document.querySelector('.adv-ccaa-body[data-relleno]')?.querySelectorAll('.adv-district').length || 0);
    if (!dentro) throw new Error('al desplegar una comunidad no aparece ninguna circunscripción');
    // La oscilación mueve escaños y vuelve a dejarlos como estaban.
    const osc = await page.evaluate(async () => {
      const antes = JSON.stringify((_advResult.national || []).map(p => p.seats));
      const claves = [...document.querySelectorAll('.adv-osc-fila')].map(f => f.dataset.oscKey);
      if (claves.length < 2) return { error: 'no hay deslizadores de oscilación' };
      advOscPoner(claves[1], 5); advOscPoner(claves[0], -5);
      await new Promise(r => setTimeout(r, 400));
      const movido = JSON.stringify((_advResult.national || []).map(p => p.seats));
      advOscReset();
      await new Promise(r => setTimeout(r, 400));
      return { error: null, cambia: movido !== antes, vuelve: JSON.stringify((_advResult.national || []).map(p => p.seats)) === antes };
    });
    if (osc.error) throw new Error(osc.error);
    if (!osc.cambia) throw new Error('mover la oscilación cinco puntos no cambia ningún escaño');
    if (!osc.vuelve) throw new Error('dejar la oscilación a cero no devuelve el reparto original');
    // Escenario por porcentajes: vacía, se escribe un % y vuelve al salir.
    const esc = await page.evaluate(async () => {
      const confirm0 = window.confirm; window.confirm = () => true;
      try {
        const antes = JSON.stringify(_advResult.national.map(p => [p.key, p.seats]));
        advPctEmpezar();
        await new Promise(r => setTimeout(r, 300));
        const vacio = _advResult.national.reduce((s, p) => s + p.votes, 0);
        const inp = document.querySelector('#adv-results .adv-edit-pct');
        if (!inp) return { error: 'en el escenario por % no aparece ninguna casilla de porcentaje' };
        const id = inp.dataset.district, key = inp.dataset.party;
        inp.value = '28,8'; inp.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 300));
        const d = _advResult.districts.find(x => x.id === id);
        const p = d.results.find(x => x.key === key);
        const ok = Math.abs(p.pct - 28.8) < 0.01 && p.seats > 0;
        advPctSalir();
        await new Promise(r => setTimeout(r, 300));
        const vuelve = JSON.stringify(_advResult.national.map(p => [p.key, p.seats])) === antes;
        return { error: null, vacio, ok, vuelve };
      } finally { window.confirm = confirm0; }
    });
    if (esc.error) throw new Error(esc.error);
    if (esc.vacio !== 0) throw new Error('el escenario por % no vacía los votos');
    if (!esc.ok) throw new Error('un 28,8 % en el escenario no queda en 28,8 % con escaño');
    if (!esc.vuelve) throw new Error('salir del escenario por % no devuelve el reparto original');
    // Modo electoral: fijar, meter una línea de porcentajes y ver el reparto.
    const elec = await page.evaluate(async () => {
      const confirm0 = window.confirm; window.confirm = () => true;
      try {
        advSetMode('electoral');
        elecFijar();
        await new Promise(r => setTimeout(r, 300));
        const d = elecDistritos().find(x => x.name === 'Madrid');
        elecSeleccionar(d.id);
        const r = elecPegarTabla('Madrid: PP 33,1 PSOE 28,8 VOX 14,2 SUMAR 12');
        advRun();
        await new Promise(r => setTimeout(r, 300));
        const m = elecDistrito(d.id);
        const mapaApagado = !_elec.mapaEnPantalla && !document.querySelector('.elec-mapa');
        _elec.mapaEnPantalla = true; elecRender();
        const mapaHueco = !!document.querySelector('#elec-mapa-hueco .elec-mapa-cuerpo');
        _elec.mapaEnPantalla = false; elecRender();
        elecMapaCompara(ELEC_SIN_COMPARAR);
        const sinComparar = elecMapaSinComparar() && /Sin comparar/.test(elecHtmlSelectCompara('', true)) && !/Sin comparar/.test(elecHtmlSelectCompara(''));
        _elec.mapaSinComparar = false;
        // El panel también deja quitar la comparación (sin columna «Ant.»).
        _elec.panelSinComparar = true; elecRender();
        const panelSin = !document.querySelector('.elec-tarjeta th[title^="% en"]') && /Sin comparar/.test(document.querySelector('[data-accion="compara-eleccion"]').innerHTML);
        _elec.panelSinComparar = false; elecRender();
        // Un partido pequeño dentro de uno mayor: sus votos cuentan con él.
        const juntaAntes = elecDistrito(d.id).results.find(p => p.key === elecPartidoPorTexto('PP').key)?.votes || 0;
        const sumarK = elecPartidoPorTexto('SUMAR').key, sumarV = elecDistrito(d.id).results.find(p => p.key === sumarK)?.votes || 0;
        elecJuntar(sumarK, elecPartidoPorTexto('PP').key);
        const juntaDespues = elecDistrito(d.id).results.find(p => p.key === elecPartidoPorTexto('PP').key)?.votes || 0;
        const juntar = sumarV > 0 && Math.abs(juntaDespues - juntaAntes - sumarV) < 2 && !elecDistrito(d.id).results.some(p => p.key === sumarK && p.votes > 0);
        elecJuntar(sumarK, '');
        // Pinchar una provincia en el mapa la abre abajo.
        elecSeleccionarPorCodigo(elecDistritos().find(x => x.name === 'Sevilla').codigos[0]);
        const mapaSel = elecDistrito(_elec.sel).name === 'Sevilla';
        elecSeleccionar(d.id);
        const out = { juntar, panelSin, mapaSel, sinComparar, mapaApagado, mapaHueco, error: null, hechas: r.hechas, escanos: m.results.reduce((s, p) => s + p.seats, 0), total: m.seats,
          tarjeta: !!document.querySelector('.elec-tarjeta .elec-pct'), junts: elecPartidoPorTexto('JUNTS')?.key || '' };
        // Partidos: modificar, eliminar (con sus datos) y volver con las siglas.
        const vox = elecPartidoPorTexto('VOX').key;
        elecRenombrar(vox, { name: 'Vox prueba' });
        out.renombrado = elecPartidos().find(p => p.key === vox)?.name;
        elecEliminarPartido(vox);
        out.voxFuera = !_advEdits[d.id].pct[vox] && _elec.ocultos.includes(vox);
        elecPartidoPorTexto('VOX');
        out.voxVuelve = !_elec.ocultos.includes(vox);
        // Bloques al pactómetro y Senado por clic, sin tocar el Congreso.
        const pp = elecPartidoPorTexto('PP');
        elecSetBloque(pp.key, 'right');
        out.bloque = typeof pactBloques === 'undefined' || pactBloques.get(elecClaveBloque(pp)) === 'right';
        const congreso = _advResult.national.map(p => p.seats).join();
        _elec.camara = 'senado'; elecRender();
        const prov = elecProvinciasSenado()[0];
        for (let i = 0; i < 9; i++) elecSetSenadores(prov.id, pp.key, (elecSenadoresDe(prov.id)[pp.key] || 0) + 1);
        out.senadoTope = elecSenadoresDe(prov.id)[pp.key] === elecAsientosSenado(prov);
        out.congresoIgual = congreso === _advResult.national.map(p => p.seats).join();
        // Datos oficiales: la lista de partidos y un escrutinio del Senado con
        // islas (Mallorca + Menorca suman en Baleares) y otro del Congreso.
        const pct = v => ({ pro: v, def: v });
        oficialAplicarVarios([
          { scope: { nivel: 1, id: { eleccion: 3 }, escrutinio: { porcMesasEscrutadas: pct(5) } }, mapa: [
            { codigo: '071', escrutinio: { partidos: [{ codigo: '7', cargos: pct(2) }, { codigo: '84', cargos: pct(1) }] } },
            { codigo: '072', escrutinio: { partidos: [{ codigo: '85', cargos: pct(1) }] } }] },
          { scope: { nivel: 1, id: { eleccion: 2 }, escrutinio: { porcMesasEscrutadas: pct(9) } }, mapa: [
            { codigo: '28', escrutinio: { porcCensoNocheEscrutado: pct(12), partidos: [{ codigo: '7', porcentaje: pct(40) }, { codigo: '1', porcentaje: pct(30) }] } }] },
          { elecciones: [
            { eleccion: 2, convocatoria: { '11-26': { partidos: { 7: { siglas: 'PP', agrupacion: '7' }, 1: { siglas: 'PSOE', agrupacion: '1' } } } } },
            { eleccion: 3, convocatoria: { '11-26': { partidos: { 7: { siglas: 'PP', agrupacion: '7' },
              84: { siglas: 'SDP (PSOE, IU)', nombre: 'SENADO DE PROGRESO', agrupacion: '84' }, 85: { siglas: 'SDP (PSOE-IU)', agrupacion: '84' } } } } }] }
        ]);
        const bal = _elec.senado.votos[elecProvinciasSenado().find(p => /Balear/i.test(p.name)).id] || {};
        const sdp = elecPartidoPorTexto('SDP')?.key;
        out.oficialSenado = bal[pp.key] === 2 && bal[sdp] === 2;
        out.oficialCongreso = _advEdits[d.id].pct[pp.key] === 40 && _elec.escrutado[d.id] === 12;
        _elec.camara = 'congreso';
        // Cuadro de totales: la comunidad de la provincia abierta y el total nacional.
        _elec.agregados = 'ambos'; _elec.sel = d.id; elecRender();
        const bloquesAgr = [...document.querySelectorAll('.elec-agr-bloque')];
        const escNac = _advResult.national.reduce((s, p) => s + p.seats, 0);
        out.agregados = bloquesAgr.length === 2 && bloquesAgr[0].textContent.includes(elecDistrito(d.id).ccaaName)
          && bloquesAgr[1].querySelector('tfoot .elec-t-esc')?.textContent.trim().startsWith(`${escNac}/`);
        _elec.agregados = null;
        // Escrutinio para la avanzada: una elección completa con todas las provincias.
        const datosEsc = elecDatosEscrutinio();
        out.escrutinio = datosEsc.resultados.length > 0 && datosEsc.circunscripciones.length === elecDistritos().length
          && advModeloLocal(datosEsc).rows.length === elecDistritos().length;
        for (const modal of ['partidos', 'escanos', 'filo', 'varias', 'pegar', 'instantaneas', 'oficial']) { _elecModal = modal; elecRender(); }
        _elecVerBloques = true; _elecEditPartido = pp.key; _elecModal = 'partidos'; elecRender(); _elecVerBloques = false; _elecEditPartido = null;
        // La lista de partidos se filtra por cámara (el Senado de arriba tiene senadores del PP).
        _elecPartidosFiltro = 'senado'; elecRender();
        out.filtroSenado = [...document.querySelectorAll('.elec-partidos tbody tr td:nth-child(2)')].some(td => td.textContent.trim() === (pp.siglas || pp.key));
        _elecPartidosFiltro = 'todos'; elecRender(); _elecPartidosFiltro = null;
        _elecModal = null; _elec.proyeccion = true; elecRender(); _elec.proyeccion = false;
        advPctSalir(); advSetMode('simple');
        await new Promise(r => setTimeout(r, 300));
        return out;
      } finally { window.confirm = confirm0; }
    });
    if (elec.hechas !== 1 || !elec.tarjeta) throw new Error('el modo electoral no aplica la línea de porcentajes');
    if (elec.escanos !== elec.total) throw new Error(`el modo electoral reparte ${elec.escanos} de ${elec.total} escaños en Madrid`);
    if (!/JUNTS/.test(elec.junts)) throw new Error('las siglas «JUNTS» no encuentran a su partido');
    if (!elec.sinComparar) throw new Error('el mapa no deja quitar la comparación con otra elección');
    if (!elec.mapaApagado || !elec.mapaHueco) throw new Error('el mapa en pantalla no viene apagado o no se coloca al encenderlo');
    if (elec.renombrado !== 'Vox prueba') throw new Error('modificar un partido no cambia su nombre');
    if (!elec.voxFuera || !elec.voxVuelve) throw new Error('eliminar un partido no quita sus datos o no vuelve con sus siglas');
    if (!elec.bloque) throw new Error('el bloque puesto en el modo electoral no llega al pactómetro');
    if (!elec.senadoTope || !elec.congresoIgual) throw new Error('el Senado rápido pasa de los escaños en juego o toca el Congreso');
    if (!elec.filtroSenado) throw new Error('el filtro «Senado» de la lista de partidos no enseña a los que tienen senadores');
    if (!elec.juntar) throw new Error('meter un partido dentro de otro no le suma sus votos');
    if (!elec.panelSin) throw new Error('el panel no deja quitar la comparación con otra elección');
    if (!elec.mapaSel) throw new Error('pinchar una provincia en el mapa no la abre abajo');
    if (!elec.oficialSenado) throw new Error('los datos oficiales del Senado no suman las islas o no juntan la agrupación');
    if (!elec.escrutinio) throw new Error('el escrutinio guardado para la avanzada no sale completo');
    if (!elec.agregados) throw new Error('el cuadro de totales no enseña la comunidad y el total nacional');
    if (!elec.oficialCongreso) throw new Error('los datos oficiales del Congreso no ponen el % y el escrutado de la provincia');
  } else if (tab === 'map') {
    await page.waitForFunction(() => document.querySelectorAll('#mapa-lienzo svg path').length > 20, { timeout: 60000 });
  } else if (tab === 'systems') {
    await page.waitForSelector('#sis-panel-mixto', { timeout: 60000 });
    await espera(500);
    // El ejemplo de arranque (Bundestag 2021) tiene que dar una cámara repartida.
    const total = await page.evaluate(() =>
      [...document.querySelectorAll('#sis-mix-salida tbody tr')]
        .reduce((s, tr) => s + (parseInt(tr.children[tr.children.length - 2].textContent.replace(/\D/g, '')) || 0), 0));
    if (total < 300) throw new Error(`el ejemplo mixto reparte ${total} escaños, que son pocos`);
    // Y las papeletas ordenadas tienen que dar un ganador.
    await page.evaluate(() => document.querySelector('[data-sis-modo="ordinal"]')?.click());
    await espera(500);
    const ganador = await page.evaluate(() => document.querySelector('#sis-ord-salida .sis-electos li')?.textContent.trim() || '');
    if (!ganador) throw new Error('el recuento STV de ejemplo no elige a nadie');
    await page.evaluate(() => document.querySelector('[data-sis-modo="mixto"]')?.click());
    await espera(300);
  } else {
    await espera(400);
  }
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (e) {
    console.log('Playwright no está instalado: se salta la prueba de navegador.');
    process.exit(0);
  }

  const { s, base } = process.env.BASE ? { s: null, base: process.env.BASE } : await servir();
  const navegador = await chromium.launch({ args: ['--no-sandbox'] });
  const fallos = [];

  for (const [nombre, viewport] of ANCHOS) {
    // Para no decir «sin errores» de un ancho que sí los ha tenido.
    const fallosAlEmpezar = fallos.length;
    const ctx = await navegador.newContext({ viewport });
    const page = await ctx.newPage();
    const errores = [];
    page.on('pageerror', e => errores.push(`error de JavaScript: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errores.push(`consola: ${m.text()}`); });

    await page.goto(`${base}/index.html`, { waitUntil: 'load' });
    await espera(500);

    for (const tab of PESTANAS) {
      try {
        await page.evaluate(t => switchTab(t), tab);
        await page.waitForFunction(t => document.getElementById(`${t}-tab`)?.classList.contains('active'), tab, { timeout: 60000 });
        await usar(page, tab);
        const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
        if (m.s > m.c + 1) fallos.push(`${nombre}/${tab}: desborde horizontal (${m.s} > ${m.c})`);
      } catch (err) {
        fallos.push(`${nombre}/${tab}: ${err.message}`);
      }
    }
    if (errores.length) fallos.push(`${nombre}: ${[...new Set(errores)].join(' · ')}`);
    if (fallos.length === fallosAlEmpezar) {
      console.log(`${nombre}: las ${PESTANAS.length} pestañas, sin errores ni desbordes`);
    }
    await ctx.close();
  }

  await navegador.close();
  if (s) s.close();

  if (fallos.length) {
    console.error('\nFallos:');
    fallos.forEach(f => console.error(' ·', f));
    process.exit(1);
  }
  console.log('\nPrueba de humo correcta.');
})().catch(e => { console.error('La prueba de humo no ha podido ejecutarse:', e.message); process.exit(1); });
