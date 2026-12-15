/** /public: se lee sin token; escribir sigue pidiendo token con permiso. */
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
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.crearAlmacenGrupo('familia', 'casa', 'herme');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (usuario, clave) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario, clave }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const post = async (camino, cookie, campos) => fetch(`${base}${camino}`, {
    ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
  });
  /* token con scope dado para una dirección y un scope */
  const tokenPara = async (direccion, scope) => {
    const cookie = await entrar('herme', 'contrasena-larga');
    const r = await post(`/oauth/${encodeURIComponent(direccion)}`, cookie, {
      scope, redirect: 'https://app.test/cb', app: 'https://app.test', cliente: `cli-${Math.random()}`, dispositivo: 'Prueba',
    });
    const loc = r.headers.get('location') || '';
    return new URLSearchParams(new URL(loc).hash.slice(1)).get('access_token');
  };
  return { base, almacen, entrar, post, tokenPara, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('public: se lee sin token, y lo privado sigue cerrado', async () => {
  const a = await arrancar();
  await a.almacen.escribir('herme', 'public/hola.json', '{"hola":1}', 'application/json');
  await a.almacen.escribir('herme', 'notas/privado.json', '{"secreto":1}', 'application/json');

  const pub = await fetch(`${a.base}/storage/herme/public/hola.json`);
  assert.equal(pub.status, 200);
  assert.equal(await pub.text(), '{"hola":1}');

  const lista = await fetch(`${a.base}/storage/herme/public/`);
  assert.equal(lista.status, 200);
  const cuerpo = await lista.json();
  assert.ok(cuerpo.items['hola.json'], 'el listado de public/ también es público');

  const privado = await fetch(`${a.base}/storage/herme/notas/privado.json`);
  assert.equal(privado.status, 401, 'fuera de public/ sigue pidiendo token');

  // una carpeta que solo empieza parecido no se abre
  await a.almacen.escribir('herme', 'publico/casi.json', '{"casi":1}', 'application/json');
  const casi = await fetch(`${a.base}/storage/herme/publico/casi.json`);
  assert.equal(casi.status, 401, 'publico/ no es public/');

  const noExiste = await fetch(`${a.base}/storage/nadie/public/x.json`);
  assert.equal(noExiste.status, 404);
  await a.cerrar();
});

test('public: escribir sigue pidiendo token (y que el permiso alcance)', async () => {
  const a = await arrancar();
  const sinToken = await fetch(`${a.base}/storage/herme/public/nuevo.json`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"x":1}',
  });
  assert.equal(sinToken.status, 401);

  const soloNotas = await a.tokenPara('herme', 'notas:rw');
  const fueraDeScope = await fetch(`${a.base}/storage/herme/public/nuevo.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${soloNotas}`, 'Content-Type': 'application/json' }, body: '{"x":1}',
  });
  assert.equal(fueraDeScope.status, 403, 'un token de notas no escribe en public');

  const conPublic = await a.tokenPara('herme', 'public:rw');
  const ok = await fetch(`${a.base}/storage/herme/public/nuevo.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${conPublic}`, 'Content-Type': 'application/json' }, body: '{"x":1}',
  });
  assert.equal(ok.status, 200);
  assert.ok(await a.almacen.leer('herme', 'public/nuevo.json'));

  const del = await fetch(`${a.base}/storage/herme/public/nuevo.json`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${conPublic}` },
  });
  assert.equal(del.status, 200);

  const delAnon = await fetch(`${a.base}/storage/herme/public/nuevo.json`, { method: 'DELETE' });
  assert.equal(delAnon.status, 401);
  await a.cerrar();
});

test('public: también en almacenes compartidos (grupo y grupo+almacén)', async () => {
  const a = await arrancar();
  await a.almacen.escribir('familia', 'public/carta.json', '{"a":1}', 'application/json');
  await a.almacen.escribir('familia+casa', 'public/lista.json', '{"b":2}', 'application/json');

  assert.equal((await fetch(`${a.base}/storage/familia/public/carta.json`)).status, 200);
  assert.equal((await fetch(`${a.base}/storage/familia%2Bcasa/public/lista.json`)).status, 200);
  assert.equal(await (await fetch(`${a.base}/storage/familia/public/carta.json`)).text(), '{"a":1}');

  // escribir en el public de un almacén compartido pide token y permiso de escritura
  const sinToken = await fetch(`${a.base}/storage/familia+casa/public/otra.json`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"c":3}',
  });
  assert.equal(sinToken.status, 401);

  const rw = await a.tokenPara('familia+casa', 'public:rw');
  const ok = await fetch(`${a.base}/storage/familia+casa/public/otra.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${rw}`, 'Content-Type': 'application/json' }, body: '{"c":3}',
  });
  assert.equal(ok.status, 200);
  await a.cerrar();
});
