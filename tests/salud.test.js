/** /salud: estado sin sesión, para el healthcheck de Docker. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';

async function arrancar(extra = {}) {
  const almacen = await AlmacenMemoria.preparar();
  const servidor = crearServidor({
    almacen,
    config: {
      configurado: true, dominio: 'datos.test', https: true, registroAbierto: true,
      secreto: 'x', rutaBase: '', ...extra,
    },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${servidor.address().port}`, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('salud: responde sin sesión y dice la versión', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/salud`);
  assert.equal(r.status, 200);
  const datos = await r.json();
  assert.equal(datos.ok, true);
  assert.match(datos.version, /^\d+\.\d+\.\d+/);
  assert.equal(datos.configurado, true);
  assert.equal(datos.dominio, 'datos.test');
  await cerrar();
});

test('salud: también con la instalación en una subruta', async () => {
  const { base, cerrar } = await arrancar({ rutaBase: '/remotemongo' });
  assert.equal((await fetch(`${base}/remotemongo/salud`)).status, 200);
  assert.equal((await fetch(`${base}/salud`)).status, 200, 'y sin el prefijo');
  await cerrar();
});
