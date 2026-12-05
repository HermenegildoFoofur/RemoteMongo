/** El permiso pide (y propone) el nombre del dispositivo, y el panel lo enseña. */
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
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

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

const permisoUrl = (base) => `${base}/oauth/herme?scope=notas:rw&client_id=https://app.test&redirect_uri=https://app.test/notas/`;

test('dispositivo: la pantalla de permiso pide un nombre y lo propone', async () => {
  const { base, cerrar } = await arrancar();
  const html = await (await fetch(permisoUrl(base), { headers: { 'user-agent': UA_ANDROID } })).text();
  assert.match(html, /Nombre de este dispositivo/);
  assert.match(html, /name="dispositivo" required/);
  assert.match(html, /value="Android"/, 'propone Android por el navegador');
  await cerrar();
});

test('dispositivo: si ya hay un Android, propone Android 2', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.guardarToken({
    token: 't1', usuario: 'herme', scope: 'notas:rw', app: 'https://app.test', dispositivo: 'Android',
  });
  const html = await (await fetch(permisoUrl(base), { headers: { 'user-agent': UA_ANDROID } })).text();
  assert.match(html, /value="Android 2"/);
  await cerrar();
});

test('dispositivo: sin nombre no se concede el permiso', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const r = await fetch(`${base}/oauth/herme`, {
    ...formulario({
      clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test',
    }),
    redirect: 'manual',
  });
  assert.equal(r.status, 400);
  assert.equal((await almacen.listarTokens('herme')).length, 0);
  await cerrar();
});

test('dispositivo: con nombre se guarda y sale en el panel', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const r = await fetch(`${base}/oauth/herme`, {
    ...formulario({
      clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test',
      dispositivo: 'Móvil de casa',
    }),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  const tokens = await almacen.listarTokens('herme');
  assert.equal(tokens[0].dispositivo, 'Móvil de casa');

  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];

  // el nombre viaja en los datos y la plantilla lo pinta
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  assert.equal(datos.espacios[0].apps[0].conexiones[0].dispositivo, 'Móvil de casa');
  const panel = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(panel, /c\.dispositivo/);
  await cerrar();
});

test('dispositivo: dos dispositivos de la misma app, cada uno con su nombre', async () => {
  const { base, almacen, cerrar } = await arrancar();
  for (const nombre of ['Móvil', 'Portátil']) {
    await fetch(`${base}/oauth/herme`, {
      ...formulario({
        clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test',
        dispositivo: nombre,
      }),
      redirect: 'manual',
    });
  }
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const app = datos.espacios[0].apps[0];
  assert.equal(app.n, 2);
  assert.deepEqual(app.conexiones.map((c) => c.dispositivo).sort(), ['Móvil', 'Portátil']);
  await cerrar();
});
