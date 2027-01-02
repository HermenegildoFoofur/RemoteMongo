/** Páginas del servidor: instalación, entrada, paneles y pantalla de permiso.
 *
 *  Sin framework de componentes: Tailwind precompilado en `web/tailwind.css` y las clases
 *  de `web/estilos.css` (.caja, .campo, .boton…), que usan variables CSS para el tema claro
 *  y oscuro. Los paneles son apps de Vue 3 (CDN con caída local) que piden sus datos a la
 *  API del propio servidor. Todos los enlaces internos son relativos: la web funciona en la
 *  raíz del dominio, en una subruta o detrás de un proxy que quita el prefijo.
 */

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const kb = (bytes) => {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} kB`;
  return `${(b / 1024 / 1024).toFixed(2)} MB`;
};

/** Enlaces relativos a la carpeta de la página (ver cabecera). */
const relativizar = (html) => html.replace(
  /(href|action)="\/([^"]*)"/g,
  (_, atributo, resto) => `${atributo}="${resto || '.'}"`,
);

/** Tema guardado en el navegador; se aplica antes de pintar para no parpadear. */
const SCRIPT_TEMA = `<script>
  (function () {
    try {
      var guardado = localStorage.getItem('tema') || 'sistema';
      var oscuro = guardado === 'oscuro'
        || (guardado === 'sistema' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
    } catch (e) { document.documentElement.dataset.theme = 'light'; }
  })();
</script>`;

/* Confirmación en dos pasos para lo que borra o toca datos: el primer clic pide «otra vez»,
   el segundo hace. No usa dialogos nativos (que algunos navegadores dentro de apps ignoran). */
const SCRIPT_CONFIRMAR = `<script>
  (function () {
    var armado = null;
    function desarmar() {
      if (!armado) return;
      if (armado.form) armado.form.removeAttribute('data-confirmado');
      if (armado.boton) {
        if (armado.boton.getAttribute('data-texto') !== null) armado.boton.textContent = armado.boton.getAttribute('data-texto');
        armado.boton.classList.remove('boton-principal');
        armado.boton.classList.add('boton-peligro');
      }
      armado = null;
    }
    document.addEventListener('click', function (e) {
      var boton = e.target && e.target.closest ? e.target.closest('form button') : null;
      if (!boton || !boton.form) return;
      var form = boton.form;
      var pide = boton.classList.contains('boton-peligro') || boton.hasAttribute('data-confirmar') || form.hasAttribute('data-confirmar');
      if (!pide) return;
      if (form.getAttribute('data-confirmado') === 'si' && armado && armado.boton === boton) { desarmar(); return; }
      e.preventDefault();
      desarmar();
      var msg = boton.getAttribute('data-confirmar') || form.getAttribute('data-confirmar') || '¿Seguro? Pulsa otra vez para confirmar';
      boton.setAttribute('data-texto', boton.textContent);
      boton.classList.remove('boton-peligro');
      boton.classList.add('boton-principal');
      boton.textContent = msg;
      form.setAttribute('data-confirmado', 'si');
      armado = { form: form, boton: boton };
      setTimeout(desarmar, 8000);
    }, true);
    /* Para botones que no envían un formulario (acciones por JS): mismo «pulsa otra vez». */
    window.confirmarEnDosPasos = function (boton, texto, accion) {
      if (!boton) { accion(); return; }
      if (boton.getAttribute('data-armado') === 'si') {
        boton.removeAttribute('data-armado');
        if (boton.getAttribute('data-texto') !== null) boton.textContent = boton.getAttribute('data-texto');
        accion();
        return;
      }
      boton.setAttribute('data-armado', 'si');
      if (boton.getAttribute('data-texto') === null) boton.setAttribute('data-texto', boton.textContent);
      boton.textContent = texto;
      setTimeout(function () {
        boton.removeAttribute('data-armado');
        if (boton.getAttribute('data-texto') !== null) boton.textContent = boton.getAttribute('data-texto');
      }, 8000);
    };
  })();
</script>`;

const SCRIPT_BOTON_TEMA = `<script>
  (function () {
    var boton = document.getElementById('tema');
    if (!boton) return;
    var pinta = function () {
      var oscuro = document.documentElement.dataset.theme === 'dark';
      boton.innerHTML = oscuro ? '<i class="fa-solid fa-sun" aria-hidden="true"></i>' : '<i class="fa-solid fa-moon" aria-hidden="true"></i>';
      boton.setAttribute('title', oscuro ? 'Tema claro' : 'Tema oscuro');
    };
    pinta();
    boton.addEventListener('click', function () {
      var oscuro = document.documentElement.dataset.theme !== 'dark';
      document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
      try { localStorage.setItem('tema', oscuro ? 'oscuro' : 'claro'); } catch (e) {}
      pinta();
    });
  })();
</script>`;

/** Menú lateral de la zona privada. `activo` marca la entrada de la página actual; la cuenta de
 *  administración ve además las opciones del servidor en el mismo menú. `modo: 'app'` cambia al
 *  menú de una app (resumen, almacenes, conexiones…). */
function menuLateral({ activo = '', usuario = '', rol = 'usuario', modo = 'usuario', app = '' } = {}) {
  const enlace = (id, href, icono, texto, extra = '') => `
    <a href="${href}" class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${activo === id
      ? 'boton-activo' : 'text-texto hover:bg-superficie-2'}"
       ${activo === id ? 'aria-current="page"' : ''}>${icono ? `<i class="${icono} w-4 shrink-0 text-center" aria-hidden="true"></i>` : ''}
      <span class="min-w-0 flex-1 truncate">${texto}</span>${extra}</a>`;
  const pronto = (icono, texto) => `
    <span class="flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-sm text-tenue" title="Próximamente">
      <i class="${icono} w-4 shrink-0 text-center" aria-hidden="true"></i><span class="min-w-0 flex-1 truncate">${texto}</span>
      <span class="pastilla">pronto</span></span>`;

  const bloqueUsuario = `
    <nav aria-label="Menú principal" class="space-y-1">
      ${enlace('almacenes', '/panel/almacenes', 'fa-solid fa-database', 'Almacenes')}
      ${enlace('grupos', '/panel/grupos', 'fa-solid fa-users', 'Grupos')}
      ${enlace('apps', '/panel?vista=app', 'fa-solid fa-mobile-screen-button', 'Apps conectadas')}
      ${enlace('datos', `/datos/usuario/${encodeURIComponent(usuario)}`, 'fa-solid fa-folder-open', 'Datos')}
      <div id="datos-subarbol" data-modo="usuario" data-usuario="${esc(usuario)}"
           class="ml-6 hidden space-y-0.5 border-l border-borde pl-3" aria-label="Almacenes en Datos"></div>
      ${enlace('buzon', '/panel/buzon', 'fa-solid fa-envelope', 'Buzón')}
      ${enlace('misapps', '/panel/misapps', 'fa-solid fa-puzzle-piece', 'Mis Apps')}
      ${enlace('ajustes', '/panel/passkeys', 'fa-solid fa-gear', 'Ajustes')}
    </nav>
    ${rol === 'admin' ? `
    <div class="mt-5 border-t border-borde pt-4">
      <p class="mb-2 px-3 text-[0.65rem] font-semibold uppercase tracking-wide text-tenue">Administración</p>
      <nav aria-label="Menú de administración" class="space-y-1">
        ${enlace('admin-cuentas', '/admin', 'fa-solid fa-users-gear', 'Cuentas y cuotas')}
        ${enlace('admin-copias', '/admin/copias', 'fa-solid fa-floppy-disk', 'Copias de seguridad')}
        ${enlace('admin-registro', '/panel/registro', 'fa-solid fa-clipboard-list', 'Registro de operaciones')}
        ${enlace('admin-correo', '/admin/correo', 'fa-solid fa-envelope-open-text', 'Correo entrante')}
      </nav>
    </div>` : ''}`;
  const appCod = encodeURIComponent(app);
  const bloqueApp = `
    <a href="/panel/misapps" class="mb-3 inline-flex items-center gap-1 px-3 text-xs text-acento hover:underline">← Mis Apps</a>
    <div class="mb-4 px-3">
      <div class="text-[0.65rem] font-semibold uppercase tracking-wide text-tenue">App</div>
      <div class="mono break-all text-sm font-semibold">${esc(app)}</div>
    </div>
    <nav aria-label="Menú de la app" class="space-y-1">
      ${enlace('resumen', `/panel/misapps/${appCod}`, 'fa-solid fa-circle-info', 'Resumen')}
      ${enlace('almacenes', `/panel/misapps/${appCod}/almacenes`, 'fa-solid fa-box-archive', 'Almacenes')}
      ${enlace('conectadas', `/panel/misapps/${appCod}/conectadas`, 'fa-solid fa-mobile-screen-button', 'Apps conectadas')}
      ${enlace('gateway', `/panel/misapps/${appCod}/gateway`, 'fa-solid fa-plug', 'Gateway')}
      ${enlace('datos', `/datos/grupo/${appCod}`, 'fa-solid fa-folder-open', 'Datos')}
      <div id="datos-subarbol" data-modo="app" data-app="${esc(app)}"
           class="ml-6 hidden space-y-0.5 border-l border-borde pl-3" aria-label="Almacenes de la app"></div>
      ${enlace('registro', `/panel/registro?grupo=${appCod}`, 'fa-solid fa-clipboard-list', 'Registro')}
    </nav>`;
  const inicio = modo === 'app' ? `/panel/misapps/${appCod}` : '/panel';

  return `
  <aside id="menu-lateral" aria-label="Menú lateral"
         class="fixed inset-y-0 left-0 z-40 flex w-64 -translate-x-full flex-col border-r border-borde bg-superficie transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0">
    <div class="flex items-center justify-between gap-2 border-b border-borde px-4 py-4">
      <a href="${inicio}" class="flex items-center gap-2 font-semibold tracking-tight">
        <img src="icono-192.png" alt="" width="28" height="28" class="size-7 rounded-lg shadow-sm" aria-hidden="true">
        <span>RemoteMongo</span>
      </a>
      <button id="cerrar-menu" type="button" aria-label="Cerrar menú"
              class="rounded-lg border border-borde px-2 py-1 text-sm leading-none lg:hidden"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </div>
    <div class="flex-1 overflow-y-auto px-3 py-4">
      ${modo === 'app' ? bloqueApp : bloqueUsuario}
    </div>
    <div class="border-t border-borde px-4 py-3">
      <div class="mono truncate text-xs text-tenue" title="${esc(usuario)}">${esc(usuario)}</div>
      <div class="mt-2 flex items-center justify-between gap-2">
        <a class="text-sm text-acento hover:underline" href="/salir">Salir</a>
        <button id="tema" type="button" aria-label="Cambiar de tema"
                class="rounded-lg border border-borde px-2 py-1 text-base leading-none hover:border-acento"><i class="fa-solid fa-moon" aria-hidden="true"></i></button>
      </div>
    </div>
  </aside>
  <div id="velo-menu" class="fixed inset-0 z-30 hidden bg-black/40 lg:hidden"></div>`;
}

const SCRIPT_DATOS_MENU = '<script src="datos_menu.js" defer></script>';

const SCRIPT_MENU = `<script>
  (function () {
    var aside = document.getElementById('menu-lateral');
    var velo = document.getElementById('velo-menu');
    if (!aside || !velo) return;
    function abrir() { aside.classList.remove('-translate-x-full'); velo.classList.remove('hidden'); }
    function cerrar() { aside.classList.add('-translate-x-full'); velo.classList.add('hidden'); }
    var botonAbrir = document.getElementById('abrir-menu');
    var botonCerrar = document.getElementById('cerrar-menu');
    if (botonAbrir) botonAbrir.addEventListener('click', abrir);
    if (botonCerrar) botonCerrar.addEventListener('click', cerrar);
    velo.addEventListener('click', cerrar);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrar(); });
  })();
</script>`;

function pagina(titulo, cuerpo, { nav = null, raiz = '', base = null, lateral = null } = {}) {
  const cabeza = `<!doctype html><html lang="es" data-theme="light" class="h-full"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(titulo)} · RemoteMongo</title>
<base href="__BASE__">
<link rel="stylesheet" href="tailwind.css${sufijoCss()}">
<link rel="stylesheet" href="fontawesome/css/all.min.css">
<link rel="icon" href="favicon.ico" sizes="any">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#007aff">
${SCRIPT_TEMA}
</head>`;
  const pie = `  RemoteMongo${versionDeLaApp() ? ` <span class="mono">v${versionDeLaApp()}</span>` : ''}
  · remoteStorage sobre MongoDB
  · <a class="text-acento hover:underline" href="https://github.com/HermenegildoFoofur/RemoteMongo" target="_blank" rel="noopener">GitHub</a>`;

  const html = lateral ? `${cabeza}
<body class="min-h-full bg-fondo text-texto">
<div class="flex min-h-screen flex-col lg:flex-row">
  ${menuLateral(lateral)}
  <div class="flex min-w-0 flex-1 flex-col">
    <header class="sticky top-0 z-20 flex items-center gap-3 border-b border-borde bg-superficie/85 px-4 py-3 backdrop-blur lg:hidden">
      <button id="abrir-menu" type="button" aria-label="Abrir menú"
              class="rounded-lg border border-borde px-2.5 py-1.5 text-base leading-none"><i class="fa-solid fa-bars" aria-hidden="true"></i></button>
      <a href="${lateral.modo === 'app' ? `/panel/misapps/${encodeURIComponent(lateral.app || '')}` : '/panel'}" class="flex items-center gap-2 font-semibold tracking-tight">
        <img src="icono-192.png" alt="" width="28" height="28" class="size-7 rounded-lg shadow-sm" aria-hidden="true">
        <span>RemoteMongo</span>
      </a>
    </header>
    <main class="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:py-10">
${cuerpo}
    </main>
    <footer class="mx-auto w-full max-w-4xl px-4 pb-8 text-center text-xs text-tenue">
${pie}
    </footer>
  </div>
</div>
${SCRIPT_BOTON_TEMA}
${SCRIPT_CONFIRMAR}
${SCRIPT_MENU}
${SCRIPT_DATOS_MENU}
</body></html>` : `${cabeza}
<body class="flex min-h-full flex-col bg-fondo text-texto">
<header class="sticky top-0 z-10 border-b border-borde bg-superficie/85 backdrop-blur">
  <div class="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3">
    <a href="." class="flex items-center gap-2 font-semibold tracking-tight">
      <img src="icono-192.png" alt="" width="28" height="28"
           class="size-7 rounded-lg shadow-sm" aria-hidden="true">
      <span>RemoteMongo</span>
    </a>
    <div class="flex items-center gap-3 text-sm">
      ${nav ? `<nav class="flex flex-wrap items-center gap-3">${nav}</nav>` : ''}
      <button id="tema" type="button" aria-label="Cambiar de tema"
              class="rounded-lg border border-borde px-2 py-1 text-base leading-none hover:border-acento"><i class="fa-solid fa-moon" aria-hidden="true"></i></button>
    </div>
  </div>
