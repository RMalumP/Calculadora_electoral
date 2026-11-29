/**
 * advanced-calc.js
 * Motor de cálculo de la Calculadora avanzada: construcción de
 * circunscripciones, reparto de escaños entre ellas, barreras y asignación.
 */

/**
 * Fórmulas que la hoja puede declarar pero la calculadora avanzada todavía no
 * sabe repartir, y con qué se sustituyen. Está vacío desde que la segunda
 * vuelta se reparte de verdad (advSegundaVuelta, más abajo).
 */
const ADV_FORMULA_SUSTITUTA = {};

/** Fórmula que se va a usar de verdad para una declarada en la hoja. */
function advFormulaSoportada(id) {
  return ADV_FORMULA_SUSTITUTA[id] || id;
}

/** Configuración por defecto (se completa con los metadatos de la hoja). */
function advDefaultConfig(meta) {
  return {
    circunscripcion: meta?.circunscripcionDefault || 'provincia',
    // La hoja trae la fórmula del sistema real; d'Hondt sólo es el recurso
    // para las elecciones que aún no la tengan anotada.
    formula: advFormulaSoportada(meta?.formulaDefault) || 'dhondt',
    // `exencion`: nº de circunscripciones base que basta ganar para saltarse la
    // barrera (0 = sin exención), como la cláusula alemana de los 3 mandatos directos.
    barrera1: {
      activa: (meta?.barrera1?.valor || 0) > 0,
      nivel:  meta?.barrera1?.nivel || 'circunscripcion',
      valor:  meta?.barrera1?.valor || 0,
      exencion: 0
    },
    barrera2: {
      activa: !!meta?.barrera2,
      nivel:  meta?.barrera2?.nivel || 'nacional',
      valor:  meta?.barrera2?.valor || 0,
      exencion: 0
    },
    // Barreras adicionales que añade la persona usuaria: [{ activa, nivel, valor, exencion }].
    barrerasExtra: [],
    blancoEnDenominador: true,
    seatsMode: 'sheet',      // 'sheet' | 'custom'
    totalSeats: meta?.escanosTotales || 350,
    minPorCircunscripcion: meta?.minimoDefault != null ? meta.minimoDefault : 2,
    repartoBase: 'poblacion', // 'poblacion' | 'censo'
    prorrateo: 'hare',        // método de prorrateo entre circunscripciones (prorrateo.js)
    // Añadidos que no trae la hoja: apagados mientras nadie los encienda.
    bono: { activa: false, escanos: 0, modo: 'incluido' }, // 'incluido' | 'extra'
    extras: {
      ccaa:     { activa: false, escanos: 0 },
      nacional: { activa: false, escanos: 0 }
    },
    // Segunda vuelta (fórmula «majority_round2»): 'datos' usa los votos de la
    // segunda vuelta de la hoja y, si una circunscripción no los tiene, simula
    // la ronda; 'simulada' simula siempre. Véase datos/SEGUNDA_VUELTA.md.
    segundaVuelta: { modo: 'datos', regla: 'top2', transfer: 'proporcional' },
    // Coaliciones: [{ id, name, members: [claves de partido] }]. Votan juntas
    // (suman votos y pasan juntas la barrera) y su reparto interno es nacional.
    coaliciones: [],
    coalMetodo: 'dhondt',
    // Escaños compensatorios sobre el recuento nacional (advanced-compensation.js).
    comp: advCompDefault()
  };
}

/* ── Circunscripciones adicionales ─────────────────────────── */

/**
 * Niveles que se pueden superponer a cada circunscripción base. Sólo caben
 * los que estén por encima: sobre las provincias, la comunidad y el Estado;
 * sobre las comunidades, sólo el Estado.
 */
const ADV_EXTRA_LEVELS = {
  provincia: ['ccaa', 'nacional'],
  ccaa:      ['nacional'],
  nacional:  []
};

const ADV_EXTRA_LABEL = { ccaa: 'autonómica', nacional: 'estatal' };

/** Niveles adicionales encendidos y con escaños, para la base elegida. */
function advActiveExtras(config) {
  return (ADV_EXTRA_LEVELS[config.circunscripcion] || [])
    .map(nivel => ({ nivel, ...(config.extras?.[nivel] || {}) }))
    .filter(e => e.activa && (parseInt(e.escanos) || 0) > 0);
}

/* ── Construcción de circunscripciones ─────────────────────── */

