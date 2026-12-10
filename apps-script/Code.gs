/**
 * Conector de Finanzas (Google Apps Script).
 * Corre en TU cuenta de Google: lee tu Gmail cada hora, extrae eventos
 * (Trii, Nu, Bancolombia) y los expone a la app. También guarda una copia
 * del estado de la app (respaldo + sincronización entre dispositivos)
 * y te envía un resumen semanal por correo.
 *
 * Instalación (una sola vez): ver README.md
 */

var LOOKBACK_DAYS = 45;      // ventana de búsqueda en cada escaneo
var EVENTS_KEEP_DAYS = 90;   // eventos recientes que se sirven a la app (más que la ventana de búsqueda, para no repetirlos)
var TZ = 'America/Bogota';
var EVENTS_FILE = 'finanzas-events.json';
var STATE_FILE = 'finanzas-state.json';
// Respaldos y retención (todo lo que sale de la retención va a la papelera del Drive, nunca se borra para siempre)
var BACKUP_FOLDER = 'finanzas-respaldos';
var EVENTS_FOLDER = 'finanzas-eventos';
var KEEP_DAILY_DAYS = 30;      // respaldos diarios de los últimos 30 días; antes de eso, el último de cada mes
var KEEP_CONFLICT_DAYS = 180;  // copias de conflicto

// ───────────────────────── Instalación ─────────────────────────
function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('TOKEN')) p.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('scan').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('weeklyDigest').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(18).create();
  scan();
  Logger.log('TOKEN (pégalo en la app, Configuración): ' + p.getProperty('TOKEN'));
}

// ───────────────────────── Escaneo de Gmail ─────────────────────────
function scan() {
  var stored = readJson_(EVENTS_FILE, { events: [] });
  var seen = {};
  stored.events.forEach(function (e) { seen[e.id] = true; });
  var fresh = [];

  var sources = [
    { q: 'from:comunicaciones@trii.co', parse: parseTrii_ },
    { q: 'from:nu@nu.com.co', parse: parseNu_ },
    { q: 'from:alertasynotificaciones@an.notificacionesbancolombia.com', parse: parseBancolombia_ }
  ];

  sources.forEach(function (src) {
    var threads = GmailApp.search(src.q + ' newer_than:' + LOOKBACK_DAYS + 'd', 0, 100);
    threads.forEach(function (th) {
      th.getMessages().forEach(function (m) {
        var id = m.getId();
        if (seen[id]) return;
        var d = m.getDate();
        var ev = null;
        try { ev = src.parse(m.getSubject(), m.getPlainBody()); } catch (err) { ev = null; }
        if (!ev) return;
        ev.id = id;
        ev.ts = d.toISOString();
        ev.fecha = Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
        fresh.push(ev);
        seen[id] = true;
      });
    });
  });

  // Una sola vez: lo que ya había en el archivo de eventos pasa también al archivo mensual permanente.
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('EVENTS_ARCHIVED')) { archivarEventos_(stored.events); p.setProperty('EVENTS_ARCHIVED', '1'); }
  if (fresh.length) archivarEventos_(fresh);

  // El archivo que lee la app guarda los últimos 90 días (ya no se corta por cantidad).
  var desde = new Date(Date.now() - EVENTS_KEEP_DAYS * 86400000).toISOString();
  var all = stored.events.concat(fresh).filter(function (x) { return x.ts >= desde; });
  all.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
  stored.events = all;
  stored.scannedAt = new Date().toISOString();
  writeJson_(EVENTS_FILE, stored);
  limpiezaDiaria_();
}

// Archivo permanente de eventos: finanzas-eventos/eventos_AAAA-MM.json, sin repetidos.
function archivarEventos_(events) {
  var porMes = {};
  events.forEach(function (e) { var m = String(e.fecha || e.ts || '').slice(0, 7); if (m) (porMes[m] = porMes[m] || []).push(e); });
  var carpeta = carpeta_(EVENTS_FOLDER, 'EVENTS_FOLDER_ID');
  Object.keys(porMes).forEach(function (m) {
    var nombre = 'eventos_' + m + '.json';
    var f = archivoEnCarpeta_(carpeta, nombre);
    var data = { mes: m, events: [] };
    if (f) { try { data = JSON.parse(f.getBlob().getDataAsString()); } catch (e) { /* se reescribe */ } }
    var ids = {};
    data.events.forEach(function (e) { ids[e.id] = true; });
    var antes = data.events.length;
    porMes[m].forEach(function (e) { if (!ids[e.id]) { data.events.push(e); ids[e.id] = true; } });
    if (data.events.length === antes && f) return;
    data.events.sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
    if (f) f.setContent(JSON.stringify(data)); else carpeta.createFile(nombre, JSON.stringify(data), MimeType.PLAIN_TEXT);
  });
}

