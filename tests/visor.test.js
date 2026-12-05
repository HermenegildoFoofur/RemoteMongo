/** El visor: previsualiza medios, vuelve a la lista y no pierde la ruta. */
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
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.escribir('adela', 'fotos/uno.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'image/svg+xml');
  await almacen.escribir('adela', 'videos/clip.mp4', Buffer.from([0, 0, 0, 24]), 'video/mp4');
  await almacen.escribir('adela', 'notas/a.json', '{"n":1}', 'application/json');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, cerrar: () => new Promise((x) => servidor.close(x)) };
}

const ver = (base, cookie, ruta) => fetch(
  `${base}/panel/datos/ver?espacio=&ruta=${encodeURIComponent(ruta)}`, { headers: { cookie } },
).then((r) => r.text());

test('visor: una imagen se previsualiza y no ofrece pestaña de JSON', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'fotos/uno.svg');
  assert.match(html, /<img src="panel\/datos\/ver\?[^"]*descargar=1"/, 'la imagen se carga');
  assert.doesNotMatch(html, /JSON \(editable\)/);
  assert.match(html, /Borrar documento/);
  await cerrar();
});

test('visor: un vídeo se previsualiza con controles', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'videos/clip.mp4');
  assert.match(html, /<video src="[^"]*descargar=1" controls/);
  await cerrar();
});

test('visor: el enlace de volver lleva a los documentos de esa carpeta', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'fotos/uno.svg');
  assert.match(html, /href="panel\/app\/datos\?app=fotos&espacio="/);
  await cerrar();
});

test('visor: un JSON conserva su ruta y su pestaña editable', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'notas/a.json');
  assert.match(html, /notas\/a\.json/, 'la ruta llega al visor');
  assert.match(html, /JSON \(editable\)/);
  assert.match(html, /<textarea[^>]*name="texto"/);
  await cerrar();
});
