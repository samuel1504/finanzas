// Servidor local que corre el Code.gs real con el Drive simulado, para las pruebas de la app en el navegador.
// Uso: node apps-script/fake-server.js <puerto> [token]   (token por omisión: tok)
//   GET/POST /exec      → doGet / doPost (como el Web App de Apps Script)
//   POST /__seed        → {state?, events?} reemplaza los archivos del Drive simulado
//   POST /__parche      → envía un parche como lo haría tools/enviar-parche.js (con el token de prueba)
//   GET  /__dump        → estado, copias de conflicto, respaldos, parches y propiedades
//   POST /__mode        → {postCors:false} el POST responde sin CORS (la app no puede leerlo); {failPost:true} el POST falla
const http = require('http');
const { createGas } = require('./gas-mock');

const port = +process.argv[2] || 8787;
const TOKEN = process.argv[3] || 'tok';
let g = createGas({ token: TOKEN });
let mode = { postCors: true, failPost: false };

const send = (res, code, obj, cors) => {
  const h = { 'Content-Type': 'application/json' };
  if (cors !== false) h['Access-Control-Allow-Origin'] = '*';
  res.writeHead(code, h); res.end(JSON.stringify(obj));
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    try {
      if (url.pathname === '/__reset') { g = createGas({ token: TOKEN }); mode = { postCors: true, failPost: false }; return send(res, 200, { ok: true }); }
      if (url.pathname === '/__seed') { const b = JSON.parse(body || '{}'); if (b.state) g.setStateFile(b.state); if (b.events) g.setEventsFile(b.events); return send(res, 200, { ok: true }); }
      if (url.pathname === '/__mode') { Object.assign(mode, JSON.parse(body || '{}')); return send(res, 200, mode); }
      if (url.pathname === '/__dump') return send(res, 200, { state: g.stateFile(), conflicts: g.conflicts(), backups: g.backups(), parches: g.parchesFile(), props: g.props });
      if (url.pathname === '/__parche') return send(res, 200, g.post({ action: 'parche', parche: JSON.parse(body || '{}') }));
      if (url.pathname === '/__dup') { g.addStateFile(JSON.parse(body || '{}')); return send(res, 200, { ok: true }); }   // agrega un finanzas-state.json duplicado
      if (url.pathname === '/exec' && req.method === 'GET') {
        const params = Object.fromEntries(url.searchParams.entries());
        return send(res, 200, JSON.parse(g.ctx.doGet({ parameter: params }).getContent()));
      }
      if (url.pathname === '/exec' && req.method === 'POST') {
        if (mode.failPost) return send(res, 500, { error: 'falla simulada' });
        const out = JSON.parse(g.ctx.doPost({ postData: { contents: body } }).getContent());
        return send(res, 200, out, mode.postCors);
      }
      send(res, 404, { error: 'no' });
    } catch (e) { send(res, 500, { error: String(e) }); }
  });
}).listen(port, '127.0.0.1', () => console.log('listo ' + port));

// Si quien lo lanzó cierra la entrada (termina la prueba, aunque sea con error), el servidor se apaga solo.
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
