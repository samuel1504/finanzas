// Pruebas de los lectores de correo. Los textos conservan el FORMATO de los correos reales
// (separadores de miles, decimales, frases), pero los montos, nombres, cuentas, llaves y acciones son ficticios.
const fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const ctx = {}; vm.createContext(ctx); vm.runInContext(code, ctx);
const eq = (a,b,l)=>{ const ok = JSON.stringify(a)===JSON.stringify(b); console.log(ok?'OK  ':'FAIL', l, ok?'':JSON.stringify(a)+' != '+JSON.stringify(b)); if(!ok) process.exitCode=1; };

eq(ctx.parseTrii_('trii | Depósito aprobado ✅', 'Estado\n\nAprobado\n\nMonto\n\n$123,450.0\n\nTu depósito'), {tipo:'trii_deposito', monto:123450, detalle:'Depósito Trii'}, 'trii depósito');
eq(ctx.parseTrii_('trii | ¡Tu compra de ACCIONX fue completada! 🤑', 'Número de acciones\n\n4\n\nPrecio\n\n12,345 COP\n\nComisión\n\n0 COP\n\nMonto total\n\n49,380 COP\n'), {tipo:'trii_compra', monto:49380, detalle:'ACCIONX · 4 acc.'}, 'trii compra');
eq(ctx.parseTrii_('trii | ¡Tu venta de FONDOY fue completada!', 'Número de acciones\n\n2\n\nMonto total\n\n24,690 COP\n'), {tipo:'trii_venta', monto:24690, detalle:'FONDOY · 2 acc.'}, 'trii venta');
eq(ctx.parseTrii_('trii | Tu orden de compra para ACCIONX fue colocada ✅', 'x'), null, 'trii orden colocada se ignora');
eq(ctx.parseNu_('¡Felicitaciones, Persona! Invertiste en un CDT Nu', 'Nos emociona contarte que tus $111.111,11 estarán creciendo a una tasa de 8,25% efectiva anual por 90 días, hasta el 01 de marzo'), {tipo:'nu_cdt_apertura', monto:111111.11, detalle:'CDT 90 días al 8,25% EA'}, 'nu apertura');
eq(ctx.parseNu_('Ya tienes disponible el dinero de tu CDT Nu.', 'Recibiste en total $113.333,33.'), {tipo:'nu_cdt_vencimiento', monto:113333.33, detalle:'CDT vencido, dinero disponible'}, 'nu vencimiento');
eq(ctx.parseBancolombia_('Alertas y Notificaciones', '¡Listo! Todo salió bien con tus movimientos Bancolombia: Recibiste un pago PROVEEDOR de EMPRESA EJEMPLO SAS por $55500.00 en tu cuenta de Ahorros el 05/01/2026 a las 17:29.'), {tipo:'bc_ingreso', monto:55500, detalle:'EMPRESA EJEMPLO SAS'}, 'bc pago recibido');
eq(ctx.parseBancolombia_('Alertas y Notificaciones', 'Recibiste una transferencia por $66600 de PERSONA EJEMPLO UNO en tu cuenta **0000, el 30/01/2026 a las 08:53.'), {tipo:'bc_ingreso', monto:66600, detalle:'PERSONA EJEMPLO UNO'}, 'bc transferencia recibida');
eq(ctx.parseBancolombia_('Alertas y Notificaciones', 'PERSONA, transferiste $12345.00 a la llave 3000000000 desde tu cuenta *0000 a PERSONA EJEMPLO DOS el 08/01/26 a las 07:54.'), {tipo:'bc_egreso', monto:12345, detalle:'Transferencia a PERSONA EJEMPLO DOS'}, 'bc transferencia enviada');
eq(ctx.parseBancolombia_('Alertas y Notificaciones', 'PERSONA EJEMPLO pagaste $7700.00 por codigo QR desde tu cuenta *0000 a la llave 0000000000'), {tipo:'bc_egreso', monto:7700, detalle:'Pago QR'}, 'bc QR');
eq(ctx.parseBancolombia_('Alertas y Notificaciones', 'Texto que no es un movimiento'), null, 'bc otro correo se ignora');
