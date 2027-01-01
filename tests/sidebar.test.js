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
  assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,120}Perfil/);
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
  assert.match(grupos, /aria-current="page"[^>]*>[\s\S]{0,120}Grupos/);
  const ajustes = await (await fetch(`${base}/panel/passkeys`, { headers: { cookie } })).text();
  assert.match(ajustes, /id="menu-lateral"/);
  assert.match(ajustes, /aria-current="page"[^>]*>[\s\S]{0,120}Ajustes/);
  await cerrar();
});

test('sidebar: la administración cambia el menú a las opciones del servidor', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const html = await (await fetch(`${base}/admin`, { headers: { cookie } })).text();
  assert.match(html, /id="menu-lateral"/);
  for (const texto of ['Cuentas y cuotas', 'Copias de seguridad', 'Registro de operaciones', 'Correo entrante']) {
    assert.ok(html.includes(texto), `falta «${texto}» en el menú de administración`);
  }
  assert.doesNotMatch(html, /aria-current="page"[^>]*>[\s\S]{0,120}Mis Apps/);
  const copias = await (await fetch(`${base}/admin/copias`, { headers: { cookie } })).text();
  assert.match(copias, /aria-current="page"[^>]*>[\s\S]{0,120}Copias de seguridad/);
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
