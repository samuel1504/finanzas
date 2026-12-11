// Pruebas del core: presupuesto, pagos fijos, cierre de mes y reglas de eventos. Datos ficticios, fecha fija.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const FICTICIO = JSON.parse(readFileSync(new URL('./estado-ficticio.json', import.meta.url), 'utf8'));
const DIC = new Date('2026-12-09T15:00:00Z');
const nuevo = (ahora = DIC, extra = {}) => {
  let n = 0;
  const core = C.crearCore({almacen: {leer: () => null, escribir: () => {}}, ahora: () => ahora, nuevoId: () => 'id' + (n++), ...extra});
  return {core, st: C.migrar(FICTICIO, ahora)};
};
const fondo = (st, id) => st.instrumentos.find(i => i.id === id);
const cerca = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('totales del plan y aporte mensual al fondo', () => {
  const {st} = nuevo();
  const t = C.totalesPlan(C.presupuestoDe(st, '2026-12'));
  assert.equal(t.ing, 2100000 + 520000 + 230000);
  assert.equal(t.plan, 82000 + 52000 + 42000 + 210000 + 110000 + 220000 + 105000);
  assert.equal(C.feMensual(st), 110000);
  assert.equal(C.presupuestoDe(st, '2027-01'), null);
});

test('pagar un fijo enlazado suma al saldo; desmarcarlo lo resta', () => {
  const {core, st} = nuevo();
  const fe0 = st.fe.actual;
  const g = core.pagarFijo(st, '2026-12', 'fe');
  assert.deepEqual(g, {id: 'id0', fecha: C.fechaISO(DIC), cat: 'fe', valor: 110000, desc: 'Pago fijo del mes', origen: 'fijo'});
  cerca(st.fe.actual, fe0 + 110000);
  assert.equal(st.feMovs.at(-1).tipo, 'aporte');
  assert.equal(core.pagarFijo(st, '2026-12', 'fe'), null, 'no se paga dos veces');
  assert.ok(C.pagoFijo(st, '2026-12', 'fe'));
  core.quitarGasto(st, g.id);
  cerca(st.fe.actual, fe0);
  assert.equal(st.feMovs.at(-1).tipo, 'anulacion');
  assert.equal(C.pagoFijo(st, '2026-12', 'fe'), undefined);
  const us0 = fondo(st, 'fondo_a').valorActual;
  core.pagarFijo(st, '2026-12', 'inv_trii');
  cerca(fondo(st, 'fondo_a').valorActual, us0 + 220000);
  cerca(fondo(st, 'fondo_a').aportesPeriodo, 220000);
});

test('fecha del pago: hoy en el mes en curso, día 28 en meses pasados, día 1 en futuros', () => {
  const {core, st} = nuevo();
  st.presupuestos['2026-11'] = C.copiarPresupuesto(st.presupuestos['2026-12'], '2026-11');
  st.presupuestos['2027-01'] = C.copiarPresupuesto(st.presupuestos['2026-12'], '2027-01');
  assert.equal(core.pagarFijo(st, '2026-11', 'cel').fecha, '2026-11-28');
  assert.equal(core.pagarFijo(st, '2027-01', 'cel').fecha, '2027-01-01');
});

test('rubro en dólares: valor con la TRM guardada y aviso a quien usa el core', () => {
  const avisos = [];
  const {core, st} = nuevo(DIC, {alPagarEnDolares: (g, c) => avisos.push([g.cat, c.usd])});
  assert.equal(core.pagarFijo(st, '2026-12', 'claude').valor, 20 * C.TRM_RESPALDO);
  st.trm = {valor: 4100};
  core.quitarGasto(st, C.pagoFijo(st, '2026-12', 'claude').id);
  assert.equal(core.pagarFijo(st, '2026-12', 'claude').valor, 82000);
  assert.deepEqual(avisos, [['claude', 20], ['claude', 20]]);
});

test('copiarPresupuesto: ingresos sin recibir, valor normal y excepciones del mes', () => {
  const {st} = nuevo();
  const b = st.presupuestos['2026-12'];
  b.ingresos[0].recibido = true; b.ingresos[0].autoEv = 'e1';
  const ene = C.copiarPresupuesto(b, '2027-01');
  assert.equal(ene.ingresos[0].recibido, false);
  assert.ok(!('autoEv' in ene.ingresos[0]));
  assert.equal(ene.cats.find(c => c.id === 'parq').plan, 130000);
  assert.equal(C.copiarPresupuesto(b, '2026-12').cats.find(c => c.id === 'parq').plan, 0);
  assert.equal(b.ingresos[0].recibido, true, 'no toca el original');
});

