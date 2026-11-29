/**
 * tabs/avanzada.js
 * Marcado de la pestaña «Calculadora avanzada».
 *
 * Va envuelto en una plantilla de texto en vez de en un .html suelto
 * para que la página siga funcionando al abrirla directamente desde el
 * disco: el navegador bloquea la carga de archivos locales con fetch,
 * pero no la de <script>.
 */

registerTab('advanced', 'tab-content', String.raw`
    <div class="adv-workspace" data-mode="simple">

      <div class="adv-head">
        <div>
          <h2 class="adv-title">Calculadora Avanzada</h2>
          <div class="adv-subtitle" id="adv-subtitle">Cargando datos electorales…</div>
        </div>
        <div class="adv-head-tools">
          <button type="button" class="adv-compare-btn" id="adv-share-btn"
                  title="Copiar un enlace que abre esta misma configuración">🔗 Compartir</button>
          <button type="button" class="adv-compare-btn" id="adv-compare-btn"
                  title="Comparar dos configuraciones independientes, lado a lado">⚖ Comparar</button>
          <div class="adv-mode" role="group" aria-label="Modo de la calculadora">
            <button type="button" class="adv-mode-btn" data-mode="simple">Sencillo</button>
            <button type="button" class="adv-mode-btn" data-mode="advanced">Avanzado</button>
            <button type="button" class="adv-mode-btn" data-mode="electoral" title="Para la noche electoral: meter porcentajes provincia a provincia">Electoral</button>
          </div>
        </div>
      </div>

      <!-- ══ CONFIGURACIÓN (a todo el ancho): pestañas en modo avanzado,
           una sola tarjeta con lo básico en modo sencillo ══ -->
      <aside class="adv-config" id="adv-config" aria-label="Configuración">
        <div class="param-card">
          <div class="param-card-header">
            Configuración
            <button type="button" class="adv-cfg-cerrar" id="adv-cfg-cerrar" aria-label="Cerrar la configuración">✕</button>
          </div>
          <div class="param-body adv-cfg-body">
            <div class="adv-tabs" id="adv-tabs" role="tablist" aria-label="Secciones de la configuración"></div>

            <section class="adv-cfg" data-section="eleccion">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Elección</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-eleccion">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field">
                  <label for="adv-election">Ámbito</label>
                  <div class="adv-select-wrap"><select id="adv-election"></select></div>
                  <small>Cada país tiene su propia hoja de datos.</small>
                </div>
                <div class="adv-field" id="adv-year-field">
                  <label for="adv-year">Convocatoria</label>
                  <div class="adv-select-wrap"><select id="adv-year"></select></div>
                  <small id="adv-year-hint">Si hay más de una convocatoria, elige cuál calcular.</small>
                </div>
              </div>
            </section>

            <section class="adv-cfg" data-section="reparto">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Circunscripción y fórmula</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-reparto">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field">
                  <label for="adv-level">Circunscripción</label>
                  <div class="adv-select-wrap">
                    <select id="adv-level">
                      <option value="provincia">Provincial</option>
                      <option value="ccaa">Autonómica (CCAA)</option>
                      <option value="nacional">Estatal (única)</option>
                    </select>
                  </div>
                  <small>Agrupa los votos de las provincias en el nivel elegido.</small>
                </div>
                <div class="adv-field">
                  <label for="adv-formula">Fórmula de reparto</label>
                  <div class="adv-select-wrap"><select id="adv-formula"></select></div>
                </div>

                <!-- Sólo con la fórmula «Mayoritario (segunda vuelta)». -->
                <div class="adv-fieldset" id="adv-sv-fs" style="display:none">
                  <div class="adv-field">
                    <label for="adv-sv-modo">Votos de la segunda vuelta</label>
                    <div class="adv-select-wrap">
                      <select id="adv-sv-modo">
                        <option value="datos">Los de la hoja (si faltan, se simulan)</option>
                        <option value="simulada">Simular siempre</option>
                      </select>
                    </div>
                  </div>
                  <div class="adv-field">
                    <label for="adv-sv-regla">Quién pasa a la segunda vuelta</label>
                    <div class="adv-select-wrap"><select id="adv-sv-regla"></select></div>
                  </div>
                  <div class="adv-field">
                    <label for="adv-sv-transfer">Votos de los eliminados</label>
                    <div class="adv-select-wrap">
                      <select id="adv-sv-transfer">
                        <option value="proporcional">Se reparten como la primera vuelta</option>
                        <option value="ninguna">Se pierden (abstención)</option>
                      </select>
                    </div>
                  </div>
                  <small>La simulación se hace en cada circunscripción y el ganador se lleva todos sus escaños.</small>
                </div>

                <div class="adv-fieldset adv-only" id="adv-coal-fs" data-mas>
                  <div class="adv-field">
                    <label>Coaliciones</label>
                    <small>Los partidos de una coalición suman votos, pasan juntos la barrera y se reparten después los escaños.</small>
                  </div>
                  <div id="adv-coal-list"></div>
                  <button type="button" class="adv-mini-btn" id="adv-coal-add">+ Añadir coalición</button>
                  <div class="adv-field" id="adv-coal-metodo-field" style="display:none">
                    <label for="adv-coal-metodo">Reparto entre los miembros</label>
                    <div class="adv-select-wrap"><select id="adv-coal-metodo"></select></div>
                  </div>
                </div>

                <!-- Niveles superpuestos a la circunscripción base. Los
                     escaños de cada uno se ponen en la sección «Escaños». -->
                <div class="adv-fieldset adv-only" id="adv-extra-fs" data-mas>
                  <label class="adv-check" id="adv-extra-ccaa-row">
                    <input type="checkbox" id="adv-extra-ccaa"> Añadir circunscripción autonómica
                  </label>
                  <label class="adv-check" id="adv-extra-nacional-row">
                    <input type="checkbox" id="adv-extra-nacional"> Añadir circunscripción estatal
                  </label>
                  <small id="adv-extra-hint"></small>
                </div>
                <div class="adv-exc adv-only" data-mas data-exc-section="reparto">
                  <button type="button" class="adv-exc-btn">
                    <span class="adv-exc-check" aria-hidden="true"></span>
                    <span class="adv-exc-label">Excepciones: <b class="adv-exc-count">ninguna</b></span>
                  </button>
                  <small>Las circunscripciones marcadas quedan fuera de este cambio de fórmula.</small>
                </div>
              </div>
            </section>

            <section class="adv-cfg" data-section="barreras">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Barreras electorales</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-barreras">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field" id="adv-b-preset-field">
                  <label for="adv-b-preset">Ajuste rápido</label>
                  <div class="adv-select-wrap">
                    <select id="adv-b-preset" aria-label="Aplicar un ajuste rápido de barreras">
                      <option value="">Elegir un sistema de barreras…</option>
                      <option value="ninguna">Sin barrera</option>
                      <option value="3circ">3 % en la circunscripción (España)</option>
                      <option value="5nac">5 % nacional</option>
                      <option value="4nac">4 % nacional (Suecia, Noruega)</option>
                      <option value="3nac">3 % nacional (Israel, 3,25 %)</option>
                      <option value="alemania">5 % nacional o 3 circunscripciones ganadas (Alemania)</option>
                      <option value="2nac">2 % nacional (Dinamarca)</option>
                      <option value="1nac">1 % nacional (Países Bajos: cuota natural)</option>
                    </select>
                  </div>
                </div>
                <div class="adv-fieldset" id="adv-b1-fs">
                  <label class="adv-check"><input type="checkbox" id="adv-b1-on"> Barrera electoral</label>
                  <div class="adv-row">
                    <div class="adv-select-wrap">
                      <select id="adv-b1-level" aria-label="Ámbito de la barrera">
                        <option value="circunscripcion">Circunscripción</option>
                        <option value="ccaa">Comunidad</option>
                        <option value="nacional">Nacional</option>
                      </select>
                    </div>
                    <input type="number" id="adv-b1-val" aria-label="Valor de la barrera (%)" min="0" max="100" step="0.1" value="3">
                  </div>
                  <div class="adv-row adv-bx-sub adv-only" title="Si el partido es el más votado en tantas circunscripciones, se salta esta barrera (0 = no hay exención)">
                    <label for="adv-b1-exen" class="adv-sublabel">…o ganar circunscripciones</label>
                    <input type="number" id="adv-b1-exen" min="0" max="500" step="1" value="0">
                  </div>
                  <small id="adv-b1-hint" style="display:none"></small>
                </div>

                <div class="adv-fieldset adv-only" id="adv-b2-fs" data-mas>
                  <label class="adv-check"><input type="checkbox" id="adv-b2-on"> Segunda barrera</label>
                  <div class="adv-row">
                    <div class="adv-select-wrap">
                      <select id="adv-b2-level">
                        <option value="circunscripcion">Circunscripción</option>
                        <option value="ccaa">Comunidad</option>
                        <option value="nacional">Nacional</option>
                      </select>
                    </div>
                    <input type="number" id="adv-b2-val" min="0" max="100" step="0.1" value="3">
                  </div>
                  <div class="adv-row adv-bx-sub" title="Si el partido es el más votado en tantas circunscripciones, se salta esta barrera (0 = no hay exención)">
                    <label for="adv-b2-exen" class="adv-sublabel">…o ganar circunscripciones</label>
                    <input type="number" id="adv-b2-exen" min="0" max="500" step="1" value="0">
                  </div>
                  <small id="adv-b2-hint" style="display:none"></small>
                </div>

                <div class="adv-only" id="adv-bx-wrap" data-mas>
                  <div id="adv-bx-list"></div>
                  <button type="button" class="adv-mini-btn" id="adv-bx-add">+ Añadir barrera</button>
                  <small>Todas las barreras activas se aplican a la vez. La exención cuenta las circunscripciones base en que el partido es el primero.</small>
                </div>

                <label class="adv-check adv-only" data-mas><input type="checkbox" id="adv-blanco" checked> Contar votos en blanco en la barrera</label>
                <div class="adv-exc adv-only" data-mas data-exc-section="barreras">
                  <button type="button" class="adv-exc-btn">
                    <span class="adv-exc-check" aria-hidden="true"></span>
                    <span class="adv-exc-label">Excepciones: <b class="adv-exc-count">ninguna</b></span>
                  </button>
                  <small>Las circunscripciones marcadas quedan fuera de estas barreras.</small>
                </div>
              </div>
            </section>

            <section class="adv-cfg" data-section="escanos">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Escaños</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-escanos">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field">
                  <label for="adv-seats-mode">Origen del total</label>
                  <div class="adv-select-wrap">
                    <select id="adv-seats-mode">
                      <option value="sheet">Los originales</option>
                      <option value="custom">Total personalizado</option>
                    </select>
                  </div>
                </div>
                <div id="adv-custom-seats" class="adv-custom-seats" style="display:none">
                  <div class="adv-field">
                    <label for="adv-total-seats">Total de escaños</label>
                    <input type="number" id="adv-total-seats" min="1" max="2000" value="350">
                  </div>
                  <div class="adv-field adv-only">
                    <label for="adv-min-seats">Mínimo por circunscripción</label>
                    <input type="number" id="adv-min-seats" min="0" max="20" value="2">
                  </div>
                  <div class="adv-field adv-only">
                    <label for="adv-reparto-base">Repartir el resto según</label>
                    <div class="adv-select-wrap">
                      <select id="adv-reparto-base">
                        <option value="poblacion">Población</option>
                        <option value="censo">Censo electoral</option>
                      </select>
                    </div>
                    <small>Mínimo fijo por circunscripción y resto por el método elegido (Hare es el de la LOREG).</small>
                  </div>
                  <div class="adv-field adv-only">
                    <label for="adv-prorrateo">Método de prorrateo</label>
                    <div class="adv-select-wrap">
                      <select id="adv-prorrateo"></select>
                    </div>
                  </div>
                </div>

                <!-- Escaños de las circunscripciones que se hayan añadido en
                     «Circunscripción y fórmula». -->
                <div class="adv-field adv-only" id="adv-extra-ccaa-seats-field" style="display:none">
                  <label for="adv-extra-ccaa-seats">Escaños de la circunscripción autonómica</label>
                  <input type="number" id="adv-extra-ccaa-seats" min="0" max="2000" value="0">
                  <small>Se reparten entre las comunidades por población o censo y se suman a los de la base.</small>
                </div>
                <div class="adv-field adv-only" id="adv-extra-nacional-seats-field" style="display:none">
                  <label for="adv-extra-nacional-seats">Escaños de la circunscripción estatal</label>
                  <input type="number" id="adv-extra-nacional-seats" min="0" max="2000" value="0">
                  <small>Se reparten en una única circunscripción de todo el país y se suman a los de la base.</small>
                </div>

                <div class="adv-fieldset adv-only" id="adv-bono-fs" data-mas>
                  <label class="adv-check"><input type="checkbox" id="adv-bono-on"> Bono de mayoría</label>
                  <div class="adv-row">
                    <div class="adv-select-wrap">
                      <select id="adv-bono-modo">
                        <option value="incluido">Incluido</option>
                        <option value="extra">Extra</option>
                      </select>
                    </div>
                    <input type="number" id="adv-bono-seats" min="0" max="500" value="0">
                  </div>
                  <small id="adv-bono-hint" style="display:none"></small>
                </div>

                <div class="adv-exc adv-only" data-mas data-exc-section="escanos">
                  <button type="button" class="adv-exc-btn">
                    <span class="adv-exc-check" aria-hidden="true"></span>
                    <span class="adv-exc-label">Excepciones: <b class="adv-exc-count">ninguna</b></span>
                  </button>
                  <small>Las circunscripciones marcadas quedan fuera de este reparto.</small>
                </div>
              </div>
            </section>

            <section class="adv-cfg" data-section="comp">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Compensación</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-comp">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field">
                  <label for="adv-comp-modo">Escaños compensatorios</label>
                  <div class="adv-select-wrap">
                    <select id="adv-comp-modo">
                      <option value="ninguna">Ninguno</option>
                      <option value="bolsa">Bolsa fija (nórdico)</option>
                      <option value="ampliacion">Ampliación (alemán)</option>
                    </select>
                  </div>
                  <small id="adv-comp-hint">Corrige la desproporción del reparto por circunscripciones con escaños añadidos a nivel nacional. En el modo sencillo usa la fórmula y la barrera del reparto; la bolsa nórdica se propone como el 10 % del total.</small>
                </div>
                <div class="adv-field adv-only" id="adv-comp-formula-field">
                  <label for="adv-comp-formula">Fórmula de la compensación</label>
                  <div class="adv-select-wrap">
                    <select id="adv-comp-formula">
                      <option value="dhondt">D'Hondt</option>
                      <option value="saintlague">Sainte-Laguë</option>
                      <option value="saintlague_m">Sainte-Laguë modificada</option>
                      <option value="hare">Hare (restos mayores)</option>
                      <option value="droop">Droop</option>
                      <option value="hb">Hagenbach-Bischoff</option>
                      <option value="imperiali">Imperiali</option>
                    </select>
                  </div>
                </div>
                <div class="adv-field adv-only" id="adv-comp-barrera-field">
                  <label for="adv-comp-barrera">Barrera de acceso (% nacional)</label>
                  <input type="number" id="adv-comp-barrera" min="0" max="100" step="0.1" value="0">
                  <small>Las candidaturas por debajo conservan sus escaños directos, pero no reciben compensación.</small>
                </div>
                <div class="adv-field" id="adv-comp-bolsa-field">
                  <label for="adv-comp-bolsa">Escaños de la bolsa</label>
                  <input type="number" id="adv-comp-bolsa" min="0" max="500" value="0">
                  <small>Se suman a los escaños directos (para reducir la base, usa «Total personalizado» en Escaños).</small>
                </div>
                <div class="adv-field adv-only" id="adv-comp-tope-field">
                  <label for="adv-comp-tope">Tamaño máximo del parlamento</label>
                  <input type="number" id="adv-comp-tope" min="0" max="5000" value="0">
                  <small>0 = sin límite. Si se alcanza, la compensación queda incompleta.</small>
                </div>
              </div>
            </section>

            <section class="adv-cfg" data-section="oscilacion" id="adv-osc-sec">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Oscilación</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-oscilacion">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <div class="adv-field">
                  <label>Subir o bajar candidaturas, en puntos</label>
                  <small>El cambio se aplica por igual en todas las circunscripciones, como se leen las encuestas. Lo que una candidatura gana o pierde lo absorben las demás, así que los votos válidos no cambian.</small>
                </div>
                <div id="adv-osc-lista" class="adv-osc-lista"></div>
                <p class="adv-osc-suma" id="adv-osc-suma"></p>
                <button type="button" class="adv-mini-btn" id="adv-osc-reset" hidden>Dejarlo todo a cero</button>
              </div>
            </section>

            <section class="adv-cfg adv-only" data-section="datos">
              <header class="adv-cfg-head">
                <button type="button" class="adv-cfg-toggle">
                  <span class="adv-cfg-titleline"><span class="adv-cfg-caret">▸</span><span class="adv-cfg-name">Datos</span></span>
                  <span class="adv-cfg-summary" id="adv-sum-datos">—</span>
                </button>
              </header>
              <div class="adv-cfg-content">
                <button type="button" class="adv-edit-btn" id="adv-edit-toggle">
                  <span class="adv-edit-icon">✎</span> Editar datos
                </button>
                <small>Cambia los votos de cada candidatura y los escaños de cada circunscripción. Los cambios son sólo de esta sesión y se pueden deshacer.</small>
                <button type="button" class="adv-mini-btn" id="adv-edit-reset" hidden>Restaurar originales</button>
                <button type="button" class="adv-edit-btn adv-pct-toggle" id="adv-pct-toggle">% Escenario por porcentajes</button>
                <small>Vacía los votos y te deja escribir el % de cada candidatura en cada circunscripción, como los da la tele. Cada % es sobre el total de votos válidos (el de la elección cargada, editable): lo que falte hasta 100 no reparte. No toca los datos originales ni la calculadora principal.</small>
                <div class="adv-exc adv-only" data-mas data-exc-section="datos">
                  <button type="button" class="adv-exc-btn">
                    <span class="adv-exc-check" aria-hidden="true"></span>
                    <span class="adv-exc-label">Excepciones: <b class="adv-exc-count">ninguna</b></span>
                  </button>
                  <small>Las circunscripciones marcadas quedan fuera de la edición de datos.</small>
                </div>
                <div class="adv-divider"></div>
                <button type="button" class="adv-mini-btn" id="adv-meta-btn">Ver metadatos</button>
              </div>
            </section>

            <div class="adv-row adv-cfg-actions">
              <button type="button" class="adv-mini-btn" id="adv-reset">Valores originales</button>
              <button type="button" class="adv-mini-btn" id="adv-reload">Recargar datos</button>
            </div>

          </div>
        </div>
      </aside>

      <!-- ══ RESULTADOS ══ -->
      <!-- Por debajo de 1100 px la configuración es un panel lateral que se
           abre desde esta barra; los resultados quedan siempre delante. -->
      <div class="adv-cfg-velo" id="adv-cfg-velo" hidden></div>

      <main class="adv-main">

        <div class="adv-cfg-barra">
          <span class="adv-cfg-barra-txt" id="adv-cfg-barra-txt">—</span>
          <button type="button" class="adv-cfg-abrir" id="adv-cfg-abrir" aria-controls="adv-config" aria-expanded="false">⚙ Configurar</button>
        </div>

        <div class="adv-editbar" id="adv-editbar" hidden>
          <span class="adv-edit-icon">✎</span>
          <span class="adv-edit-note" id="adv-edit-note"></span>
          <span class="adv-edit-badge" id="adv-edit-badge" hidden>0 cambios</span>
          <button type="button" class="adv-mini-btn adv-pct-toggle" id="adv-pct-toggle-bar">% Escenario por porcentajes</button>
        </div>

        <div id="elec-panel" class="elec-panel"></div>

        <div id="adv-status"></div>
        <div id="adv-summary"></div>
        <div id="adv-results"></div>

      </main>



    </div>
`);

/* Ventana de metadatos: lo que se ha leído de la hoja y cómo se ha
   interpretado. Vive fuera de la pestaña para poder mostrarse por encima. */
registerTab('advmeta', 'adv-meta-overlay', String.raw`
  <div class="adv-meta-dialog" role="dialog" aria-label="Metadatos de la hoja">
    <div class="adv-meta-head">
      <span>Metadatos de la hoja</span>
      <button type="button" class="adv-meta-close" id="adv-meta-close" title="Cerrar">✕</button>
    </div>
    <div class="adv-meta-body" id="adv-meta-body"></div>
  </div>
`);
