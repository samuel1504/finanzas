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

// ─── Presupuesto (puras) ─────────────────────────────────────────────────
// Modelo:
//  presupuestos['AAAA-MM'] = {ingresos:[{id,name,valor,recibido,autoEv}], cats:[{id,emoji,name,grupo,plan,fijo,link,usd,planNormal,excepciones}]}
//  gastosLog = [{id, fecha:'AAAA-MM-DD', cat, valor, desc, origen:'manual'|'fijo'|'migrado', auto?}]
//  Un rubro "fijo" se marca pagado creando un gasto con origen 'fijo' en ese mes. Si el rubro tiene enlace
//  (fe → fondo de emergencia; inst:<id> → instrumento), el pago suma al saldo y deshacerlo lo resta.
const sumar = (a, f) => a.reduce((t, x) => t + (+f(x) || 0), 0);
// Plantilla base genérica (todo en $0). Solo se usa si no hay ningún presupuesto: los reales llegan del Drive.
export function basePresupuesto() {
  const c = (id, emoji, name, grupo, extra) => Object.assign({id, emoji, name, grupo, plan: 0, fijo:false, link:null}, extra || {});
  return {
    ingresos: [],
    cats: [
      c('vivienda','🏠','Vivienda y servicios','nec',{fijo:true}),
      c('suscripciones','☁️','Suscripciones','nec',{fijo:true}),
      c('transporte','🚗','Transporte','nec',{fijo:true}),
      c('efectivo','💵','Efectivo para consumo','gus',{fijo:true}),
      c('comida','🍔','Comida y domicilios','gus'),
      c('diversion','🎉','Salidas y diversión','gus'),
      c('otro','📦','Otros','gus'),
      c('fe','🛟','Fondo de emergencia','aho',{fijo:true, link:'fe'}),
      c('inversion','📈','Inversión','aho',{fijo:true}),
    ],
  };
}
// Copia de un presupuesto para otro mes: ingresos sin recibir; cada rubro a su valor normal (planNormal) salvo las
// excepciones de ese mes (excepciones['AAAA-MM']).
export function copiarPresupuesto(b, destMes) {
  const c = copia(b);
  c.ingresos.forEach(i => { i.recibido = false; delete i.autoEv; });
  if (destMes) c.cats.forEach(x => {
    if (x.excepciones && x.excepciones[destMes] != null) x.plan = x.excepciones[destMes];
    else if (x.planNormal != null) x.plan = x.planNormal;
  });
  return c;
}
export function mesesConPresupuesto(st) { return Object.keys(st.presupuestos || {}).sort(); }
export function presupuestoDe(st, m) { return st.presupuestos[m] || null; }
// El último presupuesto anterior a m (o el más reciente si no hay anteriores): {mes, b} o null.
export function presupuestoReferencia(st, m) {
  const ks = mesesConPresupuesto(st);
  const prev = ks.filter(k => k < m);
  const k = prev.length ? prev[prev.length - 1] : ks[ks.length - 1];
  return k ? {mes:k, b:st.presupuestos[k]} : null;
}
export function gastosDelMes(st, m) { return st.gastosLog.filter(g => (g.fecha || '').slice(0, 7) === m); }
export function realCat(st, m, cid) { return sumar(gastosDelMes(st, m).filter(g => g.cat === cid), g => g.valor); }
// El gasto que marca pagado un rubro fijo en el mes, o undefined.
export function pagoFijo(st, m, cid) { return st.gastosLog.find(g => g.origen === 'fijo' && g.cat === cid && (g.fecha || '').slice(0, 7) === m); }
export function totalesPlan(b) {
  const ing = sumar(b.ingresos, r => r.valor), g = {nec:0, gus:0, aho:0};
  b.cats.forEach(c => g[c.grupo] += (+c.plan || 0));
  return {ing, plan: g.nec + g.gus + g.aho, g};
}
// Aporte mensual al fondo de emergencia según el presupuesto del mes en curso (st.month).
export function feMensual(st) { const b = presupuestoDe(st, st.month); const c = b && b.cats.find(x => x.link === 'fe'); return c && c.plan > 0 ? c.plan : 0; }
// Rubro fijo del aporte a Trii en un presupuesto: el enlazado a un instrumento de Trii o, si no hay, el de id inv_trii.
export function rubroAporteTrii(st, b) {
  const deTrii = x => { if (!x.link || !x.link.startsWith('inst:')) return false; const i = st.instrumentos.find(n => n.id === x.link.slice(5)); return !!i && (i.plataforma || '').startsWith('Trii'); };
  return b.cats.find(x => x.fijo && deTrii(x)) || b.cats.find(x => x.fijo && x.id === 'inv_trii') || null;
}