// Trii: depósitos y órdenes completadas
function parseTrii_(subject, body) {
  if (/Dep[oó]sito aprobado/i.test(subject)) {
    var m = body.match(/Monto\s+\$?\s*([\d.,]+)/);
    return { tipo: 'trii_deposito', monto: m ? parseUS_(m[1]) : null, detalle: 'Depósito Trii' };
  }
  var c = subject.match(/(compra|venta) de ([A-Z0-9]+) fue completada/i);
  if (c) {
    var shares = body.match(/N[uú]mero de acciones\s+(\d+)/);
    var total = body.match(/Monto total\s+([\d.,]+)\s*COP/);
    return {
      tipo: /compra/i.test(c[1]) ? 'trii_compra' : 'trii_venta',
      monto: total ? parseUS_(total[1]) : null,
      detalle: c[2] + (shares ? ' · ' + shares[1] + ' acc.' : '')
    };
  }
  return null; // otros correos de Trii se ignoran
}

// Nu: apertura y vencimiento de CDT
function parseNu_(subject, body) {
  if (/Invertiste en un CDT Nu/i.test(subject)) {
    var m = body.match(/tus \$([\d.,]+) estar[aá]n creciendo a una tasa de ([\d,]+)% efectiva anual por (\d+) d[ií]as/);
    return {
      tipo: 'nu_cdt_apertura',
      monto: m ? parseCO_(m[1]) : null,
      detalle: m ? 'CDT ' + m[3] + ' días al ' + m[2] + '% EA' : 'CDT Nu'
    };
  }
  if (/disponible el dinero de tu CDT/i.test(subject)) {
    var t = body.match(/Recibiste en total \$([\d.,]+)/);
    return { tipo: 'nu_cdt_vencimiento', monto: t ? parseCO_(t[1]) : null, detalle: 'CDT vencido, dinero disponible' };
  }
  return null;
}

// Bancolombia: transferencias/pagos recibidos y enviados
function parseBancolombia_(subject, body) {
  var text = body.replace(/\s+/g, ' ');
  var m = text.match(/Recibiste un pago .*? de (.+?) por \$([\d.,]+)/i);
  if (m) return { tipo: 'bc_ingreso', monto: parseBC_(m[2]), detalle: m[1].trim() };
  m = text.match(/Recibiste una transferencia por \$([\d.,]+) de (.+?) en tu cuenta/i);
  if (m) return { tipo: 'bc_ingreso', monto: parseBC_(m[1]), detalle: m[2].trim() };
  m = text.match(/transferiste \$([\d.,]+) a la llave \d+ .*? a (.+?) el \d/i);
  if (m) return { tipo: 'bc_egreso', monto: parseBC_(m[1]), detalle: 'Transferencia a ' + m[2].trim() };
  m = text.match(/pagaste \$([\d.,]+) por codigo QR/i);
  if (m) return { tipo: 'bc_egreso', monto: parseBC_(m[1]), detalle: 'Pago QR' };
  return null;
}

// Formatos numéricos observados en cada fuente
function parseUS_(s) { return parseFloat(String(s).replace(/,/g, '')); }                      // 1,234 · 1,234.5
function parseCO_(s) { return parseFloat(String(s).replace(/\./g, '').replace(',', '.')); }   // 1.234,56
function parseBC_(s) { return parseFloat(String(s).replace(/,/g, '')); }                      // 1234.00 · 5678

