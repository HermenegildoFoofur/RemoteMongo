/** Mis Apps: apps propias (app@dominio) con almacenes, miembros, permisos y conexiones. */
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

async function entrar(base, usuario) {
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario, clave: 'contrasena-larga' }), redirect: 'manual' });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cookieHerm = await entrar(base, 'herme');
  const cookieAna = await entrar(base, 'ana');
  return {
    base, almacen, cookieHerm, cookieAna,
    post: (ruta, cookie, campos) => fetch(`${base}${ruta}`, { ...formulario(campos), headers: { cookie }, redirect: 'manual' }),
    cerrar: () => new Promise((x) => servidor.close(x)),
  };
}

test('mis apps: crear una app, verla en el listado y en el menú lateral', async () => {
  const { base, post, almacen, cookieHerm, cerrar } = await arrancar();
  const lista0 = await (await fetch(`${base}/panel/misapps`, { headers: { cookie: cookieHerm } })).text();
  assert.match(lista0, /id="menu-lateral"/);
  assert.match(lista0, /href="panel\/misapps"/);
  assert.match(lista0, /aria-current="page"[^>]*>[\s\S]{0,320}Mis Apps/);
  assert.match(lista0, /Todavía no tienes ninguna app/);

  const r = await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=creado/);

  const app = await almacen.app('recetas');
  assert.ok(app, 'la app existe en el almacén');
  assert.equal(app.tipo, 'app');
  assert.equal(app.creador, 'herme');
  assert.deepEqual(app.miembros, ['herme']);

  const lista = await (await fetch(`${base}/panel/misapps`, { headers: { cookie: cookieHerm } })).text();
  assert.match(lista, /recetas@datos\.test/);
  assert.match(lista, /href="panel\/misapps\/recetas"/);

  /* no sale en el listado de grupos */
  const grupos = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieHerm } })).text();
  assert.ok(!grupos.includes('recetas@datos.test'));
  assert.equal((await almacen.listarGrupos()).some((g) => g.nombre === 'recetas'), false);
  assert.equal((await almacen.gruposDe('herme')).some((g) => g.nombre === 'recetas'), false);
  assert.equal((await almacen.appsDe('herme')).some((g) => g.nombre === 'recetas'), true);
  await cerrar();
});

test('mis apps: nombre repetido o de una cuenta/grupo se rechaza', async () => {
  const { base, post, almacen, cookieHerm, cerrar } = await arrancar();
  for (const [nombre, aviso] of [['ana', 'ocupado'], ['familia', 'ocupado'], ['mal nombre', 'nombre'], ['x', 'nombre']]) {
    const r = await post('/panel/misapps/crear', cookieHerm, { nombre });
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location') || '', new RegExp(`aviso=${aviso}`), `${nombre} → ${aviso}`);
  }
  assert.equal((await almacen.app('ana')), null);
  assert.equal((await almacen.app('familia')), null);

  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  const r2 = await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  assert.match(r2.headers.get('location') || '', /aviso=ocupado/);
  assert.equal((await almacen.appsDe('herme')).length, 1);
  await cerrar();
});

test('mis apps: la configuración de la app tiene su propio menú lateral y secciones', async () => {
  const { base, post, cookieHerm, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });

  const resumen = await (await fetch(`${base}/panel/misapps/recetas`, { headers: { cookie: cookieHerm } })).text();
  assert.match(resumen, /aria-label="Menú de la app"/);
  for (const texto of ['Resumen', 'Almacenes', 'Miembros', 'Apps conectadas', 'Datos', 'Registro', '← Mis Apps']) {
    assert.ok(resumen.includes(texto), `falta «${texto}» en el menú de la app`);
  }
  assert.match(resumen, /aria-current="page"[^>]*>[\s\S]{0,320}Resumen/);
  for (const [ruta, activo] of [['/almacenes', 'Almacenes'], ['/miembros', 'Miembros'], ['/conectadas', 'Apps conectadas']]) {
    const html = await (await fetch(`${base}/panel/misapps/recetas${ruta}`, { headers: { cookie: cookieHerm } })).text();
    assert.match(html, new RegExp(`aria-current="page"[^>]*>[\\s\\S]{0,320}${activo}`));
  }
  await cerrar();
});