// ─── Parches de Claude (finanzas-parches.json en el Drive) ─────────────────
export function agregarFotoHistorial(o, fuente, fecha) {
  const g = p => o.instrumentos.filter(i => i.estado !== 'cerrado' && (i.plataforma || '').startsWith(p)).reduce((s, i) => s + i.valorActual, 0);
  const trii = g('Trii'), bc = g('Bancolombia'), nu = g('Nu') + g('Tránsito');
  const h = {fecha, trii, bc, nu, fe: o.fe.actual, sinFE: trii + bc + nu, fuente};
  const k = o.historial.findIndex(x => x.fecha === fecha);
  if (k >= 0) o.historial[k] = h; else o.historial.push(h);
  o.historial.sort((a, b) => a.fecha < b.fecha ? -1 : 1);
}

// ─── Actualizaciones de Claude que llegan por el Drive (finanzas-parches.json, etapa 3.2b) ───
// Cada parche es DATOS: {id, fecha, detalle, fuente, ops:[...]}. Se aplica una sola vez por estado (st.patches) como un
// cambio automático, y se sube con la versión del Drive: pasa por el bloqueo, los respaldos y las copias de conflicto.
// Ninguna operación borra: cada cifra entra al historial con su fuente y fecha; un dato más viejo que el último
// registrado queda en el historial sin cambiar el saldo. "anular" revierte el efecto de otro parche y deja rastro;
// un parche anulado no se vuelve a aplicar. st.parchesLog guarda lo necesario para revertir.
export const OPS_PARCHE = ['saldo_instrumento','saldo_fe','resumen_trii','prestamo','cerrar_instrumento','nuevo_instrumento','anular'];
export function parcheValido(p) {
  return p && typeof p.id === 'string' && Array.isArray(p.ops) && p.ops.length > 0 &&
    p.ops.every(op => op && OPS_PARCHE.includes(op.tipo) && /^\d{4}-\d{2}-\d{2}$/.test(op.fecha || '') && (op.tipo === 'anular' || (op.fuente || '').trim()));
}
function aplicarParchesEn(st, lista, cuando) {
  if (!Array.isArray(lista)) return 0;
  st.patches = Array.isArray(st.patches) ? st.patches : [];
  st.parchesLog = Array.isArray(st.parchesLog) ? st.parchesLog : [];
  const anulados = {};
  lista.forEach(p => p && (p.ops || []).forEach(op => { if (op && op.tipo === 'anular') anulados[op.parche] = {por: p.id, motivo: op.motivo, fecha: op.fecha}; }));
  let n = 0;
  lista.forEach(p => {
    if (!parcheValido(p) || st.patches.includes(p.id)) return;
    st.patches.push(p.id); n++;
    st.parchesLog = st.parchesLog.filter(r => r.id !== p.id);
    const reg = {id: p.id, fecha: p.fecha, detalle: p.detalle, fuente: p.fuente, aplicado: cuando(), efectos: []};
    st.parchesLog.push(reg);
    if (anulados[p.id] && !p.ops.some(op => op.tipo === 'anular')) { reg.anulado = anulados[p.id]; reg.sinAplicar = true; return; }   // nunca se aplica
    p.ops.forEach((op, k) => reg.efectos.push(aplicarOpParche(st, p.id, op, k)));
    agregarFotoHistorial(st, 'Actualización de Claude ' + p.fecha, p.fecha);
  });
  return n;
}
function aplicarOpParche(st, pid, op, k) {
  const ef = {tipo: op.tipo};
  const ins = id => st.instrumentos.find(x => x.id === id);
  const ordenar = i => i.hist.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
  if (op.tipo === 'saldo_instrumento') {
    const i = ins(op.id); ef.id = op.id;
    if (!i) { ef.omitida = 'no existe el instrumento'; return ef; }
    i.hist = i.hist || [];
    const ult = ultimoHist(i);
    const h = {fecha: op.fecha, valor: op.valor, fuente: op.fuente, parche: pid};
    if (op.ganancia != null) h.ganancia = op.ganancia;
    if (op.pct != null) h.pct = op.pct;
    i.hist.push(h); ordenar(i);
    if (ult && op.fecha < ult.fecha) { ef.soloHistorial = true; return ef; }
    ef.prev = {valorActual: i.valorActual, valorAnterior: i.valorAnterior, aportesPeriodo: i.aportesPeriodo, aportesEstimados: i.aportesEstimados,
      ganancia: i.ganancia, pctPlataforma: i.pctPlataforma, rentAnual: i.rentAnual, estimado: i.estimado, aprox: i.aprox};
    const inv = x => x && x.ganancia != null ? x.valor - x.ganancia : null;
    const a = inv(ult), b = inv(h);
    i.valorAnterior = i.valorActual; i.valorActual = op.valor;
    i.aportesPeriodo = a != null && b != null ? Math.round(b - a) : 0; i.aportesEstimados = a != null && b != null;
    i.estimado = false; i.aprox = false;
    if (op.ganancia != null) { i.ganancia = op.ganancia; i.pctPlataforma = op.pct != null ? op.pct : null; }
    if (op.rentAnual != null) i.rentAnual = op.rentAnual;
    ef.valor = op.valor;
  } else if (op.tipo === 'saldo_fe') {
    const id = 'p_' + pid + '_' + k;
    if (st.fe.lastUpdate && op.fecha < st.fe.lastUpdate) {
      st.feMovs.push({id, fecha: op.fecha, tipo:'saldo', monto: 0, saldo: op.valor, nota: op.fuente + ' · dato anterior al último registrado (no cambia el saldo)', parche: pid});
      ef.soloHistorial = true; return ef;
    }
    ef.prev = {actual: st.fe.actual, lastUpdate: st.fe.lastUpdate};
    const dif = op.valor - st.fe.actual;
    st.fe.actual = op.valor; st.fe.lastUpdate = op.fecha;
    st.feMovs.push({id, fecha: op.fecha, tipo:'saldo', monto: dif, saldo: op.valor, nota: op.fuente, parche: pid});
    ef.valor = op.valor; ef.mov = id;
  } else if (op.tipo === 'resumen_trii') {
    const nuevo = {fecha: op.fecha, total: op.total, twr: op.twr != null ? op.twr : null, rendimiento: op.rendimiento != null ? op.rendimiento : null, fuente: op.fuente, parche: pid};
    st.triiHist = Array.isArray(st.triiHist) ? st.triiHist : [];
    if (st.trii && st.trii.fecha > op.fecha) { st.triiHist.push(nuevo); ef.soloHistorial = true; return ef; }
    ef.prev = st.trii ? JSON.parse(JSON.stringify(st.trii)) : null;
    if (st.trii) st.triiHist.push(st.trii);
    st.trii = nuevo;
  } else if (op.tipo === 'prestamo') {
    const pr = st.prestamo = st.prestamo || {capital: 0};
    const hist = pr.hist = Array.isArray(pr.hist) ? pr.hist : [];
    const campos = ['capital','tasaMensual','porEntregar','entregado','fechaEntrega','pagares'];
    const nuevo = {}; campos.forEach(c => { if (op[c] !== undefined) nuevo[c] = JSON.parse(JSON.stringify(op[c])); });
    if (pr.actualizado && op.fecha < pr.actualizado) { hist.push(Object.assign({fecha: op.fecha, fuente: op.fuente, parche: pid, soloHistorial: true}, nuevo)); ef.soloHistorial = true; return ef; }
    const prev = {}; campos.concat(['fuente','actualizado','parche']).forEach(c => { if (pr[c] !== undefined) prev[c] = JSON.parse(JSON.stringify(pr[c])); });
    hist.push(Object.assign({reemplazadoEl: op.fecha, por: pid}, prev));
    ef.prev = prev;
    Object.assign(pr, nuevo, {fuente: op.fuente, actualizado: op.fecha, parche: pid});
  } else if (op.tipo === 'cerrar_instrumento') {
    const i = ins(op.id); ef.id = op.id;
    if (!i || i.estado === 'cerrado') { ef.omitida = i ? 'ya estaba cerrado' : 'no existe el instrumento'; return ef; }
    ef.prev = {estado: i.estado, cerrado: i.cerrado, valorActual: i.valorActual, valorAnterior: i.valorAnterior};
    (i.hist = i.hist || []).push({fecha: op.fecha, valor: i.valorActual, fuente: op.fuente, parche: pid, cierre: true});
    i.estado = 'cerrado'; i.cerrado = op.fecha.slice(0, 7); i.valorAnterior = i.valorActual; i.valorActual = 0; i.cerradoPor = pid;
  } else if (op.tipo === 'nuevo_instrumento') {
    ef.id = op.id;
    if (ins(op.id)) { ef.omitida = 'ya existe un instrumento con ese id'; return ef; }
    st.instrumentos.push({id: op.id, nombre: op.nombre, tipo: op.clase || 'fondo', plataforma: op.plataforma, ico: op.ico || '📈', estado:'activo',
      valorActual: op.valor, valorAnterior: 0, aportesPeriodo: 0, benchmark: op.benchmark || '', proximo: op.proximo || '', creadoPor: pid,
      hist: [{fecha: op.fecha, valor: op.valor, fuente: op.fuente, parche: pid}]});
  } else if (op.tipo === 'anular') {
    ef.parche = op.parche;
    const obj = st.parchesLog.find(r => r.id === op.parche);
    if (!obj) { ef.omitida = 'el parche no estaba aplicado en este estado'; return ef; }
    if (obj.anulado && !obj.sinAplicar) { ef.omitida = 'ya estaba anulado'; return ef; }
    obj.anulado = {por: pid, motivo: op.motivo, fecha: op.fecha};
    ef.revertidos = obj.efectos.slice().reverse().filter(e => revertirEfecto(st, obj.id, e, pid, op)).length;
  }
  return ef;
}
// Revierte un efecto solo si lo que puso el parche sigue vigente; si después hubo otro dato, ese se respeta.
// Nada se borra: lo del parche queda marcado como anulado y la reversión queda registrada.
function revertirEfecto(st, objId, e, pid, op) {
  const nota = 'Anulado por ' + pid + ': ' + op.motivo;
  if (e.omitida) return false;
  const i = e.id ? st.instrumentos.find(x => x.id === e.id) : null;
  if (e.tipo === 'saldo_instrumento' && i) {
    (i.hist || []).forEach(h => { if (h.parche === objId) { h.anulado = true; h.notaAnulacion = nota; } });
    if (e.soloHistorial || i.valorActual !== e.valor) return false;
    Object.assign(i, e.prev); return true;
  }
  if (e.tipo === 'saldo_fe') {
    (st.feMovs || []).forEach(m => { if (m.parche === objId) { m.anulado = true; m.notaAnulacion = nota; } });
    if (e.soloHistorial || st.fe.actual !== e.valor) return false;
    const dif = e.prev.actual - st.fe.actual;
    st.fe.actual = e.prev.actual; st.fe.lastUpdate = e.prev.lastUpdate;
    st.feMovs.push({id: 'p_' + pid + '_rev_' + objId, fecha: op.fecha, tipo:'anulado', monto: dif, saldo: st.fe.actual, nota, parche: pid});
    return true;
  }
  if (e.tipo === 'resumen_trii') {
    (st.triiHist || []).forEach(t => { if (t.parche === objId) t.anulado = true; });
    if (e.soloHistorial || !st.trii || st.trii.parche !== objId) return false;
    st.triiHist.push(Object.assign({}, st.trii, {anulado: true, notaAnulacion: nota}));
    st.trii = e.prev; return true;
  }
  if (e.tipo === 'prestamo') {
    const pr = st.prestamo;
    (pr.hist || []).forEach(h => { if (h.parche === objId) h.anulado = true; });
    if (e.soloHistorial || pr.parche !== objId) return false;
    const actual = {}; ['capital','tasaMensual','porEntregar','entregado','fechaEntrega','pagares','fuente','actualizado','parche'].forEach(c => { if (pr[c] !== undefined) actual[c] = pr[c]; delete pr[c]; });
    pr.hist.push(Object.assign({anuladoEl: op.fecha, nota}, actual));
    Object.assign(pr, e.prev); return true;
  }
  if (e.tipo === 'cerrar_instrumento' && i) {
    if (i.cerradoPor !== objId) return false;
    (i.hist || []).forEach(h => { if (h.parche === objId) { h.anulado = true; h.notaAnulacion = nota; } });
    delete i.cerradoPor; Object.assign(i, e.prev); return true;
  }
  if (e.tipo === 'nuevo_instrumento') {
    const n = st.instrumentos.find(x => x.id === e.id);
    if (!n || n.creadoPor !== objId || n.estado === 'cerrado') return false;
    n.hist.push({fecha: op.fecha, valor: 0, fuente: nota, parche: pid, cierre: true});
    n.valorAnterior = n.valorActual; n.valorActual = 0; n.estado = 'cerrado'; n.cerrado = op.fecha.slice(0, 7); n.anulado = true;
    return true;
  }
  return false;
}