// ───────────────────────── API para la app ─────────────────────────
// Estado en el Drive: finanzas-state.json = { state, rev, savedAt, device, pushId }.
// Un archivo sin "rev" (formato anterior) cuenta como versión 0.
//
// Subida (POST, action 'push' o sin action):
//  - Con baseRev (app nueva): se acepta solo si baseRev == rev actual. Si no, se rechaza, lo que llegó se guarda
//    como copia de conflicto y se devuelve el estado vigente. keepPrevious: antes de escribir, la versión del Drive
//    se guarda como copia de conflicto (cuando el usuario elige conservar lo de su equipo).
//  - Sin baseRev (app vieja del celular): regla anterior por updatedAt; lo rechazado también queda como copia.
// POST action 'conflicto': solo guarda una copia de conflicto (lo de un equipo que el usuario decidió descartar).
// POST action 'parche' / GET action=parches: actualizaciones de Claude (ver la sección de parches más abajo).
// Cada subida lleva pushId; las últimas quedan registradas para que la app confirme con un GET (action=rev)
// si no puede leer la respuesta del POST.
var CONFLICT_FOLDER = 'finanzas-conflictos';
var MAX_PUSHES = 10;

function doGet(e) {
  if (!authOk_(e.parameter.token)) return json_({ error: 'token' });
  var action = e.parameter.action || 'events';
  if (action === 'events') {
    var data = readJson_(EVENTS_FILE, { events: [] });
    var since = e.parameter.since || '';
    var evs = data.events.filter(function (x) { return !since || x.ts > since; });
    return json_({ events: evs, scannedAt: data.scannedAt || null });
  }
  if (action === 'parches') return json_({ parches: leerParches_() });   // la app vieja nunca lo pide
  var cur = leerEstado_().data;
  var extra = { aviso: avisoDuplicados_(), ultimoRespaldo: ultimoRespaldo_() };   // campos nuevos: la app vieja los ignora
  if (action === 'state') return json_(assign_({ state: cur.state || null, rev: cur.rev || 0, savedAt: cur.savedAt || null, device: cur.device || null }, extra));
  if (action === 'rev') return json_(assign_({ rev: cur.rev || 0, savedAt: cur.savedAt || null, device: cur.device || null, pushes: pushes_() }, extra));
  if (action === 'respaldos') return json_(assign_({ respaldos: listarRespaldos_(), ultimaLimpieza: leerProp_('LAST_PRUNE') }, extra));
  return json_({ ok: true });
}
function assign_(a, b) { Object.keys(b).forEach(function (k) { a[k] = b[k]; }); return a; }
function leerProp_(k) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(k) || 'null'); } catch (e) { return null; } }

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ error: 'json' }); }
  if (!authOk_(body.token)) return json_({ error: 'token' });
  // Leer la versión, compararla y escribir es una sola operación: dos subidas a la vez no se pisan.
  var lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (err) { return json_({ error: 'ocupado' }); }
  try {
    return json_(handlePost_(body));
  } finally {
    lock.releaseLock();
  }
}

function handlePost_(body) {
  var device = body.device || 'app-vieja';
  if (body.action === 'conflicto') {
    if (!body.state) return { error: 'sin estado' };
    guardarConflicto_(body.state, null, device, body.motivo || 'copia');
    return registrarPush_(body.pushId, { ok: true });
  }
  if (body.action === 'parche') return guardarParche_(body.parche);
  if (!body.state) return { error: 'sin estado' };
  var cur = leerEstado_().data;
  var curRev = cur.rev || 0;

  if (body.baseRev === undefined || body.baseRev === null) {   // app vieja: regla anterior por updatedAt
    var curTs = cur.state && cur.state.updatedAt ? cur.state.updatedAt : '';
    if (!curTs || (body.state.updatedAt || '') >= curTs) {
      escribirEstado_(body.state, curRev + 1, device, body.pushId, cur);
      return registrarPush_(body.pushId, { ok: true, rev: curRev + 1 });
    }
    guardarConflicto_(body.state, curRev, device, 'rechazado-mas-viejo');
    return registrarPush_(body.pushId, { ok: false, conflict: true, rev: curRev });
  }

  if (body.baseRev !== curRev) {
    guardarConflicto_(body.state, body.baseRev, device, 'rechazado-version-' + body.baseRev + '-de-' + curRev);
    var r = registrarPush_(body.pushId, { ok: false, conflict: true, rev: curRev });
    r.state = cur.state || null;
    return r;
  }
  if (body.keepPrevious && cur.state) guardarConflicto_(cur.state, curRev, cur.device || 'drive', 'reemplazado-por-' + device);
  escribirEstado_(body.state, curRev + 1, device, body.pushId, cur);
  return registrarPush_(body.pushId, { ok: true, rev: curRev + 1 });
}

