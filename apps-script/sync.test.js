// Pruebas del respaldo con versiones del conector (Code.gs) con el Drive simulado.
// Uso: node apps-script/sync.test.js
const { createGas } = require('./gas-mock');
let fails = 0;
const check = (cond, label, extra) => { console.log((cond ? 'OK   ' : 'FAIL ') + label + (!cond && extra !== undefined ? ' ' + JSON.stringify(extra) : '')); if (!cond) fails++; };
const st = (marca, updatedAt) => ({ v: 8, updatedAt, marca });

// 1) Formato anterior (sin rev) cuenta como versión 0
{
  const g = createGas();
  g.setStateFile({ state: st('celular', '2026-12-09T10:00:00Z') });
  const r = g.get({ action: 'state' });
  check(r.rev === 0 && r.state.marca === 'celular', 'archivo sin versión se lee como versión 0', r);
  check(g.get({ action: 'rev' }).rev === 0, 'action=rev en archivo viejo = 0');
}

// 2) App vieja (sin baseRev): regla por updatedAt; lo rechazado queda como copia
{
  const g = createGas();
  g.setStateFile({ state: st('drive', '2026-12-09T10:00:00Z') });
  const ok = g.post({ state: st('celular-nuevo', '2026-12-09T11:00:00Z') });
  check(ok.ok && ok.rev === 1 && g.stateFile().state.marca === 'celular-nuevo' && g.stateFile().rev === 1, 'app vieja con estado más nuevo: se acepta y pasa a versión 1', ok);
  const no = g.post({ state: st('celular-viejo', '2026-12-08T09:00:00Z') });
  check(!no.ok && no.conflict && g.stateFile().state.marca === 'celular-nuevo', 'app vieja con estado más viejo: no pisa el Drive', no);
  const c = g.conflicts();
  check(c.length === 1 && c[0].data.state.marca === 'celular-viejo' && /_app-vieja_rechazado-mas-viejo\.json$/.test(c[0].name), 'lo rechazado de la app vieja queda como copia de conflicto', c.map(x => x.name));
}

// 3) App nueva sobre archivo viejo: baseRev 0 se acepta
{
  const g = createGas();
  g.setStateFile({ state: st('drive', '2026-12-09T10:00:00Z') });
  const r = g.post({ baseRev: 0, device: 'Windows-ab12', pushId: 'p1', state: st('pc', '2026-12-01T00:00:00Z') });
  check(r.ok && r.rev === 1 && g.stateFile().state.marca === 'pc' && g.stateFile().device === 'Windows-ab12', 'baseRev 0 sobre archivo sin versión: se acepta (versión 1)', r);
}

// 4) Versión vieja: se rechaza, se guarda lo que llegó y se devuelve el estado vigente
{
  const g = createGas();
  g.setStateFile({ state: st('A1', '2026-12-09T10:00:00Z'), rev: 5 });
  const r = g.post({ baseRev: 4, device: 'iPhone-zz99', pushId: 'p2', state: st('B1', '2026-12-09T12:00:00Z') });
  check(!r.ok && r.conflict && r.rev === 5 && r.state.marca === 'A1', 'baseRev viejo: conflicto con el estado vigente', r);
  check(g.stateFile().rev === 5 && g.stateFile().state.marca === 'A1', 'conflicto: el Drive no cambia');
  const c = g.conflicts();
  check(c.length === 1 && c[0].data.state.marca === 'B1' && /^conflicto_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_iPhone-zz99_rechazado-version-4-de-5\.json$/.test(c[0].name), 'copia de conflicto con fecha y equipo en el nombre', c.map(x => x.name));
}