function advBuildDistricts(data, config) {
  const level = config.circunscripcion;

  // La hoja da un mínimo garantizado por circunscripción de origen, que no
  // tiene por qué ser el mismo en todas (2 por provincia y 1 para Ceuta y
  // Melilla). Se guarda como diferencia respecto al mínimo corriente de la
  // elección, para que al cambiarlo a mano en el panel esas excepciones
  // conserven su distancia en vez de igualarse con el resto.
  const minimoBase = data.meta?.minimoDefault;

  const makeDistrict = (id, name, ccaaName, ccaaCode) => ({
    id, name, ccaaName, ccaaCode,
    seatsBase: 0, seats: 0,
    poblacion: 0, censoTotal: 0, votantesTotal: 0,
    votosValidos: 0, votosBlanco: 0, votosNulos: 0,
    numRows: 0, minAjuste: 0,
    partyVotes: new Map(), realSeats: new Map(),
    // Votos de la segunda vuelta por candidatura y sus nombres (sólo si la hoja los trae).
    partyVotes2: new Map(), round2Meta: new Map(),
    members: [],
    // Códigos de circunscripción de la base de datos que caen aquí. El mapa
    // los usa para casar cada circunscripción con su pieza.
    codigos: [],
    // Reglas propias que trae la base de datos para esta circunscripción
    // («Fórmula (excepción)», «Barrera % (excepción)»). Sólo valen si todas
    // las de origen agrupadas en ella coinciden.
    formulaPropia: undefined, barreraPropia: undefined
  });

  const propia = (actual, valor) =>
    actual === undefined ? (valor ?? null) : (actual === (valor ?? null) ? actual : null);

  const accumulate = (d, row) => {
    d.seatsBase     += row.seatsBase;
    d.poblacion     += row.poblacion;
    d.censoTotal    += row.censoTotal;
    d.votantesTotal += row.votantesTotal;
    d.votosValidos  += row.votosValidos;
    d.votosBlanco   += row.votosBlanco;
    d.votosNulos    += row.votosNulos;
    d.numRows       += 1;
    if (minimoBase != null && row.minimo != null) d.minAjuste += row.minimo - minimoBase;
    d.members.push(row.provName);
    if (row.provCode) d.codigos.push(row.provCode);
    d.formulaPropia = propia(d.formulaPropia, row.formulaPropia);
    d.barreraPropia = propia(d.barreraPropia, row.barreraPropia);
    (row.round2 || []).forEach(p => {
      if (p.votes) d.partyVotes2.set(p.key, (d.partyVotes2.get(p.key) || 0) + p.votes);
      d.round2Meta.set(p.key, { name: p.name, siglas: p.siglas });
    });
    row.parties.forEach(p => {
      if (p.votes)     d.partyVotes.set(p.key, (d.partyVotes.get(p.key) || 0) + p.votes);
      if (p.realSeats) d.realSeats.set(p.key, (d.realSeats.get(p.key) || 0) + p.realSeats);
    });
  };

  const districts = [];
  const byKey = new Map();

  data.rows.forEach(row => {
    let key, name, ccaaName, ccaaCode;
    if (level === 'nacional') {
      key = '__nacional__'; name = data.meta.pais || 'Total nacional'; ccaaName = ''; ccaaCode = '';
    } else if (level === 'ccaa') {
      // Se agrupa por NOMBRE de comunidad: los códigos pueden tener erratas.
      key = row.ccaaName; name = row.ccaaName; ccaaName = row.ccaaName; ccaaCode = row.ccaaCode;
    } else {
      key = `${row.ccaaName}|${row.provName}`; name = row.provName; ccaaName = row.ccaaName; ccaaCode = row.ccaaCode;
    }
    let d = byKey.get(key);
    if (!d) { d = makeDistrict(key, name, ccaaName, ccaaCode); byKey.set(key, d); districts.push(d); }
    accumulate(d, row);
  });

  advSeatsFromTotal(districts, data);
  return districts;
}

/**
 * Elecciones de circunscripción única con los datos por provincias (las europeas en
 * España): las filas no traen escaños, sólo el total del país. Al agrupar por país, la
 * circunscripción se queda con todos; por comunidad o provincia, se reparten por
 * población (resto mayor), como si cada una fuera una circunscripción propia.
 */
function advSeatsFromTotal(districts, data) {
  const total = parseInt(data.meta?.escanosTotales) || 0;
  if (!total || !districts.length || districts.some(d => d.seatsBase > 0)) return;
  const basis = districts.map(d => d.poblacion || d.censoTotal || 0);
  const sum = basis.reduce((a, b) => a + b, 0) || 1;
  const exact = basis.map(b => b / sum * total);
  const seats = exact.map(Math.floor);
  let left = total - seats.reduce((a, b) => a + b, 0);
  exact.map((e, i) => ({ i, r: e - seats[i] })).sort((a, b) => b.r - a.r || basis[b.i] - basis[a.i])
    .forEach(({ i }) => { if (left > 0) { seats[i]++; left--; } });
  districts.forEach((d, i) => { d.seatsBase = seats[i]; });
  const reales = data.meta?.escanosReales;
  if (reales && districts.length === 1) {
    districts[0].realSeats = new Map(Object.entries(reales));
  }
}

/* ── Candados por circunscripción ──────────────────────────── */

/**
 * Aspectos que puede cubrir el candado de una circunscripción. Cada uno
 * corresponde a una sección de la configuración, de modo que bloquear un
 * aspecto equivale a dejar esa circunscripción fuera de esa opción.
 *
 * Los que congelan un valor ('snap') guardan el ajuste vigente al activarse:
 * a partir de ahí, cambiar la opción global ya no les afecta.
 */
const ADV_LOCK_ASPECTS = [
  { key: 'escanos', label: 'Escaños',           section: 'escanos',  snap: false,
    hint: 'Conserva sus escaños aunque cambie el reparto' },
  { key: 'formula', label: 'Fórmula de reparto', section: 'reparto',  snap: true,
    hint: 'Mantiene la fórmula actual aunque se cambie' },
  { key: 'barrera', label: 'Barreras',           section: 'barreras', snap: true,
    hint: 'Mantiene las barreras actuales aunque se cambien' },
  { key: 'edicion', label: 'Edición de datos',   section: 'datos',    snap: false,
    hint: 'Impide cambiar sus votos y candidaturas' },
];

/** ¿Tiene esta circunscripción bloqueado este aspecto? */
function advLockHas(locks, districtId, aspect) {
  return !!(locks && locks[districtId] && locks[districtId][aspect]);
}

/**
 * Ajustes vigentes para una circunscripción: los congelados si los hay; si no,
 * las excepciones que traiga la base de datos para ella (una fórmula o una
 * barrera distinta de la general); si no, los generales.
 */
function advEffectiveConfig(config, locks, districtId, district) {
  const snap = locks?.[districtId]?.snap;
  const formulaPropia = advFormulaSoportada(district?.formulaPropia);
  const barreraPropia = district?.barreraPropia;
  return {
    formula: advLockHas(locks, districtId, 'formula') && snap ? snap.formula
           : formulaPropia || config.formula,
    barreras: advLockHas(locks, districtId, 'barrera') && snap
      ? [snap.barrera1, snap.barrera2, ...(snap.barrerasExtra || [])]
      : barreraPropia != null
      ? [{ activa: barreraPropia > 0, nivel: 'circunscripcion', valor: barreraPropia }, config.barrera2, ...(config.barrerasExtra || [])]
      : [config.barrera1, config.barrera2, ...(config.barrerasExtra || [])]
  };
}