// ───────────────────────── Actualizaciones de Claude (parches) ─────────────────────────
// finanzas-parches.json = { parches: [ {id, fecha, detalle, fuente, ops:[...], recibido} ] }. Solo crece: un parche
// no se edita ni se borra; para corregirlo se envía otro con la operación "anular". El conector NO toca el estado:
// la app aplica cada parche una sola vez y lo sube como cualquier cambio (versión, bloqueo, respaldos, conflictos).
// Un parche es DATOS, no código: solo las operaciones de abajo, y cada cifra lleva fuente y fecha.
var PATCHES_FILE = 'finanzas-parches.json';
var OPS_PARCHE = {
  saldo_instrumento: { req: { id: 's', valor: 'n' }, opt: { ganancia: 'n', pct: 'n', rentAnual: 'n', nota: 's' } },
  saldo_fe:          { req: { valor: 'n' }, opt: { nota: 's' } },
  resumen_trii:      { req: { total: 'n' }, opt: { twr: 'n', rendimiento: 'n', nota: 's' } },
  prestamo:          { req: { capital: 'n' }, opt: { tasaMensual: 'n', porEntregar: 'n', entregado: 'b', fechaEntrega: 'd', pagares: 'pagares', nota: 's' } },
  cerrar_instrumento:{ req: { id: 's' }, opt: { nota: 's' } },
  nuevo_instrumento: { req: { id: 's', nombre: 's', plataforma: 's', valor: 'n' }, opt: { clase: 's', ico: 's', benchmark: 's', proximo: 's', nota: 's' } },
  anular:            { req: { parche: 's', motivo: 's' }, opt: {} }
};
function leerParches_() {
  var d = readJson_(PATCHES_FILE, { parches: [] });
  return d && Array.isArray(d.parches) ? d.parches : [];
}
function esFecha_(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T12:00:00Z').getTime()); }
function esTexto_(v) { return typeof v === 'string' && v.trim().length > 0 && v.length <= 500; }
function tipoOk_(t, v) {
  if (t === 'n') return typeof v === 'number' && isFinite(v);
  if (t === 's') return esTexto_(v);
  if (t === 'b') return typeof v === 'boolean';
  if (t === 'd') return esFecha_(v);
  if (t === 'pagares') return Array.isArray(v) && v.every(function (x) {
    return x && esTexto_(x.nro) && typeof x.capital === 'number' && isFinite(x.capital) && esFecha_(x.firma) && esFecha_(x.vence) &&
      (x.nota === undefined || esTexto_(x.nota)) && Object.keys(x).every(function (k) { return ['nro', 'capital', 'firma', 'vence', 'nota'].indexOf(k) >= 0; });
  });
  return false;
}
// Devuelve la lista de errores (vacía si el parche es válido). "existentes" son los parches ya guardados.
function validarParche_(p, existentes) {
  var err = [];
  if (!p || typeof p !== 'object') return ['el parche no es un objeto'];
  if (typeof p.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$/.test(p.id)) err.push('id inválido');
  if (!esFecha_(p.fecha)) err.push('fecha del parche inválida (AAAA-MM-DD)');
  if (!esTexto_(p.detalle)) err.push('falta el detalle');
  if (!esTexto_(p.fuente)) err.push('falta la fuente del parche');
  Object.keys(p).forEach(function (k) { if (['id', 'fecha', 'detalle', 'fuente', 'ops'].indexOf(k) < 0) err.push('campo desconocido en el parche: ' + k); });
  if (!Array.isArray(p.ops) || !p.ops.length || p.ops.length > 50) { err.push('ops debe tener entre 1 y 50 operaciones'); return err; }
  existentes = existentes || [];
  p.ops.forEach(function (op, i) {
    var q = 'op ' + (i + 1) + ': ';
    var def = op && OPS_PARCHE[op.tipo];
    if (!def) { err.push(q + 'operación no permitida (' + (op && op.tipo) + ')'); return; }
    if (!esFecha_(op.fecha)) err.push(q + 'falta la fecha (AAAA-MM-DD)');
    if (op.tipo !== 'anular' && !esTexto_(op.fuente)) err.push(q + 'falta la fuente');
    Object.keys(def.req).forEach(function (k) { if (!tipoOk_(def.req[k], op[k])) err.push(q + 'campo ' + k + ' falta o es inválido'); });
    Object.keys(op).forEach(function (k) {
      if (k === 'tipo' || k === 'fecha' || k === 'fuente' || def.req[k]) return;
      if (!def.opt[k]) err.push(q + 'campo desconocido: ' + k);
      else if (!tipoOk_(def.opt[k], op[k])) err.push(q + 'campo ' + k + ' inválido');
    });
    if ((op.tipo === 'saldo_instrumento' || op.tipo === 'saldo_fe' || op.tipo === 'nuevo_instrumento') && op.valor < 0) err.push(q + 'el saldo no puede ser negativo');
    if (op.tipo === 'anular') {
      var obj = existentes.filter(function (x) { return x.id === op.parche; })[0];
      if (!obj) err.push(q + 'no existe el parche ' + op.parche);
      else if ((obj.ops || []).some(function (o) { return o.tipo === 'anular'; })) err.push(q + 'no se puede anular una anulación');
      else if (existentes.some(function (x) { return (x.ops || []).some(function (o) { return o.tipo === 'anular' && o.parche === op.parche; }); })) err.push(q + 'el parche ' + op.parche + ' ya está anulado');
    }
  });
  return err;
}
function guardarParche_(p) {
  var lista = leerParches_();
  var igual = p && lista.filter(function (x) { return x.id === p.id; })[0];
  if (igual) {
    var a = JSON.parse(JSON.stringify(igual)); delete a.recibido;
    return JSON.stringify(a) === JSON.stringify(p) ? { ok: true, duplicado: true, id: p.id, total: lista.length }
      : { ok: false, error: 'ya existe un parche con ese id y otro contenido' };
  }
  var err = validarParche_(p, lista);
  if (err.length) return { ok: false, error: 'parche inválido', errores: err };
  var nuevo = JSON.parse(JSON.stringify(p));
  nuevo.recibido = new Date().toISOString();
  lista.push(nuevo);   // solo se agrega al final: nada de lo anterior cambia
  writeJson_(PATCHES_FILE, { parches: lista });
  return { ok: true, id: p.id, total: lista.length };
}

// ───────────────────────── Archivo de estado ─────────────────────────
// Se elige entre los finanzas-state.json que NO están en la papelera. Si hay más de uno, se usa el de mayor rev
// (empate: el modificado más recientemente), los otros no se tocan y queda un aviso para la app y el correo.
function leerEstado_() {
  var p = PropertiesService.getScriptProperties();
  var cands = [], it = DriveApp.getFilesByName(STATE_FILE);
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var data = null;
    try { data = JSON.parse(f.getBlob().getDataAsString()); } catch (e) { data = null; }
    cands.push({ file: f, data: data || { state: null }, rev: (data && data.rev) || 0, mod: f.getLastUpdated().getTime() });
  }
  if (!cands.length) { p.deleteProperty('STATE_DUPLICADOS'); return { file: null, data: { state: null } }; }
  cands.sort(function (a, b) { return (b.rev - a.rev) || (b.mod - a.mod); });
  var elegido = cands[0];
  p.setProperty('STATE_FILE_ID', elegido.file.getId());
  if (cands.length > 1) {
    p.setProperty('STATE_DUPLICADOS', JSON.stringify({
      cantidad: cands.length, elegido: elegido.file.getId(), revElegido: elegido.rev,
      otros: cands.slice(1).map(function (c) { return { id: c.file.getId(), rev: c.rev, modificado: new Date(c.mod).toISOString() }; })
    }));
  } else p.deleteProperty('STATE_DUPLICADOS');
  return elegido;
}
function avisoDuplicados_() {
  var d = leerProp_('STATE_DUPLICADOS');
  if (!d) return null;
  return 'Hay ' + d.cantidad + ' archivos ' + STATE_FILE + ' en el Drive (fuera de la papelera). Se usa el de versión ' + d.revElegido +
    '; los otros no se tocaron. Revisa cuál sobra y muévelo a la papelera.';
}