// 5) keepPrevious: la versión del Drive queda como copia antes de reemplazarla
{
  const g = createGas();
  g.setStateFile({ state: st('A1', '2026-12-09T10:00:00Z'), rev: 5, device: 'iPhone-zz99' });
  const r = g.post({ baseRev: 5, device: 'Windows-ab12', keepPrevious: true, pushId: 'p3', state: st('B1', '2026-12-09T12:00:00Z') });
  const c = g.conflicts();
  check(r.ok && r.rev === 6 && g.stateFile().state.marca === 'B1', 'keepPrevious: escribe la versión 6');
  check(c.length === 1 && c[0].data.state.marca === 'A1' && /_iPhone-zz99_reemplazado-por-Windows-ab12\.json$/.test(c[0].name), 'keepPrevious: la versión reemplazada queda como copia', c.map(x => x.name));
}

// 6) Bloqueo: dos subidas casi simultáneas con la misma base → una gana, la otra queda como conflicto
{
  const g = createGas();
  g.setStateFile({ state: st('base', '2026-12-09T10:00:00Z'), rev: 3 });
  g.log.length = 0;
  const a = g.post({ baseRev: 3, device: 'equipoA', pushId: 'pa', state: st('A', '2026-12-09T11:00:00Z') });
  const b = g.post({ baseRev: 3, device: 'equipoB', pushId: 'pb', state: st('B', '2026-12-09T11:00:01Z') });
  check(a.ok && a.rev === 4 && !b.ok && b.conflict && b.rev === 4, 'dos subidas con la misma base: la primera gana, la segunda es conflicto', [a, b]);
  check(g.stateFile().state.marca === 'A' && g.conflicts().some(c => c.data.state.marca === 'B'), 'nada se pierde: B queda como copia de conflicto');
  // Cada subida lee, compara y escribe (estado, respaldos, copias) DENTRO del bloqueo, y lo suelta al final.
  let dentro = false, fuera = [], pares = 0;
  g.log.forEach(x => {
    if (x === 'lock') { dentro = true; pares++; } else if (x === 'unlock') dentro = false;
    else if (!dentro && (x.includes('finanzas-state') || x.startsWith('conflict:') || x.startsWith('file:respaldo'))) fuera.push(x);
  });
  check(pares === 2 && !fuera.length && g.log.includes('write:finanzas-state.json') && g.log.some(x => x.startsWith('conflict:')), 'lectura, comparación y escritura ocurren dentro del bloqueo', { fuera, log: g.log });
  check(!g.lockState.held, 'el bloqueo queda libre');
  // Bloqueo ocupado: no se escribe nada y la app recibe un error
  g.lockState.failNext = true;
  const c = g.post({ baseRev: 4, device: 'equipoC', pushId: 'pc', state: st('C', '2026-12-09T11:00:02Z') });
  check(c.error === 'ocupado' && g.stateFile().state.marca === 'A' && g.stateFile().rev === 4, 'bloqueo ocupado: error y el Drive no cambia', c);
}

// 7) Carpeta fija de conflictos: se crea una vez y se reutiliza por ID
{
  const g = createGas();
  g.setStateFile({ state: st('x', '2026-12-09T10:00:00Z'), rev: 1 });
  g.post({ baseRev: 0, device: 'e1', state: st('y', 'z') });
  g.post({ baseRev: 0, device: 'e2', state: st('w', 'z') });
  g.post({ action: 'conflicto', device: 'e3', motivo: 'descartado', state: st('v', 'z') });
  const ids = new Set(g.conflicts().map(c => c.folderId));
  const cf = g.folders.filter(d => d.name === 'finanzas-conflictos');
  check(cf.length === 1 && ids.size === 1 && g.conflicts().length === 3, 'una sola carpeta de conflictos para todas las copias', g.folders);
  check(g.props.CONFLICT_FOLDER_ID === cf[0].id, 'el ID de la carpeta queda guardado');
}

