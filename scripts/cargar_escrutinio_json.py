#!/usr/bin/env python3
"""Mete en el Excel un escrutinio guardado desde el modo electoral (archivo .json).

    python3 scripts/cargar_escrutinio_json.py escrutinio.json --fecha 2026-11-29 \
        --id ES-Congreso-2026-11-29-provisional

El escrutinio entra como una elección más de su pestaña (Elecciones,
Circunscripciones, la pestaña de resultados y los partidos que falten). Si el
ID ya existe, sustituye sus filas. Después hay que pasar
`python3 scripts/convertir_datos.py` para regenerar `datos/generado/`.
"""
import argparse, datetime, json, os, sys
import openpyxl
sys.path.insert(0, os.path.dirname(__file__))
from esquema_datos import FORMULAS  # noqa: E402

XLSX = os.path.join(os.path.dirname(__file__), '..', 'datos', 'Datos_electorales.xlsx')
CIRC = [('Código', 'codigo'), ('Circunscripción', 'nombre'), ('Código región', 'codigoRegion'), ('Región', 'region'),
        ('Escaños', 'escanos'), ('Mínimo', 'minimo'), ('Población', 'poblacion'), ('Mesas', 'mesas'),
        ('Censo sin CERA', 'censoSinCera'), ('Censo CERA', 'censoCera'), ('Censo total', 'censoTotal'),
        ('Votantes CER', 'votantesCer'), ('Votantes CERA', 'votantesCera'), ('Votantes total', 'votantesTotal'),
        ('Votos válidos', 'votosValidos'), ('Votos a candidaturas', 'votosCandidaturas'),
        ('Votos en blanco', 'votosBlanco'), ('Votos nulos', 'votosNulos'),
        ('Fórmula (excepción)', 'formula'), ('Barrera % (excepción)', 'barrera')]


def cabecera(ws):
    return {c.value: i for i, c in enumerate(ws[1])}


def quitar(ws, col, eid):
    for r in range(ws.max_row, 1, -1):
        if ws.cell(r, col).value == eid:
            ws.delete_rows(r)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('json')
    ap.add_argument('--id', required=True)
    ap.add_argument('--fecha', required=True, help='fecha de la elección (AAAA-MM-DD)')
    ap.add_argument('--tipo')
    a = ap.parse_args()
    d = json.load(open(a.json, encoding='utf-8'))
    eid = a.id
    fecha = datetime.datetime.strptime(a.fecha, '%Y-%m-%d')
    wb = openpyxl.load_workbook(XLSX)
    hoja = d['pestana']

    ws = wb['Elecciones']; h = cabecera(ws)
    quitar(ws, 1, eid)
    fila = [None] * len(h)
    bar = (d.get('barreras') or [])[:2]
    vals = {'ID': eid, 'Pestaña': hoja, 'País': d['pais'], 'Clase': d['clase'],
            'Tipo': a.tipo or d['tipo'], 'Fecha': fecha, 'Magnitud': d.get('magnitud'),
            'Circunscripción base': d.get('circBase'), 'Prorrateo': d.get('prorrateo'),
            'Mínimo por circunscripción': d.get('minimo'), 'Forma de voto': d.get('formaVoto') or None,
            'Fórmula': next((n for n, i in FORMULAS if i == d.get('formula')), d.get('formula')), 'Fuente': d.get('fuente'), 'Notas': d.get('notas')}
    for k, b in enumerate(bar, 1):
        vals[f'Barrera {k} ámbito'] = b['ambito']; vals[f'Barrera {k} %'] = b['porcentaje']
    for k, v in vals.items():
        fila[h[k]] = v
    ws.append(fila)

    ws = wb['Circunscripciones']; h = cabecera(ws)
    quitar(ws, 1, eid)
    for c in d['circunscripciones']:
        f = [None] * len(h); f[h['Elección']] = eid
        for col, k in CIRC:
            v = c.get(k)
            f[h[col]] = int(v) if k == 'codigo' and str(v).isdigit() else v
        ws.append(f)

    ws = wb[hoja]; h = cabecera(ws)
    quitar(ws, 1, eid)
    for cod, vuelta, siglas, nombre, votos, esc in d['resultados']:
        c = next(x for x in d['circunscripciones'] if str(x['codigo']) == str(cod))
        f = [None] * len(h)
        f[h['Elección']] = eid; f[h['Código circunscripción']] = int(cod) if str(cod).isdigit() else cod
        f[h['Circunscripción']] = c['nombre']; f[h['Vuelta']] = vuelta; f[h['Siglas']] = siglas
        f[h['Partido']] = nombre; f[h['Votos']] = votos; f[h['Escaños reales']] = esc
        ws.append(f)

    ws = wb['Partidos']; h = cabecera(ws)
    hay = {(r[0], r[3]) for r in ws.iter_rows(min_row=2, values_only=True)}
    nuevos = 0
    for s, p in d['partidos'].items():
        if (s, d['pais']) not in hay and not any(k[0] == s for k in hay):
            f = [None] * len(h)
            f[h['Siglas']] = s; f[h['Nombre']] = p['nombre']; f[h['Color']] = p['color']; f[h['País']] = d['pais']
            ws.append(f); nuevos += 1
    wb.save(XLSX)
    print(f'{eid}: {len(d["circunscripciones"])} circunscripciones, {len(d["resultados"])} filas de resultados, {nuevos} partidos nuevos')


if __name__ == '__main__':
    sys.exit(main())
