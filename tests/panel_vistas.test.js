/** Dos vistas del panel: por carpeta y por app, con los scopes múltiples bien separados. */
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
  await almacen.guardarToken({
    token: 't-recetas', usuario: 'herme', app: 'https://recipes.ejemplo.test',
    scope: 'recipes:rw groceries:rw grocery_categories:rw', dispositivo: 'Móvil 10C',
  });
  await almacen.escribir('herme', 'recipes/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('herme', 'groceries/b.json', '{"b":2}', 'application/json');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, almacen, cerrar: () => new Promise((x) => servidor.close(x)) };
}

test('panel: un token con varios scopes abre una carpeta por scope', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();

  const nombres = datos.carpetas.map((c) => c.carpeta).sort();
  assert.deepEqual(nombres, ['groceries', 'grocery_categories', 'recipes']);
  for (const c of datos.carpetas) {
    assert.deepEqual(c.permisos, ['rw'], 'cada carpeta con su permiso, sin mezclar');
    assert.equal(c.apps.length, 1, 'la app sale en cada una de sus carpetas');
  }
  const grocery = datos.carpetas.find((c) => c.carpeta === 'groceries');
  assert.equal(grocery.documentos, 1, 'los documentos de groceries son suyos');
  await cerrar();
});

test('panel: la vista por app enseña sus carpetas y sus almacenes', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();

  assert.equal(datos.apps.length, 1);
  const app = datos.apps[0];
  assert.equal(app.nombre, 'recipes.ejemplo.test');
  assert.deepEqual(app.carpetas.map((c) => `${c.carpeta}:${c.permiso}`).sort(),
    ['groceries:rw', 'grocery_categories:rw', 'recipes:rw']);
  assert.equal(app.almacenes.length, 1);
  assert.equal(app.documentos, 2);
  assert.equal(app.dispositivos.length, 1);
  assert.equal(app.dispositivos[0].dispositivo, 'Móvil 10C');
  await cerrar();
});

test('panel: la página trae las dos vistas', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /Por carpeta/);
  assert.match(html, /Por app/);
  assert.match(html, /Carpetas a las que accede/);
  await cerrar();
});
