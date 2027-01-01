/** Menú lateral de la zona privada: entradas, sección activa, modo admin y vistas públicas. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { appDocumentos } from '../src/paginas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

async function arrancar(rol = 'admin') {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, almacen, cerrar: () => new Promise((x) => servidor.close(x)) };
}

test('sidebar: el panel privado lo lleva con todas las entradas y Perfil activo', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Perfil', 'Grupos', 'Apps conectadas', 'Datos', 'Buzón', 'Mis Apps', 'Ajustes',
    'Administrador del servidor']) {
    assert.ok(html.includes(texto), `falta «${texto}» en el menú`);
  }
  assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,320}Perfil/);
  assert.match(html, /href="datos\/usuario\/herme"/);
  assert.match(html, /href="panel\/buzon"/, 'Buzón ya es un enlace');
  assert.match(html, /href="panel\/misapps"/, 'Mis Apps ya es un enlace');
  assert.match(html, /id="abrir-menu"/, 'en móvil hay botón para abrir el cajón');
  await cerrar();
});

test('sidebar: cada sección marca su entrada y los grupos y ajustes lo comparten', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const grupos = await (await fetch(`${base}/panel/grupos`, { headers: { cookie } })).text();
  assert.match(grupos, /id="menu-lateral"/);
  assert.match(grupos, /aria-current="page"[^>]*>[\s\S]{0,320}Grupos/);
  const ajustes = await (await fetch(`${base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(ajustes, /id="menu-lateral"/);
  assert.match(ajustes, /aria-current="page"[^>]*>[\s\S]{0,320}Ajustes/);
  await cerrar();
});

test('sidebar: la administración cambia el menú a las opciones del servidor', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/admin`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Cuentas y cuotas', 'Copias de seguridad', 'Registro de operaciones', 'Correo entrante']) {
    assert.ok(html.includes(texto), `falta «${texto}» en el menú de administración`);
  }
  assert.doesNotMatch(html, /aria-current="page"[^>]*>[\s\S]{0,320}Mis Apps/);
  const copias = await (await fetch(`${base}/admin/copias`, { headers: { cookie } })).text();
  assert.match(copias, /aria-current="page"[^>]*>[\s\S]{0,320}Copias de seguridad/);
  await cerrar();
});

test('sidebar: un usuario normal no ve la entrada de administración', async () => {
  const { base, cookie, cerrar } = await arrancar('usuario');
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  assert.ok(!html.includes('Administrador del servidor'));
  await cerrar();
});

test('sidebar: entrar y las vistas públicas se quedan sin menú lateral', async () => {
  const publico = appDocumentos({ usuario: 'herme', anonimo: true, app: { modulo: 'public' }, docs: [] });
  assert.ok(!publico.includes('menu-lateral'));
  const { base, cerrar } = await arrancar();
  const entrar = await (await fetch(`${base}/entrar`)).text();
  assert.ok(!entrar.includes('menu-lateral'));
  await cerrar();
});

test('iconos: Font Awesome se sirve desde el propio servidor, sin emojis en la interfaz', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const css = await fetch(`${base}/fontawesome/css/all.min.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') || '', /text\/css/);
  const fuente = await fetch(`${base}/fontawesome/webfonts/fa-solid-900.woff2`);
  assert.equal(fuente.status, 200);
  assert.match(fuente.headers.get('content-type') || '', /font\/woff2/);
  assert.equal((await fetch(`${base}/fontawesome/webfonts/fa-v4compatibility.woff2`)).status, 404);

  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /<link rel="stylesheet" href="fontawesome\/css\/all\.min\.css">/);
  assert.match(html, /<i class="fa-solid fa-user[^"]*" aria-hidden="true"><\/i>/);
  assert.match(html, /<i class="fa-solid fa-envelope[^"]*" aria-hidden="true"><\/i>/);
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u.test(html), 'no quedan emojis en el panel');
  await cerrar();
});
