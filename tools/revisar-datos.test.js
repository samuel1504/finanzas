// Pruebas del guardia (tools/revisar-datos.js) en un repo de git temporal, más una prueba sobre este repo.
// Uso: node tools/revisar-datos.test.js
const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const GUARDIA = path.join(__dirname, 'revisar-datos.js');
const ROOT = path.join(__dirname, '..');
let fails = 0;
const check = (cond, label, extra) => { console.log((cond ? 'OK   ' : 'FAIL ') + label + (!cond && extra !== undefined ? '\n' + extra : '')); if (!cond) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guardia-'));
const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
git('init', '-q');
const escribir = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
const lista = path.join(dir, 'docs', 'lista-negra.txt');
escribir('.gitignore', 'docs/\nprivado.txt\n');
escribir('docs/lista-negra.txt', '# lista de prueba\nNOMBREX\ni:empresa ficticia\nmonto:2345678\n');
const correr = (extra) => { const r = spawnSync('node', [GUARDIA, '--raiz', dir].concat(extra || []), { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const conArchivo = (f, t, fn) => { escribir(f, t); const r = correr(); fs.rmSync(path.join(dir, f)); fn(r); };

escribir('index.html', [
  '<div style="color:rgba(255,255,255,0.05)"></div>',
  'const DIA = 86400000; // 2026-12-09 10:00',
  'placeholder="ej. 1.234.567,89" · saldo $9.500 · id g1796100000000x',
  'from:comunicaciones@trii.co',
].join('\n'));
let r = correr();
check(r.code === 0 && /Sin hallazgos/.test(r.out), 'repo limpio: pasa (colores, fechas, constantes, el ejemplo permitido y montos < 10.000)', r.out);

conArchivo('index.html.bak', 'saldo: $2.468.024', r => check(r.code === 1 && /\[A\].*2\.468\.024/.test(r.out), 'regla A: un monto con separadores en el código hace fallar', r.out));
conArchivo('notas.md', 'total 1468024 pesos', r => check(r.code === 1 && /\[A\].*1468024/.test(r.out), 'regla A: un monto sin separadores también', r.out));
conArchivo('app.test.py', "check(x == 1468024)", r => check(r.code === 0, 'regla A: las pruebas pueden tener montos ficticios', r.out));
conArchivo('core/pruebas/datos-ficticios.json', '{"valor": 1468024}', r => check(r.code === 0, 'regla A: core/pruebas también cuenta como pruebas (montos ficticios)', r.out));
conArchivo('core/finanzas-core.js', 'const x = 1468024;', r => check(r.code === 1 && /\[A\]/.test(r.out), 'regla A: el core en sí NO puede tener montos', r.out));
conArchivo('core/pruebas/x.test.js', 'NOMBREX', r => check(r.code === 1 && /\[B\]/.test(r.out), 'regla B: core/pruebas igual se revisa con la lista negra', r.out));
conArchivo('tests/fixtures/x.json', '{"valor": 2345678}', r => check(r.code === 1 && /\[C\]/.test(r.out), 'regla C: un monto real de la lista negra falla también en las pruebas', r.out));
conArchivo('a.js', "const v = '2.345.678,00';", r => check(r.code === 1 && /\[C\]/.test(r.out), 'regla C: reconoce el monto real en otro formato', r.out));
conArchivo('a.js', 'ingreso NOMBREX', r => check(r.code === 1 && /\[B\].*NOMBREX/.test(r.out), 'regla B: palabra de la lista negra', r.out));
conArchivo('a.js', 'nombrex minúscula', r => check(r.code === 0, 'regla B: sin "i:" distingue mayúsculas', r.out));
conArchivo('a.js', 'pago de Empresa  Ficticia', r => check(r.code === 1 && /\[B\]/.test(r.out), 'regla B: con "i:" ignora mayúsculas y espacios', r.out));
conArchivo('captura.png', 'xx', r => check(r.code === 1 && /captura\.png.*\[D\]/.test(r.out), 'regla D: una imagen hace fallar', r.out));
conArchivo('a.js', 'escribe a alguien' + '@' + 'gmail.com', r => check(r.code === 1 && /\[E\].*alguien@gmail\.com/.test(r.out), 'regla E: un correo personal hace fallar', r.out));
conArchivo('privado.txt', 'saldo $2.468.024 NOMBREX', r => check(r.code === 0, 'los archivos ignorados por git no se revisan', r.out));
fs.renameSync(lista, lista + '.x');
r = correr();
check(r.code === 1 && /no se encontró la lista negra/.test(r.out), 'sin la lista negra local: avisa y falla (revisión incompleta)', r.out);
fs.renameSync(lista + '.x', lista);
fs.rmSync(dir, { recursive: true, force: true });

// Sobre este repo: pasa; y agregar a propósito un monto real (tomado de la lista negra local) hace que falle.
const real = spawnSync('node', [GUARDIA], { encoding: 'utf8' });
check(real.status === 0, 'el repo actual pasa el guardia', real.stdout + real.stderr);
const listaReal = path.join(ROOT, 'docs', 'lista-negra.txt');
if (fs.existsSync(listaReal)) {
  const m = fs.readFileSync(listaReal, 'utf8').split(/\r?\n/).find(l => l.startsWith('monto:'));
  const tmp = path.join(ROOT, 'zz-prueba-guardia.txt');
  fs.writeFileSync(tmp, 'valor ' + m.slice(6) + '\n');
  try {
    const r2 = spawnSync('node', [GUARDIA], { encoding: 'utf8' });
    check(r2.status === 1 && /zz-prueba-guardia\.txt:1 {2}\[C\]/.test(r2.stdout), 'agregar un monto real al repo hace fallar el guardia', r2.stdout);
  } finally { fs.rmSync(tmp, { force: true }); }
} else console.log('(sin docs/lista-negra.txt: se omite la prueba con un monto real)');

console.log('\nFALLAS:', fails || 'ninguna');
process.exitCode = fails ? 1 : 0;
