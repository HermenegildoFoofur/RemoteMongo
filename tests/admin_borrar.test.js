/** Administración: borrar una cuenta entera (con confirmación) y registro global. */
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
  await almacen.crearUsuario({ usuario: 'otro', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearEspacio('otro', 'casa');
  await almacen.escribir('otro', 'notas/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('otro+casa', 'notas/b.json', '{"b":2}', 'application/json');
  await almacen.guardarToken({ token: 'tok-otro', usuario: 'otro', scope: 'notas:rw', app: 'app.test', dispositivo: 'X' });
  await almacen.guardarToken({ token: 'tok-casa', usuario: 'otro+casa', scope: 'notas:rw', app: 'app.test', dispositivo: 'X' });
  await almacen.anotar({ direccion: 'otro', quien: 'otro', app: 'app.test', accion: 'guardar', ruta: 'notas/a.json' });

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
  return { base, almacen, entrar, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('admin: borrar cuenta pide confirmación y se lleva documentos, tokens y registro', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');

  // sin confirmar no borra
  const sin = await fetch(`${a.base}/admin/borrar-usuario`, { ...formulario({ usuario: 'otro' }), headers: { ...formulario({}).headers, cookie } });
  assert.match(sin.headers.get('location') || '', /aviso=confirma/);
  assert.ok(await a.almacen.usuario('otro'));

  const r = await fetch(`${a.base}/admin/borrar-usuario`, {
    ...formulario({ usuario: 'otro', confirmar: '1' }),
    headers: { ...formulario({}).headers, cookie },
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=borrado/);

  assert.equal(await a.almacen.usuario('otro'), null, 'la cuenta no existe');
  assert.equal(await a.almacen.leer('otro', 'notas/a.json'), null, 'sus documentos tampoco');
  assert.equal(await a.almacen.leer('otro+casa', 'notas/b.json'), null, 'ni los de sus almacenes');
  assert.equal((await a.almacen.listarTokens('otro')).length, 0);
  assert.equal((await a.almacen.listarTokens('otro+casa')).length, 0);
  assert.equal((await a.almacen.operacionesDe('otro')).length, 0);
  await a.cerrar();
});

test('admin: no te borres a ti mismo y un usuario normal no puede borrar', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const yo = await fetch(`${a.base}/admin/borrar-usuario`, {
    ...formulario({ usuario: 'herme', confirmar: '1' }), headers: { ...formulario({}).headers, cookie },
  });
  assert.match(yo.headers.get('location') || '', /aviso=propia/);
  assert.ok(await a.almacen.usuario('herme'));

  const cookieO = await a.entrar('otro', 'otra-contrasena');
  const r = await fetch(`${a.base}/admin/borrar-usuario`, {
    ...formulario({ usuario: 'herme', confirmar: '1' }), headers: { ...formulario({}).headers, cookie: cookieO },
  });
  assert.equal(r.status, 403);
  assert.ok(await a.almacen.usuario('herme'));
  await a.cerrar();
});

test('admin: el registro sin filtro enseña las operaciones de todas las cuentas', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const r = await fetch(`${a.base}/panel/registro`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /todos los almacenes/);
  assert.match(html, /notas\/a\.json/);
  assert.match(html, /<td[^>]*>otro<\/td>/);

  const cookieO = await a.entrar('otro', 'otra-contrasena');
  const fuera = await fetch(`${a.base}/panel/registro`, { headers: { cookie: cookieO }, redirect: 'manual' });
  assert.equal(fuera.status, 302, 'sin administración no hay registro global');
  await a.cerrar();
});
