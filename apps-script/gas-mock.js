// Simulación mínima de Google Apps Script (Drive, Gmail, propiedades, bloqueo, reloj) para correr Code.gs en Node.
// La usan sync.test.js y fake-server.js (pruebas de la app en el navegador).
const fs = require('fs'), vm = require('vm'), path = require('path');

function createGas(opts) {
  opts = opts || {};
  const props = {};
  let nextId = 1;
  const files = [];     // {id, name, content, folderId, trashed, updated}
  const folders = [];   // {id, name, trashed}
  const log = [];       // orden de llamadas relevantes (bloqueo, lecturas, escrituras)
  const mail = {};      // consulta de Gmail (prefijo "from:...") → [{id, date, subject, body}]

  // Reloj controlable: Code.gs ve este Date (new Date(), Date.now()).
  const RealDate = Date;
  let offset = 0;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  }
  const setNow = iso => { offset = new RealDate(iso).getTime() - RealDate.now(); };
  const now = () => RealDate.now() + offset;

  const fileObj = f => ({
    getId: () => f.id, getName: () => f.name,
    getBlob: () => ({ getDataAsString: () => { log.push('read:' + f.name); return f.content; } }),
    setContent: s => { log.push('write:' + f.name); f.content = s; f.updated = now(); },
    isTrashed: () => !!f.trashed, setTrashed: v => { f.trashed = !!v; },
    getLastUpdated: () => new RealDate(f.updated), getSize: () => Buffer.byteLength(f.content),
  });
  const iter = arr => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  const newFile = (name, content, folderId) => { const f = { id: 'f' + nextId++, name, content, folderId, trashed: false, updated: now() }; files.push(f); return f; };
  const folderObj = d => ({
    getId: () => d.id, getName: () => d.name, isTrashed: () => !!d.trashed,
    createFile: (name, content) => { const f = newFile(name, content, d.id); log.push((d.name === 'finanzas-conflictos' ? 'conflict:' : 'file:') + name); return fileObj(f); },
    getFiles: () => iter(files.filter(f => f.folderId === d.id).map(fileObj)),
    getFilesByName: name => iter(files.filter(f => f.folderId === d.id && f.name === name).map(fileObj)),
  });

  const lockState = { held: false, failNext: false };
  const ctx = {
    console, Date: FakeDate,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    DriveApp: {
      // Como en el Drive real: busca en todas las carpetas e incluye lo que está en la papelera.
      getFilesByName: name => iter(files.filter(f => f.name === name).map(fileObj)),
      createFile: (name, content) => { const f = newFile(name, content, null); log.push('write:' + name); return fileObj(f); },
      getFolderById: id => { const d = folders.find(x => x.id === id); if (!d) throw new Error('no existe'); return folderObj(d); },
      createFolder: name => { const d = { id: 'd' + nextId++, name, trashed: false }; folders.push(d); return folderObj(d); },
    },
    GmailApp: {
      search: q => Object.keys(mail).filter(k => q.startsWith(k)).flatMap(k => mail[k]).map(m => ({ getMessages: () => [{
        getId: () => m.id, getDate: () => new RealDate(m.date), getSubject: () => m.subject, getPlainBody: () => m.body }] })),
    },
    MimeType: { PLAIN_TEXT: 'text/plain' },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => ({ content: s, setMimeType() { return this; }, getContent() { return this.content; } }),
    },
    Utilities: {
      getUuid: () => 'uuid-' + nextId++,
      formatDate: (d, tz, fmt) => {   // en hora de Bogotá (UTC−5, sin horario de verano)
        const b = new RealDate(d.getTime() - 5 * 3600000), p = n => String(n).padStart(2, '0');
        return fmt.replace('yyyy', b.getUTCFullYear()).replace('MM', p(b.getUTCMonth() + 1)).replace('dd', p(b.getUTCDate()))
          .replace('HH', p(b.getUTCHours())).replace('mm', p(b.getUTCMinutes())).replace('ss', p(b.getUTCSeconds()));
      },
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          if (lockState.failNext) { lockState.failNext = false; log.push('lock:timeout'); throw new Error('timeout'); }
          if (lockState.held) throw new Error('bloqueo tomado dos veces');
          lockState.held = true; log.push('lock');
        },
        releaseLock: () => { lockState.held = false; log.push('unlock'); },
      }),
    },
    Logger: { log: () => {} },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8'), ctx);
  props.TOKEN = opts.token || 'tok';

  const enCarpeta = nombre => { const d = folders.find(x => x.name === nombre); return d ? files.filter(f => f.folderId === d.id) : []; };
  const vivos = name => files.filter(f => f.name === name && !f.trashed);
  const api = {
    ctx, props, files, folders, log, lockState, mail, setNow,
    get: params => JSON.parse(ctx.doGet({ parameter: Object.assign({ token: props.TOKEN }, params) }).getContent()),
    post: body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: props.TOKEN }, body)) } }).getContent()),
    // El estado vigente: el finanzas-state.json fuera de la papelera con mayor rev.
    stateFile: () => { const l = vivos('finanzas-state.json').map(f => JSON.parse(f.content)).sort((a, b) => (b.rev || 0) - (a.rev || 0)); return l[0] || null; },
    setStateFile: obj => { const l = vivos('finanzas-state.json'); const s = JSON.stringify(obj); if (l.length) { l[0].content = s; l[0].updated = now(); } else newFile('finanzas-state.json', s, null); },
    addStateFile: obj => newFile('finanzas-state.json', JSON.stringify(obj), null),   // un duplicado (p. ej. una copia hecha a mano)
    setEventsFile: obj => { const f = files.find(x => x.name === 'finanzas-events.json'); const s = JSON.stringify(obj); if (f) f.content = s; else newFile('finanzas-events.json', s, null); },
    parchesFile: () => { const f = files.find(x => x.name === 'finanzas-parches.json' && !x.trashed); return f ? JSON.parse(f.content) : null; },
    eventsFile: () => { const f = files.find(x => x.name === 'finanzas-events.json'); return f ? JSON.parse(f.content) : null; },
    conflicts: () => enCarpeta('finanzas-conflictos').filter(f => !f.trashed).map(f => ({ name: f.name, folderId: f.folderId, data: JSON.parse(f.content) })),
    backups: () => enCarpeta('finanzas-respaldos').map(f => ({ name: f.name, trashed: !!f.trashed, data: JSON.parse(f.content) })),
    eventArchive: () => enCarpeta('finanzas-eventos').filter(f => !f.trashed).map(f => ({ name: f.name, data: JSON.parse(f.content) })),
    // Crea un archivo directamente en una carpeta (para simular respaldos o copias viejas).
    putInFolder: (carpeta, prop, name, obj) => { ctx.carpeta_(carpeta, prop); const d = folders.find(x => x.name === carpeta); return newFile(name, JSON.stringify(obj), d.id); },
  };
  return api;
}

module.exports = { createGas };
