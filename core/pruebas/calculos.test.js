// Pruebas del core: cálculos, puntosHistorial y validar. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const FICTICIO = JSON.parse(readFileSync(new URL('./estado-ficticio.json', import.meta.url), 'utf8'));
const base = () => C.migrar(FICTICIO, new Date('2026-12-09T15:00:00Z'));
const cerca = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('totales del portafolio y patrimonio', () => {
  const s = base();
  cerca(C.totalInstrumentos(s), 3605000);
  cerca(C.totalPlataforma(s, 'trii'), 3195000);
  cerca(C.totalPlataforma(s, 'bc'), 410000);
  cerca(C.totalPlataforma(s, 'nu'), 0);
  cerca(C.patrimonioLiquido(s), 3605000 + 1100000);
  cerca(C.prestamoCapital(s), 1200000);
  cerca(C.patrimonioTotal(s), 3605000 + 1100000 + 1200000);
  cerca(C.reservadoTotal(s), 0);
});

test('lo reservado para el préstamo no cuenta como invertido hasta entregarlo', () => {
  const s = base();
  s.prestamo.entregado = false;
  s.instrumentos.find(i => i.id === 'fondo_c').reservaPrestamo = true;
  cerca(C.reservadoTotal(s), 410000);
  cerca(C.totalInstrumentos(s), 3605000 - 410000);
  cerca(C.patrimonioLiquido(s), 3605000 + 1100000);   // el líquido sí lo incluye
  s.prestamo.entregado = true;
  cerca(C.reservadoTotal(s), 0);
});

test('plataformaDe da ids fijos', () => {
  assert.equal(C.plataformaDe({plataforma: 'Trii · largo plazo'}), 'trii');
  assert.equal(C.plataformaDe({plataforma: 'Bancolombia · fondo'}), 'bc');
  assert.equal(C.plataformaDe({plataforma: 'Nu'}), 'nu');
  assert.equal(C.plataformaDe({plataforma: 'Tránsito'}), 'nu');   // igual que la app de hoy
});

test('activos, cerrados, historial vigente y ganancia', () => {
  const s = base();
  assert.deepEqual(C.instrumentosActivos(s).map(i => i.id), ['acciones_b', 'fondo_dinamico', 'fondo_a', 'trii_efectivo', 'fondo_c']);
  assert.deepEqual(C.instrumentosCerrados(s).map(i => i.id), ['cerrado_a', 'cerrado_b']);
  const i = {hist: [{fecha: '2026-01-01', valor: 1}, {fecha: '2026-02-01', valor: 2, anulado: true}]};
  assert.equal(C.histVigente(i).length, 1);
  assert.equal(C.ultimoHist(i).valor, 1);
  assert.equal(C.ultimoHist({}), undefined);
  assert.deepEqual(C.gananciaDe(s.instrumentos.find(x => x.id === 'acciones_b')), {v: 21000, pct: 2.12, fuente: 'plataforma'});
  const g = C.gananciaDe(s.instrumentos.find(x => x.id === 'cerrado_a'));   // solo el % de la última foto
  cerca(g.v, 51000 - 51000 / 0.9); assert.equal(g.pct, -10);
  assert.equal(C.gananciaDe(s.instrumentos.find(x => x.id === 'trii_efectivo')), null);
});

test('los cálculos no cambian el estado y dan lo mismo dos veces', () => {
  const s = base(), antes = JSON.stringify(s);
  const todo = () => [C.totalInstrumentos(s), C.patrimonioTotal(s), C.instrumentosActivos(s).length, C.puntosHistorial(s), C.validar(s), C.ultimaActualizacionClaude(s)];
  assert.deepEqual(todo(), todo());
  assert.equal(JSON.stringify(s), antes);
});

test('ultimaActualizacionClaude: la vigente más reciente, o la fecha de un id viejo', () => {
  assert.equal(C.ultimaActualizacionClaude({patches: [], parchesLog: []}), null);
  assert.deepEqual(C.ultimaActualizacionClaude({patches: ['2026-10-01-algo'], parchesLog: []}), {fecha: '2026-10-01', detalle: 'Actualización anterior al canal del Drive'});
  const st = {patches: ['2026-10-01-algo', 'p1', 'p2'], parchesLog: [
    {id: 'p1', fecha: '2026-12-01', detalle: 'Uno'}, {id: 'p2', fecha: '2026-12-05', detalle: 'Dos', anulado: {por: 'p3'}}]};
  assert.deepEqual(C.ultimaActualizacionClaude(st), {fecha: '2026-12-01', detalle: 'Uno'});
});

test('puntosHistorial: instrumentos, cierres, fondo de emergencia y préstamo', () => {
  const s = base();
  s.instrumentos[0].hist.push({fecha: '2026-11-01', valor: 999, anulado: true});
  s.instrumentos[1].hist.push({fecha: '2026-12-10', valor: 830000, cierre: true});
  s.feMovs.push({id: 'x', fecha: '2026-12-09', tipo: 'uso', monto: 5, saldo: 1099995, nota: 'después'});
  const p = C.puntosHistorial(s);
  const de = id => p.filter(x => x.instrumento === id);
  assert.deepEqual(de('acciones_b').map(x => [x.fecha, x.valor, x.plataforma]), [['2025-01-15', 510000, 'trii'], ['2026-12-09', 1010000, 'trii']]);
  assert.deepEqual(de('fondo_dinamico').at(-1), {fecha: '2026-12-10', instrumento: 'fondo_dinamico', valor: 0, tipo: 'instrumento', aprox: false, fuente: '', plataforma: 'trii', cierre: true});
  assert.deepEqual(de('fondo_emergencia').map(x => [x.fecha, x.valor]), [['2026-06-01', 860000], ['2026-12-09', 1099995]]);   // el último del día
  assert.deepEqual(de('prestamo').map(x => [x.fecha, x.valor, x.tipo]), [['2025-01-01', 1200000, 'prestamo']]);
  assert.ok(p.every((x, k) => k === 0 || p[k - 1].fecha <= x.fecha), 'ordenados por fecha');
  assert.deepEqual(C.puntosHistorial(C.estadoInicial(new Date('2026-12-09T15:00:00Z'))), []);
});

test('validar: el estado ficticio está bien; los rotos dicen qué falla', () => {
  assert.deepEqual(C.validar(base()), []);
  assert.deepEqual(C.validar(null), ['el estado no es un objeto']);
  const s = base();
  s.v = 6; s.updatedAt = 'ayer'; s.feMovs = 'x'; s.fe.actual = 'mucho';
  s.instrumentos[1].id = s.instrumentos[0].id; s.instrumentos[2].valorActual = NaN; s.instrumentos[3].hist = [{fecha: 'hoy', valor: 1}];
  s.gastosLog.push({id: 'gx', fecha: '2026-12-01', valor: '10'});
  s.presupuestos['diciembre'] = {cats: []};
  const e = C.validar(s);
  for (const t of ['versión anterior (v6)', 'updatedAt', '"feMovs" debería ser una lista', 'fe.actual', 'id repetido', 'saldo actual no es un número', 'no tiene fecha AAAA-MM-DD', 'gasto', 'el mes no tiene forma AAAA-MM', 'sin lista de ingresos'])
    assert.ok(e.some(x => x.includes(t)), 'falta el error: ' + t + '\n' + e.join('\n'));
});
