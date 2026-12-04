/** El panel de administración recibe las apps agrupadas y Vue se sirve en local. */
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
  await almacen.guardarToken({ token: 't1', usuario: 'adela', scope: 'quemo:rw', app: 'https://ejemplo.test' });
  await almacen.guardarToken({ token: 't2', usuario: 'adela', scope: 'quemo:rw', app: 'https://ejemplo.test' });
  await almacen.escribir('adela', 'quemo/a.json', '{"a":1}', 'application/json');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('admin: las apps llegan agrupadas y con ids para el botón de desconectar', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const datos = await (await fetch(`${base}/api/admin`, { headers: { cookie } })).json();
  const apps = datos.usuarios[0].apps;

  assert.equal(apps.length, 1, 'dos conexiones, una fila');
  assert.equal(apps[0].n, 2);
  assert.equal(apps[0].ids.length, 2);
  assert.ok(apps[0].nombre, 'y un nombre corto para pintar');
  await cerrar();
});

test('admin: la página usa el Vue del servidor, no un CDN', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/admin`, { headers: { cookie } })).text();
  assert.doesNotMatch(html, /cdn\.jsdelivr\.net/);
  assert.match(html, /src="vue\.global\.prod\.js"/);
  assert.match(html, /id="app"/);
  await cerrar();
});

test('admin: el Vue local se sirve de verdad', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/vue.global.prod.js`);
  assert.equal(r.status, 200);
  const texto = await r.text();
  assert.ok(texto.length > 50000, 'es el bundle completo');
  assert.match(texto, /createApp/);
  await cerrar();
});
