/**
 * Confirmación de asistencia (RSVP) — Matrimonio Javiera & Nicolás
 *
 * Web app de Google Apps Script que lee y escribe la hoja "Invitados".
 * Columnas esperadas en la fila 1 (se buscan por nombre, el orden no importa):
 *   ID | Nombre | Apellido | Grupo | Confirmación | Restricción | Fecha respuesta | Comentario
 *
 * GET  ?action=buscar&q=<nombre apellido>
 *      -> { ok:true, resultados:[{ id, nombre, apellido, estado, restriccion }] }
 *         restriccion solo viene con valor si la persona ya confirmó "Asiste" (nunca el comentario).
 *         Devuelve como máximo los integrantes de UN grupo. Nunca la lista completa.
 * POST body (text/plain con JSON):
 *      { respuestas:[{ id, estado, restriccion, comentario }] }
 *      - estado: "Asiste" o "No asiste".
 *      - restriccion (solo si asiste): "Vegano", "Vegetariano", "Sin restricciones" u "Otras".
 *      - comentario: obligatorio si restriccion es "Otras"; se ignora en los demás casos.
 *      -> { ok:true, actualizados:<n> }
 *      Las confirmaciones son definitivas: si alguna persona ya no está "Pendiente",
 *      responde { ok:false, bloqueado:true, error } y no escribe nada.
 *      Para permitir un cambio, los novios vuelven a poner "Pendiente" en la planilla.
 *
 * Ver README-RSVP.md para la instalación.
 */

var HOJA = 'Invitados';
var COLUMNAS = ['ID', 'Nombre', 'Apellido', 'Grupo', 'Confirmación', 'Restricción', 'Fecha respuesta', 'Comentario'];
var ESTADOS_PERMITIDOS = ['Asiste', 'No asiste'];
var ESTADO_POR_DEFECTO = 'Pendiente';
var RESTRICCIONES = ['Vegano', 'Vegetariano', 'Sin restricciones', 'Otras'];
var RESTRICCION_CON_COMENTARIO = 'Otras';

var MIN_PALABRAS = 2;          // nombre y apellido...
var MIN_CARACTERES = 5;        // ...o al menos 5 caracteres
var MAX_LARGO_BUSQUEDA = 80;
var MAX_RESPUESTAS = 20;       // tope de personas por envío
var MAX_LARGO_COMENTARIO = 300;

/* ------------------------------------------------------------------ */
/* Entradas HTTP                                                       */
/* ------------------------------------------------------------------ */

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    if (params.action !== 'buscar') {
      return responder_({ ok: false, error: 'Acción no válida.' });
    }
    return responder_(buscar_(params.q));
  } catch (err) {
    console.error(err);
    return responder_({ ok: false, error: 'No pudimos procesar la búsqueda. Inténtalo de nuevo en un momento.' });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var cuerpo = leerCuerpo_(e);
    if (!cuerpo) {
      return responder_({ ok: false, error: 'Solicitud no válida.' });
    }

    // Honeypot: si el campo oculto viene con contenido, fingimos éxito y no escribimos nada.
    if (!Array.isArray(cuerpo) && cuerpo.website) {
      return responder_({ ok: true, actualizados: 0 });
    }

    var respuestas = Array.isArray(cuerpo) ? cuerpo : cuerpo.respuestas;
    var validacion = validarRespuestas_(respuestas);
    if (!validacion.ok) {
      return responder_(validacion);
    }

    if (!lock.tryLock(10000)) {
      return responder_({ ok: false, error: 'Hay muchas confirmaciones en este momento. Inténtalo de nuevo en unos segundos.' });
    }

    return responder_(guardar_(validacion.respuestas));
  } catch (err) {
    console.error(err);
    return responder_({ ok: false, error: 'No pudimos guardar tu confirmación. Inténtalo de nuevo en un momento.' });
  } finally {
    try { lock.releaseLock(); } catch (ignorado) {}
  }
}

/* ------------------------------------------------------------------ */
/* Búsqueda                                                            */
/* ------------------------------------------------------------------ */

