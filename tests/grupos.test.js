/** Almacenes compartidos: grupos, miembros con permiso y OAuth del grupo. */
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
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'hermano', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrar = async (usuario, clave) => {
    const r = await fetch(`${base}/entrar`, { ...formulario({ usuario, clave }), redirect: 'manual' });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return { base, almacen, entrar, cerrar: () => new Promise((r) => servidor.close(r)) };
}

const crear = async (base, cookie, nombre) => fetch(`${base}/panel/grupo`, {
  ...formulario({ grupo: nombre }),
  headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
  redirect: 'manual',
});

test('grupos: crear, que no choque con una cuenta y que se vea', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar('adela', 'contrasena-larga');

  // choca con una cuenta existente
  const choque = await crear(base, cookie, 'hermano');
  assert.match(choque.headers.get('location'), /aviso=ocupado/);

  const ok = await crear(base, cookie, 'familia');
  assert.match(ok.headers.get('location'), /aviso=creado/);
  const grupo = await almacen.grupo('familia');
  assert.equal(grupo.creador, 'adela');
  assert.deepEqual(grupo.miembros, [{ usuario: 'adela', permiso: 'rw' }]);

  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie } })).text();
  assert.match(html, /familia/);
  assert.match(html, /familia@datos\.test/);
  await cerrar();
});

test('grupos: miembros y permisos solo los toca el creador', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookieAdela = await entrar('adela', 'contrasena-larga');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  await crear(base, cookieAdela, 'familia');

  // el hermano no es creador: no cambia nada
  await fetch(`${base}/panel/grupo/miembro`, {
    ...formulario({ grupo: 'familia', miembro: 'hermano', permiso: 'rw' }),
    headers: { cookie: cookieHermano, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal((await almacen.grupo('familia')).miembros.length, 1);

  // la creadora añade al hermano en solo lectura
  await fetch(`${base}/panel/grupo/miembro`, {
    ...formulario({ grupo: 'familia', miembro: 'hermano', permiso: 'r' }),
    headers: { cookie: cookieAdela, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(await almacen.permisoEnGrupo('familia', 'hermano'), 'r');

  // y le da escritura
  await fetch(`${base}/panel/grupo/miembro`, {
    ...formulario({ grupo: 'familia', miembro: 'hermano', permiso: 'rw' }),
    headers: { cookie: cookieAdela, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(await almacen.permisoEnGrupo('familia', 'hermano'), 'rw');
  await cerrar();
});

test('grupos: un miembro de solo lectura no puede dar escritura a una app', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookieAdela = await entrar('adela', 'contrasena-larga');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  await crear(base, cookieAdela, 'familia');
  await almacen.ponerMiembro('familia', 'hermano', 'r');

  const soloLectura = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie: cookieHermano, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(soloLectura.status, 403);

  const lectura = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:r', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie: cookieHermano, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(lectura.status, 302);
  assert.equal((await almacen.listarTokens('familia')).length, 1, 'el token es del grupo');
  await cerrar();
});

test('grupos: los datos del grupo están aparte de las cuentas', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookieAdela = await entrar('adela', 'contrasena-larga');
  await crear(base, cookieAdela, 'familia');

  const r = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:rw', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie: cookieAdela, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  const token = decodeURIComponent(new URL(r.headers.get('location')).hash.match(/access_token=([^&]+)/)[1]);

  const poner = await fetch(`${base}/storage/familia/notas/a.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: '{"x":1}',
  });
  assert.equal(poner.status, 200);
  assert.ok(await almacen.leer('familia', 'notas/a.json'));
  assert.equal(await almacen.leer('adela', 'notas/a.json'), null, 'no se mezcla con la cuenta');

  // el hermano, con su propia sesión, ve las apps del grupo
  await almacen.ponerMiembro('familia', 'hermano', 'r');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  const vista = await (await fetch(`${base}/panel/apps?grupo=familia`, { headers: { cookie: cookieHermano } })).text();
  assert.match(vista, /notas/);

  const intruso = await (await fetch(`${base}/panel/apps?grupo=familia`, { headers: { cookie: await entrar('hermano', 'otra-contrasena') } })).text();
  assert.match(intruso, /notas/, 'es miembro con lectura');
  await cerrar();
});

test('grupos: sin ser miembro no se puede ni mirar', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookieAdela = await entrar('adela', 'contrasena-larga');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  await crear(base, cookieAdela, 'familia');

  const vista = await fetch(`${base}/panel/apps?grupo=familia`, { headers: { cookie: cookieHermano } });
  assert.equal(vista.status, 403);

  const oauth = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:r', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie: cookieHermano, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(oauth.status, 401);
  await cerrar();
});

test('grupos: borrar el grupo se lleva sus datos', async () => {
  const { base, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar('adela', 'contrasena-larga');
  await crear(base, cookie, 'familia');
  await almacen.escribir('familia', 'notas/a.json', '{"x":1}', 'application/json');

  await fetch(`${base}/panel/grupo/borrar`, {
    ...formulario({ grupo: 'familia' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(await almacen.grupo('familia'), null);
  assert.equal(await almacen.leer('familia', 'notas/a.json'), null);
  await cerrar();
});