/* ── Ediciones de la sesión ────────────────────────────────── */

/**
 * Aplica sobre las circunscripciones ya agregadas los cambios que haya hecho
 * la persona usuaria en esta sesión. No tocan la hoja de origen: son una capa
 * por encima, identificada por el id de circunscripción, que se descarta al
 * restaurar.
 *
 * Los votos se sustituyen antes de repartir, así que el resto del cálculo
 * —porcentajes, barreras y totales, que se derivan de la suma de votos— se
 * ajusta solo.
 */
function advApplyVoteEdits(districts, edits) {
  if (!edits) return;
  districts.forEach(d => {
    const e = edits[d.id];
    if (!e) return;
    // Escenario por porcentajes: la circunscripción arranca vacía y los votos
    // salen de los porcentajes sobre un total de referencia fijo (los votos
    // válidos de la elección cargada, o el que se ponga a mano). Ese total es
    // también el denominador de porcentajes y barreras, así que lo que falta
    // hasta 100 cuenta como «otros» que no reparten: un 28,8 sigue siendo un
    // 28,8 % aunque el resto de lo introducido no llegue a 100.
    if (e.vacio) d.partyVotes.forEach((v, key) => d.partyVotes.set(key, 0));
    if (e.validRef != null) d.validRef = Math.max(0, Math.round(Number(e.validRef) || 0));
    Object.entries(e.votes || {}).forEach(([key, v]) => {
      // Se conserva la clave aunque queden 0 votos: si se borrara, la fila
      // desaparecería de la tabla y no habría manera de devolverle votos.
      // En el escenario vacío los votos sólo salen de los porcentajes: aquí
      // sólo dan de alta la candidatura (p. ej. una añadida a mano).
      d.partyVotes.set(key, e.vacio ? 0 : Math.max(0, Math.round(Number(v) || 0)));
    });
    // Las candidaturas retiradas de esta circunscripción se van del todo,
    // a diferencia de las que se dejan a cero.
    (e.removed || []).forEach(key => d.partyVotes.delete(key));
    // Los porcentajes mandan sobre los votos sueltos de la misma candidatura.
    const ref = d.validRef ?? _advValidVotes(d, { blancoEnDenominador: true });
    Object.entries(e.pct || {}).forEach(([key, pct]) => {
      if ((e.removed || []).includes(key)) return;
      d.partyVotes.set(key, advVotosDePct(pct, ref));
    });
  });
}

/** Votos que corresponden a un porcentaje sobre un total (redondeo normal). */
function advVotosDePct(pct, total) {
  const p = Math.min(100, Math.max(0, Number(pct) || 0));
  return Math.round(p / 100 * (Number(total) || 0));
}

/** ¿Hay alguna circunscripción en escenario por porcentajes? */
function advEscenarioPct(edits) {
  return !!edits && Object.values(edits).some(e => e && e.vacio);
}

/** Sustituye el número de escaños de una circunscripción tras el reparto. */
function advApplySeatEdits(districts, edits) {
  if (!edits) return;
  districts.forEach(d => {
    const e = edits[d.id];
    if (!e || e.seats == null) return;
    d.seats = Math.max(0, Math.round(Number(e.seats) || 0));
  });
}

/* ── Reparto de escaños entre circunscripciones ────────────── */

/**
 * Asigna el número de escaños de cada circunscripción.
 * - 'sheet':  usa los valores de la hoja (suma de las provincias que la componen).
 * - 'custom': reparte un total dado con un mínimo por circunscripción y el
 *             resto en proporción a población o censo (como el sistema español).
 *
 * Las circunscripciones bloqueadas quedan fuera del reparto: conservan sus
 * escaños, que se descuentan del total antes de repartir el resto. Así, con un
 * mínimo de 2 por circunscripción y Melilla bloqueada en 1, Melilla mantiene
 * su escaño, las demás reciben su mínimo, y el total sigue cuadrando.
 */
function advApportionSeats(districts, config, lockedSeats) {
  const lockedOf = d => lockedSeats?.get(d.id);
  const isLocked = d => lockedOf(d) != null;

  if (config.seatsMode !== 'custom') {
    districts.forEach(d => { d.seats = isLocked(d) ? lockedOf(d) : d.seatsBase; });
    return { total: districts.reduce((s, d) => s + d.seats, 0), warning: null };
  }

  const total = Math.max(0, parseInt(config.totalSeats) || 0);
  const min   = Math.max(0, parseInt(config.minPorCircunscripcion) || 0);

  /**
   * Mínimo de una circunscripción: el del panel por cada circunscripción de
   * origen que la componga, corregido con las excepciones que traiga la hoja.
   * Así el total garantizado no cambia al agrupar por comunidad o país.
   */
  const minOf = d => Math.max(0, min * (d.numRows || 1) + (d.minAjuste || 0));

  // Los bloqueados se sirven primero y salen del reparto.
  const locked = districts.filter(isLocked);
  const free   = districts.filter(d => !isLocked(d));
  locked.forEach(d => { d.seats = Math.max(0, lockedOf(d)); });
  const lockedTotal = locked.reduce((s, d) => s + d.seats, 0);

  const n = free.length;
  const toShare = total - lockedTotal;

  if (toShare <= 0) {
    free.forEach(d => { d.seats = 0; });
    return {
      total: lockedTotal,
      warning: locked.length
        ? `Las circunscripciones bloqueadas ya suman ${lockedTotal} escaños, igual o más que el total de ${total}. El resto se queda sin escaños.`
        : null
    };
  }
  if (!n) return { total: lockedTotal, warning: null };

  const minSum = free.reduce((s, d) => s + minOf(d), 0);

  if (minSum > toShare) {
    const base = Math.floor(toShare / n);
    free.forEach(d => { d.seats = base; });
    let rest = toShare - base * n;
    for (let i = 0; i < rest; i++) free[i].seats++;
    return {
      total,
      warning: `El mínimo de ${min} por circunscripción exige ${minSum} escaños` +
               `${lockedTotal ? ` para las no bloqueadas` : ''}, más que los ${toShare} disponibles. Se ha repartido a partes iguales.`
    };
  }

  const remaining = toShare - minSum;
  const basis = free.map(d => (config.repartoBase === 'censo' ? d.censoTotal : d.poblacion) || 0);
  const basisSum = basis.reduce((a, b) => a + b, 0);

  free.forEach(d => { d.seats = minOf(d); });

  if (remaining > 0 && basisSum > 0) {
    // Por defecto, resto mayor (cuota Hare) sobre población/censo, como la
    // LOREG; también se puede prorratear por divisores (prorrateo.js).
    const metodo = config.prorrateo || 'hare';
    const extra = prorrateoRepartir(basis, remaining, metodo, free.map(d => d.seats));
    free.forEach((d, i) => { d.seats += extra[i]; });
  } else if (remaining > 0) {
    for (let i = 0; i < remaining; i++) free[i % n].seats++;
  }

  return { total, warning: null };
}