function buscar_(texto) {
  var q = normalizar_(texto);
  if (!q || q.length > MAX_LARGO_BUSQUEDA) {
    return { ok: false, error: 'Escribe tu nombre y apellido.' };
  }
  var palabras = q.split(' ');
  if (palabras.length < MIN_PALABRAS && q.length < MIN_CARACTERES) {
    return { ok: false, error: 'Escribe tu nombre y apellido.' };
  }

  var datos = leerHoja_();

  // Primero coincidencias exactas; solo si no hay, coincidencias parciales.
  var exactas = [];
  var parciales = [];
  datos.filas.forEach(function (fila) {
    var tipo = coincide_(q, palabras, fila);
    if (tipo === 'exacta') exactas.push(fila);
    else if (tipo === 'parcial') parciales.push(fila);
  });
  var coincidencias = exactas.length ? exactas : parciales;

  var gruposEncontrados = {};
  var claves = [];
  coincidencias.forEach(function (fila) {
    var clave = claveGrupo_(fila);
    if (!gruposEncontrados[clave]) {
      gruposEncontrados[clave] = true;
      claves.push(clave);
    }
  });

  if (claves.length === 0) {
    return { ok: true, resultados: [] };
  }
  if (claves.length > 1) {
    return { ok: false, error: 'Encontramos más de una persona con ese nombre. Escribe tu nombre y apellido completos, tal como aparecen en la invitación.' };
  }

  var resultados = datos.filas
    .filter(function (fila) { return claveGrupo_(fila) === claves[0]; })
    .map(function (fila) {
      // Se devuelve la opción de restricción elegida, pero no el comentario de "Otras",
      // que puede contener información de salud y lo vería cualquiera que busque el nombre.
      return {
        id: fila.id,
        nombre: fila.nombre,
        apellido: fila.apellido,
        estado: fila.estado,
        restriccion: fila.estado === 'Asiste' ? fila.restriccion : ''
      };
    });

  return { ok: true, resultados: resultados };
}

/**
 * Coincidencia tolerante. Devuelve 'exacta', 'parcial' o null:
 *  - 'exacta':  "Nombre Apellido" normalizado igual al texto buscado.
 *  - 'parcial': con 2+ palabras buscadas, todas aparecen como palabras completas del nombre
 *               e incluyen al menos un nombre y un apellido
 *               (permite "felipe gonzalez" para "Felipe Andrés González Rojas").
 */
function coincide_(q, palabras, fila) {
  var completo = normalizar_(fila.nombre + ' ' + fila.apellido);
  if (!completo) return null;
  if (completo === q) return 'exacta';
  if (palabras.length < MIN_PALABRAS) return null;

  var nombre = normalizar_(fila.nombre).split(' ');
  var apellido = normalizar_(fila.apellido).split(' ');
  var todas = nombre.concat(apellido);
  var tieneNombre = palabras.some(function (p) { return nombre.indexOf(p) !== -1; });
  var tieneApellido = palabras.some(function (p) { return apellido.indexOf(p) !== -1; });
  var todasPresentes = palabras.every(function (p) { return todas.indexOf(p) !== -1; });
  return tieneNombre && tieneApellido && todasPresentes ? 'parcial' : null;
}

/* ------------------------------------------------------------------ */
/* Guardado                                                            */
/* ------------------------------------------------------------------ */

function validarRespuestas_(respuestas) {
  if (!Array.isArray(respuestas) || respuestas.length === 0 || respuestas.length > MAX_RESPUESTAS) {
    return { ok: false, error: 'Solicitud no válida.' };
  }
  var vistos = {};
  var limpias = [];
  for (var i = 0; i < respuestas.length; i++) {
    var r = respuestas[i] || {};
    var id = String(r.id == null ? '' : r.id).trim();
    var estado = String(r.estado == null ? '' : r.estado).trim();
    if (!id || vistos[id]) {
      return { ok: false, error: 'Solicitud no válida.' };
    }
    if (ESTADOS_PERMITIDOS.indexOf(estado) === -1) {
      return { ok: false, error: 'Elige si asistirás o no para cada persona.' };
    }

    // La restricción alimentaria solo aplica a quien asiste.
    var restriccion = '';
    var comentario = '';
    if (estado === 'Asiste') {
      restriccion = String(r.restriccion == null ? '' : r.restriccion).trim();
      if (RESTRICCIONES.indexOf(restriccion) === -1) {
        return { ok: false, error: 'Indica la restricción alimentaria de cada persona que asiste.' };
      }
      if (restriccion === RESTRICCION_CON_COMENTARIO) {
        comentario = limpiarComentario_(r.comentario);
        if (!comentario) {
          return { ok: false, error: 'Cuéntanos cuál es la restricción alimentaria en el comentario.' };
        }
      }
    }

    vistos[id] = true;
    limpias.push({ id: id, estado: estado, restriccion: restriccion, comentario: comentario });
  }
  return { ok: true, respuestas: limpias };
}

