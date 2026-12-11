// Pruebas del core: actualizaciones de Claude (parches). Datos ficticios, fecha fija.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const FICTICIO = JSON.parse(readFileSync(new URL('./estado-ficticio.json', import.meta.url), 'utf8'));
const AHORA = new Date('2026-12-10T15:00:00Z');
const nuevo = () => ({core: C.crearCore({almacen: {leer: () => null, escribir: () => {}}, ahora: () => AHORA}), st: C.migrar(FICTICIO, AHORA)});
const op = o => Object.assign({fecha: '2026-12-10', fuente: 'Captura de ejemplo'}, o);
const parche = (id, ops, fecha = '2026-12-10') => ({id, fecha, detalle: 'Ejemplo ' + id, fuente: 'Ejemplo', ops});
const ins = (st, id) => st.instrumentos.find(i => i.id === id);

test('parcheValido y OPS_PARCHE', () => {
  assert.equal(C.OPS_PARCHE.length, 7);
  assert.ok(C.parcheValido(parche('a', [op({tipo: 'saldo_fe', valor: 1})]))); 
  assert.ok(!C.parcheValido(parche('a', [])));
  assert.ok(!C.parcheValido(parche('a', [op({tipo: 'borrar'})])));
  assert.ok(!C.parcheValido(parche('a', [{tipo: 'saldo_fe', valor: 1, fecha: '2026-12-10'}])), 'cifra sin fuente');
  assert.ok(!C.parcheValido(parche('a', [op({tipo: 'saldo_fe', valor: 1, fecha: '10/12/2026'})])));
  assert.ok(C.parcheValido(parche('a', [{tipo: 'anular', parche: 'x', motivo: 'm', fecha: '2026-12-10'}])), 'anular no necesita fuente');
});

test('saldo de instrumento, FE y resumen de Trii: cambian el saldo y queda todo en el historial', () => {
  const {core, st} = nuevo();
  const n = core.aplicarParches(st, [parche('p1', [
    op({tipo: 'saldo_instrumento', id: 'fondo_a', valor: 1310000, ganancia: 41000, pct: 3.2}),
    op({tipo: 'saldo_fe', valor: 1170000}),
    op({tipo: 'resumen_trii', total: 3265000, twr: 6.1, rendimiento: 133000})])]);
  assert.equal(n, 1);
  const a = ins(st, 'fondo_a');
  assert.equal(a.valorActual, 1310000); assert.equal(a.valorAnterior, 1240000); assert.equal(a.ganancia, 41000);
  assert.equal(a.aportesPeriodo, (1310000 - 41000) - (1240000 - 31000), 'aportes = diferencia de lo invertido según la plataforma');
  assert.ok(a.hist.some(h => h.parche === 'p1' && h.valor === 1310000));
  assert.equal(st.fe.actual, 1170000);
  assert.ok(st.feMovs.some(m => m.parche === 'p1' && m.monto === 1170000 - 1100000));
  assert.equal(st.trii.total, 3265000); assert.equal(st.triiHist.length, 1);
  assert.deepEqual(st.patches.slice(-1), ['p1']);
  assert.equal(st.parchesLog.at(-1).aplicado, AHORA.toISOString());
  assert.equal(st.historial.at(-1).fecha, '2026-12-10');
  assert.equal(C.ultimaActualizacionClaude(st).detalle, 'Ejemplo p1');
});

test('un dato más viejo que el último queda en el historial sin cambiar el saldo', () => {
  const {core, st} = nuevo();
  core.aplicarParches(st, [parche('p1', [op({tipo: 'saldo_instrumento', id: 'fondo_c', valor: 999000, fecha: '2026-01-05'}), op({tipo: 'saldo_fe', valor: 5, fecha: '2026-01-05'})])]);
  assert.equal(ins(st, 'fondo_c').valorActual, 410000);
  assert.ok(ins(st, 'fondo_c').hist.some(h => h.valor === 999000));
  assert.equal(st.fe.actual, 1100000);
  assert.ok(st.parchesLog.at(-1).efectos.every(e => e.soloHistorial));
});

test('cada parche se aplica una sola vez; los inválidos y repetidos se ignoran', () => {
  const {core, st} = nuevo();
  const p = parche('p1', [op({tipo: 'saldo_fe', valor: 1170000})]);
  assert.equal(core.aplicarParches(st, [p, p]), 1);
  assert.equal(core.aplicarParches(st, [p]), 0);
  assert.equal(st.feMovs.filter(m => m.parche === 'p1').length, 1);
  assert.equal(core.aplicarParches(st, undefined), 0);
  assert.equal(core.aplicarParches(st, [{id: 'x', ops: [{tipo: 'borrar', fecha: '2026-12-10', fuente: 'x'}]}]), 0);
});

