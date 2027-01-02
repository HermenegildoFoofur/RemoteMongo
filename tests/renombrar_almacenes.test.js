/** Renombrar almacenes (cuenta, grupo, app), grupos y apps, conservando datos y permisos. */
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
  for (const [nombre, rol] of [['herme', 'admin'], ['ana', 'usuario']]) {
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
    base, almacen, cookie: await entrar('herme'), cookieAna: await entrar('ana'),
    post: (ruta, cookie, campos) => fetch(`${base}${ruta}`, {
      ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
    }),
    cerrar: () => new Promise((x) => srv.close(x)),
  };
}

test('renombrar almacén de cuenta: mueve documentos y actualiza tokens y registro', async () => {
  const a = await arrancar();
  await a.almacen.crearEspacio('herme', 'viejo');
  await a.almacen.escribir('herme+viejo', 'notas/a.txt', Buffer.from('hola'), 'text/plain');
  await a.almacen.guardarToken({
    token: 't-extra', usuario: 'herme', scope: '', app: 'x.test',
    extra: [{ direccion: 'herme+viejo', scope: 'notas:rw' }],
  });
  await a.almacen.anotar({ direccion: 'herme+viejo', quien: 'herme', app: 'x.test', accion: 'guardar', ruta: 'notas/a.txt' });

  const html = await (await fetch(`${a.base}/panel/almacenes`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /action="panel\/almacen\/renombrar"/);
  assert.match(html, /Renombrar almacén/);

  const r = await a.post('/panel/almacen/renombrar', a.cookie, { espacio: 'viejo', nombre: 'nuevo' });
  assert.match(r.headers.get('location') || '', /\/panel\/almacenes\?aviso=renombrado/);
  const cuenta = await a.almacen.usuario('herme');
  assert.equal(cuenta.espacios.includes('nuevo'), true);
  assert.equal(cuenta.espacios.includes('viejo'), false);
  assert.equal((await a.almacen.leer('herme+nuevo', 'notas/a.txt')).cuerpo.toString(), 'hola');
  assert.equal(await a.almacen.leer('herme+viejo', 'notas/a.txt'), null);
  assert.equal((await a.almacen.token('t-extra')).extra[0].direccion, 'herme+nuevo');
  assert.equal((await a.almacen.listarTokens('herme+nuevo')).length, 1);
  assert.equal((await a.almacen.operacionesDe('herme+nuevo')).some((o) => o.ruta === 'notas/a.txt'), true);

  await a.almacen.crearEspacio('herme', 'otro');
  const ocupado = await a.post('/panel/almacen/renombrar', a.cookie, { espacio: 'nuevo', nombre: 'otro' });
  assert.match(ocupado.headers.get('location') || '', /aviso=ocupado/);
  const malo = await a.post('/panel/almacen/renombrar', a.cookie, { espacio: 'nuevo', nombre: 'mal nombre' });
  assert.match(malo.headers.get('location') || '', /aviso=nombre/);
  await a.cerrar();
});

test('renombrar grupo: cambia su dirección y la de sus almacenes, y conserva permisos y tokens', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await a.almacen.ponerMiembro('familia', 'ana', true);
  await a.almacen.escribir('familia', 'casa.txt', Buffer.from('raíz'), 'text/plain');
  await a.almacen.crearAlmacenGrupo('familia', 'viaje', 'herme');
  await a.almacen.setApertura('familia', 'viaje', 'lectura');
  await a.almacen.escribir('familia+viaje', 'maleta.txt', Buffer.from('pasaporte'), 'text/plain');
  await a.almacen.guardarToken({ token: 't-gr', usuario: 'familia', scope: 'casa:rw', app: 'x.test' });
  await a.almacen.guardarToken({
    token: 't-ge', usuario: 'herme', scope: '', app: 'y.test',
    extra: [{ direccion: 'familia+viaje', scope: 'maleta:rw' }],
  });
  await a.almacen.anotar({ direccion: 'familia+viaje', quien: 'herme', app: 'x.test', accion: 'guardar', ruta: 'maleta.txt' });

  const html = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /action="panel\/grupo\/renombrar"/);
  assert.match(html, /action="panel\/grupo\/espacio\/renombrar"/);
  assert.match(html, /Renombrar grupo/);

  const no = await a.post('/panel/grupo/renombrar', a.cookieAna, { grupo: 'familia', nombre: 'casa' });
  assert.match(no.headers.get('location') || '', /aviso=permiso/);
  const r = await a.post('/panel/grupo/renombrar', a.cookie, { grupo: 'familia', nombre: 'casa' });
  assert.match(r.headers.get('location') || '', /\/panel\/grupos\?aviso=renombrado/);

  assert.equal(await a.almacen.grupo('familia'), null);
  const g = await a.almacen.grupo('casa');
  assert.ok(g);
  assert.deepEqual(g.miembros.sort(), ['ana', 'herme']);
  assert.equal(g.almacenes.viaje.abierto, 'lectura', 'permisos del almacén conservados');
  assert.equal((await a.almacen.leer('casa', 'casa.txt')).cuerpo.toString(), 'raíz');
  assert.equal((await a.almacen.leer('casa+viaje', 'maleta.txt')).cuerpo.toString(), 'pasaporte');
  assert.equal(await a.almacen.leer('familia', 'casa.txt'), null);
  assert.equal((await a.almacen.token('t-gr')).usuario, 'casa');
  assert.equal((await a.almacen.token('t-ge')).extra[0].direccion, 'casa+viaje');
  assert.equal((await a.almacen.operacionesDe('casa+viaje')).some((o) => o.ruta === 'maleta.txt'), true);
  assert.equal(await a.almacen.permisoEnAlmacen('casa', 'viaje', 'ana'), 'r', 'ana sigue leyendo el almacén abierto');

  /* nombre ocupado por una cuenta o por otro grupo */
  const aCuenta = await a.post('/panel/grupo/renombrar', a.cookie, { grupo: 'casa', nombre: 'ana' });
  assert.match(aCuenta.headers.get('location') || '', /aviso=ocupado/);
  await a.almacen.crearGrupo({ nombre: 'otro', creador: 'herme' });
  const aGrupo = await a.post('/panel/grupo/renombrar', a.cookie, { grupo: 'casa', nombre: 'otro' });
  assert.match(aGrupo.headers.get('location') || '', /aviso=ocupado/);

  /* renombrar un almacén extra del grupo */
  const esp = await a.post('/panel/grupo/espacio/renombrar', a.cookie, { grupo: 'casa', espacio: 'viaje', nombre: 'playa' });
  assert.match(esp.headers.get('location') || '', /\/panel\/grupos\?aviso=renombrado/);
  const g2 = await a.almacen.grupo('casa');
  assert.equal(g2.almacenes.viaje, undefined);
  assert.ok(g2.almacenes.playa);
  assert.equal(g2.almacenes.playa.abierto, 'lectura');
  assert.equal((await a.almacen.leer('casa+playa', 'maleta.txt')).cuerpo.toString(), 'pasaporte');
  assert.equal(await a.almacen.leer('casa+viaje', 'maleta.txt'), null);
  assert.equal((await a.almacen.token('t-ge')).extra[0].direccion, 'casa+playa');
  const espNo = await a.post('/panel/grupo/espacio/renombrar', a.cookieAna, { grupo: 'casa', espacio: 'playa', nombre: 'otra' });
  assert.match(espNo.headers.get('location') || '', /aviso=permiso/);
  await a.cerrar();
});

