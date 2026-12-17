/** Crear almacenes en un grupo: solo el creador y los miembros que él autorice. */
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
  for (const [u, c] of [['herme', 'contrasena-larga'], ['prima', 'otra-contrasena'], ['otro', 'tercera-clave']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave(c, sal), sal, rol: 'usuario' });
  }
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.ponerMiembro('familia', 'prima', true);
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (usuario, clave) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario, clave }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const post = async (camino, cookie, campos) => fetch(`${base}${camino}`, {
    ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
  });
  return { base, almacen, entrar, post, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('crear almacenes: por defecto los miembros pueden; el creador puede quitarlo', async () => {
  const a = await arrancar();
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'herme'), true);
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'prima'), true, 'miembro: como antes');
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'otro'), false, 'quien no es miembro no');

  const cookieH = await a.entrar('herme', 'contrasena-larga');
  const cookieP = await a.entrar('prima', 'otra-contrasena');

  // prima crea un almacén (por defecto puede)
  const suyo = await a.post('/panel/grupo/espacio', cookieP, { grupo: 'familia', espacio: 'viajes' });
  assert.match(suyo.headers.get('location') || '', /aviso=espacio/);

  // herme le quita el permiso
  const quita = await a.post('/panel/grupo/crear', cookieH, { grupo: 'familia', miembro: 'prima', si: '0' });
  assert.match(quita.headers.get('location') || '', /aviso=crear/);
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'prima'), false);

  const noPuede = await a.post('/panel/grupo/espacio', cookieP, { grupo: 'familia', espacio: 'otro-mas' });
  assert.match(noPuede.headers.get('location') || '', /aviso=permiso/);
  assert.equal((await a.almacen.grupo('familia')).almacenes['otro-mas'], undefined, 'no se creó');

  // solo el creador del grupo puede cambiar quién crea
  const ajena = await a.post('/panel/grupo/crear', cookieP, { grupo: 'familia', miembro: 'prima', si: '1' });
  assert.match(ajena.headers.get('location') || '', /aviso=permiso/);
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'prima'), false);

  // y herme se lo devuelve
  await a.post('/panel/grupo/crear', cookieH, { grupo: 'familia', miembro: 'prima', si: '1' });
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'prima'), true);
  const otraVez = await a.post('/panel/grupo/espacio', cookieP, { grupo: 'familia', espacio: 'casa' });
  assert.match(otraVez.headers.get('location') || '', /aviso=espacio/);
  await a.cerrar();
});

test('crear almacenes: la página enseña el permiso y esconde el formulario si no toca', async () => {
  const a = await arrancar();
  const cookieH = await a.entrar('herme', 'contrasena-larga');
  const cookieP = await a.entrar('prima', 'otra-contrasena');

  const comoCreador = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie: cookieH } })).text();
  assert.match(comoCreador, /Pueden crear almacenes nuevos/);
  assert.match(comoCreador, /Quitar crear a prima/, 'el creador ve el botón para quitarlo');
  assert.match(comoCreador, /Crear un almacén en el grupo/);

  await a.post('/panel/grupo/crear', cookieH, { grupo: 'familia', miembro: 'prima', si: '0' });
  const comoPrima = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie: cookieP } })).text();
  assert.doesNotMatch(comoPrima, /Crear un almacén en el grupo/, 'sin permiso no ve el formulario');
  assert.match(comoPrima, /autorice pueden crear almacenes/);
  assert.doesNotMatch(comoPrima, /Quitar crear a/, 'y no toca los permisos');
  await a.cerrar();
});

test('crear almacenes: abrir el almacén a cualquiera no da permiso para crear más almacenes', async () => {
  const a = await arrancar();
  await a.almacen.setApertura('familia', '', 'escritura');
  const cookieO = await a.entrar('otro', 'tercera-clave');
  assert.equal(await a.almacen.puedeCrearAlmacen('familia', 'otro'), false);
  const r = await a.post('/panel/grupo/espacio', cookieO, { grupo: 'familia', espacio: 'nuevo' });
  assert.match(r.headers.get('location') || '', /aviso=permiso/);
  assert.equal((await a.almacen.grupo('familia')).almacenes['nuevo'], undefined);
  // pero sí puede escribir en el almacén abierto
  assert.equal(await a.almacen.permisoEnAlmacen('familia', '', 'otro'), 'rw');
  await a.cerrar();
});
