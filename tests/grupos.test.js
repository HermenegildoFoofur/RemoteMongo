/** Almacenes compartidos: todos leen; escribe quien el creador del almacén autorice. */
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
  await almacen.crearUsuario({ usuario: 'prima', hash: hashClave('tercera-clave', sal), sal, rol: 'usuario' });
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
  const post = (ruta, cookie, campos) => fetch(`${base}${ruta}`, {
    ...formulario(campos),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  return { base, almacen, entrar, post, cerrar: () => new Promise((r) => servidor.close(r)) };
}

async function conGrupo() {
  const ctx = await arrancar();
  const cookieAdela = await ctx.entrar('adela', 'contrasena-larga');
  const cookieHermano = await ctx.entrar('hermano', 'otra-contrasena');
  await ctx.post('/panel/grupo', cookieAdela, { grupo: 'familia' });
  await ctx.post('/panel/grupo/miembro', cookieAdela, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  return { ...ctx, cookieAdela, cookieHermano };
}

test('grupos: el nombre no puede ser el de una cuenta', async () => {
  const { post, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar('adela', 'contrasena-larga');
  assert.match((await post('/panel/grupo', cookie, { grupo: 'hermano' })).headers.get('location'), /aviso=ocupado/);
  assert.match((await post('/panel/grupo', cookie, { grupo: 'familia' })).headers.get('location'), /aviso=creado/);
  assert.equal((await almacen.grupo('familia')).creador, 'adela');
  await cerrar();
});

test('grupos: los miembros solo los toca el creador', async () => {
  const { post, almacen, entrar, cerrar } = await arrancar();
  const cookieAdela = await entrar('adela', 'contrasena-larga');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  await post('/panel/grupo', cookieAdela, { grupo: 'familia' });

  await post('/panel/grupo/miembro', cookieHermano, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  assert.equal((await almacen.grupo('familia')).miembros.length, 1, 'quien no lo creó no se mete solo');

  await post('/panel/grupo/miembro', cookieAdela, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  assert.deepEqual((await almacen.grupo('familia')).miembros, ['adela', 'hermano']);
  await cerrar();
});

test('grupos: cualquier miembro crea almacenes y todos pueden leer', async () => {
  const { post, almacen, cookieHermano, cerrar } = await conGrupo();
  const r = await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  assert.match(r.headers.get('location'), /aviso=espacio/);

  const grupo = await almacen.grupo('familia');
  assert.equal(grupo.almacenes.viajes.creador, 'hermano');
  assert.deepEqual(grupo.almacenes.viajes.escritura, ['hermano']);
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'adela'), 'r', 'los demás leen');
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'hermano'), 'rw');
  await cerrar();
});

test('grupos: el creador del almacén reparte la escritura', async () => {
  const { post, almacen, cookieAdela, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  await post('/panel/grupo/escritura', cookieAdela, { grupo: 'familia', espacio: 'viajes', miembro: 'adela', si: '1' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'adela'), 'r', 'no es su almacén');

  await post('/panel/grupo/escritura', cookieHermano, { grupo: 'familia', espacio: 'viajes', miembro: 'adela', si: '1' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'adela'), 'rw');

  await post('/panel/grupo/escritura', cookieHermano, { grupo: 'familia', espacio: 'viajes', miembro: 'adela', si: '0' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'adela'), 'r');
  await cerrar();
});

test('grupos: permiso a una app según lo que puedas escribir en ese almacén', async () => {
  const { base, almacen, post, cookieAdela, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  const pedir = (cookie, scope, direccion) => fetch(`${base}/oauth/${direccion}`, {
    ...formulario({ scope, redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });

  assert.equal((await pedir(cookieAdela, 'notas:rw', 'familia+viajes')).status, 403, 'lee pero no escribe');
  assert.equal((await pedir(cookieAdela, 'notas:r', 'familia+viajes')).status, 302);
  assert.equal((await pedir(cookieHermano, 'notas:rw', 'familia+viajes')).status, 302);
  assert.equal((await almacen.listarTokens('familia+viajes')).length, 2);
  await cerrar();
});

test('grupos: sin ser miembro no se entra ni se ve', async () => {
  const { base, almacen, entrar, cerrar } = await conGrupo();
  const cookiePrima = await entrar('prima', 'tercera-clave');
  assert.equal((await fetch(`${base}/panel/apps?grupo=familia`, { headers: { cookie: cookiePrima } })).status, 403);

  const oauth = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:r', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'X' }),
    headers: { cookie: cookiePrima, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(oauth.status, 401);
  assert.equal(await almacen.permisoEnAlmacen('familia', '', 'prima'), null);
  await cerrar();
});

test('grupos: los datos de cada almacén van aparte y se borran con el almacén', async () => {
  const { post, almacen, cookieAdela, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  await almacen.escribir('familia+viajes', 'notas/a.json', '{"x":1}', 'application/json');
  await almacen.escribir('adela', 'notas/a.json', '{"y":2}', 'application/json');

  assert.ok(await almacen.leer('familia+viajes', 'notas/a.json'));
  assert.equal(String((await almacen.leer('adela', 'notas/a.json')).cuerpo), '{"y":2}');

  await post('/panel/grupo/almacen/borrar', cookieAdela, { grupo: 'familia', espacio: 'viajes' });
  assert.ok((await almacen.grupo('familia')).almacenes.viajes, 'adela no lo creó');

  await post('/panel/grupo/almacen/borrar', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  assert.equal((await almacen.grupo('familia')).almacenes.viajes, undefined);
  assert.equal(await almacen.leer('familia+viajes', 'notas/a.json'), null);
  assert.ok(await almacen.leer('adela', 'notas/a.json'), 'la cuenta de adela sigue igual');
  await cerrar();
});

test('grupos: se ve en el panel con sus almacenes y su creador', async () => {
  const { base, post, cookieAdela, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieAdela } })).text();
  assert.match(html, /familia\+viajes@datos\.test/);
  assert.match(html, /creado por hermano/);
  assert.match(html, /Quién puede escribir aquí/);
  await cerrar();
});