function guardar_(respuestas) {
  var datos = leerHoja_();
  var porId = {};
  datos.filas.forEach(function (fila) { porId[fila.id] = fila; });

  // Todos los IDs deben existir, pertenecer al mismo grupo y seguir pendientes.
  var grupo = null;
  for (var i = 0; i < respuestas.length; i++) {
    var fila = porId[respuestas[i].id];
    if (!fila) {
      return { ok: false, error: 'No pudimos encontrar a una de las personas. Vuelve a buscar tu nombre.' };
    }
    var clave = claveGrupo_(fila);
    if (grupo === null) grupo = clave;
    if (clave !== grupo) {
      return { ok: false, error: 'Solicitud no válida.' };
    }
    // Las confirmaciones son definitivas: solo los novios pueden cambiarlas en la planilla.
    if (fila.estado !== ESTADO_POR_DEFECTO) {
      return { ok: false, bloqueado: true, error: 'Esta confirmación ya fue registrada y no se puede modificar. Si necesitas un cambio, escríbenos.' };
    }
  }

  var hoja = datos.hoja;
  var col = datos.columnas;
  var ahora = new Date();

  respuestas.forEach(function (r) {
    var numFila = porId[r.id].numFila;
    hoja.getRange(numFila, col['Confirmación'] + 1).setValue(r.estado);
    hoja.getRange(numFila, col['Restricción'] + 1).setValue(r.restriccion);
    hoja.getRange(numFila, col['Fecha respuesta'] + 1).setValue(ahora).setNumberFormat('dd/MM/yyyy HH:mm');
    hoja.getRange(numFila, col['Comentario'] + 1).setValue(r.comentario);
  });
  SpreadsheetApp.flush();

  return { ok: true, actualizados: respuestas.length };
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function leerHoja_() {
  var hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOJA);
  if (!hoja) throw new Error('No existe la hoja "' + HOJA + '".');

  var valores = hoja.getDataRange().getValues();
  var encabezados = (valores[0] || []).map(function (h) { return String(h).trim(); });
  var columnas = {};
  COLUMNAS.forEach(function (nombre) {
    var idx = encabezados.indexOf(nombre);
    if (idx === -1) throw new Error('Falta la columna "' + nombre + '".');
    columnas[nombre] = idx;
  });

  var filas = [];
  for (var i = 1; i < valores.length; i++) {
    var v = valores[i];
    var id = String(v[columnas['ID']]).trim();
    if (!id) continue;
    var estado = String(v[columnas['Confirmación']]).trim();
    var restriccion = String(v[columnas['Restricción']]).trim();
    filas.push({
      restriccion: RESTRICCIONES.indexOf(restriccion) !== -1 ? restriccion : '',
      numFila: i + 1,
      id: id,
      nombre: String(v[columnas['Nombre']]).trim(),
      apellido: String(v[columnas['Apellido']]).trim(),
      grupo: String(v[columnas['Grupo']]).trim(),
      estado: ESTADOS_PERMITIDOS.indexOf(estado) !== -1 ? estado : ESTADO_POR_DEFECTO
    });
  }
  return { hoja: hoja, columnas: columnas, filas: filas };
}

/** Quien no tiene grupo asignado confirma solo/a. */
function claveGrupo_(fila) {
  return fila.grupo ? 'G:' + fila.grupo.toUpperCase() : 'ID:' + fila.id;
}

/** minúsculas, sin tildes, sin signos, espacios simples. */
function normalizar_(texto) {
  return String(texto == null ? '' : texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ' -]/g, ' ')
    .replace(/[-']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Recorta el comentario y evita que se interprete como fórmula en la planilla. */
function limpiarComentario_(texto) {
  var c = String(texto == null ? '' : texto)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, MAX_LARGO_COMENTARIO);
  if (/^[=+\-@]/.test(c)) c = "'" + c;
  return c;
}

function leerCuerpo_(e) {
  if (!e || !e.postData || !e.postData.contents) return null;
  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    return null;
  }
}

function responder_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
