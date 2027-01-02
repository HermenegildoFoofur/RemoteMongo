/** Subárbol de almacenes en el menú de Datos: por defecto primero y luego el resto. */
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
  for (const [u, rol] of [['herme', 'admin'], ['ana', 'usuario'], ['ajeno', 'usuario']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave('contrasena-larga', sal), sal, rol });
  }
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (u) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario: u, clave: 'contrasena-larga' }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return {
    base, almacen, cookie: await entrar('herme'), cookieAna: await entrar('ana'), cookieAjeno: await entrar('ajeno'),
    cerrar: () => new Promise((x) => srv.close(x)),
  };
}

test('subárbol de Datos: el almacén por defecto siempre primero y luego los extra ordenados', async () => {
  const a = await arrancar();
  /* cuenta sin extra: siempre está el de por defecto */
  let r = await fetch(`${a.base}/panel/datos/almacenes`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  let datos = await r.json();
  assert.deepEqual(datos.almacenes.map((x) => x.etiqueta), ['Por defecto']);
  assert.equal(datos.almacenes[0].espacio, '');
  assert.equal(datos.almacenes[0].direccion, 'herme@datos.test');
  assert.equal(datos.almacenes[0].url, '/datos/usuario/herme');

  await a.almacen.crearEspacio('herme', 'zebra');
  await a.almacen.crearEspacio('herme', 'config');
  r = await fetch(`${a.base}/panel/datos/almacenes`, { headers: { cookie: a.cookie } });
  datos = await r.json();
  assert.deepEqual(datos.almacenes.map((x) => x.etiqueta), ['Por defecto', '+config', '+zebra']);
  assert.deepEqual(datos.almacenes.map((x) => x.espacio), ['', 'config', 'zebra']);
  assert.equal(datos.almacenes[1].direccion, 'herme+config@datos.test');
  assert.equal(datos.almacenes[1].url, '/datos/usuario/herme/espacio/config');

  const anon = await fetch(`${a.base}/panel/datos/almacenes`);
  assert.equal(anon.status, 401);
  await a.cerrar();
});

test('subárbol de Datos en grupo y app: sus almacenes, con acceso comprobado', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await a.almacen.ponerMiembro('familia', 'ana', true);
  await a.almacen.crearAlmacenGrupo('familia', 'viajes', 'herme');
  await a.almacen.crearAlmacenGrupo('familia', 'casa', 'herme');

  let r = await fetch(`${a.base}/panel/datos/almacenes?grupo=familia`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  let datos = await r.json();
  assert.deepEqual(datos.almacenes.map((x) => x.espacio), ['', 'casa', 'viajes']);
  assert.equal(datos.almacenes[0].url, '/datos/grupo/familia');
  assert.equal(datos.almacenes[1].url, '/datos/grupo/familia/espacio/casa');
  assert.equal(datos.almacenes[1].direccion, 'familia+casa@datos.test');

  /* ana es miembro del grupo: lo ve; una cuenta de fuera no */
  const deAna = await fetch(`${a.base}/panel/datos/almacenes?grupo=familia`, { headers: { cookie: a.cookieAna } });
  assert.equal(deAna.status, 200);
  const deFuera = await fetch(`${a.base}/panel/datos/almacenes?grupo=familia`, { headers: { cookie: a.cookieAjeno } });
  assert.equal(deFuera.status, 403);

  /* app: dueño ve todos sus almacenes; cuenta con permiso solo en uno ve ese */
  await a.almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await a.almacen.crearAlmacenGrupo('recetas', 'fotos', 'herme');
  await a.almacen.crearAlmacenGrupo('recetas', 'config', 'herme');
  await a.almacen.darLectura('recetas', 'fotos', 'ana', true);
  r = await fetch(`${a.base}/panel/datos/almacenes?grupo=recetas`, { headers: { cookie: a.cookie } });
  datos = await r.json();
  assert.deepEqual(datos.almacenes.map((x) => x.espacio), ['', 'config', 'fotos']);
  const deAnaApp = await (await fetch(`${a.base}/panel/datos/almacenes?grupo=recetas`, { headers: { cookie: a.cookieAna } })).json();
  assert.deepEqual(deAnaApp.almacenes.map((x) => x.espacio), ['fotos'], 'ana solo tiene permiso en fotos');
  await a.cerrar();
});

test('subárbol: el menú lateral lleva el hueco y el script; el script estático se sirve', async () => {
  const a = await arrancar();
  await a.almacen.crearApp({ nombre: 'recetas', creador: 'herme' });

  const panel = await (await fetch(`${a.base}/panel`, { headers: { cookie: a.cookie } })).text();
  assert.match(panel, /id="datos-subarbol"/);
  assert.match(panel, /data-modo="usuario"/);
  assert.match(panel, /datos_menu\.js/);

  const app = await (await fetch(`${a.base}/panel/misapps/recetas`, { headers: { cookie: a.cookie } })).text();
  assert.match(app, /id="datos-subarbol"/);
  assert.match(app, /data-modo="app"/);
  assert.match(app, /data-app="recetas"/);

  const js = await fetch(`${a.base}/datos_menu.js`);
  assert.equal(js.status, 200);
  const texto = await js.text();
  assert.match(texto, /panel\/datos\/almacenes/);
  assert.match(texto, /datos-subarbol/);
  await a.cerrar();
});