// Escribe el estado nuevo y los respaldos del día (máximo 2 por día, en finanzas-respaldos):
//  respaldo_AAAA-MM-DD_antes.json → cómo estaba ANTES del primer cambio del día (se crea una sola vez)
//  respaldo_AAAA-MM-DD.json       → cómo quedó después del último cambio del día (se reemplaza en cada cambio)
function escribirEstado_(state, rev, device, pushId, prev) {
  var nuevo = { state: state, rev: rev, savedAt: new Date().toISOString(), device: device, pushId: pushId || null };
  var s = JSON.stringify(nuevo);
  var actual = leerEstado_().file;
  if (actual) actual.setContent(s);
  else PropertiesService.getScriptProperties().setProperty('STATE_FILE_ID', DriveApp.createFile(STATE_FILE, s, MimeType.PLAIN_TEXT).getId());
  respaldar_(nuevo, prev);
}
function respaldar_(nuevo, prev) {
  var dia = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var carpeta = carpeta_(BACKUP_FOLDER, 'BACKUP_FOLDER_ID');
  if (prev && prev.state && !archivoEnCarpeta_(carpeta, 'respaldo_' + dia + '_antes.json'))
    carpeta.createFile('respaldo_' + dia + '_antes.json', JSON.stringify(prev), MimeType.PLAIN_TEXT);
  var fin = archivoEnCarpeta_(carpeta, 'respaldo_' + dia + '.json');
  if (fin) fin.setContent(JSON.stringify(nuevo)); else carpeta.createFile('respaldo_' + dia + '.json', JSON.stringify(nuevo), MimeType.PLAIN_TEXT);
}
function listarRespaldos_() {
  var out = [], it = carpeta_(BACKUP_FOLDER, 'BACKUP_FOLDER_ID').getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    out.push({ nombre: f.getName(), tamano: f.getSize(), modificado: f.getLastUpdated().toISOString() });
  }
  out.sort(function (a, b) { return a.nombre < b.nombre ? 1 : -1; });
  return out;
}
function ultimoRespaldo_() {
  var todos = listarRespaldos_();
  var l = todos.filter(function (r) { return !/_antes\.json$/.test(r.nombre); });
  return l.length ? { nombre: l[0].nombre, modificado: l[0].modificado, total: todos.length } : null;
}

