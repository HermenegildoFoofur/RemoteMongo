/** Las conexiones de la misma app se ven en una sola fila y se revocan juntas. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('apps: dos conexiones del mismo quemo son una sola app', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.guardarToken({ token: 't1', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  await almacen.guardarToken({ token: 't2', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  await almacen.guardarToken({ token: 't3', usuario: 'adela', scope: 'notas:rw', app: 'notas' });

  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const apps = datos.espacios[0].apps;
  assert.equal(apps.length, 2, 'quemo una vez y notas otra');
  const quemo = apps.find((a) => a.app === 'quemo');
  assert.equal(quemo.n, 2);
  assert.equal(quemo.ids.length, 2);
  await cerrar();
});

test('apps: desconectar la app quita todas sus conexiones', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.guardarToken({ token: 't1', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  await almacen.guardarToken({ token: 't2', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  const apps = (await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json()).espacios[0].apps;

  const r = await fetch(`${base}/panel/revocar`, {
    ...formulario({ ids: apps[0].ids.join(',') }), headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal((await almacen.listarTokens('adela')).length, 0);
  await cerrar();
});

test('apps: se puede desconectar una sola conexión con su id', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.guardarToken({ token: 't1', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  await almacen.guardarToken({ token: 't2', usuario: 'adela', scope: 'quemo:rw', app: 'quemo' });
  const apps = (await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json()).espacios[0].apps;
  assert.equal(apps[0].n, 2);

  await fetch(`${base}/panel/revocar`, {
    ...formulario({ ids: apps[0].ids[0] }), headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual',
  });
  assert.equal((await almacen.listarTokens('adela')).length, 1);
  await cerrar();
});