// ─── Sincronización con el Drive: la decisión (pura) ──────────────────────
// El Drive guarda un número de versión (rev). Cada equipo recuerda de cuál partió (cfg.baseRev); el conector solo
// acepta una subida que parta de la versión vigente. Esta función solo DECIDE qué hacer con el estado del Drive
// (remoto, versión rev) frente al del equipo; no pregunta, no guarda y no sube:
//   'subir'     el Drive está vacío: hay que subir lo de este equipo (baseRev = rev, dirty = true)
//   'iguales'   el equipo nunca se sincronizó con versiones pero ya es igual al Drive (baseRev = rev, sin pendientes)
//   'adoptar'   tomar el estado del Drive (equipo sin datos propios, o solo con cambios automáticos)
//   'conflicto' hay cambios del usuario aquí y el Drive también cambió: el usuario elige
//   'nada'      nadie más cambió el Drive
export function decidirSincronizacion(st, remoto, rev) {
  const c = st.cfg;
  if (c.baseRev == null) {                       // este equipo nunca se sincronizó con versiones
    if (!remoto) return 'subir';                 // Drive vacío: se sube lo de aquí
    if (!st.lastUserEdit) return 'adoptar';      // equipo sin datos propios (p. ej. nuevo)
    if (remoto.updatedAt === st.updatedAt) return 'iguales';
    return 'conflicto';
  }
  if (rev === c.baseRev) return 'nada';          // nadie más cambió el Drive
  if (!remoto) return 'subir';                   // el Drive se vació: se vuelve a subir lo de aquí
  if (!c.userDirty) return 'adoptar';            // aquí solo hubo cambios automáticos: se rehacen sobre lo del Drive
  return 'conflicto';
}

