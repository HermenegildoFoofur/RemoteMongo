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
