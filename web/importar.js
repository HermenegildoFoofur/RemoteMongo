/* Importar una copia exportada de RemoteMongo.
   Va por delegación en el documento: el panel se repinta con Vue y un listener
   colgado del formulario se perdería al primer repintado. */
(function () {
  if (window.__ojoImportar) return;
  window.__ojoImportar = true;

  function raizDeBase() {
    var base = document.querySelector('base');
    var href = base ? base.href : location.href;
    return String(href).replace(/[^/]*$/, '');
  }

  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (!form || form.id !== 'form-importar') return;
    ev.preventDefault();

    var boton = document.getElementById('boton-importar');
    var aviso = document.getElementById('aviso-importar');
    var campo = document.getElementById('archivo-importar');
    var archivo = campo && campo.files && campo.files[0];
    if (!archivo) {
      if (aviso) { aviso.className = 'text-sm text-peligro'; aviso.textContent = 'Elige antes el fichero.'; }
      return;
    }
    if (boton) boton.disabled = true;
    if (aviso) { aviso.className = 'text-sm text-tenue'; aviso.textContent = 'Importando…'; }

    var lector = new FileReader();
    lector.onload = async function () {
      try {
        var exportacion = JSON.parse(String(lector.result));
        var modo = (document.getElementById('modo-importar') || {}).value || 'fusionar';
        var usuario = document.getElementById('usuario-importar');
        var cuerpo = { modo: modo, exportacion: exportacion };
        if (usuario && usuario.value) cuerpo.usuario = usuario.value;

        var r = await fetch(raizDeBase() + form.dataset.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(cuerpo),
        });
        var datos = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(datos.error || ('error ' + r.status));
        var texto = 'Importado: ' + datos.documentos + ' documentos en ' + datos.almacenes + ' almacenes';
        if (datos.saltados) texto += ' · ' + datos.saltados + ' ya estaban';
        if (datos.errores) texto += ' · ' + datos.errores + ' con problemas';
        if (datos.corte === 'cuota') texto += ' · se paró: no cabe en la cuota';
        if (aviso) {
          aviso.className = (datos.errores || datos.corte) ? 'text-sm text-peligro' : 'text-sm text-bien';
          aviso.textContent = texto;
        }
        if (!datos.errores && !datos.corte) setTimeout(function () { location.reload(); }, 1500);
      } catch (e) {
        if (aviso) {
          aviso.className = 'text-sm text-peligro';
          aviso.textContent = 'No se pudo importar: ' + (e.message || e);
        }
      } finally {
        if (boton) boton.disabled = false;
      }
    };
    lector.onerror = function () {
      if (aviso) { aviso.className = 'text-sm text-peligro'; aviso.textContent = 'No se pudo leer el fichero.'; }
      if (boton) boton.disabled = false;
    };
    lector.readAsText(archivo);
  }, true);
})();