// ───────────────────────── Retención (una vez al día, desde scan) ─────────────────────────
//  Respaldos: todo lo de los últimos 30 días; antes de eso, solo el último de cada mes.
//  Copias de conflicto: 180 días. Lo que sale va a la papelera (recuperable 30 días), no se borra para siempre.
function limpiezaDiaria_() {
  var p = PropertiesService.getScriptProperties();
  var hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var ult = leerProp_('LAST_PRUNE');
  if (ult && ult.fecha === hoy) return;
  var corte = Utilities.formatDate(new Date(Date.now() - KEEP_DAILY_DAYS * 86400000), TZ, 'yyyy-MM-dd');
  var corteConf = Utilities.formatDate(new Date(Date.now() - KEEP_CONFLICT_DAYS * 86400000), TZ, 'yyyy-MM-dd');
  var papelera = 0;

  var viejos = [], it = carpeta_(BACKUP_FOLDER, 'BACKUP_FOLDER_ID').getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var m = /^respaldo_(\d{4}-\d{2}-\d{2})(_antes)?\.json$/.exec(f.getName());
    if (m && m[1] < corte) viejos.push({ f: f, fecha: m[1], antes: !!m[2] });
  }
  // Por mes se conserva el último respaldo de fin de día (o el último "antes" si el mes solo tiene de esos).
  var guardar = {};
  viejos.forEach(function (v) {
    var mes = v.fecha.slice(0, 7), g = guardar[mes];
    var mejor = !g || (g.antes && !v.antes) || (g.antes === v.antes && v.fecha > g.fecha);
    if (mejor) guardar[mes] = v;
  });
  viejos.forEach(function (v) { if (guardar[v.fecha.slice(0, 7)] !== v) { v.f.setTrashed(true); papelera++; } });

  var ic = carpeta_(CONFLICT_FOLDER, 'CONFLICT_FOLDER_ID').getFiles();
  while (ic.hasNext()) {
    var c = ic.next();
    if (c.isTrashed()) continue;
    var mc = /^conflicto_(\d{4}-\d{2}-\d{2})_/.exec(c.getName());
    if (mc && mc[1] < corteConf) { c.setTrashed(true); papelera++; }
  }
  p.setProperty('LAST_PRUNE', JSON.stringify({ fecha: hoy, enviadosAPapelera: papelera }));
}