// ─── Cliente del conector (Apps Script) ──────────────────────────────────
// Recibe la URL, el token y la función fetch (no los busca en ningún lado). El token solo viaja al conector:
// nunca se incluye en los mensajes de error que arma este cliente.
export function crearConector({ url, token, fetch: pedir }) {
  // GET con parámetros: {action, ...}. Devuelve el JSON del conector (que puede traer {error}).
  const consultar = params => {
    const q = new URLSearchParams({token, ...params}).toString();
    return pedir(url + (url.includes('?') ? '&' : '?') + q).then(r => r.json());
  };
  // POST. Devuelve la respuesta, o null si no se pudo leer (p. ej. el navegador no deja leerla por CORS).
  const enviar = async body => {
    let r;
    try { r = await pedir(url, {method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify(body)}); }
    catch (e) { return null; }
    try { return await r.json(); } catch (e) { return null; }
  };
  const version = () => consultar({action:'rev'});
  return {
    consultar,
    estado: () => consultar({action:'state'}),
    eventos: desde => consultar({action:'events', since: desde || ''}),
    parches: () => consultar({action:'parches'}),
    version,
    // Sube el estado partiendo de baseRev. null = no se pudo leer la respuesta (confirmar con confirmarSubida).
    subir: ({baseRev, device, pushId, keepPrevious, state}) => enviar({token, baseRev, device, pushId, keepPrevious: !!keepPrevious, state}),
    // Guarda una copia de conflicto en el Drive (no cambia el estado vigente).
    guardarConflicto: ({device, motivo, pushId, state}) => enviar({token, action:'conflicto', device, motivo, pushId, state}),
    // Plan B si la respuesta de subir no se pudo leer: busca el pushId en la versión del Drive.
    async confirmarSubida(pushId) {
      const v = await version();
      if (v.error) throw new Error(v.error);
      const p = (v.pushes || []).find(x => x.pushId === pushId);
      if (!p) throw new Error('el Drive no confirmó la subida');
      return p;
    },
  };
}