// 8) Confirmación por GET: action=rev lista las últimas subidas con su pushId
{
  const g = createGas();
  g.post({ baseRev: 0, device: 'e1', pushId: 'abc', state: st('x', 'z') });
  g.post({ baseRev: 0, device: 'e2', pushId: 'def', state: st('y', 'z') });
  const r = g.get({ action: 'rev' });
  const a = r.pushes.find(p => p.pushId === 'abc'), d = r.pushes.find(p => p.pushId === 'def');
  check(r.rev === 1 && a && a.ok && a.rev === 1 && d && d.conflict, 'action=rev confirma cada subida por su pushId', r);
  for (let i = 0; i < 15; i++) g.post({ baseRev: 99, pushId: 'q' + i, state: st('n', 'z') });
  check(g.get({ action: 'rev' }).pushes.length === 10, 'se guardan solo las últimas 10 subidas');
}

// 9) Token
{
  const g = createGas();
  check(g.post({ token: 'malo', baseRev: 0, state: st('x', 'z') }).error === 'token' && !g.stateFile(), 'token inválido: no escribe');
  check(JSON.parse(g.ctx.doGet({ parameter: { token: 'malo', action: 'state' } }).getContent()).error === 'token', 'token inválido: no lee');
}

// ═══ Etapa 2.2 ═══
const dia = (g, iso) => g.ctx.Utilities.formatDate(new Date(iso), 'America/Bogota', 'yyyy-MM-dd');
const vivosR = g => g.backups().filter(b => !b.trashed);

// 10) Respaldos del día: "antes" del primer cambio (una vez) + "fin de día" (se reemplaza). Máximo 2 por día.
{
  const g = createGas();
  g.setNow('2026-12-11T09:00:00-05:00');
  g.setStateFile({ state: st('original', '2026-12-10T20:00:00Z'), rev: 5 });
  g.post({ baseRev: 5, device: 'e1', state: st('cambio1', '2026-12-11T14:00:00Z') });
  g.setNow('2026-12-11T15:00:00-05:00');
  g.post({ baseRev: 6, device: 'e1', state: st('cambio2', '2026-12-11T20:00:00Z') });
  g.post({ state: st('cambio3-app-vieja', '2026-12-11T21:00:00Z') });   // la app vieja también respalda
  const r = vivosR(g), antes = r.find(b => b.name === 'respaldo_2026-12-11_antes.json'), fin = r.find(b => b.name === 'respaldo_2026-12-11.json');
  check(r.length === 2, 'un día con 3 cambios deja exactamente 2 respaldos', r.map(b => b.name));
  check(antes && antes.data.state.marca === 'original' && antes.data.rev === 5, '"antes": cómo estaba antes del primer cambio del día', antes && antes.data);
  check(fin && fin.data.state.marca === 'cambio3-app-vieja' && fin.data.rev === 8, '"fin de día": el último cambio, también si viene de la app vieja', fin && fin.data);
  g.setNow('2026-12-12T08:00:00-05:00');
  g.post({ baseRev: 8, device: 'e1', state: st('dia2', 'c') });
  const a2 = vivosR(g).find(b => b.name === 'respaldo_2026-12-12_antes.json');
  check(vivosR(g).length === 4 && a2 && a2.data.state.marca === 'cambio3-app-vieja', 'el día siguiente empieza con su propio "antes"', vivosR(g).map(b => b.name));
  const g2 = createGas(); g2.post({ baseRev: 0, device: 'e1', state: st('primero', 'a') });
  check(vivosR(g2).map(b => b.name).join() === 'respaldo_' + dia(g2, new Date().toISOString()) + '.json', 'Drive vacío: no hay "antes" que guardar', vivosR(g2).map(b => b.name));
  const lr = g.get({ action: 'respaldos' });
  check(lr.respaldos.length === 4 && lr.ultimoRespaldo.nombre === 'respaldo_2026-12-12.json' && lr.respaldos[0].tamano > 0, 'action=respaldos lista nombre, tamaño y el último', lr);
  check(g.get({ action: 'rev' }).ultimoRespaldo.nombre === 'respaldo_2026-12-12.json' && g.get({ action: 'state' }).ultimoRespaldo.total === 4, 'action=rev y state informan el último respaldo');
}

