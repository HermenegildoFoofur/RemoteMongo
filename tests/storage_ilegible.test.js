/** Documento cifrado con otra clave: error claro por la API, sin soltar el fallo de OpenSSL. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearCifrador, nuevaClave } from '../src/cifrado.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar(crearCifrador(nuevaClave()));
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.escribir('herme', 'public/notas/viejo.json', '{"v":1}', 'application/json');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('storage: si un documento está cifrado con otra clave, error claro y se puede volver a escribir', async () => {
  const a = await arrancar();
  /* Se cambia la clave del servidor: lo guardado antes deja de poder descifrarse. */
  a.almacen.cifrador = crearCifrador(nuevaClave());

  const r = await fetch(`${a.base}/storage/herme/public/notas/viejo.json`);
  assert.equal(r.status, 500);
  const cuerpo = await r.json();
  assert.equal(cuerpo.codigo, 'ilegible');
  assert.match(cuerpo.error, /otra clave de cifrado/);
  assert.ok(!/Unsupported state|authenticate data/.test(JSON.stringify(cuerpo)), 'no se filtra el error de OpenSSL');

  /* el listado de la carpeta sigue funcionando */
  const lista = await fetch(`${a.base}/storage/herme/public/notas/`, { headers: { Accept: 'application/ld+json' } });
  assert.equal(lista.status, 200);

  /* en el panel de datos se avisa en claro (409), no un JSON 500 */
  const panel = await fetch(`${a.base}/panel/datos/ver?ruta=public%2Fnotas%2Fviejo.json`, { headers: { cookie: a.cookie } });
  assert.equal(panel.status, 409);
  assert.match(await panel.text(), /otra clave|cifrado/);

  /* sobrescribir con la clave nueva lo deja legible otra vez */
  const put = await fetch(`${a.base}/storage/herme/public/notas/viejo.json`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await tokenDe(a.base, a.almacen)}`, 'Content-Type': 'application/json' },
    body: '{"v":2}',
  });
  assert.equal(put.status, 200);
  const leido = await fetch(`${a.base}/storage/herme/public/notas/viejo.json`);
  assert.equal(leido.status, 200);
  assert.deepEqual(await leido.json(), { v: 2 });
  await a.cerrar();
});

async function tokenDe(base, almacen) {
  const token = 'tok-ilegible';
  await almacen.guardarToken({ token, usuario: 'herme', scope: 'notas:rw', app: 'prueba' });
  return token;
}