test('renombrar app y sus almacenes: dirección nueva, permisos y documentos intactos', async () => {
  const a = await arrancar();
  await a.almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await a.almacen.crearAlmacenGrupo('recetas', 'fotos', 'herme');
  await a.almacen.escribir('recetas', 'sopa.txt', Buffer.from('verduras'), 'text/plain');
  await a.almacen.escribir('recetas+fotos', 'plato.txt', Buffer.from('foto'), 'text/plain');
  await a.almacen.darLectura('recetas', 'fotos', 'ana', true);
  await a.almacen.setApertura('recetas', '', 'lectura');
  await a.almacen.guardarToken({ token: 't-app', usuario: 'recetas', scope: 'sopa:rw', app: 'x.test' });

  const resumen = await (await fetch(`${a.base}/panel/misapps/recetas`, { headers: { cookie: a.cookie } })).text();
  assert.match(resumen, /action="panel\/misapps\/renombrar"/);
  assert.match(resumen, /Renombrar app/);
  const card = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes`, { headers: { cookie: a.cookie } })).text();
  assert.match(card, /action="panel\/misapps\/almacen\/renombrar"/);

  const no = await a.post('/panel/misapps/renombrar', a.cookieAna, { app: 'recetas', nombre: 'comidas' });
  assert.match(no.headers.get('location') || '', /aviso=permiso/);

  const r = await a.post('/panel/misapps/renombrar', a.cookie, { app: 'recetas', nombre: 'comidas' });
  assert.match(r.headers.get('location') || '', /\/panel\/misapps\/comidas\?aviso=renombrada/);
  assert.equal(await a.almacen.app('recetas'), null);
  const app = await a.almacen.app('comidas');
  assert.ok(app && app.tipo === 'app');
  assert.equal((await a.almacen.leer('comidas', 'sopa.txt')).cuerpo.toString(), 'verduras');
  assert.equal((await a.almacen.leer('comidas+fotos', 'plato.txt')).cuerpo.toString(), 'foto');
  assert.equal(await a.almacen.leer('recetas', 'sopa.txt'), null);
  assert.equal((await a.almacen.token('t-app')).usuario, 'comidas');
  assert.equal(await a.almacen.permisoEnAlmacen('comidas', 'fotos', 'ana'), 'r', 'permiso por cuenta conservado');
  assert.equal(await a.almacen.permisoEnAlmacen('comidas', '', 'ana'), 'r', 'apertura por defecto conservada');

  const esp = await a.post('/panel/misapps/almacen/renombrar', a.cookie, { app: 'comidas', espacio: 'fotos', nombre: 'imagenes' });
  assert.match(esp.headers.get('location') || '', /\/panel\/misapps\/comidas\/almacenes\?aviso=renombrado/);
  const app2 = await a.almacen.app('comidas');
  assert.equal(app2.almacenes.fotos, undefined);
  assert.ok(app2.almacenes.imagenes);
  assert.equal((await a.almacen.leer('comidas+imagenes', 'plato.txt')).cuerpo.toString(), 'foto');
  assert.equal(await a.almacen.permisoEnAlmacen('comidas', 'imagenes', 'ana'), 'r');

  const ocupado = await a.post('/panel/misapps/renombrar', a.cookie, { app: 'comidas', nombre: 'ana' });
  assert.match(ocupado.headers.get('location') || '', /aviso=ocupado/);
  assert.ok(await a.almacen.app('comidas'));
  await a.cerrar();
});