test('mis apps: crear almacén app+nombre@, compartirlo como miembro y repartir escritura', async () => {
  const { base, post, almacen, cookieHerm, cookieAna, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  const r = await post('/panel/misapps/almacen', cookieHerm, { app: 'recetas', espacio: 'fotos' });
  assert.match(r.headers.get('location') || '', /aviso=espacio/);
  let app = await almacen.app('recetas');
  assert.ok(app.almacenes.fotos, 'el almacén extra existe');

  /* un extraño no ve la app */
  const fuera = await fetch(`${base}/panel/misapps/recetas`, { headers: { cookie: cookieAna }, redirect: 'manual' });
  assert.equal(fuera.status, 302);
  assert.match(fuera.headers.get('location') || '', /aviso=permiso/);

  /* miembro */
  const m = await post('/panel/misapps/miembro', cookieHerm, { app: 'recetas', miembro: 'ana', accion: 'poner' });
  assert.match(m.headers.get('location') || '', /aviso=miembro/);
  app = await almacen.app('recetas');
  assert.ok(app.miembros.includes('ana'));
  assert.equal(await almacen.permisoEnAlmacen('recetas', '', 'ana'), 'r');
  assert.equal(await almacen.permisoEnAlmacen('recetas', 'fotos', 'ana'), 'r');

  /* ana ya entra y ve el menú de la app */
  const ver = await (await fetch(`${base}/panel/misapps/recetas`, { headers: { cookie: cookieAna } })).text();
  assert.match(ver, /aria-label="Menú de la app"/);
  /* pero no puede cambiar miembros */
  const noPerm = await post('/panel/misapps/miembro', cookieAna, { app: 'recetas', miembro: 'herme', accion: 'quitar' });
  assert.match(noPerm.headers.get('location') || '', /aviso=permiso/);
  assert.ok((await almacen.app('recetas')).miembros.includes('herme'));

  /* escritura del almacén por defecto y del extra */
  const w = await post('/panel/misapps/escritura', cookieHerm, { app: 'recetas', espacio: 'fotos', miembro: 'ana', si: '1' });
  assert.match(w.headers.get('location') || '', /aviso=escritura/);
  assert.equal(await almacen.permisoEnAlmacen('recetas', 'fotos', 'ana'), 'rw');
  assert.equal(await almacen.permisoEnAlmacen('recetas', '', 'ana'), 'r');
  await post('/panel/misapps/escritura', cookieHerm, { app: 'recetas', espacio: 'fotos', miembro: 'ana', si: '0' });
  assert.equal(await almacen.permisoEnAlmacen('recetas', 'fotos', 'ana'), 'r');

  /* quitar miembro */
  await post('/panel/misapps/miembro', cookieHerm, { app: 'recetas', miembro: 'ana', accion: 'quitar' });
  assert.equal(await almacen.permisoEnAlmacen('recetas', '', 'ana'), null);
  await cerrar();
});

test('mis apps: una app se usa como dirección remoteStorage (token sobre app@dominio)', async () => {
  const { base, post, almacen, cookieHerm, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  await post('/panel/misapps/almacen', cookieHerm, { app: 'recetas', espacio: 'fotos' });
  const token = await almacen.guardarToken({
    token: 'tok-recetas-app', usuario: 'recetas', scope: 'recetas:rw',
    app: 'https://notas.test', etiqueta: 'notas.test', dispositivo: 'Móvil', caduca: null,
  });
  assert.ok(token);

  const r = await fetch(`${base}/storage/recetas/recetas/plato.json`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer tok-recetas-app', 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre: 'lentejas' }),
  });
  assert.equal(r.status, 200);
  const leido = await (await fetch(`${base}/storage/recetas/recetas/plato.json`, {
    headers: { Authorization: 'Bearer tok-recetas-app' },
  })).json();
  assert.deepEqual(leido, { nombre: 'lentejas' });

  /* la app conectada sale en su pestaña y se puede desconectar */
  const conectadas = await (await fetch(`${base}/panel/misapps/recetas/conectadas`, { headers: { cookie: cookieHerm } })).text();
  assert.match(conectadas, /notas\.test/);
  assert.match(conectadas, /Móvil/);
  const rev = await post('/panel/misapps/revocar', cookieHerm, { app: 'recetas', ids: token });
  assert.match(rev.headers.get('location') || '', /conectadas\?aviso=revocado/);
  assert.equal((await almacen.listarTokens('recetas')).length, 0);

  /* el explorador de la app lleva su menú lateral */
  const datos = await (await fetch(`${base}/datos/grupo/recetas`, { headers: { cookie: cookieHerm } })).text();
  assert.match(datos, /aria-label="Menú de la app"/);
  assert.match(datos, /aria-current="page"[^>]*>[\s\S]{0,320}Datos/);
  await cerrar();
});

test('mis apps: borrar la app se lleva almacenes y documentos, y solo la borra su dueño', async () => {
  const { base, post, almacen, cookieHerm, cookieAna, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  await almacen.escribir('recetas', 'recetas/a.json', '{"a":1}', 'application/json');
  await almacen.guardarToken({ token: 't-app', usuario: 'recetas', scope: 'recetas:rw', app: 'x.test' });
  await post('/panel/misapps/miembro', cookieHerm, { app: 'recetas', miembro: 'ana', accion: 'poner' });

  /* ana no puede borrarla */
  const no = await post('/panel/misapps/borrar', cookieAna, { app: 'recetas' });
  assert.match(no.headers.get('location') || '', /aviso=permiso/);
  assert.ok(await almacen.app('recetas'));

  const si = await post('/panel/misapps/borrar', cookieHerm, { app: 'recetas' });
  assert.match(si.headers.get('location') || '', /aviso=borrado/);
  assert.equal(await almacen.app('recetas'), null);
  assert.equal((await almacen.listadoDe('recetas')).length, 0);
  assert.equal((await almacen.listarTokens('recetas')).length, 0);
  await cerrar();
});

test('mis apps: un miembro no puede borrar la app ni cambiar almacenes ajenos; el dueño sí', async () => {
  const { post, almacen, cookieHerm, cookieAna, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  await post('/panel/misapps/miembro', cookieHerm, { app: 'recetas', miembro: 'ana', accion: 'poner' });
  await post('/panel/misapps/almacen', cookieHerm, { app: 'recetas', espacio: 'fotos' });

  const b = await post('/panel/misapps/almacen/borrar', cookieAna, { app: 'recetas', espacio: 'fotos' });
  assert.match(b.headers.get('location') || '', /aviso=permiso/);
  assert.ok((await almacen.app('recetas')).almacenes.fotos);

  const ok = await post('/panel/misapps/almacen/borrar', cookieHerm, { app: 'recetas', espacio: 'fotos' });
  assert.match(ok.headers.get('location') || '', /aviso=borrado_almacen/);
  assert.equal((await almacen.app('recetas')).almacenes.fotos, undefined);
  await cerrar();
});

test('mis apps: el registro de la app lo ve el dueño y sus miembros', async () => {
  const { base, post, almacen, cookieHerm, cookieAna, cerrar } = await arrancar();
  await post('/panel/misapps/crear', cookieHerm, { nombre: 'recetas' });
  await post('/panel/misapps/miembro', cookieHerm, { app: 'recetas', miembro: 'ana', accion: 'poner' });
  await almacen.anotar({ direccion: 'recetas', quien: 'herme', app: 'notas.test', accion: 'guardar', ruta: 'recetas/a.json', bytes: 7 });
  for (const c of [cookieHerm, cookieAna]) {
    const html = await (await fetch(`${base}/panel/registro?grupo=recetas`, { headers: { cookie: c } })).text();
    assert.match(html, /recetas\/a\.json/);
  }
  await cerrar();
});