// 11) Retención: 30 días completos; antes, el último de cada mes. Conflictos 180 días. Todo a la papelera.
{
  const g = createGas();
  const HOY = '2026-12-11T12:00:00-05:00'; g.setNow(HOY);
  const fechas = [];
  for (let k = 0; k < 100; k++) fechas.push(dia(g, new Date(new Date(HOY).getTime() - k * 86400000).toISOString()));
  fechas.forEach(f => { g.putInFolder('finanzas-respaldos', 'BACKUP_FOLDER_ID', 'respaldo_' + f + '.json', st(f, f)); g.putInFolder('finanzas-respaldos', 'BACKUP_FOLDER_ID', 'respaldo_' + f + '_antes.json', st(f, f)); });
  g.putInFolder('finanzas-conflictos', 'CONFLICT_FOLDER_ID', 'conflicto_2026-05-01_10-00-00_e1_x.json', st('viejo', 'z'));
  g.putInFolder('finanzas-conflictos', 'CONFLICT_FOLDER_ID', 'conflicto_2026-11-01_10-00-00_e1_x.json', st('nuevo', 'z'));
  g.ctx.limpiezaDiaria_();
  const corte = dia(g, new Date(new Date(HOY).getTime() - 30 * 86400000).toISOString());
  const esperado = new Set();
  fechas.filter(f => f >= corte).forEach(f => { esperado.add('respaldo_' + f + '.json'); esperado.add('respaldo_' + f + '_antes.json'); });
  const ultimoPorMes = {}; fechas.filter(f => f < corte).forEach(f => { const m = f.slice(0, 7); if (!ultimoPorMes[m] || f > ultimoPorMes[m]) ultimoPorMes[m] = f; });
  Object.values(ultimoPorMes).forEach(f => esperado.add('respaldo_' + f + '.json'));
  const quedan = new Set(vivosR(g).map(b => b.name));
  check(quedan.size === esperado.size && [...esperado].every(n => quedan.has(n)), `retención: ${esperado.size} respaldos (31 días completos + 1 por mes antes)`, { sobran: [...quedan].filter(n => !esperado.has(n)), faltan: [...esperado].filter(n => !quedan.has(n)) });
  check(g.backups().length === 200 && g.backups().filter(b => b.trashed).length === 200 - esperado.size, 'lo podado va a la papelera, no se borra', g.backups().length);
  check(g.conflicts().map(c => c.name).join() === 'conflicto_2026-11-01_10-00-00_e1_x.json', 'copias de conflicto de más de 180 días a la papelera', g.conflicts().map(c => c.name));
  const lp = JSON.parse(g.props.LAST_PRUNE);
  check(lp.fecha === '2026-12-11' && lp.enviadosAPapelera === 200 - esperado.size + 1, 'la limpieza deja registro (fecha y cuántos fueron a la papelera)', lp);
  g.putInFolder('finanzas-respaldos', 'BACKUP_FOLDER_ID', 'respaldo_2026-01-01_antes.json', st('x', 'x'));
  g.ctx.limpiezaDiaria_();
  check(vivosR(g).some(b => b.name === 'respaldo_2026-01-01_antes.json'), 'la limpieza corre una sola vez al día');
}

