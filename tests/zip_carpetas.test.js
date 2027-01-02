/** ZIP de carpetas en «Datos»: descargar una carpeta y subir un ZIP que se descomprime en ella. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync } from 'fflate';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  for (const [nombre, rol] of [['herme', 'admin'], ['prima', 'usuario']]) {
    const sal = crearSal();
    await almacen.crearUsuario({ usuario: nombre, hash: hashClave('contrasena-larga', sal), sal, rol });
  }
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (usuario) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario, clave: 'contrasena-larga' }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return {
    base, almacen, cookie: await entrar('herme'), cookiePrima: await entrar('prima'),
    cerrar: () => new Promise((x) => srv.close(x)),
  };
}

const zipDe = (ficheros) => Buffer.from(zipSync(
  Object.fromEntries(Object.entries(ficheros).map(([k, v]) => [k, new TextEncoder().encode(v)])),
  { level: 6 },
));

const subirZip = (base, cookie, consulta, buffer) => fetch(`${base}/panel/datos/zip?${consulta}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/zip', cookie },
  body: buffer,
});

test('Datos: descargar una carpeta en ZIP con sus subcarpetas descifradas', async () => {
  const a = await arrancar();
  await a.almacen.escribir('herme', 'viajes/b.txt', Buffer.from('billete'), 'text/plain');
  await a.almacen.escribir('herme', 'viajes/roma/a.txt', Buffer.from('hotel'), 'text/plain');
  await a.almacen.escribir('herme', 'otra/c.txt', Buffer.from('fuera'), 'text/plain');

  const r = await fetch(`${a.base}/panel/datos/zip?espacio=&grupo=&carpeta=viajes`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  assert.match(r.headers.get('content-disposition') || '', /remotemongo-viajes-.*\.zip/);
  const zip = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const nombres = Object.keys(zip).sort();
  assert.deepEqual(nombres, ['b.txt', 'roma/a.txt'], 'solo lo que cuelga de viajes, sin la carpeta de arriba');
  assert.equal(Buffer.from(zip['b.txt']).toString(), 'billete');
  assert.equal(Buffer.from(zip['roma/a.txt']).toString(), 'hotel');

  const sinSesion = await fetch(`${a.base}/panel/datos/zip?carpeta=viajes`, { redirect: 'manual' });
  assert.equal(sinSesion.status, 302);
  await a.cerrar();
});

test('Datos: subir un ZIP lo descomprime dentro de la carpeta (y también en la raíz o en un almacén extra)', async () => {
  const a = await arrancar();
  await a.almacen.crearEspacio('herme', 'extra');

  const zip = zipDe({
    'nuevo.txt': 'hola',
    'sub/b.json': '{"n":1}',
    '__MACOSX/._nuevo.txt': 'basura',
    '.DS_Store': 'basura',
  });
  const r = await subirZip(a.base, a.cookie, 'espacio=&grupo=&carpeta=viajes/roma', zip);
  assert.equal(r.status, 200);
  const res = await r.json();
  assert.equal(res.escritos, 2);
  assert.equal(res.errores, 0);
  const nuevo = await a.almacen.leer('herme', 'viajes/roma/nuevo.txt');
  assert.equal(nuevo.cuerpo.toString(), 'hola');
  assert.equal(nuevo.tipo, 'text/plain; charset=utf-8');
  const json = await a.almacen.leer('herme', 'viajes/roma/sub/b.json');
  assert.equal(json.cuerpo.toString(), '{"n":1}');
  assert.equal(json.tipo, 'application/json');
  assert.equal(await a.almacen.leer('herme', 'viajes/roma/__MACOSX/._nuevo.txt'), null);

  const enRaiz = await subirZip(a.base, a.cookie, 'espacio=&grupo=&carpeta=', zipDe({ 'carpeta1/x.txt': 'en raíz' }));
  assert.equal(enRaiz.status, 200);
  assert.equal((await a.almacen.leer('herme', 'carpeta1/x.txt')).cuerpo.toString(), 'en raíz');

  const enExtra = await subirZip(a.base, a.cookie, 'espacio=extra&grupo=&carpeta=cosas', zipDe({ 'y.txt': 'extra' }));
  assert.equal(enExtra.status, 200);
  assert.equal((await a.almacen.leer('herme+extra', 'cosas/y.txt')).cuerpo.toString(), 'extra');

  const roto = await subirZip(a.base, a.cookie, 'carpeta=viajes', Buffer.from('esto no es un zip'));
  assert.equal(roto.status, 400);
  assert.match((await roto.json()).error, /ZIP/);
  await a.cerrar();
});

test('Datos: un ZIP en grupo lo descarga cualquiera del grupo y lo sube quien tiene escritura', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await a.almacen.ponerMiembro('familia', 'prima', true);
  await a.almacen.crearAlmacenGrupo('familia', 'viajes', 'herme');
  await a.almacen.escribir('familia+viajes', 'fotos/f1.txt', Buffer.from('foto'), 'text/plain');

  const descarga = await fetch(`${a.base}/panel/datos/zip?grupo=familia&espacio=viajes&carpeta=`, { headers: { cookie: a.cookiePrima } });
  assert.equal(descarga.status, 200);
  const zip = unzipSync(new Uint8Array(await descarga.arrayBuffer()));
  assert.equal(Buffer.from(zip['fotos/f1.txt']).toString(), 'foto');

  const prohibido = await subirZip(a.base, a.cookiePrima, 'grupo=familia&espacio=viajes&carpeta=', zipDe({ 'x.txt': 'no' }));
  assert.equal(prohibido.status, 403);

  const permitido = await subirZip(a.base, a.cookie, 'grupo=familia&espacio=viajes&carpeta=fotos', zipDe({ 'g.txt': 'sí' }));
  assert.equal(permitido.status, 200);
  assert.equal((await a.almacen.leer('familia+viajes', 'fotos/g.txt')).cuerpo.toString(), 'sí');
  await a.cerrar();
});

test('Datos: la página de una carpeta ofrece Subir ZIP y Descargar ZIP, también en cada subcarpeta', async () => {
  const a = await arrancar();
  await a.almacen.escribir('herme', 'viajes/roma/a.txt', Buffer.from('hotel'), 'text/plain');

  const html = await (await fetch(`${a.base}/datos/usuario/herme/carpeta/viajes`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /data-subir-zip/);
  assert.match(html, /carpetas\.js/);
  assert.match(html, /panel\/datos\/zip\?espacio=&grupo=&carpeta=viajes/);
  assert.match(html, /panel\/datos\/zip\?espacio=&grupo=&carpeta=viajes%2Froma/);
  assert.match(html, /Descargar ZIP/);
  assert.match(html, /Subir ZIP/);
  assert.ok((html.match(/data-subir-zip/g) || []).length >= 2, 'uno para la carpeta y otro para la subcarpeta');

  const js = await fetch(`${a.base}/carpetas.js`);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /data-subir-zip/);
  await a.cerrar();
});
