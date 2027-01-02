# RemoteMongo

**Tu almacén de datos personal, hablando [remoteStorage](https://remotestorage.io) y guardando en MongoDB.**

Una app web estática (GitHub Pages, por ejemplo) no tiene servidor, pero necesita guardar datos:
tus notas, tus rutas, el histórico de lo que has compartido. RemoteMongo es el servidor donde
esos datos viven, **separados por aplicación** y con permisos que tú concedes y puedes revocar.

```
   App (GitHub Pages)  ──WebFinger──▶  remotemongo.midominio.net
          │                                   │
          │◀── permiso OAuth (categoría) ─────│
          │                                   │
          └──PUT/GET /storage/herme/notas/…──▶ MongoDB
```

En todo este documento, `herme` es el usuario y `notas` una app cualquiera.

## Instalación con Docker (lo más rápido)

Necesitas Docker con el plugin `compose`. No hace falta instalar Node, ni MongoDB, ni nada más:
el `docker-compose.yml` levanta el servidor **y su propia base de datos**.

```bash
git clone https://github.com/HermenegildoFoofur/RemoteMongo.git
cd RemoteMongo
cp .env.example .env
```

Edita `.env` y cambia, como mínimo:

| Variable | Ejemplo | Qué es |
|---|---|---|
| `RM_DOMINIO` | `remotemongo.midominio.net` | dominio público (lo que va detrás de la `@`) |
| `RM_HTTPS` | `si` | `si` vas a poner HTTPS delante (hace falta para passkeys y para las apps) |
| `RM_ADMIN_TOKEN` | `openssl rand -hex 32` | secreto con el que se firman las sesiones |
| `RM_ADMIN_USUARIO` | `herme` | la cuenta de administración |
| `RM_ADMIN_CLAVE` | una contraseña larga | su contraseña |

Y arranca:

```bash
docker compose up -d
docker compose logs -f remotemongo
```

En unos segundos verás `cifrado activo` y la cuenta de administración creada. Abre
`http://localhost:8790` (o tu dominio si ya tienes el proxy) y entra con esa cuenta.

## Llevarte los datos a otro servidor

Las copias son un JSON legible y portable (`remotemongo-export`, versión 1):

- **Exportar**: en el panel, «Exportar toda la cuenta», o el botón «Exportar» de cada almacén
  (`/panel/exportar?espacio=`). Cada almacén de un **grupo** (`/panel/grupo/exportar?grupo=&espacio=`)
  y de una **app propia** (`/panel/misapps/exportar?app=&espacio=`) tiene también su Exportar, que
  descarga solo ese almacén. En administración se puede pedir la copia de cualquier cuenta.
- **Importar**: en el panel, «Importar una copia de otro servidor» (o en administración, eligiendo
  la cuenta de destino). Se sube el fichero y se elige qué hacer con lo que ya exista:
  **fusionar** (deja lo que hay) o **reemplazar** (pone lo de la copia). Además, cada almacén (de
  la cuenta, de un grupo o de una app propia) tiene su botón **Importar** en su tarjeta: manda la
  copia con `destino: { tipo: 'cuenta'|'grupo'|'app', espacio, grupo/app }` a `POST /panel/importar`,
  mete los documentos en ese almacén concreto (fusionando, sin pisar lo que ya existe) y respeta
  permisos: en grupos y apps solo importa quien tiene escritura (los lectores pueden exportar).
- Los **almacenes que falten se crean**: una copia de `herme+viajes` entra en tu cuenta como
  `tuusuario+viajes`, aunque el usuario se llame distinto en el servidor de destino.
- Los documentos van **descifrados dentro del fichero** y se vuelven a cifrar con la clave del
  servidor de destino, así que la copia no se puede leer sin pasar por la importación.
- **Mover carpetas enteras en ZIP**: en **Datos**, dentro de cada carpeta y en cada subcarpeta hay
  **Descargar ZIP** y **Subir ZIP** (`GET`/`POST /panel/datos/zip?espacio=&grupo=&carpeta=`, con
  fflate en el servidor). Descargar baja los documentos descifrados conservando las subcarpetas
  (rutas relativas a la carpeta elegida); subir descomprime el ZIP dentro de esa carpeta (máximo
  64 MB; ignora `__MACOSX`, `.DS_Store`), con el tipo MIME por extensión y respetando la cuota y
  los permisos (en grupos/apps, los lectores descargan pero subir exige escritura). Para mover
  archivos de un almacén a otro: descargar ZIP en el origen, subir ZIP en la carpeta del destino.
- **Las apps, los dispositivos y las passkeys no se copian**: son de cada servidor. Al llegar,
  vuelve a conectar la app con la dirección nueva.

## Que arranque solo al reiniciar el equipo

Con Docker no hace falta nada especial: el servicio `docker` arranca con el sistema y los
contenedores llevan `restart: unless-stopped` en el `docker-compose.yml` del repositorio.
Compruébalo una vez:

```bash
sudo systemctl enable --now docker   # el motor de Docker arranca con el sistema
docker compose ps                    # los dos servicios en «running»
```

Después de reiniciar, `docker compose ps` tiene que seguir enseñándolos arriba sin hacer nada.
Si no aparecen, casi siempre es que Docker está parado (`systemctl status docker`) o que el
`docker compose` que arranca es otro proyecto con distinto nombre.

Si prefieres gobernarlo con systemd —para arrancarlo en un orden concreto, tras montar un
volumen de red, o para poder decir `systemctl restart`—, crea
`/etc/systemd/system/remotemongo-compose.service`:

```ini
[Unit]
Description=RemoteMongo (docker compose)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=/ruta/donde/tengas/el/repositorio
ExecStart=/usr/bin/docker compose up -d --remove-orphans
ExecStop=/usr/bin/docker compose down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now remotemongo-compose
```

Y para actualizar la imagen:

```bash
docker compose pull && docker compose up -d
```

### No borres estos volúmenes

- `mongo-datos` — la base de datos entera.
- `rm-estado` — el `state/` del servidor, con la **clave de cifrado** de los documentos.

`docker compose down -v` borra los dos. Si la clave desaparece, los documentos guardados con
ella ya no se pueden leer (`Unsupported state or unable to authenticate data`). Para que la
clave no dependa del volumen, fíjala en el `.env` con `RM_CLAVE_CIFRADO` y no la cambies.

Para saber si la clave sigue siendo la misma, mira `/salud`: trae `clave` (una huella corta) y
`claveDe` (`estado` si sale del volumen, `entorno` si viene de `RM_CLAVE_CIFRADO`). Si esa
huella cambia entre reinicios, algo está borrando el estado.

### Copias de seguridad

En «Administración → 💾 Copias de seguridad» («/admin/copias»):

- **Hacer copia ahora**: copia completa de la base (tal cual, cifrada) y de la clave que la descifra; se guarda en
  «state/copias» (volumen «rm-estado», permisos 600) y se conservan las 10 últimas.
- **Automática**: al arrancar y cada 6 horas se comprueba si hay una copia de los últimos «RM_COPIAS_DIAS» días
  (7 por defecto); si no, se hace una.
- **Descargar**: para guardar la copia fuera del servidor («rm-estado» se puede perder).
- **Restaurar**: desde la lista o subiendo un fichero «.json»; sustituye «todo« lo que hay (cuentas, documentos,
  grupos, conexiones) y, si la copia trae otra clave de cifrado, la adopta y el servidor se reinicia solo.

La copia lleva la clave de cifrado en claro: trátala como un secreto. Si el volumen se pierde y no hay copia
descargada, no hay forma de descifrar los documentos.

### Detrás de un proxy con TLS

El servidor **habla http siempre**: no sirve certificados, el TLS lo pone el proxy.

- Apunta el proxy a `http://127.0.0.1:8790` (o `http://remotemongo:8790` dentro de Docker),
  **no a https**: si el proxy espera TLS del contenedor, la conexión falla.
- Manda **`X-Forwarded-Proto: https`** y `Host`. Con esa cabecera el servidor sabe que la
  persona está en https aunque por dentro hable http: pone las cookies `Secure` y comprueba
  las passkeys contra el origen correcto.
- `RM_HTTPS=si` significa «mi dirección pública es https». Sin proxy TLS, déjalo en `no`:
  las passkeys exigen https (o `localhost`). Si el proxy se olvida de la cabecera, el
  servidor reintenta la comprobación de la passkey con el otro protocolo en vez de fallar.

Comprobación rápida de que está sano:

```bash
curl -s http://localhost:8790/salud
# {"ok":true,"version":"…","configurado":true,"cifrado":true,"dominio":"…"}
```

**Lo que hay que cuidar.** El compose crea dos volúmenes:

- `mongo-datos`: los documentos y las cuentas.
- `rm-estado`: `state/instalacion.json`, con el **secreto de sesiones y la clave de cifrado**.

Copia de seguridad completa = los dos volúmenes (o `docker compose exec` + `mongodump` y el
fichero de estado). Si pierdes `rm-estado` pero conservas Mongo, los datos siguen ahí pero
**cifrados sin la clave**: no se pueden leer. Si prefieres llevar la clave tú, ponla en
`RM_CLAVE_CIFRADO` y guárdala aparte.

Actualizar es cambiar la imagen y volver a levantar:

```bash
docker compose pull
docker compose up -d
```

## Instalación sin Docker

Con Node 20 o superior y un MongoDB al que llegues:

```bash
npm install
cp .env.example .env     # pon tu RM_MONGO_URL y el dominio
npm start                # http://localhost:8790
```

Si no defines `RM_MONGO_URL`, `RM_DOMINIO` y `RM_ADMIN_TOKEN`, el servidor arranca **sin
configurar** y todo lleva a `/instalar`, un asistente que pide una sola vez: la ruta a MongoDB,
el dominio público y la cuenta de administración. Lo guarda en `state/instalacion.json`
(permisos `600`) con un secreto de sesiones aleatorio.

Para producción sin Docker: systemd con `node src/servidor.js` y un proxy con TLS delante
(nginx o Caddy). **Sin TLS el protocolo no funciona**, porque el token viaja en el fragmento
de la URL y WebAuthn exige contexto seguro.

## Primeros pasos

1. **Entra** en `/entrar` con la cuenta de administración.
2. **Añade una passkey** en `/panel/passkeys` (huella, cara o PIN). Desde ahí puedes entrar sin
   escribir la contraseña, con el botón «Entrar con passkey» de `/entrar`. La contraseña sigue
   sirviendo como respaldo y para recuperar la cuenta.
3. **Crea cuentas** desde `/alta` si quieres más gente, o desde `/admin` si prefieres cerrar el
   registro (`RM_REGISTRO=no`) y darlas tú de alta.
4. **Da de alta la app** que vaya a usar los datos: en la app pones tu dirección
   `herme@midominio.net` y ella sola descubre el servidor.

## El flujo, en corto

1. **Tu dirección** tiene forma de correo: `herme@remotemongo.midominio.net`. Es lo único que le
   das a la app.
2. La app pregunta por `/.well-known/webfinger`, descubre el servidor y te lleva a una pantalla
   de permiso.
3. Tú apruebas **una carpeta**: si la app pide `notas:rw`, solo puede leer y escribir dentro de
   `/notas/`. No ve las demás y no puede salir de ahí.
4. La app guarda con `PUT` y lee con `GET`. Cuando quieras, revocas el permiso y deja de entrar.

No hay «crear una colección a mano»: la carpeta nace con el primer `PUT` y el permiso lo define
lo que la app pide en el OAuth.

**Varios dispositivos con la misma app.** Cada vez que autorizas una app se crea una conexión
nueva y **las anteriores siguen valiendo**: el móvil, el portátil y la tableta pueden usar la
misma app contra el mismo almacén a la vez. En `/panel` salen agrupadas por app, con la fecha de
cada una, y puedes **desconectar un dispositivo suelto** o todos los de esa app de golpe.

## Paneles

Todas las pantallas con sesión llevan un **menú lateral** (en el móvil, un cajón que se abre con
☰): Almacenes (`/panel/almacenes`: el de por defecto, los extra y crear uno nuevo), Grupos, Apps
conectadas, Datos, Buzón, Mis Apps y Ajustes. Si la cuenta es de administración, en el mismo menú
aparece el bloque **Administración** con todas sus secciones: Cuentas y cuotas (`/admin`), Copias
de seguridad (`/admin/copias`), Registro de operaciones (`/panel/registro`) y Correo entrante
(`/admin/correo`), sin cambiar a otro menú. Al entrar en una app (`/panel/misapps/<app>`) el menú
pasa a ser el de esa app. Las pantallas de entrar, el instalador, el permiso OAuth y el visor
público no llevan menú. Las páginas no repiten en su cuerpo los enlaces de sección que ya están en
el menú; las migas que quedan (volver a la carpeta padre, al buzón) dicen a dónde llevan.

**`/panel` (inicio de cada usuario, también con el logo).** Su dirección para las apps, las **apps
conectadas** con su permiso, botón de desconectar y enlace a **sus datos**, y lo que ocupa por
categoría. Los almacenes tienen su propia página (`/panel/almacenes`).

Los datos se miran **app por app**: entras en una y ves solo sus documentos, con búsqueda por
ruta, tamaño y fecha. Al abrir uno hay dos pestañas:

- **Vista**: el JSON interpretado, como un formulario de solo lectura. Las listas de objetos
  (puntos de una ruta, filas) se pintan como tabla y se cortan a 30 filas para que no se haga
  interminable.
- **JSON**: el documento entero, editable, con guardar, descargar y borrar. Si guardas un
  `.json`, se valida antes: un JSON roto no entra.

Aparte, **«Descargar todos mis datos»** baja un único JSON con todos tus almacenes y documentos en
claro, para llevártelos a otro sitio.

**`/admin` (solo la cuenta de administración).** Lista de cuentas con **estado**, **apps
conectadas**, **espacio ocupado / cuota**; puede **desconectar apps de cualquier usuario**,
**activar o desactivar cuentas**, **poner cuotas** y **abrir o cerrar el registro**.

Y lo importante: por ahí **no se puede leer ningún dato de nadie**. El panel de administración
solo consulta metadatos (recuentos y tamaños); el contenido no se sirve ni con sesión de
administración. El administrador tiene su propio almacén como cualquiera, y lo ve en `/panel`.

## Buzón (solo recepción)

Cada cuenta puede recibir correo en su dirección `usuario@dominio`. RemoteMongo **no abre el
puerto 25 ni envía correo**: se conecta a una cuenta de buzón real por **IMAP** o **POP3**, lee lo
que hay y lo reparte entre las cuentas del servidor. Se configura en **Administrador del servidor
→ Correo entrante** (`/admin/correo`).

- **En el proveedor del dominio**: crea una cuenta de recogida (por ejemplo
  `buzon@ejemplo.net`) y activa un **catch-all** que entregue todo `*@ejemplo.net` en esa cuenta.
  Después rellena en `/admin/correo` el servidor, puerto, TLS, usuario y contraseña de recogida,
  la carpeta IMAP (`INBOX`) y cada cuántos minutos recoger.
- La contraseña de la cuenta de recogida se guarda **cifrada** con la clave del servidor y no se
  vuelve a mostrar en el panel.
- **Reparto**: por cada correo se miran los destinatarios (`To`, `Cc` y cabeceras de reenvío como
  `Delivered-To`). Si el destinatario es `usuario@dominio` y esa cuenta existe, el correo entra en
  su **Buzón**; los destinatarios desconocidos o de otro dominio se descartan.
- **Cuota**: los correos ocupan de la cuota de la cuenta igual que los documentos (categoría
  `buzon`). Si un correo no cabe, no se guarda y se cuenta como «sin sitio».
- **Sin duplicados**: cada mensaje se guarda una sola vez por cuenta (por `Message-ID` o huella
  del mensaje). En IMAP se recuerda el último UID; en POP3, los UIDL ya vistos. Con «Borrar del
  buzón externo lo ya recogido» marcado se purga allí lo entregado.
- **En `/panel/buzon`** (entrada **Buzón** del menú lateral): lista, lectura, adjuntos
  descargables y borrar; no hay responder ni enviar. El HTML del correo se muestra dentro de un
  `iframe` con `sandbox` (sin scripts) y siempre se puede ver como texto.
- Los correos se guardan **cifrados en reposo** (como los documentos), en la colección `correos`,
  y entran en las copias de seguridad completas. La recogida automática se hace cada minuto si
  toca según el intervalo configurado; también hay un botón **Recoger ahora**. La conexión tiene
  un tope de tiempo (unos 8 s de saludo IMAP/POP3 y 15 s de apertura en total): si el servidor no
  contesta o la contraseña no vale, la pantalla de administración muestra el motivo traducido
  («no responde (tiempo agotado)», «no se encuentra el servidor», «rechaza la conexión»…) y el
  detalle técnico, en vez de quedarse cargando o en blanco.

## Varios almacenes por cuenta

Una cuenta puede tener **varios almacenes**, con el «+» en la dirección, como en el correo:

| Dirección | Almacén |
|---|---|
| `herme@dominio` | el de por defecto |
| `herme+trabajo@dominio` | otro, aparte, en `/storage/herme+trabajo/` |

- Misma contraseña y **misma cuota** (la cuota es de la cuenta y suma todos sus almacenes).
- **Aislamiento real**: mismo nombre de carpeta (`notas/`), documentos distintos; un token de un
  almacén no abre el otro ni con `*:rw`.
- Apps, conexiones y datos, **por almacén**; se crean y se borran desde `/panel`.
- En el **menú lateral**, la entrada **Datos** lleva un subárbol con los almacenes: siempre el de
  **por defecto** primero y después el resto (orden alfabético). En una app o dentro de
  `/datos/grupo/<nombre>` el subárbol muestra los de esa app/grupo. Lo pinta `web/datos_menu.js`
  con `GET /panel/datos/almacenes[?grupo=]` (comprueba acceso).
- Los almacenes extra se **renombran** desde `/panel/almacenes` (`POST /panel/almacen/renombrar`):
  se mueven sus documentos, se actualizan los tokens que apuntaban a esa dirección y el registro.
  El nombre nuevo no puede existir ya en la cuenta.

## Carpeta pública: `public/`

Cada cuenta y cada almacén compartido tienen su carpeta `public/`, que se puede **leer sin
token**. El resto del almacén sigue pidiendo permiso como siempre. Escribir en `public/` sí
necesita token, con un permiso que llegue a esa carpeta.

```text
https://tudominio/storage/<cuenta>/public/           ← listado, sin token
https://tudominio/storage/<cuenta>/public/aviso.txt   ← documento, sin token
```

En almacenes compartidos la dirección es la del almacén:

```text
https://tudominio/storage/<grupo>/public/
https://tudominio/storage/<grupo>+<almacen>/public/
```

Con el proxy y la ruta de instalación de por medio, delante va lo de siempre:
`https://tudominio/remotemongo/storage/<cuenta>/public/`.

Estas URLs `/storage/…` son la **API remoteStorage** (las que usan las apps). El **explorador web**
(`/datos/…`) es otra cosa y también deja leer lo público sin iniciar sesión, en solo lectura:
`/datos/usuario/<cuenta>/carpeta/public`, `/datos/grupo/<grupo>/carpeta/public` y
`/datos/grupo/<grupo>/espacio/<almacen>/carpeta/public` (con sus subcarpetas y documentos; sin
botones de crear, borrar ni editar). Con sesión, la misma carpeta se ve como siempre.

- GET y HEAD sin `Authorization` → 200 si existe, 404 si no.
- PUT, DELETE o cualquier otra escritura sin token → 401.
- Solo es pública la carpeta `public/` exacta: `publico/` o `public-2/` no se abren.
- El scope de un módulo vale para su carpeta privada **y** para su pública, como dice el
  protocolo: `quemo:rw` deja leer y escribir en `quemo/…` y en `public/quemo/…`.
- `public:rw` (o `public:r`) vale para toda la carpeta pública, sea cual sea el módulo.
- Los listados también son públicos: `…/public/` y `…/public/quemo/` se ven sin token.
- Lo que se guarda en `public/` no se puede ocultar después: si dejas de querer que sea
  público, borra el documento o muévelo fuera de esa carpeta.

## Mis Apps (`/panel/misapps`)

Cada cuenta puede crear **apps propias** dentro del servidor. Una app es una dirección
`app@dominio` con sus almacenes, como un grupo pero con dueño, para conectar aplicaciones y
separar sus datos de la cuenta.

- **Crear una app**: nombre en minúsculas, números, punto, guion o guion bajo; **único** entre
  cuentas, grupos y apps. La cuenta que la crea es su **dueña**.
- **Almacenes**: raíz `app@dominio` y extra `app+nombre@dominio`. Solo la cuenta dueña de la app
  crea almacenes. **Las apps no tienen miembros**: los permisos van por almacén, como en los
  almacenes de un grupo: un permiso por defecto para cualquier cuenta de este servidor
  (`Solo cuentas con permiso` / `Cualquier cuenta: solo leer` / `Cualquier cuenta: leer y
  escribir`) y permisos por cuenta (`lectura` o `escritura`) que reparten el creador del almacén
  o el dueño de la app; ambos siempre pueden escribir. Al añadir un permiso por cuenta la cuenta
  ya puede entrar y usar ese almacén aunque no haya autorizado antes la app.
- **Usarla desde una aplicación**: se conecta al servidor con la dirección `app@dominio` (o
  `app+nombre@dominio`) igual que un grupo; las conexiones autorizadas se ven y desconectan en
  la pestaña **Apps conectadas** de la app (cualquier cuenta con permiso en algún almacén puede
  desconectar).
- **Configuración con su propio menú lateral**: al entrar en una app (`/panel/misapps/<app>`) el
  sidebar cambia a **Resumen, Almacenes, Apps conectadas, Gateway, Datos y Registro**, con un enlace de
  vuelta a Mis Apps; el registro (`/panel/registro?grupo=<app>`) mantiene ese menú de la app.
  Los datos se exploran en `/datos/grupo/<app>/…`.
- **Exportar e importar**: cada almacén de la app tiene sus botones Exportar e Importar en la
  pestaña **Almacenes**; quien solo lee puede exportar, pero importar exige escritura en ese
  almacén (el creador del almacén o quien esté en su lista de escritura).
- **Renombrar**: el dueño puede cambiar el nombre de la app (`POST /panel/misapps/renombrar`) y de
  sus almacenes extra (`/panel/misapps/almacen/renombrar`); se mueven documentos y tokens y se
  conservan permisos y apertura. El nombre nuevo no puede estar ocupado por cuenta, grupo ni app.
- **Borrar la app** (solo el dueño) borra sus almacenes, documentos y conexiones. Por dentro las
  apps se guardan en la colección `grupos` con `tipo: "app"`, así que entran en las copias
  completas y no aparecen mezcladas en `/panel/grupos` ni en los listados de grupos.

## Gateway por app (`/app/<app>`, proxy con OpenAPI)

Cada app puede publicar un **gateway/proxy** en `https://<dominio>/app/<app>`. Se configura desde
`/panel/misapps/<app>/gateway` (solo la cuenta dueña de la app) y la configuración se guarda dentro
de la app como un documento **OpenAPI 3** con extensión propia:

- `GET /app/<app>` devuelve el índice JSON de endpoints accesibles para quien pregunta
  (`{app, gateway, endpoints}`).
- `GET|POST|PUT|PATCH|DELETE /app/<app>/<ruta>` hace de proxy al destino configurado para ese método:
  reenvía la query y el cuerpo (máximo 4 MB) y las cabeceras `accept`, `content-type` y
  `accept-language`; devuelve estado, `content-type`, `content-disposition` y cuerpo del destino
  (timeout 15 s, configurable con `x-timeout-ms` hasta 60 s).
- En el OpenAPI cada operación lleva `x-upstream-url` (URL destino; si falta se usa
  `servers[0].url + ruta`) y opcionalmente `x-headers` (cabeceras hacia el destino). `x-env` guarda
  las variables de entorno de la app; en cualquier texto se sustituyen `{{NOMBRE}}` y `${NOMBRE}`
  (si falta una variable, el proxy responde 500 diciendo cuál).
- **ACL por endpoint** (`x-acceso`): `todos` (abierto a cualquiera, por defecto), `autenticados`
  (cualquier cuenta autenticada) o `usuarios` (solo las cuentas de `x-usuarios`). Para los dos
  últimos se acepta la **sesión** del sitio o un **token Bearer de remoteStorage** válido de una
  cuenta (el de un almacén de app/grupo vale como la cuenta que lo aprobó): sin credenciales → 401
  y cuenta no autorizada → 403, ambos con `codigo: "acl"`. El índice `/app/<app>` solo lista los
  endpoints accesibles para quien pregunta. Las respuestas del gateway llevan CORS con POST y PATCH.
- La interfaz HTML permite gestionar **variables de entorno** (crear, cambiar valor y **renombrar**;
  el nombre no puede chocar con otra), añadir/actualizar/borrar endpoints (ruta pública, método,
  URL destino, cabeceras, acceso y cuentas autorizadas) y editar el OpenAPI completo a mano.

## Almacenes compartidos

Además de las cuentas, un grupo es **otra dirección** del servidor: `familia@midominio.net`. Sirve
para que varias personas usen los mismos datos —la familia, un piso compartido, un equipo— sin
compartir contraseñas ni mezclar nada con sus cuentas.

- **Todos los miembros leen todos los almacenes del grupo.** El mínimo es lectura.
- **Escribir es aparte, almacén por almacén**: el creador de cada almacén decide quién escribe en él.
  Lo demás miembros siguen leyendo.
- **Cualquier miembro crea almacenes** dentro del grupo (`familia+viajes@midominio.net`) y queda como
  creador de ese almacén, con la escritura y la potestad de dársela a otros miembros.
- Quien creó el grupo añade y quita miembros; nadie más. Puede **renombrar el grupo** (cambia su
  dirección y la de todos sus almacenes, con documentos, permisos y tokens) y renombrar los
  almacenes extra que creó (`POST /panel/grupo/renombrar`, `/panel/grupo/espacio/renombrar`); el
  nombre nuevo no puede coincidir con una cuenta, grupo o app.
- El nombre del grupo **no puede coincidir** con el de una cuenta ni con otro grupo.
- Un miembro puede conceder permisos a una app para un almacén del grupo **sin pasarse de lo que
  tiene**: quien solo lee no puede autorizar escritura (403).
- Los datos están **aparte** de las cuentas y de otros almacenes; al borrar un almacén o el grupo se
  van sus datos y sus permisos.

Se gestiona en `/panel` → **Compartidos**.

## Nombres de carpeta y scopes

Una app pide permiso por **carpeta** (en el protocolo, *categoría*): `recipes:rw`, `notes:r`.
El nombre lo elige la app, no el servidor; el borrador solo dice que *debería* ser
alfanumérico en minúsculas y que `public` está reservado. **No hay catálogo normativo** de
carpetas: el servidor no puede saber qué formato espera cada app dentro de `recipes`.

Lo que sí existe, como convención y no como norma:

- El proyecto [data modules](https://remotestorage.github.io/modules/) publica esquemas y
  módulos de referencia (por ejemplo `contacts`, con vCard). Es documentación opt-in: ni el
  servidor ni la librería la aplican.
- `public/` es la carpeta legible sin token, y `public/<carpeta>/` la versión pública de
  cada módulo.
- Un perfil personal (`profile`) se ha hablado muchas veces en la comunidad, pero **nunca se
  estandarizó**; quien lo usa lo hace con su propio formato dentro de `/public/profile/`.

Consecuencia práctica: si dos apps piden la misma carpeta y esperan formatos distintos, se
pisan los datos y el servidor no puede detectarlo. En el panel se avisa con «⚠ N apps la
comparten» en la vista por carpeta. Si necesitas separarlas, conecta una de las apps con un
almacén propio (`usuario+almacen@dominio`), que sí las aísla sin romper el protocolo.

## Cuotas de espacio

Hay una **cuota base** para todas las cuentas (100 MB por defecto, `RM_CUOTA_BASE` o desde
`/admin`) y cada cuenta puede tener **la suya** (se pone en MB en `/admin`, o vacío para volver
a la base). La cuota se comprueba en cada `PUT`, contando el espacio real de la cuenta:

- reescribir un documento **no cuenta doble** (solo la diferencia de tamaño),
- borrar **libera** sitio al momento,
- si no cabe, el `PUT` devuelve **413** con `{ error, usado, cuota }` y el documento no se toca,
- bajar la cuota base **no borra nada**: quien esté por encima deja de poder escribir hasta que
  baje de su límite.

El usuario ve su barra de ocupación en `/panel` y el administrador el reparto en `/admin`.

## Passkeys

Se registran desde `/panel/passkeys` y sirven para entrar sin contraseña, con huella, cara o PIN
del dispositivo. Detalles que conviene saber:

- Son **WebAuthn contra tu dominio**: la clave privada no sale del móvil u ordenador; el servidor
  guarda solo el identificador, la clave pública y un contador.
- Necesitan **HTTPS con un dominio real** (no vale `localhost` desde otro equipo, ni IP).
- Puedes tener varias (móvil, portátil) y borrarlas por separado. La contraseña sigue
  funcionando, y es la única vía si pierdes todos los dispositivos.
- El reto de cada intento caduca a los 5 minutos y solo vale una vez.

## Cifrado en reposo

Los cuerpos de los documentos **se guardan cifrados** en MongoDB con **AES-256-GCM**, y la clave
**no está en la base**: vive en `state/instalacion.json` (permisos `600`) o en
`RM_CLAVE_CIFRADO`. Consecuencia práctica: **quien tenga un dump o un backup de Mongo ve rutas,
tipos, tamaños y fechas, pero no puede leer el contenido** — falta la clave.

- Cada escritura lleva **IV nuevo** y **etiqueta de integridad**: si alguien toca los bytes
  guardados, al leer salta un error en vez de devolver basura.
- El **ETag y el tamaño** son los del texto en claro, así que `If-Match`, los listados y las
  cuotas siguen funcionando igual.
- La **exportación** (`/panel/exportar`) se sirve **en claro**, descifrada al vuelo.
- Los **tokens de las apps no se guardan**: solo su `sha256`. Un dump tampoco sirve para
  suplantar a nadie.
- Si cambias o pierdes la clave, **lo ya guardado no se puede recuperar**.

Lo que **no** hace: no es cifrado de punta a punta. El servidor tiene la clave y puede descifrar,
así que quien administre la máquina con acceso al fichero de instalación sí puede leer. Eso solo
se consigue cifrando en el cliente, y entonces el servidor guardaría bloques opacos: sin listados
útiles, sin cuotas por contenido y, si se pierde la clave de la persona, los datos se pierden
para siempre. No está implementado.

## Dónde tiene que vivir (WebFinger)

El descubrimiento de remoteStorage está clavado en **la raíz del host**: las apps preguntan a
`https://<host>/.well-known/webfinger`. Por eso:

- **Lo limpio es instalarlo en la raíz** de un dominio o subdominio
  (`remotemongo.midominio.net`): con la ruta de instalación vacía, todo funciona sin peros.
- Si vive en una **subruta** (`/remotemongo`), el host raíz tiene que reenviar `/.well-known/` al
  servicio:

```nginx
location = /.well-known/webfinger { proxy_pass http://127.0.0.1:8790; }
```

  El resto puede seguir en la subruta; el WebFinger que devuelve ya anuncia los endpoints
  correctos.

### Proxy inverso

Con Caddy basta esto, y el HTTPS es automático:

```
remotemongo.midominio.net {
    reverse_proxy 127.0.0.1:8790
}
```

Con nginx, además de `proxy_pass`, hacen falta las cabeceras de siempre y **desactivar el límite
de tamaño** si vas a subir ficheros grandes:

```nginx
client_max_body_size 20m;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
```

## La ruta de instalación

La web **no usa rutas absolutas**: el asistente (o `RM_RUTA_BASE`) dice en qué ruta vive (vacío =
la raíz del dominio) y todo se genera con esa ruta delante — enlaces, formularios, `/api/*`, el
CSS, Vue y los endpoints que se anuncian a las apps. Así se puede publicar en
`https://midominio/remotemongo/` sin tocar el código, y sigue funcionando detrás de un proxy que
**quite** el prefijo (como `tailscale serve --set-path`).

## La API

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/.well-known/webfinger?resource=acct:usuario@dominio` | Descubrimiento del almacén |
| GET | `/salud` | Estado del servicio (sin sesión) |
| GET | `/oauth/<usuario>` | Pantalla de permiso (lo que usan los clientes remoteStorage) |
| GET | `/oauth` | Igual pero sin nombrar cuenta: pide entrar y concede a la cuenta que entra |
| POST | `/oauth/<usuario>` | Aprobar (devuelve código PKCE o token) |
| POST | `/oauth/token` | Canje del código por el token |
| GET | `/storage/<usuario>/<ruta>` | Leer un documento o listar una carpeta |
| HEAD | `/storage/<usuario>/<ruta>` | Metadatos (ETag, tipo, tamaño) |
| PUT | `/storage/<usuario>/<ruta>` | Escribir (con `If-Match` / `If-None-Match`) |
| DELETE | `/storage/<usuario>/<ruta>` | Borrar |
| GET | `/api/panel` | Datos del panel de la sesión (JSON) |
| GET | `/api/admin` | Datos del panel de administración (JSON, solo admin) |

La web (`/panel` y `/admin`) es **Vue 3 sin compilar**: el HTML lleva la plantilla y el servidor
sirve los datos por `/api/*`. Vue se entrega **desde el propio servidor**
(`web/vue.global.prod.js`): nada de CDN, funciona sin internet y no avisa a terceros. Las
acciones (desconectar app, activar cuenta, cuota) siguen siendo formularios POST normales:
funcionan aunque el navegador no ejecute JavaScript.

El estilo es **Tailwind CSS 4** con una paleta de variables CSS y tema **claro/oscuro** que se
recuerda en el navegador. Los iconos son **Font Awesome Free 6.7.2** servido desde el propio
servidor (`web/fontawesome/`, con su licencia; nada de CDN) y no se usan emojis en la interfaz. El CSS se entrega **ya compilado** (`web/tailwind.css`): el servidor no
compila nada. Para regenerarlo tras cambiar las plantillas:

```bash
npm i -D tailwindcss @tailwindcss/cli
npx @tailwindcss/cli -i web/estilos.css -o web/tailwind.css --minify
```

Las tipografías van en `web/fuentes/`, servidas desde el propio servidor.

Los **permisos** son por categoría (la primera carpeta): `notas:rw`, `secretos:rw`, `*:r`. Todo
lleva **CORS abierto**, ETags para no pisar cambios, y los listados en JSON-LD como pide el
borrador `draft-dejong-remotestorage-22`.

## La cuenta que aprobó (`rs_user`)

Cuando la app vuelve de la pantalla de permisos se le pasa un parámetro extra, fuera del
estándar pero inocuo: `rs_user`, la cuenta de este servidor que dijo que sí. Útil sobre todo
en almacenes compartidos (`grupo` o `usuario+almacen`), donde el permiso lo puede dar
cualquier miembro o cualquier cuenta autorizada y la app no sabría quién fue.

- Flujo implícito (token en el fragmento):
  `#access_token=…&token_type=bearer&scope=…&state=…&rs_user=herme`
- PKCE (código): en la query de vuelta (`?code=…&state=…&rs_user=herme`) y también en la
  respuesta JSON de `/oauth/token`: `"rs_user": "herme"`.

Las apps que no lo conozcan lo ignoran. En un almacén de grupo es la cuenta personal del
miembro que aprobó; en una cuenta normal, la dueña; si se aprobó sin sesión (usuario y
contraseña en la pantalla), es ese usuario.

## Permisos para otro almacén en la misma autorización (`@almacén/módulo`)

Lo normal es que una app pida un módulo de su cuenta (`quemo:rw`) o de la dirección de un
almacén compartido (`familia@…`, `familia+casa@…`). Pero a veces una app necesita, en
una sola autorización, una carpeta propia y otra de un almacén compartido. El `scope` estándar
solo nombra módulos dentro de la dirección del almacén, así que se admite una extensión
compatible (las peticiones estándar no cambian):

    scope=quemo:rw @familia+casa/fotos:rw

Se pide a la **cuenta propia** (no a la dirección de un grupo). Cada scope con `@` es un acceso
adicional a ese almacén compartido:

- `@familia/fotos:rw` → almacén por defecto del grupo `familia`, módulo `fotos`.
- `@familia+casa/fotos:rw` → almacén `casa` del grupo `familia`, módulo `fotos`.
- `@app/fotos:rw` y `@app+almacen/fotos:rw` → una **app** (o uno de sus almacenes) vale igual que
  un grupo como destino: se comprueba el permiso por almacén de la app (dueño, permiso por cuenta
  o apertura por defecto) y el mismo token sirve luego para `/storage/app/…`.
- El almacén y el módulo son independientes: `@familia+casa/fotos:rw` no exige que el
  almacén se llame `fotos`.
- Se admite `r`, `w` o `rw`; `*` vale como módulo comodín (dentro de ese almacén).

Al conceder el permiso, el servidor comprueba que la cuenta aprobadora tiene acceso real a ese
almacén compartido y que no concede escritura si allí solo tiene lectura; si no, responde 403 y
no concede nada. La pantalla de permiso lo enseña en la propia lista de scopes, como
«en familia+casa: fotos (leer y escribir)».

### Por qué `/oauth` sin usuario

La petición de permiso se puede abrir de dos formas:

- `/oauth/<cuenta>`: dice a qué cuenta va. Es lo que hacen los clientes remoteStorage estándar
  (leen el WebFinger de `cuenta@dominio` y abren la URL que anuncia).
- `/oauth` sin cuenta: no nombra a nadie. Un enlace o botón genérico («Conectar» dentro de la app,
  mandado por mensaje, etc.) no siempre sabe con qué cuenta se va a entrar. Al abrirlo pide entrar
  (contraseña o passkey) y sigue en `/oauth?…`; el permiso se concede a la cuenta que haya entrado
  en ese momento. Si cambias de cuenta, vuelves al mismo `/oauth?…` y el permiso es para la nueva:
  no se queda pegado a la anterior ni la app tiene que acertar el usuario de antemano.

Con esto, una app puede pedir **en una sola petición** un módulo propio y otro de un almacén de
grupo, sin saber todavía quién está conectado:

    https://tudominio/oauth?scope=quemo%3Arw%20%40familia%2Bcasa%2Ffotos%3Arw&client_id=mi-app&redirect_uri=https%3A%2F%2Fapp.ejemplo%2Fcallback

Tras entrar con una cuenta que tenga acceso a `familia+casa`, la pantalla enseña la lista
(«quemo (leer y escribir)», «en familia+casa: fotos (leer y escribir)») y se aprueba. Si la
cuenta que entra no tiene permiso en ese almacén compartido, la aprobación responde 403 (no se
concede nada). Los clientes que no conocen esta extensión siguen con `/oauth/<cuenta>` y scopes
normales, que funcionan igual que siempre.

El token guarda el scope local en `scope` y los accesos adicionales en `extra`
(`[{ direccion, scope }]`); en `/storage/<dirección>/…` vale para su cuenta con `scope` y para
cada dirección de `extra` con el scope correspondiente (y para nada más). La conexión aparece
en el panel de la cuenta y en el del almacén compartido; desconectarla desde cualquiera de los
dos corta ambas partes.

## Configuración

Todo por entorno o en un `.env` al lado del proyecto (ver `.env.example`):

| Variable | Por defecto | Para qué |
|---|---|---|
| `RM_PORT` | `8790` | puerto donde escucha |
| `RM_DOMINIO` | `localhost:8790` | dominio público: lo que va detrás de la `@` de cada usuario |
| `RM_HTTPS` | `si` | `si` cuando va detrás de un proxy con TLS |
| **`RM_MONGO_URL`** | `mongodb://127.0.0.1:27017` | **la ruta a MongoDB** |
| **`RM_MONGO_DB`** | `remotemongo` | base donde se guardan los datos |
| `RM_REGISTRO` | `si` | registro abierto o cerrado (también desde `/admin`) |
| `RM_RUTA_BASE` | vacío (raíz) | ruta donde vive la web, p. ej. `/remotemongo` |
| `RM_CUOTA_BASE` | `104857600` (100 MB) | cuota de espacio por cuenta, en bytes |
| `RM_CLAVE_CIFRADO` | — (se genera y se guarda) | clave de cifrado en reposo, 32 bytes en base64; **fuera** de MongoDB |
| `RM_ADMIN_TOKEN` | — | secreto de las cookies de sesión; **obligatorio** en producción |
| `RM_SECRETO` | = `RM_ADMIN_TOKEN` | alternativa si quieres separar el secreto de sesión |
| `RM_ADMIN_USUARIO` | — | cuenta de administración que se crea sola al arrancar |
| `RM_ADMIN_CLAVE` | — | su contraseña (solo se usa si la cuenta no existe) |
| `RM_INSTALACION` | `state/instalacion.json` | ruta del fichero de estado |

Con `RM_MONGO_URL`, `RM_DOMINIO` y `RM_ADMIN_TOKEN` definidos, el servidor arranca ya configurado
y se salta el asistente: eso es lo que hace el `docker-compose.yml`. Sin ellas, todo lleva a
`/instalar`.

Con credenciales, la ruta de Mongo las lleva dentro:

```
RM_MONGO_URL=mongodb://remotemongo:CONTRASEÑA@mongo:27017/remotemongo?authSource=remotemongo
```

## Cómo se guarda en MongoDB

Una sola colección hace de sistema de ficheros, porque el protocolo habla de rutas, no de
colecciones consultables:

- `documentos`: `{ usuario, espacio, path, tipo, etag, tamano, fecha, cuerpo }`, con índice único
  por almacén y ruta. El `cuerpo` va **cifrado** (AES-256-GCM, hasta 16 MB por documento).
- `usuarios`: `{ usuario, hash, sal, creado, activo, cuota?, espacios[] }` — contraseña con
  **scrypt** y sal.
- `credenciales`: las passkeys, con clave pública y contador.
- `tokens`: `{ id, huella, usuario, scope, app, creado }` — una conexión por app y almacén, con
  **solo la huella** del token.

El `ETag` es el `sha256` del contenido, así que escribir lo mismo dos veces no genera cambios y un
`If-Match` viejo devuelve `412`.

## Desarrollo

```bash
npm install
npm test        # 86 pruebas: protocolo, cuentas, cuotas, cifrado, visor, passkeys, sesiones
npm start       # http://localhost:8790
```

Las pruebas no necesitan MongoDB: usan un almacén en memoria con el mismo comportamiento. Para la
imagen:

```bash
docker build -t remotemongo .
```

## Estado

Funcional y en uso diario: asistente de instalación, entrada y alta de cuentas, sesiones por
cookie firmada, **passkeys**, descubrimiento por WebFinger, OAuth con PKCE (y flujo clásico),
almacén con ETags y listados, **varios almacenes por cuenta**, cuotas, cifrado en reposo,
**visor de datos app por app con edición**, exportación completa, y panel de administración solo
con metadatos.

Pendiente y conocido:

- Cifrado de punta a punta por carpeta (hoy el cifrado es en reposo: ver arriba).
- Subida en streaming y GridFS para documentos grandes.
- Suite de conformidad del protocolo (`rs.js` spec-check).

## Licencia

MIT.
