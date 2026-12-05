/** Apps primero y trasvase de datos entre almacenes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fusionarJson, fusionarTexto, unirListas } from '../src/mezcla.js';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

test('mezcla: objetos anidados y listas con id', () => {
  const a = { peso: 85, favoritos: [{ id: 'x', nombre: 'Uno' }], config: { tema: 'claro', voz: true } };
  const b = { peso: 80, favoritos: [{ id: 'y', nombre: 'Dos' }, { id: 'x', nombre: 'Otro' }], config: { tema: 'oscuro' } };
  const r = fusionarJson(a, b);
  assert.equal(r.peso, 85, 'manda el destino');
  assert.equal(r.config.tema, 'claro');
  assert.equal(r.config.voz, true);
  assert.deepEqual(r.favoritos.map((f) => f.id), ['x', 'y'], 'une sin repetir id');
});

test('mezcla: listas sueltas se unen sin duplicar', () => {
  assert.deepEqual(unirListas(['a', 'b'], ['b', 'c']), ['a', 'b', 'c']);
});

test('mezcla: si alguno no es JSON no se toca', () => {
  assert.equal(fusionarTexto('{malo', '{"a":1}'), null);
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearEspacio('adela', 'andando');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('apps: la lista sale por app, con sus almacenes', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/actividades/1.json', '{"km":3}', 'application/json');
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  await almacen.escribir('adela+andando', 'quemo/actividades/2.json', '{"km":5}', 'application/json');
  await almacen.escribir('adela', 'notas/a.json', '{"n":1}', 'application/json');

  const panel = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const quemo = panel.carpetas.find((c) => c.carpeta === 'quemo');
  assert.ok(quemo, 'la carpeta quemo sale en el panel');
  assert.equal(quemo.documentos, 3);
  assert.deepEqual(quemo.almacenes.map((x) => x.etiqueta).sort(), ['andando', 'por defecto']);

  const detalle = await (await fetch(`${base}/panel/app?app=quemo`, { headers: { cookie } })).text();
  assert.match(detalle, /Fusionar/);
  assert.match(detalle, /Pasar los datos/);
  assert.doesNotMatch(detalle, /notas/, 'no mezcla apps');
  await cerrar();
});

test('apps: fusionar dos almacenes une los documentos', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela+andando', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":80,"tema":"oscuro"}', 'application/json');

  const r = await fetch(`${base}/panel/app/mover`, {
    ...formulario({ app: 'quemo', origen: 'andando', destino: '', modo: 'fusionar' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 200);
  const fusionado = JSON.parse((await almacen.leer('adela', 'quemo/ajustes.json')).cuerpo.toString());
  assert.equal(fusionado.peso, 80, 'manda el destino');
  assert.equal(fusionado.tema, 'oscuro');
  assert.ok(await almacen.leer('adela+andando', 'quemo/ajustes.json'), 'fusionar no borra el origen');
  await cerrar();
});

test('apps: mover se lleva los documentos y vacía el origen', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela+andando', 'quemo/actividades/1.json', '{"km":3}', 'application/json');
  await almacen.escribir('adela+andando', 'quemo/actividades/2.json', '{"km":5}', 'application/json');

  const r = await fetch(`${base}/panel/app/mover`, {
    ...formulario({ app: 'quemo', origen: 'andando', destino: '', modo: 'mover' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 200);
  assert.ok(await almacen.leer('adela', 'quemo/actividades/1.json'));
  assert.ok(await almacen.leer('adela', 'quemo/actividades/2.json'));
  assert.equal(await almacen.leer('adela+andando', 'quemo/actividades/1.json'), null);
  await cerrar();
});

test('apps: mismo origen y destino no hace nada', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/a.json', '{"x":1}', 'application/json');
  const r = await fetch(`${base}/panel/app/mover`, {
    ...formulario({ app: 'quemo', origen: '', destino: '', modo: 'mover' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.ok(await almacen.leer('adela', 'quemo/a.json'));
  await cerrar();
});
