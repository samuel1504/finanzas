// Pruebas del core: estado, migración y carga. Datos ficticios (estado-ficticio.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const FICTICIO = JSON.parse(readFileSync(new URL('./estado-ficticio.json', import.meta.url), 'utf8'));
const AHORA = new Date('2026-12-09T15:00:00Z');
const almacenEnMemoria = (inicial = {}) => { const m = {...inicial}; return {m, leer: n => (n in m ? m[n] : null), escribir: (n, t) => { m[n] = t; }}; };

test('estadoInicial usa la fecha recibida y es v8 vacío', () => {
  const e = C.estadoInicial(AHORA);
  assert.equal(e.v, 8);
  assert.equal(e.updatedAt, '2026-12-09T15:00:00.000Z');
  assert.equal(e.month, C.mesDe(AHORA));
  assert.ok(C.estadoVacio(e));
  assert.deepEqual(C.estadoInicial(AHORA), e);
});

test('migrar: no modifica lo que recibe y repetirla no cambia nada', () => {
  const antes = JSON.stringify(FICTICIO);
  const m1 = C.migrar(FICTICIO, AHORA);
  assert.equal(JSON.stringify(FICTICIO), antes);
  assert.deepEqual(C.migrar(m1, new Date('2030-01-01T00:00:00Z')), m1);
  assert.notEqual(m1.instrumentos, FICTICIO.instrumentos);   // copia, no la misma lista
  m1.instrumentos[0].valorActual = 1;
  assert.notEqual(FICTICIO.instrumentos[0].valorActual, 1);
});

test('migrar completa lo que falta sin tocar lo que hay', () => {
  const m = C.migrar({v: 8, updatedAt: '2026-01-01T00:00:00.000Z', month: '2026-01', fe: {actual: 5}, historial: 'roto', cfg: {token: 't'}}, AHORA);
  assert.equal(m.updatedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(m.month, '2026-01');
  assert.deepEqual(m.fe, {actual: 5, meta: 0, lastUpdate: null});
  assert.deepEqual(m.historial, []);
  assert.equal(m.cfg.token, 't');
  assert.equal(m.cfg.baseRev, null);
  assert.deepEqual(m.presupuestos, {});
  for (const k of ['movimientos','eventosVistos','gastosLog','instrumentos','feMovs','patches','parchesLog']) assert.ok(Array.isArray(m[k]), k);
});

test('migrar una versión anterior: queda vacío y conserva la configuración del equipo', () => {
  const v6 = {v: 6, fe: {actual: 1234}, gastos: [{id: 'g'}], cfg: {feedUrl: 'u', token: 't', baseRev: 4, dirty: true}};
  assert.ok(C.esVersionAnterior(v6));
  const m = C.migrar(v6, AHORA);
  assert.equal(m.v, 8);
  assert.equal(m.fe.actual, 0);
  assert.equal(m.cfg.feedUrl, 'u');
  assert.equal(m.cfg.baseRev, null);
  assert.equal(m.cfg.dirty, false);
  assert.ok(!('gastos' in m));
  assert.deepEqual(C.migrar(m, AHORA), m);
  assert.equal(v6.cfg.baseRev, 4);
});

test('estadoParaSubir quita la configuración del equipo y no toca el original', () => {
  const e = C.migrar(Object.assign({}, FICTICIO, {cfg: {feedUrl: 'u', token: 'secreto'}}), AHORA);
  const s = C.estadoParaSubir(e);
  assert.deepEqual(s.cfg, {});
  assert.ok(!JSON.stringify(s).includes('secreto'));
  assert.equal(e.cfg.token, 'secreto');
});

test('cargar: estado actual, nada guardado, guardado roto', () => {
  const core = C.crearCore({almacen: almacenEnMemoria({estado: JSON.stringify(FICTICIO)}), ahora: () => AHORA});
  const r = core.cargar();
  assert.equal(r.versionAnterior, false);
  assert.equal(r.estado.instrumentos.length, FICTICIO.instrumentos.length);
  const vacio = C.crearCore({almacen: almacenEnMemoria(), ahora: () => AHORA}).cargar();
  assert.ok(C.estadoVacio(vacio.estado) && !vacio.versionAnterior);
  const roto = C.crearCore({almacen: almacenEnMemoria({estado: '{no es json'}), ahora: () => AHORA}).cargar();
  assert.ok(C.estadoVacio(roto.estado));
});

test('cargar una versión anterior: la guarda intacta como "previo" y no toca "estado"', () => {
  const v6 = JSON.stringify({v: 6, fe: {actual: 1234}, cfg: {token: 't'}});
  const alm = almacenEnMemoria({estado: v6});
  const r = C.crearCore({almacen: alm, ahora: () => AHORA}).cargar();
  assert.equal(r.versionAnterior, true);
  assert.equal(alm.m.estado, v6);
  assert.deepEqual(JSON.parse(alm.m.previo), {guardado: '2026-12-09T15:00:00.000Z', state: JSON.parse(v6)});
  assert.equal(r.estado.cfg.token, 't');
});

test('el core no escribe por su cuenta: solo cuando se le pide', () => {
  const alm = almacenEnMemoria({estado: JSON.stringify(FICTICIO)});
  let escrituras = 0; const escribir = alm.escribir; alm.escribir = (n, t) => { escrituras++; escribir(n, t); };
  const core = C.crearCore({almacen: alm, ahora: () => AHORA});
  const {estado} = core.cargar();
  core.marcarEditado(estado); core.marcarCambio(estado);
  assert.equal(escrituras, 0);
  core.guardarLocal(estado);
  assert.equal(escrituras, 1);
  assert.equal(JSON.parse(alm.m.estado).cfg.editSeq, 1);
});

test('marcarEditado y marcarCambio usan la hora recibida', () => {
  const core = C.crearCore({almacen: almacenEnMemoria(), ahora: () => AHORA});
  const e = C.estadoInicial(new Date('2026-01-01T00:00:00Z'));
  core.marcarEditado(e);
  assert.equal(e.lastUserEdit, '2026-12-09T15:00:00.000Z');
  assert.equal(e.cfg.userDirty, true);
  core.marcarCambio(e); core.marcarCambio(e);
  assert.equal(e.updatedAt, '2026-12-09T15:00:00.000Z');
  assert.equal(e.cfg.dirty, true);
  assert.equal(e.cfg.editSeq, 2);
});
