// Pruebas del core: cliente del conector (con un fetch falso) y decisión de sincronización. Sin red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const FICTICIO = JSON.parse(readFileSync(new URL('./estado-ficticio.json', import.meta.url), 'utf8'));
const AHORA = new Date('2026-12-09T15:00:00Z');
const TOKEN = 'token-de-prueba-SECRETO';
// fetch falso: guarda cada llamada y responde lo que diga "responder".
function fetchFalso(responder) {
  const llamadas = [];
  const f = async (url, opts) => { llamadas.push({url, opts}); return responder(url, opts); };
  f.llamadas = llamadas; return f;
}
const json = obj => ({json: async () => obj});

test('GET: arma la dirección con el token y la acción', async () => {
  const f = fetchFalso(() => json({rev: 3}));
  const k = C.crearConector({url: 'https://ejemplo.invalid/exec', token: TOKEN, fetch: f});
  assert.deepEqual(await k.version(), {rev: 3});
  await k.eventos('2026-12-01T00:00:00Z'); await k.eventos(); await k.estado(); await k.parches();
  const urls = f.llamadas.map(x => new URL(x.url));
  assert.deepEqual(urls.map(u => u.searchParams.get('action')), ['rev', 'events', 'events', 'state', 'parches']);
  assert.ok(urls.every(u => u.searchParams.get('token') === TOKEN && u.origin + u.pathname === 'https://ejemplo.invalid/exec'));
  assert.equal(urls[1].searchParams.get('since'), '2026-12-01T00:00:00Z');
  assert.equal(urls[2].searchParams.get('since'), '');
  const k2 = C.crearConector({url: 'https://ejemplo.invalid/exec?a=1', token: TOKEN, fetch: f});
  await k2.version();
  assert.match(f.llamadas.at(-1).url, /\/exec\?a=1&token=/);
});