// ───────────────────────── Carpetas fijas ─────────────────────────
// Se crean una sola vez y se reutilizan por su ID (no por nombre).
function carpeta_(nombre, prop) {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty(prop);
  if (id) { try { var d = DriveApp.getFolderById(id); if (!d.isTrashed()) return d; } catch (e) { /* borrada: se crea otra */ } }
  var f = DriveApp.createFolder(nombre);
  p.setProperty(prop, f.getId());
  return f;
}
function archivoEnCarpeta_(carpeta, nombre) {
  var it = carpeta.getFilesByName(nombre);
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f; }
  return null;
}

function pushes_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PUSHES') || '[]'); } catch (e) { return []; }
}
function registrarPush_(pushId, res) {
  if (pushId) {
    var list = pushes_();
    list.push({ pushId: String(pushId), ok: !!res.ok, conflict: !!res.conflict, rev: res.rev == null ? null : res.rev, at: new Date().toISOString() });
    PropertiesService.getScriptProperties().setProperty('PUSHES', JSON.stringify(list.slice(-MAX_PUSHES)));
  }
  return res;
}

// Copias de conflicto: siempre en la misma carpeta (se guarda su ID), con fecha y equipo en el nombre.
function limpiarNombre_(s) { return String(s || 'desconocido').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || 'desconocido'; }
function guardarConflicto_(state, rev, device, motivo) {
  var nombre = 'conflicto_' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd_HH-mm-ss') + '_' + limpiarNombre_(device) + '_' + limpiarNombre_(motivo) + '.json';
  var contenido = JSON.stringify({ state: state, rev: rev, device: device, motivo: motivo, guardado: new Date().toISOString() });
  carpeta_(CONFLICT_FOLDER, 'CONFLICT_FOLDER_ID').createFile(nombre, contenido, MimeType.PLAIN_TEXT);
}

function authOk_(t) {
  var real = PropertiesService.getScriptProperties().getProperty('TOKEN');
  return !!real && t === real;
}

// ───────────────────────── Resumen semanal por correo ─────────────────────────
function weeklyDigest() {
  var st = leerEstado_().data.state;
  var ev = readJson_(EVENTS_FILE, { events: [] }).events;
  var since = new Date(Date.now() - 7 * 86400000).toISOString();
  var week = ev.filter(function (x) { return x.ts > since; });
  var lines = ['Resumen semanal de tus finanzas', ''];
  if (st && st.lastSnapshotDate) {
    var days = Math.floor((Date.now() - new Date(st.lastSnapshotDate + 'T12:00:00').getTime()) / 86400000);
    lines.push('Último snapshot de saldos: ' + st.lastSnapshotDate + ' (hace ' + days + ' días)');
    if (days > 14) lines.push('→ Abre la app y haz el Snapshot rápido (3 números).');
  } else {
    lines.push('La app aún no ha sincronizado su estado. Ábrela una vez con el conector configurado.');
  }
  var rs = listarRespaldos_(), ur = ultimoRespaldo_(), aviso = avisoDuplicados_();
  lines.push('Respaldos en el Drive (' + BACKUP_FOLDER + '): ' + rs.length + (ur ? ' · último ' + ur.nombre.replace(/^respaldo_|\.json$/g, '') : ' · ninguno todavía'));
  if (aviso) lines.push('⚠ ' + aviso);
  lines.push('', 'Movimientos detectados esta semana: ' + week.length);
  week.forEach(function (x) {
    lines.push('- ' + x.fecha + ' · ' + x.tipo + (x.monto ? ' · $' + Math.round(x.monto).toLocaleString('es-CO') : '') + ' · ' + (x.detalle || ''));
  });
  MailApp.sendEmail(Session.getActiveUser().getEmail(), 'Finanzas · resumen semanal', lines.join('\n'));
}

// ───────────────────────── Utilidades de Drive ─────────────────────────
function readJson_(name, fallback) {
  var it = DriveApp.getFilesByName(name);
  if (!it.hasNext()) return fallback;
  try { return JSON.parse(it.next().getBlob().getDataAsString()); } catch (e) { return fallback; }
}
function writeJson_(name, obj) {
  var it = DriveApp.getFilesByName(name);
  var s = JSON.stringify(obj);
  if (it.hasNext()) it.next().setContent(s); else DriveApp.createFile(name, s, MimeType.PLAIN_TEXT);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
