/** Menú lateral de la zona privada: entradas, sección activa, modo admin y vistas públicas. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('sidebar: la zona privada lleva todas las entradas, sin Perfil, y Almacenes activo', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Almacenes', 'Grupos', 'Apps conectadas', 'Datos', 'Buzón', 'Mis Apps', 'Ajustes',
    'Cuentas y cuotas', 'Copias de seguridad', 'Registro de operaciones', 'Correo entrante']) {
    assert.ok(html.includes(texto), `falta «${texto}» en el menú`);
  }
  assert.ok(!html.includes('Perfil'), 'la entrada Perfil ya no está');
  assert.match(html, /href="datos\/usuario\/herme"/);
  assert.match(html, /href="panel\/buzon"/, 'Buzón ya es un enlace');
  assert.match(html, /href="panel\/misapps"/, 'Mis Apps ya es un enlace');
  assert.match(html, /id="abrir-menu"/, 'en móvil hay botón para abrir el cajón');

  const alm = await (await fetch(`${base}/panel/almacenes`, { headers: { cookie } })).text();
  assert.match(alm, /aria-current="page"[^>]*>[\s\S]{0,320}Almacenes/);
  assert.match(alm, /Almacenes de tu cuenta/);
  assert.match(alm, /herme@datos\.test/, 'se ve el almacén por defecto');
  assert.match(alm, /Crear almacén/, 'y la opción de crear uno nuevo');

  const alta = await fetch(`${base}/panel/espacio`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ accion: 'crear', espacio: 'fotos' }), redirect: 'manual',
  });
  const destino = alta.headers.get('location') || '';
  assert.match(destino, /\/panel\/almacenes\?aviso=creado/);
  const conExtra = await (await fetch(`${base}${destino}`, { headers: { cookie } })).text();
  assert.match(conExtra, /herme\+fotos@datos\.test/);
  assert.match(conExtra, /Almacén creado\./);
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

test('sidebar: las opciones de administración van en el mismo menú, sin página aparte', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/admin`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Almacenes', 'Grupos', 'Buzón', 'Mis Apps',
    'Cuentas y cuotas', 'Copias de seguridad', 'Registro de operaciones', 'Correo entrante']) {
    assert.ok(html.includes(texto), `falta «${texto}» en el menú`);
  }
  assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,320}Cuentas y cuotas/);
  assert.ok(!html.includes('← Mi panel'), 'la administración conserva el menú de la cuenta, sin volver aparte');
  assert.ok(!html.includes('Administrador del servidor'), 'ya no hay una entrada que cambie de menú');

  const copias = await (await fetch(`${base}/admin/copias`, { headers: { cookie } })).text();
  assert.match(copias, /aria-current="page"[^>]*>[\s\S]{0,320}Copias de seguridad/);
  const correo = await (await fetch(`${base}/admin/correo`, { headers: { cookie } })).text();
  assert.match(correo, /aria-current="page"[^>]*>[\s\S]{0,320}Correo entrante/);
  const registro = await (await fetch(`${base}/panel/registro`, { headers: { cookie } })).text();
  assert.match(registro, /aria-current="page"[^>]*>[\s\S]{0,320}Registro de operaciones/);
  await cerrar();
});

test('sidebar: un usuario normal no ve las opciones de administración', async () => {
  const { base, cookie, cerrar } = await arrancar('usuario');
  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Cuentas y cuotas', 'Correo entrante', 'Copias de seguridad']) {
    assert.ok(!html.includes(texto), `no debería ver «${texto}»`);
  }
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

test('sin redundancia: las páginas no repiten los enlaces que ya están en el menú lateral', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const panel = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.equal((panel.match(/href="panel\/grupos"/g) || []).length, 1, 'Grupos solo en el menú, no como botón en Perfil');
  assert.ok(!panel.includes('> Compartidos</a>'));
  assert.match(panel, /href="panel\/exportar"/, 'Exportar sigue siendo una acción de Perfil');

  const admin = await (await fetch(`${base}/admin`, { headers: { cookie } })).text();
  assert.equal((admin.match(/href="admin\/copias"/g) || []).length, 1, 'Copias solo en el menú de administración');
  assert.equal((admin.match(/href="panel\/registro"/g) || []).length, 1, 'Registro solo en el menú de administración');

  const copias = await (await fetch(`${base}/admin/copias`, { headers: { cookie } })).text();
  assert.ok(!copias.includes('← Administración'));

  const ajustes = await (await fetch(`${base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.ok(!ajustes.includes('← Mi panel'));
  assert.ok(!/href="panel"[^>]*>\s*←/.test(ajustes), 'sin migas repetidas a Mi panel');

  const grupos = await (await fetch(`${base}/panel/grupos`, { headers: { cookie } })).text();
  assert.ok(!grupos.includes('← Mi panel'));
  assert.ok(!/href="panel"[^>]*>\s*←/.test(grupos), 'sin migas repetidas a Mi panel');

  const datos = await (await fetch(`${base}/datos/usuario/herme`, { headers: { cookie } })).text();
  assert.ok(!datos.includes('<-'));
  assert.ok(!datos.includes('← Mi panel'));
  assert.ok(!datos.includes('Apps por carpeta'));
  await cerrar();
});

test('sin redundancia: el registro no lleva migas a grupos y el buzón mantiene solo la vuelta al listado', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const reg = await (await fetch(`${base}/panel/registro`, { headers: { cookie } })).text();
  assert.ok(!reg.includes('← Almacenes compartidos'));
  assert.ok(!reg.includes('Volver a grupos'));
  assert.match(reg, /id="menu-lateral"/);
  await cerrar();
});

test('raíz: la sesión, sea admin o no, lleva a /panel', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/panel');
  const anon = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/entrar');
  await cerrar();
});

test('css: tailwind.css trae las clases responsive del menú (si no, el sidebar se superpone)', () => {
  const css = readFileSync(new URL('../web/tailwind.css', import.meta.url), 'utf8');
  for (const clase of ['lg\\:sticky', 'lg\\:h-screen', 'lg\\:translate-x-0', 'lg\\:hidden', 'lg\\:shrink-0']) {
    assert.ok(css.includes(clase), `falta ${clase} en web/tailwind.css: hay que recompilarlo`);
  }
});

test('css: en una rejilla las cajas no llevan margen extra (tarjetas de Secciones alineadas)', () => {
  const estilos = readFileSync(new URL('../web/estilos.css', import.meta.url), 'utf8');
  assert.match(estilos, /\.grid\s*>\s*\.caja\s*\+\s*\.caja\s*\{\s*margin-top:\s*0;/);
  const css = readFileSync(new URL('../web/tailwind.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.grid>.caja+.caja{margin-top:0}'), 'tailwind.css tiene que llevar la regla');
});
