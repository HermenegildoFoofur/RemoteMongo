/** Visor de datos: listado por app y lectura de un documento. */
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
  await almacen.crearEspacio('adela', 'trabajo');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;

  await almacen.escribir('adela', 'quemo/2026-12-01.json', '{"km":12}', 'application/json');
  await almacen.escribir('adela', 'quemo/2026-12-02.json', '{"km":30}', 'application/json');
  await almacen.escribir('adela', 'notas/idea.md', '# idea', 'text/markdown');
  await almacen.escribir('adela+trabajo', 'quemo/ruta.gpx', '<gpx/>', 'application/gpx+xml');

  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('visor: agrupa por app y muestra lo guardado', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/datos`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();

  assert.match(html, /Datos guardados/);
  assert.match(html, /quemo/, 'aparece la app quemo');
  assert.match(html, /notas/, 'y el módulo notas');
  assert.match(html, /quemo\/2026-12-01\.json/);
  assert.match(html, /3 documentos|3 documento/, 'cuenta los tres del almacén por defecto');
  assert.doesNotMatch(html, /ruta\.gpx/, 'no mezcla el almacén trabajo');
  await cerrar();
});

test('visor: el almacén con nombre va aparte', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel/datos?espacio=trabajo`, { headers: { cookie } })).text();
  assert.match(html, /quemo\/ruta\.gpx/);
  assert.doesNotMatch(html, /2026-12-01\.json/);
  await cerrar();
});

test('visor: abre un documento y lo descarga tal cual', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const url = `${base}/panel/datos/ver?ruta=${encodeURIComponent('quemo/2026-12-02.json')}`;

  const r = await fetch(url, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /quemo\/2026-12-02\.json/);
  // el HTML escapa las comillas: se compara sobre el texto ya decodificado
  const texto = html.replace(/&quot;/g, '"');
  assert.ok(texto.includes('{"km":30}'), 'se ve el contenido');

  const descarga = await fetch(`${url}&descargar=1`, { headers: { cookie } });
  assert.equal(descarga.status, 200);
  assert.equal(await descarga.text(), '{"km":30}');
  assert.match(descarga.headers.get('content-disposition'), /attachment/);

  const falta = await fetch(`${base}/panel/datos/ver?ruta=nada.json`, { headers: { cookie } });
  assert.equal(falta.status, 404);
  await cerrar();
});

test('visor: sin sesión no se ve nada', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/datos`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  await cerrar();
});