test('préstamo, nuevo instrumento y cierre; operaciones imposibles quedan como omitidas', () => {
  const {core, st} = nuevo();
  core.aplicarParches(st, [parche('p2', [
    op({tipo: 'prestamo', capital: 1530000, tasaMensual: 0.012}),
    op({tipo: 'nuevo_instrumento', id: 'nuevo_x', nombre: 'Nuevo X', plataforma: 'Bancolombia', valor: 50000}),
    op({tipo: 'cerrar_instrumento', id: 'fondo_c'}),
    op({tipo: 'cerrar_instrumento', id: 'no_existe'}),
    op({tipo: 'nuevo_instrumento', id: 'fondo_a', nombre: 'Repetido', plataforma: 'Trii', valor: 1})])]);
  assert.equal(st.prestamo.capital, 1530000); assert.equal(st.prestamo.tasaMensual, 0.012); assert.equal(st.prestamo.actualizado, '2026-12-10');
  assert.equal(st.prestamo.hist[0].capital, 1200000, 'el valor anterior queda en el historial del préstamo');
  assert.equal(ins(st, 'nuevo_x').valorActual, 50000);
  const c = ins(st, 'fondo_c');
  assert.equal(c.estado, 'cerrado'); assert.equal(c.valorActual, 0); assert.equal(c.cerrado, '2026-12'); assert.ok(c.hist.at(-1).cierre);
  const ef = st.parchesLog.at(-1).efectos;
  assert.equal(ef[3].omitida, 'no existe el instrumento');
  assert.equal(ef[4].omitida, 'ya existe un instrumento con ese id');
  assert.equal(ins(st, 'fondo_a').nombre, FICTICIO.instrumentos.find(i => i.id === 'fondo_a').nombre);
});

test('anular revierte lo que sigue vigente y deja rastro', () => {
  const {core, st} = nuevo();
  core.aplicarParches(st, [parche('p1', [op({tipo: 'saldo_instrumento', id: 'fondo_a', valor: 1310000}), op({tipo: 'saldo_fe', valor: 1170000}),
    op({tipo: 'resumen_trii', total: 3265000}), op({tipo: 'prestamo', capital: 1530000}),
    op({tipo: 'cerrar_instrumento', id: 'fondo_c'}), op({tipo: 'nuevo_instrumento', id: 'nuevo_x', nombre: 'Nuevo X', plataforma: 'Trii', valor: 50000})])]);
  core.aplicarParches(st, [parche('p3', [{tipo: 'anular', parche: 'p1', motivo: 'cifras de otra fecha', fecha: '2026-12-11'}], '2026-12-11')]);
  assert.equal(ins(st, 'fondo_a').valorActual, 1240000);
  assert.ok(ins(st, 'fondo_a').hist.find(h => h.parche === 'p1').anulado);
  assert.equal(st.fe.actual, 1100000);
  assert.ok(st.feMovs.some(m => m.tipo === 'anulado'));
  assert.equal(st.trii.total, 3195000);
  assert.equal(st.prestamo.capital, 1200000);
  assert.equal(ins(st, 'fondo_c').estado, 'activo'); assert.equal(ins(st, 'fondo_c').valorActual, 410000);
  assert.equal(ins(st, 'nuevo_x').estado, 'cerrado'); assert.ok(ins(st, 'nuevo_x').anulado);
  const reg = st.parchesLog.find(r => r.id === 'p1');
  assert.equal(reg.anulado.motivo, 'cifras de otra fecha');
  assert.equal(st.parchesLog.find(r => r.id === 'p3').efectos[0].revertidos, 6);
  assert.equal(C.ultimaActualizacionClaude(st).detalle, 'Ejemplo p3');
});

test('anular no pisa un dato posterior; un parche anulado antes de aplicarse nunca se aplica', () => {
  const {core, st} = nuevo();
  core.aplicarParches(st, [parche('p1', [op({tipo: 'saldo_fe', valor: 1170000})])]);
  core.aplicarParches(st, [parche('p2', [op({tipo: 'saldo_fe', valor: 1180000, fecha: '2026-12-11'})], '2026-12-11')]);
  core.aplicarParches(st, [parche('p3', [{tipo: 'anular', parche: 'p1', motivo: 'm', fecha: '2026-12-12'}], '2026-12-12')]);
  assert.equal(st.fe.actual, 1180000, 'el dato posterior se respeta');
  const otro = nuevo();
  const lista = [parche('q1', [op({tipo: 'saldo_fe', valor: 1}), ]), parche('q2', [{tipo: 'anular', parche: 'q1', motivo: 'm', fecha: '2026-12-10'}])];
  otro.core.aplicarParches(otro.st, lista);
  assert.equal(otro.st.fe.actual, 1100000);
  assert.ok(otro.st.parchesLog.find(r => r.id === 'q1').sinAplicar);
  assert.equal(otro.core.aplicarParches(otro.st, lista), 0);
});

test('agregarFotoHistorial: una foto por fecha con los totales por plataforma', () => {
  const st = C.migrar(FICTICIO, AHORA);
  C.agregarFotoHistorial(st, 'prueba', '2026-12-10');
  C.agregarFotoHistorial(st, 'prueba 2', '2026-12-10');
  const h = st.historial.filter(x => x.fecha === '2026-12-10');
  assert.equal(h.length, 1);
  assert.deepEqual(h[0], {fecha: '2026-12-10', trii: 3195000, bc: 410000, nu: 0, fe: 1100000, sinFE: 3605000, fuente: 'prueba 2'});
});
