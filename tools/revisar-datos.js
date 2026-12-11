// Guardia: revisa que el repo (público) no contenga datos personales ni financieros. Se corre antes de cada commit.
// Uso: node tools/revisar-datos.js [--raiz <carpeta>] [--lista <archivo>]
//
// Revisa los archivos versionados y los nuevos que no están ignorados (git ls-files --cached --others --exclude-standard):
//  A) números con forma de monto desde 10 mil (p. ej. 1.234.567,89 · 1,234,567.89 · 1234567.89), salvo las constantes de
//     CONSTANTES_PERMITIDAS y las pruebas (ARCHIVOS_DE_PRUEBA, que usan montos ficticios a propósito);
//  B) palabras de la lista negra LOCAL (docs/lista-negra.txt, ignorada por git: la lista no se publica);
//  C) montos reales de la lista negra ("monto:<valor>"), en TODOS los archivos, también en las pruebas;
//  D) imágenes, PDF y otros binarios (una captura de pantalla puede tener cifras);
//  E) direcciones de correo que no sean de los remitentes que lee el conector.
// Sale con código 1 si encuentra algo.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const RAIZ = path.resolve(opt('--raiz') || path.join(__dirname, '..'));
const LISTA = opt('--lista') || path.join(RAIZ, 'docs', 'lista-negra.txt');

// Constantes del código que parecen montos pero no lo son (cada una con su motivo).
const CONSTANTES_PERMITIDAS = {
  86400000: 'milisegundos en un día',
  3600000: 'milisegundos en una hora',
  30000: 'espera máxima del bloqueo (ms)',
  10000: 'umbral de este guardia',
  1234567.89: 'único ejemplo ficticio de formato permitido (placeholders y comentarios)',
};
// Pruebas: usan montos FICTICIOS a propósito. Igual se revisan con las reglas B, C, D y E.
const ARCHIVOS_DE_PRUEBA = [/^tests\//, /^core\/pruebas\//, /\.test\.(js|py)$/, /^app\.test\.py$/];   // core/pruebas: las del core (viajan con su copia)
const BINARIOS = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|pdf|zip|xlsx?|docx?|pptx?)$/i;
const CORREOS_PERMITIDOS = ['comunicaciones@trii.co', 'nu@nu.com.co', 'alertasynotificaciones@an.notificacionesbancolombia.com', 'noreply@anthropic.com'];

function archivos() {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: RAIZ, encoding: 'utf8' });
  return out.split('\n').map(s => s.trim()).filter(Boolean).filter(f => fs.existsSync(path.join(RAIZ, f)));
}
function leerLista() {
  if (!fs.existsSync(LISTA)) return null;
  const palabras = [], montos = [];
  fs.readFileSync(LISTA, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).forEach(l => {
    if (l.startsWith('monto:')) { const v = parseFloat(l.slice(6)); if (isFinite(v)) montos.push(v); return; }
    const insensible = l.startsWith('i:'), t = insensible ? l.slice(2) : l;
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    palabras.push({ t, re: new RegExp('(?<![\\p{L}\\p{N}_])' + esc + '(?![\\p{L}\\p{N}_])', 'u' + (insensible ? 'i' : '')) });
  });
  return { palabras, montos };
}
// Números con forma de monto. Devuelve [{texto, valor}]. Ignora fechas (2026-12-09), horas, ids con letras y colores.
const NUM = /(?<![\p{L}\p{N}_#.,\-:\/])(\d{1,3}(?:([.,'])\d{3})(?:\2\d{3})*(?:[.,]\d{1,2})?|\d{5,}(?:[.,]\d{1,2})?)(?![\p{L}\p{N}_\-\/]|[.,]\d)/gu;
function numeros(linea) {
  const out = []; let m;
  linea = linea.replace(/(\d)'(\d{3})(?=[.,]\d{3})/g, '$1.$2');   // 1'234.567,89 (apóstrofo de millones) = 1.234.567,89
  NUM.lastIndex = 0;
  while ((m = NUM.exec(linea))) {
    const t = m[1]; let v;
    if (m[2]) {   // con separador de miles: el otro signo (si lo hay) es el decimal
      const sep = m[2], resto = t.split(sep), ult = resto[resto.length - 1];
      const dec = /[.,]\d{1,2}$/.test(ult) ? ult.slice(-3).replace(',', '.') : '';
      v = parseFloat(resto.map((x, i) => i === resto.length - 1 && dec ? x.slice(0, -3) : x).join('') + dec);
    } else v = parseFloat(t.replace(',', '.'));
    out.push({ texto: t, valor: v });
  }
  return out;
}

const lista = leerLista();
const hallazgos = [];
const anotar = (f, n, regla, detalle) => hallazgos.push(`${f}:${n}  [${regla}] ${detalle}`);
const lista_ = archivos();
for (const f of lista_) {
  if (BINARIOS.test(f)) { anotar(f, 0, 'D', 'archivo binario o imagen: no se versiona (puede contener cifras)'); continue; }
  const buf = fs.readFileSync(path.join(RAIZ, f));
  if (buf.includes(0)) { anotar(f, 0, 'D', 'archivo binario'); continue; }
  const esPrueba = ARCHIVOS_DE_PRUEBA.some(r => r.test(f));
  buf.toString('utf8').split(/\r?\n/).forEach((linea, k) => {
    const n = k + 1;
    for (const x of numeros(linea.replace(/rgba?\([^)]*\)/gi, ''))) {   // los colores rgb(255,255,255) no son montos
      if (lista && lista.montos.some(v => Math.abs(v - x.valor) < 0.005)) anotar(f, n, 'C', `monto real de la lista negra: ${x.texto}`);
      else if (!esPrueba && x.valor >= 10000 && !CONSTANTES_PERMITIDAS[x.valor]) anotar(f, n, 'A', `número con forma de monto: ${x.texto}`);
    }
    if (lista) for (const p of lista.palabras) if (p.re.test(linea)) anotar(f, n, 'B', `palabra de la lista negra: ${p.t}`);
    for (const c of linea.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []) if (!CORREOS_PERMITIDOS.includes(c.toLowerCase())) anotar(f, n, 'E', `correo: ${c}`);
  });
}

console.log(`Guardia de datos · ${lista_.length} archivos revisados${lista ? ` · lista negra: ${lista.palabras.length} palabras, ${lista.montos.length} montos` : ''}`);
if (!lista) console.log(`AVISO: no se encontró la lista negra local (${path.relative(RAIZ, LISTA)}). Solo se aplicaron las reglas A, D y E.`);
if (hallazgos.length) {
  console.log(`\n${hallazgos.length} hallazgo(s):`);
  hallazgos.forEach(h => console.log('  ' + h));
  console.log('\nNo hagas commit hasta corregirlos. Si un número es una constante legítima, agrégala a CONSTANTES_PERMITIDAS con su motivo.');
  process.exit(1);
}
if (!lista) process.exit(1);   // sin la lista negra la revisión está incompleta
console.log('Sin hallazgos.');
