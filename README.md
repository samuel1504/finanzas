# Mis Finanzas

App personal (`index.html` + su lógica en `core/finanzas-core.js`, sin dependencias ni build) + conector de Gmail (`apps-script/Code.gs`).

El repo es público: **no contiene datos**. Los saldos, ingresos y planes viven en el Drive del usuario y llegan a la app por el conector, con token. Las pruebas usan datos ficticios.

## Qué hace sola

- **Cierre de mes automático**: al abrir la app en un mes nuevo crea el presupuesto copiando el del mes anterior (cada rubro vuelve a su valor normal, salvo las excepciones de ese mes).
- **Conector de Gmail** (cada hora, en tu cuenta de Google): detecta depósitos y compras de Trii, CDT de Nu y transferencias de Bancolombia. La app marca sola el aporte a Trii cuando entra el depósito y los ingresos cuando llega un pago de igual monto.
- **Respaldo y sincronización**: la app sube su estado (sin la URL ni el token) al Drive del conector y lo recupera en otro dispositivo.
- **Resumen semanal por correo** (domingos 6 pm) con movimientos y aviso si los saldos tienen más de 14 días.

## Lo que no se puede automatizar

Los saldos de Trii, Bancolombia y Nu llegan solo en PDFs protegidos con contraseña, no en el cuerpo de los correos. Por eso existe el **Snapshot rápido**: 3 números (Trii, Bancolombia, FE) cada 1–2 semanas. Entre snapshots la app suma los aportes y marca los valores como estimados.

## Instalar el conector (una vez, ~3 minutos)

1. Abre <https://script.google.com> → *Nuevo proyecto* → pega el contenido de `apps-script/Code.gs`.
2. Ejecuta la función `setup` y acepta los permisos (Gmail, Drive, correo). Al terminar, el registro de ejecución muestra el `TOKEN`.
3. *Implementar* → *Nueva implementación* → tipo *Aplicación web* → ejecutar como **tú**, acceso **Cualquier usuario** → copia la URL que termina en `/exec`.
4. En la app: *Inicio → Conector* (en la barra del conector) → pega la URL y el token.

## El core (`core/`, desde la etapa 3.1)

La lógica de la app (estado, cálculos, presupuesto, reglas de los eventos, parches de Claude, decisión de sincronización y cliente del conector) vive en `core/finanzas-core.js`, un módulo JavaScript estándar sin pantalla que corre igual en el navegador y en Node. `index.html` solo dibuja, pregunta y decide cuándo guardar y subir.

- `index.html` lo carga como módulo con `?v=<versión>` (así la caché del celular no mezcla versiones). Si no carga (sin señal), la app muestra un aviso y **no guarda ni sube nada**.
- Por ser un módulo, la app se abre por `http(s)://` (GitHub Pages o un servidor local), no con doble clic sobre el archivo.
- La app personal del PC usa una copia fijada de la carpeta `core/` completa (código, pruebas, `CHANGELOG.md`).
- Reglas del core: no usa nada del navegador; la hora, el almacenamiento y la red se le pasan; no guarda ni sube por su cuenta; sin datos personales; la interfaz solo crece (ver `core/CHANGELOG.md`).

## Pruebas

Desde la carpeta del repo (Windows, macOS o Linux):

- `node apps-script/parsers.test.js` valida los parsers con el mismo formato de los correos, pero con montos, nombres y cuentas ficticios.
- `node apps-script/sync.test.js` prueba el respaldo con versiones del conector (Drive simulado, `apps-script/gas-mock.js`).
- `node tools/enviar-parche.test.js` prueba la herramienta de parches (vista previa, confirmación y que nunca muestre el token ni la URL).
- `node tools/revisar-datos.test.js` prueba el guardia de datos.
- `node --test core/pruebas/` prueba el core con un estado ficticio propio (`core/pruebas/estado-ficticio.json`) y fecha fija.
- `python app.test.py` prueba la app de punta a punta en un Chromium sin ventana, abierta por un servidor local. Levanta `apps-script/fake-server.js`, que corre el `Code.gs` real con un Drive en memoria. Parte del estado ficticio `tests/fixtures/estado-ficticio.json`: las pruebas no usan datos reales. Con `--webkit` corre lo mismo en el motor de Safari con la pantalla de un iPhone.

## Respaldo con versiones (desde la etapa 2.1)