// ─── Operaciones que necesitan almacén, hora o ids ───────────────────────
// almacen: {leer(nombre) → texto|null, escribir(nombre, texto)} con nombres 'estado', 'previo' y 'conflicto'.
// ahora: () → Date. nuevoId: () → texto único (el mismo generador que usa quien llama, para no repetir ids).
// Nada aquí escribe por su cuenta: solo cargar() (copia de una versión anterior, como siempre) y guardarLocal().
// alPagarEnDolares(gasto, rubro): opcional; se llama al marcar pagado un rubro en dólares (la página pide la TRM del día).
export function crearCore({ almacen, ahora, nuevoId, alPagarEnDolares } = {}) {
  ahora = ahora || (() => { throw new Error('crearCore: falta ahora'); });
  let contador = 0;
  nuevoId = nuevoId || (() => 'i' + (ahora().getTime() + contador++).toString(36));
  const hoy = () => fechaISO(ahora()), mesActual = () => mesDe(ahora());

  function registrarMovFE(st, tipo, monto, fecha, nota) {
    st.feMovs.push({id: nuevoId(), fecha: fecha || hoy(), tipo, monto, saldo: st.fe.actual, nota: nota || ''});
  }
  // Efecto de un pago fijo (o de deshacerlo, con valor negativo) sobre el fondo de emergencia o un instrumento.
  function aplicarEnlace(st, link, valor, fecha, desc) {
    if (!link) return;
    if (link === 'fe') {
      st.fe.actual += valor; st.fe.lastUpdate = hoy();
      registrarMovFE(st, valor > 0 ? 'aporte' : 'anulacion', valor, fecha, desc);
    } else if (link.startsWith('inst:')) {
      const ins = st.instrumentos.find(i => i.id === link.slice(5));
      if (ins) { ins.valorActual += valor; ins.aportesPeriodo += valor; }
    }
  }
  function asegurarPresupuesto(st, m) {
    if (!st.presupuestos[m]) { const r = presupuestoReferencia(st, m); st.presupuestos[m] = r ? copiarPresupuesto(r.b, m) : basePresupuesto(m); }
    return st.presupuestos[m];
  }
  // Marca pagado un rubro fijo del mes m. Devuelve el gasto creado, o null si no existe o ya estaba pagado.
  function pagarFijo(st, m, cid, opts) {
    const b = presupuestoDe(st, m); const c = b && b.cats.find(x => x.id === cid);
    if (!c || pagoFijo(st, m, cid)) return null;
    const fecha = m === mesActual() ? hoy() : (m < mesActual() ? m + '-28' : m + '-01');
    const g = {id: nuevoId(), fecha, cat: cid, valor: c.usd ? usdAPesos(c.usd, st.trm) : c.plan, desc: 'Pago fijo del mes', origen:'fijo'};
    if (opts && opts.auto) { g.auto = true; g.desc = 'Marcado solo por el conector'; }
    st.gastosLog.push(g);
    aplicarEnlace(st, c.link, g.valor, fecha, c.name + ' · ' + nombreMes(m));
    if (c.usd && alPagarEnDolares) alPagarEnDolares(g, c);
    return g;
  }
  // Borra un gasto; si era un pago fijo, deshace su efecto en el saldo enlazado. Devuelve {g, i} o null.
  function quitarGasto(st, gid) {
    const i = st.gastosLog.findIndex(x => x.id === gid);
    if (i < 0) return null;
    const g = st.gastosLog[i];
    st.gastosLog.splice(i, 1);
    if (g.origen === 'fijo') {
      const b = presupuestoDe(st, (g.fecha || '').slice(0, 7));
      const c = b && b.cats.find(x => x.id === g.cat);
      if (c) aplicarEnlace(st, c.link, -g.valor, hoy(), 'Se desmarcó ' + c.name);
    }
    return {g, i};
  }
  function registrarMovimiento(st, m) {
    st.movimientos.unshift({id: m.id || 'm' + ahora().getTime(), ts: m.ts || ahora().toISOString(), ...m});   // sin tope: es el historial
  }
  return {
    registrarMovFE, aplicarEnlace, asegurarPresupuesto, pagarFijo, quitarGasto, registrarMovimiento,
    // Al abrir en un mes nuevo: el mes en curso pasa a ser el nuevo y, si no tiene presupuesto, se crea copiando el
    // último. Devuelve true si cambió algo (quien llama decide guardar).
    cierreDeMes(st) {
      let changed = false;
      if (st.month !== mesActual()) { st.month = mesActual(); changed = true; }
      if (!st.presupuestos[st.month]) { asegurarPresupuesto(st, st.month); changed = true; }
      return changed;
    },
    // Reglas automáticas con los eventos del correo (solo para eventos de meses con presupuesto):
    //  - Depósito en Trii >= aporte planeado → marca pagado el aporte a Trii de ese mes.
    //  - Ingreso en Bancolombia con monto igual a un ingreso pendiente → lo marca recibido.
    // Un evento ya aplicado se reconoce por las DOS fuentes: eventosVistos y los movimientos guardados (si una app
    // vieja recorta una de las dos listas, la otra evita aplicarlo dos veces). Devuelve cuántos eventos eran nuevos.
    // Toma el estado del Drive conservando la configuración de este equipo (el mismo objeto cfg). Devuelve el estado nuevo.
    adoptarRemoto(st, remoto, rev) {
      const cfg = st.cfg, parches = (remoto.patches || []).length;
      const nuevo = normalizar(remoto, ahora()); nuevo.cfg = cfg;
      cfg.baseRev = rev; cfg.remoteRev = rev; cfg.userDirty = false; cfg.keepPrevious = false;
      cfg.dirty = (nuevo.patches || []).length !== parches;   // si se aplicaron actualizaciones de Claude, hay que subirlas
      cfg.lastEventTs = '';                                    // vuelve a pedir los eventos; los ya vistos se ignoran
      return nuevo;
    },
    // Copia en el equipo de lo que se descartó en un conflicto.
    guardarCopiaConflicto(estadoSubible) { almacen.escribir('conflicto', JSON.stringify({guardado: ahora().toISOString(), state: estadoSubible})); },
    // Aplica las actualizaciones de Claude que llegan por el Drive (cada una una sola vez). Devuelve cuántas eran nuevas.
    aplicarParches(st, lista) { return aplicarParchesEn(st, lista, () => ahora().toISOString()); },
    aplicarEventos(st, events) {
      const seen = new Set(st.eventosVistos);
      st.movimientos.forEach(m => { if (m.id) seen.add(m.id); });
      let nuevos = 0;
      events.slice().sort((a, b) => a.ts < b.ts ? -1 : 1).forEach(ev => {
        if (seen.has(ev.id)) return;
        seen.add(ev.id); nuevos++;
        const mes = (ev.fecha || '').slice(0, 7);
        const b = presupuestoDe(st, mes);
        let auto = false;
        if (b && ev.tipo === 'trii_deposito' && ev.monto) {
          const c = rubroAporteTrii(st, b);
          if (c && !pagoFijo(st, mes, c.id) && ev.monto >= c.plan) { pagarFijo(st, mes, c.id, {auto: ev.id}); auto = true; }
        }
        if (b && ev.tipo === 'bc_ingreso' && ev.monto) {
          const i = b.ingresos.find(x => !x.recibido && Math.abs(x.valor - ev.monto) < 1);
          if (i) { i.recibido = true; i.autoEv = ev.id; auto = true; }
        }
        registrarMovimiento(st, {id: ev.id, ts: ev.ts, tipo: ev.tipo, monto: ev.monto, detalle: ev.detalle, fecha: ev.fecha, auto});
        if (!st.cfg.lastEventTs || ev.ts > st.cfg.lastEventTs) st.cfg.lastEventTs = ev.ts;
      });
      st.eventosVistos = Array.from(seen);   // sin tope (son solo ids)
      return nuevos;
    },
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
