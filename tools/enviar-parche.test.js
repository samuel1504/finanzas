// Pruebas de tools/enviar-parche.js contra el servidor falso (Code.gs real con Drive en memoria).
// Uso: node tools/enviar-parche.test.js
// Comprueba la vista previa (actual → nuevo, alerta > 30 %), la confirmación, la validación y que el token y la URL
// nunca aparezcan en lo que imprime.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'TOKEN-SECRETO-DE-PRUEBA-7Q2';
const FICTICIO = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'estado-ficticio.json'), 'utf8'));
let fails = 0;
const check = (cond, label, extra) => { console.log((cond ? 'OK   ' : 'FAIL ') + label + (!cond && extra !== undefined ? '\n' + extra : '')); if (!cond) fails++; };

const libre = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

(async () => {
  const port = await libre();
  const srv = spawn('node', [path.join(ROOT, 'apps-script', 'fake-server.js'), String(port), TOKEN], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise(res => srv.stdout.once('data', res));
  const base = `http://127.0.0.1:${port}`;
  const srvPost = async (p, body) => (await fetch(base + p, { method: 'POST', body: JSON.stringify(body) })).json();
  const dump = async () => (await fetch(base + '/__dump')).json();
  try {
    await srvPost('/__seed', { state: { state: FICTICIO, rev: 4 } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enviar-parche-'));
    const cfg = path.join(dir, 'conector.json');
    fs.writeFileSync(cfg, JSON.stringify({ url: base + '/exec', token: TOKEN }));
    const escribir = (nombre, obj) => { const f = path.join(dir, nombre); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
    const correr = (archivo, extra, entrada) => {
      const r = spawnSync('node', [path.join(__dirname, 'enviar-parche.js'), archivo, '--config', cfg].concat(extra || []), { input: entrada || '', encoding: 'utf8' });
      return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
    };
    const sinSecretos = out => !out.includes(TOKEN) && !out.includes(String(port)) && !out.includes('127.0.0.1');

    const ok = escribir('ok.json', { id: 'prueba-1', fecha: '2026-12-10', detalle: 'Saldos de ejemplo', fuente: 'Capturas de ejemplo', ops: [
      { tipo: 'saldo_instrumento', id: 'fondo_a', valor: 1300000, fecha: '2026-12-10', fuente: 'Captura de ejemplo' },        // +4,8 %
      { tipo: 'saldo_instrumento', id: 'fondo_dinamico', valor: 400000, fecha: '2026-12-10', fuente: 'Captura de ejemplo' }, // −51,8 % → alerta
      { tipo: 'saldo_fe', valor: 1150000, fecha: '2026-12-10', fuente: 'Captura de ejemplo' },
    ] });

    // 1) Solo validar: vista previa con actual → nuevo y alerta; no envía nada
    let r = correr(ok, ['--validar']);
    check(r.code === 0 && /Fondo A: \$1\.240\.000 → \$1\.300\.000/.test(r.out) && /Fondo de emergencia: \$1\.100\.000 → \$1\.150\.000/.test(r.out), 'vista previa: valor actual en el Drive → valor nuevo', r.out);
    check(/⚠ Fondo Dinámico: \$830\.000 → \$400\.000.*mayor al 30 %/.test(r.out) && !/⚠ Fondo A/.test(r.out), 'vista previa: alerta solo en los cambios mayores al 30 %', r.out);
    check(/no se envió nada/.test(r.out) && !(await dump()).parches, '--validar no envía nada', r.out);
    check(sinSecretos(r.out), 'el token y la URL no aparecen en la salida (validar)', r.out);

    // 2) Sin confirmación no se envía; con "si" sí
    r = correr(ok, [], 'no\n');
    check(/Cancelado/.test(r.out) && !(await dump()).parches, 'si no se confirma, no se envía', r.out);
    r = correr(ok, [], 'si\n');
    const d = await dump();
    check(r.code === 0 && /Enviado: prueba-1/.test(r.out) && d.parches && d.parches.parches.length === 1, 'con "si" se envía y queda en el Drive', r.out);
    check(d.state.rev === 4, 'enviar un parche no cambia el estado del Drive (lo aplica la app)');
    check(sinSecretos(r.out), 'el token y la URL no aparecen en la salida (envío)', r.out);
    r = correr(ok, [], 'si\n');
    check(/ya estaba en el Drive/.test(r.out) && (await dump()).parches.parches.length === 1, 'reenviar el mismo parche no lo duplica', r.out);

    // 3) Parche inválido: no pide confirmación y explica por qué
    const malo = escribir('malo.json', { id: 'prueba-2', fecha: '2026-12-10', detalle: 'x', fuente: 'x', ops: [{ tipo: 'saldo_fe', valor: 5, fecha: '2026-12-10' }] });
    r = correr(malo, [], 'si\n');
    check(r.code === 1 && /falta la fuente/.test(r.out) && (await dump()).parches.parches.length === 1, 'parche sin fuente: se rechaza antes de enviar', r.out);

    // 4) Anulación en la vista previa
    const an = escribir('an.json', { id: 'prueba-3', fecha: '2026-12-11', detalle: 'Corrige prueba-1', fuente: 'Revisión', ops: [{ tipo: 'anular', parche: 'prueba-1', motivo: 'cifra equivocada', fecha: '2026-12-11' }] });
    r = correr(an, ['--validar']);
    check(r.code === 0 && /Anula prueba-1.*cifra equivocada/.test(r.out), 'vista previa de una anulación muestra qué parche anula y el motivo', r.out);

    // 5) Token incorrecto: error sin mostrar el token
    fs.writeFileSync(cfg, JSON.stringify({ url: base + '/exec', token: 'OTRO-TOKEN-SECRETO-99' }));
    r = correr(ok, ['--validar']);
    check(r.code === 1 && /token inválido/.test(r.out) && !r.out.includes('OTRO-TOKEN-SECRETO-99') && !r.out.includes(String(port)), 'token incorrecto: error claro sin mostrar el token ni la URL', r.out);

    // 6) Plantilla con valores de ejemplo: se niega
    fs.writeFileSync(cfg, JSON.stringify({ url: 'https://script.google.com/macros/s/EJEMPLO/exec', token: 'PON-AQUI-TU-TOKEN' }));
    r = correr(ok, ['--validar']);
    check(r.code === 1 && /valores de ejemplo/.test(r.out), 'con la plantilla de ejemplo se niega a enviar', r.out);
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    srv.stdin.end();
  }
  console.log('\nFALLAS:', fails || 'ninguna');
  process.exitCode = fails ? 1 : 0;
})();
