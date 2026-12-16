/** Correo de recuperación en el perfil: guardar, validar, quitar y verlo en administración. */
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

test('correo: la página de passkeys propone añadir uno si no hay', async () => {
  const a = await arrancar();
  const html = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /Correo de recuperación/);
  assert.match(html, /action="panel\/correo"/);
  assert.match(html, /Recomendable: añade un correo/, 'avisa de que es recomendable');
  assert.match(html, /name="correo" type="email"|type="email" name="correo"/);
  await a.cerrar();
});

test('correo: se guarda, se valida y se puede quitar', async () => {
  const a = await arrancar();

  const r = await a.post('/panel/correo', { correo: 'herme@example.org' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=correo/);
  assert.equal((await a.almacen.usuario('herme')).correo, 'herme@example.org');

  const html = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /value="herme@example\.org"/);
  assert.match(html, /Quitar correo/);
  assert.doesNotMatch(html, /Recomendable: añade un correo/, 'ya no lo propone como pendiente');

  const malo = await a.post('/panel/correo', { correo: 'esto-no-es-correo' });
  assert.match(malo.headers.get('location') || '', /aviso=correo/);
  assert.equal((await a.almacen.usuario('herme')).correo, 'herme@example.org', 'no se pisa con uno inválido');
  const conError = await (await fetch(`${a.base}/panel/passkeys?aviso=correo`, { headers: { cookie: a.cookie } })).text();
  assert.match(conError, /Ese correo no parece válido/);

  const quitar = await a.post('/panel/correo', { correo: '' });
  assert.match(quitar.headers.get('location') || '', /aviso=correo-quitado/);
  assert.equal((await a.almacen.usuario('herme')).correo, '');
  await a.cerrar();
});

test('correo: administración lo ve en la ficha de la cuenta', async () => {
  const a = await arrancar();
  await a.post('/panel/correo', { correo: 'herme@example.org' });
  const datos = await (await fetch(`${a.base}/api/admin`, { headers: { cookie: a.cookie } })).json();
  assert.equal(datos.usuarios.find((u) => u.usuario === 'herme').correo, 'herme@example.org');
  await a.cerrar();
});

test('pista: recordatorio de contraseña en el perfil y en la pantalla de no acordarse', async () => {
  const a = await arrancar();
  const panel0 = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(panel0, /Recordatorio para la contraseña/);
  assert.match(panel0, /action="panel\/pista"/);

  const guardar = await a.post('/panel/pista', { pista: 'la canción que cantábamos en 2019' });
  assert.match(guardar.headers.get('location') || '', /aviso=pista/);
  assert.equal((await a.almacen.usuario('herme')).pista, 'la canción que cantábamos en 2019');

  const panel = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie: a.cookie } })).text();
  assert.match(panel, /value="la canción que cantábamos en 2019"/);
  assert.match(panel, /Quitar recordatorio/);

  // la pantalla de entrar la ofrece
  const entrar = await (await fetch(`${a.base}/entrar`)).text();
  assert.match(entrar, /Pista de recordatorio/);
  assert.match(entrar, /href="(\/)?recordar"/);

  // /recordar: con el usuario bueno enseña la pista, sin sesión
  const ver = await fetch(`${a.base}/recordar`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ usuario: 'herme' }),
  });
  assert.equal(ver.status, 200);
  assert.match(await ver.text(), /la canción que cantábamos en 2019/);

  // con uno que no existe, el mismo mensaje neutro
  const nadie = await fetch(`${a.base}/recordar`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ usuario: 'nadie' }),
  });
  const htmlNadie = await nadie.text();
  assert.match(htmlNadie, /No hay ningún recordatorio guardado/);
  assert.doesNotMatch(htmlNadie, /la canción/);

  // y se puede quitar
  const quitar = await a.post('/panel/pista', { pista: '' });
  assert.match(quitar.headers.get('location') || '', /aviso=pista-quitada/);
  assert.equal((await a.almacen.usuario('herme')).pista, '');
  await a.cerrar();
});