- `finanzas-state.json` guarda `{state, rev, savedAt, device}`. Un archivo sin `rev` cuenta como versión 0.
- La app solo sube si parte de la versión vigente del Drive; si no, nada se pisa: lo que llegó queda en la carpeta `finanzas-conflictos` del Drive (`conflicto_<fecha>_<equipo>_<motivo>.json`) y, si hiciste cambios en ese equipo, la app te pregunta cuál conservar.
- La app vieja (sin versión) sigue funcionando con la regla anterior por fecha mientras se actualiza.
- La barra del conector, en Inicio, dice "Conector OK" solo si el Drive confirmó que está en la misma versión que el equipo.

## Respaldos con fecha (desde la etapa 2.2)

- Carpeta `finanzas-respaldos`: hasta 2 archivos por día con cambios. `respaldo_AAAA-MM-DD_antes.json` es cómo estaba antes del primer cambio del día; `respaldo_AAAA-MM-DD.json` es cómo quedó después del último.
- Retención (una vez al día, dentro del escaneo de cada hora): todo lo de los últimos 30 días; antes, el último de cada mes. Copias de conflicto: 180 días. Lo que sale va a la papelera del Drive (recuperable 30 días).
- Eventos del correo: `finanzas-eventos/eventos_AAAA-MM.json`, permanentes. `finanzas-events.json` guarda los últimos 90 días para la app.
- Si hay más de un `finanzas-state.json` fuera de la papelera, se usa el de mayor versión, los otros no se tocan y la app y el correo semanal avisan.
- Ver la lista: `<URL /exec>?token=<token>&action=respaldos`. Restaurar: descargar un `respaldo_*.json` y pegarlo en *Conector → Importar respaldo*.

## Actualizaciones de Claude por el Drive (desde la etapa 3.2b)

- Claude no edita el código para cambiar cifras: envía un **parche** (datos, no código) al conector, que lo agrega a `finanzas-parches.json` en el Drive. Ese archivo solo crece.
- Operaciones permitidas: `saldo_instrumento`, `saldo_fe`, `resumen_trii`, `prestamo`, `cerrar_instrumento`, `nuevo_instrumento` y `anular`. Cada cifra lleva `fuente` y `fecha`; el conector rechaza cualquier otra cosa.
- La app aplica cada parche una sola vez al sincronizar y lo sube como cualquier cambio: con versión, bloqueo, respaldo del día y copias de conflicto. Nada se borra: cada cifra entra al historial, un dato más viejo que el último no cambia el saldo, cerrar un instrumento conserva su historial y `anular` revierte el efecto dejando rastro (un parche anulado no se vuelve a aplicar).
- Enviar: `node tools/enviar-parche.js <parche.json> --validar` muestra cada cifra como *valor actual en el Drive → valor nuevo* y marca con ⚠ los cambios mayores al 30 %; sin `--validar`, además pide escribir `si` para enviar. La URL y el token se leen de `C:\Users\samue\respaldos-privados\conector.json` (fuera del repo) y nunca se imprimen. Los parches con cifras reales se guardan en `C:\Users\samue\respaldos-privados\parches\`, nunca en el repo.

## Guardia de datos (desde la etapa 3.2e)

`node tools/revisar-datos.js` revisa todos los archivos del repo (versionados y nuevos no ignorados) y falla si encuentra: (A) números con forma de monto desde 10 mil fuera de una lista corta de constantes (las pruebas pueden tener montos ficticios); (B) palabras de la lista negra; (C) montos reales de la lista negra, en cualquier archivo; (D) imágenes, PDF u otros binarios; (E) correos que no sean los remitentes que lee el conector.

La lista negra es **local**: `docs/lista-negra.txt` (ignorada por git, para no publicarla). Sin ella el guardia avisa y falla. Corre sola antes de cada commit con el hook local `.git/hooks/pre-commit` (un clon nuevo debe volver a instalarlo: `exec node tools/revisar-datos.js`).

Instalar Playwright una sola vez (queda en `.venv`, fuera de git):

```
python -m venv .venv
.venv\Scripts\python -m pip install playwright        # macOS/Linux: .venv/bin/python
.venv\Scripts\python -m playwright install chromium webkit
.venv\Scripts\python app.test.py
.venv\Scripts\python app.test.py --webkit
```
