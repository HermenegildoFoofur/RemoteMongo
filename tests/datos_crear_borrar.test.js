/** Vista de datos: crear fichero/carpeta, borrar uno y borrar varios, y volver a la carpeta. */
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

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.escribir('herme', 'quemo/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('herme', 'quemo/b.json', '{"b":2}', 'application/json');
  await almacen.escribir('herme', 'quemo/c.json', '{"c":3}', 'application/json');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const post = (camino, campos) => fetch(`${base}${camino}`, {
    ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
  });
  return { base, almacen, cookie, post, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('datos: la vista trae formularios de nuevo fichero, nueva carpeta y borrado en bloque', async () => {
  const a = await arrancar();
  const html = await (await fetch(`${a.base}/panel/datos?folder=quemo`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /action="panel\/datos\/nuevo"/);
  assert.match(html, /action="panel\/datos\/carpeta"/);
  assert.match(html, /id="borrar-sel"/);
  assert.match(html, /id="sel-todos"/);
  assert.match(html, /class="sel-doc/);
  await a.cerrar();
});

test('datos: crear fichero vacío y carpeta, y que la carpeta vacía se vea', async () => {
  const a = await arrancar();
  const r = await a.post('/panel/datos/nuevo', { espacio: '', grupo: '', carpeta: 'quemo', nombre: 'nota.txt' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /panel\/datos\/ver\?ruta=quemo%2Fnota\.txt/);
  assert.ok(await a.almacen.leer('herme', 'quemo/nota.txt'), 'el fichero existe');

  const c = await a.post('/panel/datos/carpeta', { espacio: '', grupo: '', carpeta: 'quemo', nombre: 'viajes' });
  assert.equal(c.status, 302);
  assert.match(c.headers.get('location') || '', /datos\/usuario\/herme\/carpeta\/quemo/);
  assert.match(c.headers.get('location') || '', /aviso=carpeta/);
  assert.equal(await a.almacen.crearCarpeta('herme', 'quemo/viajes'), 'existe', 'no se duplica');

  const html = await (await fetch(`${a.base}/panel/datos?folder=quemo`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, />viajes</, 'la carpeta vacía sale en la vista');
  assert.match(html, /carpeta\/quemo\/viajes/, 'y enlaza dentro de ella');

  // nombre feo: no se crea
  const malo = await a.post('/panel/datos/nuevo', { espacio: '', grupo: '', carpeta: 'quemo', nombre: '../fuera.txt' });
  assert.match(malo.headers.get('location') || '', /aviso=nombre/);
  assert.equal(await a.almacen.leer('herme', 'fuera.txt'), null);
  await a.cerrar();
});

test('datos: borrar uno y borrar varios vuelven a la carpeta', async () => {
  const a = await arrancar();
  const uno = await a.post('/panel/datos/borrar', { espacio: '', grupo: '', ruta: 'quemo/a.json' });
  assert.equal(uno.status, 302);
  assert.match(uno.headers.get('location') || '', /datos\/usuario\/herme\/carpeta\/quemo/, 'vuelve a la carpeta, no a vacío');
  assert.equal(await a.almacen.leer('herme', 'quemo/a.json'), null);

  const varios = await fetch(`${a.base}/panel/datos/borrar-varios`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: a.cookie },
    body: new URLSearchParams([['espacio', ''], ['grupo', ''], ['carpeta', 'quemo'],
      ['rutas', 'quemo/b.json'], ['rutas', 'quemo/c.json']]),
  });
  assert.equal(varios.status, 302);
  assert.match(varios.headers.get('location') || '', /datos\/usuario\/herme\/carpeta\/quemo/);
  assert.match(varios.headers.get('location') || '', /aviso=borrados/);
  assert.equal(await a.almacen.leer('herme', 'quemo/b.json'), null);
  assert.equal(await a.almacen.leer('herme', 'quemo/c.json'), null);

  const ops = await a.almacen.operacionesDe('herme');
  assert.ok(ops.filter((o) => o.accion === 'borrar').length >= 3, 'quedan anotados los borrados');
  await a.cerrar();
});

test('datos: borrar un documento de un almacén compartido manda el grupo y vuelve ahí', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await a.almacen.crearAlmacenGrupo('familia', 'casa', 'herme');
  await a.almacen.escribir('familia+casa', 'quemo/compartido.json', '{"x":1}', 'application/json');

  const html = await (await fetch(`${a.base}/panel/datos?folder=quemo&grupo=familia&espacio=casa`,
    { headers: { cookie: a.cookie } })).text();
  assert.match(html, /action="panel\/datos\/borrar"[\s\S]{0,300}name="grupo" value="familia"/,
    'el formulario de borrar lleva el grupo');

  const r = await a.post('/panel/datos/borrar', { espacio: 'casa', grupo: 'familia', ruta: 'quemo/compartido.json' });
  assert.equal(r.status, 302);
  const loc = r.headers.get('location') || '';
  assert.match(loc, /datos\/grupo\/familia\/espacio\/casa\/carpeta\/quemo/, 'vuelve a la carpeta');
  assert.match(loc, /grupo\/familia/, 'y al grupo, no al almacén propio');
  assert.equal(await a.almacen.leer('familia+casa', 'quemo/compartido.json'), null, 'se borra de verdad');
  assert.equal(await a.almacen.leer('herme', 'quemo/compartido.json'), null);
  await a.cerrar();
});
