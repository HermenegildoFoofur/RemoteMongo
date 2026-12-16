/** Pantalla de permiso: se puede cambiar de cuenta sin quedarse atrapado. */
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
  return { base, entrar, almacen, cerrar: () => new Promise((x) => srv.close(x)) };
}

const permiso = (base, cookie) => fetch(
  `${base}/oauth/herme?redirect_uri=${encodeURIComponent('https://app.test/cb')}&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test&state=abc&code_challenge=xyz&code_challenge_method=S256`,
  { headers: { cookie } },
);

test('permiso: con la sesión de la cuenta ofrece cambiar de usuario', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const html = await (await permiso(a.base, cookie)).text();
  assert.match(html, /Ya has entrado como/);
  assert.match(html, /cambiar de cuenta/);
  assert.match(html, /salir\?volver=/);
  await a.cerrar();
});

test('permiso: con otra sesión avisa y deja salir para usar la buena', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('otro', 'otra-contrasena');
  const html = await (await permiso(a.base, cookie)).text();
  assert.match(html, /no es la cuenta de este permiso/);
  assert.match(html, /Salir y usar/);
  await a.cerrar();
});

test('permiso: sin sesión no hay enlace de cambiar, pero sí contraseña', async () => {
  const a = await arrancar();
  const html = await (await permiso(a.base, '')).text();
  assert.doesNotMatch(html, /cambiar de cuenta/);
  assert.match(html, /name="clave"/);
  await a.cerrar();
});

test('salir: vuelve a la página de permiso y borra la sesión', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('otro', 'otra-contrasena');
  const volver = '/oauth/herme?scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test';
  const r = await fetch(`${a.base}/salir?volver=${encodeURIComponent(volver)}`, {
    headers: { cookie }, redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), volver);
  assert.match(r.headers.get('set-cookie') || '', /rm_sesion=;/);

  // y una vuelta «a fuera» se ignora
  const malo = await fetch(`${a.base}/salir?volver=${encodeURIComponent('//evil.test/x')}`, {
    headers: { cookie }, redirect: 'manual',
  });
  assert.equal(malo.headers.get('location'), '/entrar');
  await a.cerrar();
});

test('permiso: cambiar de cuenta avisa de que la app necesita otra dirección', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const html = await (await permiso(a.base, cookie)).text();
  assert.match(html, /cambiar de cuenta/);
  assert.match(html, /tendrás que poner/, 'avisa del cambio de dirección en la app');
  assert.match(html, /herme@datos\.test/, 'y enseña la dirección que vale');
  await a.cerrar();
});

test('permiso: en un grupo, la cuenta propia del miembro es la buena', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const r = await fetch(
    `${a.base}/oauth/familia?redirect_uri=${encodeURIComponent('https://app.test/cb')}&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test&state=abc&code_challenge=xyz&code_challenge_method=S256`,
    { headers: { cookie } },
  );
  const html = await r.text();
  assert.match(html, /cualquiera de sus miembros puede aprobar/, 'explica que vale cualquier miembro');
  assert.match(html, /familia@datos\.test/, 'y la dirección que usa la app');
  assert.doesNotMatch(html, /no es la cuenta de este permiso/, 'no le dice que está en la sesión equivocada');
  await a.cerrar();
});

test('permiso: un almacén compartido sin sesión pide usuario y contraseña', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  const r = await fetch(`${a.base}/oauth/familia?redirect_uri=${encodeURIComponent('https://app.test/cb')}&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test&state=abc&code_challenge=xyz&code_challenge_method=S256`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /name="miembro"/, 'pide el usuario del miembro');
  assert.match(html, /Tu usuario/);
  assert.match(html, /name="clave"/, 'y la contraseña');
  assert.match(html, /required[^>]*id="miembro"|id="miembro"[^>]*required/, 'el usuario es obligatorio');

  const post = await fetch(`${a.base}/oauth/familia`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
      cliente: 'cli-1', dispositivo: 'Móvil', miembro: 'herme', clave: 'contrasena-larga' }),
  });
  assert.equal(post.status, 302, 'con usuario y contraseña buenos, aprueba');
  const loc = post.headers.get('location') || '';
  assert.match(loc, /access_token=/, 'y entrega el token');
  await a.cerrar();
});

test('permiso: una cuenta normal no pide el campo usuario', async () => {
  const a = await arrancar();
  const r = await fetch(`${a.base}/oauth/herme?redirect_uri=${encodeURIComponent('https://app.test/cb')}&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test`);
  const html = await r.text();
  assert.doesNotMatch(html, /name="miembro"/);
  await a.cerrar();
});