// 12) Eventos: archivo mensual permanente sin repetidos; el archivo de la app guarda 90 días
{
  const g = createGas();
  g.setNow('2026-12-11T12:00:00-05:00');
  g.setEventsFile({ events: [
    { id: 'viejo1', ts: '2026-07-01T15:00:00.000Z', fecha: '2026-07-01', tipo: 'bc_ingreso', monto: 1, detalle: 'x' },
    { id: 'reciente1', ts: '2026-11-20T15:00:00.000Z', fecha: '2026-11-20', tipo: 'bc_ingreso', monto: 2, detalle: 'y' }] });
  g.mail['from:comunicaciones@trii.co'] = [
    { id: 'm1', date: '2026-12-02T14:00:00Z', subject: 'trii | Depósito aprobado ✅', body: 'Monto\n\n$123,450.0\n' },
    { id: 'm2', date: '2026-12-05T14:00:00Z', subject: 'trii | Tu orden fue colocada', body: 'x' }];
  g.ctx.scan(); g.ctx.scan();   // dos escaneos seguidos (cada hora) con los mismos correos
  const ef = g.eventsFile(), arch = g.eventArchive();
  const nov = arch.find(a => a.name === 'eventos_2026-11.json'), dic = arch.find(a => a.name === 'eventos_2026-12.json'), jul = arch.find(a => a.name === 'eventos_2026-07.json');
  check(ef.events.map(e => e.id).join() === 'reciente1,m1', 'archivo de la app: últimos 90 días (ya no 400 por cantidad)', ef.events.map(e => e.id));
  check(jul && jul.data.events.length === 1 && nov && nov.data.events.length === 1 && dic && dic.data.events.map(e => e.id).join() === 'm1', 'archivo mensual: lo viejo y lo nuevo, sin repetidos', arch.map(a => [a.name, a.data.events.map(e => e.id)]));
  const r = g.get({ action: 'events', since: '' });
  check(Array.isArray(r.events) && 'scannedAt' in r && r.events.length === 2, 'action=events responde igual que antes (app vieja)', Object.keys(r));
}

// 13) Más de un finanzas-state.json fuera de la papelera
{
  const g = createGas();
  g.addStateFile({ state: st('copia-vieja', 'a'), rev: 3 });
  g.addStateFile({ state: st('bueno', 'b'), rev: 7 });
  const papelera = g.addStateFile({ state: st('en-papelera', 'c'), rev: 99 }); papelera.trashed = true;
  const s = g.get({ action: 'state' }), v = g.get({ action: 'rev' });
  check(s.rev === 7 && s.state.marca === 'bueno', 'se usa el de mayor versión (ignorando la papelera)', s);
  check(/2 archivos finanzas-state\.json/.test(s.aviso || '') && v.aviso === s.aviso, 'aviso en action=state y action=rev', v.aviso);
  g.post({ baseRev: 7, device: 'e1', state: st('nuevo', 'd') });
  const vivos = g.files.filter(f => f.name === 'finanzas-state.json' && !f.trashed).map(f => JSON.parse(f.content));
  check(vivos.find(x => x.rev === 8).state.marca === 'nuevo' && vivos.some(x => x.rev === 3 && x.state.marca === 'copia-vieja') && vivos.length === 2, 'se escribe en el elegido; el otro no se toca', vivos.map(x => [x.rev, x.state.marca]));
  g.files.find(f => f.name === 'finanzas-state.json' && JSON.parse(f.content).rev === 3).trashed = true;
  check(!g.get({ action: 'rev' }).aviso, 'al mandar el sobrante a la papelera, el aviso desaparece');
  const g2 = createGas();   // empate de versión: el modificado más recientemente
  const a = g2.addStateFile({ state: st('antes', 'a'), rev: 2 }); a.updated -= 60000;
  g2.addStateFile({ state: st('despues', 'b'), rev: 2 });
  check(g2.get({ action: 'state' }).state.marca === 'despues', 'misma versión: el más reciente');
}

// 14) App vieja contra el Code.gs nuevo: todo su flujo sigue igual
{
  const g = createGas();
  g.setStateFile({ state: st('drive', '2026-12-09T10:00:00Z'), rev: 5, device: 'app-vieja' });
  const s = g.get({ action: 'state' });
  const p = g.post({ state: st('celular', '2026-12-11T10:00:00Z') });
  check(s.state.marca === 'drive' && p.ok && p.rev === 6 && g.stateFile().state.marca === 'celular' && vivosR(g).length === 2, 'app vieja: lee, sube (regla por fecha) y queda respaldada', [p, vivosR(g).map(b => b.name)]);
}

