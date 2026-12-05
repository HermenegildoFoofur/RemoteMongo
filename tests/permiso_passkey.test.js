/** Nombre de cada app por su ruta (varias apps de Pages) y permiso aprobado con sesión. */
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
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'otra', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrar = async (usuario = 'herme', clave = 'contrasena-larga') => {
    const r = await fetch(`${base}/entrar`, { ...formulario({ usuario, clave }), redirect: 'manual' });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return { base, almacen, entrar, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('permiso: con sesión abierta no hace falta la contraseña', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar();

  const r = await fetch(`${base}/oauth/herme`, {
    ...formulario({
      scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Prueba',
      metodo: 'implicito', admin: '',
    }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /access_token=/);
  assert.equal((await almacen.listarTokens('herme')).length, 1);
  await cerrar();
});

test('permiso: sin sesión sigue pidiendo la contraseña', async () => {
  const { base, cerrar } = await arrancar();
  const mala = await fetch(`${base}/oauth/herme`, {
    ...formulario({ scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Prueba', clave: 'mal' }),
    redirect: 'manual',
  });
  assert.equal(mala.status, 401);

  const buena = await fetch(`${base}/oauth/herme`, {
    ...formulario({ scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Prueba', clave: 'contrasena-larga' }),
    redirect: 'manual',
  });
  assert.equal(buena.status, 302);
  await cerrar();
});

test('permiso: la sesión de otra cuenta no vale', async () => {
  const { base, entrar, cerrar } = await arrancar();
  const cookie = await entrar('otra', 'otra-contrasena');
  const r = await fetch(`${base}/oauth/herme`, {
    ...formulario({ scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test' , dispositivo: 'Prueba'}),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 401);
  await cerrar();
});

test('permiso: la página ofrece la passkey', async () => {
  const { base, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/oauth/herme?scope=notas:rw&client_id=https://app.test`)).text();
  assert.match(html, /Aprobar con passkey/);
  assert.match(html, /navigator\.credentials\.get/);
  await cerrar();
});

test('permiso: con sesión, la página lo dice y no pide contraseña', async () => {
  const { base, entrar, cerrar } = await arrancar();
  const cookie = await entrar();
  const html = await (await fetch(`${base}/oauth/herme?scope=notas:rw&client_id=https://app.test`, { headers: { cookie } })).text();
  assert.match(html, /Ya has entrado como/);
  assert.doesNotMatch(html, /type="password"/);
  await cerrar();
});

test('apps: mismo host de Pages con rutas distintas se distinguen', async () => {
  const { base, almacen, cerrar } = await arrancar();
  for (const ruta of ['/quemo/', '/notas/']) {
    await fetch(`${base}/oauth/herme`, {
      ...formulario({
        scope: `${ruta.split('/').filter(Boolean)[0]}:rw`, redirect: `https://hermenegildofoofur.github.io${ruta}`,
        app: 'https://hermenegildofoofur.github.io', clave: 'contrasena-larga', dispositivo: 'Portátil',
      }),
      redirect: 'manual',
    });
  }
  const tokens = await almacen.listarTokens('herme');
  assert.equal(tokens.length, 2);
  const etiquetas = tokens.map((t) => t.etiqueta).sort();
  assert.deepEqual(etiquetas, [
    'hermenegildofoofur.github.io/notas',
    'hermenegildofoofur.github.io/quemo',
  ]);
  await cerrar();
});
