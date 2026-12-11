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

// ─── Estado ──────────────────────────────────────────────────────────────
// La forma del estado es la de index.html v8. cfg es local de cada equipo (URL, token, sincronización): nunca se sube.
const copia = x => JSON.parse(JSON.stringify(x));   // igual que el código original (no structuredClone)
const LISTAS = ['historial','movimientos','eventosVistos','gastosLog','instrumentos','feMovs','patches','parchesLog'];

// Estado vacío de un equipo nuevo, con la fecha recibida.
export function estadoInicial(ahora) {
  return {
    v: VERSION_ESTADO,
    updatedAt: ahora.toISOString(),
    month: mesDe(ahora),
    fe: {actual: 0, meta: 0, lastUpdate: null},
    feMovs: [],
    prestamo: {capital: 0, tasaMensual: 0, porEntregar: 0, entregado: false, fechaEntrega: null, pagares: []},
    metas: {a: 0, b: 0},
    aporteEstimadoAcumulacion: 0,
    instrumentos: [],
    lastSnapshotDate: null,
    historial: [],
    trii: null,
    movimientos: [],
    eventosVistos: [],
    patches: [],
    parchesLog: [],
    //  baseRev: versión del Drive de la que parte este equipo (null = nunca sincronizado con versiones)
    //  remoteRev: última versión del Drive confirmada · dirty: hay cambios sin subir · userDirty: alguno lo hizo el usuario
    cfg: {feedUrl:'', token:'', lastSync:null, lastError:null, lastEventTs:'', device:'', baseRev:null, remoteRev:null, dirty:false, userDirty:false, editSeq:0, keepPrevious:false, pushError:null, lastPush:null},
    lastUserEdit: null,
    presupuestos: {},
    gastosLog: [],
  };
}
// true si el equipo no tiene datos propios.
export function estadoVacio(st) { return !(st.instrumentos || []).length && !(st.gastosLog || []).length && !st.lastUserEdit && !(st.fe && st.fe.actual); }
// true si el estado es de una versión anterior a la actual (la app ya no lo convierte: se guarda aparte).
export function esVersionAnterior(st) { return !!st && (st.v || 0) < VERSION_ESTADO; }
// Completa un estado con los campos que le falten. Devuelve una copia: no modifica lo que recibe.
// "ahora" solo se usa si al estado le faltan updatedAt o month.
export function normalizar(s, ahora) {
  s = copia(s);
  const d = estadoInicial(ahora);
  const out = Object.assign({}, d, s);
  out.cfg = Object.assign({}, d.cfg, s.cfg || {});
  out.metas = Object.assign({}, d.metas, s.metas || {});
  out.fe = Object.assign({}, d.fe, s.fe || {});
  out.prestamo = Object.assign({}, d.prestamo, s.prestamo || {});
  LISTAS.forEach(k => { if (!Array.isArray(out[k])) out[k] = d[k]; });
  if (!out.presupuestos || typeof out.presupuestos !== 'object') out.presupuestos = {};
  return out;
}
// Lleva un estado guardado al formato actual. Sin efectos: devuelve una copia y repetirla no cambia nada.
// Uno de una versión anterior no se convierte: queda un estado vacío que conserva la configuración del equipo
// (para tomar los datos del Drive) y quien lo usa guarda el anterior aparte (ver crearCore().cargar).
export function migrar(s, ahora) {
  if (!esVersionAnterior(s)) return normalizar(s, ahora);
  const d = estadoInicial(ahora);
  d.cfg = Object.assign(d.cfg, copia(s.cfg || {}), {baseRev: null, dirty: false, userDirty: false});
  return normalizar(d, ahora);
}
// Copia para subir al Drive: sin la URL, el token ni el estado de la sincronización.
export function estadoParaSubir(st) { const c = copia(st); c.cfg = {}; return c; }

// ─── Operaciones que necesitan almacén, hora o ids ───────────────────────
// almacen: {leer(nombre) → texto|null, escribir(nombre, texto)} con nombres 'estado', 'previo' y 'conflicto'.
// ahora: () → Date. nuevoId: () → texto único (el mismo generador que usa quien llama, para no repetir ids).
// Nada aquí escribe por su cuenta: solo cargar() (copia de una versión anterior, como siempre) y guardarLocal().
export function crearCore({ almacen, ahora, nuevoId } = {}) {
  ahora = ahora || (() => { throw new Error('crearCore: falta ahora'); });
  return {
    // Lee el estado guardado. Si es de una versión anterior, lo guarda intacto como 'previo' y devuelve uno vacío.
    cargar() {
      let guardado = null;
      try { guardado = JSON.parse(almacen.leer('estado') || 'null'); } catch (e) { guardado = null; }
      if (guardado && !esVersionAnterior(guardado)) return {estado: normalizar(guardado, ahora()), versionAnterior: false};
      if (guardado) {
        try { almacen.escribir('previo', JSON.stringify({guardado: ahora().toISOString(), state: guardado})); } catch (e) {}
        return {estado: migrar(guardado, ahora()), versionAnterior: true};
      }
      return {estado: normalizar(estadoInicial(ahora()), ahora()), versionAnterior: false};
    },
    guardarLocal(st) { almacen.escribir('estado', JSON.stringify(st)); },
    // El usuario cambió algo en la app (no el conector ni el cierre automático).
    marcarEditado(st) { st.lastUserEdit = ahora().toISOString(); st.cfg.userDirty = true; },
    // Hubo un cambio de datos: queda pendiente de subir. (Guardar y subir lo decide quien llama.)
    marcarCambio(st) { st.updatedAt = ahora().toISOString(); st.cfg.dirty = true; st.cfg.editSeq = (st.cfg.editSeq || 0) + 1; },
  };
}
