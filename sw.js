// Versión de la caché: súbela cuando cambie algo que deba reemplazarse sí o sí.
// No hace falta tocar los ?v= de los scripts: el servidor de red va primero y la
// caché se busca sin parámetros, así que una URL con o sin ?v= es el mismo archivo.
const CACHE = 'calculadora-electoral-v29';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './datos/generado/indice.js',
  './datos/generado/mapa/geometria.js',
  './css/advanced.css',
  './css/electoral.css',
  './css/basica.css',
  './css/tema-oscuro.css',
  './css/components.css',
  './css/impresion.css',
  './css/sistemas.css',
  './css/header-tabs.css',
  './css/layout.css',
  './css/mapa.css',
  './css/otros-drag-responsive.css',
  './css/variables.css',
  './js/accesibilidad.js',
  './js/carga-diferida.js',
  './js/advanced-calc.js',
  './js/prorrateo.js',
  './js/comparar-calc.js',
  './js/advanced-compare.js',
  './js/advanced-exportar.js',
  './js/avanzada-oscilacion.js',
  './js/basica-ui.js',
  './js/basica-exportar.js',
  './js/escenarios.js',
  './js/sistemas-ui.js',
  './js/carga-avanzada.js',
  './js/advanced-compensation.js',
  './js/advanced-data.js',
  './js/advanced-popups.js',
  './js/advanced-territorial.js',
  './js/advanced-ui.js',
  './js/advanced-electoral.js',
  './js/advanced-oficial.js',
  './js/algorithms.js',
  './js/autosave.js',
  './js/calculator.js',
  './js/constants.js',
  './js/groupings.js',
  './js/experimental.js',
  './js/algorithms-mixtos.js',
  './js/algorithms-preferencial.js',
  './js/coaliciones.js',
  './js/coaliciones-ui.js',
  './js/indices.js',
  './js/menus.js',
  './js/segunda-vuelta.js',
  './js/segunda-vuelta-ui.js',
  './js/helpers.js',
  './js/hemicycle.js',
  './js/mapa.js',
  './js/mapa-cartograma.js',
  './js/mapa-datos.js',
  './js/mapa-exportar.js',
  './js/mapa-compara.js',
  './js/mapa-modos.js',
  './js/mapa-popup.js',
  './js/mapa-puntos.js',
  './js/mapa-senado.js',
  './js/mapa-simulacion.js',
  './js/mapa-comparador.js',
  './js/mapa-ui.js',
  './js/mapa-zoom.js',
  './js/pactometer.js',
  './js/pactometro-fuentes.js',
  './js/rows.js',
  './js/session.js',
  './js/tabs.js',
  './js/totals.js',
  './js/ui.js',
  './tabs/avanzada.js',
  './tabs/calculadora.js',
  './tabs/mapa.js',
  './tabs/pactometro.js',
  './tabs/sistemas.js',
  './tabs/teoria.js',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

// El índice de datos se lee aquí para precachear la elección más reciente de
// cada ámbito: así la avanzada funciona sin red desde el primer arranque.
// importScripts también hace que, al cambiar el índice, el navegador renueve este SW.
let DATOS_RECIENTES = [];
try {
  self.window = self;
  importScripts('./datos/generado/indice.js');
  DATOS_RECIENTES = (self.CE_DATOS_INDICE?.ambitos || [])
    .map(a => [...(a.elecciones || [])].sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)))[0])
    .filter(Boolean)
    .map(e => `./datos/generado/elecciones/${encodeURIComponent(e.archivo)}.js`);
} catch (err) { /* sin índice: sólo se precachean los archivos de la aplicación */ }

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(async c => {
      await c.addAll(ASSETS);
      // Los datos son opcionales: si alguno falla, la instalación sigue adelante.
      await Promise.allSettled(DATOS_RECIENTES.map(u => c.add(u)));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/**
 * Los archivos propios de la aplicación (css/, js/, tabs/, icons/) se
 * reemplazan todos a la vez al subir CACHE, así que no hace falta preguntar a
 * la red por ellos: se sirven de la caché y se renuevan por detrás. Antes todo
 * iba a la red primero, y con la caché llena pero la conexión lenta la página
 * instalada arrancaba tan despacio como la web, que es lo contrario de para lo
 * que se instala.
 *
 * La página y los datos siguen yendo a la red primero: el índice y las
 * elecciones cambian sin que cambie el código.
 */
function esArchivoDeLaApp(url) {
  if (url.origin !== self.location.origin) return false;
  return /\/(css|js|tabs|icons)\/[^/]+$/.test(url.pathname) ||
         url.pathname.endsWith('/manifest.webmanifest');
}

/** Caché primero, y se renueva por detrás para la próxima visita. */
function cacheFirst(request) {
  return caches.match(request, { ignoreSearch: true }).then(guardado => {
    const red = fetch(request).then(res => {
      if (res.ok) caches.open(CACHE).then(c => c.put(request, res.clone()));
      return res;
    }).catch(() => guardado);
    return guardado || red;
  });
}

/** Red primero con respaldo en caché (incluye fuentes de Google ya visitadas). */
function networkFirst(request) {
  return fetch(request)
    .then(res => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(request, copy));
      }
      return res;
    })
    .catch(() => caches.match(request, { ignoreSearch: true })
      .then(r => r || caches.match('./index.html')));
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  let url;
  try { url = new URL(e.request.url); } catch (err) { return; }
  e.respondWith(esArchivoDeLaApp(url) ? cacheFirst(e.request) : networkFirst(e.request));
});