/**
 * Agrupa las circunscripciones base en las de un nivel superior, para montar
 * encima una circunscripción adicional.
 *
 * Se parte de las base ya calculadas, no de las filas de la hoja, para que los
 * votos que se hayan cambiado a mano cuenten también arriba: si se le quitan
 * votos a una provincia, el nivel de encima tiene que notarlo.
 */
function advAggregateDistricts(base, nivel, data) {
  const groups = new Map();
  base.forEach(d => {
    const key = nivel === 'nacional' ? '__pais__' : (d.ccaaName || d.name);
    let g = groups.get(key);
    if (!g) {
      g = {
        id: `__extra_${nivel}__${key}`,
        name: nivel === 'nacional' ? (data.meta?.pais || 'Total nacional') : key,
        ccaaName: nivel === 'nacional' ? '' : key,
        ccaaCode: d.ccaaCode,
        extra: true, nivel,
        seatsBase: 0, seats: 0,
        poblacion: 0, censoTotal: 0, votantesTotal: 0,
        votosValidos: 0, votosBlanco: 0, votosNulos: 0,
        numRows: 0, minAjuste: 0,
        partyVotes: new Map(), realSeats: new Map(), members: []
      };
      groups.set(key, g);
    }
    g.poblacion     += d.poblacion;
    g.censoTotal    += d.censoTotal;
    g.votantesTotal += d.votantesTotal;
    g.votosValidos  += d.votosValidos;
    g.votosBlanco   += d.votosBlanco;
    g.votosNulos    += d.votosNulos;
    g.numRows       += d.numRows || 1;
    // Con escenario por porcentajes el total de la adicional es la suma de
    // los de referencia, no la de lo introducido.
    g._ref = (g._ref || 0) + (d.validRef ?? d.validVotes ?? 0);
    if (d.validRef != null) g._conRef = true;
    d.partyVotes.forEach((v, k) => g.partyVotes.set(k, (g.partyVotes.get(k) || 0) + v));
    g.members.push(d.name);
  });
  groups.forEach(g => {
    if (g._conRef) g.validRef = g._ref;
    delete g._ref; delete g._conRef;
  });
  return [...groups.values()];
}

/**
 * Reparte los escaños de una circunscripción adicional. No lleva mínimo: son
 * escaños que se suman a los de la base, y el mínimo ya está garantizado allí.
 * Con un solo destino se los lleva todos; con varios, por resto mayor sobre
 * población o censo, igual que el reparto principal.
 */
function advApportionExtra(districts, total, base) {
  const n = districts.length;
  districts.forEach(d => { d.seats = 0; });
  if (!n || total <= 0) return;
  if (n === 1) { districts[0].seats = total; return; }

  const basis = districts.map(d => (base === 'censo' ? d.censoTotal : d.poblacion) || 0);
  const basisSum = basis.reduce((a, b) => a + b, 0);
  if (basisSum <= 0) {
    for (let i = 0; i < total; i++) districts[i % n].seats++;
    return;
  }

  const quota = basisSum / total;
  const exact = basis.map(b => b / quota);
  const floors = exact.map(Math.floor);
  let assigned = floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, rem: e - floors[i] }))
    .sort((a, b) => b.rem - a.rem || basis[b.i] - basis[a.i]);
  let k = 0;
  while (assigned < total && order.length) { floors[order[k % order.length].i]++; assigned++; k++; }
  districts.forEach((d, i) => { d.seats = floors[i]; });
}

/* ── Barreras electorales ──────────────────────────────────── */

/** Votos válidos de referencia para el denominador de la barrera. */
function _advValidVotes(d, config) {
  // Con un total de referencia fijo (escenario por porcentajes) el
  // denominador no depende de lo que se haya introducido.
  if (d.validRef != null) return d.validRef;
  const cand = [...d.partyVotes.values()].reduce((a, b) => a + b, 0);
  return config.blancoEnDenominador ? cand + d.votosBlanco : cand;
}

/**
 * Devuelve, para cada circunscripción, el conjunto de claves de partido que
 * superan todas las barreras activas.
 */
