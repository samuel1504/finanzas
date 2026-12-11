# CHANGELOG de finanzas-core

Formato de versión `MAYOR.MENOR.ARREGLO`:
- **MENOR** sube cuando se agregan funciones o campos (no rompe a quien ya lo usa).
- **ARREGLO** sube cuando se corrige algo sin cambiar la interfaz.
- **MAYOR** sube solo si algo se rompe (se renombra o quita una función, o cambia el significado de un resultado). Se explica aquí qué hacer.

La versión está en `VERSION_CORE` (`core/finanzas-core.js`). `index.html` la carga con `?v=<versión>` y exige el mismo número MAYOR.

## 1.0.0 — en preparación (etapa 3.1)

Primera versión: la lógica sale de `index.html` sin cambiar nada visible ni el formato del estado (`VERSION_ESTADO = 8`).
- Fechas y números: `mesDe`, `fechaISO`, `diasEntre`, `sumarMeses`, `nombreMes`, `leerNumeroCOP`, `usdAPesos`, `NOMBRES_MES`, `TRM_RESPALDO`.
- Estado: `estadoInicial`, `estadoVacio`, `esVersionAnterior`, `normalizar`, `migrar`, `estadoParaSubir`; `crearCore({almacen, ahora, nuevoId})` con `cargar` (→ `{estado, versionAnterior}`), `guardarLocal`, `marcarEditado`, `marcarCambio`.
- Cálculos (puros): `plataformaDe` (`trii`/`bc`/`nu`), `esReservado`, `reservadoTotal`, `totalInstrumentos`, `prestamoCapital`, `patrimonioLiquido`, `patrimonioTotal`, `totalPlataforma`, `histVigente`, `ultimoHist`, `instrumentosActivos`, `instrumentosCerrados`, `gananciaDe`, `ultimaActualizacionClaude`.
- Nuevas (la página del celular no las usa): `puntosHistorial(estado)` y `validar(estado)`.
- Presupuesto (puras): `basePresupuesto`, `copiarPresupuesto`, `mesesConPresupuesto`, `presupuestoDe`, `presupuestoReferencia`, `gastosDelMes`, `realCat`, `pagoFijo`, `totalesPlan`, `feMensual`, `rubroAporteTrii`.
- `crearCore` agrega `registrarMovFE`, `aplicarEnlace`, `asegurarPresupuesto`, `pagarFijo`, `quitarGasto`, `registrarMovimiento`, `cierreDeMes` y `aplicarEventos` (reglas de hoy, sin cambios), y la opción `alPagarEnDolares`.
- Parches de Claude: `OPS_PARCHE`, `parcheValido`, `agregarFotoHistorial`; `crearCore().aplicarParches(estado, lista)` (las 7 operaciones y `anular`, sin cambios).
- Sincronización: `decidirSincronizacion(estado, remoto, rev)` (pura: `subir`, `iguales`, `adoptar`, `conflicto` o `nada`); `crearCore` agrega `adoptarRemoto` y `guardarCopiaConflicto`. El orden de sincronizar (leer, aplicar, subir, preguntar) sigue en quien usa el core.
- Conector: `crearConector({url, token, fetch})` con `consultar`, `estado`, `eventos`, `parches`, `version`, `subir`, `guardarConflicto` y `confirmarSubida`.
