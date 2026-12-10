// Envía una actualización de Claude (parche) al conector de Apps Script.
//
// Uso:
//   node tools/enviar-parche.js <parche.json> --validar   → valida y muestra la vista previa; NO envía nada
//   node tools/enviar-parche.js <parche.json>             → valida, muestra la vista previa y pide confirmación ("si") para enviar
//   Opcional: --config <ruta>  (por omisión C:\Users\samue\respaldos-privados\conector.json, o la variable FINANZAS_CONECTOR)
//
// La URL y el token se leen del archivo de configuración y NUNCA se imprimen: cualquier texto que se muestre pasa
// por ocultar(), que los reemplaza por ***. La validación es la misma del conector (se carga Code.gs).
// Los parches con cifras reales se guardan fuera del repo (C:\Users\samue\respaldos-privados\parches\).
const fs = require('fs'), path = require('path'), vm = require('vm'), readline = require('readline');

const args = process.argv.slice(2);
const soloValidar = args.includes('--validar');
const iCfg = args.indexOf('--config');
const rutaCfg = iCfg >= 0 ? args[iCfg + 1] : (process.env.FINANZAS_CONECTOR || 'C:\\Users\\samue\\respaldos-privados\\conector.json');
const rutaParche = args.find((a, i) => !a.startsWith('--') && (iCfg < 0 || i !== iCfg + 1));

let secretos = [];
const ocultar = s => secretos.reduce((t, x) => x ? t.split(x).join('***') : t, String(s));
const decir = s => console.log(ocultar(s));
const fallar = s => { console.error(ocultar('ERROR: ' + s)); process.exit(1); };

function leerConfig() {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(rutaCfg, 'utf8')); } catch (e) { fallar('no se pudo leer el archivo de configuración del conector (' + rutaCfg + ')'); }
  const url = String(cfg.url || ''), token = String(cfg.token || '');
  secretos = [token, url, encodeURIComponent(token)].filter(x => x.length >= 3);
  if (!url || !token || /EJEMPLO|PON-AQUI/i.test(url + token)) fallar('el archivo de configuración todavía tiene los valores de ejemplo: pon la URL y el token reales');
  if (!/^https?:\/\//.test(url)) fallar('la URL del conector no es válida');
  return { url, token };
}

async function get(cfg, params) {
  const q = new URLSearchParams(Object.assign({ token: cfg.token }, params)).toString();
  const r = await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + q);
  const j = await r.json();
  if (j.error) throw new Error(j.error === 'token' ? 'token inválido' : j.error);
  return j;
}
async function post(cfg, body) {
  const r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: cfg.token }, body)) });
  return r.json();
}