</header>
<main class="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:py-10">
${cuerpo}
</main>
<footer class="mx-auto w-full max-w-3xl px-4 pb-8 text-center text-xs text-tenue">
${pie}
</footer>
${SCRIPT_BOTON_TEMA}
${SCRIPT_CONFIRMAR}
</body></html>`;
  const valorBase = base || (raiz ? `${raiz}/` : '/');
  return relativizar(html).replace('__BASE__', valorBase);
}

export function respuesta(res, codigo, html, cabeceras = {}) {
  res.writeHead(codigo, { 'Content-Type': 'text/html; charset=utf-8', ...cabeceras });
  res.end(html);
}

export const redirigir = (res, destino, cabeceras = {}) => {
  res.writeHead(302, { Location: destino, ...cabeceras });
  res.end();
};

/* ------------------------------------------------------------- instalación */
export function instalar({ valores = {}, error = '', paso = 'formulario', raiz = '' } = {}) {
  if (paso === 'hecho') {
    return pagina('Instalado', `
      <div class="mx-auto max-w-md text-center">
        <div class="text-5xl text-acento"><i class="fa-solid fa-champagne-glasses" aria-hidden="true"></i></div>
        <h1 class="mt-3 text-2xl font-semibold">Ya está instalado</h1>
        <p class="mt-1 text-tenue">Entra con la cuenta de administración que acabas de crear.</p>
        <div class="caja mt-6 text-left">
          <p class="text-sm">El servidor está escuchando y los datos se guardan cifrados.</p>
          <a class="boton-principal mt-4 w-full" href="/entrar">Entrar</a>
        </div>
      </div>`, { raiz, base: raiz ? `${raiz}/` : './' });
  }

  return pagina('Instalar', `
    <div class="mb-6 text-center sm:mb-8">
      <div class="text-4xl"><i class="fa-solid fa-gear" aria-hidden="true"></i></div>
      <h1 class="mt-2 text-2xl font-semibold sm:text-3xl">Primera configuración</h1>
      <p class="mt-1 text-sm text-tenue">Se rellena una vez y queda guardado en el servidor.</p>
    </div>

    ${error ? `<div role="alert" class="mb-4 flex gap-2 rounded-caja border border-peligro/40 bg-peligro/10 px-4 py-3 text-sm text-peligro">
      <i class="fa-solid fa-triangle-exclamation pt-0.5" aria-hidden="true"></i><span>${esc(error)}</span></div>` : ''}

    <form method="post" action="/instalar" class="space-y-4" novalidate>
      <section class="caja">
        <h2 class="mb-4 flex items-center gap-2 text-base font-semibold">
          <span class="paso">1</span> Base de datos
        </h2>
        <div class="space-y-4">
          <div>
            <label class="etiqueta" for="mongoUrl">Ruta a MongoDB</label>
            <input class="campo font-mono" id="mongoUrl" name="mongoUrl" required autocomplete="off"
                   spellcheck="false" value="${esc(valores.mongoUrl || 'mongodb://127.0.0.1:27017')}"
                   placeholder="mongodb://usuario:clave@127.0.0.1:27017/remotemongo?authSource=remotemongo">
            <p class="ayuda">Con usuario y base de autenticación si los tiene. Se comprueba antes de guardar.</p>
          </div>
          <div class="sm:max-w-xs">
            <label class="etiqueta" for="mongoDb">Base de datos</label>
            <input class="campo font-mono" id="mongoDb" name="mongoDb" value="${esc(valores.mongoDb || 'remotemongo')}">
          </div>
        </div>
      </section>

      <section class="caja">
        <h2 class="mb-4 flex items-center gap-2 text-base font-semibold">
          <span class="paso">2</span> Servidor
        </h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="etiqueta" for="dominio">Dominio público</label>
            <div class="flex">
              <span class="flex items-center rounded-l-lg border border-r-0 border-borde bg-superficie-2 px-3 text-sm text-tenue">@</span>
              <input class="campo rounded-l-none font-mono" id="dominio" name="dominio" required
                     value="${esc(valores.dominio || '')}" placeholder="remotemongo.eines.net">
            </div>
            <p class="ayuda">Lo que va detrás de la <span class="mono">@</span> de cada usuario.</p>
          </div>
          <div>
            <label class="etiqueta" for="rutaBase">Ruta de instalación</label>
            <div class="flex">
              <span class="flex items-center rounded-l-lg border border-r-0 border-borde bg-superficie-2 px-3 text-sm text-tenue">/</span>
              <input class="campo rounded-l-none font-mono" id="rutaBase" name="rutaBase"
                     value="${esc((valores.rutaBase || '').replace(/^\//, ''))}" placeholder="remotemongo">
            </div>
            <p class="ayuda">En blanco, la raíz del dominio. Si la publicas en
              <span class="mono">/remotemongo/</span>, escribe <span class="mono">remotemongo</span>.</p>
          </div>
          <div class="sm:col-span-2">
            <label class="flex items-center gap-3 text-sm">
              <input type="checkbox" name="https" id="https" ${valores.https === false ? '' : 'checked'}
                     class="size-4 rounded border-borde accent-[var(--tono-acento)]">
              <span>La dirección pública es https (hay un proxy con TLS delante)</span>
            </label>
            <p class="ayuda">El servidor habla <strong>http por dentro</strong>: apunta el proxy a
              <span class="mono">http://servidor:8790</span> y que mande
              <span class="mono">X-Forwarded-Proto: https</span>. Si no hay proxy con TLS, déjalo sin
              marcar: las passkeys necesitan https (o <span class="mono">localhost</span>).</p>
          </div>
        </div>
      </section>

      <section class="caja">
        <h2 class="mb-4 flex items-center gap-2 text-base font-semibold">
          <span class="paso">3</span> Cuenta de administración
        </h2>
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="sm:col-span-2">
            <label class="etiqueta" for="admin">Usuario</label>
            <input class="campo font-mono sm:max-w-xs" id="admin" name="admin" required
                   pattern="[a-z0-9][a-z0-9._-]{1,31}" autocomplete="username"
                   value="${esc(valores.admin || '')}" placeholder="herme">
          </div>
          <div>
            <label class="etiqueta" for="clave">Contraseña</label>
            <input class="campo" id="clave" type="password" name="clave" required minlength="8"
                   autocomplete="new-password">
            <p class="ayuda">Mínimo 8 caracteres.</p>
          </div>
          <div>
            <label class="etiqueta" for="clave2">Repite la contraseña</label>
            <input class="campo" id="clave2" type="password" name="clave2" required minlength="8"
                   autocomplete="new-password">
          </div>
        </div>
      </section>

      <div class="flex justify-end pt-2">
        <button class="boton-principal w-full sm:w-auto sm:px-8">Instalar</button>
      </div>
    </form>`, { raiz });
}

/* ------------------------------------------------------------------ entrada */
export function entrar({ error = '', abierto = true, aviso = '', raiz = '', volver = '' } = {}) {
  return pagina('Entrar', `
    <div class="mx-auto max-w-sm">
      <h1 class="mb-4 text-2xl font-semibold">Entrar</h1>
      <div class="caja">
        ${aviso ? `<div class="mb-3 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(aviso)}</div>` : ''}
        ${error ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}
        ${BOTON_PASSKEY}
        <p class="mb-3 mt-5 border-t border-borde pt-4 text-center text-xs text-tenue">o con usuario y contraseña</p>
        <form method="post" action="/entrar" class="space-y-4">
          ${volver ? `<input type="hidden" name="volver" value="${esc(volver)}">` : ''}
          <div>
            <label class="etiqueta" for="usuario">Usuario</label>
            <input class="campo font-mono" id="usuario" name="usuario" required autocomplete="username">
          </div>
          <div>
            <label class="etiqueta" for="clave">Contraseña</label>
            <input class="campo" id="clave" type="password" name="clave" required autocomplete="current-password">
          </div>
          <button class="boton-principal w-full">Entrar</button>
        </form>
        <p class="mt-4 text-sm text-tenue">¿No recuerdas la contraseña?
          <a class="boton-enlace text-acento" href="/recordar">Pista de recordatorio</a></p>
        ${abierto ? `<p class="mt-2 text-sm text-tenue">¿No tienes cuenta? <a class="boton-enlace text-acento" href="/alta${volver ? '?volver=' + encodeURIComponent(volver) : ''}">Crear una</a></p>` : ''}
      </div>
    </div>
    ${SCRIPT_PASSKEY}`, { raiz });
}

export function alta({ abierto = true, error = '', creada = null, raiz = '', volver = '' } = {}) {
  if (creada) {
    return pagina('Cuenta creada', `
      <div class="mx-auto max-w-lg">
        <div class="mb-4 text-center">
          <div class="text-4xl text-exito"><i class="fa-solid fa-circle-check" aria-hidden="true"></i></div>
          <h1 class="mt-2 text-2xl font-semibold">Cuenta creada</h1>
          <p class="mt-1 text-sm text-tenue">Estos son tus datos. La dirección es lo que se pone en las apps.</p>
        </div>
        <div class="caja">
          <p class="etiqueta">Dirección</p>
          <div class="dato mb-4">${esc(creada.direccion)}</div>
          <p class="etiqueta">Endpoint</p>
          ${volver ? `<a class="boton-principal w-full" href="${esc(volver)}">Volver a la aplicación</a>` : ''}
          <a class="boton-${volver ? 'suave' : 'principal'} w-full" href="/panel">Ir a mi panel</a>
        </div>
      </div>`, { raiz });
  }
  if (!abierto) {
    return pagina('Registro cerrado', `
      <div class="mx-auto max-w-md text-center">
        <h1 class="text-2xl font-semibold">Registro cerrado</h1>
        <p class="mt-1 text-sm text-tenue">Este servidor no acepta cuentas nuevas ahora mismo.</p>
        <div class="caja mt-6">
          <a class="boton-suave w-full" href="/entrar">Entrar</a>
        </div>
      </div>`, { raiz });
  }
  return pagina('Crear cuenta', `
    <div class="mx-auto max-w-sm">
      <h1 class="mb-4 text-2xl font-semibold">Crear cuenta</h1>
      ${error ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

      <div class="caja">
        <h2 class="font-semibold">Crear cuenta con passkey</h2>
        <p class="mt-1 text-sm text-tenue">Con la huella o la cara del dispositivo, sin contraseña. Te daré un enlace
          de recuperación: guárdalo, es la única forma de entrar si pierdes el aparato.</p>
        <form id="form-passkey" class="mt-3 space-y-3">
          ${volver ? `<input type="hidden" id="volver-alta" value="${esc(volver)}">` : ''}
          <div>
            <label class="etiqueta" for="usuario-passkey">Usuario</label>
            <input class="campo font-mono" id="usuario-passkey" name="usuario" required
                   pattern="[a-z0-9][a-z0-9._-]{1,31}" placeholder="herme" autocomplete="username">
            <p class="ayuda">El mismo nombre de siempre; no hace falta contraseña.</p>
          </div>
          <button class="boton-principal w-full" id="boton-passkey"><i class="fa-solid fa-key" aria-hidden="true"></i> Crear cuenta con passkey</button>
          <p id="aviso-alta-passkey" class="text-sm text-peligro"></p>
        </form>
        <script src="alta-passkey.js" defer></script>
      </div>

      <div class="caja mt-4">
        <h2 class="font-semibold">Crear cuenta con contraseña</h2>
        <form method="post" action="/alta" class="mt-3 space-y-4">
          ${volver ? `<input type="hidden" name="volver" value="${esc(volver)}">` : ''}
          <div>
            <label class="etiqueta" for="usuario">Usuario</label>
            <input class="campo font-mono" id="usuario" name="usuario" required
                   pattern="[a-z0-9][a-z0-9._-]{1,31}" placeholder="herme" autocomplete="username">
            <p class="ayuda">Minúsculas, números, punto, guion y guion bajo.</p>
          </div>
          <div>
            <label class="etiqueta" for="clave">Contraseña</label>
            <input class="campo" id="clave" type="password" name="clave" required minlength="8"
                   autocomplete="new-password">
            <p class="ayuda">Mínimo 8 caracteres.</p>
          </div>
          <button class="boton-principal w-full">Crear cuenta</button>
        </form>
      </div>

      <p class="mt-4 text-center text-sm text-tenue">¿Ya la tienes? <a class="boton-enlace text-acento" href="/entrar${volver ? '?volver=' + encodeURIComponent(volver) : ''}">Entrar</a></p>
    </div>`, { raiz });
}

/** Después de crear la cuenta con passkey: el enlace que sirve para poner contraseña. */
export function altaConPasskey({ usuario = '', enlace = '', mostrado = '', dominio = '', raiz = '', volver = '' } = {}) {
  const urlCompleta = String(mostrado || enlace);
  const urlJson = JSON.stringify(urlCompleta).replace(/</g, '\\u003c');
  return pagina('Cuenta creada', `
    <div class="mx-auto max-w-lg">
      <div class="mb-4 text-center">
        <div class="text-4xl"><i class="fa-solid fa-key" aria-hidden="true"></i></div>
        <h1 class="mt-2 text-2xl font-semibold">Cuenta creada con passkey</h1>
        <p class="mt-1 text-sm text-tenue">Entras con tu huella o tu cara, sin contraseña.</p>
      </div>

      <div class="caja">
        <p class="etiqueta">Dirección</p>
        <div class="dato mb-4">${esc(usuario)}${dominio ? `@${esc(dominio)}` : ''}</div>

        <div class="rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm">
          <p class="font-semibold">Guarda este enlace ahora</p>
          <p class="mt-1 text-xs">Es la única forma de entrar si pierdes el dispositivo. Te deja poner
            una contraseña cuando quieras, y solo funciona una vez.</p>
        </div>

        <p class="etiqueta mt-4">Enlace de recuperación</p>
        <div class="dato mb-2 break-all text-xs" id="enlace-recuperacion">${esc(urlCompleta)}</div>
        <div class="mb-4 flex flex-wrap items-center gap-2">
          <button type="button" id="copiar-recuperacion" class="boton-suave px-3 py-1 text-xs"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar enlace</button>
          <button type="button" id="compartir-recuperacion" class="boton-suave px-3 py-1 text-xs"><i class="fa-solid fa-share-nodes" aria-hidden="true"></i> Compartir</button>
          <span id="aviso-recuperacion" class="text-xs text-exito" role="status"></span>
        </div>
        ${volver ? `<a class="boton-principal mb-3 block w-full px-3 py-2 text-center text-sm" href="${esc(volver)}">
          Volver a otorgar permisos a la app</a>` : ''}
        <div class="flex flex-wrap gap-2">
          <a class="boton-suave px-3 py-1 text-xs" href="${esc(enlace)}">Abrirlo ahora</a>
          <a class="boton-principal px-3 py-1 text-xs" href="panel">Ir a mi panel</a>
        </div>
      </div>
    </div>
    <script>
      (function () {
        var texto = ${urlJson};
        var aviso = document.getElementById('aviso-recuperacion');
        function decir(t) { aviso.textContent = t; setTimeout(function () { aviso.textContent = ''; }, 2500); }
        async function copiar() {
          try {
            await navigator.clipboard.writeText(texto);
            return true;
          } catch (e) {
            try {
              var a = document.createElement('textarea');
              a.value = texto; a.style.position = 'fixed'; a.style.opacity = '0';
              document.body.appendChild(a); a.select();
              var ok = document.execCommand('copy');
              a.remove();
              return ok;
            } catch (err) { return false; }
          }
        }
        document.getElementById('copiar-recuperacion').addEventListener('click', async function () {
          decir((await copiar()) ? 'Enlace copiado.' : 'No se pudo copiar: cópialo a mano.');
        });
        document.getElementById('compartir-recuperacion').addEventListener('click', async function () {
          if (navigator.share) {
            try { await navigator.share({ title: 'Enlace de recuperación de RemoteMongo', text: texto }); } catch (e) { /* cancelado */ }
          } else if (await copiar()) {
            decir('No hay «Compartir» aquí: enlace copiado al portapapeles.');
          } else {
            decir('No se pudo compartir ni copiar: cópialo a mano.');
          }
        });
      })();
    </script>`, { raiz });
}

/* ---------------------------------------------------------- recuperación */
export function recuperar({ token = '', error = '', raiz = '' } = {}) {
  return pagina('Nueva contraseña', `
    <div class="mx-auto max-w-sm">
      <h1 class="mb-4 text-2xl font-semibold">Nueva contraseña</h1>
      <div class="caja">
        <p class="mb-4 text-sm text-tenue">Escribe la contraseña que quieras usar. El enlace sirve una sola vez.</p>
        ${error ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}
        <form method="post" action="/recuperar" class="space-y-4">
          <input type="hidden" name="t" value="${esc(token)}">
          <div>
            <label class="etiqueta" for="clave">Contraseña nueva</label>
            <input class="campo" id="clave" type="password" name="clave" required minlength="8"
                   autocomplete="new-password">
            <p class="ayuda">Mínimo 8 caracteres.</p>
          </div>
          <div>
            <label class="etiqueta" for="clave2">Repite la contraseña</label>
            <input class="campo" id="clave2" type="password" name="clave2" required minlength="8"
                   autocomplete="new-password">
          </div>
          <button class="boton-principal w-full">Guardar contraseña</button>
        </form>
      </div>
    </div>`, { raiz });
}

/* ------------------------------------------------- paneles (Vue 3, sin build) */

/** Vue 3 desde CDN; si no hay red, cae al fichero que sirve el propio servidor. */
/** Vue se sirve desde el propio servidor: nada de terceros y funciona sin internet. */
let versionCss = '';
/** El servidor nos dice su versión para pedir el CSS sin caché vieja. */
export function ponerVersionCss(v) { versionCss = v ? String(v) : ''; }
/** La versión del servidor, para el pie de página. */
export const versionDeLaApp = () => versionCss;
const sufijoCss = () => (versionCss ? `?v=${encodeURIComponent(versionCss)}` : '');
const VUE = '<script src="vue.global.prod.js"></script>';

/** Lo que comparten las dos plantillas: tamaño legible y fecha corta. */
const AYUDAS = `
const kb = (bytes) => {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' kB';
  return (b / 1024 / 1024).toFixed(2) + ' MB';
};
const fecha = (s) => String(s || '').slice(0, 10);
`;

/** Panel: las carpetas primero; dentro, sus almacenes y (secundario) las apps que las usan. */
export function panelUsuario({ rol = 'usuario', raiz = '', usuario = '' } = {}) {
  return pagina('Mi panel', `
    ${VUE}
    <div id="app">
      <p v-if="!listo" class="text-sm text-tenue">Cargando…</p>
      <template v-else>
        <div class="mb-6 flex flex-wrap items-start justify-between gap-6">
          <div>
            <h1 class="text-2xl font-semibold">Hola, {{ usuario }}</h1>
            <p class="mt-1 text-sm text-tenue">
              {{ carpetas.length }} {{ carpetas.length === 1 ? 'carpeta' : 'carpetas' }} ·
              {{ totalApps }} {{ totalApps === 1 ? 'app' : 'apps' }} ·
              {{ totalDispositivos }} {{ totalDispositivos === 1 ? 'dispositivo' : 'dispositivos' }} ·
              {{ kb(usado) }} de {{ kb(cuota) }} ({{ pct }} %)
            </p>
            <div class="barra mt-2 max-w-sm"><div class="barra-llena" :class="clase" :style="{ width: pct + '%' }"></div></div>
            <div class="mt-4 flex flex-wrap gap-3">
              <a class="boton-suave text-xs" href="panel/exportar"><i class="fa-solid fa-download" aria-hidden="true"></i> Exportar toda la cuenta (JSON)</a>
            </div>

            <details class="mt-3">
              <summary class="cursor-pointer text-xs text-acento">Importar una copia de otro servidor</summary>
              <form id="form-importar" data-url="panel/importar" class="mt-3 space-y-3">
                <div>
                  <label class="etiqueta" for="archivo-importar">Fichero exportado (.json)</label>
                  <input class="campo" id="archivo-importar" type="file" accept="application/json,.json" required>
                  <p class="ayuda">Los almacenes que falten se crean. Las apps y los dispositivos no se
                    copian: cada servidor tiene los suyos.</p>
                </div>
                <div>
                  <label class="etiqueta" for="modo-importar">Si un documento ya existe</label>
                  <select class="campo" id="modo-importar">
                    <option value="fusionar">Dejarlo como está (fusionar)</option>
                    <option value="reemplazar">Sustituirlo por el de la copia</option>
                  </select>
                </div>
                <button class="boton-suave w-full text-xs" id="boton-importar">Importar</button>
                <p id="aviso-importar" class="text-sm text-tenue"></p>
              </form>
            </details>
          </div>
        </div>

        
        <div class="mt-6 flex flex-wrap gap-2" role="tablist">
          <button type="button" role="tab"
                  :class="vista === 'carpeta' ? 'boton-principal text-xs' : 'boton-suave text-xs'"
                  @click="vista = 'carpeta'"><i class="fa-solid fa-folder" aria-hidden="true"></i> Por carpeta</button>
          <button type="button" role="tab"
                  :class="vista === 'app' ? 'boton-principal text-xs' : 'boton-suave text-xs'"
                  @click="vista = 'app'"><i class="fa-solid fa-mobile-screen-button" aria-hidden="true"></i> Por app</button>
        </div>

        <p v-if="vista === 'carpeta'" class="mb-4 mt-4 text-sm text-tenue">Cada tarjeta es una <strong>carpeta</strong>:
          lo que piden las apps al conectar (<span class="mono">carpeta:permiso</span>). Aquí ves dónde está guardada
          y qué puedes hacer con ella.</p>
        <p v-else class="mb-4 mt-4 text-sm text-tenue">Cada tarjeta es una <strong>app</strong>: las carpetas a las
          que tiene permiso (con su permiso) y los almacenes donde tiene datos.</p>

        <template v-if="vista === 'app'">
          <div v-if="!apps.length" class="caja text-center">
            <p class="text-sm text-tenue">Ninguna app conectada todavía.</p>
          </div>
          <section v-for="a in apps" :key="a.app || a.nombre" class="caja mt-6">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <h2 class="text-base font-semibold" :title="a.app">{{ a.nombre }}</h2>
                <div v-if="a.ruta" class="mono mt-1 break-all text-xs text-acento">{{ a.ruta }}</div>
                <p class="mt-1 text-xs text-tenue">
                  {{ a.dispositivos.length }} {{ a.dispositivos.length === 1 ? 'dispositivo' : 'dispositivos' }}
                  · {{ a.documentos }} documentos · {{ kb(a.bytes) }}
                </p>
              </div>
              <a v-if="a.documentos" class="boton-suave text-xs"
                 :href="'panel/app/exportar?app=' + encodeURIComponent(a.carpetas[0].carpeta) + '&modulos=' + encodeURIComponent(a.carpetas.map((c) => c.carpeta).join(','))">
                <i class="fa-solid fa-download" aria-hidden="true"></i> Descargar esta app</a>
            </div>

            <h3 class="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-tenue">Carpetas a las que accede</h3>
            <div class="flex flex-wrap gap-2">
              <a v-for="c in a.carpetas" :key="c.carpeta" class="pastilla mono"
                 :href="'#carpeta-' + c.carpeta">{{ c.carpeta }}:<span class="font-semibold">{{ c.permiso }}</span></a>
            </div>

            <h3 class="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-tenue">Almacenes que usa</h3>
            <ul class="space-y-2">
              <li v-for="al in a.almacenes" :key="al.direccion"
                  class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-borde px-3 py-2">
                <div class="min-w-0">
                  <div class="mono break-all text-sm">{{ al.direccion }}</div>
                  <div class="mt-1 text-xs text-tenue">{{ al.documentos }} documentos · {{ kb(al.bytes) }}</div>
                </div>
                <a v-if="al.documentos" class="boton-suave px-3 py-1 text-xs"
                   :href="'panel/app/exportar?app=' + encodeURIComponent(a.carpetas[0].carpeta) + '&modulos=' + encodeURIComponent(a.carpetas.map((c) => c.carpeta).join(',')) + '&espacio=' + encodeURIComponent(al.espacio)">
                  <i class="fa-solid fa-download" aria-hidden="true"></i> Descargar</a>
              </li>
            </ul>

            <details class="mt-4">
              <summary class="cursor-pointer text-sm text-tenue">Dispositivos ({{ a.dispositivos.length }})</summary>
              <ul class="mt-2 space-y-2">
                <li v-for="d in a.dispositivos" :key="d.id"
                    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-borde px-3 py-2">
                  <div class="min-w-0">
                    <div class="text-sm">{{ d.dispositivo || 'dispositivo sin nombre' }}</div>
                    <div class="mt-1 break-all text-xs text-tenue">
                      <span class="mono">{{ d.scope }}</span> · desde el {{ fecha(d.creado) }}
                      · almacén <span class="mono">{{ d.etiqueta }}</span>
                    </div>
                  </div>
                  <button type="button" class="boton-peligro px-3 py-1 text-xs"
                          @click="desconectar([d.id], (d.dispositivo || 'este dispositivo'), a.nombre, $event.target)">
                    Desconectar</button>
                </li>
              </ul>
            </details>
          </section>
        </template>

        <div v-if="!carpetas.length" class="caja text-center">
          <p class="text-sm text-tenue">Todavía no hay ninguna carpeta. Conecta una app con tu dirección
            <span class="mono">{{ usuario }}@{{ dominio }}</span> y aquí aparecerá lo que pida.</p>
        </div>

        <section v-for="c in carpetas" v-if="vista === 'carpeta'" :key="c.carpeta" class="caja mt-6" :id="'carpeta-' + c.carpeta">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 class="flex flex-wrap items-center gap-3 text-base font-semibold">
                <span class="mono text-lg">{{ c.carpeta }}</span>
                <span v-for="p in c.permisos" :key="p" class="pastilla mono">:{{ p }}</span>
                <span v-if="c.apps.length > 1" class="pastilla pastilla-mal"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> compartida</span>
              </h2>
              <p v-if="c.apps.length > 1" class="mt-2 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-xs text-peligro">
                Esta carpeta la piden <strong>{{ c.apps.length }} apps</strong>
                (<span v-for="(a, i) in c.apps" :key="a.app">{{ a.nombre }}<template v-if="i < c.apps.length - 1">, </template></span>).
                remoteStorage no guarda qué formato espera cada una: si no coinciden, se pisan los datos.
                Para separarlas, conecta una de ellas a un almacén propio.
              </p>
              <p class="mt-1 text-xs text-tenue">
                {{ c.documentos }} documentos · {{ kb(c.bytes) }} ·
                en {{ c.almacenes.length }} {{ c.almacenes.length === 1 ? 'almacén' : 'almacenes' }}
                <template v-if="c.ultimo"> · desde el {{ fecha(c.ultimo) }}</template>
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <a v-if="c.documentos" class="boton-suave px-3 py-1 text-xs"
                 :href="'panel/app/exportar?app=' + encodeURIComponent(c.carpeta) + '&modulos=' + encodeURIComponent(c.carpeta)">
                <i class="fa-solid fa-download" aria-hidden="true"></i> Descargar carpeta</a>
              <form method="post" action="panel/carpeta/borrar" class="m-0"
                    :data-confirmar="'Se borrará la carpeta ' + c.carpeta + ', sus documentos y los permisos de las apps que la usan.'">
                <input type="hidden" name="carpeta" :value="c.carpeta">
                <button class="boton-peligro px-3 py-1 text-xs">Borrar en todos</button>
              </form>
            </div>
          </div>

          <h3 class="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-tenue">Dónde está guardada</h3>
          <ul class="space-y-2">
            <li v-for="al in c.almacenes" :key="al.direccion"
                class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-borde px-3 py-3">
              <div class="min-w-[220px]">
                <div class="mono text-sm">{{ al.direccion }}</div>
                <div class="mt-1 text-xs text-tenue">{{ al.documentos }} documentos · {{ kb(al.bytes) }}</div>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <a v-if="al.documentos" class="boton-suave px-3 py-1 text-xs"
                   :href="'panel/datos?folder=' + encodeURIComponent(c.carpeta) + '&espacio=' + encodeURIComponent(al.espacio)">
                  Ver datos / editar</a>
                <a v-if="al.documentos" class="boton-suave px-3 py-1 text-xs"
                   :href="'panel/app/exportar?app=' + encodeURIComponent(c.carpeta) + '&modulos=' + encodeURIComponent(c.carpeta) + '&espacio=' + encodeURIComponent(al.espacio)">
                  <i class="fa-solid fa-download" aria-hidden="true"></i> Descargar este almacén</a>
                <form v-if="al.documentos" method="post" action="panel/carpeta/borrar" class="m-0"
                      :data-confirmar="'Se borrará la carpeta ' + c.carpeta + ' solo en el almacén ' + al.etiqueta + '. El resto de almacenes no se toca.'">
                  <input type="hidden" name="carpeta" :value="c.carpeta">
                  <input type="hidden" name="espacio" :value="al.espacio">
                  <button class="boton-peligro px-3 py-1 text-xs">Borrar aquí</button>
                </form>
                <span v-if="!al.documentos" class="text-xs text-tenue">vacío</span>
              </div>
            </li>
          </ul>

          <details v-if="c.almacenes.length > 1" class="mt-4 rounded-lg border border-borde px-3 py-2">
            <summary class="cursor-pointer text-sm text-acento">⇄ Pasar los datos de esta carpeta a otro almacén</summary>
            <p class="mt-2 text-xs text-tenue">Para cuando te equivocaste de almacén: elige de dónde a dónde y qué
              hacer con lo que ya exista en el destino.</p>
            <form method="post" action="panel/app/mover" class="mt-3 space-y-3"
                  data-confirmar="Se tocarán los datos de esta carpeta en dos almacenes.">
              <input type="hidden" name="app" :value="c.carpeta">
              <div class="grid gap-3 sm:grid-cols-2">
                <div>
                  <label class="etiqueta" :for="'origen-' + c.carpeta">Desde</label>
                  <select class="campo" :id="'origen-' + c.carpeta" name="origen">
                    <option v-for="al in c.almacenes.filter((x) => x.documentos)" :key="al.espacio" :value="al.espacio">
                      {{ al.etiqueta }} ({{ al.documentos }})</option>
                  </select>
                </div>
                <div>
                  <label class="etiqueta" :for="'destino-' + c.carpeta">Hacia</label>
                  <select class="campo" :id="'destino-' + c.carpeta" name="destino">
                    <option v-for="al in almacenes" :key="al.espacio" :value="al.espacio">
                      {{ al.etiqueta }} ({{ al.documentos }})</option>
                  </select>
                </div>
              </div>
              <div class="max-w-xl">
                <label class="etiqueta" :for="'modo-' + c.carpeta">Qué hacer</label>
                <select class="campo" :id="'modo-' + c.carpeta" name="modo">
                  <option value="fusionar">Fusionar: lo del destino manda, las listas se unen (recomendado)</option>
                  <option value="reemplazar">Reemplazar: el destino se queda con lo del origen</option>
                  <option value="copiar">Copiar: el origen se queda como está</option>
                  <option value="mover">Mover: el origen se vacía</option>
                </select>
              </div>
              <button class="boton-principal">Trasvasar</button>
            </form>
          </details>

          <details class="mt-4" :open="false">
            <summary class="cursor-pointer text-sm text-tenue">
              Qué apps usan esta carpeta ({{ c.apps.length }}) y con qué dispositivos</summary>
            <div v-if="!c.apps.length" class="mt-3 text-sm text-tenue">
              Hay datos en esta carpeta, pero ninguna app con permiso vivo ahora mismo.</div>
            <div v-for="a in c.apps" :key="a.app + a.nombre" class="mt-4 border-t border-borde pt-3">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="text-sm font-medium" :title="a.app">{{ a.nombre }}</div>
                  <div v-if="a.ruta" class="mono mt-0.5 break-all text-xs text-acento">{{ a.ruta }}</div>
                  <div class="mt-1 text-xs text-tenue">
                    {{ a.dispositivos.length }} {{ a.dispositivos.length === 1 ? 'dispositivo' : 'dispositivos' }}
                    · desde el {{ fecha(a.creado) }}
                  </div>
                </div>
              </div>
              <ul class="mt-3 space-y-2">
                <li v-for="d in a.dispositivos" :key="d.id"
                    class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-borde px-3 py-2">
                  <div class="min-w-[200px]">
                    <div class="text-sm">{{ d.dispositivo || 'dispositivo sin nombre' }}</div>
                    <div class="mt-1 text-xs text-tenue">
                      <span class="mono">{{ d.scope }}</span> · desde el {{ fecha(d.creado) }}
                      · almacén <span class="mono">{{ d.etiqueta }}</span>
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-3">
                    <button type="button" class="boton-suave px-3 py-1 text-xs"
                            @click="renombrar(d)">Renombrar</button>
                    <button type="button" class="boton-peligro px-3 py-1 text-xs"
                            @click="desconectar([d.id], (d.dispositivo || 'este dispositivo'), a.nombre, $event.target)">
                      Desconectar</button>
                  </div>
                </li>
              </ul>
              <button v-if="a.dispositivos.length > 1" type="button"
                      class="boton-enlace mt-3 text-xs text-peligro"
                      @click="desconectar(a.dispositivos.map((d) => d.id), a.nombre + ' en todos sus dispositivos', $event.target)">
                Desconectar todas las de esta app</button>
            </div>
          </details>
        </section>
      </template>
    </div>
    <script>
    ${AYUDAS}
    Vue.createApp({
      data: () => ({ listo: false, usuario: '', rol: 'usuario', dominio: '',
        vista: 'carpeta', carpetas: [], apps: [], almacenes: [], usado: 0, cuota: 0, copiado: {} }),
      computed: {
        pct() { return this.cuota > 0 ? Math.min(100, Math.round((this.usado / this.cuota) * 100)) : 0; },
        clase() { return this.pct >= 100 ? 'llena' : this.pct >= 90 ? 'apurado' : ''; },
        totalApps() { return this.carpetas.reduce((n, c) => n + c.apps.length, 0); },
        totalDispositivos() {
          return this.carpetas.reduce((n, c) => n + c.apps.reduce((m, a) => m + a.dispositivos.length, 0), 0);
        },
      },
      methods: {
        kb,
        fecha,
        async renombrar(c) {
          const nuevo = prompt('Nombre para este dispositivo', c.dispositivo || '');
          if (nuevo === null) return;
          const cuerpo = new URLSearchParams();
          cuerpo.set('id', c.id);
          cuerpo.set('nombre', nuevo);
          const r = await fetch('panel/renombrar', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: cuerpo,
          });
          if (r.ok || r.redirected) location.reload();
          else alert('No se pudo renombrar.');
        },
        async desconectar(ids, quien = 'la app', boton = null) {
          let listo = false;
          window.confirmarEnDosPasos(boton, 'Pulsa otra vez: desconectar ' + quien, () => { listo = true; });
          if (!listo) return;
          const cuerpo = new URLSearchParams();
          cuerpo.set('ids', (ids || []).join(','));
          const r = await fetch('panel/revocar', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: cuerpo,
          });
          if (r.ok || r.redirected) location.reload();
          else alert('No se pudo desconectar. Prueba a recargar la página.');
        },
        async copiar(texto, clave) {
          try {
            await navigator.clipboard.writeText(texto);
          } catch (e) {
            const campo = document.createElement('textarea');
            campo.value = texto; campo.style.position = 'fixed'; campo.style.opacity = '0';
            document.body.appendChild(campo); campo.select();
            try { document.execCommand('copy'); } catch (e2) { /* nada */ }
            campo.remove();
          }
          this.copiado = { ...this.copiado, [clave]: true };
          setTimeout(() => { this.copiado = { ...this.copiado, [clave]: false }; }, 1800);
        },
      },
      async mounted() {
        const pedida = new URLSearchParams(location.search).get('vista');
        if (pedida === 'app' || pedida === 'carpeta') this.vista = pedida;
        try {
          const r = await fetch('api/panel', { credentials: 'same-origin' });
          if (r.ok) Object.assign(this, await r.json());
        } finally { this.listo = true; }
      },
    }).mount('#app');
  </script>
  <script src="importar.js${sufijoCss()}" defer></script>`,
  { raiz, lateral: { activo: 'perfil', usuario, rol } });
}

/** Administración: solo metadatos. Datos de api/admin; acciones por formulario. */
/* ------------------------------------------------------- copias de seguridad */
export function copiasAdmin({ copias = [], aviso = '', raiz = '', usuario = '', rol = 'admin' } = {}) {
  const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
  return pagina('Copias de seguridad', `
    <div class="mx-auto max-w-2xl">
      <h1 class="text-2xl font-semibold">Copias de seguridad</h1>
      <p class="mt-1 text-sm text-tenue">Copia completa de la base y de la clave de cifrado. Se hace una
        automáticamente cada 7 días (<span class="mono">RM_COPIAS_DIAS</span>) y se conservan las 10 últimas en
        <span class="mono">state/copias</span>. Descárgala también fuera del servidor: si se pierde el volumen y
        no hay copia, no se puede descifrar nada.</p>
      ${aviso ? `<div class="mt-3 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(aviso)}</div>` : ''}
      <form method="post" action="admin/copias/crear" class="mt-4">
        <button class="boton-principal"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Hacer copia ahora</button>
      </form>
      <h2 class="mt-6 text-lg font-semibold">Copias en el servidor</h2>
      ${copias.length ? `<ul class="mt-2 space-y-2">${copias.map((c) => `<li class="caja flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="mono break-all text-sm">${esc(c.nombre)}</div>
          <div class="text-xs text-tenue">${esc(String(c.fecha).slice(0, 16).replace('T', ' '))} · ${kb(c.tamano)}</div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <a class="boton-suave px-3 py-1 text-xs" href="admin/copias/descargar?f=${encodeURIComponent(c.nombre)}"><i class="fa-solid fa-download" aria-hidden="true"></i> Descargar</a>
          <button type="button" class="boton-suave px-3 py-1 text-xs text-peligro" data-restaurar="${esc(c.nombre)}"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Restaurar</button>
        </div>
      </li>`).join('')}</ul>` : '<p class="caja mt-2 text-sm text-tenue">Todavía no hay copias.</p>'}
      <h2 class="mt-6 text-lg font-semibold">Restaurar desde un fichero</h2>
      <div class="caja mt-2 space-y-3">
        <input type="file" id="fichero-copia" accept=".json,application/json" class="block w-full text-sm">
        <button type="button" id="restaurar-fichero" class="boton-suave"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Subir y restaurar</button>
        <p class="text-xs text-tenue">Restaurar sustituye <strong>todo</strong> lo que hay ahora (cuentas, documentos,
          grupos, conexiones). Si la copia trae otra clave de cifrado, el servidor se reinicia solo.</p>
      </div>
      <script>
        (function () {
          function restaurar(cuerpo, boton) {
            let listo = false;
            window.confirmarEnDosPasos(boton, 'Pulsa otra vez: restaurar (se sustituye todo)', () => { listo = true; });
            if (!listo) return;
            (async function () {
            const textoInicial = boton ? boton.textContent : '';
            if (boton) { boton.disabled = true; boton.textContent = 'Restaurando…'; }
            try {
              const r = await fetch('admin/copias/restaurar', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
              });
              const j = await r.json().catch(() => ({}));
              if (!r.ok) throw new Error(j.error || 'no se pudo restaurar');
              alert('Copia restaurada.' + (j.clave ? ' La clave ha cambiado: el servidor se está reiniciando.' : ''));
              location.reload();
            } catch (e) {
              alert('Error: ' + e.message);
              if (boton) { boton.disabled = false; boton.textContent = textoInicial; }
            }
            })();
          }
          document.querySelectorAll('[data-restaurar]').forEach((b) => {
            b.addEventListener('click', () => restaurar({ nombre: b.dataset.restaurar }, b));
          });
          const botonF = document.getElementById('restaurar-fichero');
          if (botonF) botonF.addEventListener('click', async () => {
            const f = document.getElementById('fichero-copia').files[0];
            if (!f) { alert('Elige un fichero de copia.'); return; }
            try {
              await restaurar(JSON.parse(await f.text()), botonF);
            } catch (e) {
              alert('Ese fichero no es una copia válida: ' + e.message);
            }
          });
        })();
      </script>
    </div>`, { raiz, lateral: { activo: 'admin-copias', usuario, rol } });
}

export function panelAdmin({ error = '', raiz = '', usuario = '', rol = 'admin' } = {}) {
  return pagina('Administración', `
    ${VUE}
    <div id="app">
      <p v-if="!listo" class="text-sm text-tenue">Cargando…</p>
      <template v-else>
        <div class="mb-5">
          <h1 class="text-2xl font-semibold">Administración</h1>
          <p class="mt-1 text-sm text-tenue">Esto es solo <strong>metadatos</strong>: apps conectadas y espacio
            ocupado. El contenido de las cuentas no se puede leer desde aquí.</p>
        </div>

        <div v-if="error" class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">
          {{ error }}</div>

        <section class="space-y-4">
          <p v-if="!usuarios.length" class="caja text-tenue">Sin cuentas.</p>

          <article v-for="u in usuarios" :key="u.usuario" class="caja">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <h2 class="flex flex-wrap items-center gap-2 font-semibold">
                  <span class="mono break-all">{{ u.usuario }}</span>
                  <span v-if="u.rol === 'admin'" class="pastilla">admin</span>
                  <span class="pastilla" :class="u.activo === false ? 'pastilla-mal' : 'pastilla-bien'">
                    {{ u.activo === false ? 'desactivada' : 'activa' }}</span>
                </h2>
                <p class="mt-1 text-xs text-tenue">
                  {{ u.apps.length }} {{ u.apps.length === 1 ? 'app' : 'apps' }} ·
                  {{ kb(u.totalBytes) }} de {{ kb(u.cuota) }}
                  ({{ u.cuotaPropia ? 'cuota propia' : 'cuota del servidor' }})
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <a class="boton-suave px-3 py-1 text-xs"
                   :href="'admin/exportar?usuario=' + encodeURIComponent(u.usuario)"><i class="fa-solid fa-download" aria-hidden="true"></i> Exportar</a>
                <a class="boton-suave px-3 py-1 text-xs"
                   :href="'panel/registro?direccion=' + encodeURIComponent(u.usuario)">Registro</a>
              <form method="post" action="admin/estado" class="m-0">
                <input type="hidden" name="usuario" :value="u.usuario">
                <input type="hidden" name="activo" :value="u.activo === false ? '1' : '0'">
                <button class="boton-suave px-3 py-1 text-xs">
                  {{ u.activo === false ? 'Activar' : 'Desactivar' }}</button>
              </form>
              <button type="button" class="boton-peligro px-3 py-1 text-xs"
                      @click="borrarUsuario(u.usuario, $event.target)">Borrar cuenta</button>
              </div>
            </div>

            <div class="mt-4">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">Almacenes</h3>
              <div class="flex flex-wrap gap-2">
                <span v-for="e in u.espacios" :key="e.espacio" class="pastilla mono max-w-full break-all">
                  {{ e.espacio || '(por defecto)' }} · {{ kb(e.usado) }} · {{ e.apps }} app(s)</span>
                <span v-if="!u.espacios.length" class="text-xs text-tenue">Ninguno.</span>
              </div>
            </div>

            <div class="mt-4">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">
                Apps y permisos ({{ u.apps.length }})</h3>
              <ul v-if="u.apps.length" class="pila">
                <li v-for="a in u.apps" :key="a.app + a.scope"
                    class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-borde px-3 py-2">
                  <div class="min-w-0">
                    <div class="mono break-all text-xs">{{ a.app }}</div>
                    <div class="mt-1 text-xs text-tenue">
                      <span class="mono">{{ a.scope }}</span>
                      <template v-if="a.n > 1"> · {{ a.n }} conexiones</template>
                    </div>
                  </div>
                  <button type="button" class="boton-peligro px-3 py-1 text-xs"
                          @click="desconectarAdmin(a.ids, a.nombre, $event.target)">Desconectar</button>
                </li>
              </ul>
              <p v-else class="text-xs text-tenue">Ninguna app conectada.</p>
            </div>

            <form method="post" action="admin/cuota" class="mt-4 flex flex-wrap items-end gap-3 border-t border-borde pt-4">
              <div class="w-28">
                <label class="etiqueta" :for="'mb-' + u.usuario">Cuota (MB)</label>
                <input class="campo font-mono" :id="'mb-' + u.usuario" name="mb" inputmode="decimal" min="1" step="any"
                       :placeholder="u.cuotaPropia ? 'base' : Math.round(u.cuota / 1048576)"
                       title="Cuota en MB (mínimo 1). Vacío o «base» = la cuota del servidor">
              </div>
              <input type="hidden" name="usuario" :value="u.usuario">
              <button class="boton-suave px-3 py-1 text-xs">Guardar cuota</button>
              <span class="text-xs text-tenue">vacío o «base» = la del servidor</span>
            </form>
          </article>
        </section>

        <section class="caja mt-6">
          <h2 class="font-semibold">Importar una copia</h2>
          <p class="mt-1 text-sm text-tenue">Sube un fichero exportado por otro RemoteMongo y elige en qué
            cuenta entra. Los almacenes que falten se crean solos.</p>
          <form id="form-importar" data-url="admin/importar" class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div class="sm:max-w-[14rem]">
              <label class="etiqueta" for="usuario-importar">Cuenta</label>
              <select class="campo" id="usuario-importar" name="usuario" required>
                <option v-for="u in usuarios" :key="u.usuario" :value="u.usuario">{{ u.usuario }}</option>
              </select>
            </div>
            <div class="sm:max-w-[16rem]">
              <label class="etiqueta" for="archivo-importar">Fichero (.json)</label>
              <input class="campo" id="archivo-importar" type="file" accept="application/json,.json" required>
            </div>
            <div class="sm:max-w-[13rem]">
              <label class="etiqueta" for="modo-importar">Si ya existe</label>
              <select class="campo" id="modo-importar">
                <option value="fusionar">Fusionar</option>
                <option value="reemplazar">Reemplazar</option>
              </select>
            </div>
            <button class="boton-suave px-3 py-1 text-xs" id="boton-importar">Importar</button>
          </form>
          <p id="aviso-importar" class="mt-2 text-sm text-tenue"></p>
        </section>

        <section class="mt-6">
          <h2 class="mb-1 text-lg font-semibold">Almacenes compartidos</h2>
          <p class="mb-3 text-sm text-tenue">Grupos, quién los usa y cuánto ocupan. Igual que en las cuentas,
            aquí solo se ven metadatos.</p>

          <p v-if="!grupos.length" class="caja text-sm text-tenue">Todavía no hay grupos.</p>

          <article v-for="g in grupos" :key="g.nombre" class="caja mb-3">
            <div class="min-w-0">
              <h3 class="flex flex-wrap items-center gap-2 font-semibold">
                <span class="mono break-all">{{ g.nombre }}</span>
                <span class="pastilla">grupo</span>
              </h3>
              <div class="mt-1 flex flex-wrap items-center gap-2">
                <span class="mono break-all text-xs text-tenue">{{ g.direccion }}</span>
                <button type="button" class="boton-suave px-2 py-0.5 text-xs"
                        @click="copiar(g.direccion)"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar</button>
                <span v-if="copiado === g.direccion" class="text-xs text-bien"><i class="fa-solid fa-check" aria-hidden="true"></i> copiada</span>
              </div>
              <p class="mt-1 text-xs text-tenue">creado por
                <span class="mono">{{ g.creador }}</span> · {{ g.miembros.length }} miembros ·
                {{ kb(g.totalBytes) }}</p>
            </div>

            <div class="mt-4 flex flex-wrap gap-2" role="tablist">
              <button type="button" role="tab"
                      class="boton-suave px-3 py-1 text-xs"
                      :class="!g.verApps ? 'boton-activo' : ''"
                      :aria-selected="!g.verApps"
                      @click="g.verApps = false">
                Carpetas ({{ g.almacenes.length }})</button>
              <button type="button" role="tab"
                      class="boton-suave px-3 py-1 text-xs"
                      :class="g.verApps ? 'boton-activo' : ''"
                      :aria-selected="!!g.verApps"
                      @click="g.verApps = true">
                Apps ({{ g.apps.length }})</button>
            </div>

            <template v-if="g.verApps">
              <ul v-if="g.apps.length" class="pila mt-3">
                <li v-for="a in g.apps" :key="a.app + a.scope"
                    class="rounded-lg border border-borde px-3 py-2">
                  <div class="flex flex-wrap items-start justify-between gap-3">
                    <div class="min-w-0">
                      <div class="break-all text-sm font-medium">{{ a.nombre }}</div>
                      <div class="mt-1 text-xs text-tenue">
                        <span class="mono">{{ a.scope }}</span>
                        <template v-if="a.espacio !== undefined">
                          · almacén <span class="mono">{{ a.espacio || '(por defecto)' }}</span>
                        </template>
                      </div>
                      <p class="mt-1 text-xs text-tenue" v-if="a.n > 1">{{ a.n }} conexiones</p>
                    </div>
                    <button type="button" class="boton-peligro px-3 py-1 text-xs"
                            @click="desconectarAdmin(a.ids, a.nombre, $event.target)">Desconectar</button>
                  </div>

                  <ul class="mt-2 space-y-1">
                    <li v-for="d in a.conexiones" :key="d.id"
                        class="flex flex-wrap items-center justify-between gap-2 rounded border border-borde px-2 py-1">
                      <span class="text-xs">
                        <span class="mono">{{ d.dispositivo || 'dispositivo sin nombre' }}</span>
                        <span class="text-tenue"> · {{ cuando(d.creado) }}
                          <template v-if="d.aprobadoPor"> · conectada por <span class="mono">{{ d.aprobadoPor }}</span></template>
                          <template v-else> · sin usuario anotado (autorizada antes de v0.65)</template></span>
                      </span>
                      <button v-if="a.n > 1" type="button" class="boton-suave px-2 py-0.5 text-xs"
                              @click="desconectarAdmin([d.id], d.dispositivo || 'este dispositivo', $event.target)">
                        Quitar</button>
                    </li>
                  </ul>
                </li>
              </ul>
              <p v-else class="mt-3 text-sm text-tenue">Ninguna app conectada a sus almacenes.</p>
            </template>

            <template v-else>
            <div class="mt-4">
              <h4 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">Miembros</h4>
              <div class="flex flex-wrap gap-2">
                <span v-for="m in g.miembros" :key="m" class="pastilla mono max-w-full break-all">
                  {{ m }}<template v-if="m === g.creador"> · creador</template></span>
              </div>
            </div>

            <div class="mt-4">
              <h4 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">
                Almacenes del grupo ({{ g.almacenes.length }})</h4>
              <ul class="pila">
                <li v-for="a in g.almacenes" :key="a.espacio"
                    class="rounded-lg border border-borde px-3 py-2">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="mono break-all text-xs">{{ a.direccion }}</span>
                    <button type="button" class="boton-suave px-2 py-0.5 text-xs"
                            @click="copiar(a.direccion)"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar</button>
                  </div>
                  <p class="mt-1 text-xs text-tenue">
                    {{ a.espacio || '(por defecto)' }} · {{ kb(a.usado) }} · {{ a.apps }} app(s)</p>
                  <p class="mt-1 flex flex-wrap items-center gap-1 text-xs text-tenue">
                    <span>Escriben:</span>
                    <span v-for="w in a.escritura" :key="w" class="pastilla mono">{{ w }}</span>
                    <span v-if="!a.escritura.length">solo el creador</span>
                  </p>
                  <p class="mt-1 text-xs text-tenue">
                    Cuota: {{ kb(a.cuota) }}<template v-if="a.cuotaPropia"> (propia)</template>
                    <template v-else> (la del servidor)</template>
                  </p>
                  <form method="post" action="admin/grupo/cuota"
                        class="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="grupo" :value="g.nombre">
                    <input type="hidden" name="espacio" :value="a.espacio">
                    <div class="w-24">
                      <label class="etiqueta" :for="'mbe-' + g.nombre + '-' + a.espacio">Cuota (MB)</label>
                      <input class="campo font-mono" :id="'mbe-' + g.nombre + '-' + a.espacio"
                             name="mb" inputmode="decimal" min="1" step="any"
                             :placeholder="Math.round(a.cuota / 1048576)"
                             title="Cuota en MB (mínimo 1). Vacío o «base» = la cuota del servidor">
                    </div>
                    <button class="boton-suave px-3 py-1 text-xs">Guardar cuota</button>
                  </form>
                </li>
              </ul>
            </div>
            </template>
          </article>
        </section>

        <section class="caja mt-4">
          <h2 class="font-semibold">Cuota de espacio por defecto</h2>
          <p class="mt-1 text-sm text-tenue">Lo que puede ocupar cada cuenta que no tenga una cuota propia.
            Ahora mismo: <strong>{{ kb(config.cuotaBase) }}</strong>.</p>
          <form method="post" action="admin/cuota-base" class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div class="sm:max-w-[10rem]">
              <label class="etiqueta" for="mb">MB por cuenta</label>
              <input class="campo font-mono" id="mb" name="mb" inputmode="decimal" min="1" step="any"
                     :value="Math.round(config.cuotaBase / 1048576)" required>
            </div>
            <button class="boton-suave">Guardar</button>
          </form>
          <p class="ayuda mt-2">Cambiarla no borra nada: si alguien ya ocupa más, no podrá guardar cosas
            nuevas hasta bajar de su nuevo límite.</p>
        </section>

        <section class="caja mt-4">
          <h2 class="font-semibold">Cifrado en reposo</h2>
          <template v-if="config.cifrado">
            <p class="mt-2"><span class="pastilla pastilla-bien">activo</span>
              <span class="ml-1 text-sm">AES-256-GCM</span></p>
            <p class="mt-2 text-sm text-tenue">Los cuerpos se guardan cifrados en MongoDB con una clave que vive en
              <span class="mono">state/instalacion.json</span>, fuera de la base. Quien tenga un dump o un backup de
              Mongo ve rutas, tamaños y fechas, pero <strong class="text-texto">no el contenido</strong>.</p>
          </template>
          <template v-else>
            <p class="mt-2"><span class="pastilla pastilla-mal">inactivo</span></p>
            <p class="mt-2 text-sm text-tenue">Sin clave los cuerpos se guardan en claro. Define
              <span class="mono">RM_CLAVE_CIFRADO</span> (32 bytes en base64) o instala desde cero.</p>
          </template>
        </section>

        <section class="caja mt-4">
          <h2 class="font-semibold">Registro</h2>
          <p class="mt-1 text-sm text-tenue">Ahora mismo:
            <strong>{{ config.registroAbierto ? 'abierto' : 'cerrado' }}</strong></p>
          <form method="post" action="admin/registro" class="mt-4">
            <input type="hidden" name="abierto" :value="config.registroAbierto ? '0' : '1'">
            <button class="boton-suave">
              {{ config.registroAbierto ? 'Cerrar el registro' : 'Abrir el registro' }}</button>
          </form>
        </section>
      </template>
    </div>
    <script>
    ${AYUDAS}
    Vue.createApp({
      data: () => ({ listo: false, usuarios: [], grupos: [], copiado: '', error: ${JSON.stringify(String(error ?? ''))},
        config: { cuotaBase: 0, cifrado: false, registroAbierto: true } }),
      methods: {
        kb,
        cuando(fecha) {
          if (!fecha) return '';
          try {
            return new Date(fecha).toLocaleString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
          } catch { return ''; }
        },
        async borrarUsuario(nombre, boton = null) {
          let listo = false;
          window.confirmarEnDosPasos(boton, 'Pulsa otra vez: borrar la cuenta ' + nombre + ' y todo lo suyo', () => { listo = true; });
          if (!listo) return;
          const cuerpo = new URLSearchParams();
          cuerpo.set('usuario', nombre);
          cuerpo.set('confirmar', '1');
          const r = await fetch('admin/borrar-usuario', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: cuerpo,
          });
          if (r.ok || r.redirected) location.reload();
          else alert('No se pudo borrar la cuenta.');
        },
        async desconectarAdmin(ids, quien = 'la app', boton = null) {
          let listo = false;
          window.confirmarEnDosPasos(boton, 'Pulsa otra vez: desconectar ' + quien, () => { listo = true; });
          if (!listo) return;
          const cuerpo = new URLSearchParams();
          cuerpo.set('ids', (ids || []).join(','));
          const r = await fetch('admin/revocar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: cuerpo,
          });
          if (r.ok || r.redirected) location.reload();
          else alert('No se pudo desconectar. Prueba a recargar la página.');
        },
        copiar(texto) {
          if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(texto).then(() => this.avisoCopia(texto))
              .catch(() => this.copiarAMano(texto));
            return;
          }
          this.copiarAMano(texto);
        },
        avisoCopia(texto) {
          this.copiado = texto;
          setTimeout(() => { this.copiado = ''; }, 1500);
        },
        copiarAMano(texto) {
          const campo = document.createElement('textarea');
          campo.value = texto;
          campo.style.position = 'fixed';
          campo.style.opacity = '0';
          document.body.appendChild(campo);
          campo.select();
          try { document.execCommand('copy'); this.avisoCopia(texto); } catch { window.prompt('Copia la dirección', texto); }
          campo.remove();
        },
      },
      async mounted() {
        try {
          const r = await fetch('api/admin', { credentials: 'same-origin' });
          if (r.ok) {
            const d = await r.json();
            this.usuarios = d.usuarios || [];
            this.grupos = d.grupos || [];
            this.config = d.config;
          }
        } finally { this.listo = true; }
      },
    }).mount('#app');
    </script>
  <script src="importar.js${sufijoCss()}" defer></script>`,
  { raiz, lateral: { activo: 'admin-cuentas', usuario, rol } });
}

/* ------------------------------------------------------------- permiso OAuth */
export function permiso({ usuario, scope, permisos, app, redirect, estado, reto, metodo, espacio = '', almacenNuevo = false, raiz = '', conSesion = '', otraSesion = '', volver = '', dominio = '', dispositivo = '', esGrupo = '', abierto = true, sinCuenta = false }) {
  const cambiar = volver ? `/salir?volver=${encodeURIComponent(volver)}` : '/salir';
  /* «adela+casa» = cuenta adela, almacén casa: la cabecera y el campo van con la cuenta. */
  const usuarioBase = String(usuario || '').split('+')[0];
  const almacenDe = String(espacio || '') || (String(usuario || '').includes('+') ? String(usuario).split('+')[1] : '');
  return pagina('Permiso', `
    <div class="mx-auto max-w-lg">
      <div class="caja">
        <h1 class="break-words text-xl font-semibold [overflow-wrap:anywhere]">Permiso para ${esc(app)}</h1>
        <p class="mt-1 text-sm text-tenue">La aplicación quiere acceder a tu cuenta
          <strong class="text-texto">${esc(usuarioBase)}</strong>${almacenDe && !esGrupo ? ` · almacén <span class="mono">${esc(almacenDe)}</span>` : ''} en:</p>
        ${almacenDe && !almacenNuevo ? `<div class="mt-3 rounded-lg border border-borde bg-superficie-2 px-3 py-2 text-sm text-tenue">
          El permiso vale <strong class="text-texto">solo para el almacén <span class="mono">${esc(almacenDe)}</span></strong>${esGrupo ? ` del grupo <strong>${esc(esGrupo)}</strong> y las personas que tengan acceso a él` : ' de tu cuenta'}:
          el resto ${esGrupo ? 'del grupo' : 'de tu cuenta'} no se toca.
        </div>` : ''}
        ${almacenNuevo ? `<div class="mt-3 rounded-lg border border-acento/40 bg-acento/10 px-3 py-2 text-sm text-acento">
          El almacén <span class="mono">${esc(espacio)}</span> todavía no existe: si permites, se crea ahora
          y queda vacío, aparte del resto.</div>` : ''}
        ${esGrupo ? `<div class="mt-3 rounded-lg border border-acento/40 bg-acento/10 px-3 py-2 text-sm text-acento">
          Es un almacén compartido del grupo <strong>${esc(esGrupo)}</strong>: cualquiera de sus miembros puede
          conceder el permiso, con el límite de lo que tenga permitido.
        </div>` : ''}
        <ul class="mt-3 space-y-1">
          ${permisos.map((p) => `<li class="mono rounded-lg bg-superficie-2 px-3 py-2 text-sm">${esc(p)}</li>`).join('')}
        </ul>
        <form method="post" action="${sinCuenta ? '/oauth' : `/oauth/${esc(usuario)}`}" class="mt-5 space-y-4">
          <input type="hidden" name="scope" value="${esc(scope)}">
          <input type="hidden" name="redirect" value="${esc(redirect)}">
          <input type="hidden" name="estado" value="${esc(estado)}">
          <input type="hidden" name="reto" value="${esc(reto)}">
          <input type="hidden" name="metodo" value="${esc(metodo)}">
          <input type="hidden" name="app" value="${esc(app)}">
          <div>
            <label class="etiqueta" for="dispositivo">Nombre de este dispositivo</label>
            <input class="campo" id="dispositivo" name="dispositivo" required maxlength="40"
                   value="${esc(dispositivo)}" placeholder="Android" autocomplete="off">
            <p class="ayuda">Es para reconocerlo después en tu panel y poder desconectarlo.
              Se recuerda en este navegador para la próxima vez.</p>
          </div>