function advComputeEligibility(districts, config, locks) {

  // Agregados por ámbito para las barreras supra-circunscripcionales.
  const ccaaTotals = new Map();
  const nacTotals  = { valid: 0, parties: new Map() };
  districts.forEach(d => {
    const valid = _advValidVotes(d, config);
    nacTotals.valid += valid;
    d.partyVotes.forEach((v, k) => nacTotals.parties.set(k, (nacTotals.parties.get(k) || 0) + v));

    const ck = d.ccaaName || d.name;
    let c = ccaaTotals.get(ck);
    if (!c) { c = { valid: 0, parties: new Map() }; ccaaTotals.set(ck, c); }
    c.valid += valid;
    d.partyVotes.forEach((v, k) => c.parties.set(k, (c.parties.get(k) || 0) + v));
  });

  // Circunscripciones en que cada partido es el más votado (para la exención).
  const wins = new Map();
  districts.forEach(d => {
    let best = -1, keys = [];
    d.partyVotes.forEach((v, k) => {
      if (v > best) { best = v; keys = [k]; } else if (v === best) keys.push(k);
    });
    if (best > 0 && keys.length === 1) wins.set(keys[0], (wins.get(keys[0]) || 0) + 1);
  });

  const eligibility = new Map();
  const blockedBy   = new Map();

  districts.forEach(d => {
    // Cada circunscripción usa sus propias barreras si las tiene congeladas
    // por el candado; si no, las de la configuración general. Los totales de
    // ámbito (comunidad y nacional) se calculan siempre con el criterio
    // general, porque son de toda la elección y no de una circunscripción.
    const barreras = advEffectiveConfig(config, locks, d.id, d).barreras
      .filter(b => b && b.activa && b.valor > 0);

    const ok = new Set();
    const blocked = new Map();
    d.partyVotes.forEach((votes, key) => {
      if (votes <= 0) return;
      let passes = true, reason = null;
      for (const b of barreras) {
        let scopeVotes, scopeValid, label;
        if (b.nivel === 'nacional') {
          scopeVotes = nacTotals.parties.get(key) || 0; scopeValid = nacTotals.valid; label = 'nacional';
        } else if (b.nivel === 'ccaa') {
          const c = ccaaTotals.get(d.ccaaName || d.name);
          scopeVotes = c?.parties.get(key) || 0; scopeValid = c?.valid || 0; label = 'de comunidad';
        } else {
          scopeVotes = votes; scopeValid = _advValidVotes(d, config); label = 'de circunscripción';
        }
        const exento = (parseInt(b.exencion) || 0) > 0 && (wins.get(key) || 0) >= parseInt(b.exencion);
        if (!exento && scopeValid > 0 && scopeVotes < scopeValid * b.valor / 100) {
          passes = false; reason = `${b.valor}% ${label}`; break;
        }
      }
      if (passes) ok.add(key); else blocked.set(key, reason);
    });
    eligibility.set(d.id, ok);
    blockedBy.set(d.id, blocked);
  });

  return { eligibility, blockedBy };
}

/* ── Partidos dentro de otro ───────────────────────────────── */

/**
 * `absorciones`: { pequeño: mayor }. En cada circunscripción los votos (y
 * escaños de la hoja) del pequeño pasan al mayor, que conserva su clave: es
 * como si se hubiera presentado dentro de él.
 */
function advApplyAbsorciones(districts, absorciones) {
  const destino = k => {
    let x = k;
    for (let i = 0; i < 10 && absorciones[x] && absorciones[x] !== x; i++) x = absorciones[x];
    return x;
  };
  districts.forEach(d => {
    [d.partyVotes, d.partyVotes2, d.realSeats].forEach(m => {
      if (!m) return;
      [...m.keys()].forEach(k => {
        const a = destino(k);
        if (a === k) return;
        m.set(a, (m.get(a) || 0) + m.get(k));
        m.delete(k);
      });
    });
  });
}

/* ── Coaliciones ───────────────────────────────────────────── */

const advCoalKey = c => `coal:${c.id}`;

/** Coaliciones con al menos dos miembros que existan en la elección. */
function advCoalActivas(config, data) {
  const conocidas = new Set(data.parties.map(p => p.key));
  const usadas = new Set();
  return (config.coaliciones || []).map((c, i) => {
    const members = (c.members || []).filter(k => conocidas.has(k) && !usadas.has(k));
    return { id: c.id != null ? c.id : String(i + 1), name: c.name || `Coalición ${i + 1}`, siglas: c.siglas || '', members };
  }).filter(c => {
    if (c.members.length < 2) return false;
    c.members.forEach(k => usadas.add(k));
    return true;
  });
}

/**
 * Funde en cada circunscripción los votos de los miembros de cada coalición en
 * una sola candidatura. Devuelve los votos nacionales de cada miembro (antes
 * de fundir) para el reparto interno.
 */
function advApplyCoalitions(districts, coals) {
  const nacional = new Map();
  districts.forEach(d => d.partyVotes.forEach((v, k) => nacional.set(k, (nacional.get(k) || 0) + v)));
  coals.forEach(c => {
    const key = advCoalKey(c);
    districts.forEach(d => {
      [d.partyVotes, d.partyVotes2, d.realSeats].forEach(m => {
        let suma = 0, hay = false;
        c.members.forEach(k => { if (m.has(k)) { suma += m.get(k); m.delete(k); hay = true; } });
        if (hay && suma > 0) m.set(key, (m.get(key) || 0) + suma);
      });
      d.round2Meta.set(key, { name: c.name, siglas: c.siglas });
    });
  });
  return nacional;
}

/* ── Segunda vuelta ────────────────────────────────────────── */

/**
 * Resuelve la segunda vuelta de una circunscripción. Devuelve las candidaturas
 * con los votos de la ronda decisiva (el ganador se lleva todos los escaños):
 *
 *  - modo «datos»: si la hoja trae votos de segunda vuelta, se usan tal cual.
 *  - si no (o con modo «simulada»): se aplica la regla de acceso a la primera
 *    ronda (segunda-vuelta.js) y los votos de los eliminados se transfieren.
 */
