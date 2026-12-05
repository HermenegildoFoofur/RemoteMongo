/** Renombrar una conexión existente. */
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
  await almacen.guardarToken({ token: 'viejo', usuario: 'herme', scope: 'notas:rw', app: 'quemo-burbuja' });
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

test('renombrar: una conexión antigua se puede nombrar', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar();
  const id = (await almacen.listarTokens('herme'))[0].id;
  assert.equal((await almacen.listarTokens('herme'))[0].dispositivo, '');

  const r = await fetch(`${base}/panel/renombrar`, {
    ...formulario({ id, nombre: 'Móvil de casa' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal((await almacen.listarTokens('herme'))[0].dispositivo, 'Móvil de casa');

  // y sale en los datos del panel
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const conexiones = datos.espacios[0].apps[0].conexiones;
  assert.equal(conexiones[0].dispositivo, 'Móvil de casa');
  await cerrar();
});

test('renombrar: no se toca la conexión de otra cuenta', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const id = (await almacen.listarTokens('herme'))[0].id;
  const cookie = await entrar('otra', 'otra-contrasena');

  await fetch(`${base}/panel/renombrar`, {
    ...formulario({ id, nombre: 'robado' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal((await almacen.listarTokens('herme'))[0].dispositivo, '');
  await cerrar();
});

test('renombrar: el panel tiene el botón', async () => {
  const { base, entrar, cerrar } = await arrancar();
  const cookie = await entrar();
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /Renombrar/);
  assert.match(html, /async renombrar\(c\)/);
  await cerrar();
});