${conSesion ? `<div class="rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">
            Ya has entrado como <strong>${esc(conSesion)}</strong>. Solo falta decir que sí.
            <a class="mt-2 block text-xs text-acento underline" href="${esc(cambiar)}">
              No soy ${esc(conSesion)}: cambiar de cuenta</a>
            ${esGrupo
              ? `<p class="mt-1 text-xs text-tenue">Es un almacén del grupo <strong>${esc(esGrupo)}</strong>:
                  cualquiera de sus miembros puede aprobar, y la app sigue usando la misma dirección
                  <span class="mono">${esc(usuario)}${dominio ? '@' + esc(dominio) : ''}</span>.</p>`
              : `<p class="mt-1 text-xs text-tenue">La app está conectada a <span class="mono">${esc(usuario)}${dominio ? '@' + esc(dominio) : ''}</span>.
                  Si entras con otra cuenta, tendrás que poner <strong>la dirección de esa otra cuenta</strong>
                  en la aplicación: este permiso no sirve para ella.</p>`}
          </div>` : `${esGrupo ? `<div>
            <label class="etiqueta" for="miembro">Tu usuario</label>
            <input class="campo font-mono" id="miembro" name="miembro" required
                   autocomplete="username" autocapitalize="none" spellcheck="false"
                   placeholder="tu-usuario">
            <p class="ayuda">Es un almacén compartido: hace falta saber qué cuenta aprueba.
              Tiene que ser miembro del grupo <strong>${esc(esGrupo)}</strong> o una cuenta con permiso en este almacén.</p>
          </div>` : `<div>
            <label class="etiqueta" for="usuario-fijo">Usuario</label>
            <input class="campo font-mono opacity-70" id="usuario-fijo"
                   value="${esc(usuarioBase)}${dominio ? '@' + esc(dominio) : ''}" readonly aria-readonly="true" tabindex="-1">
            <p class="ayuda">La app está conectada a esta cuenta: no hay que escribirla.</p>
          </div>`}
          <div>
            <label class="etiqueta" for="clave">Tu contraseña</label>
            <input class="campo" id="clave" type="password" name="clave" autocomplete="current-password">
            <p class="ayuda">O aprueba con la huella, sin escribir nada.</p>
          </div>`}
          ${otraSesion ? `<div class="rounded-lg border border-borde bg-superficie-2 px-3 py-2 text-xs text-tenue">
            Has entrado como <strong class="text-texto">${esc(otraSesion)}</strong>, que no es la cuenta de este permiso.
            <a class="text-acento underline" href="${esc(cambiar)}">Salir y usar ${esc(usuario)}</a>
            ${esGrupo ? '' : `<span class="mt-1 block">Al entrar con ${esc(usuario)}, la app tiene que usar
              <span class="mono">${esc(usuario)}${dominio ? '@' + esc(dominio) : ''}</span>, no la tuya.</span>`}
          </div>` : ''}
          <div class="flex flex-col gap-2 sm:flex-row">
            <button class="boton-principal flex-1">Permitir</button>
            <a class="boton-suave" href="/">Cancelar</a>
          </div>
        </form>
        ${SCRIPT_DISPOSITIVO}
        ${conSesion ? '' : `<div class="mt-4 border-t border-borde pt-4">
          <button type="button" id="permiso-passkey" class="boton-suave w-full"><i class="fa-solid fa-key" aria-hidden="true"></i> Aprobar con passkey</button>
          <p id="aviso-permiso" class="mt-2 text-sm text-peligro"></p>
        </div>
        ${SCRIPT_PERMISO_PASSKEY}`}
        ${conSesion ? '' : `<p class="mt-4 text-sm text-tenue">${abierto
          ? `¿No tienes cuenta en este servidor? <a class="text-acento underline" href="/alta${volver ? '?volver=' + encodeURIComponent(volver) : ''}">Crear una</a> y vuelves a esta pantalla.`
          : 'No hay registro abierto: pide una cuenta a quien administre este servidor.'}</p>`}
      </div>
    </div>`, { raiz });
}

/** «¿No recuerdas la contraseña?»: enseña el recordatorio que la persona guardó en su perfil. */
export function recordar({ usuario = '', buscado = false, pista = '', raiz = '' } = {}) {
  return pagina('No recuerdo la contraseña', `
    <div class="mx-auto max-w-sm">
      <h1 class="mb-2 text-2xl font-semibold">¿No recuerdas la contraseña?</h1>
      <p class="mb-4 text-sm text-tenue">Escribe tu usuario y te enseño el recordatorio que hayas guardado.</p>
      <div class="caja">
        <form method="post" action="/recordar" class="space-y-4">
          <div>
            <label class="etiqueta" for="usuario">Usuario</label>
            <input class="campo font-mono" id="usuario" name="usuario" required
                   value="${esc(usuario)}" autocomplete="username" autocapitalize="none" spellcheck="false">
          </div>
          <button class="boton-principal w-full">Ver mi recordatorio</button>
        </form>
        ${buscado ? (pista
          ? `<div class="mt-4 rounded-lg border border-acento/40 bg-acento/10 px-3 py-2">
              <div class="text-xs text-tenue">Recordatorio guardado:</div>
              <div class="mt-1 break-words text-sm">${esc(pista)}</div>
            </div>`
          : `<div class="mt-4 rounded-lg border border-borde bg-superficie-2 px-3 py-2 text-sm text-tenue">
              No hay ningún recordatorio guardado para ese usuario.</div>`) : ''}
        <p class="mt-4 text-sm text-tenue">¿Ya te acuerdas?
          <a class="text-acento underline" href="/entrar">Entrar</a></p>
      </div>
    </div>`, { raiz });
}

export function avisoPagina({ titulo, texto, enlace = '/', boton = 'Volver', raiz = '' }) {
  return pagina(titulo, `
    <div class="mx-auto max-w-md">
      <div class="caja text-center">
        <h1 class="text-xl font-semibold">${esc(titulo)}</h1>
        <p class="mt-1 text-sm text-tenue">${esc(texto)}</p>
        <a class="boton-principal mt-5 w-full" href="${enlace}">${boton}</a>
      </div>
    </div>`, { raiz });
}

/* ------------------------------------------------------- datos de cada app */
/** Fecha corta y en hora local, sin depender del ICU de Node. */
const cuando = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dos = (n) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};

const moduloDe = (path) => {
  const trozos = String(path).split('/');
  return trozos.length > 1 ? trozos[0] : '(raíz)';
};

/** Portada del almacén: las apps que han escrito en él, sin mezclar sus documentos. */
export function datos({ usuario = '', espacio = '', docs = [], raiz = '', error = '' } = {}) {
  const dir = espacio ? `${usuario}+${espacio}` : usuario;
  const porApp = new Map();
  for (const d of docs) {
    const app = moduloDe(d.path);
    const fila = porApp.get(app) || { app, n: 0, bytes: 0, ultimo: '' };
    fila.n += 1;
    fila.bytes += d.tamano || 0;
    if (d.fecha && (!fila.ultimo || d.fecha > fila.ultimo)) fila.ultimo = d.fecha;
    porApp.set(app, fila);
  }
  const apps = [...porApp.values()].sort((a, b) => a.app.localeCompare(b.app, 'es'));
  const total = docs.reduce((s, d) => s + (d.tamano || 0), 0);
  const enlace = (app) => `panel/app?espacio=${encodeURIComponent(espacio)}&modulo=${encodeURIComponent(app)}`;

  return pagina(`Datos de ${dir}`, `
    <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">Datos guardados</h1>
        <p class="mt-1 text-sm text-tenue">Almacén <span class="mono">${esc(dir)}</span> ·
          ${apps.length} app${apps.length === 1 ? '' : 's'} · ${docs.length} documento${docs.length === 1 ? '' : 's'} · ${kb(total)}</p>
      </div>
    </div>
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

    ${apps.length ? `<div class="grid gap-3 sm:grid-cols-2">${apps.map((a) => `
      <a class="caja flex items-start justify-between gap-3 hover:border-acento" href="${enlace(a.app)}">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <i class="fa-solid fa-box" aria-hidden="true"></i>
            <strong class="mono truncate">${esc(a.app)}</strong>
          </div>
          <div class="mt-1 text-xs text-tenue">${a.n} documento${a.n === 1 ? '' : 's'} · ${kb(a.bytes)}
            ${a.ultimo ? `· último ${cuando(a.ultimo)}` : ''}</div>
        </div>
        <span class="shrink-0 text-acento" aria-hidden="true">→</span>
      </a>`).join('')}</div>`
      : '<div class="caja text-center text-sm text-tenue">No hay nada guardado en este almacén todavía.</div>'}

    <p class="mt-6 text-xs text-tenue">Cada bloque es una app: su primer tramo de ruta es el módulo de
      remoteStorage. Entra en una para ver y editar solo sus documentos.</p>`, {
    raiz,
    nav: `<a class="text-acento" href="panel">Mi panel</a><a class="text-acento" href="salir">Salir</a>`,
  });
}

/** Documentos de una sola app. */
export function appDatos({ usuario = '', espacio = '', modulo = '', docs = [], raiz = '', error = '', rol = 'usuario' } = {}) {
  const dir = espacio ? `${usuario}+${espacio}` : usuario;
  const total = docs.reduce((s, d) => s + (d.tamano || 0), 0);
  const enlace = (d) => conGrupo(`panel/datos/ver?espacio=${encodeURIComponent(espacio)}&ruta=${encodeURIComponent(d.path)}`);
  const volver = `panel/datos?espacio=${encodeURIComponent(espacio)}`;

  return pagina(`${modulo} · ${dir}`, `
    <div class="mb-4">
      <a class="text-sm text-acento hover:underline" href="${volver}">← Apps del almacén</a>
      <h1 class="mt-2 flex items-center gap-2 text-2xl font-semibold">
        <i class="fa-solid fa-box" aria-hidden="true"></i><span class="mono">${esc(modulo)}</span></h1>
      <p class="mt-1 text-sm text-tenue">${esc(dir)} · ${docs.length} documento${docs.length === 1 ? '' : 's'} · ${kb(total)}</p>
    </div>
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

    <div class="caja overflow-x-auto p-0">
      <table class="w-full text-left text-sm">
        <thead class="text-[0.7rem] uppercase tracking-wide text-tenue">
          <tr class="border-b border-borde">
            <th class="px-3 py-2 font-normal">Documento</th>
            <th class="hidden px-3 py-2 font-normal sm:table-cell">Tipo</th>
            <th class="px-3 py-2 text-right font-normal">Tamaño</th>
            <th class="px-3 py-2 font-normal">Actualizado</th>
            <th class="px-3 py-2"></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-borde">
          ${[...docs].sort((a, b) => a.path.localeCompare(b.path, 'es')).map((d) => `
            <tr>
              <td class="px-3 py-2">
                <a class="mono break-all text-acento hover:underline" href="${enlace(d)}">${esc(d.path.slice(modulo.length + 1) || d.path)}</a>
              </td>
              <td class="hidden px-3 py-2 text-xs text-tenue sm:table-cell">${esc((d.tipo || '').split(';')[0])}</td>
              <td class="whitespace-nowrap px-3 py-2 text-right text-xs">${kb(d.tamano || 0)}</td>
              <td class="whitespace-nowrap px-3 py-2 text-xs text-tenue">${d.fecha ? cuando(d.fecha) : '—'}</td>
              <td class="whitespace-nowrap px-3 py-2 text-right">
                <a class="boton-suave px-2 py-1 text-xs" href="${enlace(d)}">Abrir</a></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>

    <details class="caja mt-4">
      <summary class="cursor-pointer text-sm font-semibold">Añadir un documento a ${esc(modulo)}</summary>
      <form method="post" action="panel/datos/guardar" class="mt-3 space-y-3">
        <input type="hidden" name="espacio" value="${esc(espacio)}">
        <div>
          <label class="etiqueta" for="ruta-nueva">Ruta</label>
          <input class="campo font-mono" id="ruta-nueva" name="ruta" required
                 value="${esc(modulo)}/" placeholder="${esc(modulo)}/nuevo.json">
        </div>
        <div>
          <label class="etiqueta" for="texto-nueva">Contenido (JSON si acaba en .json)</label>
          <textarea class="campo font-mono" id="texto-nueva" name="texto" rows="6"
                    placeholder='{"ejemplo": true}'></textarea>
        </div>
        <button class="boton-principal">Guardar documento</button>
      </form>
    </details>`, {
    raiz,
    lateral: { activo: 'datos', usuario, rol },
  });
}

