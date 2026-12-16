/** Contraseña en el perfil: cambiar la que hay o añadir una a una cuenta con passkey. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { crearSesion } from '../src/sesiones.js';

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
  const entrar = async (usuario, clave) => fetch(`${base}/entrar`, formulario({ usuario, clave }));
  return { base, almacen, entrar, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('clave: con contraseña se puede cambiar; pide la actual y la comprueba', async () => {
  const a = await arrancar();
  const r = await a.entrar('herme', 'contrasena-larga');
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];

  const html = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(html, /Cambiar contraseña/);
  assert.match(html, /name="actual"/);
  assert.match(html, /action="panel\/clave"/);

  const post = (campos) => fetch(`${a.base}/panel/clave`, {
    ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
  });

  const mala = await post({ actual: 'no-es-esta', nueva: 'nueva-clave-1', nueva2: 'nueva-clave-1' });
  assert.match(mala.headers.get('location') || '', /aviso=actual/);
  assert.equal((await a.entrar('herme', 'contrasena-larga')).status, 302, 'la vieja sigue valiendo');

  const corta = await post({ actual: 'contrasena-larga', nueva: 'corta', nueva2: 'corta' });
  assert.match(corta.headers.get('location') || '', /aviso=corta/);

  const distintas = await post({ actual: 'contrasena-larga', nueva: 'nueva-clave-1', nueva2: 'nueva-clave-2' });
  assert.match(distintas.headers.get('location') || '', /aviso=coinciden/);

  const bien = await post({ actual: 'contrasena-larga', nueva: 'nueva-clave-1', nueva2: 'nueva-clave-1' });
  assert.equal(bien.status, 302);
  assert.match(bien.headers.get('location') || '', /aviso=clave/);
  assert.equal((await a.entrar('herme', 'nueva-clave-1')).status, 302, 'entra con la nueva');
  assert.equal((await a.entrar('herme', 'contrasena-larga')).status, 401, 'la vieja ya no');
  await a.cerrar();
});

test('clave: una cuenta creada con passkey puede añadir contraseña', async () => {
  const a = await arrancar();
  await a.almacen.crearUsuario({ usuario: 'pk', hash: null, sal: '', rol: 'usuario' });
  const cookie = 'rm_sesion=' + crearSesion('x', 'pk', 'usuario');

  const html = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(html, /Añadir contraseña/);
  assert.doesNotMatch(html, /name="actual"/, 'no pide la actual: no hay');

  const r = await fetch(`${a.base}/panel/clave`, {
    ...formulario({ nueva: 'clave-de-pk-1', nueva2: 'clave-de-pk-1' }),
    headers: { ...formulario({}).headers, cookie },
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=clave/);
  assert.equal((await a.entrar('pk', 'clave-de-pk-1')).status, 302, 'ya entra escribiendo la contraseña');

  // y ahora la página ofrece cambiarla
  const despues = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(despues, /Cambiar contraseña/);
  await a.cerrar();
});

test('clave: con la sesión abierta se puede poner una nueva sin saber la actual (enlace de 15 min)', async () => {
  const a = await arrancar();
  const r = await a.entrar('herme', 'contrasena-larga');
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];

  const html = await (await fetch(`${a.base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(html, /No me acuerdo de la actual/);
  assert.match(html, /action="panel\/clave\/enlace"/);

  const enlace = await fetch(`${a.base}/panel/clave/enlace`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  });
  assert.equal(enlace.status, 302);
  const loc = enlace.headers.get('location') || '';
  assert.match(loc, /\/recuperar\?t=/);
  const token = new URL(loc, a.base).searchParams.get('t');
  assert.ok(token);

  // la pantalla de nueva contraseña se abre con ese enlace
  const form = await fetch(`${a.base}/recuperar?t=${token}`);
  assert.equal(form.status, 200);
  assert.match(await form.text(), /Nueva contraseña/);

  // guardar la nueva
  const guardar = await fetch(`${a.base}/recuperar`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ t: token, clave: 'olvidada-nueva-1', clave2: 'olvidada-nueva-1' }),
  });
  assert.equal(guardar.status, 302);
  assert.match(guardar.headers.get('location') || '', /entrar\?aviso=/);
  assert.equal((await a.entrar('herme', 'olvidada-nueva-1')).status, 302, 'entra con la nueva');

  // el enlace ya no vale
  const repetido = await fetch(`${a.base}/recuperar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ t: token, clave: 'otra-clave-99', clave2: 'otra-clave-99' }),
  });
  assert.equal(repetido.status, 400);
  await a.cerrar();
});
