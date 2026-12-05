/** Pruebas del arreglo: varias cookies a la vez y el admin puede ver su panel. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { unirCookies } from '../src/sesiones.js';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

test('cookies: dos a la vez van como array, no se pisan', () => {
  assert.equal(unirCookies('a=1', ''), 'a=1');
  assert.equal(unirCookies('', 'b=2'), 'b=2');
  const dos = unirCookies('a=1', 'b=2');
  assert.deepEqual(dos, ['a=1', 'b=2']);
  assert.deepEqual(unirCookies(['a=1', 'b=2'], 'c=3'), ['a=1', 'b=2', 'c=3']);
});

test('admin: con sesión puede ver su panel y la administración', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;

  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^rm_sesion=/, 'la sesión va en su cookie');

  const panel = await fetch(`${base}/panel`, { headers: { cookie } });
  assert.equal(panel.status, 200, 'el admin también tiene panel');
  assert.match(await panel.text(), /Hola, \{\{ usuario \}\}/);

  const admin = await fetch(`${base}/admin`, { headers: { cookie } });
  assert.equal(admin.status, 200);
  await new Promise((r) => servidor.close(r));
});

test('admin: sin sesión la administración sigue cerrada', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/admin`);
  assert.equal(r.status, 403);
  assert.match(await r.text(), /Solo administración/);
  await new Promise((r) => servidor.close(r));
});