// ── Etapa 3.2b: actualizaciones de Claude (parches) ──
const PARCHE = (id, ops, extra) => Object.assign({ id, fecha: '2026-12-10', detalle: 'Ejemplo ' + id, fuente: 'Captura de ejemplo', ops }, extra || {});
const OP = (o) => Object.assign({ tipo: 'saldo_instrumento', id: 'fondo_a', valor: 123400, fecha: '2026-12-10', fuente: 'Captura de ejemplo' }, o || {});

// 15) Se guarda una vez; el reenvío idéntico no duplica; mismo id con otro contenido se rechaza
{
  const g = createGas();
  g.setStateFile({ state: st('drive', '2026-12-09T10:00:00Z'), rev: 3 });
  const r1 = g.post({ action: 'parche', parche: PARCHE('p-uno', [OP()]) });
  const r2 = g.post({ action: 'parche', parche: PARCHE('p-uno', [OP()]) });
  const r3 = g.post({ action: 'parche', parche: PARCHE('p-uno', [OP({ valor: 999 })]) });
  const f = g.parchesFile();
  check(r1.ok && r1.total === 1 && r2.ok && r2.duplicado && f.parches.length === 1 && f.parches[0].recibido, 'parche: se guarda una vez; reenviarlo igual no lo duplica', [r1, r2]);
  check(!r3.ok && /otro contenido/.test(r3.error) && g.parchesFile().parches[0].ops[0].valor === 123400, 'parche: mismo id con otro contenido se rechaza y no cambia el guardado', r3);
  check(g.stateFile().rev === 3 && g.stateFile().state.marca === 'drive', 'parche: el conector no toca finanzas-state.json (la app lo aplica y lo sube con versión)');
  const l = g.get({ action: 'parches' });
  check(Array.isArray(l.parches) && l.parches.length === 1 && l.parches[0].id === 'p-uno', 'action=parches lista los parches');
  check(g.get({ action: 'parches', token: 'malo' }).error === 'token' && g.post({ action: 'parche', token: 'malo', parche: PARCHE('p-dos', [OP()]) }).error === 'token' && g.parchesFile().parches.length === 1, 'parches: sin token correcto no se lee ni se guarda nada');
}

// 16) Validación: cada cifra con fuente y fecha; solo operaciones permitidas; nada que borre
{
  const g = createGas();
  const no = (parche, re, label) => { const r = g.post({ action: 'parche', parche }); check(!r.ok && (r.errores || []).some(e => re.test(e)), label, r); };
  no(PARCHE('p-a', [OP({ fuente: undefined })]), /falta la fuente/, 'rechaza una cifra sin fuente');
  no(PARCHE('p-b', [OP({ fecha: undefined })]), /falta la fecha/, 'rechaza una cifra sin fecha');
  no(PARCHE('p-c', [{ tipo: 'borrar_instrumento', id: 'fondo_a', fecha: '2026-12-10', fuente: 'x' }]), /no permitida/, 'rechaza operaciones que no existen (p. ej. borrar)');
  no(PARCHE('p-d', [OP({ codigo: 'S.instrumentos = []' })]), /desconocido/, 'rechaza campos desconocidos (un parche no lleva código)');
  no(PARCHE('p-e', [OP({ valor: -5 })]), /negativo/, 'rechaza saldos negativos');
  no(PARCHE('p-f', [OP({ valor: '123' })]), /valor/, 'rechaza cifras que no son números');
  no(PARCHE('p-g', []), /entre 1 y 50/, 'rechaza un parche sin operaciones');
  no(PARCHE('p g', [OP()]), /id inválido/, 'rechaza ids raros');
  no(PARCHE('p-h', [{ tipo: 'prestamo', capital: 100, fecha: '2026-12-10', fuente: 'x', pagares: [{ nro: 'P-1', capital: 100, firma: '2026-01-01' }] }]), /pagares/, 'rechaza pagarés incompletos');
  check(!g.parchesFile(), 'nada de lo rechazado se guardó');
}

