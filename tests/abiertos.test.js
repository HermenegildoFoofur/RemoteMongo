/** Almacenes abiertos a cualquier cuenta del servidor y registro de operaciones. */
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
  for (const [u, c, rol] of [['herme', 'contrasena-larga', 'admin'], ['prima', 'otra-contrasena', 'usuario'], ['otro', 'tercera-clave', 'usuario']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave(c, sal), sal, rol });
  }
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.crearAlmacenGrupo('familia', 'casa', 'herme');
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

test('abiertos: solo miembros hasta que se abre; luego lectura o escritura para cualquiera', async () => {
  const a = await arrancar();
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), null);
  await a.almacen.ponerMiembro('familia', 'prima', true);
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'prima'), 'r', 'miembro sin escritura: lee');

  assert.equal(await a.almacen.setApertura('familia', 'casa', 'lectura'), true);
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), 'r');
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'prima'), 'r');

  await a.almacen.setApertura('familia', 'casa', 'escritura');
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), 'rw');

  await a.almacen.setApertura('familia', 'casa', 'vete-a-saber');
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), null, 'lo raro se cierra');
  await a.cerrar();
});

test('abiertos: solo el creador del almacén cambia la apertura', async () => {
  const a = await arrancar();
  const cookieP = await a.entrar('prima', 'otra-contrasena');
  const r = await a.post('/panel/grupo/abierto', cookieP, { grupo: 'familia', espacio: 'casa', abierto: 'escritura' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=permiso/);
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), null);

  const cookieH = await a.entrar('herme', 'contrasena-larga');
  const ok = await a.post('/panel/grupo/abierto', cookieH, { grupo: 'familia', espacio: 'casa', abierto: 'lectura' });
  assert.match(ok.headers.get('location') || '', /aviso=abierto/);
  assert.equal(await a.almacen.permisoEnAlmacen('familia', 'casa', 'otro'), 'r');
  await a.cerrar();
});

test('abiertos: una cuenta ajena autoriza la app y queda anotada como quien la usa', async () => {
  const a = await arrancar();
  await a.almacen.setApertura('familia', 'casa', 'escritura');
  const cookieO = await a.entrar('otro', 'tercera-clave');
  const r = await a.post('/oauth/familia%2Bcasa', cookieO, {
    scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
    cliente: 'cli-otro', dispositivo: 'Móvil de otro',
  });
  assert.equal(r.status, 302, 'autoriza sin ser miembro del grupo');
  const loc = r.headers.get('location') || '';
  const token = new URLSearchParams(new URL(loc).hash.slice(1)).get('access_token');
  assert.ok(token, 'devuelve token en el fragmento');

  const tokens = await a.almacen.listarTokens('familia+casa');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].aprobadoPor, 'otro');

  const usan = await a.almacen.usuariosDeAlmacen('familia', 'casa', ['herme', 'prima']);
  assert.deepEqual(usan.ajenos, ['otro'], 'el creador ve quién de fuera lo usa');
  assert.deepEqual(usan.todos, ['otro']);
  await a.cerrar();
});

test('registro: guardar y borrar por la app quedan anotados con quién y qué app', async () => {
  const a = await arrancar();
  await a.almacen.setApertura('familia', 'casa', 'escritura');
  const cookieO = await a.entrar('otro', 'tercera-clave');
  const r = await a.post('/oauth/familia%2Bcasa', cookieO, {
    scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
    cliente: 'cli-otro', dispositivo: 'Móvil de otro',
  });
  const token = new URLSearchParams(new URL(r.headers.get('location')).hash.slice(1)).get('access_token');
  const cabeceras = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const put = await fetch(`${a.base}/storage/familia+casa/notas/a.json`, {
    method: 'PUT', headers: cabeceras, body: '{"x":1}',
  });
  assert.equal(put.status, 200);
  const del = await fetch(`${a.base}/storage/familia+casa/notas/a.json`, { method: 'DELETE', headers: cabeceras });
  assert.equal(del.status, 200);

  const ops = await a.almacen.operacionesDe('familia+casa');
  assert.equal(ops.length, 2);
  assert.equal(ops[0].accion, 'borrar');
  assert.equal(ops[0].quien, 'otro');
  assert.equal(ops[0].ruta, 'notas/a.json');
  assert.match(ops[0].app, /app\.test/, 'con qué app');
  assert.equal(ops[1].accion, 'guardar');
  assert.equal(ops[1].quien, 'otro');

  // la página del registro la ve el creador; una cuenta ajena no
  const cookieH = await a.entrar('herme', 'contrasena-larga');
  const pagina = await fetch(`${a.base}/panel/registro?direccion=familia%2Bcasa`, { headers: { cookie: cookieH } });
  const html = await pagina.text();
  assert.equal(pagina.status, 200);
  assert.match(html, /borrar/);
  assert.match(html, /notas\/a\.json/);
  assert.match(html, /otro/);

  const ajena = await fetch(`${a.base}/panel/registro?direccion=familia%2Bcasa`,
    { headers: { cookie: cookieO }, redirect: 'manual' });
  assert.equal(ajena.status, 302);
  await a.cerrar();
});

test('registro: se poda solo y se queda con lo último', async () => {
  const a = await arrancar();
  for (let i = 0; i < 6; i++) {
    await a.almacen.anotar({ direccion: 'herme', quien: 'herme', app: 'app', accion: 'guardar', ruta: `n/${i}.json` });
  }
  await a.almacen.podarOperaciones('herme', 3);
  const ops = await a.almacen.operacionesDe('herme');
  assert.equal(ops.length, 3);
  assert.deepEqual(ops.map((o) => o.ruta), ['n/5.json', 'n/4.json', 'n/3.json']);
  await a.cerrar();
});

test('grupos: cada conexión dice con qué cuenta se autorizó y hay registro por grupo', async () => {
  const a = await arrancar();
  await a.almacen.setApertura('familia', 'casa', 'escritura');
  const cookieO = await a.entrar('otro', 'tercera-clave');
  const r = await a.post('/oauth/familia%2Bcasa', cookieO, {
    scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
    cliente: 'cli-otro', dispositivo: 'Móvil de otro',
  });
  const token = new URLSearchParams(new URL(r.headers.get('location')).hash.slice(1)).get('access_token');

  const cookieH = await a.entrar('herme', 'contrasena-larga');
  const html = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie: cookieH } })).text();
  assert.match(html, /conectada por <span class="mono">otro<\/span>/, 'la vista de grupo dice quién autorizó');
  assert.match(html, /panel\/registro\?grupo=familia/, 'y enlaza al registro del grupo');

  // una escritura y el registro del grupo la enseña, con el almacén
  await fetch(`${a.base}/storage/familia+casa/notas/x.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{"x":1}',
  });
  const reg = await (await fetch(`${a.base}/panel/registro?grupo=familia`, { headers: { cookie: cookieH } })).text();
  assert.match(reg, /notas\/x\.json/);
  assert.match(reg, /familia\+casa/, 'con la columna del almacén');
  assert.match(reg, /<td[^>]*>otro<\/td>/, 'y quién lo hizo');
  await a.cerrar();
});
