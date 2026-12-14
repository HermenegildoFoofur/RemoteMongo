/** Exportar de un servidor e importar en otro, sin tocar nada a mano. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function servidor() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

const importar = (base, cookie, cuerpo) => fetch(`${base}/panel/importar`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(cuerpo),
});

test('exportar: una copia lleva formato, versión y los documentos en claro', async () => {
  const a = await servidor();
  await a.almacen.crearEspacio('herme', 'viajes');
  await a.almacen.escribir('herme+viajes', 'notas/una.txt', Buffer.from('hola viaje'), 'text/plain');

  const r = await fetch(`${a.base}/panel/exportar?espacio=viajes`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  const copia = await r.json();
  assert.equal(copia.formato, 'remotemongo-export');
  assert.equal(copia.version, 1);
  assert.equal(copia.almacenes.length, 1, 'solo el almacén pedido');
  assert.equal(copia.almacenes[0].almacen, 'herme+viajes');
  assert.equal(copia.almacenes[0].documentos[0].contenido, 'hola viaje');
  await a.cerrar();
});

test('importar: la copia de un servidor entra en la cuenta de otro', async () => {
  const origen = await servidor();
  await origen.almacen.crearEspacio('herme', 'viajes');
  await origen.almacen.escribir('herme+viajes', 'notas/una.txt', Buffer.from('hola viaje'), 'text/plain');
  await origen.almacen.escribir('herme', 'quemo/a.json', '{"n":1}', 'application/json');
  const copia = await (await fetch(`${origen.base}/panel/exportar`, { headers: { cookie: origen.cookie } })).json();

  const destino = await servidor();
  const r = await importar(destino.base, destino.cookie, { exportacion: copia });
  assert.equal(r.status, 200);
  const resumen = await r.json();
  assert.equal(resumen.documentos, 2);
  assert.equal(resumen.almacenes, 2);

  const leido = await destino.almacen.leer('herme+viajes', 'notas/una.txt');
  assert.equal(leido.cuerpo.toString(), 'hola viaje');
  const json = await destino.almacen.leer('herme', 'quemo/a.json');
  assert.equal(json.cuerpo.toString(), '{"n":1}');
  await origen.cerrar();
  await destino.cerrar();
});

test('importar: fusionar respeta lo que ya hay y reemplazar lo pisa', async () => {
  const origen = await servidor();
  await origen.almacen.escribir('herme', 'notas/a.txt', Buffer.from('de la copia'), 'text/plain');
  const copia = await (await fetch(`${origen.base}/panel/exportar`, { headers: { cookie: origen.cookie } })).json();

  const destino = await servidor();
  await destino.almacen.escribir('herme', 'notas/a.txt', Buffer.from('lo mío'), 'text/plain');

  const fusion = await (await importar(destino.base, destino.cookie, { exportacion: copia, modo: 'fusionar' })).json();
  assert.equal(fusion.saltados, 1);
  assert.equal((await destino.almacen.leer('herme', 'notas/a.txt')).cuerpo.toString(), 'lo mío');

  const reemplazo = await (await importar(destino.base, destino.cookie, { exportacion: copia, modo: 'reemplazar' })).json();
  assert.equal(reemplazo.documentos, 1);
  assert.equal((await destino.almacen.leer('herme', 'notas/a.txt')).cuerpo.toString(), 'de la copia');
  await origen.cerrar();
  await destino.cerrar();
});

test('importar: un fichero que no es copia se rechaza con un aviso claro', async () => {
  const a = await servidor();
  const r = await importar(a.base, a.cookie, { exportacion: { loquesea: true } });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /no parece una copia/i);

  const roto = await fetch(`${a.base}/panel/importar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: a.cookie }, body: '{no es json',
  });
  assert.equal(roto.status, 400);
  await a.cerrar();
});

test('importar: los almacenes vacíos también viajan', async () => {
  const origen = await servidor();
  await origen.almacen.crearEspacio('herme', 'vacio');
  await origen.almacen.crearEspacio('herme', 'con');
  await origen.almacen.escribir('herme+con', 'notas/a.txt', Buffer.from('hola'), 'text/plain');
  const copia = await (await fetch(`${origen.base}/panel/exportar`, { headers: { cookie: origen.cookie } })).json();
  assert.ok(copia.almacenes.some((a) => a.almacen === 'herme+vacio' && a.documentos.length === 0),
    'la copia lleva el almacén vacío');

  const destino = await servidor();
  const r = await (await importar(destino.base, destino.cookie, { exportacion: copia })).json();
  assert.equal(r.documentos, 1);
  const cuenta = await destino.almacen.usuario('herme');
  assert.deepEqual(cuenta.espacios.sort(), ['con', 'vacio'], 'se crean los dos');
  await origen.cerrar();
  await destino.cerrar();
});
