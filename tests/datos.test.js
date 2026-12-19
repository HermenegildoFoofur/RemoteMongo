/** Visor: apps primero, luego sus documentos; tablas compactas para listas largas. */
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

const puntos = Array.from({ length: 40 }, (_, i) => ({ lat: 39.4 + i / 1000, lon: -0.35, t: 1796312340381 + i, acc: 10, v: 0 }));

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearEspacio('herme', 'trabajo');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;

  await almacen.escribir('herme', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  await almacen.escribir('herme', 'quemo/actividad.json', JSON.stringify({ km: 3.25, minutos: 13, puntos }), 'application/json');
  await almacen.escribir('herme', 'notas/idea.md', '# idea', 'text/markdown');
  await almacen.escribir('herme', 'roto.bin', Buffer.from([0xff, 0xfe, 0x80, 0x81, 0x82, 0x83]), 'application/octet-stream');
  await almacen.escribir('herme+trabajo', 'quemo/ruta.gpx', '<gpx/>', 'application/gpx+xml');

  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('apps: el panel lista carpetas y los documentos viven dentro', async () => {
  const { base, cookie, cerrar } = await arrancar();

  // el panel: carpetas, no documentos
  const api = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const nombres = api.carpetas.map((c) => c.carpeta);
  assert.ok(nombres.includes('quemo') && nombres.includes('notas'), 'las carpetas con datos salen');
  assert.equal(api.carpetas.some((c) => c.documentos === undefined), false, 'cada carpeta cuenta sus documentos');

  // dentro de una carpeta, sus documentos (sin los de las demás)
  const html = await (await fetch(`${base}/panel/app/datos?app=quemo`, { headers: { cookie } })).text();
  assert.match(html, /ajustes\.json/);
  assert.match(html, /panel\/datos\/ver/);
  assert.doesNotMatch(html, /idea\.md/, 'los de otra carpeta no salen');
  await cerrar();
});


test('apps: cada app enseña solo lo suyo', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/app/datos?app=quemo`, { headers: { cookie } })).text();
  assert.match(html, />ajustes\.json</, 'el documento, sin repetir el módulo');
  assert.match(html, />actividad\.json</);
  assert.doesNotMatch(html, /idea\.md/);
  assert.doesNotMatch(html, /roto\.bin/);
  assert.match(html, /ruta=quemo%2Fajustes\.json/, 'el enlace sigue llevando la ruta completa');
  await cerrar();
});

test('apps: el almacén con nombre tiene sus propias apps', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/app/datos?espacio=trabajo&app=quemo`, { headers: { cookie } })).text();
  assert.match(html, />ruta\.gpx</);
  assert.doesNotMatch(html, /ajustes\.json/);
  await cerrar();
});

test('apps: una carpeta sin datos se enseña vacía, sin romper', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/app/datos?app=nada`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Esta carpeta está vacía/, 'la vista de datos la enseña vacía');
  await cerrar();
});

test('documento: los puntos van en tabla y no se pintan todos', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/datos/ver?ruta=quemo%2Factividad.json`, { headers: { cookie } })).text();

  assert.match(html, /<table/, 'lista de objetos uniformes como tabla');
  assert.match(html, /<th[^>]*>lat<\/th>/);
  assert.match(html, /<th[^>]*>acc<\/th>/);
  assert.match(html, /y 10 filas más/);
  assert.equal((html.match(/<tr>/g) || []).length, 31, '30 filas y la cabecera');
  await cerrar();
});

test('documento: pestaña de vista y pestaña de JSON editable', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/datos/ver?ruta=quemo%2Fajustes.json`, { headers: { cookie } })).text();
  assert.match(html, /data-panel="vista"/);
  assert.match(html, /data-panel="datos"/);
  assert.match(html, /JSON \(editable\)/);
  assert.match(html, /name="texto"/);
  assert.match(html, /Guardar cambios/);
  assert.match(html, /Borrar documento/);
  await cerrar();
});

test('documento: descarga y 404', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const url = `${base}/panel/datos/ver?ruta=${encodeURIComponent('quemo/ajustes.json')}`;
  const descarga = await fetch(`${url}&descargar=1`, { headers: { cookie } });
  assert.equal(descarga.status, 200);
  assert.equal(await descarga.text(), '{"peso":85}');
  assert.match(descarga.headers.get('content-disposition'), /attachment/);

  const falta = await fetch(`${base}/panel/datos/ver?ruta=nada.json`, { headers: { cookie } });
  assert.equal(falta.status, 404);
  await cerrar();
});

test('documento: un cuerpo ilegible avisa de cifrado', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/datos/ver?ruta=roto.bin`, { headers: { cookie } })).text();
  assert.match(html, /llega cifrado y no se puede leer/);
  await cerrar();
});

test('visor: sin sesión no se ve nada', async () => {
  const { base, cerrar } = await arrancar();
  assert.equal((await fetch(`${base}/panel/datos`, { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(`${base}/panel/app/datos?app=quemo`, { redirect: 'manual' })).status, 302);
  await cerrar();
});
