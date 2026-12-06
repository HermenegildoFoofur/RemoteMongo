/** El mismo navegador reconectando la misma app no deja conexiones duplicadas. */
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
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const autoriza = (cliente, dispositivo = 'Móvil 10C') => fetch(`${base}/oauth/herme`, {
    ...formulario({
      scope: 'savr:rw', redirect: 'https://app.test/', app: 'https://app.test',
      dispositivo, cliente,
    }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  return { almacen, autoriza, cerrar: () => new Promise((x) => servidor.close(x)) };
}

test('acceso: tres autorizaciones del mismo navegador dejan una sola conexión', async () => {
  const { almacen, autoriza, cerrar } = await arrancar();
  for (let i = 0; i < 3; i += 1) assert.equal((await autoriza('cliente-abc')).status, 302);
  const tokens = await almacen.listarTokens('herme');
  assert.equal(tokens.length, 1, 'una conexión, no tres');
  assert.equal(tokens[0].dispositivo, 'Móvil 10C');
  assert.equal(tokens[0].cliente, 'cliente-abc');
  await cerrar();
});

test('acceso: otro navegador mantiene su propia conexión', async () => {
  const { almacen, autoriza, cerrar } = await arrancar();
  await autoriza('cliente-abc', 'Móvil 10C');
  await autoriza('cliente-xyz', 'PC de casa');
  const tokens = await almacen.listarTokens('herme');
  assert.equal(tokens.length, 2, 'dos dispositivos, dos conexiones');
  assert.deepEqual(tokens.map((t) => t.cliente).sort(), ['cliente-abc', 'cliente-xyz']);
  await cerrar();
});

test('acceso: sin id de cliente se usa el nombre del dispositivo', async () => {
  const { almacen, autoriza, cerrar } = await arrancar();
  await autoriza('', 'Móvil 10C');
  await autoriza('', 'Móvil 10C');
  assert.equal((await almacen.listarTokens('herme')).length, 1);
  await autoriza('', 'Portátil');
  assert.equal((await almacen.listarTokens('herme')).length, 2);
  await cerrar();
});
