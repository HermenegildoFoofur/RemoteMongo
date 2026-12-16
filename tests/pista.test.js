/** Recordatorio de contraseña en el perfil (y que el correo ya no está). */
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

test('pista: recordatorio de contraseña en el perfil y en la pantalla de no acordarse', async () => {
  const a = await arrancar();
  const panel0 = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(panel0, /Recordatorio para la contraseña/);
  assert.match(panel0, /action="panel\/pista"/);
  assert.doesNotMatch(panel0, /Correo de recuperación/, 'ya no se ofrece correo');

  const guardar = await a.post('/panel/pista', { pista: 'la canción que cantábamos en 2019' });
  assert.match(guardar.headers.get('location') || '', /aviso=pista/);
  assert.equal((await a.almacen.usuario('herme')).pista, 'la canción que cantábamos en 2019');

  const panel = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(panel, /value="la canción que cantábamos en 2019"/);
  assert.match(panel, /Quitar recordatorio/);

  const entrar = await (await fetch(`${a.base}/entrar`)).text();
  assert.match(entrar, /Pista de recordatorio/);
  assert.match(entrar, /href="(\/)?recordar"/);

  const ver = await fetch(`${a.base}/recordar`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ usuario: 'herme' }),
  });
  assert.equal(ver.status, 200);
  assert.match(await ver.text(), /la canción que cantábamos en 2019/);

  const nadie = await fetch(`${a.base}/recordar`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ usuario: 'nadie' }),
  });
  const htmlNadie = await nadie.text();
  assert.match(htmlNadie, /No hay ningún recordatorio guardado/);
  assert.doesNotMatch(htmlNadie, /la canción/);

  const quitar = await a.post('/panel/pista', { pista: '' });
  assert.match(quitar.headers.get('location') || '', /aviso=pista-quitada/);
  assert.equal((await a.almacen.usuario('herme')).pista, '');

  const correo = await a.post('/panel/correo', { correo: 'x@y.org' });
  assert.equal(correo.status, 404, 'la ruta del correo ya no existe');
  await a.cerrar();
});
