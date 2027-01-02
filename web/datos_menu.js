/* Subárbol de almacenes dentro de la sección «Datos» del menú lateral.
   El almacén por defecto siempre va primero y después el resto (extra de cuenta, de grupo o de app). */
(function () {
  if (window.__ojoDatosMenu) return;
  window.__ojoDatosMenu = true;

  function raizDeBase() {
    var base = document.querySelector('base');
    var href = base ? base.href : location.href;
    return String(href).replace(/[^/]*$/, '');
  }

  document.addEventListener('DOMContentLoaded', function () {
    var caja = document.getElementById('datos-subarbol');
    if (!caja) return;

    /* En una página del explorador se muestra el árbol del almacén que se está mirando:
       el de un grupo/app si la URL es /datos/grupo/<nombre>, si no el de la cuenta. */
    var grupo = '';
    if (caja.dataset.modo === 'app') {
      grupo = caja.dataset.app || '';
    } else {
      var m = /\/datos\/grupo\/([^/]+)/.exec(location.pathname || '');
      if (m) { try { grupo = decodeURIComponent(m[1]); } catch (e) { grupo = m[1]; } }
    }

    var url = raizDeBase() + 'panel/datos/almacenes' + (grupo ? '?grupo=' + encodeURIComponent(grupo) : '');
    fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (datos) {
        if (!datos || !Array.isArray(datos.almacenes) || !datos.almacenes.length) return;
        var actual = String(location.pathname || '').replace(/\/+$/, '');
        caja.innerHTML = '';
        datos.almacenes.forEach(function (a) {
          var rel = String(a.url || '').replace(/^\//, '');
          var destino = new URL(rel, document.baseURI);
          var camino = destino.pathname.replace(/\/+$/, '');
          var activo = actual === camino || actual.indexOf(camino + '/carpeta') === 0;
          var enlace = document.createElement('a');
          enlace.setAttribute('href', rel);
          enlace.setAttribute('title', a.direccion || a.etiqueta);
          enlace.className = 'flex items-center gap-2 rounded-lg px-2 py-1 text-xs transition '
            + (activo ? 'boton-activo font-semibold' : 'text-tenue hover:bg-superficie-2 hover:text-texto');
          if (activo) enlace.setAttribute('aria-current', 'page');
          var icono = document.createElement('i');
          icono.className = (a.espacio ? 'fa-solid fa-folder' : 'fa-solid fa-folder-open') + ' w-3 shrink-0 text-center';
          icono.setAttribute('aria-hidden', 'true');
          var texto = document.createElement('span');
          texto.className = 'min-w-0 flex-1 truncate';
          texto.textContent = a.etiqueta || (a.espacio ? '+' + a.espacio : 'Por defecto');
          enlace.appendChild(icono);
          enlace.appendChild(texto);
          caja.appendChild(enlace);
        });
        caja.classList.remove('hidden');
      })
      .catch(function () { /* sin subárbol si falla; el enlace Datos sigue funcionando */ });
  });
})();