/* --------------------------------------------------- vista bonita de un JSON */
const esFechaTexto = (t) => /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?Z?)?$/.test(t);
const LIMITE = 30;

/** Un valor suelto, compacto. */
function valorBonito(v) {
  if (v === null || v === undefined) return '<span class="text-tenue">—</span>';
  if (typeof v === 'boolean') return `<span class="mono">${v ? 'sí' : 'no'}</span>`;
  if (typeof v === 'number') return `<span class="mono">${esc(String(v))}</span>`;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return '<span class="text-tenue">—</span>';
    if (/^https?:\/\//i.test(t)) {
      return `<a class="text-acento underline break-all" href="${esc(t)}" rel="noreferrer noopener" target="_blank">${esc(t)}</a>`;
    }
    if (esFechaTexto(t) && !Number.isNaN(new Date(t).getTime())) {
      return `<span class="mono">${esc(t)}</span> <span class="text-xs text-tenue">${cuando(new Date(t).toISOString())}</span>`;
    }
    if (t.length > 80 || t.includes('\n')) return `<div class="whitespace-pre-wrap break-words">${esc(v)}</div>`;
    return `<span class="break-words">${esc(v)}</span>`;
  }
  return `<span class="mono break-all">${esc(JSON.stringify(v))}</span>`;
}

/** Tabla compacta cuando la lista son objetos con las mismas claves (puntos de GPS, filas…). */
function tabla(filas) {
  const claves = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  const pocas = filas.slice(0, LIMITE);
  const resto = filas.length - pocas.length;
  const ancho = claves.length > 4 ? 'min-w-[36rem]' : 'w-full';
  return `<div class="overflow-x-auto">
    <table class="${ancho} text-left text-xs">
      <thead class="text-[0.7rem] uppercase tracking-wide text-tenue">
        <tr>${claves.map((k) => `<th class="whitespace-nowrap px-2 py-1 font-normal">${esc(k)}</th>`).join('')}</tr>
      </thead>
      <tbody class="divide-y divide-borde">
        ${pocas.map((f) => `<tr>${claves.map((k) => `<td class="whitespace-nowrap px-2 py-1">${
          (f[k] && typeof f[k] === 'object') ? '<span class="text-tenue">objeto</span>' : valorBonito(f[k])
        }</td>`).join('')}</tr>`).join('')}
      </tbody>
    </table>
    ${resto > 0 ? `<p class="mt-2 text-xs text-tenue">… y ${resto} fila${resto === 1 ? '' : 's'} más
      (se ven en la pestaña del JSON o descargando el documento).</p>` : ''}
  </div>`;
}

/** Objetos y listas como formulario de solo lectura, compacto. */
function bonito(valor, nivel = 0) {
  if (Array.isArray(valor)) {
    if (!valor.length) return '<span class="text-tenue">lista vacía</span>';
    const objetos = valor.every((v) => v && typeof v === 'object' && !Array.isArray(v));
    const uniformes = objetos && new Set(valor.map((v) => Object.keys(v).join(','))).size === 1;
    if (uniformes && Object.keys(valor[0]).length >= 2) return tabla(valor);
    const pocos = valor.slice(0, LIMITE);
    const resto = valor.length - pocos.length;
    return `<ol class="divide-y divide-borde">${pocos.map((v) => `
      <li class="py-1.5">
        ${(v && typeof v === 'object') ? bonito(v, nivel + 1) : valorBonito(v)}
      </li>`).join('')}</ol>${resto > 0
      ? `<p class="mt-2 text-xs text-tenue">… y ${resto} elemento${resto === 1 ? '' : 's'} más</p>` : ''}`;
  }

  if (valor && typeof valor === 'object') {
    const claves = Object.keys(valor);
    if (!claves.length) return '<span class="text-tenue">objeto vacío</span>';
    return `<dl class="${nivel > 0 ? 'border-l border-borde pl-3' : ''} divide-y divide-borde">
      ${claves.map((k) => `
      <div class="grid gap-0.5 py-1.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-3">
        <dt class="mono text-[0.7rem] uppercase tracking-wide text-tenue sm:normal-case sm:tracking-normal sm:text-xs">${esc(k)}</dt>
        <dd class="text-sm">${(valor[k] && typeof valor[k] === 'object') ? bonito(valor[k], nivel + 1) : valorBonito(valor[k])}</dd>
      </div>`).join('')}</dl>`;
  }

  return valorBonito(valor);
}

/** Un documento: vista interpretada, JSON editable y borrar. */
export function documento({ ruta = '', espacio = '', grupo = '', usuario = '', tipo = '', texto = '', raiz = '', cifrado = false, binario = false, tamano = 0, dataUri = '', error = '', anonimo = false, rol = 'usuario', appPropia = '' } = {}) {
  const conGrupo = (url) => (grupo ? `${url}&grupo=${encodeURIComponent(grupo)}` : url);
  const descargar = conGrupo(`panel/datos/ver?espacio=${encodeURIComponent(espacio)}&ruta=${encodeURIComponent(ruta)}&descargar=1`);
  const modulo = moduloDe(ruta);
  /* «Volver» lleva a la carpeta que contiene el documento (en el explorador), no a la raíz. */
  const carpetaPadre = String(ruta).split('/').filter(Boolean).slice(0, -1).join('/');
  const enExplorador = (carpeta) => {
    const base = grupo
      ? `datos/grupo/${encodeURIComponent(grupo)}`
      : `datos/usuario/${encodeURIComponent(usuario || grupo)}`;
    const conEsp = espacio ? `/espacio/${encodeURIComponent(espacio)}` : '';
    const resto = String(carpeta || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return `${base}${conEsp}${resto ? `/carpeta/${resto}` : ''}`;
  };
  const volver = enExplorador(carpetaPadre);
  const textoVolver = carpetaPadre ? `← Volver a la carpeta ${carpetaPadre}` : '← Volver a la raíz del almacén';

  /* El tipo real: si el cuerpo es un data: URI (una app que guarda la imagen dentro de
     un JSON), manda lo que diga el propio data URI. */
  const enData = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i.exec(dataUri);
  const tipoReal = enData ? enData[1].toLowerCase() : tipo;

  const esImagen = /^image\//.test(tipoReal);
  const esVideo = /^video\//.test(tipoReal);
  const esAudio = /^audio\//.test(tipoReal);
  const esPdf = tipoReal === 'application/pdf';
  const media = Boolean(enData) || esImagen || esVideo || esAudio || esPdf;
  const fuente = enData ? dataUri : descargar;

  let valor = null;
  let esJson = false;
  if (!binario && !cifrado && !media) {
    try { valor = JSON.parse(texto); esJson = true; } catch { esJson = false; }
  }
  const crudo = esJson ? JSON.stringify(valor, null, 2) : texto;

  /* Cómo se llama la pestaña de datos: JSON solo si lo es; si es texto, su formato. */
  const nombreDatos = esJson
    ? 'JSON'
    : /^text\/markdown/.test(tipoReal) ? 'Markdown'
      : /^text\/csv/.test(tipoReal) ? 'CSV'
        : /^text\/html/.test(tipoReal) ? 'HTML'
          : /^text\/css/.test(tipoReal) ? 'CSS'
            : /^application\/(javascript|ecmascript)/.test(tipoReal) ? 'JavaScript'
              : /(json|xml|yaml)/.test(tipoReal) ? tipoReal.split('/')[0] === 'application' ? 'Datos' : 'Texto'
                : 'Texto';
  const editable = !anonimo && !cifrado && !binario && !media;

  const aviso = cifrado
    ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">
         Este documento llega cifrado y no se puede leer: o lo cifró la app antes de subirlo,
         o la clave de cifrado del servidor no es la misma con la que se guardó.
       </div>`
    : '';

  const vistaMedia = esVideo
    ? `<video src="${fuente}" controls playsinline class="mx-auto block max-h-[70vh] w-full rounded-lg"></video>`
    : esAudio
      ? `<audio src="${fuente}" controls class="w-full"></audio>`
      : esPdf
        ? `<iframe src="${fuente}" title="${esc(ruta)}" class="h-[70vh] w-full rounded-lg border border-borde"></iframe>`
        : `<img src="${fuente}" alt="${esc(ruta)}" class="mx-auto block max-h-[70vh] w-auto rounded-lg">`;

  const panelVista = media
    ? `<div id="panel-vista">
        ${vistaMedia}
        <p class="mt-3 text-center text-xs text-tenue">${esc(tipoReal || 'sin tipo')} · ${kb(tamano || 0)}</p>
      </div>`
    : esJson
      ? `<div id="panel-vista">${bonito(valor)}</div>`
      : `<div id="panel-vista"><p class="text-sm text-tenue">No es JSON: usa la pestaña de ${esc(nombreDatos)}.</p></div>`;

  const panelDatos = editable
    ? `<div id="panel-datos" class="hidden">
        <form method="post" action="panel/datos/guardar" class="space-y-3">
          <input type="hidden" name="espacio" value="${esc(espacio)}">
          <input type="hidden" name="grupo" value="${esc(grupo)}">
          <input type="hidden" name="ruta" value="${esc(ruta)}">
          <textarea class="campo font-mono text-xs" name="texto" rows="16" spellcheck="false">${esc(crudo)}</textarea>
          <div class="flex flex-wrap items-center gap-3">
            <button class="boton-principal text-xs">Guardar cambios</button>
            <a class="boton-suave text-xs" href="${descargar}">Descargar</a>
          </div>
        </form>
      </div>`
    : (anonimo && !cifrado && !binario && !media
      ? `<div id="panel-datos" class="hidden">
        <pre class="campo overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs">${esc(crudo)}</pre>
      </div>`
      : '');

  /* Descargar y borrar, siempre a la vista: da igual la pestaña que estés mirando. */
  const acciones = `<div class="mt-4 flex flex-wrap items-center gap-3 border-t border-borde pt-4">
        <a class="boton-suave text-xs" href="${descargar}">Descargar</a>
        ${anonimo ? '' : `<form method="post" action="panel/datos/borrar" class="m-0"
              data-confirmar="Se borrará el documento y la app lo verá desaparecer.">
          <input type="hidden" name="espacio" value="${esc(espacio)}">
          <input type="hidden" name="grupo" value="${esc(grupo)}">
          <input type="hidden" name="ruta" value="${esc(ruta)}">
          <button class="boton-peligro text-xs">Borrar documento</button>
        </form>`}
      </div>`;

  /* Solo hay dos pestañas cuando hay algo que enseñar en la segunda (editable o lectura pública de texto). */
  const pestanas = media || (!editable && !anonimo) || (anonimo && (cifrado || binario || media || !panelDatos))
    ? ''
    : `<div class="mb-3 flex gap-1 border-b border-borde" role="tablist">
      <button type="button" role="tab" data-panel="vista" aria-selected="true"
              class="pestana border-b-2 border-acento px-3 py-2 text-sm font-semibold text-acento">
        Vista</button>
      <button type="button" role="tab" data-panel="datos" aria-selected="false"
              class="pestana border-b-2 border-transparent px-3 py-2 text-sm text-tenue hover:text-texto">
        ${esc(nombreDatos)}${editable ? ' (editable)' : ''}</button>
    </div>`;

  const script = pestanas
    ? `<script>
      (function () {
        var botones = document.querySelectorAll('.pestana');
        function abre(cual) {
          botones.forEach(function (b) {
            var suyo = b.dataset.panel === cual;
            b.classList.toggle('border-acento', suyo);
            b.classList.toggle('text-acento', suyo);
            b.classList.toggle('font-semibold', suyo);
            b.classList.toggle('border-transparent', !suyo);
            b.classList.toggle('text-tenue', !suyo);
            var panel = document.getElementById('panel-' + b.dataset.panel);
            if (panel) panel.classList.toggle('hidden', !suyo);
          });
        }
        botones.forEach(function (b) {
          b.addEventListener('click', function () { abre(b.dataset.panel); });
        });
      })();
    </script>`
    : '';

  /* Sustituir el archivo: siempre disponible (si hay sesión), fuera de las pestañas. */
  const sustituir = anonimo ? '' : `<details class="caja mt-4 px-3 py-2">
      <summary class="cursor-pointer text-sm text-acento">Sustituir el contenido por un archivo</summary>
      <div class="mt-3 space-y-3">
        <input class="campo" type="file" id="archivo-sustituir">
        <p class="ayuda">Se reemplaza el contenido del documento; la ruta y el nombre no cambian.
          Máximo 25 MB.</p>
        <button type="button" class="boton-principal text-xs" id="boton-sustituir">Subir y sustituir</button>
        <p id="aviso-sustituir" class="text-sm text-peligro"></p>
      </div>
    </details>
    <script>
      (function () {
        var boton = document.getElementById('boton-sustituir');
        var campo = document.getElementById('archivo-sustituir');
        var aviso = document.getElementById('aviso-sustituir');
        if (!boton) return;
        boton.addEventListener('click', async function () {
          aviso.textContent = '';
          var f = campo.files && campo.files[0];
          if (!f) { aviso.textContent = 'Elige un archivo primero.'; return; }
          boton.disabled = true;
          try {
            var r = await fetch('panel/datos/sustituir?espacio=' + encodeURIComponent(ESPACIO) + '&grupo=' + encodeURIComponent(GRUPO) + '&ruta=' + encodeURIComponent(RUTA), {
              method: 'POST',
              headers: { 'Content-Type': f.type || 'application/octet-stream' },
              body: f,
            });
            if (!r.ok) {
              var d = await r.json().catch(function () { return {}; });
              throw new Error(d.error || ('no se pudo subir (' + r.status + ')'));
            }
            location.reload();
          } catch (e) {
            aviso.textContent = 'No se pudo sustituir: ' + (e.message || e);
            boton.disabled = false;
          }
        });
      })();
    </script>`
      .replace("ESPACIO", JSON.stringify(espacio))
      .replace("GRUPO", JSON.stringify(grupo))
      .replace("RUTA", JSON.stringify(ruta));

  return pagina(ruta.split('/').pop() || ruta, `
    <div class="mb-4">
      <a class="text-sm text-acento hover:underline" href="${volver}">${esc(textoVolver)}</a>
      <h1 class="mono mt-1 break-all text-base font-semibold">${esc(ruta)}</h1>
      <p class="mt-1 text-xs text-tenue">${esc(tipoReal || 'sin tipo')} · ${kb(tamano || new TextEncoder().encode(texto).length)}</p>
    </div>
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}
    ${aviso}
    ${pestanas}
    <div class="caja">
      ${panelVista}
      ${panelDatos}
      ${acciones}
    </div>
    ${sustituir}
    ${script}`, { raiz, lateral: anonimo ? null : (appPropia
    ? { modo: 'app', activo: 'datos', usuario, rol, app: appPropia }
    : { activo: 'datos', usuario, rol }) });
}


/* ------------------------------------------------------------- passkeys */
/** Conversión base64url ↔ ArrayBuffer y llamadas de WebAuthn, compartido por las páginas. */
const JS_PASSKEYS = `
  const aBase64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let texto = '';
    for (const b of bytes) texto += String.fromCharCode(b);
    return btoa(texto).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  };
  const aBytes = (s) => {
    const limpio = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const relleno = atob(limpio + '='.repeat((4 - (limpio.length % 4)) % 4));
    return Uint8Array.from(relleno, (c) => c.charCodeAt(0)).buffer;
  };
  const respuestaDe = (credencial) => {
    const r = credencial.response;
    return {
      id: credencial.id,
      rawId: aBase64(credencial.rawId),
      type: credencial.type,
      clientExtensionResults: credencial.getClientExtensionResults ? credencial.getClientExtensionResults() : {},
      respuestaBruta: r,
    };
  };
