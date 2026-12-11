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

// ─── Cálculos (puros: mismo estado + misma fecha = mismo resultado; no modifican el estado) ──────────
// Plataforma de un instrumento, con id fijo: 'trii', 'bc' o 'nu' (se deduce del nombre de la plataforma).
export function plataformaDe(i) { return i.plataforma.startsWith('Trii') ? 'trii' : i.plataforma.startsWith('Bancolombia') ? 'bc' : 'nu'; }
// Reservado para el préstamo: comprometido mientras el préstamo no se haya entregado.
export function esReservado(st, i) { return !!i.reservaPrestamo && !(st.prestamo && st.prestamo.entregado); }
export function reservadoTotal(st) { return st.instrumentos.filter(i => esReservado(st, i)).reduce((s, i) => s + i.valorActual, 0); }
// Portafolio invertido: excluye lo reservado para el préstamo.
export function totalInstrumentos(st) { return st.instrumentos.filter(i => !esReservado(st, i)).reduce((s, i) => s + i.valorActual, 0); }
export function prestamoCapital(st) { return st.prestamo ? st.prestamo.capital : 0; }
export function patrimonioLiquido(st) { return st.instrumentos.reduce((s, i) => s + i.valorActual, 0) + st.fe.actual; }
export function patrimonioTotal(st) { return patrimonioLiquido(st) + prestamoCapital(st); }
export function totalPlataforma(st, g) { return st.instrumentos.filter(i => plataformaDe(i) === g).reduce((s, i) => s + i.valorActual, 0); }
// Fotos de saldo de un instrumento que siguen vigentes (sin las anuladas), y la última.
export function histVigente(i) { return (i.hist || []).filter(h => !h.anulado); }
export function ultimoHist(i) { const h = histVigente(i); return h[h.length - 1]; }
export function instrumentosActivos(st) { return st.instrumentos.filter(i => i.estado !== 'cerrado' && !(i.cerrar && i.valorActual === 0)); }
export function instrumentosCerrados(st) { return st.instrumentos.filter(i => i.estado === 'cerrado' || (i.cerrar && i.valorActual === 0)); }
// Ganancia que reporta la plataforma: {v, pct, fuente} o null.
export function gananciaDe(i) {
  if (i.ganancia != null) return {v: i.ganancia, pct: i.pctPlataforma, fuente:'plataforma'};
  const ult = ultimoHist(i);
  if (ult && ult.pct != null) { const inv = ult.valor / (1 + ult.pct / 100); return {v: ult.valor - inv, pct: ult.pct, fuente:'plataforma'}; }
  return null;
}
// La última actualización de Claude que sigue vigente: {fecha, detalle} o null. Las anteriores al canal del Drive solo
// dejaron su id (empieza con la fecha) en patches.
export function ultimaActualizacionClaude(st) {
  const l = (st.parchesLog || []).filter(r => !r.anulado && !r.sinAplicar).sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
  const u = l[l.length - 1];
  const previas = (st.patches || []).filter(id => !(st.parchesLog || []).some(r => r.id === id)).map(id => (/^(\d{4}-\d{2}-\d{2})/.exec(id) || [])[1]).filter(Boolean).sort();
  const f = previas[previas.length - 1];
  if (u && (!f || u.fecha >= f)) return {fecha: u.fecha, detalle: u.detalle};
  if (f) return {fecha: f, detalle: 'Actualización anterior al canal del Drive'};
  return null;
}

// Puntos para las gráficas del historial, sin depender de la forma interna del estado:
//   [{fecha, instrumento, valor, tipo, aprox, fuente, plataforma?, cierre?}] ordenados por fecha e instrumento.
//   tipo 'instrumento': cada foto de saldo vigente (instrumento = su id; plataforma = trii|bc|nu). Al cerrarse, un
//     punto con valor 0 y cierre: true. aprox = valor estimado (p. ej. snapshot prorrateado).
//   tipo 'fondo_emergencia': el saldo del fondo después de cada movimiento (el último de cada día).
//   tipo 'prestamo': el capital vigente del préstamo, en su fecha de actualización o de entrega.
export function puntosHistorial(st) {
  const out = [];
  (st.instrumentos || []).forEach(i => {
    const hs = histVigente(i).slice().sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
    hs.forEach(h => {
      const p = {fecha: h.fecha, instrumento: i.id, valor: h.cierre ? 0 : h.valor, tipo: 'instrumento', aprox: !!h.aprox, fuente: h.fuente || '', plataforma: plataformaDe(i)};
      if (h.cierre) p.cierre = true;
      out.push(p);
    });
  });
  const fe = [];
  (st.feMovs || []).filter(m => m.saldo != null && !m.anulado && m.fecha).slice().sort((a, b) => a.fecha.localeCompare(b.fecha)).forEach(m => {
    const p = {fecha: m.fecha, instrumento: 'fondo_emergencia', valor: m.saldo, tipo: 'fondo_emergencia', aprox: false, fuente: m.nota || ''};
    if (fe.length && fe[fe.length - 1].fecha === p.fecha) fe[fe.length - 1] = p; else fe.push(p);
  });
  out.push(...fe);
  const pr = st.prestamo;
  const fp = pr && (pr.actualizado || pr.fechaEntrega);
  if (pr && pr.capital > 0 && fp) out.push({fecha: fp, instrumento: 'prestamo', valor: pr.capital, tipo: 'prestamo', aprox: false, fuente: pr.fuente || ''});
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.instrumento.localeCompare(b.instrumento));
}