function advSegundaVuelta(d, config, contenders, partyMeta) {
  const cfg = { modo: 'datos', regla: 'top2', transfer: 'proporcional', ...(config.segundaVuelta || {}) };
  const datos = [...d.partyVotes2.entries()].filter(([, v]) => v > 0);
  const meta = k => partyMeta.get(k) || d.round2Meta.get(k) || {};

  if (cfg.modo === 'datos' && datos.length) {
    return {
      fuente: 'datos',
      contenders: datos.map(([k, v]) => ({ key: k, name: meta(k).name || k, siglas: meta(k).siglas || '', votes: v }))
    };
  }

  const ronda = svPrimeraRonda(contenders, SV_REGLAS[cfg.regla] || SV_REGLAS.top2, d.censoTotal);
  const sinDatos = cfg.modo === 'datos';
  if (ronda.ganadorPrimera) {
    return { fuente: 'simulada', sinDatos, primeraRonda: true, contenders: [ronda.ganadorPrimera] };
  }
  if (!ronda.finalistas.length) return { fuente: 'simulada', sinDatos, contenders: [] };
  const reparto = cfg.transfer === 'ninguna' ? [] : svRepartoProporcional(ronda.finalistas, ronda.eliminados);
  const fin = svTransferir(ronda.finalistas, ronda.eliminados, reparto);
  return {
    fuente: 'simulada', sinDatos,
    contenders: ronda.finalistas.map((f, i) => ({ ...f, votes: fin.votos[i] }))
  };
}

/* ── Asignación de escaños ─────────────────────────────────── */

/**
 * Reparte los escaños de una circunscripción entre sus candidaturas y deja el
 * resultado colgado de ella. Lo usan por igual las circunscripciones base y
 * las adicionales, para que compartan fórmula, barreras y bono.
 *
 * El bono de mayoría funciona dentro de cada circunscripción, como en la
 * calculadora básica: «incluido» lo descuenta de los escaños que se reparten,
 * y «extra» lo añade por encima.
 */
/**
 * ¿Hay que repartir con los escaños que guarda la hoja en vez de calcularlos?
 *
 * El voto limitado reparte por votos de partido, así que da el máximo al más
 * votado y el resto al segundo: en una circunscripción de cuatro siempre sale
 * 3-1. En la realidad hay 2-2 cuando los electores cruzan la papeleta, cosa
 * que los votos de partido no pueden expresar. Por eso, mientras no se esté
 * simulando nada, se usan los escaños que se repartieron de verdad.
 *
 * En cuanto se toca algo (votos, coaliciones, bono, barreras que dejen fuera a
 * alguien con escaños, u otro reparto de escaños) se vuelve a la fórmula, que
 * es lo que el usuario está pidiendo ver.
 */
function _advRepartirConReales(d, contenders, aRepartir, o) {
  if (o.formula !== 'limited_vote') return false;
  if (o.bono > 0 || o.hayCoaliciones) return false;
  if (o.editedKeys.size || o.removedKeys.size) return false;
  if (!d.realSeats || !d.realSeats.size) return false;
  let suma = 0;
  d.realSeats.forEach(v => { suma += v; });
  if (suma !== aRepartir) return false;
  const claves = new Set(contenders.map(c => c.key));
  for (const k of d.realSeats.keys()) if (!claves.has(k)) return false;
  return true;
}

function advAllocateDistrict(d, { config, edits, locks, partyMeta, eligibility, blockedBy }) {
  const removedKeys = new Set(edits?.[d.id]?.removed || []);
  // En el escenario por porcentajes se ven todas, aunque estén a cero, para
  // poder escribirles el suyo.
  const editedKeys = new Set(
    (edits?.[d.id]?.vacio ? [...d.partyVotes.keys()] : Object.keys(edits?.[d.id]?.votes || {}))
      .filter(k => !removedKeys.has(k)));
  const ok = eligibility.get(d.id);
  const contenders = [...d.partyVotes.entries()]
    .filter(([k, v]) => v > 0 && ok.has(k))
    .map(([k, v]) => ({ key: k, name: partyMeta.get(k)?.name || k, siglas: partyMeta.get(k)?.siglas || '', votes: v }));

  let formula = advEffectiveConfig(config, locks, d.id, d).formula;
  let contendersAll = contenders;
  d.segundaVuelta = null;
  if (formula === 'majority_round2') {
    const sv = advSegundaVuelta(d, config, contenders, partyMeta);
    d.segundaVuelta = { fuente: sv.fuente, sinDatos: !!sv.sinDatos, primeraRonda: !!sv.primeraRonda,
      candidaturas: sv.contenders.map(c => ({ key: c.key, name: c.name, siglas: c.siglas, votes: c.votes })) };
    contendersAll = sv.contenders;
    formula = 'majority';
  }
  const bono = config.bono?.activa ? Math.max(0, parseInt(config.bono.escanos) || 0) : 0;
  const bonoExtra = bono > 0 && config.bono?.modo === 'extra';
  // En el modo «incluido» el bono sale de los escaños de la circunscripción,
  // así que no puede ser mayor que ellos: si lo fuera, el recorte de
  // `aRepartir` se comía el reparto y el bono se sumaba igual por encima.
  const bonoAplicado = bonoExtra ? bono : Math.min(bono, d.seats);
  const aRepartir = bonoExtra ? d.seats : Math.max(0, d.seats - bonoAplicado);

  // El último escaño y los cocientes se guardan en la circunscripción para las
  // ventanas de análisis.
  const seatOut = {};
  const conReales = _advRepartirConReales(d, contendersAll, aRepartir, {
    formula, bono: bonoAplicado, editedKeys, removedKeys,
    hayCoaliciones: !!(config.coaliciones && config.coaliciones.length)
  });
  d.repartoReal = conReales;
  const allocated = conReales
    ? contendersAll.map(p => ({ ...p, seats: d.realSeats.get(p.key) || 0 }))
    : (aRepartir > 0 && contendersAll.length
      ? allocateSeats(contendersAll, aRepartir, formula, seatOut)
      : contendersAll.map(p => ({ ...p, seats: 0 })));
  d.lastSeat = !conReales && aRepartir > 0 && seatOut.lastSeat ? { ...seatOut.lastSeat } : null;
  d.sorteo = !conReales && aRepartir > 0 ? seatOut.sorteo : null;
  d.analysis = {
    formula,
    fuente: conReales ? 'reales' : 'formula',
    toAllocate: aRepartir,
    quota: seatOut.quota ?? null,
    parties: contendersAll.map(c => ({
      key: c.key, name: c.name, siglas: c.siglas, votes: c.votes,
      seats: allocated.find(a => a.key === c.key)?.seats || 0
    }))
  };
  if (bonoAplicado > 0 && contendersAll.length) applyBonus(allocated, bonoAplicado);

  d.formulaUsada = d.segundaVuelta ? 'majority_round2' : formula;
  // Los que suma el bono por encima del tamaño de la circunscripción: en el
  // modo «incluido» salen de dentro, así que no agrandan nada.
  d.bonoSeats = bonoExtra && contendersAll.length ? bono : 0;

  const seatsByKey = new Map(allocated.map(p => [p.key, p.seats]));
  const validVotes = _advValidVotes(d, config);
  const blocked    = blockedBy.get(d.id);

  d.validVotes = validVotes;
  d.results = [...d.partyVotes.entries()]
    .filter(([k, v]) => v > 0 || editedKeys.has(k))
    .map(([k, v]) => ({
      key: k,
      name:   partyMeta.get(k)?.name || k,
      siglas: partyMeta.get(k)?.siglas || '',
      votes:  v,
      pct:    validVotes > 0 ? v / validVotes * 100 : 0,
      seats:  seatsByKey.get(k) || 0,
      realSeats: d.realSeats.get(k) || 0,
      blockedReason: blocked.get(k) || null
    }))
    .sort((a, b) => b.seats - a.seats || b.votes - a.votes);
  // Un ganador de segunda vuelta que no estaba en la primera (o cuyos votos
  // de primera eran 0) también tiene que aparecer.
  contendersAll.forEach(c => {
    const s = seatsByKey.get(c.key) || 0;
    if (s > 0 && !d.results.some(r => r.key === c.key)) {
      d.results.unshift({ key: c.key, name: c.name, siglas: c.siglas, votes: 0, pct: 0, seats: s,
        realSeats: d.realSeats.get(c.key) || 0, blockedReason: null });
    }
  });
  d.assignedSeats = d.results.reduce((s, p) => s + p.seats, 0);
}

