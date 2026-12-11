import atexit, functools, http.server, json, sys, socket, subprocess, threading, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')   # la consola de Windows no siempre usa UTF-8

ROOT = Path(__file__).resolve().parent
# Motor: Chromium por omisión; con --webkit, el motor de Safari con la pantalla y el agente de un iPhone.
WEBKIT = '--webkit' in sys.argv

# La app se abre por http (como en GitHub Pages), no como archivo: los navegadores no cargan módulos (core/) desde file://.
class _Estatico(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.json': 'application/json'}
    def log_message(self, *a): pass   # sin una línea por archivo servido
_WEB = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(_Estatico, directory=str(ROOT)))
threading.Thread(target=_WEB.serve_forever, daemon=True).start()
atexit.register(_WEB.shutdown)
URL = f'http://127.0.0.1:{_WEB.server_port}/index.html'

# Conector simulado: corre el Code.gs real con un Drive en memoria (apps-script/fake-server.js).
with socket.socket() as _s:
    _s.bind(('127.0.0.1', 0)); PORT = _s.getsockname()[1]
SERVER = subprocess.Popen(['node', str(ROOT / 'apps-script' / 'fake-server.js'), str(PORT)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
atexit.register(SERVER.terminate)   # se cierra aunque una prueba lance una excepción
SERVER.stdout.readline()   # "listo"
FEED = f'http://127.0.0.1:{PORT}/exec'
def srv(path, body=None):
    req = urllib.request.Request(f'http://127.0.0.1:{PORT}{path}', data=None if body is None else json.dumps(body).encode(), method='GET' if body is None else 'POST')
    with urllib.request.urlopen(req) as r: return json.loads(r.read())
def conectar(pg):   # configura el conector en la página y sincroniza (espera a que termine)
    pg.evaluate(f"(async () => {{ S.cfg.feedUrl = '{FEED}'; S.cfg.token = 'tok'; await syncAll(false); }})()")
def anotar(pg, desc, valor=10000, fecha='2026-12-08'):   # gasto anotado por el usuario en ese equipo
    pg.evaluate(f"S.gastosLog.push({{id:nid(), fecha:'{fecha}', cat:'comida', valor:{valor}, desc:'{desc}', origen:'manual'}}); markUser(); save();")
def descs(state): return [g['desc'] for g in (state or {}).get('gastosLog', [])]
fails = []
def check(cond, label, extra=''):
    print(('OK   ' if cond else 'FAIL ') + label + (' ' + str(extra) if (extra and not cond) else ''))
    if not cond: fails.append(label)

def fake_date(iso):
    return f"""(() => {{ const R = Date; const fixed = new R('{iso}').getTime();
      class D extends R {{ constructor(...a) {{ if (a.length) super(...a); else super(fixed); }} static now() {{ return fixed; }} }}
      window.Date = D; }})();"""

# Estado FICTICIO (ningún dato real): las pruebas parten de él en lugar de los datos que trae index.html.
FICTICIO = json.loads((ROOT / 'tests' / 'fixtures' / 'estado-ficticio.json').read_text(encoding='utf-8'))
def con_estado(estado):   # script que deja un estado en el equipo antes de abrir la app (solo la primera carga)
    return f"if(!localStorage.getItem('samuel_finanzas_v6')) localStorage.setItem('samuel_finanzas_v6', {json.dumps(estado if isinstance(estado, str) else json.dumps(estado))});"
LIMPIO = object()   # equipo sin nada guardado

with sync_playwright() as p:
    b = (p.webkit if WEBKIT else p.chromium).launch()
    DISP = p.devices['iPhone 13'] if WEBKIT else {'viewport': {'width': 390, 'height': 844}}
    print('Motor:', 'WebKit (iPhone 13)' if WEBKIT else 'Chromium')
    def newpage(date=None, init=None):
        # Por defecto el equipo arranca con el estado ficticio; init reemplaza eso; init=LIMPIO deja el equipo vacío.
        if init is None: init = con_estado(FICTICIO)
        elif init is LIMPIO: init = None
        ctx = b.new_context(**DISP)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'Failed to load resource' not in m.text else None)
        pg.route('https://www.datos.gov.co/**', lambda r: r.fulfill(status=200, body='[{"valor":"4100","vigenciahasta":"2026-12-09T00:00:00.000"}]', headers={'content-type':'application/json','access-control-allow-origin':'*'}))
        if date: pg.add_init_script(fake_date(date))
        if init: pg.add_init_script(init)
        return pg, errs

    # ── 1) Carga en diciembre con el estado ficticio: inicio, presupuesto, pantallas sin errores
    pg, errs = newpage('2026-12-09T10:00:00-05:00')
    pg.goto(URL)
    home = pg.inner_text('#screen-home')
    check('Última actualización de Claude' in home and 'Tu última actualización' in home, 'inicio: dos filas de actualización')
    check('$' not in pg.inner_text('#homeUpd'), 'inicio: sin cifras de dinero')
    st = pg.evaluate("S")
    b12 = st['presupuestos']['2026-12']
    cats = {c['id']: c for c in b12['cats']}
    check(st['v'] == 8 and len(b12['cats']) == 11, 'v8 con los 11 rubros del estado ficticio en dic 2026', (st['v'], len(b12['cats'])))
    check(cats['parq']['plan'] == 0 and cats['lavada']['plan'] == 42000 and cats['fe']['plan'] == 110000 and cats['inv_trii']['plan'] == 220000 and cats['inv_fic']['plan'] == 105000, 'dic: parqueadero 0, lavada 42k, FE 110k, Trii 220k, BC 105k', cats['parq'])
    check(sum(i['valor'] for i in b12['ingresos']) == 2850000, 'ingresos 2.850.000')
    pg.evaluate("goScreen('presupuesto')")
    check('Diciembre 2026' in pg.inner_text('#pMesLbl'), 'presupuesto abre en diciembre')
    dock = pg.inner_text('#pDock')
    check('Te falta asignar' in dock and '$2.029.000' in dock, 'dock: faltan $2.029.000 por asignar', dock)
    check('Lo necesario' in pg.inner_text('#pGrupos') and 'Ahorro e inversión' in pg.inner_text('#pGrupos'), 'grupos de la plantilla')
    # pagar FE desde el plan → sube el saldo del FE y queda gasto fijo
    fe0 = pg.evaluate("S.fe.actual")
    pg.click('#pGrupos [data-id="fe"] [data-pay]')
    check(abs(pg.evaluate("S.fe.actual") - fe0 - 110000) < 0.01, 'pagar FE suma 110.000 al fondo')
    check(pg.evaluate("!!pagoFijo('2026-12','fe')"), 'pago fijo FE registrado')
    pg.click('#pGrupos [data-id="fe"] [data-pay]')
    check(abs(pg.evaluate("S.fe.actual") - fe0) < 0.01 and not pg.evaluate("!!pagoFijo('2026-12','fe')"), 'desmarcar FE revierte el saldo')
    us0 = pg.evaluate("S.instrumentos.find(i=>i.id==='fondo_a').valorActual")
    pg.click('#pGrupos [data-id="inv_trii"] [data-pay]')
    check(abs(pg.evaluate("S.instrumentos.find(i=>i.id==='fondo_a').valorActual") - us0 - 220000) < 0.01, 'pagar Trii suma 220.000 al instrumento enlazado')
    # suscripción en USD toma la TRM al pagar
    pg.click('#pGrupos [data-id="claude"] [data-pay]'); pg.wait_for_timeout(300)
    check(pg.evaluate("pagoFijo('2026-12','claude').valor") == 82000, 'suscripción: 20 USD × TRM 4.100 = 82.000')
    # editar un valor actualiza el dock
    pg.fill('#pGrupos [data-id="comida"] input[data-f="plan"]', '260000'); pg.dispatch_event('#pGrupos [data-id="comida"] input[data-f="plan"]', 'input')
    check('$1.769.000' in pg.inner_text('#pDockAmt'), 'dock se actualiza al asignar comida 260k', pg.inner_text('#pDockAmt'))
    check(pg.evaluate("S.lastUserEdit") is not None, 'la edición marca tu última actualización')
    # ¿Cómo voy?
    pg.evaluate("verTabP('voy')")
    voy = pg.inner_text('#tab-voy')
    check('Pagos fijos por registrar' in voy, 'cómo voy: avisa pagos fijos pendientes')
    check('del plan usado' in voy, 'cómo voy: anillo')
    # ── Mis gastos
    pg.evaluate("goScreen('diaadia')")
    pg.fill('#gValor', '35000'); pg.fill('#gDesc', 'Almuerzo')
    pg.click('#gChips [data-cat="comida"]')
    g = pg.evaluate("S.gastosLog.find(x=>x.desc==='Almuerzo')")
    check(g and g['valor'] == 35000 and g['fecha'] == '2026-12-09' and g['cat'] == 'comida', 'anotar gasto: 35.000 en comida hoy', g)
    check('Almuerzo' in pg.inner_text('#gLista'), 'lista muestra el gasto')
    pg.click('#gChips [data-cat="comida"]')
    check('Primero escribe' in pg.inner_text('#gErr'), 'sin valor pide escribirlo')
    pg.evaluate("goScreen('presupuesto')"); pg.evaluate("verTabP('voy')")
    check('$35.000 / $260.000' in pg.inner_text('#vProg'), 'cómo voy cruza el gasto con el plan de comida', pg.inner_text('#vProg')[:200])
    # mes siguiente sin presupuesto → crear copiando (parqueadero vuelve a su valor normal, 130k)
    pg.evaluate("verTabP('plan')"); pg.evaluate("cambiarMesP(1)")
    check(pg.is_visible('#pSinPres'), 'enero 2027 sin presupuesto: ofrece crearlo')
    pg.click('#pSinPres button')
    b1 = pg.evaluate("S.presupuestos['2027-01']")
    c1 = {c['id']: c for c in b1['cats']}
    check(c1['parq']['plan'] == 130000 and c1['comida']['plan'] == 260000, 'enero copia diciembre con parqueadero 130k', (c1['parq']['plan'], c1['comida']['plan']))
    check(not any(i['recibido'] for i in b1['ingresos']), 'copia sin ingresos recibidos')
    # copiar a 12 meses
    pg.on('dialog', lambda d: d.accept())
    pg.evaluate("cambiarMesP(-1)"); pg.evaluate("copiarAdelante()")
    ks = pg.evaluate("Object.keys(S.presupuestos).sort()")
    check(ks[-1] == '2027-12' and len(ks) == 13, 'copiar a 12 meses crea ene–dic 2027', ks)
    check(pg.evaluate("S.presupuestos['2027-03'].cats.find(c=>c.id==='parq').plan") == 130000 and pg.evaluate("S.presupuestos['2027-12'].cats.find(c=>c.id==='parq').plan") == 130000, 'marzo y diciembre 2027: parqueadero 130k')
    for scr in ['home','presupuesto','diaadia','inversiones','fe']:
        pg.evaluate(f"goScreen('{scr}')")
    pg.evaluate("goScreen('fe')")
    check('a $110.000 al mes' in pg.inner_text('#feHero'), 'FE: meses a $110.000', pg.inner_text('#feHero'))
    check(not errs, 'sin errores de consola (flujo completo)', errs)

    # ── 2) Equipo sin datos (3.2c): la app no trae datos en el código; pide configurar el conector y no muestra cifras
    pg2, errs2 = newpage('2026-12-09T10:00:00-05:00', init=LIMPIO)
    pg2.goto(URL)
    s2 = pg2.evaluate("S")
    home2 = pg2.inner_text('#screen-home')
    check(not s2['instrumentos'] and s2['fe']['actual'] == 0 and s2['prestamo']['capital'] == 0 and not s2['historial'] and not s2['presupuestos'][s2['month']]['ingresos'], 'equipo nuevo: arranca vacío (sin instrumentos, saldos, préstamo ni ingresos)')
    check(all(c['plan'] == 0 for c in s2['presupuestos'][s2['month']]['cats']), 'equipo nuevo: la plantilla base tiene todo en $0')
    check('Configura el conector' in home2 and 'Todavía no hay actualizaciones' in home2, 'equipo nuevo: el inicio pide configurar el conector', home2)
    for scr in ['inversiones', 'fe', 'presupuesto', 'diaadia']:
        pg2.evaluate(f"goScreen('{scr}')")
        txt = pg2.inner_text(f'#screen-{scr}')
        montos = [m for m in __import__('re').findall(r'\$\s?[\d.]+', txt) if m.replace('$', '').replace('.', '').strip() not in ('0', '')]
        check(not montos, f'equipo nuevo: la pantalla {scr} no muestra cifras', montos)
    check(not errs2, 'sin errores (equipo vacío)', errs2)

    # ── 2b) Estado de una versión anterior a la 8: se guarda como copia sin tocarlo y el equipo toma los datos del Drive
    v6 = {'v': 6, 'updatedAt': '2026-12-02T00:00:00Z', 'month': '2026-12', 'ingresos': [{'id': 'salario', 'label': 'Salario', 'amount': 2100000, 'paid': True}], 'egresos': [], 'gastos': [{'id': 'g1', 'label': 'Cine', 'amount': 40000, 'cat': 'otro'}],
          'fe': {'actual': 1550000, 'meta': 2200000}, 'cfg': {'feedUrl': FEED, 'token': 'tok', 'lastEventTs': ''}}
    srv('/__reset', {}); srv('/__seed', {'state': {'state': FICTICIO, 'rev': 7}})
    pg3, errs3 = newpage('2026-12-09T10:00:00-05:00', init=con_estado(v6))
    pg3.goto(URL)
    pg3.wait_for_function("S.cfg.lastSync || S.cfg.lastError")
    s3 = pg3.evaluate("S")
    copia = json.loads(pg3.evaluate("localStorage.getItem('samuel_finanzas_previo')") or 'null')
    check(copia and copia['state']['v'] == 6 and copia['state']['fe']['actual'] == 1550000, 'estado anterior a v8: queda guardado como copia en el equipo, intacto')
    check(s3['v'] == 8 and s3['cfg']['baseRev'] == 7 and s3['fe']['actual'] == FICTICIO['fe']['actual'] and len(s3['instrumentos']) == len(FICTICIO['instrumentos']), 'estado anterior a v8: el equipo toma el estado del Drive', (s3['cfg']['baseRev'], s3['fe']))
    check(srv('/__dump')['state']['rev'] == 7, 'estado anterior a v8: no se sube nada encima del Drive')
    pg3.evaluate("goScreen('home')")
    check('versión anterior' in pg3.inner_text('#homeUpd'), 'estado anterior a v8: el inicio lo avisa')
    check(not errs3, 'sin errores (estado anterior)', errs3)

    # ── 3) Conector: depósito Trii marca el aporte de su mes; ingreso igual marca recibido
    events = {'events': [
        {'id':'e1','ts':'2026-12-02T14:00:00Z','fecha':'2026-12-02','tipo':'trii_deposito','monto':220000,'detalle':'Depósito Trii'},
        {'id':'e2','ts':'2026-12-02T15:00:00Z','fecha':'2026-12-02','tipo':'bc_ingreso','monto':520000,'detalle':'ARRENDATARIO EJEMPLO'},
        {'id':'e0','ts':'2026-09-30T15:00:00Z','fecha':'2026-09-30','tipo':'trii_deposito','monto':220000,'detalle':'Depósito viejo'},
    ]}
    pg4, errs4 = newpage('2026-12-09T10:00:00-05:00')
    srv('/__reset', {}); srv('/__seed', {'events': events})
    pg4.goto(URL)
    us0 = pg4.evaluate("S.instrumentos.find(i=>i.id==='fondo_a').valorActual")
    pg4.evaluate(f"S.cfg.feedUrl='{FEED}'; S.cfg.token='tok'; save();")
    pg4.evaluate("syncAll(true)"); pg4.wait_for_timeout(800)
    s4 = pg4.evaluate("S")
    pago = [g for g in s4['gastosLog'] if g['origen']=='fijo' and g['cat']=='inv_trii']
    check(len(pago) == 1 and pago[0].get('auto'), 'depósito Trii marca el aporte de diciembre (auto)', pago)
    check(abs(next(i for i in s4['instrumentos'] if i['id']=='fondo_a')['valorActual'] - us0 - 220000) < 0.01, 'el aporte suma al instrumento enlazado')
    check(next(i for i in s4['presupuestos']['2026-12']['ingresos'] if i['id']=='arriendo')['recibido'], 'ingreso 520.000 marca Arriendo recibido')
    pg4.evaluate("syncAll(true)"); pg4.wait_for_timeout(500)
    s4b = pg4.evaluate("S")
    check(len([g for g in s4b['gastosLog'] if g['origen']=='fijo' and g['cat']=='inv_trii']) == 1, 'reintento no duplica')
    pg4.wait_for_timeout(3300)
    d4 = srv('/__dump')
    check(d4['state'] and d4['state']['state']['cfg'] == {}, 'respaldo se sube sin URL ni token', d4['state'] and d4['state']['state'].get('cfg'))
    check(not errs4, 'sin errores (sync)', errs4)

    # ── 4) Rollover: abrir en enero crea el presupuesto copiando diciembre
    st_dec = pg.evaluate("localStorage.getItem('samuel_finanzas_v6')")
    pg5, errs5 = newpage('2027-01-03T09:00:00-05:00', init=con_estado(st_dec))
    pg5.goto(URL)
    s5 = pg5.evaluate("S")
    check(s5['month'] == '2027-01' and '2027-01' in s5['presupuestos'], 'rollover a enero 2027')
    check(not errs5, 'sin errores (rollover)', errs5)

    # ── 4b) Inversiones por instrumento y fondo de emergencia (estado ficticio, 9 dic)
    pg7, errs7 = newpage('2026-12-09T11:00:00-05:00')
    pg7.goto(URL)
    s7 = pg7.evaluate("S")
    check(s7['v'] == 8 and s7['patches'] == FICTICIO['patches'] and s7['fe']['actual'] == FICTICIO['fe']['actual'], 'v8: las actualizaciones ya registradas no se vuelven a aplicar')
    check(s7['prestamo']['capital'] == 1200000 and s7['prestamo']['entregado'], 'préstamo de ejemplo entregado')
    check(abs(pg7.evaluate("patrimonioTotal()") - (3605000 + 1100000 + 1200000)) < 1, 'patrimonio total = invertido + FE + préstamo', pg7.evaluate("patrimonioTotal()"))
    check(abs(pg7.evaluate("totalInstrumentos()") - 3605000) < 1, 'total invertido 3.605.000 (Trii 3.195.000 + Bancolombia 410.000)', pg7.evaluate("totalInstrumentos()"))
    trii = sum(i['valorActual'] for i in s7['instrumentos'] if i['plataforma'].startswith('Trii') and i.get('estado') != 'cerrado')
    check(abs(trii - s7['trii']['total']) < 0.01, 'Trii cuadra con el total de la plataforma', trii)
    pg7.evaluate("goScreen('inversiones')")
    lst = pg7.inner_text('#invLista')
    check('Fondo Dinámico' in lst and '$52.000' in lst and '6,68%' in lst, 'lista estilo Trii con ganancia del fondo de acumulación', lst[:300])
    check('ACCIONZ' in pg7.text_content('#invCerrados') and 'ACCIONW' in pg7.text_content('#invCerrados'), 'cerrados: ACCIONZ y ACCIONW')
    pg7.evaluate("abrirInstrumento('acciones_b')")
    det = pg7.inner_text('#screen-instrumento')
    check('ACCIONX' in det and '$610.000' in det and '15 ene 2025' in det, 'detalle acciones: tabla por acción y valor inicial con fecha', det[:400])
    pg7.evaluate("abrirInstrumento('fondo_c')")
    check('Historial de saldos' in pg7.inner_text('#screen-instrumento'), 'detalle de un fondo abre')
    pg7.on('dialog', lambda d: d.accept())
    pg7.evaluate("goScreen('presupuesto')"); pg7.fill('#pMesOtro', '2027-02'); pg7.evaluate("pegarEnMes()")
    check(pg7.evaluate("!!S.presupuestos['2027-02'] && !S.presupuestos['2027-01']"), 'pegar el plan en otro mes (feb 2027)')
    pg7.evaluate("cambiarMesP(1)"); pg7.fill('#pMesOtro', '2027-02'); pg7.evaluate("copiarDesdeMes()")
    check(pg7.evaluate("!!S.presupuestos['2027-01']"), 'traer el plan de otro mes (ene 2027 desde feb)')
    pg7.evaluate("goScreen('fe')")
    pg7.fill('#feUsoValor', '60000'); pg7.fill('#feUsoMotivo', 'Arreglo carro')
    pg7.evaluate("registrarUsoFE()")
    check(abs(pg7.evaluate("S.fe.actual") - 1040000) < 0.01 and pg7.evaluate("S.feMovs.some(m=>m.tipo==='uso'&&m.monto===60000)"), 'uso del FE resta y queda registrado')
    pg7.evaluate("toggleAporteFE()")
    check(abs(pg7.evaluate("S.fe.actual") - 1150000) < 0.01 and pg7.evaluate("!!pagoFijo('2026-12','fe')"), 'aporte desde la pantalla FE suma y marca el presupuesto')
    pg7.fill('#feSaldoNu', '1.160.000,50'); pg7.evaluate("actualizarSaldoFE()")
    check(abs(pg7.evaluate("S.fe.actual") - 1160000.5) < 0.01 and pg7.evaluate("S.feMovs.some(m=>m.tipo==='ajuste'&&Math.abs(m.monto-10000.5)<0.01)"), 'actualizar con el saldo del banco registra el ajuste')
    st7 = pg7.evaluate("localStorage.getItem('samuel_finanzas_v6')")
    pg8, errs8 = newpage('2026-12-10T09:00:00-05:00', init=con_estado(st7))
    pg8.goto(URL)
    check(abs(pg8.evaluate("S.fe.actual") - 1160000.5) < 0.01, 'al recargar no se vuelve a aplicar la actualización')
    check(not errs7 and not errs8, 'sin errores (inversiones y FE)', errs7 + errs8)

    # ── 5) Snapshot rápido (inversiones)
    pg6, errs6 = newpage('2026-12-09T10:00:00-05:00')
    pg6.goto(URL)
    pg6.evaluate("goScreen('inversiones')"); pg6.click("#invAcciones button:has-text('Snapshot rápido')")
    pg6.fill('#qTrii', '3050000'); pg6.fill('#qBc', '520000'); pg6.fill('#qFe', '950000')
    pg6.evaluate("saveQuick()")
    s6 = pg6.evaluate("S")
    check(abs(pg6.evaluate("totalInstrumentos()") - 3570000) < 1, 'snapshot rápido: portafolio invertido 3.570.000')
    check(s6['fe']['actual'] == 950000 and s6['lastSnapshotDate'] == '2026-12-09', 'snapshot rápido: FE y fecha')
    check(not errs6, 'sin errores (snapshot)', errs6)

    # ── 6) Sincronización con versiones (etapa 2.1) contra el Code.gs real con el Drive simulado
    DIC = '2026-12-09T10:00:00-05:00'
    def estado_base(marca=None):   # estado de un equipo, como lo subiría la app vieja (sin cfg)
        p, _ = newpage(DIC); p.goto(URL)
        if marca: anotar(p, marca)
        st = p.evaluate("(() => { const c = JSON.parse(JSON.stringify(S)); c.cfg = {}; c.updatedAt = '2026-12-09T14:00:00.000Z'; return c; })()")
        p.context.close(); return st
    def dialogos(p):
        n = []; p.on('dialog', lambda d: (n.append(d.message), d.accept() if p._acepta else d.dismiss())); p._acepta = True; return n

    # 6a) Equipo nuevo + Drive con datos: al configurar el conector se recuperan los datos y el Drive no se pisa
    srv('/__reset', {}); srv('/__seed', {'state': {'state': estado_base('DATO_DEL_CELULAR')}})
    pa, ea = newpage(DIC, init=LIMPIO); dl = dialogos(pa); pa.goto(URL)
    pa.evaluate("openConfig()"); pa.fill('#cfgUrl', FEED); pa.fill('#cfgToken', 'tok')
    pa.click('#configModal .btn-primary')
    pa.wait_for_function("S.cfg.lastSync || S.cfg.lastError"); pa.wait_for_timeout(3500)   # deja correr cualquier subida pendiente
    d = srv('/__dump')
    check('DATO_DEL_CELULAR' in descs(pa.evaluate("S")), 'equipo nuevo: recupera los datos del Drive al configurar el conector', descs(pa.evaluate("S")))
    check('DATO_DEL_CELULAR' in descs(d['state']['state']), 'equipo nuevo: el Drive conserva sus datos (no se sobrescribe)', descs(d['state']['state']))
    check(not d['conflicts'] and not dl, 'equipo nuevo: sin conflictos ni preguntas', (d['conflicts'], dl))
    check(not ea, 'sin errores (equipo nuevo)', ea)

    # 6b) Dos equipos editan a la vez; el segundo conserva lo suyo y lo del primero queda como copia
    srv('/__reset', {}); srv('/__seed', {'state': {'state': estado_base()}})
    pA, eA = newpage(DIC); dA = dialogos(pA); pA.goto(URL); conectar(pA)
    pB, eB = newpage(DIC); dB = dialogos(pB); pB.goto(URL); conectar(pB)
    check(pA.evaluate("S.cfg.baseRev") == 0 and pB.evaluate("S.cfg.baseRev") == 0, 'los dos equipos parten de la versión 0 del Drive')
    anotar(pA, 'A1'); pA.evaluate("pushNow()")
    check(srv('/__dump')['state']['rev'] == 1, 'equipo A sube: versión 1')
    anotar(pB, 'B1'); pB.evaluate("pushNow()")
    d = srv('/__dump'); copias = [(c['name'], descs(c['data']['state'])) for c in d['conflicts']]
    check(len(dB) == 1 and not dA, 'equipo B: se le pregunta una vez qué conservar', dB)
    check('B1' in descs(d['state']['state']) and 'A1' not in descs(d['state']['state']) and d['state']['rev'] == 2, 'B elige lo suyo: el Drive queda con B1 (versión 2)', (descs(d['state']['state']), d['state']['rev']))
    check(any('A1' in x[1] and 'reemplazado' in x[0] for x in copias) and any('B1' in x[1] and 'rechazado' in x[0] for x in copias), 'nada se pierde: lo de A queda como copia de conflicto', copias)
    # A, con lo suyo sin subir, elige ahora lo del Drive: su versión queda como copia y adopta la de B
    pA._acepta = False; anotar(pA, 'A2'); pA.evaluate("pushNow()")
    sA = pA.evaluate("S"); d = srv('/__dump')
    check('B1' in descs(sA) and 'A2' not in descs(sA) and pA.evaluate("S.cfg.baseRev") == 2, 'A elige el Drive: queda con lo de B', descs(sA))
    check(any('A2' in descs(c['data']['state']) and 'descartado' in c['name'] for c in d['conflicts']), 'lo descartado en A queda como copia en el Drive', [c['name'] for c in d['conflicts']])
    check('A2' in (pA.evaluate("localStorage.getItem('samuel_finanzas_conflicto')") or ''), 'y también como copia en el equipo')
    check(len({c['folderId'] for c in d['conflicts']}) == 1 and all(c['name'].startswith('conflicto_2') for c in d['conflicts']), 'copias en una sola carpeta, con fecha y equipo en el nombre', [c['name'] for c in d['conflicts']])
    check(not eA and not eB, 'sin errores (dos equipos)', eA + eB)

    # 6c) Equipo viejo que solo hizo el cierre de mes: toma lo del Drive sin preguntar y no lo pisa
    srv('/__reset', {}); srv('/__seed', {'state': {'state': estado_base()}})
    pC, _ = newpage(DIC); pC.goto(URL); conectar(pC); stC = pC.evaluate("localStorage.getItem('samuel_finanzas_v6')"); pC.context.close()
    pA, _ = newpage(DIC); pA.goto(URL); conectar(pA); anotar(pA, 'A1'); pA.evaluate("pushNow()"); pA.context.close()
    pC, eC = newpage('2027-01-03T09:00:00-05:00', init=con_estado(stC))
    dC = dialogos(pC); pC.goto(URL)
    pC.wait_for_function("S.cfg.lastSync && !S.cfg.dirty")
    # "sin pendientes" también se cumple un instante entre tomar el Drive y subir enero: se espera (máx. 5 s) a que llegue
    for _ in range(50):
        d = srv('/__dump')
        if '2027-01' in d['state']['state'].get('presupuestos', {}): break
        pC.wait_for_timeout(100)
    check(not dC and 'A1' in descs(d['state']['state']) and '2027-01' in d['state']['state']['presupuestos'], 'equipo viejo en enero: conserva A1 del Drive y agrega enero sin preguntar', (dC, descs(d['state']['state'])))
    check(not eC, 'sin errores (equipo viejo)', eC)

    # 6d) Celular con la app vieja (sin versión) y el Drive igual a su estado: no pregunta nada
    srv('/__reset', {})
    p0, _ = newpage(DIC); p0.goto(URL); anotar(p0, 'VIEJO')
    st0 = p0.evaluate(f"(() => {{ const c = JSON.parse(JSON.stringify(S)); c.cfg = {{feedUrl:'{FEED}', token:'tok', lastSync:null, lastError:null, lastEventTs:''}}; return c; }})()"); p0.context.close()
    remoto = dict(st0); remoto['cfg'] = {}; srv('/__seed', {'state': {'state': remoto}})
    pV, eV = newpage(DIC, init=con_estado(st0))
    dV = dialogos(pV); pV.goto(URL); pV.wait_for_function("S.cfg.lastSync || S.cfg.lastError")
    check(not dV and pV.evaluate("S.cfg.baseRev") == 0 and 'VIEJO' in descs(pV.evaluate("S")), 'transición: estado igual al del Drive → versión 0 sin preguntar', (dV, pV.evaluate("S.cfg.baseRev")))
    check(not eV, 'sin errores (transición)', eV)

    # 6e) Respuesta del POST ilegible (sin CORS): se confirma con un GET de la versión
    srv('/__reset', {}); srv('/__mode', {'postCors': False})
    pE, eE = newpage(DIC); pE.goto(URL); conectar(pE)
    anotar(pE, 'E1'); pE.evaluate("pushNow()")
    d = srv('/__dump')
    check('E1' in descs(d['state']['state']) and pE.evaluate("S.cfg.baseRev") == d['state']['rev'] and not pE.evaluate("S.cfg.dirty"), 'POST ilegible: la subida se confirma por GET', (pE.evaluate("S.cfg"), d['state']['rev']))
    pE.evaluate("goScreen('home')")
    check('Conector OK' in pE.inner_text('#syncBar'), 'barra: Conector OK cuando la versión remota coincide', pE.inner_text('#syncBar'))
    # La barra del conector vive en Inicio y no se repite en Inversiones
    check(pE.is_visible('#screen-home #syncBar') and pE.evaluate("document.querySelectorAll('#syncBar').length") == 1, 'inicio: muestra la barra del conector (una sola en toda la app)')
    pE.evaluate("goScreen('inversiones')")
    inv = pE.text_content('#screen-inversiones')   # sin el estilo en mayúsculas de los botones
    check('Conector OK' not in inv and 'versión' not in inv and 'Último respaldo' not in inv and 'Sincronizar' not in inv, 'inversiones: la barra del conector ya no aparece', inv[-300:])
    check('Snapshot rápido' in inv and 'Detalle' in inv, 'inversiones: conserva Snapshot rápido y Detalle')
    pE.evaluate("goScreen('home')")
    pE.evaluate("S.cfg.remoteRev = S.cfg.baseRev + 1; renderSyncBar()")
    check('Conector OK' not in pE.inner_text('#syncBar'), 'barra: no dice OK si la versión remota no coincide', pE.inner_text('#syncBar'))
    # 6f) La subida falla: la barra lo dice y el cambio sigue pendiente
    srv('/__mode', {'postCors': True, 'failPost': True})
    anotar(pE, 'E2'); pE.evaluate("pushNow()"); pE.evaluate("renderSyncBar()")
    bar = pE.inner_text('#syncBar')
    check('Conector OK' not in bar and 'No se pudo subir' in bar and pE.evaluate("S.cfg.dirty"), 'subida fallida: la barra avisa y el cambio queda pendiente', bar)
    srv('/__mode', {'failPost': False}); pE.evaluate("pushNow()"); pE.evaluate("renderSyncBar()")
    check('E2' in descs(srv('/__dump')['state']['state']) and 'Conector OK' in pE.inner_text('#syncBar'), 'al volver la conexión, el cambio pendiente se sube', pE.inner_text('#syncBar'))
    esperados = ('falla simulada', '500', 'blocked by CORS policy',   # provocados a propósito en 6e y 6f (Chromium)
                 'is not allowed by Access-Control-Allow-Origin', 'due to access control checks')   # lo mismo, en WebKit
    check(not [e for e in eE if not any(x in e for x in esperados)], 'sin errores (confirmación y fallas)', eE)

    # ── 7) Etapa 2.2: anti-duplicados, movimientos sin tope, respaldos e importación
    ev7 = {'events': [
        {'id':'e1','ts':'2026-12-02T14:00:00Z','fecha':'2026-12-02','tipo':'trii_deposito','monto':220000,'detalle':'Depósito Trii'},
        {'id':'e2','ts':'2026-12-02T15:00:00Z','fecha':'2026-12-02','tipo':'bc_ingreso','monto':520000,'detalle':'ARRENDATARIO EJEMPLO'}]}
    srv('/__reset', {}); srv('/__seed', {'events': ev7})
    p7, e7 = newpage(DIC); p7.goto(URL); conectar(p7)
    marcado = "({trii: S.gastosLog.filter(g => g.origen==='fijo' && g.cat==='inv_trii').length, ingreso: S.presupuestos['2026-12'].ingresos.find(i=>i.id==='arriendo').recibido, us: S.instrumentos.find(i=>i.id==='fondo_a').valorActual})"
    m0 = p7.evaluate(marcado)
    check(m0['trii'] == 1 and m0['ingreso'], 'el conector marca el aporte a Trii y el ingreso', m0)
    # El usuario los desmarca (no correspondían); luego la app vieja recorta los movimientos y llegan de nuevo los mismos eventos.
    p7.evaluate("quitarGasto(pagoFijo('2026-12','inv_trii').id); S.presupuestos['2026-12'].ingresos.find(i=>i.id==='arriendo').recibido = false; markUser(); save();")
    m1 = p7.evaluate(marcado)
    p7.evaluate("S.movimientos = S.movimientos.filter(m => !['e1','e2'].includes(m.id)); S.cfg.lastEventTs = ''; save();")
    p7.evaluate("syncAll(false)")
    check(p7.evaluate(marcado) == m1, 'recorte de movimientos + reenvío: no vuelve a marcar aporte ni ingreso (lo reconoce por eventosVistos)', p7.evaluate(marcado))
    check(p7.evaluate("applyEvents(" + json.dumps(ev7['events']) + ")") == 0, 'reenvío directo tras recortar movimientos: 0 eventos nuevos')
    p7.evaluate("S.eventosVistos = []; S.movimientos.unshift({id:'e1', tipo:'trii_deposito'}, {id:'e2', tipo:'bc_ingreso'});")
    check(p7.evaluate("applyEvents(" + json.dumps(ev7['events']) + ")") == 0 and p7.evaluate(marcado) == m1, 'recorte de eventosVistos + reenvío: lo reconoce por los movimientos guardados')
    p7.evaluate("S.eventosVistos = []; S.movimientos = S.movimientos.filter(m => !['e1','e2'].includes(m.id));")
    check(p7.evaluate("applyEvents(" + json.dumps(ev7['events']) + ")") == 2, 'control: sin ninguna de las dos fuentes, los eventos sí cuentan como nuevos')
    # Movimientos sin tope (antes se cortaban en 100)
    p7.evaluate("for (let k = 0; k < 150; k++) logMov({id:'mx' + k, tipo:'traslado', monto:k, detalle:'prueba', fecha:'2026-12-08'}); markUser(); save();")
    p7.evaluate("pushNow()")
    d7 = srv('/__dump')
    check(p7.evaluate("S.movimientos.filter(m => m.id.startsWith('mx')).length") == 150 and len([m for m in d7['state']['state']['movimientos'] if m['id'].startswith('mx')]) == 150, 'movimientos sin tope: 150 en el equipo y en el Drive')
    # Respaldos visibles en la barra
    p7.evaluate("goScreen('home')")
    bar7 = p7.inner_text('#syncBar')
    hoy = [b for b in d7['backups'] if not b['trashed'] and not b['name'].endswith('_antes.json')]
    check(len(hoy) == 1 and 'Último respaldo' in bar7, 'barra: muestra el último respaldo del Drive', (bar7, [b['name'] for b in d7['backups']]))
    # Archivo duplicado en el Drive: aviso en la barra
    srv('/__dup', {'state': {'v': 8, 'marca': 'copia'}, 'rev': 0})
    p7.evaluate("syncAll(false)"); p7.evaluate("renderSyncBar()")
    check('2 archivos finanzas-state.json' in p7.inner_text('#syncBar'), 'barra: avisa si hay dos finanzas-state.json en el Drive', p7.inner_text('#syncBar'))
    # Importar un respaldo_*.json del Drive tal cual se descarga
    resp = json.dumps(hoy[0]['data'])
    pI, eI = newpage(DIC); pI.goto(URL)
    pI.evaluate("openConfig()"); pI.fill('#cfgImport', resp); pI.evaluate("importarJSON()")
    check(pI.evaluate("S.movimientos.filter(m => m.id.startsWith('mx')).length") == 150, 'importar un respaldo_*.json del Drive restaura el estado')
    check(not e7 and not eI, 'sin errores (etapa 2.2)', e7 + eI)

    # ── 8) Etapa 3.2b: actualizaciones de Claude por el Drive (parches)
    def parche(pid, ops, fecha='2026-12-10', detalle=None):
        return srv('/__parche', {'id': pid, 'fecha': fecha, 'detalle': detalle or ('Actualización de ejemplo ' + pid), 'fuente': 'Capturas de ejemplo', 'ops': ops})
    def op(**k): return dict({'fecha': '2026-12-10', 'fuente': 'Captura de ejemplo'}, **k)
    def inst(st, iid): return next(i for i in st['instrumentos'] if i['id'] == iid)
    def de_parche(st, iid, pid): return [h for h in inst(st, iid)['hist'] if h.get('parche') == pid]
    base_us = FICTICIO_US = next(i for i in FICTICIO['instrumentos'] if i['id'] == 'fondo_a')['valorActual']
    base_fe = FICTICIO['fe']['actual']
    srv('/__reset', {}); srv('/__seed', {'state': {'state': estado_base()}})
    r = parche('pt-1', [op(tipo='saldo_instrumento', id='fondo_a', valor=1310000, ganancia=41000, pct=3.2),
                      op(tipo='saldo_fe', valor=1170000),
                      op(tipo='resumen_trii', total=3265000, twr=6.1, rendimiento=133000),
                      op(tipo='saldo_instrumento', id='fondo_c', valor=999000, fecha='2026-01-05')],   # dato viejo: solo historial
              detalle='Saldos de ejemplo al 10 dic')
    check(r.get('ok'), 'el conector guarda el parche p1', r)
    check(not parche('pmalo', [{'tipo': 'saldo_fe', 'valor': 5, 'fecha': '2026-12-10'}]).get('ok'), 'el conector rechaza un parche con una cifra sin fuente')
    pP, eP = newpage(DIC); pP.goto(URL); conectar(pP)
    sP = pP.evaluate("S"); d = srv('/__dump')
    check(inst(sP, 'fondo_a')['valorActual'] == 1310000 and len(de_parche(sP, 'fondo_a', 'pt-1')) == 1 and any(h['valor'] == base_us for h in inst(sP, 'fondo_a')['hist']), 'parche: cambia el saldo y el valor anterior queda en el historial', inst(sP, 'fondo_a')['hist'])
    check(inst(sP, 'fondo_c')['valorActual'] == inst(FICTICIO, 'fondo_c')['valorActual'] and len(de_parche(sP, 'fondo_c', 'pt-1')) == 1, 'parche: un dato más viejo que el último queda en el historial sin cambiar el saldo')
    check(sP['fe']['actual'] == 1170000 and any(m.get('parche') == 'pt-1' and abs(m['monto'] - (1170000 - base_fe)) < 0.01 for m in sP['feMovs']) and sP['trii']['total'] == 3265000, 'parche: FE y resumen de Trii con su movimiento en el historial')
    check('pt-1' in d['state']['state']['patches'] and d['state']['rev'] == 1 and d['state']['state']['fe']['actual'] == 1170000, 'parche: se sube al Drive con versión nueva (0 → 1)', d['state']['rev'])
    check(any(b['name'].endswith('_antes.json') and b['data'].get('rev', 0) == 0 and 'pt-1' not in b['data']['state']['patches'] for b in d['backups']), 'parche: queda el respaldo de antes del cambio')
    pP.evaluate("goScreen('home')")
    check('Saldos de ejemplo al 10 dic' in pP.inner_text('#homeUpd'), 'inicio: muestra la última actualización de Claude que llegó por el Drive', pP.inner_text('#homeUpd'))
    pP.evaluate("syncAll(false)")
    check(len(de_parche(pP.evaluate("S"), 'fondo_a', 'pt-1')) == 1 and srv('/__dump')['state']['rev'] == 1, 'parche: la siguiente sincronización no lo vuelve a aplicar')
    pQ, eQ = newpage(DIC); pQ.goto(URL); conectar(pQ)
    check(len(de_parche(pQ.evaluate("S"), 'fondo_a', 'pt-1')) == 1 and inst(pQ.evaluate("S"), 'fondo_a')['valorActual'] == 1310000, 'otro equipo: toma el estado con el parche y no lo duplica')
    # La app vieja sube su estado (sin p1) encima: la app nueva lo reaplica UNA vez en la siguiente sincronización
    viejo = estado_base('DEL_CELULAR'); viejo['updatedAt'] = '2026-12-10T20:00:00.000Z'
    import urllib.request as _u
    with _u.urlopen(_u.Request(FEED, data=json.dumps({'token': 'tok', 'state': viejo}).encode(), method='POST')) as _r: rv = json.loads(_r.read())
    dv = srv('/__dump')
    check(rv.get('ok') and 'pt-1' not in dv['state']['state']['patches'] and 'DEL_CELULAR' in descs(dv['state']['state']), 'app vieja: sube su estado sin el parche (regla por fecha)', rv)
    pP.evaluate("syncAll(false)"); sP = pP.evaluate("S"); d = srv('/__dump')
    check('DEL_CELULAR' in descs(sP) and len(de_parche(sP, 'fondo_a', 'pt-1')) == 1 and inst(sP, 'fondo_a')['valorActual'] == 1310000, 'tras la app vieja: la app nueva conserva lo del celular y reaplica el parche una sola vez', (descs(sP), de_parche(sP, 'fondo_a', 'pt-1')))
    check('pt-1' in d['state']['state']['patches'] and 'DEL_CELULAR' in descs(d['state']['state']) and len([h for h in inst(d['state']['state'], 'fondo_a')['hist'] if h.get('parche') == 'pt-1']) == 1, 'tras la app vieja: el Drive vuelve a tener el parche (una vez) y lo del celular')
    pP.evaluate("syncAll(false)")
    check(len(de_parche(pP.evaluate("S"), 'fondo_a', 'pt-1')) == 1, 'y otra sincronización no lo repite')
    # Anular p1: revierte su efecto dejando rastro
    r = parche('pt-2', [{'tipo': 'anular', 'parche': 'pt-1', 'motivo': 'cifras de otra fecha', 'fecha': '2026-12-11'}], fecha='2026-12-11', detalle='Anula pt-1')
    check(r.get('ok'), 'el conector guarda la anulación', r)
    pP.evaluate("syncAll(false)"); sP = pP.evaluate("S")
    h1 = de_parche(sP, 'fondo_a', 'pt-1')
    check(inst(sP, 'fondo_a')['valorActual'] == base_us and len(h1) == 1 and h1[0].get('anulado'), 'anular: el saldo vuelve al anterior y la cifra anulada queda marcada en el historial', h1)
    check(sP['fe']['actual'] == base_fe and any(m['tipo'] == 'anulado' for m in sP['feMovs']) and any(m.get('parche') == 'pt-1' and m.get('anulado') for m in sP['feMovs']), 'anular: el FE vuelve al anterior y queda el movimiento de la anulación')
    check(sP['trii']['total'] == FICTICIO['trii']['total'] and next(r for r in sP['parchesLog'] if r['id'] == 'pt-1')['anulado']['motivo'] == 'cifras de otra fecha', 'anular: el resumen de Trii vuelve y el registro guarda el motivo')
    pP.evaluate("goScreen('home')")
    check('Saldos de ejemplo al 10 dic' not in pP.inner_text('#homeUpd'), 'inicio: un parche anulado ya no aparece como última actualización')
    pP.evaluate("goScreen('fe')")
    check('(anulado)' in pP.inner_text('#feMovs') and 'Actualización anulada' in pP.inner_text('#feMovs'), 'pantalla FE: muestra lo anulado y la anulación')
    # Un parche anulado no se vuelve a aplicar, aunque la app vieja vuelva a subir un estado sin ninguno de los dos
    viejo2 = estado_base('OTRA_VEZ'); viejo2['updatedAt'] = '2026-12-11T20:00:00.000Z'
    with _u.urlopen(_u.Request(FEED, data=json.dumps({'token': 'tok', 'state': viejo2}).encode(), method='POST')) as _r: json.loads(_r.read())
    pP.evaluate("syncAll(false)"); sP = pP.evaluate("S")
    check(inst(sP, 'fondo_a')['valorActual'] == base_us and not de_parche(sP, 'fondo_a', 'pt-1') and next(r for r in sP['parchesLog'] if r['id'] == 'pt-1').get('sinAplicar'), 'un parche anulado no se vuelve a aplicar', [r for r in sP['parchesLog']])
    # Cerrar un instrumento: no se borra
    parche('pt-3', [op(tipo='cerrar_instrumento', id='fondo_dinamico'), op(tipo='nuevo_instrumento', id='fondo_nuevo', nombre='Fondo Nuevo', plataforma='Trii · largo plazo', valor=830000)], detalle='Traslado de ejemplo')
    pP.evaluate("syncAll(false)"); sP = pP.evaluate("S")
    ad = inst(sP, 'fondo_dinamico')
    check(ad['estado'] == 'cerrado' and ad['valorActual'] == 0 and len(ad['hist']) >= 3 and inst(sP, 'fondo_nuevo')['valorActual'] == 830000, 'cerrar instrumento: queda cerrado con su historial; el nuevo aparece')
    pP.evaluate("goScreen('inversiones')")
    check('Fondo Dinámico' in pP.text_content('#invCerrados') and 'Fondo Nuevo' in pP.inner_text('#invLista'), 'inversiones: el cerrado pasa a cerrados y el nuevo a la lista')
    check(pP.evaluate("aplicarParchesDrive(undefined)") == 0 and pP.evaluate("aplicarParchesDrive([{id:'x', ops:[{tipo:'borrar', fecha:'2026-12-10', fuente:'x'}]}])") == 0, 'app: ignora respuestas sin parches (conector viejo) y operaciones desconocidas')
    check(not eP and not eQ, 'sin errores (parches)', eP + eQ)

    # ── 9) Etapa 3.1: la página carga la lógica desde core/finanzas-core.js
    import re as _re
    version = _re.search(r"export const VERSION_CORE = '([\d.]+)'", (ROOT / 'core' / 'finanzas-core.js').read_text(encoding='utf-8')).group(1)
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    pedidas = _re.findall(r"finanzas-core\.js\?v=([\d.]+)", html)
    check(len(pedidas) == 2 and set(pedidas) == {version} and f"CORE_REQUERIDO = '{version}'" in html, f'index.html pide el core de su versión (?v={version}), sin mezclar versiones por caché', pedidas)
    pK, eK = newpage(DIC); pK.goto(URL)
    check(pK.evaluate("FC.VERSION_CORE") == version and not pK.is_visible('#falloCarga'), 'el core carga y la app arranca sin aviso de falla')
    # Sin core (sin señal): aviso, la app no arranca y no guarda ni sube nada
    srv('/__reset', {})
    st_antes = json.dumps(FICTICIO)
    pF, eF = newpage(DIC, init=con_estado(dict(FICTICIO, cfg={'feedUrl': FEED, 'token': 'tok'})))
    pF.route('**/core/finanzas-core.js*', lambda r: r.abort())
    pF.goto(URL)
    check(pF.is_visible('#falloCarga') and 'No se pudo cargar la app' in pF.inner_text('#falloCarga'), 'sin core: muestra el aviso de falla de carga')
    guardado = json.loads(pF.evaluate("localStorage.getItem('samuel_finanzas_v6')"))
    check(pF.evaluate("S") is None and guardado.get('cfg', {}).get('lastSync') is None and guardado['gastosLog'] == FICTICIO['gastosLog'], 'sin core: no arranca ni cambia lo guardado en el equipo')
    pF.wait_for_timeout(500)
    check(srv('/__dump')['state'] is None, 'sin core: no sube nada al Drive')
    check(not eK, 'sin errores (carga del core)', eK)
    b.close()

SERVER.terminate()
print('\nFALLAS:', fails if fails else 'ninguna')
sys.exit(1 if fails else 0)
