/** Visor de datos: listado por app, pestañas de vista y JSON, y aviso de cifrado. */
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
  await almacen.escribir('adela', 'quemo/2026-12-02.json', JSON.stringify({ km: 30, minutos: 13, nombre: 'Vuelta al río', ruta: [{ lat: 39.4, lon: -0.38 }, { lat: 39.5, lon: -0.4 }] }), 'application/json');
  await almacen.escribir('adela', 'notas/idea.md', '# idea', 'text/markdown');
  await almacen.escribir('adela', 'roto.bin', Buffer.from([0xff, 0xfe, 0x80, 0x81, 0x82, 0x83]), 'application/octet-stream');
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
  assert.match(html, /quemo/);
  assert.match(html, /notas/);
  assert.match(html, /quemo\/2026-12-01\.json/);
  assert.match(html, /4 documentos/, 'cuenta los del almacén por defecto, sin roto.bin del otro');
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

test('visor: pestaña de vista interpretada y pestaña de JSON', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const url = `${base}/panel/datos/ver?ruta=${encodeURIComponent('quemo/2026-12-02.json')}`;
  const html = await (await fetch(url, { headers: { cookie } })).text();

  assert.match(html, /data-panel="vista"/);
  assert.match(html, /data-panel="json"/);
  assert.match(html, /id="panel-vista"/);
  assert.match(html, /id="panel-json"/);

  // vista interpretada: claves como etiquetas y valores sueltos
  assert.match(html, /<dt class="mono text-xs text-tenue break-words">km<\/dt>/);
  assert.match(html, /<dt class="mono text-xs text-tenue break-words">nombre<\/dt>/);
  assert.match(html, /Vuelta al río/);
  assert.match(html, /lista vacía|Lat|lat/, 'pinta los objetos de la lista');

  // el JSON va formateado, no en una sola línea
  const crudo = html.slice(html.indexOf('id="panel-json"'));
  assert.match(crudo, /&quot;km&quot;: 30/, 'JSON con sangría');
  assert.doesNotMatch(html, /peligro\/10[^"]*cifrado/i, 'no avisa de cifrado si es JSON normal');
  await cerrar();
});

test('visor: descarga tal cual y 404 si no existe', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const url = `${base}/panel/datos/ver?ruta=${encodeURIComponent('quemo/2026-12-02.json')}`;

  const descarga = await fetch(`${url}&descargar=1`, { headers: { cookie } });
  assert.equal(descarga.status, 200);
  assert.equal(JSON.parse(await descarga.text()).km, 30);
  assert.match(descarga.headers.get('content-disposition'), /attachment/);

  const falta = await fetch(`${base}/panel/datos/ver?ruta=nada.json`, { headers: { cookie } });
  assert.equal(falta.status, 404);
  await cerrar();
});

test('visor: un cuerpo ilegible se avisa como cifrado', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const url = `${base}/panel/datos/ver?ruta=${encodeURIComponent('roto.bin')}`;
  const html = await (await fetch(url, { headers: { cookie } })).text();
  assert.match(html, /llega cifrado y no se puede leer/);
  assert.doesNotMatch(html, /id="panel-vista"><dl/, 'no intenta interpretarlo');
  await cerrar();
});

test('visor: sin sesión no se ve nada', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/datos`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  await cerrar();
});