// Revisa que un estado tenga la forma esperada. Devuelve una lista de errores legibles ([] = está bien).
// No arregla nada. La usa quien guarda historial, para no guardar un estado roto.
export function validar(st) {
  const e = [];
  const num = v => typeof v === 'number' && isFinite(v);
  const dia = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
  if (!st || typeof st !== 'object' || Array.isArray(st)) return ['el estado no es un objeto'];
  if (!num(st.v)) e.push('falta el número de versión del estado (v)');
  else if (st.v < VERSION_ESTADO) e.push(`el estado es de una versión anterior (v${st.v}); se esperaba v${VERSION_ESTADO}`);
  if (typeof st.updatedAt !== 'string' || isNaN(new Date(st.updatedAt).getTime())) e.push('falta la fecha de actualización (updatedAt) o no es válida');
  LISTAS.forEach(k => { if (!Array.isArray(st[k])) e.push(`"${k}" debería ser una lista`); });
  if (!st.fe || !num(st.fe.actual)) e.push('el saldo del fondo de emergencia (fe.actual) no es un número');
  if (st.prestamo && st.prestamo.capital != null && !num(st.prestamo.capital)) e.push('el capital del préstamo no es un número');
  const ids = new Set();
  (Array.isArray(st.instrumentos) ? st.instrumentos : []).forEach((i, k) => {
    const q = `instrumento ${k + 1}${i && i.id ? ' (' + i.id + ')' : ''}: `;
    if (!i || typeof i !== 'object') { e.push(q + 'no es un objeto'); return; }
    if (typeof i.id !== 'string' || !i.id) e.push(q + 'no tiene id');
    else if (ids.has(i.id)) e.push(q + 'id repetido'); else ids.add(i.id);
    if (typeof i.nombre !== 'string' || !i.nombre) e.push(q + 'no tiene nombre');
    if (typeof i.plataforma !== 'string' || !i.plataforma) e.push(q + 'no tiene plataforma');
    if (!num(i.valorActual)) e.push(q + 'el saldo actual no es un número');
    if (i.hist != null && !Array.isArray(i.hist)) e.push(q + 'el historial no es una lista');
    (Array.isArray(i.hist) ? i.hist : []).forEach((h, j) => {
      if (!h || !dia(h.fecha)) e.push(q + `la foto de saldo ${j + 1} no tiene fecha AAAA-MM-DD`);
      else if (!num(h.valor)) e.push(q + `la foto de saldo del ${h.fecha} no tiene un valor numérico`);
    });
  });
  (Array.isArray(st.feMovs) ? st.feMovs : []).forEach((m, k) => {
    if (!m || !dia(m.fecha)) e.push(`movimiento ${k + 1} del fondo de emergencia: sin fecha AAAA-MM-DD`);
  });
  (Array.isArray(st.gastosLog) ? st.gastosLog : []).forEach((g, k) => {
    const q = `gasto ${k + 1}${g && g.id ? ' (' + g.id + ')' : ''}: `;
    if (!g || !dia(g.fecha)) e.push(q + 'sin fecha AAAA-MM-DD');
    else if (!num(g.valor)) e.push(q + 'el valor no es un número');
  });
  if (!st.presupuestos || typeof st.presupuestos !== 'object' || Array.isArray(st.presupuestos)) e.push('"presupuestos" debería ser un objeto por mes');
  else Object.keys(st.presupuestos).forEach(m => {
    const b = st.presupuestos[m], q = `presupuesto ${m}: `;
    if (!/^\d{4}-\d{2}$/.test(m)) e.push(q + 'el mes no tiene forma AAAA-MM');
    if (!b || !Array.isArray(b.cats)) e.push(q + 'sin lista de rubros');
    if (!b || !Array.isArray(b.ingresos)) e.push(q + 'sin lista de ingresos');
  });
  return e;
}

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