test('POST: subir y guardar conflicto envían el cuerpo de siempre', async () => {
  const f = fetchFalso(() => json({ok: true, rev: 4}));
  const k = C.crearConector({url: 'https://ejemplo.invalid/exec', token: TOKEN, fetch: f});
  assert.deepEqual(await k.subir({baseRev: 3, device: 'equipo-1', pushId: 'p1', keepPrevious: undefined, state: {v: 8}}), {ok: true, rev: 4});
  await k.guardarConflicto({device: 'equipo-1', motivo: 'descartado-en-este-equipo', pushId: 'p2', state: {v: 8}});
  const [a, b] = f.llamadas;
  assert.equal(a.opts.method, 'POST'); assert.equal(a.opts.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.equal(a.opts.body, JSON.stringify({token: TOKEN, baseRev: 3, device: 'equipo-1', pushId: 'p1', keepPrevious: false, state: {v: 8}}));
  assert.equal(b.opts.body, JSON.stringify({token: TOKEN, action: 'conflicto', device: 'equipo-1', motivo: 'descartado-en-este-equipo', pushId: 'p2', state: {v: 8}}));
});

test('POST con respuesta ilegible (CORS) o sin red: devuelve null y se confirma por la versión', async () => {
  const sinLeer = C.crearConector({url: 'u', token: TOKEN, fetch: fetchFalso(() => ({json: async () => { throw new Error('opaca'); }}))});
  assert.equal(await sinLeer.subir({baseRev: 0, state: {}}), null);
  const sinRed = C.crearConector({url: 'u', token: TOKEN, fetch: async () => { throw new Error('sin red'); }});
  assert.equal(await sinRed.subir({baseRev: 0, state: {}}), null);
  const ok = C.crearConector({url: 'u', token: TOKEN, fetch: fetchFalso(() => json({rev: 5, pushes: [{pushId: 'p9', rev: 5}]}))});
  assert.deepEqual(await ok.confirmarSubida('p9'), {pushId: 'p9', rev: 5});
});

test('los errores del cliente nunca muestran el token ni la URL', async () => {
  const URL_SECRETA = 'https://script.invalid/macros/s/SECRETO/exec';
  const casos = [
    C.crearConector({url: URL_SECRETA, token: TOKEN, fetch: fetchFalso(() => json({rev: 1, pushes: []}))}),
    C.crearConector({url: URL_SECRETA, token: TOKEN, fetch: fetchFalso(() => json({error: 'token'}))}),
  ];
  for (const k of casos) {
    const e = await k.confirmarSubida('p1').then(() => null, x => x);
    assert.ok(e instanceof Error);
    assert.ok(!e.message.includes(TOKEN) && !e.message.includes('SECRETO'), e.message);
  }
});

test('decidirSincronizacion: tabla de casos', () => {
  const st = (cfg, extra = {}) => Object.assign(C.migrar(FICTICIO, AHORA), {lastUserEdit: null}, extra, {cfg: Object.assign(C.estadoInicial(AHORA).cfg, cfg)});
  const remoto = {v: 8, updatedAt: '2026-12-09T14:00:00.000Z'};
  // Equipo que nunca se sincronizó con versiones (baseRev null)
  assert.equal(C.decidirSincronizacion(st({baseRev: null}), null, 0), 'subir');
  assert.equal(C.decidirSincronizacion(st({baseRev: null}), remoto, 2), 'adoptar');
  assert.equal(C.decidirSincronizacion(st({baseRev: null}, {lastUserEdit: 'x', updatedAt: remoto.updatedAt}), remoto, 2), 'iguales');
  assert.equal(C.decidirSincronizacion(st({baseRev: null}, {lastUserEdit: 'x', updatedAt: 'otra'}), remoto, 2), 'conflicto');
  // Equipo con versión
  assert.equal(C.decidirSincronizacion(st({baseRev: 2, userDirty: true}), remoto, 2), 'nada');
  assert.equal(C.decidirSincronizacion(st({baseRev: 2}), null, 3), 'subir');
  assert.equal(C.decidirSincronizacion(st({baseRev: 2, userDirty: false, dirty: true}), remoto, 3), 'adoptar');
  assert.equal(C.decidirSincronizacion(st({baseRev: 2, userDirty: true}), remoto, 3), 'conflicto');
});

test('decidirSincronizacion no cambia nada', () => {
  const s = C.migrar(Object.assign({}, FICTICIO, {cfg: {baseRev: 1, userDirty: true}}), AHORA), antes = JSON.stringify(s);
  C.decidirSincronizacion(s, {v: 8}, 2);
  assert.equal(JSON.stringify(s), antes);
});

test('adoptarRemoto: toma el Drive y conserva la configuración del equipo', () => {
  const core = C.crearCore({almacen: {leer: () => null, escribir: () => {}}, ahora: () => AHORA});
  const local = C.migrar(Object.assign({}, FICTICIO, {cfg: {feedUrl: 'u', token: 't', baseRev: 1, userDirty: true, keepPrevious: true, lastEventTs: 'x', dirty: true}}), AHORA);
  const remoto = Object.assign(JSON.parse(JSON.stringify(FICTICIO)), {gastosLog: [{id: 'g', fecha: '2026-12-01', cat: 'comida', valor: 5, desc: 'DEL_DRIVE', origen: 'manual'}]});
  const nuevo = core.adoptarRemoto(local, remoto, 7);
  assert.equal(nuevo.gastosLog[0].desc, 'DEL_DRIVE');
  assert.equal(nuevo.cfg, local.cfg, 'el mismo objeto de configuración');
  assert.deepEqual([nuevo.cfg.feedUrl, nuevo.cfg.token, nuevo.cfg.baseRev, nuevo.cfg.remoteRev, nuevo.cfg.userDirty, nuevo.cfg.keepPrevious, nuevo.cfg.dirty, nuevo.cfg.lastEventTs],
    ['u', 't', 7, 7, false, false, false, '']);
  remoto.gastosLog[0].desc = 'cambiado';
  assert.equal(nuevo.gastosLog[0].desc, 'DEL_DRIVE', 'es una copia');
});

test('guardarCopiaConflicto escribe en el almacén "conflicto" con la hora recibida', () => {
  const m = {};
  const core = C.crearCore({almacen: {leer: () => null, escribir: (n, t) => { m[n] = t; }}, ahora: () => AHORA});
  core.guardarCopiaConflicto({v: 8, marca: 'mio'});
  assert.deepEqual(JSON.parse(m.conflicto), {guardado: AHORA.toISOString(), state: {v: 8, marca: 'mio'}});
});
