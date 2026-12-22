/** Borrar un almacén compartido: botón en el panel y en el explorador; el de por defecto borra el grupo. */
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

test('borrado: botón en el explorador (Borrar almacén / Borrar grupo) y en el panel', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'jefa', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'hermano', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'familia', creador: 'jefa' });
  await almacen.ponerMiembro('familia', 'hermano', true);
  await almacen.crearAlmacenGrupo('familia', 'viajes', 'jefa');
  await almacen.escribir('familia', 'notas/una.txt', 'hola', 'text/plain');
  await almacen.escribir('familia+viajes', 'notas/dos.txt', 'adios', 'text/plain');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (u, clave) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario: u, clave }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const jefa = await entrar('jefa', 'contrasena-larga');
  const hermano = await entrar('hermano', 'otra-contrasena');

  // El almacén por defecto: botón «Borrar grupo» en el explorador (solo el creador)
  const raiz = await (await fetch(`${base}/datos/grupo/familia`, { headers: { cookie: jefa } })).text();
  assert.match(raiz, /action="[^"]*grupo\/almacen\/borrar"/);
  assert.match(raiz, /Borrar grupo/);
  const raizMiembro = await (await fetch(`${base}/datos/grupo/familia`, { headers: { cookie: hermano } })).text();
  assert.doesNotMatch(raizMiembro, /Borrar grupo/, 'un miembro no creador no ve el botón');

  // Un almacén con nombre: «Borrar almacén»
  const viajes = await (await fetch(`${base}/datos/grupo/familia/espacio/viajes`, { headers: { cookie: jefa } })).text();
  assert.match(viajes, /Borrar almacén/);

  // En el panel ya no hay botón desactivado: el del por defecto dice «Borrar grupo»
  const panel = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: jefa } })).text();
  assert.doesNotMatch(panel, /disabled title=/);
  assert.match(panel, /Borrar grupo/);

  // Un miembro no creador no puede borrar el grupo
  await fetch(`${base}/panel/grupo/almacen/borrar`, {
    ...formulario({ grupo: 'familia', espacio: '' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: hermano },
  });
  assert.ok(await almacen.grupo('familia'), 'sigue existiendo');

  // El creador sí, y con el almacén por defecto se va el grupo entero
  const borrar = await fetch(`${base}/panel/grupo/almacen/borrar`, {
    ...formulario({ grupo: 'familia', espacio: '' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: jefa },
  });
  assert.equal(borrar.status, 302);
  assert.equal(await almacen.grupo('familia'), null, 'grupo borrado');
  assert.equal(await almacen.listar('familia', ''), null, 'sin datos del almacén por defecto');
  assert.equal(await almacen.leer('familia+viajes', 'notas/dos.txt'), null, 'ni del almacén con nombre');
  await new Promise((x) => srv.close(x));
});
