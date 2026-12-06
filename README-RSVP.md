# Confirmación de asistencia (RSVP) con Google Sheets

Los invitados escriben su nombre en la sección **¿Nos acompañas?** de la página, eligen si asisten y las respuestas quedan en una planilla de Google Sheets. Entre la página y la planilla hay un pequeño script de Google Apps Script (`apps-script/Code.gs`) publicado como aplicación web.

```
index.html  ──GET ?action=buscar&q=…──▶  Apps Script (Code.gs)  ──▶  Hoja "Invitados"
            ──POST {respuestas:[…]}───▶
```

---

## 1. Crear la planilla

1. Entra a [Google Sheets](https://sheets.google.com) con la cuenta de los novios y crea una planilla nueva (por ejemplo, *Matrimonio J&N – Invitados*).
2. **Archivo › Importar › Subir** y elige `plantilla-invitados.csv`.
   - Ubicación de importación: **Reemplazar hoja actual**.
   - Tipo de separador: **Coma**.
3. Cambia el nombre de la pestaña a **`Invitados`** (doble clic en la pestaña de abajo). Tiene que llamarse exactamente así.
4. Revisa que la fila 1 tenga estas columnas, escritas igual (con tildes). El script las busca por nombre, así que el orden no importa:

   | ID | Nombre | Apellido | Grupo | Confirmación | Restricción | Fecha respuesta | Comentario |
   |----|--------|----------|-------|--------------|-------------|-----------------|------------|

5. Borra las filas de ejemplo y agrega a los invitados reales:
   - **ID**: único por persona (001, 002…). Si Sheets lo convierte en 1, 2… no pasa nada; lo importante es que no se repita. Para mantener los ceros, selecciona la columna A y usa **Formato › Número › Texto sin formato** antes de escribir.
   - **Nombre** y **Apellido**: tal como aparecerán en la invitación. La búsqueda no distingue mayúsculas ni tildes.
   - **Grupo**: las personas que confirman juntas (pareja, familia) llevan el mismo código, por ejemplo `GRUPO01`. Si alguien va solo, ponle un grupo propio o déjalo vacío.
   - **Confirmación**: `Pendiente`. El script escribe `Asiste` o `No asiste`.
   - **Restricción**, **Fecha respuesta** y **Comentario**: vacíos; los completa el script (ver *Restricción alimentaria* más abajo).

> Si dos invitados de grupos distintos se llaman igual (mismo nombre y apellido), la página les pedirá más precisión y no podrán confirmar. Agrega el segundo apellido a uno de ellos para diferenciarlos.

## 2. Pegar el script

1. En la planilla: **Extensiones › Apps Script**.
2. Borra todo lo que aparece en `Código.gs` y pega el contenido completo de `apps-script/Code.gs`.
3. Guarda (ícono de disquete o `Ctrl + S`). Ponle un nombre al proyecto, por ejemplo *RSVP Matrimonio*.

## 3. Publicar como aplicación web

1. Arriba a la derecha: **Implementar › Nueva implementación**.
2. En el engranaje junto a *Seleccionar tipo*, elige **Aplicación web**.
3. Completa:
   - **Descripción**: `RSVP v1`
   - **Ejecutar como**: **Yo** (tu cuenta)
   - **Quién tiene acceso**: **Cualquier persona**
4. **Implementar**. La primera vez Google pedirá autorizar el acceso a tus hojas de cálculo:
   **Autorizar acceso** › elige tu cuenta › si aparece *Google no ha verificado esta app*, entra a **Configuración avanzada › Ir a RSVP Matrimonio (no seguro)** › **Permitir**. Es normal: el script es tuyo y solo accede a esta planilla.
5. Copia la **URL de la aplicación web**. Termina en `/exec`, algo como:
   `https://script.google.com/macros/s/AKfycb…/exec`

## 4. Conectar la página

En `index.html`, al inicio del `<script>`, reemplaza el texto de la constante:

```js
const APPS_SCRIPT_URL = 'PEGA_AQUI_LA_URL_DEL_WEB_APP';
```

por la URL que copiaste:

```js
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycb…/exec';
```

Mientras la constante tenga el texto de ejemplo, la página muestra *"La confirmación en línea aún no está disponible"* y no envía nada.

## 5. Probar

1. Abre en el navegador la URL del script con una búsqueda:
   `https://script.google.com/macros/s/AKfycb…/exec?action=buscar&q=Camila%20Perez`
   Debe responder algo como `{"ok":true,"resultados":[{"id":"001",…},{"id":"002",…}]}`.
2. Abre la página, ve a **¿Nos acompañas?**, busca a un invitado de prueba, confirma y revisa que la fila se actualice en la planilla con el estado, la restricción y la fecha.
3. Vuelve a buscar a la misma persona: debe aparecer como *Confirmación registrada* y ya no se puede cambiar desde la página.
4. Si fue una prueba, devuelve esa fila a `Pendiente` y borra la restricción, la fecha y el comentario.

## Restricción alimentaria

Cuando alguien elige **Asistiré**, la página le pregunta *¿Tienes alguna restricción alimentaria?* con cuatro opciones:

| Respuesta en la página | Columna **Restricción** | Columna **Comentario** |
|---|---|---|
| Vegano | `Vegano` | vacío |
| Vegetariano | `Vegetariano` | vacío |
| Sin restricciones | `Sin restricciones` | vacío |
| Otras | `Otras` | lo que la persona escribió (obligatorio, hasta 300 caracteres) |

Quien elige **No podré asistir** no ve la pregunta y ambas columnas quedan vacías.

> **Para activar este cambio en una planilla que ya está funcionando, en este orden:**
> 1. Agrega la columna **`Restricción`** en la fila 1 (por ejemplo, una columna nueva a la derecha de *Confirmación*). Sin ella, el script nuevo no puede buscar ni guardar.
> 2. Publica la página nueva (merge a `main`, Vercel la sube sola).
> 3. Pega el nuevo `Code.gs` y vuelve a implementar con *Nueva versión* (ver más abajo).
>
> Si implementas el script antes de publicar la página, quien elija *Asistiré* en la página antigua recibirá un error, porque esa versión no envía la restricción.

## Las confirmaciones son definitivas

Antes de enviar, la página muestra un resumen de quién asiste y quién no, con el aviso de que la respuesta no se puede revertir. Una vez guardada:

- Al buscar de nuevo, esa persona aparece como *Confirmación registrada* y no tiene opciones para elegir.
- Si alguien del grupo sigue `Pendiente`, solo esa persona puede confirmar.
- El script rechaza cualquier envío para alguien que ya no esté `Pendiente`, aunque se intente fuera de la página.

**Para permitir un cambio** (por ejemplo, si un invitado les escribe), los novios cambian a mano la celda **Confirmación** de esa persona a `Pendiente` en la planilla. Desde ese momento puede volver a confirmar en la página.

## Si modificas el script (volver a implementar)

Los cambios en `Code.gs` **no se publican solos**. Después de guardar:

1. **Implementar › Gestionar implementaciones**.
2. Selecciona la implementación activa y haz clic en el **lápiz (Editar)**.
3. En **Versión**, elige **Nueva versión** y agrega una descripción (por ejemplo `RSVP v2`).
4. **Implementar**.

Así la URL `/exec` se mantiene y **no hay que tocar `index.html`**. Si en cambio creas una *Nueva implementación*, Google genera una URL distinta y tendrás que volver a pegarla en `APPS_SCRIPT_URL`.

Si solo cambias datos de la planilla (agregar invitados, corregir nombres), no hace falta volver a implementar.

## Privacidad y seguridad

- La página nunca descarga la lista de invitados. Cada búsqueda exige nombre y apellido (o al menos 5 caracteres) y devuelve, como máximo, a las personas de **un solo grupo**: solo nombre, apellido y estado de confirmación.
- Si no hay coincidencia, la respuesta es la misma para cualquier nombre, sin pistas sobre quién está en la lista.
- Al guardar, el script valida que los IDs existan, que pertenezcan al mismo grupo, que sigan `Pendiente` y que el estado sea `Asiste` o `No asiste`. Usa `LockService` para que dos confirmaciones simultáneas no se pisen.
- Hay un campo oculto anti-spam (honeypot): si un bot lo completa, la página finge éxito y no se guarda nada.
- Límite a tener en cuenta: como la URL es pública, alguien que conozca un ID podría enviar una respuesta para ese grupo. Para un matrimonio es un riesgo bajo; revisa la planilla antes de cerrar la lista definitiva.