const pesos = n => (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('es-CO');
function cambio(antes, despues) {
  const txt = (antes == null ? '(sin dato)' : pesos(antes)) + ' → ' + pesos(despues);
  const grande = antes == null || antes === 0 ? despues !== 0 : Math.abs(despues - antes) / Math.abs(antes) > 0.3;
  const p = antes ? ' (' + ((despues - antes) / Math.abs(antes) * 100).toFixed(1).replace('.', ',') + ' %)' : '';
  return { txt: txt + p, grande };
}
const ultimaFecha = i => (i.hist || []).filter(h => !h.anulado).map(h => h.fecha).sort().pop() || null;

// Una línea por cifra: valor actual en el Drive → valor nuevo. Devuelve cuántas alertas hubo.
function vistaPrevia(p, st, parches) {
  let alertas = 0;
  const linea = (txt, alerta) => { if (alerta) alertas++; decir((alerta ? '  ⚠ ' : '    ') + txt + (alerta ? '   ← cambio mayor al 30 %' : '')); };
  const ins = id => (st.instrumentos || []).find(x => x.id === id);
  decir(`Parche ${p.id} · ${p.fecha} · ${p.detalle}`);
  decir(`Fuente: ${p.fuente}`);
  p.ops.forEach((op, k) => {
    decir(`  ${k + 1}. ${op.tipo} · fecha ${op.fecha}${op.fuente ? ' · fuente: ' + op.fuente : ''}`);
    if (op.tipo === 'saldo_instrumento') {
      const i = ins(op.id);
      if (!i) return linea(`instrumento ${op.id}: NO EXISTE en el Drive (la operación se omitirá)`, true);
      const uf = ultimaFecha(i);
      if (uf && op.fecha < uf) return linea(`${i.nombre}: dato del ${op.fecha}, anterior al último registrado (${uf}): solo queda en el historial`, false);
      const c = cambio(i.valorActual, op.valor); linea(`${i.nombre}: ${c.txt}`, c.grande);
      if (op.ganancia != null) linea(`${i.nombre} · ganancia: ${i.ganancia == null ? '(sin dato)' : pesos(i.ganancia)} → ${pesos(op.ganancia)}${op.pct != null ? ' (' + op.pct + ' %)' : ''}`, false);
    } else if (op.tipo === 'saldo_fe') {
      const fe = st.fe || {};
      if (fe.lastUpdate && op.fecha < fe.lastUpdate) return linea(`Fondo de emergencia: dato anterior al último (${fe.lastUpdate}): solo historial`, false);
      const c = cambio(fe.actual, op.valor); linea(`Fondo de emergencia: ${c.txt}`, c.grande);
    } else if (op.tipo === 'resumen_trii') {
      const c = cambio(st.trii ? st.trii.total : null, op.total); linea(`Total Trii: ${c.txt}`, c.grande);
      const suma = (st.instrumentos || []).filter(i => i.estado !== 'cerrado' && (i.plataforma || '').startsWith('Trii')).reduce((s, i) => s + i.valorActual, 0);
      decir(`      (suma actual de instrumentos de Trii en el Drive: ${pesos(suma)})`);
    } else if (op.tipo === 'prestamo') {
      const pr = st.prestamo || {};
      const c = cambio(pr.capital, op.capital); linea(`Préstamo · capital: ${c.txt}`, c.grande);
      if (op.pagares) linea(`Préstamo · pagarés: ${(pr.pagares || []).length} → ${op.pagares.length}`, false);
    } else if (op.tipo === 'cerrar_instrumento') {
      const i = ins(op.id);
      if (!i) return linea(`instrumento ${op.id}: NO EXISTE en el Drive`, true);
      linea(`${i.nombre}: se cierra · ${pesos(i.valorActual)} → $0 (su historial se conserva)`, i.valorActual > 0);
    } else if (op.tipo === 'nuevo_instrumento') {
      if (ins(op.id)) return linea(`instrumento ${op.id}: YA EXISTE (la operación se omitirá)`, true);
      linea(`Nuevo instrumento ${op.nombre} (${op.plataforma}): ${pesos(op.valor)}`, false);
    } else if (op.tipo === 'anular') {
      const obj = parches.find(x => x.id === op.parche);
      linea(`Anula ${op.parche}${obj ? ' («' + obj.detalle + '», ' + obj.ops.length + ' operaciones)' : ''} · motivo: ${op.motivo}`, true);
      decir('      Su efecto se revierte en la app donde siga vigente; nada se borra y queda el rastro.');
    }
  });
  return alertas;
}

function preguntar(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(q, a => { rl.close(); res(a.trim().toLowerCase()); }));
}

(async () => {
  if (!rutaParche) fallar('falta la ruta del parche. Uso: node tools/enviar-parche.js <parche.json> [--validar] [--config <ruta>]');
  let p;
  try { p = JSON.parse(fs.readFileSync(rutaParche, 'utf8')); } catch (e) { fallar('el parche no es un JSON válido: ' + e.message); }
  const cfg = leerConfig();
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), ctx);

  let st, parches;
  try {
    st = (await get(cfg, { action: 'state' })).state || {};
    const r = await get(cfg, { action: 'parches' });
    if (!Array.isArray(r.parches)) fallar('el conector no conoce los parches: instala el Code.gs nuevo');
    parches = r.parches;
  } catch (e) { fallar('no se pudo leer el Drive: ' + (e.message || e)); }

  const ya = parches.find(x => x.id === p.id);
  if (ya) decir(`Aviso: el Drive ya tiene un parche con id ${p.id} (recibido ${ya.recibido}). Si es idéntico, enviarlo no cambia nada.`);
  const errores = ctx.validarParche_(p, parches);
  if (errores.length) { decir('El parche NO es válido:'); errores.forEach(e => decir('  - ' + e)); process.exit(1); }

  decir('Vista previa (valor actual en el Drive → valor nuevo):');
  const alertas = vistaPrevia(p, st, parches);
  decir(alertas ? `\n${alertas} alerta(s): revisa las líneas marcadas con ⚠ antes de confirmar.` : '\nSin alertas.');
  if (soloValidar) { decir('Solo validación: no se envió nada.'); return; }

  const a = await preguntar(ocultar('¿Enviar este parche al Drive? Escribe "si" para confirmar: '));
  if (a !== 'si' && a !== 'sí') { decir('Cancelado: no se envió nada.'); return; }
  let r;
  try { r = await post(cfg, { action: 'parche', parche: p }); } catch (e) { fallar('no se pudo enviar: ' + (e.message || e)); }
  if (!r || !r.ok) { decir('El conector rechazó el parche: ' + ((r && r.error) || 'sin respuesta')); (r && r.errores || []).forEach(e => decir('  - ' + e)); process.exit(1); }
  decir(r.duplicado ? `El parche ${p.id} ya estaba en el Drive (idéntico): no cambió nada.` : `Enviado: ${p.id}. Parches en el Drive: ${r.total}. La app lo aplicará en la próxima sincronización.`);
})().catch(e => fallar(e.message || e));
