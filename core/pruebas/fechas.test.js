// Pruebas del core: fechas y números. Uso: node --test core/pruebas/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../finanzas-core.js';

test('versiones', () => {
  assert.match(C.VERSION_CORE, /^\d+\.\d+\.\d+$/);
  assert.equal(C.VERSION_ESTADO, 8);
});

test('mesDe y fechaISO usan la fecha recibida (hora local)', () => {
  const d = new Date(2026, 11, 31, 23, 59);   // 31 dic 2026, 11:59 pm
  assert.equal(C.mesDe(d), '2026-12');
  assert.equal(C.fechaISO(d), '2026-12-31');
  assert.equal(C.fechaISO(new Date(2027, 0, 1, 0, 0)), '2027-01-01');
  assert.equal(C.fechaISO(new Date(2027, 1, 5)), '2027-02-05');
});

test('diasEntre', () => {
  assert.equal(C.diasEntre(null, '2026-12-10'), null);
  assert.equal(C.diasEntre('', '2026-12-10'), null);
  assert.equal(C.diasEntre('2026-12-10', '2026-12-10'), 0);
  assert.equal(C.diasEntre('2026-12-09T23:50:00.000Z', '2026-12-10'), 1);   // solo cuenta la fecha
  assert.equal(C.diasEntre('2026-11-30', '2026-12-01'), 1);
  assert.equal(C.diasEntre('2025-12-31', '2026-12-31'), 365);
  assert.equal(C.diasEntre('2026-12-15', '2026-12-10'), -5);
});

test('sumarMeses y nombreMes', () => {
  assert.equal(C.sumarMeses('2026-12', 1), '2027-01');
  assert.equal(C.sumarMeses('2026-01', -1), '2025-12');
  assert.equal(C.sumarMeses('2026-03', 12), '2027-03');
  assert.equal(C.sumarMeses('2026-05', 0), '2026-05');
  assert.equal(C.nombreMes('2026-12'), 'Diciembre 2026');
  assert.equal(C.nombreMes('2027-01'), 'Enero 2027');
  assert.equal(C.NOMBRES_MES.length, 12);
});

test('leerNumeroCOP', () => {
  assert.equal(C.leerNumeroCOP("1'234.567,89"), 1234567.89);
  assert.equal(C.leerNumeroCOP('1.234.567,89'), 1234567.89);
  assert.equal(C.leerNumeroCOP('1234567.89'), 1234567.89);
  assert.equal(C.leerNumeroCOP('$ 45.000'), 45000);
  assert.equal(C.leerNumeroCOP('45.5'), 45.5);
  assert.equal(C.leerNumeroCOP('3.004.005'), 3004005);
  assert.equal(C.leerNumeroCOP(7500), 7500);
  assert.ok(Number.isNaN(C.leerNumeroCOP(null)));
  assert.ok(Number.isNaN(C.leerNumeroCOP(undefined)));
  assert.ok(Number.isNaN(C.leerNumeroCOP('abc')));
});

test('usdAPesos', () => {
  assert.equal(C.usdAPesos(20, {valor: 4100, fecha: '2026-12-09'}), 82000);
  assert.equal(C.usdAPesos(20, null), 20 * C.TRM_RESPALDO);
  assert.equal(C.usdAPesos(9.99, {valor: 4000.5}), 39965);
});