`;

/** Página del panel con las passkeys de la cuenta. */
export function passkeys({ credenciales = [], raiz = '', aviso = '', error = '', pista = '', tieneClave = false, usuario = '', rol = 'usuario' } = {}) {
  return pagina('Seguridad de la cuenta', `
    <div class="mx-auto max-w-2xl">
      <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 class="text-2xl font-semibold">Seguridad de la cuenta</h1>
          <p class="mt-1 text-sm text-tenue">Cómo entras en este servidor: passkeys (huella, cara o PIN del
            dispositivo), contraseña y recordatorio de contraseña.</p>
        </div>
      </div>

      ${aviso ? `<div class="mb-3 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(aviso)}</div>` : ''}
      ${error ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

      <section class="caja">
        <h2 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">
          Passkeys registradas (${credenciales.length})</h2>
        <p class="mb-3 text-sm text-tenue">Entra sin escribir la contraseña: con la huella, la cara o el PIN del
          dispositivo. Cada passkey queda atada a este servidor y la contraseña sigue funcionando.</p>
        ${credenciales.length ? `<ul class="divide-y divide-borde">
          ${credenciales.map((c) => `
            <li class="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <strong class="text-sm">${esc(c.nombre || 'Passkey')}</strong>
                <div class="text-xs text-tenue">desde ${esc(c.creado ? c.creado.slice(0, 10) : '')}</div>
              </div>
              <form method="post" action="panel/passkeys/borrar" class="m-0"
                    data-confirmar="Se borrará esta passkey.">
                <input type="hidden" name="id" value="${esc(c.id)}">
                <button class="boton-peligro px-3 py-1 text-xs">Borrar</button>
              </form>
            </li>`).join('')}
        </ul>` : '<p class="text-sm text-tenue">Todavía no hay ninguna.</p>'}

        <div class="mt-4 border-t border-borde pt-4">
          <label class="etiqueta" for="nombre-passkey">Nombre (para reconocerla)</label>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
            <input class="campo" id="nombre-passkey" placeholder="Mi móvil" maxlength="40">
            <button type="button" id="anadir-passkey" class="boton-principal whitespace-nowrap"><i class="fa-solid fa-plus" aria-hidden="true"></i> Añadir passkey</button>
          </div>
          <p id="aviso-passkey" class="mt-2 text-sm text-peligro"></p>
        </div>
      </section>

      <section class="caja mt-4">
        <h2 class="mb-1 text-xs font-semibold uppercase tracking-wide text-tenue">Contraseña</h2>
        ${tieneClave
          ? '<p class="text-sm text-tenue">Tienes contraseña. Puedes cambiarla cuando quieras: las passkeys siguen valiendo igual.</p>'
          : '<p class="text-sm text-tenue">Todavía no tienes contraseña (la cuenta se creó con passkey). Puedes añadir una para entrar escribiéndola, además de con la passkey.</p>'}
        <form method="post" action="panel/clave" class="mt-3 space-y-3">
          ${tieneClave ? `<div>
            <label class="etiqueta" for="actual">Contraseña actual</label>
            <input class="campo" id="actual" type="password" name="actual" required autocomplete="current-password">
          </div>` : ''}
          <div>
            <label class="etiqueta" for="nueva">${tieneClave ? 'Nueva contraseña' : 'Contraseña'}</label>
            <input class="campo" id="nueva" type="password" name="nueva" required minlength="8" autocomplete="new-password">
            <p class="ayuda">Mínimo 8 caracteres.</p>
          </div>
          <div>
            <label class="etiqueta" for="nueva2">Repítela</label>
            <input class="campo" id="nueva2" type="password" name="nueva2" required minlength="8" autocomplete="new-password">
          </div>
          <button class="boton-suave px-3 py-1 text-xs">${tieneClave ? 'Cambiar contraseña' : 'Añadir contraseña'}</button>
        </form>
        ${tieneClave ? `<form method="post" action="panel/clave/enlace" class="m-0 mt-3 border-t border-borde pt-3">
          <button class="boton-suave px-3 py-1 text-xs">No me acuerdo de la actual: poner una nueva con un enlace</button>
          <p class="ayuda">Te lleva a una pantalla para escribir la nueva sin saber la de ahora.
            El enlace sirve una sola vez y caduca en 15 minutos.</p>
        </form>` : ''}
      </section>

      <section class="caja mt-4">
        <h2 class="mb-1 text-xs font-semibold uppercase tracking-wide text-tenue">Recordatorio para la contraseña</h2>
        <p class="text-sm text-tenue">Opcional. Una frase que te ayude a acordarte de la contraseña.</p>
        <p class="mt-1 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-xs text-peligro">
          Cualquiera que sepa tu usuario puede leerla desde la pantalla de entrar. No escribas
          aquí la contraseña ni algo que la diga entera: algo que solo te sirva de pista a ti.</p>
        <form method="post" action="panel/pista" class="mt-3 flex flex-wrap items-end gap-2">
          <div class="min-w-[14rem] flex-1">
            <label class="etiqueta" for="pista">Tu recordatorio</label>
            <input class="campo" id="pista" name="pista" value="${esc(pista)}" maxlength="200"
                   placeholder="p. ej. la canción que cantábamos en 2019" autocomplete="off">
          </div>
          <button class="boton-suave px-3 py-1 text-xs">Guardar recordatorio</button>
        </form>
        ${pista ? `<form method="post" action="panel/pista" class="m-0 mt-2">
          <input type="hidden" name="pista" value="">
          <button class="boton-peligro px-3 py-1 text-xs">Quitar recordatorio</button>
        </form>` : ''}
      </section>
    </div>
    <script>
      (function () {
        ${JS_PASSKEYS}
        const boton = document.getElementById('anadir-passkey');
        const nombre = document.getElementById('nombre-passkey');
        const aviso = document.getElementById('aviso-passkey');
        boton.addEventListener('click', async function () {
          aviso.textContent = '';
          boton.disabled = true;
          try {
            const res = await fetch('panel/passkeys/opciones');
            if (!res.ok) throw new Error('el servidor no dio opciones');
            const opciones = await res.json();
            const publicKey = {
              ...opciones,
              challenge: aBytes(opciones.challenge),
              user: { ...opciones.user, id: aBytes(opciones.user.id) },
              excludeCredentials: (opciones.excludeCredentials || []).map((c) => ({ ...c, id: aBytes(c.id) })),
            };
            const credencial = await navigator.credentials.create({ publicKey });
            if (!credencial) throw new Error('el dispositivo no creó la passkey');
            const r = credencial.response;
            const respuesta = {
              id: credencial.id,
              rawId: aBase64(credencial.rawId),
              type: credencial.type,
              clientExtensionResults: credencial.getClientExtensionResults ? credencial.getClientExtensionResults() : {},
              response: {
                clientDataJSON: aBase64(r.clientDataJSON),
                attestationObject: aBase64(r.attestationObject),
                transports: r.getTransports ? r.getTransports() : [],
              },
            };
            const guardar = await fetch('panel/passkeys', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ respuesta, nombre: nombre.value || '' }),
            });
            const datos = await guardar.json().catch(() => ({}));
            if (!guardar.ok) throw new Error(datos.error || 'no se pudo guardar');
            location.reload();
          } catch (e) {
            aviso.textContent = 'No se pudo añadir: ' + (e.message || e);
          } finally {
            boton.disabled = false;
          }
        });
      })();
    </script>`, { raiz, lateral: { activo: 'ajustes', usuario, rol } });
}

/** Botón y script para entrar con passkey, que se insertan en la página de entrar. */
export const BOTON_PASSKEY = `
        <div>
          <button type="button" id="entrar-passkey" class="boton-principal w-full"><i class="fa-solid fa-key" aria-hidden="true"></i> Entrar con passkey</button>
          <p id="aviso-passkey" class="mt-2 text-sm text-peligro"></p>
        </div>`;

export const SCRIPT_PASSKEY = `
    <script>
      (function () {
        ${JS_PASSKEYS}
        const boton = document.getElementById('entrar-passkey');
        if (!boton) return;
        const aviso = document.getElementById('aviso-passkey');
        /* Si venimos de una pantalla de permiso (o cualquier sitio con volver), se vuelve ahí */
        const campoVolver = document.querySelector('input[name="volver"]');
        const volver = campoVolver ? campoVolver.value : '';
        boton.addEventListener('click', async function () {
          aviso.textContent = '';
          boton.disabled = true;
          try {
            const res = await fetch('entrar/passkeys/opciones');
            if (!res.ok) throw new Error('el servidor no dio opciones');
            const opciones = await res.json();
            const publicKey = {
              ...opciones,
              challenge: aBytes(opciones.challenge),
              allowCredentials: (opciones.allowCredentials || []).map((c) => ({ ...c, id: aBytes(c.id) })),
            };
            const credencial = await navigator.credentials.get({ publicKey });
            if (!credencial) throw new Error('el dispositivo no respondió');
            const r = credencial.response;
            const respuesta = {
              id: credencial.id,
              rawId: aBase64(credencial.rawId),
              type: credencial.type,
              clientExtensionResults: credencial.getClientExtensionResults ? credencial.getClientExtensionResults() : {},
              response: {
                clientDataJSON: aBase64(r.clientDataJSON),
                authenticatorData: aBase64(r.authenticatorData),
                signature: aBase64(r.signature),
                userHandle: r.userHandle ? aBase64(r.userHandle) : undefined,
              },
            };
            const comprobar = await fetch('entrar/passkeys', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ respuesta, volver }),
            });
            const datos = await comprobar.json().catch(() => ({}));
            if (!comprobar.ok) throw new Error(datos.error || 'no se pudo comprobar');
            location.href = datos.destino || 'panel';
          } catch (e) {
            aviso.textContent = 'No se pudo entrar: ' + (e.message || e);
          } finally {
            boton.disabled = false;
          }
        });
      })();
    </script>`;


/** Recuerda el nombre del dispositivo en este navegador (localStorage). */
const SCRIPT_DISPOSITIVO = `<script>
  (function () {
    var campo = document.getElementById('dispositivo');
    if (!campo) return;
    var CLAVE = 'remotemongo:dispositivo';
    var CLAVE_CLIENTE = 'remotemongo:cliente';
    var cliente = '';
    try {
      cliente = localStorage.getItem(CLAVE_CLIENTE) || '';
      if (!cliente) {
        cliente = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
          : 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(CLAVE_CLIENTE, cliente);
      }
    } catch (e) { cliente = ''; }
    var oculto = document.createElement('input');
    oculto.type = 'hidden';
    oculto.name = 'cliente';
    oculto.value = cliente;
    campo.closest('form').appendChild(oculto);
    try {
      var guardado = localStorage.getItem(CLAVE);
      if (guardado) campo.value = guardado;
    } catch (e) { /* sin localStorage se queda lo que sugiera el servidor */ }
    function recuerda() {
      var valor = String(campo.value || '').trim();
      if (!valor) return;
      try { localStorage.setItem(CLAVE, valor); } catch (e) { /* nada */ }
    }
    campo.addEventListener('input', recuerda);
    campo.addEventListener('blur', recuerda);
    var form = campo.closest('form');
    if (form) form.addEventListener('submit', recuerda);
  })();
</script>`;

const SCRIPT_PERMISO_PASSKEY = `
    <script>
      (function () {
        ${JS_PASSKEYS}
        const boton = document.getElementById('permiso-passkey');
        const aviso = document.getElementById('aviso-permiso');
        if (!boton) return;
        boton.addEventListener('click', async function () {
          aviso.textContent = '';
          boton.disabled = true;
          try {
            const res = await fetch('entrar/passkeys/opciones');
            if (!res.ok) throw new Error('el servidor no dio opciones');
            const opciones = await res.json();
            const publicKey = {
              ...opciones,
              challenge: aBytes(opciones.challenge),
              allowCredentials: (opciones.allowCredentials || []).map((c) => ({ ...c, id: aBytes(c.id) })),
            };
            const credencial = await navigator.credentials.get({ publicKey });
            if (!credencial) throw new Error('el dispositivo no respondio');
            const r = credencial.response;
            const respuesta = {
              id: credencial.id,
              rawId: aBase64(credencial.rawId),
              type: credencial.type,
              clientExtensionResults: credencial.getClientExtensionResults ? credencial.getClientExtensionResults() : {},
              response: {
                clientDataJSON: aBase64(r.clientDataJSON),
                authenticatorData: aBase64(r.authenticatorData),
                signature: aBase64(r.signature),
                userHandle: r.userHandle ? aBase64(r.userHandle) : undefined,
              },
            };
            const comprobar = await fetch('entrar/passkeys', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ respuesta }),
            });
            const datos = await comprobar.json().catch(() => ({}));
            if (!comprobar.ok) throw new Error(datos.error || 'no se pudo comprobar');
            document.querySelector('form').submit();
          } catch (e) {
            aviso.textContent = 'No se pudo aprobar: ' + (e.message || e);
            boton.disabled = false;
          }
        });
      })();
    </script>`;

/* ------------------------------------------------------------ apps primero */
/** Todas tus apps, con los almacenes en los que han escrito. */
export function misApps({ usuario = '', apps = [], raiz = '', grupo = '', rol = 'usuario' } = {}) {
  const totalDocs = apps.reduce((s, a) => s + a.documentos, 0);
  const totalBytes = apps.reduce((s, a) => s + a.bytes, 0);

  return pagina('Tus apps', `
    <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">Tus apps</h1>
        <p class="mt-1 text-sm text-tenue">${esc(usuario)} · ${apps.length} app${apps.length === 1 ? '' : 's'} ·
          ${totalDocs} documento${totalDocs === 1 ? '' : 's'} · ${kb(totalBytes)}</p>
      </div>
    </div>

    ${apps.length ? `<div class="grid gap-3 sm:grid-cols-2">${apps.map((a) => `
      <a class="caja flex flex-col gap-2 hover:border-acento"
         href="panel/datos?folder=${encodeURIComponent(a.modulo)}${grupo ? `&grupo=${encodeURIComponent(grupo)}` : ''}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <i class="fa-solid fa-box" aria-hidden="true"></i>
              <strong class="truncate">${esc(a.nombre)}</strong>
            </div>
            <div class="mono mt-0.5 truncate text-xs text-tenue">${esc(a.modulo)}/</div>
          </div>
          <span class="shrink-0 text-acento" aria-hidden="true">→</span>
        </div>
        <div class="flex flex-wrap gap-1">
          ${a.almacenes.map((s) => `<span class="pastilla mono text-[0.7rem]">${esc(s.etiqueta)} · ${s.documentos}</span>`).join('')}
        </div>
        <div class="text-xs text-tenue">${a.documentos} documento${a.documentos === 1 ? '' : 's'} ·
          ${kb(a.bytes)}${a.ultimo ? ` · último ${cuando(a.ultimo)}` : ''}</div>
      </a>`).join('')}</div>`
      : '<div class="caja text-center text-sm text-tenue">Todavía no hay datos de ninguna app.</div>'}

    <p class="mt-6 text-xs text-tenue">Cada app escribe en su carpeta (su módulo). Dentro de cada una ves en qué
      almacenes está y puedes pasar o fusionar sus datos de uno a otro.</p>`, {
    raiz,
    lateral: { activo: 'apps', usuario, rol },
  });
}

/** Una app: sus almacenes, sus documentos y la herramienta para pasar datos entre almacenes. */
export function appDetalle({ usuario = '', app = {}, almacenes = [], raiz = '', resultado = null, error = '', rol = 'usuario' } = {}) {
  const etiquetaDe = (e) => (e ? `«${e}»` : 'por defecto');
  const r = resultado;

  return pagina(`App ${app.nombre || app.modulo}`, `
    <div class="mb-4">
      <h1 class="flex items-center gap-2 text-2xl font-semibold">
        <i class="fa-solid fa-box" aria-hidden="true"></i><span class="truncate">${esc(app.nombre || app.modulo)}</span></h1>
      <p class="mt-1 text-sm text-tenue">${esc(usuario)} ·
        <span class="mono">${esc(app.modulo)}/</span> · ${app.documentos} documento${app.documentos === 1 ? '' : 's'} ·
        ${kb(app.bytes)}</p>
    </div>

    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}
    ${r ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">
        ${r.modo === 'mover' ? 'Movido' : r.modo === 'fusionar' ? 'Fusionado' : 'Copiado'}:
        ${r.copiados} documento${r.copiados === 1 ? '' : 's'} nuevo${r.copiados === 1 ? '' : 's'},
        ${r.fusionados} fusionado${r.fusionados === 1 ? '' : 's'},
        ${r.reemplazados} reemplazado${r.reemplazados === 1 ? '' : 's'}
        ${r.saltados ? `, ${r.saltados} sin tocar` : ''}
        ${r.errores ? ` · ${r.errores} con error` : ''}
        <div class="text-xs text-tenue">de ${etiquetaDe(r.origen)} a ${etiquetaDe(r.destino)}</div>
      </div>` : ''}

    <section class="caja">
      <h2 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">Dónde está</h2>
      <ul class="divide-y divide-borde">
        ${almacenes.map((a) => `
          <li class="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <strong class="text-sm">${etiquetaDe(a.espacio)}</strong>
              <span class="mono ml-1 text-xs text-tenue">${esc(a.direccion)}</span>
              <div class="text-xs text-tenue">${a.documentos} documento${a.documentos === 1 ? '' : 's'} · ${kb(a.bytes)}</div>
            </div>
            ${a.documentos ? `<a class="boton-suave px-3 py-1 text-xs"
                 href="panel/datos?folder=${encodeURIComponent(app.modulo)}&espacio=${encodeURIComponent(a.espacio)}">Ver</a>` : ''}
          </li>`).join('')}
      </ul>
    </section>

    ${almacenes.filter((a) => a.documentos).length > 1 ? `
    <section class="caja mt-4">
      <h2 class="text-xs font-semibold uppercase tracking-wide text-tenue">Pasar datos de un almacén a otro</h2>
      <p class="mt-1 text-sm text-tenue">Para cuando te equivocaste de almacén: elige de dónde a dónde, y qué hacer
        con lo que ya exista en el destino.</p>
      <form method="post" action="panel/app/mover" class="mt-3 space-y-3"
            data-confirmar="Se tocarán datos de esta app en los dos almacenes.">
        <input type="hidden" name="app" value="${esc(app.modulo)}">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="etiqueta" for="origen">Desde</label>
            <select class="campo" id="origen" name="origen">
              ${almacenes.filter((a) => a.documentos).map((a) => `<option value="${esc(a.espacio)}">${etiquetaDe(a.espacio)} (${a.documentos})</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="etiqueta" for="destino">Hacia</label>
            <select class="campo" id="destino" name="destino">
              ${almacenes.map((a) => `<option value="${esc(a.espacio)}">${etiquetaDe(a.espacio)} (${a.documentos})</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="etiqueta" for="modo">Qué hacer</label>
          <select class="campo" id="modo" name="modo">
            <option value="fusionar">Fusionar: lo del destino manda, las listas se unen (recomendado)</option>
            <option value="reemplazar">Reemplazar: el destino se queda con lo del origen</option>
            <option value="copiar">Copiar: no borrar nada del origen</option>
            <option value="mover">Mover: copiar y después vaciar el origen</option>
          </select>
        </div>
        <button class="boton-principal">Pasar los datos</button>
      </form>
    </section>` : ''}`, {
    raiz,
    lateral: { activo: 'apps', usuario, rol },
  });
}

/** Documentos de una app dentro de un almacén concreto. */
/** Las carpetas que hay dentro de un almacén (el del usuario o el de un grupo). */
export function carpetasDeAlmacen({ usuario = '', espacio = '', grupo = '', carpetas = [], raiz = '' } = {}) {
  const dominio = raiz ? raiz.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
  const direccion = espacio ? `${grupo || usuario}+${espacio}@${dominio}` : `${grupo || usuario}@${dominio}`;
  const enlace = (c) => `panel/datos?folder=${encodeURIComponent(c.carpeta)}&espacio=${encodeURIComponent(espacio)}`
    + (grupo ? `&grupo=${encodeURIComponent(grupo)}` : '');
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(0)} kB` : `${n} B`);

  return pagina(grupo ? `Carpetas de ${grupo}` : 'Carpetas del almacén', `
    <h1 class="text-xl font-semibold">Carpetas <span class="text-tenue">en ${esc(direccion)}</span></h1>
    <p class="mt-1 text-sm text-tenue">Aquí están los datos. Cada carpeta puede tenerlos en este almacén
      o en otro; dentro se ven los documentos.</p>

    ${carpetas.length ? `<ul class="mt-4 divide-y divide-borde caja">
      ${carpetas.map((c) => `
      <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div class="min-w-0">
          <a class="mono break-all font-medium text-acento hover:underline" href="${enlace(c)}">${esc(c.carpeta)}</a>
          <p class="mt-1 text-xs text-tenue">${c.documentos} documento${c.documentos === 1 ? '' : 's'} · ${kb(c.bytes)}</p>
        </div>
        <span class="flex flex-wrap items-center gap-1">
          <a class="boton-suave px-3 py-1 text-xs" href="${enlace(c)}">Ver datos</a>
          <a class="boton-suave px-3 py-1 text-xs"
             href="panel/registro?${grupo ? `grupo=${encodeURIComponent(grupo)}&espacio=${encodeURIComponent(espacio)}` : `direccion=${encodeURIComponent(espacio ? `${usuario}+${espacio}` : usuario)}`}&carpeta=${encodeURIComponent(c.carpeta)}">Registro</a>
        </span>
      </li>`).join('')}
    </ul>` : '<div class="caja mt-4 text-sm text-tenue">Este almacén todavía no tiene carpetas.</div>'}
  `);
}

export function appDocumentos({ usuario = '', app = {}, espacio = '', docs = [], raiz = '', grupo = '', almacenes = [], subcarpetas = [], aviso = '', baseDatos = '', baseAlmacen = '', direccion = '', borrar = null, puedeBorrar = true, anonimo = false, rol = 'usuario', appPropia = '' } = {}) {
  const carpeta = String(app.modulo || '');
  const base = String(baseDatos || '');
  const segmentos = carpeta.split('/').filter(Boolean);
  /* Ruta de la raíz del almacén (sin la carpeta actual), para las migas. */
  const raizBase = String(baseAlmacen || '');
  const padre = segmentos.length > 1 ? base.split('/').slice(0, -1).join('/') : raizBase;
  /* Los hijos de la raíz cuelgan de /carpeta/; los de una carpeta, directamente. */
  const baseHijos = carpeta ? base : `${base}/carpeta`;
  const nombrePadre = segmentos.length > 1 ? segmentos[segmentos.length - 2] : (grupo || usuario);
  const enlace = (d) => `panel/datos/ver?espacio=${encodeURIComponent(espacio)}&ruta=${encodeURIComponent(d.path)}${grupo ? `&grupo=${encodeURIComponent(grupo)}` : `&usuario=${encodeURIComponent(usuario)}`}`;
  const nombreDoc = (d) => {
    const p = String(d.path || '');
    return carpeta && p.startsWith(`${carpeta}/`) ? p.slice(carpeta.length + 1) : p;
  };
  const avisos = { nombre: 'Ese nombre no vale (sin barras ni «..»).', existe: 'Ya existe algo con ese nombre.',
    carpeta: 'Carpeta creada.', borrada: 'Carpeta borrada con todo lo que tenía.', borrados: 'Documentos borrados.' };
  const zipUrl = (cual) => `panel/datos/zip?espacio=${encodeURIComponent(espacio)}&grupo=${encodeURIComponent(grupo)}&carpeta=${encodeURIComponent(cual)}`;

  return pagina(`${carpeta || (grupo || usuario)}`, `
    <div class="mb-4">
      ${anonimo ? '<div class="mb-2 flex flex-wrap items-center gap-2 text-sm"><span class="pastilla">Solo lectura · carpeta pública</span></div>' : ''}
      <div class="flex flex-wrap items-center gap-2">
        <h1 class="text-xl font-semibold break-all">${esc(carpeta || (grupo ? grupo : usuario))}</h1>
        ${carpeta && direccion ? `<a class="boton-suave px-2 py-0.5 text-xs"
           href="panel/registro?direccion=${encodeURIComponent(direccion)}&carpeta=${encodeURIComponent(carpeta)}">Registro de esta carpeta</a>` : ''}
        ${carpeta && direccion && puedeBorrar ? `<form method="post" action="panel/datos/borrar-carpeta" class="m-0"
           data-confirmar="Se borrará la carpeta ${esc(carpeta)} y todo lo que tenga dentro.">
          <input type="hidden" name="espacio" value="${esc(espacio)}">
          <input type="hidden" name="grupo" value="${esc(grupo)}">
          <input type="hidden" name="carpeta" value="${esc(carpeta)}">
          <button class="boton-peligro px-2 py-0.5 text-xs">Borrar esta carpeta</button>
        </form>` : ''}
        ${borrar && !carpeta ? `<form method="post" action="panel/grupo/almacen/borrar" class="m-0"
           data-confirmar="${esc(borrar.texto)}">
          <input type="hidden" name="grupo" value="${esc(borrar.grupo)}">
          <input type="hidden" name="espacio" value="${esc(borrar.espacio)}">
          <button class="boton-peligro px-2 py-0.5 text-xs">${esc(borrar.etiqueta)}</button>
        </form>` : ''}
      </div>
      <p class="mt-1 text-sm text-tenue">${esc(grupo ? `Almacén · ${grupo}${espacio ? '+' + espacio : ''}` : usuario)}${espacio ? ` · almacén «${esc(espacio)}»` : ''}</p>
      ${almacenes.length > 1 ? `<div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span class="text-tenue">Está en:</span>
        ${almacenes.map((a) => `<a class="pastilla ${a.activo ? 'pastilla-bien' : ''} mono"
            href="${esc(a.url || `panel/datos?folder=${encodeURIComponent(carpeta)}&espacio=${encodeURIComponent(a.espacio)}`)}"
            >${esc(a.espacio || 'por defecto')} · ${a.docs} doc${a.docs === 1 ? '' : 's'}</a>`).join('')}
      </div>` : ''}
      <div class="mt-2 flex flex-wrap items-center gap-1 text-xs">
        <a class="text-acento hover:underline" href="${esc(raizBase || base || 'panel')}">${esc(grupo || usuario)}</a>
        ${segmentos.map((s, i) => {
          const hasta = `${raizBase}/carpeta/${segmentos.slice(0, i + 1).map(encodeURIComponent).join('/')}`;
          return `<span class="text-tenue">/</span> <a class="text-acento hover:underline mono" href="${esc(hasta)}">${esc(s)}</a>`;
        }).join('')}
      </div>
    </div>

    ${aviso ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(avisos[aviso] || 'No se pudo hacer.')}</div>` : ''}

    ${!anonimo && puedeBorrar ? `<section class="caja mb-3">
      <div class="flex flex-wrap items-end gap-4">
        ${carpeta ? `<form method="post" action="panel/datos/nuevo" class="flex flex-wrap items-end gap-2">
          <input type="hidden" name="espacio" value="${esc(espacio)}">
          <input type="hidden" name="grupo" value="${esc(grupo)}">
          <input type="hidden" name="carpeta" value="${esc(carpeta)}">
          <div>
            <label class="etiqueta" for="nuevo-nombre">Nuevo fichero</label>
            <input class="campo" id="nuevo-nombre" name="nombre" placeholder="nota.txt" required>
          </div>
          <button class="boton-suave px-3 py-1 text-xs">Crear</button>
        </form>` : ''}
        <form method="post" action="panel/datos/carpeta" class="flex flex-wrap items-end gap-2">
          <input type="hidden" name="espacio" value="${esc(espacio)}">
          <input type="hidden" name="grupo" value="${esc(grupo)}">
          <input type="hidden" name="carpeta" value="${esc(carpeta)}">
          <div>
            <label class="etiqueta" for="nueva-carpeta">Nueva carpeta</label>
            <input class="campo" id="nueva-carpeta" name="nombre" placeholder="viajes" required>
          </div>
          <button class="boton-suave px-3 py-1 text-xs">Crear carpeta</button>
        </form>
        <div class="flex flex-wrap items-end gap-2">
          <a class="boton-suave px-3 py-1 text-xs" href="${zipUrl(carpeta)}"
             title="Descargar esta carpeta con sus subcarpetas en un ZIP">
            <i class="fa-solid fa-download" aria-hidden="true"></i> Descargar ZIP</a>
          <label class="boton-suave cursor-pointer px-3 py-1 text-xs"
                 title="Sube un ZIP y se descomprime en esta carpeta">
            <i class="fa-solid fa-upload" aria-hidden="true"></i> Subir ZIP
            <input type="file" accept=".zip,application/zip" class="sr-only" data-subir-zip data-url="${zipUrl(carpeta)}">
          </label>
        </div>
      </div>
      <p class="mt-1 text-xs text-tenue">${carpeta ? 'El fichero se crea vacío y se abre para editarlo.' : 'En la raíz del almacén solo se crean carpetas; los ficheros, dentro de una carpeta.'}</p>
    </section>` : ''}

    <section class="caja">
      <ul class="divide-y divide-borde">
        ${segmentos.length ? `<li class="flex flex-wrap items-center justify-between gap-2 py-2">
          <a class="flex items-center gap-2 text-sm font-medium text-acento hover:underline" href="${esc(padre)}">
            <i class="fa-solid fa-arrow-up" aria-hidden="true"></i><span>Subir a la carpeta</span>
            <span class="mono text-xs text-tenue">${esc(nombrePadre)}</span></a>
        </li>` : ''}
        ${subcarpetas.map((sub) => {
          const rutaSub = carpeta ? `${carpeta}/${sub}` : sub;
          return `<li class="flex flex-wrap items-center justify-between gap-2 py-2">
          <a class="flex items-center gap-2 text-sm font-medium text-acento hover:underline"
             href="${esc(baseHijos)}/${encodeURIComponent(sub)}">
            <i class="fa-solid fa-folder" aria-hidden="true"></i><span class="mono break-all">${esc(sub)}</span>
          </a>
          <div class="flex flex-wrap items-center gap-2">
            ${!anonimo ? `<a class="boton-suave px-2 py-0.5 text-xs" href="${zipUrl(rutaSub)}"
               title="Descargar esta carpeta con sus subcarpetas en un ZIP">
              <i class="fa-solid fa-download" aria-hidden="true"></i> ZIP</a>` : ''}
            ${!anonimo && puedeBorrar ? `<label class="boton-suave cursor-pointer px-2 py-0.5 text-xs"
                   title="Sube un ZIP y se descomprime en esta carpeta">
              <i class="fa-solid fa-upload" aria-hidden="true"></i> Subir ZIP
              <input type="file" accept=".zip,application/zip" class="sr-only" data-subir-zip data-url="${zipUrl(rutaSub)}">
            </label>` : ''}
            ${direccion ? `<a class="boton-suave px-2 py-0.5 text-xs"
               href="panel/registro?direccion=${encodeURIComponent(direccion)}&carpeta=${encodeURIComponent(rutaSub)}">Registro</a>` : ''}
            ${direccion && puedeBorrar ? `<form method="post" action="panel/datos/borrar-carpeta" class="m-0"
               data-confirmar="Se borrará la carpeta ${esc(rutaSub)} y todo lo que tenga dentro.">
              <input type="hidden" name="espacio" value="${esc(espacio)}">
              <input type="hidden" name="grupo" value="${esc(grupo)}">
              <input type="hidden" name="carpeta" value="${esc(rutaSub)}">
              <button class="boton-peligro px-2 py-0.5 text-xs">Borrar</button>
            </form>` : ''}
          </div>
        </li>`;
        }).join('')}
        ${docs.length ? docs.sort((a, b) => a.path.localeCompare(b.path, 'es')).map((d) => `
        <li class="flex flex-wrap items-center justify-between gap-2 py-2">
          <div class="min-w-0">
            ${anonimo ? '' : `<input type="checkbox" class="sel-doc mr-1 align-middle" value="${esc(d.path)}" aria-label="Seleccionar ${esc(d.path)}">`}
            <a class="mono text-sm text-acento hover:underline" href="${enlace(d)}"
               title="${esc(d.path)}">${esc(nombreDoc(d))}</a>
            <span class="text-xs text-tenue"> · ${esc(d.tipo || '')} · ${kb(d.tamano || 0)}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a class="boton-suave px-3 py-1 text-xs" href="${enlace(d)}">${anonimo ? 'Ver' : 'Ver / editar'}</a>
            ${anonimo ? '' : `<form method="post" action="panel/datos/borrar" class="m-0"
                  data-confirmar="Se borrará ${esc(d.path)}.">
              <input type="hidden" name="espacio" value="${esc(espacio)}">
              <input type="hidden" name="grupo" value="${esc(grupo)}">
              <input type="hidden" name="ruta" value="${esc(d.path)}">
              <button class="boton-peligro px-3 py-1 text-xs">Borrar</button>
            </form>`}
          </div>
        </li>`).join('') : ''}
        ${!subcarpetas.length && !docs.length ? `<li class="py-6 text-center text-sm text-tenue">Esta carpeta está vacía.</li>` : ''}
      </ul>
      ${docs.length && !anonimo ? `<div class="mt-3 flex flex-wrap items-center gap-3 border-t border-borde pt-3">
        <label class="flex items-center gap-1 text-xs text-tenue">
          <input type="checkbox" id="sel-todos"> Seleccionar todos</label>
        <button type="button" id="borrar-sel" class="boton-peligro px-3 py-1 text-xs">Borrar seleccionados</button>
      </div>` : ''}
    </section>
    <script>
    (function () {
      var todos = document.getElementById('sel-todos');
      var boton = document.getElementById('borrar-sel');
      var casillas = function () { return document.querySelectorAll('.sel-doc'); };
      if (todos) todos.addEventListener('change', function () {
        casillas().forEach(function (c) { c.checked = todos.checked; });
      });
      var armadoSel = false;
      if (boton) boton.addEventListener('click', function () {
        var rutas = Array.prototype.filter.call(casillas(), function (c) { return c.checked; })
          .map(function (c) { return c.value; });
        if (!rutas.length) { alert('Marca algun fichero primero.'); return; }
        if (!armadoSel) {
          armadoSel = true;
          boton.textContent = '¿Borrar ' + rutas.length + ' fichero' + (rutas.length === 1 ? '' : 's') + '? Pulsa otra vez';
          setTimeout(function () { armadoSel = false; boton.textContent = 'Borrar seleccionados'; }, 8000);
          return;
        }
        armadoSel = false;
        var f = document.createElement('form');
        f.method = 'post'; f.action = 'panel/datos/borrar-varios';
        var pon = function (n, v) { var i = document.createElement('input'); i.type = 'hidden'; i.name = n; i.value = v; f.appendChild(i); };
        pon('espacio', ${JSON.stringify(espacio)}); pon('grupo', ${JSON.stringify(grupo)}); pon('carpeta', ${JSON.stringify(carpeta)});
        rutas.forEach(function (r) { pon('rutas', r); });
        document.body.appendChild(f); f.submit();
      });
    })();
    </script>
    <script src="carpetas.js${sufijoCss()}" defer></script>`, {
    raiz,
    lateral: anonimo ? null : (appPropia
      ? { modo: 'app', activo: 'datos', usuario, rol, app: appPropia }
      : { activo: 'datos', usuario, rol }),
  });
}

