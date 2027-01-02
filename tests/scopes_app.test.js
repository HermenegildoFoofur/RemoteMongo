/** Scopes con destino @app: igual que @grupo, una app (o app+almacén) se acepta como destino. */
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
  for (const [u, c] of [['herme', 'contrasena-larga'], ['prima', 'tercera-clave'], ['ajeno', 'otra-clave']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave(c, sal), sal, rol: 'usuario' });
  }
  await almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await almacen.crearAlmacenGrupo('recetas', 'fotos', 'herme');
  await almacen.darLectura('recetas', 'fotos', 'prima', true);
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (u, clave) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario: u, clave }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const pide = (usuario, campos, cookie = '') => fetch(`${base}/oauth/${usuario}`, {
    ...formulario(campos), headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  });
  const api = (ruta, token, metodo = 'GET', cuerpo = null) => fetch(`${base}/storage/${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo,
  });
  return { base, almacen, entrar, pide, api, cerrar: () => new Promise((r) => srv.close(r)) };
}

const tokenDe = (r) => new URLSearchParams(r.headers.get('location').split('#')[1]).get('access_token');

test('@app/módulo y @app+almacén/módulo: la app se acepta como destino igual que un grupo', async () => {
  const a = await arrancar();
  const scope = 'quemo:rw @recetas/notas:rw';

  const cookie = await a.entrar('herme', 'contrasena-larga');
  const pantalla = await (await fetch(`${a.base}/oauth/herme?scope=${encodeURIComponent(scope)}&client_id=notas`,
    { headers: { cookie } })).text();
  assert.match(pantalla, /en recetas: notas \(leer y escribir\)/, 'el scope con destino app sale en la lista');

  const r = await a.pide('herme', { clave: 'contrasena-larga', scope, redirect: 'https://app.test/', app: 'notas', dispositivo: 'Prueba' });
  assert.equal(r.status, 302);
  const token = tokenDe(r);
  assert.ok(token);

  assert.equal((await a.api('herme/quemo/nota.json', token, 'PUT', '{"a":1}')).status, 200);
  assert.equal((await a.api('recetas/notas/f1.json', token, 'PUT', '{"f":1}')).status, 200);
  assert.equal((await a.api('recetas/notas/f1.json', token)).status, 200);
  assert.equal((await a.api('recetas/otro/f1.json', token)).status, 403, 'solo el módulo pedido');

  /* con almacén extra de la app: @recetas+fotos/módulo */
  const scope2 = '@recetas+fotos/fotos:rw';
  const r2 = await a.pide('herme', { clave: 'contrasena-larga', scope: scope2, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.equal(r2.status, 302);
  const token2 = tokenDe(r2);
  assert.equal((await a.api('recetas+fotos/fotos/f2.json', token2, 'PUT', '{"f":2}')).status, 200);
  assert.equal((await a.api('recetas+fotos/fotos/f2.json', token2)).status, 200);

  /* la conexión se ve en el almacén de la app y se revoca como en un grupo */
  const meta = await a.almacen.resumenMetadatos('recetas+fotos');
  const conexion = meta.apps.find((x) => x.app === 'fotos');
  assert.ok(conexion);
  assert.equal(conexion.scope, 'fotos:rw');
  assert.equal(await a.almacen.revocarPorIdDeGrupo('recetas', conexion.id), true);
  assert.equal((await a.api('recetas+fotos/fotos/f2.json', token2)).status, 401);
  await a.cerrar();
});

test('@app: sin permiso en el almacén de la app no se concede, y quien solo lee no da escritura', async () => {
  const a = await arrancar();

  const ajeno = await a.pide('ajeno', {
    clave: 'otra-clave', scope: '@recetas+fotos/fotos:rw', redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba',
  });
  assert.equal(ajeno.status, 403);
  assert.match(await ajeno.text(), /no tiene acceso a él/);

  const primaRw = await a.pide('prima', {
    clave: 'tercera-clave', scope: '@recetas+fotos/fotos:rw', redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba',
  });
  assert.equal(primaRw.status, 403);
  assert.match(await primaRw.text(), /solo puedes leer/);

  const primaR = await a.pide('prima', {
    clave: 'tercera-clave', scope: '@recetas+fotos/fotos:r', redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba',
  });
  assert.equal(primaR.status, 302);
  const token = tokenDe(primaR);
  assert.equal((await a.api('recetas+fotos/fotos/f1.json', token, 'PUT', '{"f":1}')).status, 403, 'lectura no escribe');
  assert.equal((await a.api('recetas+fotos/fotos/f1.json', token)).status, 404, 'pero lee');
  await a.cerrar();
});

test('@app: también se puede autorizar directamente contra la dirección de la app', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const r = await a.pide('recetas', {
    clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/', app: 'notas', dispositivo: 'Prueba',
  }, cookie);
  assert.equal(r.status, 302);
  const token = tokenDe(r);
  assert.ok(token);
  assert.equal((await a.api('recetas/notas/f1.json', token, 'PUT', '{"f":1}')).status, 200);
  assert.equal((await a.api('recetas/notas/f1.json', token)).status, 200);
  await a.cerrar();
});
