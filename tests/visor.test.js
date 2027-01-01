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
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.escribir('herme', 'fotos/uno.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'image/svg+xml');
  await almacen.escribir('herme', 'videos/clip.mp4', Buffer.from([0, 0, 0, 24]), 'video/mp4');
  await almacen.escribir('herme', 'notas/a.json', '{"n":1}', 'application/json');
  await almacen.escribir('herme', 'notas/lee.md', '# hola', 'text/markdown');
  await almacen.escribir('herme', 'datos/raro.bin', Buffer.from([0xff, 0x00, 0x01]), 'application/octet-stream');
  await almacen.escribir('herme', 'fotos/pegada.png',
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'image/png');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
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
  assert.match(html, /href="datos\/usuario\/herme\/carpeta\/fotos"[^>]*>← Volver a la carpeta fotos</);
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

test('visor: el texto que no es JSON lleva su propio nombre de pestaña y se edita', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'notas/lee.md');
  assert.match(html, /Markdown \(editable\)/);
  assert.doesNotMatch(html, /JSON \(editable\)/, 'no se ofrece pestaña de JSON');
  assert.match(html, /<textarea[^>]*name="texto"/);
  await cerrar();
});

test('visor: un binario no tiene pestaña de datos', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'datos/raro.bin');
  assert.doesNotMatch(html, /pestana/, 'sin pestañas');
  assert.match(html, /Descargar/);
  assert.match(html, /Borrar documento/);
  await cerrar();
});

test('visor: una imagen guardada como data: URI se pinta con ese origen', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'fotos/pegada.png');
  assert.match(html, /<img src="data:image\/png;base64,/);
  await cerrar();
});

test('visor: sustituir el contenido por un archivo subido', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const bytes = Buffer.from('PNG-NUEVO', 'utf8');
  const r = await fetch(
    `${base}/panel/datos/sustituir?espacio=&ruta=${encodeURIComponent('notas/lee.md')}`,
    { method: 'POST', headers: { cookie, 'Content-Type': 'image/png' }, body: bytes, redirect: 'manual' },
  );
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /panel\/datos\/ver\?.*ruta=notas%2Flee\.md/);

  const despues = await fetch(
    `${base}/panel/datos/ver?espacio=&ruta=${encodeURIComponent('notas/lee.md')}`,
    { headers: { cookie } },
  );
  const html = await despues.text();
  assert.match(html, /image\/png/, 'el tipo se actualiza al del archivo');
  assert.match(html, /<img src="panel\/datos\/ver\?[^"]*descargar=1"/, 'ahora se previsualiza');
  await cerrar();
});

test('visor: sustituir exige sesión', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(
    `${base}/panel/datos/sustituir?espacio=&ruta=notas%2Flee.md`,
    { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('x'), redirect: 'manual' },
  );
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /entrar/);
  await cerrar();
});

test('visor: una imagen no lleva el aviso de cifrado', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await ver(base, cookie, 'fotos/pegada.png');
  assert.doesNotMatch(html, /llega cifrado/, 'no es un texto cifrado');
  assert.match(html, /<img src="data:image\/png/, 'y se pinta');
  await cerrar();
});

test('visor: descargar, borrar y sustituir están siempre a la vista', async () => {
  const { base, cookie, cerrar } = await arrancar();
  for (const doc of ['notas/a.json', 'fotos/pegada.png']) {
    const html = await ver(base, cookie, doc);
    assert.match(html, /Borrar documento/, doc + ': se puede borrar sin abrir pestañas');
    assert.match(html, /Sustituir el contenido por un archivo/, doc + ': se puede sustituir');
    assert.match(html, />Descargar</, doc + ': se puede descargar');
  }
  await cerrar();
});

test('visor: un enlace antiguo /panel/app?app=… lleva a los documentos', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/app?app=notas`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /\/panel\/datos\?folder=notas/);

  const conEspacio = await fetch(`${base}/panel/app?app=notas&espacio=`, { headers: { cookie }, redirect: 'manual' });
  assert.match(conEspacio.headers.get('location'), /\/panel\/datos\?folder=notas/);

  const sinApp = await fetch(`${base}/panel/app`, { headers: { cookie }, redirect: 'manual' });
  assert.match(sinApp.headers.get('location'), /\/panel$/);
  await cerrar();
});

test('visor: la dirección nueva es /panel/datos?folder=…', async () => {
  const { base, cookie, cerrar } = await arrancar();

  const nueva = await fetch(`${base}/panel/datos?folder=notas&espacio=`, { headers: { cookie } });
  assert.equal(nueva.status, 200);
  assert.match(await nueva.text(), /notas\/a\.json|a\.json/);

  // la vieja sigue funcionando
  const vieja = await fetch(`${base}/panel/app/datos?app=notas`, { headers: { cookie } });
  assert.equal(vieja.status, 200);

  // y /panel/datos sin carpeta no rompe: enseña la vista vacía o el panel
  const sin = await fetch(`${base}/panel/datos`, { headers: { cookie }, redirect: 'manual' });
  assert.ok([200, 302].includes(sin.status));
  await cerrar();
});