/* ------------------------------------------------------- almacenes compartidos */
/**
 * Grupos: todos los miembros leen todos los almacenes del grupo; escribir solo lo hace
 * quien el creador de ese almacén haya autorizado. Cualquier miembro crea almacenes.
 */
export function grupos({ usuario = '', grupos = [], cuentas = [], raiz = '', aviso = '', error = '', rol = 'usuario' } = {}) {
  const tarjeta = (g) => {
    const soyCreador = g.creador === usuario;
    const almacenes = Object.entries(g.almacenes || {});
    const otros = cuentas.filter((u) => !g.miembros.includes(u));
    /* Quién puede crear almacenes nuevos: el creador y, de los miembros, todos salvo que
       el creador haya puesto una lista (campo «crear»). */
    const permitidosCrear = g.crear === undefined ? g.miembros : (g.crear || []);
    const puedeCrear = (m) => m === g.creador || (g.miembros.includes(m) && permitidosCrear.includes(m));
    const yoPuedoCrear = puedeCrear(usuario);

    const filaAlmacen = ([espacio, datos]) => {
      const direccion = espacio ? `${g.nombre}+${espacio}@${g.dominio}` : `${g.nombre}@${g.dominio}`;
      const mio = datos.creador === usuario;
      const escriben = datos.escritura || [];
      const abierto = datos.abierto || 'nadie';
      const dirCorta = espacio ? `${g.nombre}+${espacio}` : g.nombre;
      const usan = (datos.usuarios && datos.usuarios.todos) || [];
      const puedeEscribir = escriben.includes(usuario) || abierto === 'escritura';
      const etiquetaApertura = abierto === 'escritura' ? 'cualquiera puede leer y escribir'
        : abierto === 'lectura' ? 'cualquiera puede leer' : 'solo miembros del grupo';
      return `
      <li class="py-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="mono text-sm">${esc(direccion)}</span>
            <button type="button" class="boton-suave px-2 py-0.5 text-xs"
                    data-copiar="${esc(direccion)}"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar</button>
            ${espacio ? '' : '<span class="pastilla ml-1">de por defecto</span>'}
            ${mio ? '<span class="pastilla ml-1">lo creaste tú</span>' : ''}
            <div class="text-xs text-tenue">creado por ${esc(datos.creador)} ·
              escriben: ${escriben.length ? escriben.map((u) => `<span class="mono">${esc(u)}</span>`).join(', ') : 'nadie'}</div>
            ${espacio && (mio || soyCreador) ? `<form method="post" action="panel/grupo/espacio/renombrar" class="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="grupo" value="${esc(g.nombre)}">
              <input type="hidden" name="espacio" value="${esc(espacio)}">
              <div>
                <label class="etiqueta" for="er-${esc(g.nombre)}-${esc(espacio)}">Renombrar almacén</label>
                <input class="campo px-2 py-1 text-xs font-mono" id="er-${esc(g.nombre)}-${esc(espacio)}" name="nombre"
                       value="${esc(espacio)}" required pattern="[a-z0-9][a-z0-9._-]{0,31}" autocomplete="off">
              </div>
              <button class="boton-suave px-2 py-0.5 text-xs">Renombrar</button>
            </form>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-1">
            <a class="boton-suave px-2 py-0.5 text-xs"
               href="datos/grupo/${encodeURIComponent(g.nombre)}${espacio ? '/espacio/' + encodeURIComponent(espacio) : ''}">Ver datos</a>
            <a class="boton-suave px-2 py-0.5 text-xs"
               href="panel/registro?direccion=${encodeURIComponent(dirCorta)}">Registro</a>
            <a class="boton-suave px-2 py-0.5 text-xs" title="Descargar copia JSON de este almacén"
               href="panel/grupo/exportar?grupo=${encodeURIComponent(g.nombre)}&amp;espacio=${encodeURIComponent(espacio)}">
              <i class="fa-solid fa-download" aria-hidden="true"></i> Exportar</a>
            ${puedeEscribir ? `<label class="boton-suave cursor-pointer px-2 py-0.5 text-xs"
                   title="Importar una copia: añade lo que falte sin pisar lo que ya existe">
              <i class="fa-solid fa-upload" aria-hidden="true"></i> Importar
              <input type="file" accept="application/json,.json" class="sr-only" data-importar
                     data-tipo="grupo" data-grupo="${esc(g.nombre)}" data-espacio="${esc(espacio)}">
            </label>` : ''}
            ${mio ? `<form method="post" action="panel/grupo/almacen/borrar" class="m-0"
              data-confirmar="${espacio ? 'Se borrará este almacén del grupo y sus datos.' : 'Es el almacén por defecto: se borrará el grupo entero, con todos sus almacenes y datos.'}">
              <input type="hidden" name="grupo" value="${esc(g.nombre)}">
              <input type="hidden" name="espacio" value="${esc(espacio)}">
              <button class="boton-peligro px-2 py-0.5 text-xs">${espacio ? 'Borrar' : 'Borrar grupo'}</button>
            </form>` : ''}
          </div>
        </div>
        <div class="mt-2 rounded-lg border border-borde bg-superficie-2 px-3 py-2">
          ${mio ? `<form method="post" action="panel/grupo/abierto" class="m-0 flex flex-wrap items-center gap-2">
            <input type="hidden" name="grupo" value="${esc(g.nombre)}">
            <input type="hidden" name="espacio" value="${esc(espacio)}">
            <label class="text-xs text-tenue">Quién puede entrar:</label>
            <select name="abierto" class="campo px-2 py-1 text-xs">
              <option value="nadie"${abierto === 'nadie' ? ' selected' : ''}>Solo miembros del grupo</option>
              <option value="lectura"${abierto === 'lectura' ? ' selected' : ''}>Cualquier cuenta: solo leer</option>
              <option value="escritura"${abierto === 'escritura' ? ' selected' : ''}>Cualquier cuenta: leer y escribir</option>
            </select>
            <button class="boton-suave px-2 py-0.5 text-xs">Guardar</button>
          </form>
          <p class="mt-1 text-xs text-tenue">«Cualquier cuenta» es cualquiera de este servidor, y tiene que
            entrar con su contraseña o passkey para autorizar la app. Aquí verás quién la ha autorizado.</p>`
          : `<p class="text-xs text-tenue">Quién puede entrar: <strong>${esc(etiquetaApertura)}</strong></p>`}
          <p class="mt-1 text-xs text-tenue">Usado por:
            ${usan.length ? usan.map((u) => `<span class="mono">${esc(u)}</span>`).join(', ')
              : '<span class="text-tenue">nadie de momento (ninguna app autorizada por una cuenta)</span>'}</p>
        </div>
        ${mio ? `<details class="mt-2">
          <summary class="cursor-pointer text-xs text-acento">Quién puede escribir aquí</summary>
          <ul class="mt-2 space-y-1">
            ${g.miembros.map((m) => `
              <li class="flex items-center justify-between gap-2 text-sm">
                <span class="mono">${esc(m)}</span>
                <form method="post" action="panel/grupo/escritura" class="m-0">
                  <input type="hidden" name="grupo" value="${esc(g.nombre)}">
                  <input type="hidden" name="espacio" value="${esc(espacio)}">
                  <input type="hidden" name="miembro" value="${esc(m)}">
                  <input type="hidden" name="si" value="${escriben.includes(m) ? '0' : '1'}">
                  <button class="boton-suave px-2 py-0.5 text-xs">
                    ${escriben.includes(m) ? 'Quitar escritura' : 'Dar escritura'}</button>
                </form>
              </li>`).join('')}
          </ul>
        </details>` : ''}
      </li>`;
    };

    return `
    <section class="caja mt-4">
      <div class="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 class="flex items-center gap-2 font-semibold">
            <i class="fa-solid fa-users" aria-hidden="true"></i><span class="mono">${esc(g.nombre)}</span></h2>
          <div class="mt-1 flex flex-wrap items-center gap-2">
            <span class="mono text-sm">${esc(g.nombre)}@${esc(g.dominio)}</span>
            <button type="button" class="boton-suave px-2 py-0.5 text-xs"
                    data-copiar="${esc(g.nombre)}@${esc(g.dominio)}"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar</button>
          </div>
          <div class="text-xs text-tenue">creado por ${esc(g.creador)} · ${g.miembros.length} miembros ·
            todos leen todos sus almacenes</div>
        </div>
        ${soyCreador ? `<form method="post" action="panel/grupo/borrar" class="m-0"
              data-confirmar="Se borrará el grupo, sus almacenes y sus datos.">
          <input type="hidden" name="grupo" value="${esc(g.nombre)}">
          <button class="boton-peligro px-3 py-1 text-xs">Borrar grupo</button>
        </form>` : ''}
      </div>

      ${soyCreador ? `<details class="mb-3">
        <summary class="cursor-pointer text-xs text-acento">Cambiar nombre del grupo</summary>
        <form method="post" action="panel/grupo/renombrar" class="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="grupo" value="${esc(g.nombre)}">
          <div>
            <label class="etiqueta" for="rg-${esc(g.nombre)}">Nuevo nombre</label>
            <input class="campo px-2 py-1 text-xs font-mono" id="rg-${esc(g.nombre)}" name="nombre"
                   value="${esc(g.nombre)}" required pattern="[a-z0-9][a-z0-9._-]{1,31}" autocomplete="off">
          </div>
          <button class="boton-suave px-2 py-0.5 text-xs">Renombrar grupo</button>
        </form>
        <p class="mt-1 text-xs text-tenue">Cambia también la dirección de todos sus almacenes; las conexiones se actualizan solas.</p>
      </details>` : ''}
      <div class="mb-3 flex flex-wrap gap-2" role="tablist">
        <button type="button" role="tab" data-pestana="carpetas" data-grupo="${esc(g.nombre)}"
                class="boton-suave px-3 py-1 text-xs">Carpetas (${almacenes.length})</button>
        <button type="button" role="tab" data-pestana="apps" data-grupo="${esc(g.nombre)}"
                class="boton-suave px-3 py-1 text-xs">Apps (${(g.apps || []).length})</button>
        <a class="boton-suave px-3 py-1 text-xs"
           href="panel/registro?grupo=${encodeURIComponent(g.nombre)}">Registro</a>
      </div>

      <div data-panel="carpetas" data-grupo="${esc(g.nombre)}">
      <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-tenue">Almacenes</h3>
      <ul class="divide-y divide-borde">${almacenes.map(filaAlmacen).join('')}</ul>

      ${yoPuedoCrear ? `<form method="post" action="panel/grupo/espacio" class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <input type="hidden" name="grupo" value="${esc(g.nombre)}">
        <div class="sm:max-w-[16rem]">
          <label class="etiqueta" for="e-${esc(g.nombre)}">Crear un almacén en el grupo</label>
          <input class="campo font-mono" id="e-${esc(g.nombre)}" name="espacio" placeholder="trabajo"
                 pattern="[a-z0-9][a-z0-9._-]{0,31}" required>
        </div>
        <button class="boton-suave">Crear almacén</button>
      </form>` : `<p class="mt-3 text-xs text-tenue">Solo el creador del grupo y los miembros que él
        autorice pueden crear almacenes nuevos.</p>`}

      </div>

      <div data-panel="apps" data-grupo="${esc(g.nombre)}" class="hidden">
        ${(g.apps || []).length ? `<ul class="divide-y divide-borde">
          ${(g.apps || []).map((a) => `
          <li class="py-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="break-all text-sm font-medium">${esc(a.nombre || a.app)}</div>
                <div class="mt-1 text-xs text-tenue">
                  <span class="mono">${esc(a.scope)}</span>
                  ${a.espacio !== undefined ? ` · almacén <span class="mono">${esc(a.espacio || '(por defecto)')}</span>` : ''}
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1">
                <form method="post" action="panel/grupo/revocar" class="m-0"
                      data-confirmar="Se desconectará ${esc(a.nombre || a.app).replace(/'/g, '')}. Tendrá que pedir permiso otra vez.">
                  <input type="hidden" name="grupo" value="${esc(g.nombre)}">
                  <input type="hidden" name="ids" value="${a.ids.join(',')}">
                  <button class="boton-peligro px-2 py-0.5 text-xs">Desconectar</button>
                </form>
              </div>
            </div>
            <ul class="mt-2 space-y-1">
              ${(a.conexiones || []).map((d) => `
              <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-borde px-2 py-1">
                <span class="text-xs"><span class="mono">${esc(d.dispositivo || 'dispositivo sin nombre')}</span>
                  <span class="text-tenue"> · ${esc(String(d.creado || '').slice(0, 10))}
                    · ${d.aprobadoPor
                      ? `conectada por <span class="mono">${esc(d.aprobadoPor)}</span>`
                      : 'sin usuario anotado (autorizada antes de v0.65)'}</span></span>
                ${(a.conexiones || []).length > 1 ? `<form method="post" action="panel/grupo/revocar" class="m-0">
                  <input type="hidden" name="grupo" value="${esc(g.nombre)}">
                  <input type="hidden" name="ids" value="${esc(d.id)}">
                  <button class="boton-suave px-2 py-0.5 text-xs">Quitar</button></form>` : ''}
                <a class="text-xs text-acento underline"
                   href="panel/registro?grupo=${encodeURIComponent(g.nombre)}&conexion=${encodeURIComponent(d.id)}">Registro</a>
              </li>`).join('')}
            </ul>
          </li>`).join('')}
        </ul>` : '<p class="py-3 text-sm text-tenue">Ninguna app conectada a los almacenes del grupo.</p>'}
      </div>

      <h3 class="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-tenue">Miembros</h3>
      <p class="mb-2 text-xs text-tenue">Quien entra en el grupo <strong>lee todos sus almacenes</strong>.
        Para que además escriba, hay que darle escritura en cada almacén, en la tarjeta del almacén.</p>
      <div class="flex flex-wrap gap-1">
        ${g.miembros.map((m) => `<span class="pastilla mono">${esc(m)}${m === g.creador ? ' · creador' : ''}${
          soyCreador && m !== g.creador ? `<form method="post" action="panel/grupo/miembro" class="m-0 inline">
            <input type="hidden" name="grupo" value="${esc(g.nombre)}"><input type="hidden" name="miembro" value="${esc(m)}">
            <input type="hidden" name="accion" value="quitar">
            <button class="boton-peligro ml-1 px-1 py-0 text-[10px]">quitar</button></form>` : ''}</span>`).join('')}
      </div>

      <div class="mt-3 rounded-lg border border-borde bg-superficie-2 px-3 py-2">
        <p class="text-xs text-tenue">Pueden crear almacenes nuevos:
          ${[g.creador, ...g.miembros.filter((m) => m !== g.creador && puedeCrear(m))]
            .map((m) => `<span class="mono">${esc(m)}</span>`).join(', ')}
          ${g.miembros.some((m) => m !== g.creador && !puedeCrear(m))
            ? ` · no pueden: ${g.miembros.filter((m) => m !== g.creador && !puedeCrear(m)).map((m) => `<span class="mono">${esc(m)}</span>`).join(', ')}` : ''}</p>
        ${soyCreador && g.miembros.filter((m) => m !== g.creador).length ? `<div class="mt-2 flex flex-wrap gap-1">
          ${g.miembros.filter((m) => m !== g.creador).map((m) => `<form method="post" action="panel/grupo/crear" class="m-0">
            <input type="hidden" name="grupo" value="${esc(g.nombre)}">
            <input type="hidden" name="miembro" value="${esc(m)}">
            <input type="hidden" name="si" value="${puedeCrear(m) ? '0' : '1'}">
            <button class="boton-suave px-2 py-0.5 text-xs">${puedeCrear(m)
              ? `Quitar crear a ${esc(m)}` : `Dejar crear a ${esc(m)}`}</button>
          </form>`).join('')}
        </div>` : ''}
      </div>

      ${soyCreador && otros.length ? `<form method="post" action="panel/grupo/miembro" class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="grupo" value="${esc(g.nombre)}">
        <input type="hidden" name="accion" value="dentro">
        <div class="sm:max-w-[12rem]">
          <label class="etiqueta" for="m-${esc(g.nombre)}">Añadir miembro</label>
          <select class="campo font-mono" id="m-${esc(g.nombre)}" name="miembro">
            ${otros.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}
          </select>
        </div>
        <button class="boton-suave">Añadir al grupo</button>
      </form>` : ''}
      ${soyCreador && !otros.length ? `<p class="mt-3 rounded-lg border border-borde px-3 py-2 text-sm text-tenue">
        No hay otras cuentas en el servidor todavía. Crea una en
        <a class="text-acento hover:underline" href="admin">Administración</a> y aquí podrás añadirla.
      </p>` : ''}
      ${soyCreador ? '' : '<p class="mt-2 text-xs text-tenue">Solo quien creó el grupo añade o quita miembros.</p>'}
    </section>`;
  };

  const scriptCopiar = `<script>
    (function () {
      function copia(texto) {
        if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(texto);
        return new Promise(function (listo, fallo) {
          var campo = document.createElement('textarea');
          campo.value = texto;
          campo.style.position = 'fixed';
          campo.style.opacity = '0';
          document.body.appendChild(campo);
          campo.select();
          try { document.execCommand('copy') ? listo() : fallo(new Error('no')); } catch (e) { fallo(e); }
          campo.remove();
        });
      }
      document.querySelectorAll('[data-pestana]').forEach(function (boton) {
        boton.addEventListener('click', function () {
          var grupo = boton.dataset.grupo;
          var cual = boton.dataset.pestana;
          document.querySelectorAll('[data-panel]').forEach(function (panel) {
            if (panel.dataset.grupo !== grupo) return;
            panel.classList.toggle('hidden', panel.dataset.panel !== cual);
          });
          document.querySelectorAll('[data-pestana]').forEach(function (otro) {
            if (otro.dataset.grupo !== grupo) return;
            otro.classList.toggle('boton-activo', otro.dataset.pestana === cual);
          });
        });
      });

      document.querySelectorAll('[data-copiar]').forEach(function (boton) {
        boton.addEventListener('click', function () {
          var texto = boton.dataset.copiar || '';
          var antes = boton.textContent;
          copia(texto).then(function () {
            boton.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Copiada';
            setTimeout(function () { boton.textContent = antes; }, 1600);
          }).catch(function () {
            boton.innerHTML = '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Copia a mano';
            prompt('Copia la dirección', texto);
            setTimeout(function () { boton.textContent = antes; }, 1600);
          });
        });
      });
      document.querySelectorAll('[data-pestana="carpetas"]').forEach(function (boton) {
        boton.classList.add('boton-activo');
      });
    })();
  </script>`;

  return pagina('Almacenes compartidos', `
    <div class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">Almacenes compartidos</h1>
        <p class="mt-1 text-sm text-tenue">Un grupo es una dirección más (<span class="mono">grupo@${esc(grupos[0]?.dominio || 'servidor')}</span>).
          Todos sus miembros leen todos sus almacenes; para escribir hace falta que el creador del almacén lo conceda.</p>
      </div>
    </div>

    ${aviso ? `<div class="mb-3 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(aviso)}</div>` : ''}
    ${error ? `<div class="mb-3 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

    <section class="caja">
      <h2 class="font-semibold">Crear un grupo</h2>
      <p class="mt-1 text-sm text-tenue">El nombre no puede coincidir con el de una cuenta ni con otro grupo.</p>
      <form method="post" action="panel/grupo" class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <div class="sm:max-w-[16rem]">
          <label class="etiqueta" for="grupo-nuevo">Nombre del grupo</label>
          <input class="campo font-mono" id="grupo-nuevo" name="grupo" required
                 pattern="[a-z0-9][a-z0-9._-]{0,31}" placeholder="familia">
        </div>
        <button class="boton-principal">Crear grupo</button>
      </form>
    </section>

    ${grupos.length ? grupos.map(tarjeta).join('') : '<div class="caja mt-4 text-center text-sm text-tenue">Todavía no estás en ningún grupo.</div>'}
    ${scriptCopiar}
    <script src="importar.js${sufijoCss()}" defer></script>`, {
    raiz,
    lateral: { activo: 'grupos', usuario, rol },
  });
}

export { kb, esc };

/* ------------------------------------------------------ registro de operaciones */
/**
 * Últimas operaciones de escritura de un almacén: quién, con qué app y sobre qué ruta.
 * Se guardan las 300 últimas; las de borrar van marcadas para verlas de un vistazo.
 */
export function registro({ usuario = '', direccion = '', nombre = '', ops = [], raiz = '', limite = 300, conAlmacen = false, filtros = {}, opciones = {}, base = {}, rol = 'usuario', appPropia = '' } = {}) {
  const extra = conAlmacen ? '<th class="pr-2">Almacén</th>' : '';
  const celdaAlmacen = (o) => (conAlmacen ? `<td class="py-1 pr-2 text-xs mono">${esc(o.direccion || '')}</td>` : '');
  const colores = {
    borrar: 'text-peligro font-semibold', 'borrar carpeta': 'text-peligro font-semibold',
    'borrar almacén': 'text-peligro font-semibold', guardar: 'text-texto', importar: 'text-acento',
  };
  const cuandoDe = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '').replace('T', ' ').slice(0, 16);
    try {
      return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Madrid' }).format(d);
    } catch { return String(iso || '').replace('T', ' ').slice(0, 16); }
  };
  const hayFiltro = Object.values(filtros).some(Boolean);
  const conBase = (mas = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...base, ...mas })) if (v) p.set(k, v);
    return `panel/registro?${p.toString()}`;
  };
  const sel = (campo, etiqueta, actual, lista) => `
    <label class="flex w-full flex-col gap-1 text-xs text-tenue sm:w-auto">${etiqueta}
      <select name="${campo}" class="campo w-full px-2 py-1 text-xs sm:w-auto">
        <option value="">Cualquiera</option>
        ${lista.map((o) => `<option value="${esc(o.valor)}"${o.valor === actual ? ' selected' : ''}>${esc(o.texto)}</option>`).join('')}
      </select>
    </label>`;
  const formFiltros = `
    <form method="get" action="panel/registro" class="mt-3 flex flex-wrap items-end gap-2">
      ${Object.entries(base).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}
      ${sel('carpeta', 'Carpeta', filtros.carpeta || '', (opciones.carpetas || []).map((c) => ({ valor: c, texto: c })))}
      ${sel('app', 'App', filtros.app || '', (opciones.apps || []).map((a) => ({ valor: a, texto: a })))}
      ${sel('conexion', 'Conexión', filtros.conexion || '', (opciones.conexiones || []).map((c) => ({ valor: c.id, texto: c.texto })))}
      ${sel('quien', 'Quién', filtros.quien || '', (opciones.quienes || []).map((u) => ({ valor: u, texto: u })))}
      <button class="boton-suave px-3 py-1 text-xs">Filtrar</button>
      ${hayFiltro ? `<a class="text-xs text-acento underline" href="${esc(conBase())}">Quitar filtros</a>` : ''}
    </form>`;

  const filas = ops.length ? ops.map((o) => {
    const cuando = cuandoDe(o.fecha);
    const quiEn = o.quien || (o.app === 'panel' ? usuario : '—');
    const conexion = o.dispositivo || o.conexion
      ? `<td class="py-1 pr-2 text-xs text-tenue">${esc(o.dispositivo || '')}${o.dispositivo && o.conexion ? ' · ' : ''}${esc(String(o.conexion || '').slice(0, 6))}</td>`
      : '';
    return `
      <tr class="border-t border-borde">
        <td class="whitespace-nowrap py-1 pr-2 text-xs text-tenue">${esc(cuando)}</td>
        ${celdaAlmacen(o)}
        <td class="py-1 pr-2 text-xs mono">${esc(quiEn)}</td>
        <td class="py-1 pr-2 text-xs">${esc(o.app || '')}</td>
        ${conexion}
        <td class="py-1 pr-2 text-xs ${colores[o.accion] || ''}">${esc(o.accion || '')}</td>
        <td class="py-1 text-xs mono break-all">${esc(o.ruta || '')}</td>
      </tr>`;
  }).join('') : `<tr><td colspan="${conAlmacen ? 7 : 6}" class="py-6 text-center text-sm text-tenue">
      ${hayFiltro ? 'Ninguna operación con esos filtros.' : 'Todavía no hay operaciones anotadas en este almacén.'}</td></tr>`;

  /* En el móvil, una tarjeta por operación en vez de una tabla de seis columnas. */
  const tarjetas = ops.length ? ops.map((o) => {
    const cuando = cuandoDe(o.fecha);
    const quiEn = o.quien || (o.app === 'panel' ? usuario : '—');
    const conexion = o.dispositivo || o.conexion
      ? `<div class="mt-1 text-xs text-tenue">Conexión: <span class="mono">${esc(o.dispositivo || 'sin nombre')}</span>${o.conexion ? ` · <span class="mono">${esc(String(o.conexion).slice(0, 8))}</span>` : ''}</div>`
      : '';
    return `
      <li class="rounded-lg border border-borde px-3 py-2">
        <div class="flex items-start justify-between gap-2">
          <span class="text-xs text-tenue">${esc(cuando)}</span>
          <span class="text-xs ${colores[o.accion] || 'text-tenue'}">${esc(o.accion || '')}</span>
        </div>
        <div class="mt-1 break-all font-mono text-sm">${esc(o.ruta || '')}</div>
        <div class="mt-1 text-xs text-tenue">${conAlmacen ? `Almacén: <span class="mono">${esc(o.direccion || '')}</span> · ` : ''}Quién: <span class="mono">${esc(quiEn)}</span> · App: ${esc(o.app || '')}</div>
        ${conexion}
      </li>`;
  }).join('') : '';

  return pagina('Registro de operaciones', `
  <section class="caja">
    <div class="mb-1 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="font-semibold">Registro de operaciones</h2>
        <p class="text-sm text-tenue"><span class="mono">${esc(nombre || direccion)}</span>
          · las ${limite} últimas escrituras y borrados${hayFiltro ? ' (filtrado)' : ''}</p>
      </div>
      <div class="flex flex-wrap gap-1">
        <a class="boton-suave px-2 py-0.5 text-xs" href="${esc(conBase())}">Ver todo</a>
      </div>
    </div>
    <p class="mt-1 text-xs text-tenue">«Quién» es la cuenta que autorizó la app (o la que hizo la operación
      desde el panel). Las de borrar salen en rojo. Se guardan las 300 últimas por almacén.</p>
    ${formFiltros}
    <div class="mt-3 hidden overflow-x-auto sm:block">
      <table class="w-full text-left">
        <thead><tr class="text-xs uppercase tracking-wide text-tenue">
          <th class="pr-2">Cuándo</th>${extra}<th class="pr-2">Quién</th><th class="pr-2">App</th>
          <th class="pr-2">Conexión</th><th class="pr-2">Acción</th><th>Ruta</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    ${ops.length ? `<ul class="mt-3 space-y-2 sm:hidden">${tarjetas}</ul>` : `<p class="mt-4 text-center text-sm text-tenue">${hayFiltro ? 'Ninguna operación con esos filtros.' : 'Todavía no hay operaciones anotadas en este almacén.'}</p>`}
  </section>`, {
    raiz,
    lateral: appPropia
      ? { modo: 'app', activo: 'registro', usuario, rol, app: appPropia }
      : rol === 'admin' && !direccion
        ? { activo: 'admin-registro', usuario, rol }
        : { activo: 'datos', usuario, rol },
  });
}

