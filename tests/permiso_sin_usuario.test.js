/** Permiso sin nombrar cuenta: /oauth?scope=… entra y luego concede a la cuenta de la sesión. */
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

test('oauth sin usuario: pide entrar y concede a la cuenta con la que se entra', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'dracspadel', creador: 'herme' });
  await almacen.crearAlmacenGrupo('dracspadel', 'casa', 'herme');
  const srv = crearServidor({ almacen, config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  const scope = 'quemo:rw @dracspadel+casa/fotos:rw';
  const pedido = `/oauth?scope=${encodeURIComponent(scope)}&client_id=fotos&redirect_uri=${encodeURIComponent('https://app.test/')}`;

  // 1) sin sesión: pantalla de entrar, que vuelve a esta misma petición
  const entra = await fetch(`${base}${pedido}`, { redirect: 'manual' });
  assert.equal(entra.status, 200);
  const html = await entra.text();
  assert.match(html, /Para conceder el permiso, entra en tu cuenta/);
  assert.match(html, /name="volver" value="\/oauth\?/);
  assert.match(html, /JSON\.stringify\(\{ respuesta, volver \}\)/, 'la passkey también vuelve aquí');
  assert.doesNotMatch(html, /Permiso para/, 'aún no se ha concedido nada');

  // 2) al entrar vuelve al /oauth sin usuario
  const login = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga', volver: pedido }));
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), pedido);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

  // 3) con sesión, /oauth redirige a la página de permiso de esa cuenta
  const vuelta = await fetch(`${base}${pedido}`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(vuelta.status, 302);
  const destino = vuelta.headers.get('location');
  assert.match(destino, /^\/oauth\/herme\?scope=/);

  const permiso = await (await fetch(`${base}${destino}`, { headers: { cookie } })).text();
  assert.match(permiso, /Permiso para fotos/);
  assert.match(permiso, /Ya has entrado como <strong>herme<\/strong>/);
  assert.match(permiso, /en dracspadel\+casa: fotos \(leer y escribir\)/);

  // 4) y la app puede aprobar como antes
  const r = await fetch(`${base}/oauth/herme`, formulario({
    clave: 'contrasena-larga', scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba',
  }));
  assert.equal(r.status, 302);
  const token = new URLSearchParams(r.headers.get('location').split('#')[1]).get('access_token');
  assert.ok(token);
  const ok = await fetch(`${base}/storage/dracspadel+casa/fotos/f1.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"f":1}',
  });
  assert.equal(ok.status, 200);
  await new Promise((x) => srv.close(x));
});
