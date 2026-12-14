/* Importar una copia exportada de RemoteMongo: lee el fichero y lo manda como JSON. */
(function () {
  var form = document.getElementById('form-importar');
  if (!form) return;
  var boton = document.getElementById('boton-importar');
  var aviso = document.getElementById('aviso-importar');
  var raiz = String(((document.querySelector('base') || {}).href) || location.href).replace(/[^/]*$/, '');

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var archivo = document.getElementById('archivo-importar').files[0];
    if (!archivo) return;
    var modo = (document.getElementById('modo-importar') || {}).value || 'fusionar';
    var usuario = document.getElementById('usuario-importar');
    boton.disabled = true;
    aviso.className = 'text-sm text-tenue';
    aviso.textContent = 'Importando…';

    var lector = new FileReader();
    lector.onload = async function () {
      try {
        var exportacion = JSON.parse(String(lector.result));
        var cuerpo = { modo: modo, exportacion: exportacion };
        if (usuario && usuario.value) cuerpo.usuario = usuario.value;
        var r = await fetch(raiz + form.dataset.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cuerpo),
        });
        var datos = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(datos.error || 'no se pudo importar');
        var texto = 'Importado: ' + datos.documentos + ' documentos en ' + datos.almacenes + ' almacenes';
        if (datos.saltados) texto += ' · ' + datos.saltados + ' ya estaban';
        if (datos.errores) texto += ' · ' + datos.errores + ' con problemas';
        if (datos.corte === 'cuota') texto += ' · se paró: no cabe en la cuota';
        aviso.className = datos.errores || datos.corte ? 'text-sm text-peligro' : 'text-sm text-bien';
        aviso.textContent = texto;
        if (!datos.errores && !datos.corte) {
          setTimeout(function () { location.reload(); }, 1200);
        }
      } catch (e) {
        aviso.className = 'text-sm text-peligro';
        aviso.textContent = 'No se pudo importar: ' + (e.message || e);
      } finally {
        boton.disabled = false;
      }
    };
    lector.onerror = function () {
      aviso.className = 'text-sm text-peligro';
      aviso.textContent = 'No se pudo leer el fichero.';
      boton.disabled = false;
    };
    lector.readAsText(archivo);
  });
})();