/* ------------------------------------------------------------------ buzón */
/** Fecha corta de un correo en hora de España. */
function fechaDeCorreo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '').slice(0, 16).replace('T', ' ');
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
      hour12: false, timeZone: 'Europe/Madrid',
    }).format(d);
  } catch { return String(iso || '').replace('T', ' ').slice(0, 16); }
}

/** Administrador → Correo entrante: la cuenta externa de la que se recoge el correo. */
export function correoAdmin({ config = null, usuario = '', raiz = '', dominio = '', aviso = '', error = '', rol = 'admin' } = {}) {
  const c = config || {};
  const modo = c.modo === 'pop3' ? 'pop3' : 'imap';
  const r = c.ultimoResultado || null;
  const textos = {
    guardado: 'Configuración guardada.',
    recogido: 'Recogida hecha. Mira abajo lo que ha entrado.',
  };
  const tieneClave = Boolean(c.claveCifrada);

  return pagina('Correo entrante', `
    <div class="mb-5">
      <h1 class="text-2xl font-semibold">Correo entrante</h1>
      <p class="mt-1 text-sm text-tenue">RemoteMongo recoge el correo de una cuenta real (IMAP o POP3) y lo
        reparte entre las cuentas del servidor. <strong>Solo recepción</strong>: aquí no se envía nada.</p>
    </div>

    ${aviso && textos[aviso] && !(aviso === 'recogido' && r && r.error) ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(textos[aviso])}</div>` : ''}
    ${aviso === 'recogido' && r && r.error ? `<div role="alert" class="mb-4 flex gap-2 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">
      <i class="fa-solid fa-triangle-exclamation pt-0.5" aria-hidden="true"></i>
      <div><strong>No se pudo recoger el correo:</strong> ${esc(r.error)}
      ${r.errorDetalle && r.errorDetalle !== r.error ? `<span class="mt-0.5 block text-xs text-peligro/80">${esc(r.errorDetalle)}</span>` : ''}</div>
    </div>` : ''}
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

    <form method="post" action="/admin/correo" class="space-y-4">
      <section class="caja">
        <h2 class="mb-4 text-base font-semibold">Cuenta de recogida</h2>
        <label class="mb-4 flex items-center gap-3 text-sm">
          <input type="checkbox" name="activo" value="1" ${c.activo ? 'checked' : ''}
                 class="size-4 rounded border-borde accent-[var(--tono-acento)]">
          <span>Recoger correo automáticamente</span>
        </label>
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="etiqueta" for="modo">Protocolo</label>
            <select class="campo" id="modo" name="modo">
              <option value="imap" ${modo === 'imap' ? 'selected' : ''}>IMAP (recomendado)</option>
              <option value="pop3" ${modo === 'pop3' ? 'selected' : ''}>POP3</option>
            </select>
          </div>
          <div>
            <label class="etiqueta" for="servidor">Servidor</label>
            <input class="campo font-mono" id="servidor" name="servidor" value="${esc(c.servidor || '')}"
                   placeholder="imap.tu-proveedor.net">
          </div>
          <div>
            <label class="etiqueta" for="puerto">Puerto</label>
            <input class="campo font-mono" id="puerto" name="puerto" inputmode="numeric"
                   value="${esc(c.puerto || '')}" placeholder="993 / 995">
            <p class="ayuda">En blanco: 993 (IMAP con TLS), 143 (sin TLS), 995 (POP3 con TLS) o 110.</p>
          </div>
          <div class="sm:pt-6">
            <label class="flex items-center gap-3 text-sm">
              <input type="checkbox" name="tls" value="1" ${c.tls === false ? '' : 'checked'}
                     class="size-4 rounded border-borde accent-[var(--tono-acento)]">
              <span>Conexión con TLS</span>
            </label>
          </div>
          <div>
            <label class="etiqueta" for="usuario">Usuario del buzón</label>
            <input class="campo font-mono" id="usuario" name="usuario" autocomplete="off"
                   value="${esc(c.usuario || '')}" placeholder="buzon@tu-dominio.net">
          </div>
          <div>
            <label class="etiqueta" for="clave">Contraseña</label>
            <input class="campo" id="clave" name="clave" type="password" autocomplete="new-password"
                   placeholder="${tieneClave ? 'guardada — déjala en blanco para no cambiarla' : 'contraseña del buzón'}">
            <p class="ayuda">Se guarda cifrada con la clave del servidor y no se vuelve a mostrar.</p>
          </div>
          <div>
            <label class="etiqueta" for="carpeta">Carpeta (IMAP)</label>
            <input class="campo font-mono" id="carpeta" name="carpeta" value="${esc(c.carpeta || 'INBOX')}">
            <p class="ayuda">Con POP3 se ignora: siempre se lee el buzón de entrada.</p>
          </div>
          <div>
            <label class="etiqueta" for="intervalo">Cada cuántos minutos</label>
            <input class="campo font-mono" id="intervalo" name="intervalo" inputmode="numeric"
                   value="${esc(c.intervalo || 5)}" min="1">
          </div>
          <div class="sm:col-span-2">
            <label class="flex items-center gap-3 text-sm">
              <input type="checkbox" name="borrar" value="1" ${c.borrar ? 'checked' : ''}
                     class="size-4 rounded border-borde accent-[var(--tono-acento)]">
              <span>Borrar del buzón externo lo ya recogido</span>
            </label>
            <p class="ayuda">Sin marcar se deja copia allí; RemoteMongo no repite lo que ya tiene.</p>
          </div>
        </div>
      </section>
      <div class="flex justify-end">
        <button class="boton-principal">Guardar</button>
      </div>
    </form>

    ${c.activo && c.servidor && c.usuario ? `
    <section class="caja mt-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold">Recoger ahora</h2>
          <p class="mt-1 text-sm text-tenue">
            ${c.ultimaRecogida ? `Última recogida: ${esc(fechaDeCorreo(c.ultimaRecogida))}.` : 'Todavía no se ha recogido nada.'}
          </p>
        </div>
        <form method="post" action="/admin/correo/recoger" class="m-0">
          <button class="boton-suave"><i class="fa-solid fa-inbox" aria-hidden="true"></i> Recoger ahora</button>
        </form>
      </div>
      ${r ? `<div class="mt-4 rounded-lg border border-borde bg-superficie-2 px-3 py-2 text-sm">
        <div><strong>${esc(fechaDeCorreo(r.fecha))}</strong>:
          ${Number(r.recibidos) || 0} recibido${Number(r.recibidos) === 1 ? '' : 's'},
          ${Number(r.entregados) || 0} entregado${Number(r.entregados) === 1 ? '' : 's'}${Number(r.duplicados) ? `, ${r.duplicados} repetido${r.duplicados === 1 ? '' : 's'}` : ''}${Number(r.descartados) ? `, ${r.descartados} descartado${r.descartados === 1 ? '' : 's'}` : ''}${Number(r.sinEspacio) ? `, ${r.sinEspacio} sin sitio (cuota)` : ''}${Number(r.errores) ? `, ${r.errores} con error` : ''}.</div>
        ${r.destinatarios && r.destinatarios.length ? `<div class="mt-1 text-xs text-tenue">Cuentas: <span class="mono">${esc(r.destinatarios.join(', '))}</span></div>` : ''}
        ${r.error ? `<div class="mt-1 text-xs text-peligro">${esc(r.error)}${r.errorDetalle && r.errorDetalle !== r.error ? ` · ${esc(r.errorDetalle)}` : ''}</div>` : ''}
      </div>` : ''}
    </section>` : ''}

    <section class="caja mt-4">
      <h2 class="mb-2 text-base font-semibold">Cómo llega el correo</h2>
      <ol class="list-decimal space-y-2 pl-5 text-sm text-tenue">
        <li>En el proveedor de tu dominio (<span class="mono">${esc(dominio || 'tu-dominio')}</span>) crea una cuenta
          de buzón de recogida (por ejemplo <span class="mono">buzon@${esc(dominio || 'tu-dominio')}</span>) y
          activa un <strong>catch-all</strong>: todo lo dirigido a <span class="mono">*@${esc(dominio || 'tu-dominio')}</span>
          se entrega en esa cuenta.</li>
        <li>Rellena arriba el servidor, el usuario y la contraseña de esa cuenta de recogida.</li>
        <li>Cada correo dirigido a <span class="mono">usuario@${esc(dominio || 'tu-dominio')}</span> de una cuenta
          que exista en este servidor aparece en su <strong>Buzón</strong>. Los destinatarios desconocidos se
          descartan. El buzón ocupa de la cuota de esa cuenta.</li>
      </ol>
      <p class="mt-3 text-xs text-tenue">RemoteMongo no abre el puerto 25 ni recibe correo directamente; solo
        lee la cuenta de recogida.</p>
    </section>`, { raiz, lateral: { activo: 'admin-correo', usuario, rol } });
}

/** Buzón de una cuenta: lista de correos recibidos (solo recepción). */
export function buzon({ usuario = '', dominio = '', correos = [], cuota = 0, usado = 0, raiz = '', aviso = '', rol = 'usuario' } = {}) {
  const pct = cuota > 0 ? Math.min(100, Math.round((usado / cuota) * 100)) : 0;
  const textos = { borrado: 'Correo borrado.' };
  return pagina('Buzón', `
    <div class="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">Buzón</h1>
        <p class="mt-1 text-sm text-tenue">
          <span class="mono">${esc(usuario)}@${esc(dominio)}</span> ·
          ${correos.length} correo${correos.length === 1 ? '' : 's'} ·
          ${kb(usado)} de ${kb(cuota)} (${pct} %)
        </p>
        <div class="barra mt-2 max-w-sm"><div class="barra-llena" style="width: ${pct}%"></div></div>
      </div>
    </div>
    ${aviso && textos[aviso] ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(textos[aviso])}</div>` : ''}
    ${!correos.length ? `<div class="caja text-center text-sm text-tenue">
      Todavía no has recibido correos. Los que lleguen a <span class="mono">${esc(usuario)}@${esc(dominio)}</span>
      aparecerán aquí si el servidor tiene configurado el correo entrante.</div>` : ''}
    <ul class="space-y-3">
      ${correos.map((c) => `
      <li class="caja p-0!">
        <div class="flex flex-wrap items-start justify-between gap-3 p-4">
          <a class="min-w-0 flex-1" href="panel/buzon/${encodeURIComponent(c.id)}">
            <div class="flex flex-wrap items-baseline gap-x-1.5 text-sm">
              <span class="${c.leido ? 'text-tenue' : 'font-semibold'}">${esc(c.de || '(sin remitente)')}</span>
              ${c.leido ? '' : '<span class="pastilla pastilla-bien">nuevo</span>'}
            </div>
            <div class="${c.leido ? 'mt-0.5 text-sm' : 'mt-0.5 text-sm font-semibold'}">${esc(c.asunto || '(sin asunto)')}</div>
          </a>
          <div class="shrink-0 text-right text-xs text-tenue">
            ${esc(fechaDeCorreo(c.fecha))}<br>${kb(c.tamano)}${c.adjuntos ? ` · <i class="fa-solid fa-paperclip" aria-hidden="true"></i> ${c.adjuntos}` : ''}
          </div>
        </div>
        <div class="flex justify-end border-t border-borde px-4 py-2">
          <form method="post" action="panel/buzon/borrar" class="m-0" data-confirmar="Se borrará este correo del buzón.">
            <input type="hidden" name="id" value="${esc(c.id)}">
            <button class="boton-peligro px-3 py-1 text-xs">Borrar</button>
          </form>
        </div>
      </li>`).join('')}
    </ul>
    <p class="mt-6 text-xs text-tenue">El buzón es solo de recepción: aquí no se envían ni se responden correos.</p>`,
  { raiz, lateral: { activo: 'buzon', usuario, rol } });
}

/** Un correo del buzón: cabeceras, texto o HTML aislado, adjuntos y borrar. */
export function buzonCorreo({ usuario = '', correo = {}, raiz = '', rol = 'usuario', aviso = '' } = {}) {
  const c = correo || {};
  const html = c.html && String(c.html).trim();
  const adjuntos = c.adjuntos || [];
  return pagina(c.asunto || 'Correo', `
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <a class="text-sm text-acento hover:underline" href="panel/buzon">← Volver al buzón</a>
      <form method="post" action="panel/buzon/borrar" class="m-0" data-confirmar="Se borrará este correo del buzón.">
        <input type="hidden" name="id" value="${esc(c.id)}">
        <button class="boton-peligro px-3 py-1 text-xs">Borrar</button>
      </form>
    </div>
    ${aviso ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(aviso)}</div>` : ''}
    <h1 class="break-words text-xl font-semibold sm:text-2xl">${esc(c.asunto || '(sin asunto)')}</h1>
    <dl class="caja mt-3 space-y-1 text-sm">
      <div><dt class="inline text-tenue">De: </dt><dd class="inline break-all">${esc(c.de || '')}</dd></div>
      <div><dt class="inline text-tenue">Para: </dt><dd class="inline break-all">${esc((c.para || []).join(', '))}</dd></div>
      ${c.cc && c.cc.length ? `<div><dt class="inline text-tenue">Cc: </dt><dd class="inline break-all">${esc(c.cc.join(', '))}</dd></div>` : ''}
      <div><dt class="inline text-tenue">Fecha: </dt><dd class="inline">${esc(fechaDeCorreo(c.fecha))}</dd></div>
      <div><dt class="inline text-tenue">Tamaño: </dt><dd class="inline">${kb(c.tamano)}</dd></div>
    </dl>

    ${adjuntos.length ? `<section class="caja mt-4">
      <h2 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">Adjuntos</h2>
      <ul class="space-y-2">
        ${adjuntos.map((a, i) => `<li class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-borde px-3 py-2">
          <div class="min-w-0">
            <div class="break-all text-sm"><i class="fa-solid fa-paperclip" aria-hidden="true"></i> ${esc(a.nombre)}</div>
            <div class="mt-0.5 text-xs text-tenue">${esc(a.tipo)} · ${kb(a.tamano)}</div>
          </div>
          <a class="boton-suave px-3 py-1 text-xs" href="panel/buzon/adjunto/${encodeURIComponent(c.id)}/${i}">Descargar</a>
        </li>`).join('')}
      </ul>
    </section>` : ''}

    <section class="caja mt-4">
      <h2 class="mb-2 text-xs font-semibold uppercase tracking-wide text-tenue">Mensaje</h2>
      ${html ? `<iframe sandbox="" title="Contenido HTML del correo"
          class="h-[28rem] w-full rounded-lg border border-borde bg-white"
          srcdoc="${esc(String(html))}"></iframe>
        ${c.texto ? `<details class="mt-3">
          <summary class="cursor-pointer text-sm text-acento">Ver como texto</summary>
          <pre class="mt-2 whitespace-pre-wrap break-words font-sans text-sm">${esc(c.texto)}</pre>
        </details>` : '<p class="mt-2 text-xs text-tenue">El HTML se muestra aislado: no puede ejecutar scripts ni cargar la sesión.</p>'}`
      : `<pre class="whitespace-pre-wrap break-words font-sans text-sm">${esc(c.texto || '(sin contenido)')}</pre>`}
    </section>`, { raiz, lateral: { activo: 'buzon', usuario, rol } });
}

/* ---------------------------------------------------------------- mis apps */
/** Listado de apps propias (cada app es app@dominio con sus almacenes). */
export function misAppsPagina({ usuario = '', rol = 'usuario', apps = [], raiz = '', dominio = '', aviso = '', error = '' } = {}) {
  const textos = {
    creado: 'App creada.', borrado: 'App borrada.', ocupado: 'Ese nombre ya es de una cuenta, de un grupo o de otra app.',
    nombre: 'El nombre no vale: minúsculas, números, punto, guion o guion bajo (2 a 32 caracteres).',
    permiso: 'No tienes permiso para hacer eso en esa app.',
  };
  return pagina('Mis Apps', `
    <div class="mb-5">
      <h1 class="text-2xl font-semibold">Mis Apps</h1>
      <p class="mt-1 text-sm text-tenue">Apps propias dentro de RemoteMongo: cada una tiene su dirección
        <span class="mono">app@${esc(dominio)}</span> y sus propios almacenes, con su dueño y permisos
        por almacén. Sirven para conectar aplicaciones y separar sus datos de tu cuenta.</p>
    </div>

    ${aviso && textos[aviso] ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(textos[aviso])}</div>` : ''}
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}

    ${!apps.length ? `<div class="caja text-sm text-tenue">Todavía no tienes ninguna app. Crea una abajo para
      tener una dirección propia con sus almacenes.</div>` : ''}
    <ul class="space-y-3">
      ${apps.map((a) => `
      <li class="caja">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="mono break-all text-base font-semibold">${esc(a.nombre)}@${esc(dominio)}</h2>
            <p class="mt-1 text-xs text-tenue">
              ${a.nAlmacenes} almacén${a.nAlmacenes === 1 ? '' : 'es'} ·
              ${a.documentos} documento${a.documentos === 1 ? '' : 's'} · ${kb(a.bytes)}
              ${a.conectadas ? ` · ${a.conectadas} conexión${a.conectadas === 1 ? '' : 'es'}` : ''}
            </p>
            <p class="mt-1 text-xs text-tenue">Dueño: <span class="mono">${esc(a.creador)}</span></p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a class="boton-principal px-3 py-1 text-xs" href="panel/misapps/${encodeURIComponent(a.nombre)}">Configurar</a>
            <a class="boton-suave px-3 py-1 text-xs" href="panel/misapps/${encodeURIComponent(a.nombre)}/gateway">Gateway</a>
            <a class="boton-suave px-3 py-1 text-xs" href="datos/grupo/${encodeURIComponent(a.nombre)}">Datos</a>
          </div>
        </div>
      </li>`).join('')}
    </ul>

    <section class="caja mt-6">
      <h2 class="text-base font-semibold">Crear una app</h2>
      <p class="mt-1 text-sm text-tenue">El nombre es su dirección: no puede coincidir con una cuenta ni con
        un grupo. Después podrás añadir almacenes <span class="mono">app+nombre@${esc(dominio)}</span> con sus
        permisos y conectar tus aplicaciones a ella.</p>
      <form method="post" action="panel/misapps/crear" class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div class="sm:max-w-xs">
          <label class="etiqueta" for="nombre">Nombre de la app</label>
          <input class="campo font-mono" id="nombre" name="nombre" required pattern="[a-z0-9][a-z0-9._-]{1,31}"
                 placeholder="recetas" autocomplete="off" spellcheck="false">
        </div>
        <button class="boton-principal">Crear app</button>
      </form>
    </section>`, { raiz, lateral: { activo: 'misapps', usuario, rol } });
}

/** Configuración de una app: secciones con su propio menú lateral. */
const METODOS_GATEWAY = ['get', 'post', 'put', 'patch', 'delete'];