test('cierre de mes: en enero crea el presupuesto copiando el último; repetirlo no cambia nada', () => {
  const ene = new Date('2027-01-03T14:00:00Z');
  const {core, st} = nuevo(ene);
  st.month = '2026-12';
  assert.equal(core.cierreDeMes(st), true);
  assert.equal(st.month, '2027-01');
  assert.equal(st.presupuestos['2027-01'].cats.find(c => c.id === 'parq').plan, 130000);
  assert.equal(core.cierreDeMes(st), false);
  const vacio = C.estadoInicial(ene);
  assert.equal(core.cierreDeMes(vacio), true);
  assert.ok(vacio.presupuestos['2027-01'].cats.every(c => c.plan === 0), 'sin presupuestos: plantilla en $0');
});

const EVENTOS = [
  {id: 'e2', ts: '2026-12-02T15:00:00Z', fecha: '2026-12-02', tipo: 'bc_ingreso', monto: 520000, detalle: 'Ejemplo'},
  {id: 'e1', ts: '2026-12-02T14:00:00Z', fecha: '2026-12-02', tipo: 'trii_deposito', monto: 220000, detalle: 'Ejemplo'},
  {id: 'e0', ts: '2026-09-30T15:00:00Z', fecha: '2026-09-30', tipo: 'trii_deposito', monto: 220000, detalle: 'Mes sin presupuesto'},
];

test('eventos: el depósito marca el aporte a Trii; el ingreso de igual monto se marca recibido', () => {
  const {core, st} = nuevo();
  const us0 = fondo(st, 'fondo_a').valorActual;
  const lista = EVENTOS.slice();
  assert.equal(core.aplicarEventos(st, lista), 3);
  assert.deepEqual(lista, EVENTOS, 'no reordena la lista recibida');
  const pago = C.pagoFijo(st, '2026-12', 'inv_trii');
  assert.ok(pago && pago.auto && pago.desc === 'Marcado solo por el conector');
  cerca(fondo(st, 'fondo_a').valorActual, us0 + 220000);
  const arriendo = st.presupuestos['2026-12'].ingresos.find(i => i.id === 'arriendo');
  assert.equal(arriendo.recibido, true); assert.equal(arriendo.autoEv, 'e2');
  assert.deepEqual(st.movimientos.map(m => [m.id, m.auto]), [['e2', true], ['e1', true], ['e0', false]]);
  assert.equal(st.cfg.lastEventTs, '2026-12-02T15:00:00Z');
  assert.deepEqual(st.eventosVistos.sort(), ['e0', 'e1', 'e2']);
});

test('eventos: un evento repetido no se aplica dos veces (por vistos o por movimientos)', () => {
  const {core, st} = nuevo();
  core.aplicarEventos(st, EVENTOS);
  assert.equal(core.aplicarEventos(st, EVENTOS), 0);
  st.eventosVistos = [];
  assert.equal(core.aplicarEventos(st, EVENTOS), 0, 'los reconoce por los movimientos');
  st.movimientos = []; st.eventosVistos = ['e0', 'e1', 'e2'];
  assert.equal(core.aplicarEventos(st, EVENTOS), 0, 'los reconoce por los vistos');
  assert.equal(st.gastosLog.filter(g => g.cat === 'inv_trii').length, 1);
});

test('eventos: depósito menor al plan o con el aporte ya pagado no marca; ingreso de otro monto tampoco', () => {
  const {core, st} = nuevo();
  core.aplicarEventos(st, [{id: 'x1', ts: '2026-12-03T00:00:00Z', fecha: '2026-12-03', tipo: 'trii_deposito', monto: 219999},
                           {id: 'x2', ts: '2026-12-03T01:00:00Z', fecha: '2026-12-03', tipo: 'bc_ingreso', monto: 700001}]);
  assert.equal(C.pagoFijo(st, '2026-12', 'inv_trii'), undefined);
  assert.ok(st.presupuestos['2026-12'].ingresos.every(i => !i.recibido));
  assert.ok(st.movimientos.every(m => m.auto === false));
});

test('rubroAporteTrii: el enlazado a un instrumento de Trii, o el de id inv_trii', () => {
  const {st} = nuevo();
  const b = st.presupuestos['2026-12'];
  assert.equal(C.rubroAporteTrii(st, b).id, 'inv_trii');
  b.cats.find(c => c.id === 'inv_trii').link = null;
  assert.equal(C.rubroAporteTrii(st, b).id, 'inv_trii');
  b.cats.find(c => c.id === 'inv_trii').id = 'otro_id';
  assert.equal(C.rubroAporteTrii(st, b), null);
});

test('registrarMovimiento usa la hora recibida si el movimiento no trae id ni ts', () => {
  const {core, st} = nuevo();
  core.registrarMovimiento(st, {tipo: 'traslado', monto: 5});
  assert.deepEqual(st.movimientos[0], {id: 'm' + DIC.getTime(), ts: DIC.toISOString(), tipo: 'traslado', monto: 5});
});