// 17) Anular: con motivo y fecha; el original queda intacto; no se anula dos veces ni se anula una anulación
{
  const g = createGas();
  g.post({ action: 'parche', parche: PARCHE('p-orig', [OP()]) });
  const sinMotivo = g.post({ action: 'parche', parche: PARCHE('p-an0', [{ tipo: 'anular', parche: 'p-orig', fecha: '2026-12-11' }]) });
  const inexistente = g.post({ action: 'parche', parche: PARCHE('p-an1', [{ tipo: 'anular', parche: 'p-nada', motivo: 'error', fecha: '2026-12-11' }]) });
  const ok = g.post({ action: 'parche', parche: PARCHE('p-an2', [{ tipo: 'anular', parche: 'p-orig', motivo: 'cifra equivocada', fecha: '2026-12-11' }]) });
  const otraVez = g.post({ action: 'parche', parche: PARCHE('p-an3', [{ tipo: 'anular', parche: 'p-orig', motivo: 'otra vez', fecha: '2026-12-11' }]) });
  const deAnulacion = g.post({ action: 'parche', parche: PARCHE('p-an4', [{ tipo: 'anular', parche: 'p-an2', motivo: 'x', fecha: '2026-12-11' }]) });
  const f = g.parchesFile().parches;
  check(!sinMotivo.ok && !inexistente.ok && ok.ok, 'anular exige motivo y un parche existente', [sinMotivo, inexistente, ok]);
  check(!otraVez.ok && !deAnulacion.ok, 'no se anula dos veces ni se anula una anulación', [otraVez.errores, deAnulacion.errores]);
  check(f.length === 2 && f[0].id === 'p-orig' && f[0].ops[0].valor === 123400 && f[1].id === 'p-an2', 'el parche anulado sigue en el archivo, intacto (solo crece)');
}

// 18) Bloqueo: el parche se escribe dentro del bloqueo; si el bloqueo está ocupado no se guarda nada
{
  const g = createGas();
  g.post({ action: 'parche', parche: PARCHE('p-1', [OP()]) });
  g.post({ action: 'parche', parche: PARCHE('p-2', [OP({ valor: 5 })]) });
  let dentro = true, held = false;
  g.log.forEach(x => { if (x === 'lock') held = true; else if (x === 'unlock') held = false; else if (/finanzas-parches/.test(x) && !held) dentro = false; });
  check(dentro && g.parchesFile().parches.length === 2, 'dos envíos seguidos: ambos se guardan y cada lectura/escritura ocurre dentro del bloqueo', g.log);
  g.lockState.failNext = true;
  const r = g.post({ action: 'parche', parche: PARCHE('p-3', [OP()]) });
  check(r.error === 'ocupado' && g.parchesFile().parches.length === 2, 'bloqueo ocupado: responde "ocupado" y no guarda nada', r);
}

// 19) La app vieja no se entera: lee y sube igual con parches en el Drive; el estado no cambia por un parche
{
  const g = createGas();
  g.setStateFile({ state: st('drive', '2026-12-09T10:00:00Z'), rev: 2, device: 'app-vieja' });
  g.post({ action: 'parche', parche: PARCHE('p-x', [OP()]) });
  const s = g.get({ action: 'state' }), ev = g.get({});
  const p = g.post({ state: st('celular', '2026-12-11T10:00:00Z') });
  check(s.state.marca === 'drive' && s.rev === 2 && Array.isArray(ev.events) && p.ok && p.rev === 3 && g.stateFile().state.marca === 'celular', 'app vieja con parches en el Drive: lee, sube y recibe eventos como antes', [s.rev, p]);
}

console.log('\nFALLAS:', fails || 'ninguna');
process.exitCode = fails ? 1 : 0;
