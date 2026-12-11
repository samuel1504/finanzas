// finanzas-core.js — la lógica de Mis Finanzas, sin pantalla.
//
// Lo usan dos programas: la página del celular (index.html, en GitHub Pages) y la app personal del PC (Node), que
// guarda una copia fijada de este archivo. Por eso:
//  - Es un módulo estándar (export), sin build ni dependencias, y corre igual en el navegador y en Node.
//  - No usa nada de la pantalla ni del navegador (ventana, documento, almacenamiento local, avisos): lo que necesita
//    de afuera (dónde guardar, la red, la hora) se lo pasa quien lo usa.
//  - No guarda ni sube nada por su cuenta: quien lo usa decide cuándo.
//  - No contiene datos personales (montos, nombres, semillas). El repo es público.
//  - La interfaz solo crece: una versión nueva AGREGA funciones o campos al resultado; nunca renombra ni quita.
//    Si algo tuviera que romperse, sube el primer número de VERSION_CORE y se explica en CHANGELOG.md.

export const VERSION_CORE = '1.0.0';
export const VERSION_ESTADO = 8;   // formato del estado guardado (S.v)

// ─── Fechas y números ────────────────────────────────────────────────────
// Ninguna función lee el reloj: la fecha se recibe.
export const NOMBRES_MES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
export const TRM_RESPALDO = 4000;   // pesos por dólar si no hay TRM guardada (se corrige al pagar con la TRM del día)

const dos = n => String(n).padStart(2, '0');
// 'AAAA-MM' de una fecha (hora local).
export function mesDe(fecha) { return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}`; }
// 'AAAA-MM-DD' de una fecha (hora local).
export function fechaISO(fecha) { return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`; }
// Días entre una fecha 'AAAA-MM-DD…' y hoy ('AAAA-MM-DD'). null si no hay fecha.
export function diasEntre(iso, hoy) {
  if (!iso) return null;
  const a = new Date(iso.slice(0, 10) + 'T12:00:00');
  const b = new Date(hoy + 'T12:00:00');
  return Math.round((b - a) / 86400000);
}
// 'AAAA-MM' + k meses.
export function sumarMeses(m, k) { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + k, 1); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}`; }
// 'AAAA-MM' → 'Diciembre 2026'.
export function nombreMes(m) { const [y, mm] = m.split('-').map(Number); return `${NOMBRES_MES[mm - 1]} ${y}`; }
// Acepta "1'234.567,89", "1.234.567,89" o "1234567.89". NaN si no es un número.
export function leerNumeroCOP(raw) {
  if (raw === null || raw === undefined) return NaN;
  let s = String(raw).trim().replace(/[’'`\s$]/g, '');
  if (s.includes(',')) { s = s.replace(/\./g, '').replace(',', '.'); }
  else {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = s.replace(/\./g, '');
  }
  return parseFloat(s);
}
// Dólares a pesos con la TRM guardada ({valor, fecha}) o, si no hay, con TRM_RESPALDO.
export function usdAPesos(usd, trm) { return Math.round(usd * (trm && trm.valor ? trm.valor : TRM_RESPALDO)); }
