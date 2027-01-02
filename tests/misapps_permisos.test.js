/** Almacenes de una app: sin miembros de app; permisos por almacén (por defecto y por cuenta). */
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
  for (const [nombre, rol] of [['herme', 'admin'], ['prima', 'usuario'], ['ajeno', 'usuario']]) {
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
  await almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await almacen.crearAlmacenGrupo('recetas', 'fotos', 'herme');
  return {
    base, almacen, cookie: await entrar('herme'), cookiePrima: await entrar('prima'),
    cerrar: () => new Promise((x) => srv.close(x)),
  };
}

const post = (base, cookie, camino, campos) => fetch(`${base}${camino}`, {
  ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
});

test('mis apps: la tarjeta del almacén trae permiso por defecto y permisos por cuenta, sin Miembros', async () => {
  const a = await arrancar();
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /action="panel\/misapps\/abierto"/);
  assert.match(html, /name="abierto"/);
  assert.match(html, /Solo cuentas con permiso/);
  assert.match(html, /Cualquier cuenta: solo leer/);
  assert.match(html, /Cualquier cuenta: leer y escribir/);
  assert.match(html, /action="panel\/misapps\/permiso"/);
  assert.match(html, /Dar permiso/);
  assert.match(html, /Con permiso en este almacén:/);
  assert.ok(!html.includes('/miembros'), 'la app no tiene pestaña de Miembros');
  assert.ok(!html.includes('>Miembros<'));

  /* una cuenta sin permiso no entra; con permiso de lectura ve la tarjeta pero no la configura */
  const sinPermiso = await fetch(`${a.base}/panel/misapps/recetas/almacenes`, { headers: { cookie: a.cookiePrima }, redirect: 'manual' });
  assert.equal(sinPermiso.status, 302);
  await a.almacen.darLectura('recetas', '', 'prima', true);
  const dePrima = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes`, { headers: { cookie: a.cookiePrima } })).text();
  assert.match(dePrima, /Quién puede entrar:/, 'lo ve, pero no lo puede cambiar');
  assert.ok(!dePrima.includes('action="panel/misapps/abierto"'));
  assert.ok(!dePrima.includes('action="panel/misapps/permiso"'));
  await a.cerrar();
});

test('mis apps: apertura del almacén (nadie / lectura / escritura) y solo la configura quien puede', async () => {
  const a = await arrancar();
  await a.almacen.darLectura('recetas', '', 'prima', true);

  const noPuede = await post(a.base, a.cookiePrima, '/panel/misapps/abierto', { app: 'recetas', espacio: '', abierto: 'escritura' });
  assert.match(noPuede.headers.get('location') || '', /aviso=permiso/);
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'ajeno'), null);

  const lectura = await post(a.base, a.cookie, '/panel/misapps/abierto', { app: 'recetas', espacio: '', abierto: 'lectura' });
  assert.match(lectura.headers.get('location') || '', /\/panel\/misapps\/recetas\/almacenes\?aviso=abierto/);
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'ajeno'), 'r');
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes?aviso=abierto`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /value="lectura" selected/);
  assert.match(html, /Quién puede entrar en el almacén: actualizado\./);

  const escritura = await post(a.base, a.cookie, '/panel/misapps/abierto', { app: 'recetas', espacio: 'fotos', abierto: 'escritura' });
  assert.match(escritura.headers.get('location') || '', /aviso=abierto/);
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', 'fotos', 'ajeno'), 'rw');

  await post(a.base, a.cookie, '/panel/misapps/abierto', { app: 'recetas', espacio: 'fotos', abierto: 'nadie' });
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', 'fotos', 'ajeno'), null);
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), 'r', 'el permiso por cuenta sigue valiendo');
  await a.cerrar();
});

test('mis apps: permisos por cuenta (lectura, escritura, quitar) y solo el dueño crea almacenes', async () => {
  const a = await arrancar();
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), null);

  const leer = await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'prima', nivel: 'r' });
  assert.match(leer.headers.get('location') || '', /aviso=permisos/);
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), 'r');
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes?aviso=permisos`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /prima · lectura/);
  assert.match(html, /Permisos del almacén actualizados\./);

  await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'prima', nivel: 'rw' });
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), 'rw');
  assert.equal((await a.almacen.app('recetas')).almacenes[''].lectura.includes('prima'), false);

  await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'prima', nivel: 'r' });
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), 'r');

  await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'prima', nivel: '' });
  assert.equal(await a.almacen.permisoEnAlmacen('recetas', '', 'prima'), null);

  /* el dueño y el creador del almacén no se tocan; cuenta inexistente se rechaza */
  const alDuenio = await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'herme', nivel: 'r' });
  assert.match(alDuenio.headers.get('location') || '', /aviso=miembro_malo/);
  const aNadie = await post(a.base, a.cookie, '/panel/misapps/permiso', { app: 'recetas', espacio: '', usuario: 'noexiste', nivel: 'r' });
  assert.match(aNadie.headers.get('location') || '', /aviso=miembro_malo/);

  /* solo el dueño de la app crea almacenes */
  assert.equal(await a.almacen.puedeCrearAlmacen('recetas', 'prima'), false);
  assert.equal(await a.almacen.puedeCrearAlmacen('recetas', 'herme'), true);
  const noCrear = await post(a.base, a.cookiePrima, '/panel/misapps/almacen', { app: 'recetas', espacio: 'otro' });
  assert.match(noCrear.headers.get('location') || '', /aviso=permiso/);
  const crear = await post(a.base, a.cookie, '/panel/misapps/almacen', { app: 'recetas', espacio: 'otro' });
  assert.match(crear.headers.get('location') || '', /aviso=espacio/);
  await a.cerrar();
});

test('mis apps: el registro con grupo o dirección de la app conserva el menú de la app', async () => {
  const a = await arrancar();
  for (const camino of ['/panel/registro?grupo=recetas', '/panel/registro?direccion=recetas%2Bfotos']) {
    const html = await (await fetch(`${a.base}${camino}`, { headers: { cookie: a.cookie } })).text();
    assert.match(html, /aria-label="Menú de la app"/, camino);
    assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,320}Registro/, camino);
    assert.match(html, /href="panel\/misapps\/recetas\/almacenes"/, camino);
    assert.ok(!html.includes('href="panel/buzon"'), `no debe salir el menú de la cuenta en ${camino}`);
  }
  await a.cerrar();
});
