// Reglas que el core debe cumplir siempre (las revisa esta prueba sobre el propio archivo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../finanzas-core.js';

const fuente = readFileSync(new URL('../finanzas-core.js', import.meta.url), 'utf8');
const codigo = fuente.split(/\r?\n/).filter(l => !l.trim().startsWith('//')).map(l => l.replace(/\s\/\/\s.*$/, '')).join('\n');   // sin comentarios

test('no usa nada propio del navegador ni de la pantalla', () => {
  for (const p of ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'alert(', 'confirm(', 'prompt(', 'setTimeout', 'setInterval', 'XMLHttpRequest', 'structuredClone', 'require(', 'process.'])
    assert.ok(!new RegExp('(^|[^\\w.])' + p.replace(/[.(]/g, '\\$&') + '(?![\\w])').test(codigo), 'el core no debe usar ' + p);
});

test('no lee el reloj: la hora la recibe', () => {
  assert.ok(!/new Date\(\)/.test(codigo), 'new Date() sin argumentos');
  assert.ok(!/Date\.now\(/.test(codigo), 'Date.now()');
  assert.ok(!/Math\.random\(/.test(codigo), 'Math.random()');
});

test('no importa nada (sin dependencias)', () => {
  assert.ok(!/^\s*import\s/m.test(codigo));
});

test('sin datos personales: ninguna cifra con forma de monto grande', () => {
  const permitidos = new Set(['86400000']);
  const nums = (codigo.match(/\b\d{5,}\b/g) || []).filter(n => !permitidos.has(n));
  assert.deepEqual(nums, []);
});

test('lo exportado es estable (la interfaz solo crece)', () => {
  // Si esta prueba falla porque se QUITÓ algo, es un cambio que rompe: subir el número MAYOR y explicarlo en el CHANGELOG.
  const minimo = ['VERSION_CORE', 'VERSION_ESTADO', 'NOMBRES_MES', 'TRM_RESPALDO', 'mesDe', 'fechaISO', 'diasEntre', 'sumarMeses', 'nombreMes', 'leerNumeroCOP', 'usdAPesos',
    'estadoInicial', 'estadoVacio', 'esVersionAnterior', 'normalizar', 'migrar', 'estadoParaSubir', 'crearCore',
    'plataformaDe', 'esReservado', 'reservadoTotal', 'totalInstrumentos', 'prestamoCapital', 'patrimonioLiquido', 'patrimonioTotal', 'totalPlataforma',
    'histVigente', 'ultimoHist', 'instrumentosActivos', 'instrumentosCerrados', 'gananciaDe', 'ultimaActualizacionClaude', 'puntosHistorial', 'validar',
    'basePresupuesto', 'copiarPresupuesto', 'mesesConPresupuesto', 'presupuestoDe', 'presupuestoReferencia', 'gastosDelMes', 'realCat', 'pagoFijo', 'totalesPlan', 'feMensual', 'rubroAporteTrii',
    'OPS_PARCHE', 'parcheValido', 'agregarFotoHistorial', 'decidirSincronizacion', 'crearConector'];
  for (const k of minimo) assert.ok(k in C, 'falta ' + k);
  const core = C.crearCore({almacen: {leer: () => null, escribir: () => {}}, ahora: () => new Date(0)});
  for (const k of ['cargar', 'guardarLocal', 'marcarEditado', 'marcarCambio', 'registrarMovFE', 'aplicarEnlace', 'asegurarPresupuesto', 'pagarFijo', 'quitarGasto', 'registrarMovimiento', 'cierreDeMes', 'aplicarEventos', 'aplicarParches', 'adoptarRemoto', 'guardarCopiaConflicto'])
    assert.equal(typeof core[k], 'function', 'crearCore: falta ' + k);
});
