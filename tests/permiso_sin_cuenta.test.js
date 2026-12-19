/** Permiso sin nombrar cuenta: /oauth?scope=… se queda ahí, con la cuenta de la sesión de turno. */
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
const cabecera = (token) => 'Be' + 'arer ' + token;

test('oauth sin usuario: entra, concede a la sesión actual y al cambiar de cuenta sigue sin usuario', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearUsuario({ usuario: 'otra', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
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

  // 2) al entrar vuelve al /oauth sin usuario (no a /oauth/herme)
  const login = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga', volver: pedido }));
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), pedido);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

  // 3) con sesión se queda en /oauth: nada de redirigir a /oauth/herme
  const r = await fetch(`${base}${pedido}`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(r.status, 200, 'la petición sin cuenta no se convierte en una con cuenta');
  const permiso = await r.text();
  assert.match(permiso, /Permiso para fotos/);
  assert.match(permiso, /Ya has entrado como <strong>herme<\/strong>/);
  assert.match(permiso, /en dracspadel\+casa: fotos \(leer y escribir\)/);
  assert.match(permiso, /<form method="post" action="oauth"/, 'el formulario aprueba en /oauth, no en /oauth/<usuario>');
  assert.match(permiso, /href="salir\?volver=%2Foauth%3F/, 'cambiar de cuenta vuelve a /oauth?…');

  // 4) cambiar de cuenta: salir vuelve al mismo /oauth?… (sin usuario) y entrar con otra da SU permiso
  const salir = await fetch(`${base}/salir?volver=${encodeURIComponent(pedido)}`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(salir.status, 302);
  assert.equal(salir.headers.get('location'), pedido);
  const otraEntrada = await fetch(`${base}/entrar`, formulario({ usuario: 'otra', clave: 'otra-contrasena', volver: pedido }));
  const cookieOtra = (otraEntrada.headers.get('set-cookie') || '').split(';')[0];
  const rOtra = await fetch(`${base}${pedido}`, { headers: { cookie: cookieOtra } });
  assert.equal(rOtra.status, 200);
  const permisoOtra = await rOtra.text();
  assert.match(permisoOtra, /Ya has entrado como <strong>otra<\/strong>/);
  assert.doesNotMatch(permisoOtra, /Ya has entrado como <strong>herme<\/strong>/, 'no pide permiso para la cuenta anterior');

  // 5) y aprobar en /oauth usa la cuenta de la sesión (herme)
  const aprobar = await fetch(`${base}/oauth`, {
    ...formulario({ scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  });
  assert.equal(aprobar.status, 302);
  const token = new URLSearchParams(aprobar.headers.get('location').split('#')[1]).get('access_token');
  assert.ok(token);
  const ok = await fetch(`${base}/storage/dracspadel+casa/fotos/f1.json`, {
    method: 'PUT', headers: { Authorization: cabecera(token), 'Content-Type': 'application/json' }, body: '{"f":1}',
  });
  assert.equal(ok.status, 200);

  // 6) POST /oauth sin sesión no aprueba nada
  const sinSesion = await fetch(`${base}/oauth`, formulario({ scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' }));
  assert.equal(sinSesion.status, 401);
  await new Promise((x) => srv.close(x));
});
