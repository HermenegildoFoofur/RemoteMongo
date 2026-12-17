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
  assert.match(html, /id="usuario-fijo"\s+value="herme@datos\.test"/, 'el usuario sale relleno');
  assert.match(html, /readonly/, 'y sin poder editarlo');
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

test('permiso: usuario+almacen muestra el usuario y avisa del almacén concreto', async () => {
  const a = await arrancar();
  await a.almacen.crearEspacio('herme', 'casa');
  const r = await fetch(`${a.base}/oauth/herme%2Bcasa?redirect_uri=${encodeURIComponent('https://app.test/cb')}&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<strong class="text-texto">herme<\/strong> · almacén <span class="mono">casa<\/span>/, 'la cabecera separa cuenta y almacén');
  assert.match(html, /solo para el almacén/, 'dice que el permiso es de ese almacén');
  assert.match(html, /id="usuario-fijo"\s+value="herme@datos\.test"/, 'el campo lleva solo la cuenta');
  assert.doesNotMatch(html, /value="herme\+casa@datos\.test"/);
  await a.cerrar();
});

test('permiso: la vuelta dice con qué cuenta se aprobó (rs_user) en los dos flujos', async () => {
  const { createHash } = await import('node:crypto');
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const verifier = 'verificador-de-prueba-1234567890-abcdefghijkl';
  const reto = createHash('sha256').update(verifier).digest('base64url');

  // 1) flujo implícito (sin code_challenge): rs_user va en el fragmento
  const imp = await fetch(`${a.base}/oauth/herme`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
      cliente: 'cli-1', dispositivo: 'Móvil' }),
  });
  assert.equal(imp.status, 302);
  const frag = new URL(imp.headers.get('location') || 'https://x/#').hash;
  assert.match(frag, /access_token=/);
  assert.match(frag, /rs_user=herme/, 'el fragmento lleva la cuenta que aprobó');

  // 2) PKCE: rs_user en la query de vuelta y en la respuesta del canje
  const pk = await fetch(`${a.base}/oauth/herme`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ scope: 'notas:rw', redirect: 'https://app.test/cb', app: 'https://app.test',
      cliente: 'cli-2', dispositivo: 'Móvil', reto, metodo: 'S256' }),
  });
  assert.equal(pk.status, 302);
  const u = new URL(pk.headers.get('location'));
  assert.equal(u.searchParams.get('rs_user'), 'herme');
  const codigo = u.searchParams.get('code');
  assert.ok(codigo);

  const canje = await fetch(`${a.base}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: codigo, code_verifier: verifier }),
  });
  const datos = await canje.json();
  assert.equal(datos.rs_user, 'herme', 'el canje también dice quién aprobó');
  assert.ok(datos.access_token);
  await a.cerrar();
});

test('permiso: propone crear cuenta y vuelve a la pantalla tras crearla o entrar', async () => {
  const a = await arrancar();
  const oauth = '/oauth/herme?redirect_uri=https%3A%2F%2Fapp.test%2Fcb&scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test';

  // sin sesión, el campo de contraseña va acompañado de «Crear una»
  const html = await (await fetch(`${a.base}${oauth}`)).text();
  assert.match(html, /href="(\/)?alta\?volver=/, 'enlaza al alta conservando la vuelta');
  assert.match(html, /Crear una/);

  // el alta conserva la vuelta y al crear la cuenta te manda de nuevo al permiso
  const alta = await (await fetch(`${a.base}/alta?volver=${encodeURIComponent(oauth)}`)).text();
  assert.match(alta, /name="volver"/);
  const creada = await fetch(`${a.base}/alta`, {
    ...formulario({ usuario: 'prueba', clave: 'clave-larga-1', volver: oauth }),
  });
  assert.equal(creada.status, 302);
  assert.equal(creada.headers.get('location'), oauth, 'vuelve a la pantalla de permisos');
  assert.match(creada.headers.get('set-cookie') || '', /rm_sesion=/, 'y ya va con la sesión abierta');

  // entrar con una cuenta existente también respeta la vuelta
  const ver = await (await fetch(`${a.base}/entrar?volver=${encodeURIComponent(oauth)}`)).text();
  assert.match(ver, /name="volver"/);
  const vuelta = await fetch(`${a.base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga', volver: oauth }) });
  assert.equal(vuelta.status, 302);
  assert.equal(vuelta.headers.get('location'), oauth);

  // y una vuelta a otro sitio se ignora
  const mala = await fetch(`${a.base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga', volver: '//evil.test/x' }) });
  assert.equal(mala.headers.get('location'), '/admin');
  await a.cerrar();
});

test('permiso: nombre de app muy largo sin romper la caja', async () => {
  const a = await arrancar();
  const largo = 'https://hermenegildofoofur.github.io/playgamic/una-ruta-muy-larga-que-no-cabe-en-la-pantalla-del-movil';
  const html = await (await fetch(`${a.base}/oauth/herme?client_id=${encodeURIComponent(largo)}&scope=notas%3Arw&redirect_uri=${encodeURIComponent('https://app.test/cb')}`)).text();
  assert.match(html, /break-words[^>]*>Permiso para/, 'el título parte el nombre');
  assert.match(html, /overflow-wrap:anywhere/);
  await a.cerrar();
});

test('alta: crear cuenta (también con passkey) desde el permiso deja volver a otorgarlo', async () => {
  const a = await arrancar();
  const volver = '/oauth/herme?scope=notas%3Arw&client_id=https%3A%2F%2Fapp.test';

  const alta = await (await fetch(`${a.base}/alta?volver=${encodeURIComponent(volver)}`)).text();
  assert.match(alta, /id="volver-alta" value="\/oauth\/herme/, 'el alta con passkey recuerda la vuelta');
  assert.match(alta, /name="volver"/, 'y el alta con contraseña también');

  await a.almacen.guardarRecuperacion({ token: 'tok-prueba-1', usuario: 'herme', caduca: Date.now() + 600000 });
  const hecha = await (await fetch(`${a.base}/alta/hecha?t=tok-prueba-1&volver=${encodeURIComponent(volver)}`)).text();
  assert.match(hecha, /Volver a otorgar permisos a la app/, 'botón para volver tras crear con passkey');
  assert.match(hecha, /href="(\/)?oauth\/herme\?scope=notas%3Arw/, 'y lleva al permiso');

  // sin vuelta, no aparece el botón
  const sin = await (await fetch(`${a.base}/alta/hecha?t=tok-prueba-1`)).text();
  assert.doesNotMatch(sin, /Volver a otorgar permisos a la app/);
  await a.cerrar();
});
