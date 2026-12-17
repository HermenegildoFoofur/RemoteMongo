/* Alta de cuenta con passkey, sin contraseña. */
(function () {
  var form = document.getElementById('form-passkey');
  if (!form) return;
  var boton = document.getElementById('boton-passkey');
  var aviso = document.getElementById('aviso-alta-passkey');
  /* Si la cuenta se crea desde la pantalla de permisos de una app, se devuelve allí. */
  var volverInput = document.getElementById('volver-alta');
  var volver = volverInput ? String(volverInput.value || '') : '';

  function aBytes(v) {
    var s = String(v).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  function aBase64(buf) {
    var bytes = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    aviso.textContent = '';
    boton.disabled = true;
    var usuario = (document.getElementById('usuario-passkey').value || '').toLowerCase().trim();
    var raiz = (document.querySelector('base') || {}).href || location.href;
    raiz = String(raiz).replace(/[^/]*$/, '');

    try {
      var r = await fetch(raiz + 'alta/passkey/opciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(volver ? { usuario: usuario, volver: volver } : { usuario: usuario }),
      });
      var opciones = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(opciones.error || 'no se pudo empezar');

      var publicKey = Object.assign({}, opciones, {
        challenge: aBytes(opciones.challenge),
        user: Object.assign({}, opciones.user, { id: aBytes(opciones.user.id) }),
        excludeCredentials: (opciones.excludeCredentials || []).map(function (c) {
          return Object.assign({}, c, { id: aBytes(c.id) });
        }),
      });

      var credencial = await navigator.credentials.create({ publicKey: publicKey });
      if (!credencial) throw new Error('el dispositivo no creó la passkey');
      var resp = credencial.response;
      var respuesta = {
        id: credencial.id,
        rawId: aBase64(credencial.rawId),
        type: credencial.type,
        clientExtensionResults: credencial.getClientExtensionResults
          ? credencial.getClientExtensionResults() : {},
        response: {
          clientDataJSON: aBase64(resp.clientDataJSON),
          attestationObject: aBase64(resp.attestationObject),
          transports: resp.getTransports ? resp.getTransports() : [],
        },
      };

      var fin = await fetch(raiz + 'alta/passkey', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(volver
          ? { usuario: usuario, respuesta: respuesta, nombre: 'Passkey del dispositivo', volver: volver }
          : { usuario: usuario, respuesta: respuesta, nombre: 'Passkey del dispositivo' }),
      });
      var datos = await fin.json().catch(function () { return {}; });
      if (!fin.ok) throw new Error(datos.error || 'no se pudo crear la cuenta');
      location.href = datos.destino;
    } catch (e) {
      aviso.textContent = 'No se pudo crear: ' + (e.message || e);
      boton.disabled = false;
    }
  });
})();
