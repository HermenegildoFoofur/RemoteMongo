/** Alta de cuenta con passkey (sin contraseña) y su red de seguridad. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return { base, almacen, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('alta passkey: las opciones piden una credencial descubrible', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/alta/passkey/opciones`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: 'nueva' }),
  });
  assert.equal(r.status, 200);
  const o = await r.json();
  assert.ok(o.challenge, 'trae reto');
  assert.match(o.user.name, /^nueva@/);
  assert.equal(o.authenticatorSelection.residentKey, 'required');
  assert.equal(o.authenticatorSelection.userVerification, 'required');
  assert.match(r.headers.get('set-cookie') || '', /rm_reto=/);
  await cerrar();
});

test('alta passkey: no deja usar un nombre ocupado ni uno inválido', async () => {
  const { base, cerrar } = await arrancar();
  const ocupado = await fetch(`${base}/alta/passkey/opciones`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: 'herme' }),
  });
  assert.equal(ocupado.status, 409);

  const malo = await fetch(`${base}/alta/passkey/opciones`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario: 'a' }),
  });
  assert.equal(malo.status, 400);
  await cerrar();
});

test('alta passkey: una cuenta sin contraseña no entra con contraseña', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.crearUsuario({ usuario: 'sinclave', hash: null, sal: null, rol: 'usuario' });

  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'sinclave', clave: 'loquesea123' }));
  assert.equal(r.status, 400);
  assert.match(await r.text(), /no tiene contraseña/i);
  await cerrar();
});

test('alta passkey: el enlace de recuperación permite poner contraseña', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.crearUsuario({ usuario: 'sinclave', hash: null, sal: null, rol: 'usuario' });
  await almacen.guardarRecuperacion({
    token: 'enlace-de-prueba', usuario: 'sinclave', caduca: Date.now() + 3600_000,
  });

  const pagina = await fetch(`${base}/alta/hecha?t=enlace-de-prueba`);
  assert.equal(pagina.status, 200);
  const html = await pagina.text();
  assert.match(html, /recuperar\?t=enlace-de-prueba/);
  /* El enlace tiene que ser relativo: la página ya lleva <base>, y con «/» delante
     el navegador acababa en /remotemongo/remotemongo/recuperar. */
  assert.match(html, /href="recuperar\?t=enlace-de-prueba"/, 'enlace relativo');
  assert.doesNotMatch(html, /href="\/[^"]*recuperar/);
  /* Pero el enlace que se enseña para copiar/guardar es el completo, con dominio */
  assert.match(html, /id="enlace-recuperacion">http:\/\/127\.0\.0\.1:\d+\/recuperar\?t=enlace-de-prueba</,
    'el enlace mostrado es la URL entera');
  assert.match(html, /id="copiar-recuperacion"[^>]*><i class="fa-solid fa-copy"[^>]*><\/i> Copiar enlace</);
  assert.match(html, /id="compartir-recuperacion"[^>]*><i class="fa-solid fa-share-nodes"[^>]*><\/i> Compartir</);
  assert.match(html, /navigator\.share/, 'comparte con la hoja del sistema si la hay');
  assert.match(html, /sinclave@datos\.test/, 'el dominio de la dirección es el del servidor');
  assert.doesNotMatch(html, /remotemongo\.eines\.net/, 'nada de dominios fijos');

  const puesto = await fetch(`${base}/recuperar`, formulario({
    t: 'enlace-de-prueba', clave: 'contrasena-nueva', clave2: 'contrasena-nueva',
  }));
  assert.equal(puesto.status, 302);

  const dentro = await fetch(`${base}/entrar`, formulario({ usuario: 'sinclave', clave: 'contrasena-nueva' }));
  assert.equal(dentro.status, 302, 'ya puede entrar con la contraseña puesta');
  await cerrar();
});

test('alta passkey: la página de alta ofrece las dos formas y sirve su script', async () => {
  const { base, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/alta`)).text();
  assert.match(html, /id="form-passkey"/);
  assert.match(html, /name="clave"/, 'sigue estando el alta con contraseña');
  assert.match(html, /alta-passkey\.js/);
  const js = await fetch(`${base}/alta-passkey.js`);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /navigator\.credentials\.create/);
  await cerrar();
});


test('alta y entrar: la passkey va primero y destacada', async () => {
  const { base, cerrar } = await arrancar();
  const alta = await (await fetch(`${base}/alta`)).text();
  assert.ok(alta.indexOf('Crear cuenta con passkey') < alta.indexOf('Crear cuenta con contraseña'),
    'la tarjeta de passkey va arriba');
  assert.ok(alta.indexOf('id="form-passkey"') < alta.indexOf('action="alta"'));
  assert.match(alta, /id="boton-passkey"><i class="fa-solid fa-key"[^>]*><\/i> Crear cuenta con passkey</);

  const entrar = await (await fetch(`${base}/entrar`)).text();
  assert.ok(entrar.indexOf('Entrar con passkey') < entrar.indexOf('name="usuario"'),
    'en el login, la passkey va antes que usuario y contraseña');
  assert.match(entrar, /id="entrar-passkey" class="boton-principal w-full"/);
  assert.match(entrar, /o con usuario y contraseña/);
  await cerrar();
});
