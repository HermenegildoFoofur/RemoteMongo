/** Autorizar dos veces la misma app en el mismo almacén no crea dos conexiones. */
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
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${servidor.address().port}`, almacen, cerrar: () => new Promise((r) => servidor.close(r)) };
}

/** Concede permiso y devuelve el token que va en el fragmento. */
async function autorizar(base, app = 'quemo') {
  const r = await fetch(`${base}/oauth/adela`, {
    ...formulario({
      clave: 'contrasena-larga', scope: 'quemo:rw', redirect: 'https://app.test/', app, metodo: 'implicito',
    }),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  const destino = r.headers.get('location');
  const token = new URL(destino).hash.match(/access_token=([^&]+)/)[1];
  return decodeURIComponent(token);
}

test('conexión: autorizar dos veces deja un solo token y el viejo muere', async () => {
  const { base, almacen, cerrar } = await arrancar();

  const primero = await autorizar(base);
  assert.equal((await almacen.listarTokens('adela')).length, 1);

  const segundo = await autorizar(base);
  const tokens = await almacen.listarTokens('adela');
  assert.equal(tokens.length, 1, 'sigue habiendo una sola conexión');
  assert.notEqual(primero, segundo, 'con token nuevo');

  // el token anterior ya no sirve
  const viejo = await fetch(`${base}/storage/adela/quemo/a.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${primero}` }, body: 'x',
  });
  assert.equal(viejo.status, 401);
  const nuevo = await fetch(`${base}/storage/adela/quemo/a.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${segundo}` }, body: 'x',
  });
  assert.equal(nuevo.status, 200);
  await cerrar();
});

test('conexión: dos apps distintas sí son dos conexiones', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await autorizar(base, 'quemo');
  await autorizar(base, 'notas');
  assert.equal((await almacen.listarTokens('adela')).length, 2);
  await cerrar();
});

test('conexión: el mismo nombre en otro almacén es aparte', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.crearEspacio('adela', 'trabajo');
  await autorizar(base, 'quemo');

  const r = await fetch(`${base}/oauth/adela%2Btrabajo`, {
    ...formulario({
      clave: 'contrasena-larga', scope: 'quemo:rw', redirect: 'https://app.test/', app: 'quemo', metodo: 'implicito',
    }),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal((await almacen.listarTokens('adela')).length, 1);
  assert.equal((await almacen.listarTokens('adela+trabajo')).length, 1);
  await cerrar();
});
