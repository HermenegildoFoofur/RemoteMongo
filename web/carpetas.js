/* Subir un ZIP a una carpeta desde «Datos»: se descomprime dentro de esa carpeta.
   Los botones son <input type="file" data-subir-zip> escondidos dentro de una etiqueta-botón. */
(function () {
  if (window.__ojoSubirZip) return;
  window.__ojoSubirZip = true;

  function raizDeBase() {
    var base = document.querySelector('base');
    var href = base ? base.href : location.href;
    return String(href).replace(/[^/]*$/, '');
  }

  function avisar(texto, mal) {
    var caja = document.getElementById('aviso-zip-toast');
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'aviso-zip-toast';
      caja.setAttribute('role', 'status');
      caja.style.cssText = 'position:fixed;left:50%;bottom:1.25rem;transform:translateX(-50%);z-index:60;'
        + 'max-width:min(92vw,30rem);border-radius:0.75rem;border:1px solid var(--borde,#cbd5e1);'
        + 'background:var(--superficie,#fff);color:var(--texto,#0f172a);padding:0.65rem 0.9rem;'
        + 'font-size:0.85rem;box-shadow:0 8px 24px rgba(0,0,0,.18);';
      document.body.appendChild(caja);
    }
    caja.style.borderColor = mal ? 'var(--peligro,#dc2626)' : 'var(--borde,#cbd5e1)';
    caja.style.color = mal ? 'var(--peligro,#dc2626)' : 'var(--texto,#0f172a)';
    caja.textContent = texto;
    caja.style.display = 'block';
  }

  document.addEventListener('change', function (ev) {
    var campo = ev.target;
    if (!campo || !campo.matches || !campo.matches('input[type="file"][data-subir-zip]')) return;
    var archivo = campo.files && campo.files[0];
    if (!archivo) return;
    var url = campo.dataset.url || 'panel/datos/zip';
    campo.disabled = true;
    avisar('Subiendo ' + archivo.name + '…', false);
    var lector = new FileReader();
    lector.onload = async function () {
      try {
        var r = await fetch(raizDeBase() + url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/zip' },
          credentials: 'same-origin',
          body: lector.result,
        });
        var datos = await r.json().catch(function () { return {}; });
        if (!r.ok && !datos.corte) throw new Error(datos.error || ('error ' + r.status));
        var texto = 'Subidos ' + (datos.escritos || 0) + ' archivo' + (datos.escritos === 1 ? '' : 's');
        if (datos.errores) texto += ' · ' + datos.errores + ' con problemas';
        if (datos.corte === 'cuota') texto += ' · se paró: no cabe en la cuota';
        avisar(texto, Boolean(datos.errores || datos.corte));
        if (!datos.errores && !datos.corte) setTimeout(function () { location.reload(); }, 1500);
      } catch (e) {
        avisar('No se pudo subir: ' + (e.message || e), true);
      } finally {
        campo.disabled = false;
        campo.value = '';
      }
    };
    lector.onerror = function () {
      avisar('No se pudo leer el archivo.', true);
      campo.disabled = false;
      campo.value = '';
    };
    lector.readAsArrayBuffer(archivo);
  }, true);
})();
