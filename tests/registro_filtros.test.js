/** Registro de operaciones: filtros por carpeta, app, conexión y quién. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const base = { direccion: 'herme', quien: 'herme' };
  await almacen.anotar({ ...base, app: 'quemo.test', accion: 'guardar', ruta: 'quemo/a.json', conexion: 'tok-1', dispositivo: 'Móvil' });
  await almacen.anotar({ ...base, app: 'quemo.test', accion: 'borrar', ruta: 'quemo/b.json', conexion: 'tok-1', dispositivo: 'Móvil' });
  await almacen.anotar({ ...base, app: 'notas.test', accion: 'guardar', ruta: 'notas/c.md', conexion: 'tok-2', dispositivo: 'PC' });

  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${url}/entrar`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual',
  });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { url, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

const ver = async (a, qs) => {
  const r = await fetch(`${a.url}/panel/registro?${qs}`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  return r.text();
};

test('registro: ofrece los filtros de carpeta, app, conexión y quién', async () => {
  const a = await arrancar();
  const html = await ver(a, 'direccion=herme');
  assert.match(html, /<!doctype html/, 'es una pagina entera, con estilos');
  assert.match(html, /hidden overflow-x-auto sm:block/, 'la tabla solo en pantallas grandes');
  assert.match(html, /space-y-2 sm:hidden/, 'y tarjetas en el movil');
  assert.match(html, /tailwind\.css/);
  assert.match(html, /name="carpeta"/);
  assert.match(html, /name="app"/);
  assert.match(html, /name="conexion"/);
  assert.match(html, /name="quien"/);
  assert.match(html, /<option value="quemo"/);
  assert.match(html, /<option value="notas"/);
  assert.match(html, /Móvil · quemo\.test · herme/, 'la conexión se lista con su nombre');
  await a.cerrar();
});

test('registro: filtra por carpeta, app y conexión', async () => {
  const a = await arrancar();

  const porCarpeta = await ver(a, 'direccion=herme&carpeta=quemo');
  assert.match(porCarpeta, /quemo\/a\.json/);
  assert.match(porCarpeta, /quemo\/b\.json/);
  assert.doesNotMatch(porCarpeta, /notas\/c\.md/);
  assert.match(porCarpeta, /filtrado/);

  const porApp = await ver(a, 'direccion=herme&app=notas.test');
  assert.match(porApp, /notas\/c\.md/);
  assert.doesNotMatch(porApp, /quemo\/a\.json/);

  const porConexion = await ver(a, 'direccion=herme&conexion=tok-1');
  assert.match(porConexion, /quemo\/a\.json/);
  assert.match(porConexion, /quemo\/b\.json/);
  assert.doesNotMatch(porConexion, /notas\/c\.md/);

  const vacio = await ver(a, 'direccion=herme&carpeta=noexiste');
  assert.match(vacio, /Ninguna operación con esos filtros/);

  const todo = await ver(a, 'direccion=herme');
  assert.match(todo, /Quitar filtros|name="carpeta"/);
  assert.doesNotMatch(todo, /Ninguna operación/);
  await a.cerrar();
});