/**
 * Calcula el reparto completo. Devuelve las circunscripciones con resultados,
 * el recuento nacional por partido y los avisos detectados.
 */
function advCalculate(data, config, edits, locks) {
  const districts = advBuildDistricts(data, config);
  // Los votos se sustituyen antes de calcular nada, para que barreras y
  // porcentajes partan ya de los valores editados.
  advApplyVoteEdits(districts, edits);
  // Partidos pequeños que cuentan dentro de uno mayor (modo electoral).
  if (config.absorciones && Object.keys(config.absorciones).length) advApplyAbsorciones(districts, config.absorciones);

  // Las coaliciones se funden después de las ediciones y antes de las barreras:
  // pasan la barrera con la suma de sus votos.
  const coals = advCoalActivas(config, data);
  const votosMiembros = coals.length ? advApplyCoalitions(districts, coals) : null;

  // Con el aspecto «escaños» bloqueado, la circunscripción conserva los que
  // tuviera: los puestos a mano si los hay, y si no los de la hoja.
  const lockedSeats = new Map();
  districts.forEach(d => {
    if (!advLockHas(locks, d.id, 'escanos')) return;
    const manual = edits?.[d.id]?.seats;
    lockedSeats.set(d.id, Math.max(0, manual != null ? manual : d.seatsBase));
  });

  const apport    = advApportionSeats(districts, config, lockedSeats);
  // Los escaños se sustituyen después del reparto: un valor puesto a mano
  // manda sobre los de la hoja y sobre el reparto automático.
  advApplySeatEdits(districts, edits);
  const { eligibility, blockedBy } = advComputeEligibility(districts, config, locks);

  const partyMeta = new Map(data.parties.map(p => [p.key, p]));
  coals.forEach(c => partyMeta.set(advCoalKey(c), { key: advCoalKey(c), name: c.name, siglas: c.siglas || c.name }));

  districts.forEach(d =>
    advAllocateDistrict(d, { config, edits, locks, partyMeta, eligibility, blockedBy }));

  // ── Circunscripciones adicionales, superpuestas a la base ──
  const extras = advActiveExtras(config).map(({ nivel, escanos }) => {
    const tier = advAggregateDistricts(districts, nivel, data);
    advApportionExtra(tier, parseInt(escanos) || 0, config.repartoBase);
    const elig = advComputeEligibility(tier, config, locks);
    tier.forEach(d => advAllocateDistrict(d, {
      config, edits: null, locks, partyMeta,
      eligibility: elig.eligibility, blockedBy: elig.blockedBy
    }));
    return { nivel, districts: tier };
  });
  const extraDistricts = extras.flatMap(e => e.districts);

  // ── Recuento nacional ──
  const totals = new Map();
  let totalValid = 0, totalBlanco = 0, totalNulos = 0, totalCenso = 0, totalVotantes = 0, totalSeats = 0;

  let baseSeats = 0;

  const sumarEscanos = (p, key) => {
    let t = totals.get(key);
    if (!t) {
      t = { key, name: p.name, siglas: p.siglas, votes: 0, seats: 0, realSeats: 0, districts: 0 };
      totals.set(key, t);
    }
    t.seats += p.seats;
    if (p.seats > 0) t.districts++;
    return t;
  };

  districts.forEach(d => {
    totalValid    += d.validVotes;
    totalBlanco   += d.votosBlanco;
    totalNulos    += d.votosNulos;
    totalCenso    += d.censoTotal;
    totalVotantes += d.votantesTotal;
    totalSeats    += d.seats + (d.bonoSeats || 0);
    baseSeats     += d.seats + (d.bonoSeats || 0);
    d.results.forEach(p => {
      const t = sumarEscanos(p, p.key);
      t.votes += p.votes;
      t.realSeats += p.realSeats;
    });
  });

  // Escaños reales dados sólo para todo el país (europeas por provincias).
  const realesPais = data.meta?.escanosReales;
  if (realesPais) totals.forEach(t => { t.realSeats = realesPais[t.key] || 0; });

  // Las adicionales sólo aportan escaños: sus votos son los mismos de la base
  // agregados, así que sumarlos otra vez contaría a todo el mundo dos veces.
  extraDistricts.forEach(d => {
    totalSeats += d.seats + (d.bonoSeats || 0);
    d.results.forEach(p => sumarEscanos(p, p.key));
  });

  let national = [...totals.values()].map(t => {
    const votePct = totalValid  > 0 ? t.votes / totalValid  * 100 : 0;
    const seatPct = totalSeats  > 0 ? t.seats / totalSeats  * 100 : 0;
    return { ...t, votePct, seatPct, diff: seatPct - votePct };
  }).sort((a, b) => b.seats - a.seats || b.votes - a.votes);

  // ── Avisos sobre la calidad de los datos de origen ──
  const warnings = [];
  if (apport.warning) warnings.push(apport.warning);
  const sinDatos2 = districts.filter(d => d.segundaVuelta?.sinDatos && d.segundaVuelta.fuente === 'simulada');
  if (sinDatos2.length) {
    warnings.push(
      `Sin votos de segunda vuelta en ${sinDatos2.length === districts.length ? 'ninguna circunscripción' : sinDatos2.map(d => d.name || d.id).join('; ')}: ` +
      'se ha simulado la segunda ronda con la regla de acceso y el reparto de votos elegidos.');
  }
  if (config.seatsMode === 'sheet') {
    const realTotal = data.rows.reduce((s, r) => s + r.parties.reduce((a, p) => a + p.realSeats, 0), 0);
    const baseTotal = data.rows.reduce((s, r) => s + r.seatsBase, 0);
    if (realTotal > 0 && realTotal !== baseTotal) {
      const bad = data.rows
        .filter(r => r.parties.reduce((a, p) => a + p.realSeats, 0) !== r.seatsBase)
        .map(r => `${r.provName} (hoja: ${r.seatsBase}, reales: ${r.parties.reduce((a, p) => a + p.realSeats, 0)})`);
      warnings.push(
        `La columna «Numero diputados por provincia» suma ${baseTotal}, pero los diputados registrados en la hoja suman ${realTotal}. ` +
        `Revisa: ${bad.join('; ')}.`
      );
    }
  }
  // Empates exactos en el último escaño: la norma pide sorteo y la calculadora no sortea.
  const empates = districts.filter(d => d.sorteo && d.sorteo.length)
    .map(d => `${d.name || d.id} (${d.sorteo.join(' y ')})`);
  if (empates.length) {
    warnings.push(
      'Empate exacto (mismo cociente y mismos votos) en el último escaño de: ' + empates.join('; ') +
      '. Se asigna al primero de la lista; en la realidad se decidiría por sorteo.'
    );
  }
  const gallagherBefore = advGallagherIndex(national);
  let compensation = null;
  if (advCompActive(config.comp)) {
    const comp = advApplyCompensation(national, config.comp, totalValid);
    national = comp.national;
    totalSeats = comp.totalSeats;
    compensation = comp.info;
    compensation.warnings.forEach(w => warnings.push(w));
  }
  const disproportion = advGallagherIndex(national);

  // Reparto interno de cada coalición y comparación «juntos o separados».
  let coaliciones = [];
  if (coals.length) {
    const sep = advCalculate(data, { ...config, coaliciones: [] }, edits, locks);
    const sepSeats = new Map(sep.national.map(p => [p.key, p.seats]));
    coaliciones = coals.map(c => {
      const row = national.find(p => p.key === advCoalKey(c));
      const total = row ? row.seats : 0;
      const miembros = c.members.map(k => ({
        key: k, name: partyMeta.get(k)?.name || k, siglas: partyMeta.get(k)?.siglas || '',
        votes: votosMiembros.get(k) || 0, separados: sepSeats.get(k) || 0
      }));
      const internos = coalicionRepartoInterno(miembros, total, config.coalMetodo);
      miembros.forEach((m, i) => { m.internos = internos[i]; });
      return { key: advCoalKey(c), name: c.name, votes: row ? row.votes : 0, juntos: total,
        separados: miembros.reduce((s, m) => s + m.separados, 0), miembros };
    });
  }

  return {
    districts, extras, national, warnings, config, compensation, coaliciones,
    summary: {
      totalSeats, baseSeats, totalValid, totalBlanco, totalNulos, totalCenso, totalVotantes,
      participacion: totalCenso > 0 ? totalVotantes / totalCenso * 100 : 0,
      numDistricts: districts.length + extraDistricts.length,
      malaponderacion: prorrateoMalaponderacion(
        districts.map(d => (config.repartoBase === 'censo' ? d.censoTotal : d.poblacion) || 0),
        districts.map(d => d.seats)),
      gallagher: disproportion,
      gallagherBefore
    }
  };
}

/** Índice de desproporcionalidad de Gallagher (mínimos cuadrados). */
function advGallagherIndex(national) {
  const sum = national.reduce((s, p) => s + Math.pow(p.seatPct - p.votePct, 2), 0);
  return Math.sqrt(sum / 2);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { advDefaultConfig, advBuildDistricts, advApportionSeats, advComputeEligibility, advCalculate, advGallagherIndex };
}
