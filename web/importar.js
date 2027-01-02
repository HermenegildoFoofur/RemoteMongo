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

/* Importar una copia dentro de un almacén concreto: botones «Importar» de Almacenes, Grupos y
   Mis Apps. Cada uno es un <input type="file" data-importar> dentro de una etiqueta con aspecto
   de botón; el destino viaja en data-tipo / data-espacio / data-grupo / data-app. */
(function () {
  if (window.__ojoImportarCampos) return;
  window.__ojoImportarCampos = true;

  function raizDeBase() {
    var base = document.querySelector('base');
    var href = base ? base.href : location.href;
    return String(href).replace(/[^/]*$/, '');
  }

  function avisar(texto, mal) {
    var caja = document.getElementById('aviso-importar-toast');
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'aviso-importar-toast';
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
    if (!campo || !campo.matches || !campo.matches('input[type="file"][data-importar]')) return;
    var archivo = campo.files && campo.files[0];
    if (!archivo) return;
    var d = campo.dataset || {};
    var destino = { tipo: d.tipo || '' };
    if (d.espacio !== undefined) destino.espacio = d.espacio;
    if (d.grupo) destino.grupo = d.grupo;
    if (d.app) destino.app = d.app;
    campo.disabled = true;
    avisar('Importando ' + archivo.name + '…', false);
    var lector = new FileReader();
    lector.onload = async function () {
      try {
        var exportacion = JSON.parse(String(lector.result));
        var r = await fetch(raizDeBase() + 'panel/importar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ modo: 'fusionar', exportacion: exportacion, destino: destino }),
        });
        var datos = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(datos.error || ('error ' + r.status));
        var texto = 'Importado: ' + (datos.documentos || 0) + ' documento' + (datos.documentos === 1 ? '' : 's');
        if (datos.saltados) texto += ' · ' + datos.saltados + ' ya estaban';
        if (datos.errores) texto += ' · ' + datos.errores + ' con problemas';
        if (datos.corte === 'cuota') texto += ' · se paró: no cabe en la cuota';
        avisar(texto, Boolean(datos.errores || datos.corte));
        if (!datos.errores && !datos.corte) setTimeout(function () { location.reload(); }, 1500);
      } catch (e) {
        avisar('No se pudo importar: ' + (e.message || e), true);
      } finally {
        campo.disabled = false;
        campo.value = '';
      }
    };
    lector.onerror = function () {
      avisar('No se pudo leer el fichero.', true);
      campo.disabled = false;
      campo.value = '';
    };
    lector.readAsText(archivo);
  }, true);
})();
