/** Todas las salidas y redirecciones respetan la ruta de instalación. */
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

async function arrancar(rutaBase) {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${servidor.address().port}${rutaBase}`, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('salir: vuelve a la entrada con la ruta de instalación', async () => {
  const { base, cerrar } = await arrancar('/remotemongo');
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];

  const salir = await fetch(`${base}/salir`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(salir.status, 302);
  assert.equal(salir.headers.get('location'), '/remotemongo/entrar');
  assert.match(salir.headers.get('set-cookie'), /rm_sesion=;/, 'y borra la sesión');
  await cerrar();
});

test('salir: instalación en la raíz', async () => {
  const { base, cerrar } = await arrancar('');
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  const salir = await fetch(`${base}/salir`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(salir.headers.get('location'), '/entrar');
  await cerrar();
});

test('entrar: el destino también lleva la ruta', async () => {
  const { base, cerrar } = await arrancar('/remotemongo');
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  assert.equal(r.headers.get('location'), '/remotemongo/admin');
  await cerrar();
});