export function fichaApp({
  usuario = '', rol = 'usuario', app = {}, seccion = 'resumen', almacenes = [], conectadas = [],
  cuentas = [], raiz = '', dominio = '', aviso = '', error = '', gateway = null,
} = {}) {
  const nombre = String(app.nombre || '');
  const cod = encodeURIComponent(nombre);
  const esDuenio = app.creador === usuario;
  const base = `panel/misapps/${cod}`;
  const direccion = (e) => `${nombre}${e ? `+${e}` : ''}@${dominio}`;
  const enlaceDatos = (e) => `datos/grupo/${cod}${e ? `/espacio/${encodeURIComponent(e)}` : ''}`;
  const enlaceRegistro = (e) => `panel/registro?grupo=${cod}${e ? `&espacio=${encodeURIComponent(e)}` : ''}`;
  const textos = {
    creado: 'App creada.', borrado: 'App borrada.', espacio: 'Almacén creado.', ocupado: 'Ese nombre ya está ocupado por una cuenta, un grupo o una app.',
    nombre: 'El nombre no vale: minúsculas, números, punto, guion o guion bajo.',
    miembro_malo: 'Esa cuenta no existe o no se puede tocar su permiso aquí.',
    permiso: 'No tienes permiso para eso.', escritura: 'Permiso de escritura actualizado.',
    permisos: 'Permisos del almacén actualizados.',
    abierto: 'Quién puede entrar en el almacén: actualizado.',
    renombrada: 'App renombrada.', renombrado: 'Almacén renombrado.',
    variable: 'Variable guardada.', variable_borrada: 'Variable borrada.',
    variable_nombre: 'El nombre de la variable no vale: letras, números y guion bajo, empezando por letra o guion bajo.',
    variable_existe: 'Ya hay otra variable con ese nombre.',
    endpoint: 'Endpoint guardado.', endpoint_borrado: 'Endpoint borrado.',
    ruta: 'La ruta no vale: empieza por /, sin espacios ni «..», y no puede ser solo / .',
    metodo: 'Método no válido.', destino: 'Falta la URL destino.', cabecera: 'Cabecera no válida: escribe Nombre: valor.',
    usuarios: 'Si el endpoint es solo para usuarios, marca al menos una cuenta.',
    usuario: 'Alguna de las cuentas marcadas no existe.',
    json: 'El texto no es JSON válido.', openapi: 'El OpenAPI no vale: revisa paths, métodos y x-env.',
    openapi_guardado: 'OpenAPI guardado.',
    revocado: 'Conexión desconectada.', borrado_almacen: 'Almacén borrado.',
  };
  const totalDocs = almacenes.reduce((s, a) => s + (a.documentos || 0), 0);
  const totalBytes = almacenes.reduce((s, a) => s + (a.bytes || 0), 0);
  const puedeCrear = Boolean(app.puedeCrear);

  const bloqueAlmacenes = `
    ${!almacenes.length ? '<div class="caja text-sm text-tenue">Todavía no hay almacenes.</div>' : ''}
    <ul class="space-y-3">
      ${almacenes.map((al) => {
        const espacioClave = al.espacio || 'raiz';
        const espCod = encodeURIComponent(al.espacio || '');
        const escriben = al.escritura || [];
        const leen = al.lectura || [];
        const soyCreadorAlmacen = al.creador === usuario;
        const puedeConfigurar = soyCreadorAlmacen || esDuenio;
        const abierto = al.abierto || 'nadie';
        const etiquetaApertura = abierto === 'escritura' ? 'cualquiera puede leer y escribir'
          : abierto === 'lectura' ? 'cualquiera puede leer' : 'solo cuentas con permiso';
        const puedeEscribir = puedeConfigurar || escriben.includes(usuario) || abierto === 'escritura';
        const conPermiso = [...new Set([...escriben, ...leen])]
          .filter((u) => u && u !== al.creador && u !== app.creador);
        const libres = cuentas.filter((c) => c !== al.creador && c !== app.creador && !escriben.includes(c) && !leen.includes(c));
        const filaPermiso = (u, nivel) => `<span class="pastilla ${nivel === 'rw' ? 'pastilla-bien' : ''} mono">
          ${esc(u)} · ${nivel === 'rw' ? 'escritura' : 'lectura'}
          <form method="post" action="panel/misapps/permiso" class="m-0 inline">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="espacio" value="${esc(al.espacio || '')}">
            <input type="hidden" name="usuario" value="${esc(u)}">
            <input type="hidden" name="nivel" value="">
            <button class="boton-peligro ml-1 px-1 py-0 text-[10px]" title="Quitar permiso">quitar</button>
          </form></span>`;
        return `
      <li class="caja">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="mono break-all text-base font-semibold">${esc(al.direccion)}</h2>
            <p class="mt-1 text-xs text-tenue">
              ${al.espacio ? `Almacén «${esc(al.espacio)}»` : 'Almacén principal (la raíz de la app)'} ·
              creado por <span class="mono">${esc(al.creador || '')}</span> ·
              ${al.documentos} documento${al.documentos === 1 ? '' : 's'} · ${kb(al.bytes || 0)}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a class="boton-suave px-3 py-1 text-xs" href="${enlaceDatos(al.espacio || '')}">Ver datos</a>
            <a class="boton-suave px-3 py-1 text-xs" href="${enlaceRegistro(al.espacio || '')}">Registro</a>
            <a class="boton-suave px-3 py-1 text-xs" title="Descargar copia JSON de este almacén"
               href="panel/misapps/exportar?app=${cod}&amp;espacio=${encodeURIComponent(al.espacio || '')}">
              <i class="fa-solid fa-download" aria-hidden="true"></i> Exportar</a>
            ${puedeEscribir ? `<label class="boton-suave cursor-pointer px-3 py-1 text-xs"
                   title="Importar una copia: añade lo que falte sin pisar lo que ya existe">
              <i class="fa-solid fa-upload" aria-hidden="true"></i> Importar
              <input type="file" accept="application/json,.json" class="sr-only" data-importar
                     data-tipo="app" data-app="${esc(nombre)}" data-espacio="${esc(al.espacio || '')}">
            </label>` : ''}
            ${al.espacio && (soyCreadorAlmacen || esDuenio) ? `<form method="post" action="panel/misapps/almacen/borrar" class="m-0"
              data-confirmar="Se borrará el almacén ${esc(al.direccion)} y todos sus documentos.">
              <input type="hidden" name="app" value="${esc(nombre)}">
              <input type="hidden" name="espacio" value="${esc(al.espacio)}">
              <button class="boton-peligro px-3 py-1 text-xs">Borrar almacén</button>
            </form>` : ''}
          </div>
        </div>
        <div class="mt-3 rounded-lg border border-borde bg-superficie-2 px-3 py-2">
          ${puedeConfigurar ? `<form method="post" action="panel/misapps/abierto" class="m-0 flex flex-wrap items-center gap-2">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="espacio" value="${esc(al.espacio || '')}">
            <label class="text-xs text-tenue">Quién puede entrar:</label>
            <select name="abierto" class="campo px-2 py-1 text-xs">
              <option value="nadie"${abierto === 'nadie' ? ' selected' : ''}>Solo cuentas con permiso</option>
              <option value="lectura"${abierto === 'lectura' ? ' selected' : ''}>Cualquier cuenta: solo leer</option>
              <option value="escritura"${abierto === 'escritura' ? ' selected' : ''}>Cualquier cuenta: leer y escribir</option>
            </select>
            <button class="boton-suave px-2 py-0.5 text-xs">Guardar</button>
          </form>
          <p class="mt-1 text-xs text-tenue">Permiso por defecto para cualquier cuenta de este servidor (siempre que
            entre con su contraseña o passkey para autorizar la app).</p>`
          : `<p class="text-xs text-tenue">Quién puede entrar: <strong>${esc(etiquetaApertura)}</strong></p>`}
        </div>
        ${al.espacio && puedeConfigurar ? `<form method="post" action="panel/misapps/almacen/renombrar" class="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="app" value="${esc(nombre)}">
          <input type="hidden" name="espacio" value="${esc(al.espacio)}">
          <div>
            <label class="etiqueta" for="ar-${esc(espacioClave)}">Renombrar almacén</label>
            <input class="campo px-2 py-1 text-xs font-mono" id="ar-${esc(espacioClave)}" name="nombre"
                   value="${esc(al.espacio)}" required pattern="[a-z0-9][a-z0-9._-]{0,31}" autocomplete="off">
          </div>
          <button class="boton-suave px-2 py-0.5 text-xs">Renombrar</button>
        </form>` : ''}
        ${puedeConfigurar ? `<div class="mt-3 border-t border-borde pt-3 text-xs">
          <div class="flex flex-wrap items-center gap-1">
            <span class="text-tenue">Con permiso en este almacén:</span>
            <span class="pastilla pastilla-bien mono">${esc(al.creador || '')} · creador</span>
            ${esDuenio && al.creador !== app.creador ? `<span class="pastilla pastilla-bien mono">${esc(app.creador)} · dueño de la app</span>` : ''}
            ${conPermiso.filter((u) => escriben.includes(u)).map((u) => filaPermiso(u, 'rw')).join('')}
            ${conPermiso.filter((u) => !escriben.includes(u) && leen.includes(u)).map((u) => filaPermiso(u, 'r')).join('')}
          </div>
          ${libres.length ? `<form method="post" action="panel/misapps/permiso" class="mt-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="espacio" value="${esc(al.espacio || '')}">
            <div>
              <label class="etiqueta" for="usuario-${esc(espacioClave)}">Cuenta</label>
              <select class="campo px-2 py-1 text-xs font-mono" id="usuario-${esc(espacioClave)}" name="usuario" required>
                ${libres.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="etiqueta" for="nivel-${esc(espacioClave)}">Permiso</label>
              <select class="campo px-2 py-1 text-xs" id="nivel-${esc(espacioClave)}" name="nivel">
                <option value="r">Solo leer</option>
                <option value="rw">Leer y escribir</option>
              </select>
            </div>
            <button class="boton-suave px-2 py-0.5 text-xs">Dar permiso</button>
          </form>` : '<p class="mt-2 text-tenue">No hay otras cuentas en el servidor.</p>'}
        </div>` : ''}
      </li>`;
      }).join('')}
    </ul>
    ${puedeCrear ? `<section class="caja mt-6">
      <h2 class="text-base font-semibold">Crear un almacén</h2>
      <p class="mt-1 text-sm text-tenue">Un almacén extra se llama <span class="mono">${esc(nombre)}+nombre@${esc(dominio)}</span>
        y tiene sus propios datos y permisos; la app lo elige conectándose a esa dirección.</p>
      <form method="post" action="panel/misapps/almacen" class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="app" value="${esc(nombre)}">
        <div class="sm:max-w-xs">
          <label class="etiqueta" for="espacio">Nombre del almacén</label>
          <input class="campo font-mono" id="espacio" name="espacio" required
                 pattern="[a-z0-9][a-z0-9._-]{0,31}" placeholder="fotos" autocomplete="off" spellcheck="false">
        </div>
        <button class="boton-principal">Crear almacén</button>
      </form>
    </section>` : `<p class="mt-4 text-xs text-tenue">Solo la cuenta dueña de la app puede crear almacenes.</p>`}`;

  const gw = gateway && typeof gateway === 'object' ? gateway : { 'x-env': {}, paths: {} };
  const gwVars = gw['x-env'] || {};
  const gwEndpoints = [];
  for (const [ruta, item] of Object.entries(gw.paths || {})) {
    for (const metodo of METODOS_GATEWAY) {
      if (item && item[metodo] && typeof item[metodo] === 'object') {
        gwEndpoints.push({ ruta, metodo, op: item[metodo] });
      }
    }
  }
  const bloqueGateway = `
    <section class="caja">
      <h2 class="text-base font-semibold">Gateway de la app</h2>
      <p class="mt-1 text-sm text-tenue">Publica <span class="mono">${esc(dominio)}/app/${esc(nombre)}</span>
        como proxy hacia los destinos que configures. La configuración se guarda como un OpenAPI 3
        (con las variables en <span class="mono">x-env</span>).</p>
      <p class="mt-2 text-xs text-tenue">Cada endpoint se llama en
        <span class="mono">https://${esc(dominio)}/app/${esc(nombre)}/&lt;ruta&gt;</span>;
        <span class="mono">/app/${esc(nombre)}</span> devuelve el índice de endpoints.</p>
    </section>

    <section class="caja mt-4">
      <h2 class="text-base font-semibold">Variables de entorno</h2>
      <p class="mt-1 text-sm text-tenue">Se usan en las URLs destino y en las cabeceras como
        <span class="mono">{{NOMBRE}}</span> o <span class="mono">\${NOMBRE}</span>.</p>
      ${Object.keys(gwVars).length ? `<ul class="mt-3 divide-y divide-borde">
        ${Object.entries(gwVars).map(([k, v]) => `<li class="flex flex-wrap items-end gap-2 py-2">
          <form method="post" action="panel/misapps/gateway/variable" class="flex min-w-0 flex-1 flex-wrap items-end gap-2">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="accion" value="guardar">
            <input type="hidden" name="original" value="${esc(k)}">
            <div class="w-full sm:w-48">
              <label class="etiqueta" for="var-nombre-${esc(k)}">Nombre</label>
              <input class="campo w-full px-2 py-1 text-xs font-mono" id="var-nombre-${esc(k)}" name="nombre"
                     value="${esc(k)}" required pattern="[A-Za-z_][A-Za-z0-9_]*" autocomplete="off">
            </div>
            <div class="min-w-0 flex-1">
              <label class="etiqueta" for="var-${esc(k)}">Valor</label>
              <input class="campo w-full px-2 py-1 text-xs font-mono" id="var-${esc(k)}" name="valor" value="${esc(v)}">
            </div>
            <button class="boton-suave px-2 py-0.5 text-xs">Guardar</button>
          </form>
          <form method="post" action="panel/misapps/gateway/variable" class="m-0">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="accion" value="borrar">
            <input type="hidden" name="nombre" value="${esc(k)}">
            <button class="boton-peligro px-2 py-0.5 text-xs">Borrar</button>
          </form>
        </li>`).join('')}
      </ul>` : '<p class="mt-2 text-xs text-tenue">Todavía no hay variables.</p>'}
      <form method="post" action="panel/misapps/gateway/variable" class="mt-3 flex flex-wrap items-end gap-2 border-t border-borde pt-3">
        <input type="hidden" name="app" value="${esc(nombre)}">
        <input type="hidden" name="accion" value="guardar">
        <div class="w-full sm:w-48">
          <label class="etiqueta" for="var-nueva">Nueva variable</label>
          <input class="campo w-full px-2 py-1 text-xs font-mono" id="var-nueva" name="nombre"
                 placeholder="API_KEY" required pattern="[A-Za-z_][A-Za-z0-9_]*">
        </div>
        <div class="min-w-0 flex-1">
          <label class="etiqueta" for="var-valor">Valor</label>
          <input class="campo w-full px-2 py-1 text-xs font-mono" id="var-valor" name="valor" autocomplete="off">
        </div>
        <button class="boton-suave px-2 py-0.5 text-xs">Añadir variable</button>
      </form>
    </section>

    <section class="caja mt-4">
      <h2 class="text-base font-semibold">Endpoints del proxy</h2>
      ${gwEndpoints.length ? `<ul class="mt-3 divide-y divide-borde">
        ${gwEndpoints.map(({ ruta, metodo, op }) => `<li class="flex flex-wrap items-start justify-between gap-2 py-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="pastilla mono uppercase">${esc(metodo)}</span>
              <span class="mono break-all text-sm">/app/${esc(nombre)}${esc(ruta)}</span>
            </div>
            <div class="mt-1 break-all text-xs text-tenue">→ <span class="mono">${esc(op['x-upstream-url'] || '(servers[0] + ruta)')}</span></div>
            ${op['x-headers'] ? `<div class="mt-1 text-xs text-tenue">Cabeceras: <span class="mono">${esc(Object.keys(op['x-headers']).join(', '))}</span></div>` : ''}
            <div class="mt-1 text-xs text-tenue">Acceso: <strong>${op['x-acceso'] === 'usuarios'
              ? `solo usuarios (${esc((op['x-usuarios'] || []).join(', ') || 'ninguno')})`
              : op['x-acceso'] === 'autenticados' ? 'solo usuarios autenticados (sesión o token)'
                : 'abierto a cualquiera'}</strong></div>
          </div>
          <form method="post" action="panel/misapps/gateway/endpoint" class="m-0"
                data-confirmar="Se borrará ese endpoint del gateway.">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="accion" value="borrar">
            <input type="hidden" name="ruta" value="${esc(ruta)}">
            <input type="hidden" name="metodo" value="${esc(metodo)}">
            <button class="boton-peligro px-2 py-0.5 text-xs">Borrar</button>
          </form>
        </li>`).join('')}
      </ul>` : '<p class="mt-2 text-xs text-tenue">Todavía no hay endpoints. Añade uno abajo.</p>'}
      <form method="post" action="panel/misapps/gateway/endpoint" class="mt-4 space-y-3 border-t border-borde pt-4">
        <input type="hidden" name="app" value="${esc(nombre)}">
        <input type="hidden" name="accion" value="guardar">
        <div class="grid gap-3 sm:grid-cols-3">
          <div>
            <label class="etiqueta" for="gw-ruta">Ruta pública</label>
            <input class="campo font-mono" id="gw-ruta" name="ruta" placeholder="/api/buscar" required>
          </div>
          <div>
            <label class="etiqueta" for="gw-metodo">Método</label>
            <select class="campo" id="gw-metodo" name="metodo">
              ${METODOS_GATEWAY.map((m) => `<option value="${m}">${m.toUpperCase()}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="etiqueta" for="gw-destino">URL destino</label>
            <input class="campo font-mono" id="gw-destino" name="destino" placeholder="https://destino.example/api?clave={{TOKEN}}" required>
          </div>
        </div>
        <div>
          <label class="etiqueta" for="gw-cabeceras">Cabeceras al destino (una por línea, Nombre: valor)</label>
          <textarea class="campo font-mono text-xs" id="gw-cabeceras" name="cabeceras" rows="3"
                    placeholder="Authorization: Bearer {{TOKEN}}" spellcheck="false"></textarea>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="etiqueta" for="gw-acceso">Acceso al endpoint</label>
            <select class="campo" id="gw-acceso" name="acceso">
              <option value="todos">Abierto a cualquiera</option>
              <option value="autenticados">Solo usuarios autenticados (sesión o token)</option>
              <option value="usuarios">Solo usuarios autorizados</option>
            </select>
            <p class="ayuda">Los usuarios entran con su sesión iniciada en este servidor o con un token
              Bearer de remoteStorage válido. Si eliges «solo usuarios autorizados», marca abajo las cuentas.</p>
          </div>
          <div>
            <span class="etiqueta">Usuarios autorizados (si es solo para usuarios)</span>
            <div class="flex flex-wrap gap-2">
              ${cuentas.length ? cuentas.map((c) => `<label class="flex items-center gap-1 text-xs">
                <input type="checkbox" name="usuarios" value="${esc(c)}"> <span class="mono">${esc(c)}</span></label>`).join('')
                : '<span class="text-xs text-tenue">No hay cuentas en el servidor.</span>'}
            </div>
          </div>
        </div>
        <button class="boton-principal">Guardar endpoint</button>
        <p class="ayuda">Si guardas una ruta y método que ya existen, se actualizan. El proxy reenvía la query
          y el cuerpo tal cual.</p>
      </form>
    </section>

    <section class="caja mt-4">
      <details>
        <summary class="cursor-pointer text-sm text-acento">Archivo OpenAPI (avanzado)</summary>
        <p class="mt-2 text-xs text-tenue">Puedes editar el OpenAPI completo a mano. Cada endpoint usa
          <span class="mono">x-upstream-url</span> y opcionalmente <span class="mono">x-headers</span>;
          el acceso se define con <span class="mono">x-acceso</span> (<span class="mono">todos</span>,
          <span class="mono">autenticados</span> o <span class="mono">usuarios</span>) y
          <span class="mono">x-usuarios</span> (lista de cuentas);
          las variables viven en <span class="mono">x-env</span>.</p>
        <form method="post" action="panel/misapps/gateway/openapi" class="mt-2 space-y-2">
          <input type="hidden" name="app" value="${esc(nombre)}">
          <textarea class="campo font-mono text-xs" name="texto" rows="18" spellcheck="false">${esc(JSON.stringify(gw, null, 2))}</textarea>
          <button class="boton-suave px-3 py-1 text-xs">Guardar OpenAPI</button>
        </form>
      </details>
    </section>`;

  const bloqueConectadas = `
    ${!conectadas.length ? `<div class="caja text-sm text-tenue">Ninguna aplicación conectada todavía. Conecta una app
      usando la dirección <span class="mono">${esc(nombre)}@${esc(dominio)}</span>; cuando la autorices aparecerá aquí.</div>` : ''}
    <ul class="space-y-3">
      ${conectadas.map((t) => `<li class="caja">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="break-all text-sm font-semibold">${esc(t.app || 'app')}</div>
            <div class="mono mt-0.5 break-all text-xs text-tenue">${esc(t.scope || '')}${t.extra ? ` · ${esc(t.extra)}` : ''}</div>
            <div class="mt-1 text-xs text-tenue">
              ${esc(t.dispositivo || 'dispositivo sin nombre')} · desde ${esc(String(t.creado || '').slice(0, 10))}
              ${t.aprobadoPor ? ` · aprobó <span class="mono">${esc(t.aprobadoPor)}</span>` : ''}
              · almacén <span class="mono">${esc(t.direccion || '')}</span>
            </div>
          </div>
          <form method="post" action="panel/misapps/revocar" class="m-0"
                data-confirmar="Se desconectará esa aplicación de la app ${esc(nombre)}.">
            <input type="hidden" name="app" value="${esc(nombre)}">
            <input type="hidden" name="ids" value="${esc(t.id)}">
            <button class="boton-peligro px-3 py-1 text-xs">Desconectar</button>
          </form>
        </div>
      </li>`).join('')}
    </ul>
    <p class="mt-4 text-xs text-tenue">Cualquier cuenta con permiso en algún almacén de la app puede desconectar una conexión.</p>`;

  const bloqueResumen = `
    <section class="caja">
      <h2 class="text-base font-semibold">Qué es</h2>
      <p class="mt-1 text-sm text-tenue">Una app de RemoteMongo es una dirección propia con sus almacenes, separada
        de tu cuenta. Conecta tus aplicaciones a <span class="mono">${esc(nombre)}@${esc(dominio)}</span> y todo lo
        que guarden quedará aquí.</p>
      <dl class="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Dirección</dt><dd class="mono break-all">${esc(nombre)}@${esc(dominio)}</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Dueño</dt><dd class="mono">${esc(app.creador || '')}</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Almacenes</dt><dd>${almacenes.length}</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Documentos</dt><dd>${totalDocs} · ${kb(totalBytes)}</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Permisos</dt><dd>por almacén (por defecto y por cuenta)</dd></div>
        <div><dt class="text-xs uppercase tracking-wide text-tenue">Creada</dt><dd>${esc(String(app.creado || '').slice(0, 10))}</dd></div>
      </dl>
    </section>
    <section class="caja">
      <h2 class="text-base font-semibold">Secciones</h2>
      <div class="mt-3 grid gap-3 sm:grid-cols-2">
        <a class="caja p-3! hover:border-acento" href="${base}/almacenes"><strong><i class="fa-solid fa-box-archive" aria-hidden="true"></i> Almacenes</strong>
          <p class="mt-1 text-xs text-tenue">Crear almacenes app+nombre@ y dar permisos por defecto y por cuenta.</p></a>
        <a class="caja p-3! hover:border-acento" href="${base}/conectadas"><strong><i class="fa-solid fa-mobile-screen-button" aria-hidden="true"></i> Apps conectadas</strong>
          <p class="mt-1 text-xs text-tenue">Conexiones autorizadas y desconectar.</p></a>
        <a class="caja p-3! hover:border-acento" href="${base}/gateway"><strong><i class="fa-solid fa-plug" aria-hidden="true"></i> Gateway</strong>
          <p class="mt-1 text-xs text-tenue">Proxy público /app/${esc(nombre)} con endpoints y variables.</p></a>
        <a class="caja p-3! hover:border-acento" href="datos/grupo/${cod}"><strong><i class="fa-solid fa-folder-open" aria-hidden="true"></i> Datos</strong>
          <p class="mt-1 text-xs text-tenue">Explorar y editar los documentos de sus almacenes.</p></a>
      </div>
    </section>
    ${esDuenio ? `<section class="caja">
      <h2 class="text-base font-semibold">Cambiar nombre de la app</h2>
      <p class="mt-1 text-sm text-tenue">Cambia su dirección <span class="mono">app@${esc(dominio)}</span> y las de todos
        sus almacenes; los permisos, los documentos y las conexiones se conservan.</p>
      <form method="post" action="panel/misapps/renombrar" class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="app" value="${esc(nombre)}">
        <div class="sm:max-w-xs">
          <label class="etiqueta" for="app-nuevo">Nuevo nombre</label>
          <input class="campo font-mono" id="app-nuevo" name="nombre" value="${esc(nombre)}" required
                 pattern="[a-z0-9][a-z0-9._-]{1,31}" autocomplete="off" spellcheck="false">
        </div>
        <button class="boton-suave px-3 py-1 text-xs">Renombrar app</button>
      </form>
    </section>
    <section class="caja">
      <h2 class="text-base font-semibold text-peligro">Borrar app</h2>
      <p class="mt-1 text-sm text-tenue">Se borrarán la app, todos sus almacenes, documentos y las conexiones
        de las aplicaciones que la usen. No se puede deshacer.</p>
      <form method="post" action="panel/misapps/borrar" class="mt-3"
            data-confirmar="Se borrará la app ${esc(nombre)} con todos sus almacenes y datos.">
        <input type="hidden" name="app" value="${esc(nombre)}">
        <button class="boton-peligro">Borrar app</button>
      </form>
    </section>` : ''}`;

  const contenido = seccion === 'almacenes' ? bloqueAlmacenes
    : seccion === 'conectadas' ? bloqueConectadas
      : seccion === 'gateway' ? bloqueGateway : bloqueResumen;

  return pagina(`App ${nombre}`, `
    <div class="mb-5">
      <h1 class="break-all text-2xl font-semibold"><span class="mono">${esc(nombre)}</span><span class="text-tenue">@${esc(dominio)}</span></h1>
      <p class="mt-1 text-sm text-tenue">App · dueño <span class="mono">${esc(app.creador || '')}</span> ·
        ${almacenes.length} almacén${almacenes.length === 1 ? '' : 'es'} ·
        ${totalDocs} documento${totalDocs === 1 ? '' : 's'} · ${kb(totalBytes)}</p>
    </div>
    ${aviso && textos[aviso] ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(textos[aviso])}</div>` : ''}
    ${error ? `<div class="mb-4 rounded-lg border border-peligro/40 bg-peligro/10 px-3 py-2 text-sm text-peligro">${esc(error)}</div>` : ''}
    ${contenido}
    <script src="importar.js${sufijoCss()}" defer></script>`, { raiz, lateral: { modo: 'app', activo: seccion, usuario, rol, app: nombre } });
}

/* --------------------------------------------------------------- almacenes */
/** Almacenes de la cuenta: el de por defecto, los extra y crear uno nuevo. */
export function almacenesPagina({ usuario = '', dominio = '', rol = 'usuario', almacenes = [], cuota = 0, usado = 0, raiz = '', aviso = '' } = {}) {
  const pct = cuota > 0 ? Math.min(100, Math.round((usado / cuota) * 100)) : 0;
  const textos = {
    creado: 'Almacén creado.', borrado: 'Almacén borrado con todos sus documentos.',
    renombrado: 'Almacén renombrado.', ocupado: 'Ya tienes un almacén con ese nombre.',
    nombre: 'Ese nombre no vale: minúsculas, números, punto, guion o guion bajo (hasta 32).',
  };
  const enlaceDatos = (e) => `datos/usuario/${encodeURIComponent(usuario)}${e ? `/espacio/${encodeURIComponent(e)}` : ''}`;
  return pagina('Almacenes', `
    <div class="mb-5">
      <h1 class="text-2xl font-semibold">Almacenes</h1>
      <p class="mt-1 text-sm text-tenue">Cada almacén es una dirección tuya: el de por defecto es
        <span class="mono">${esc(usuario)}@${esc(dominio)}</span> y los extra se llaman
        <span class="mono">${esc(usuario)}+nombre@${esc(dominio)}</span>. Cada uno guarda sus propios documentos.</p>
      <p class="mt-2 text-xs text-tenue">${kb(usado)} de ${kb(cuota)} (${pct} %) de tu cuota</p>
      <div class="barra mt-1 max-w-sm"><div class="barra-llena" style="width: ${pct}%"></div></div>
    </div>

    ${aviso && textos[aviso] ? `<div class="mb-4 rounded-lg border border-exito/40 bg-exito/10 px-3 py-2 text-sm text-exito">${esc(textos[aviso])}</div>` : ''}

    <section class="caja">
      <h2 class="mb-3 text-base font-semibold">Almacenes de tu cuenta</h2>
      <ul class="divide-y divide-borde">
        ${almacenes.map((al) => `
        <li class="flex flex-wrap items-center justify-between gap-4 py-3">
          <div class="min-w-0">
            <div class="mono break-all text-sm font-medium">${esc(al.direccion)}</div>
            <div class="mt-1 text-xs text-tenue">
              ${al.espacio ? `Almacén «${esc(al.espacio)}»` : 'Almacén por defecto'} ·
              ${al.documentos} documento${al.documentos === 1 ? '' : 's'} · ${kb(al.bytes)}
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a class="boton-suave px-3 py-1 text-xs" href="${enlaceDatos(al.espacio)}">Ver datos</a>
            <a class="boton-suave px-3 py-1 text-xs"
               href="panel/exportar${al.espacio ? `?espacio=${encodeURIComponent(al.espacio)}` : ''}">
              <i class="fa-solid fa-download" aria-hidden="true"></i> Exportar</a>
            <label class="boton-suave cursor-pointer px-3 py-1 text-xs"
                   title="Importar una copia: añade lo que falte sin pisar lo que ya existe">
              <i class="fa-solid fa-upload" aria-hidden="true"></i> Importar
              <input type="file" accept="application/json,.json" class="sr-only" data-importar
                     data-tipo="cuenta" data-espacio="${esc(al.espacio)}">
            </label>
            <button type="button" class="boton-suave px-3 py-1 text-xs" data-copiar="${esc(al.direccion)}">
              <i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar</button>
            ${al.espacio ? `<form method="post" action="panel/espacio" class="m-0"
                  data-confirmar="Se borrará este almacén y todo lo que tenga dentro.">
              <input type="hidden" name="accion" value="borrar">
              <input type="hidden" name="espacio" value="${esc(al.espacio)}">
              <button class="boton-peligro px-3 py-1 text-xs">Borrar</button>
            </form>` : ''}
          </div>
          ${al.espacio ? `<form method="post" action="panel/almacen/renombrar" class="flex w-full flex-wrap items-end gap-2">
            <input type="hidden" name="espacio" value="${esc(al.espacio)}">
            <div>
              <label class="etiqueta" for="ren-${esc(al.espacio)}">Renombrar almacén</label>
              <input class="campo px-2 py-1 text-xs font-mono" id="ren-${esc(al.espacio)}" name="nombre"
                     value="${esc(al.espacio)}" required pattern="[a-z0-9][a-z0-9._-]{0,31}" autocomplete="off">
            </div>
            <button class="boton-suave px-2 py-0.5 text-xs">Renombrar</button>
          </form>` : ''}
        </li>`).join('')}
      </ul>
    </section>

    <section class="caja mt-4">
      <h2 class="text-base font-semibold">Crear un almacén nuevo</h2>
      <p class="mt-1 text-sm text-tenue">Se llamará <span class="mono">${esc(usuario)}+nombre@${esc(dominio)}</span>.
        Para usarlo, conecta la app con esa dirección en vez de con la de tu cuenta.</p>
      <form method="post" action="panel/espacio" class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="accion" value="crear">
        <div class="sm:max-w-xs">
          <label class="etiqueta" for="espacio">Nombre del almacén</label>
          <input class="campo font-mono" id="espacio" name="espacio" required
                 pattern="[a-z0-9][a-z0-9._-]{0,31}" placeholder="trabajo" autocomplete="off" spellcheck="false">
        </div>
        <button class="boton-principal">Crear almacén</button>
      </form>
    </section>

    <script>
    (function () {
      function copiar(texto) {
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(texto);
        return new Promise(function (ok, mal) {
          var campo = document.createElement('textarea');
          campo.value = texto; campo.style.position = 'fixed'; campo.style.opacity = '0';
          document.body.appendChild(campo); campo.select();
          try { document.execCommand('copy') ? ok() : mal(); } catch (e) { mal(); }
          campo.remove();
        });
      }
      document.querySelectorAll('[data-copiar]').forEach(function (boton) {
        boton.addEventListener('click', function () {
          var antes = boton.innerHTML;
          copiar(boton.dataset.copiar).then(function () {
            boton.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Copiada';
            setTimeout(function () { boton.innerHTML = antes; }, 1600);
          }).catch(function () {
            boton.innerHTML = '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Copia a mano';
            prompt('Copia la dirección', boton.dataset.copiar);
            setTimeout(function () { boton.innerHTML = antes; }, 1600);
          });
        });
      });
    })();
    </script>
    <script src="importar.js${sufijoCss()}" defer></script>`, { raiz, lateral: { activo: 'almacenes', usuario, rol } });
}
