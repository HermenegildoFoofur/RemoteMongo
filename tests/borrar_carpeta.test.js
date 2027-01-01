/** Borrar carpetas desde el explorador (propias y de grupo), con permiso de escritura. */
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

test('borrar carpeta: botón en cada subcarpeta, borra su contenido y vuelve al padre', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'lector', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.ponerMiembro('familia', 'lector', true);
  await almacen.escribir('herme', 'playgamic/claves/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('herme', 'playgamic/claves/sub/b.json', '{"b":1}', 'application/json');
  await almacen.escribir('herme', 'playgamic/nota.txt', 'hola', 'text/plain');
  await almacen.escribir('familia', 'cuadra/jugadores/j1.json', '{"j":1}', 'application/json');
  await almacen.escribir('familia', 'cuadra/a.txt', 'a', 'text/plain');
  await almacen.crearCarpeta('familia', 'cuadra/vacia');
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
  const herme = await entrar('herme', 'contrasena-larga');
  const lector = await entrar('lector', 'otra-contrasena');

  // La fila de la subcarpeta trae su botón de borrar, y la cabecera «Borrar esta carpeta»
  const html = await (await fetch(`${base}/datos/usuario/herme/carpeta/playgamic`, { headers: { cookie: herme } })).text();
  assert.match(html, /action="[^"]*datos\/borrar-carpeta"/);
  assert.match(html, /name="carpeta" value="playgamic\/claves"/);
  assert.match(html, /Borrar esta carpeta/);
  assert.match(html, /Se borrará la carpeta playgamic\/claves y todo lo que tenga dentro\./);

  const r = await fetch(`${base}/panel/datos/borrar-carpeta`, {
    ...formulario({ espacio: '', grupo: '', carpeta: 'playgamic/claves' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: herme },
  });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/datos/usuario/herme/carpeta/playgamic?aviso=borrada');
  assert.equal(await almacen.leer('herme', 'playgamic/claves/a.json'), null);
  assert.equal(await almacen.leer('herme', 'playgamic/claves/sub/b.json'), null, 'también lo anidado');
  assert.ok(await almacen.leer('herme', 'playgamic/nota.txt'), 'lo de fuera sigue');
  // la carpeta ya no aparece en la vista ni en el listado
  const despues = await (await fetch(`${base}/datos/usuario/herme/carpeta/playgamic`, { headers: { cookie: herme } })).text();
  assert.doesNotMatch(despues, />claves</, 'la carpeta borrada no se ve');
  assert.equal(Object.hasOwn((await almacen.listar('herme', 'playgamic')).carpetas, 'claves'), false);
  const ops = await almacen.operacionesDe('herme');
  assert.ok(ops.some((o) => o.accion === 'borrar carpeta' && o.ruta === 'playgamic/claves/'), 'queda en el registro');

  // En un almacén de grupo: un miembro de solo lectura no ve el botón ni puede borrar
  const comoLector = await (await fetch(`${base}/datos/grupo/familia/carpeta/cuadra`, { headers: { cookie: lector } })).text();
  assert.doesNotMatch(comoLector, /datos\/borrar-carpeta/);
  const noPuede = await fetch(`${base}/panel/datos/borrar-carpeta`, {
    ...formulario({ espacio: '', grupo: 'familia', carpeta: 'cuadra' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: lector },
  });
  assert.equal(noPuede.status, 403);
  assert.ok(await almacen.leer('familia', 'cuadra/a.txt'));

  // El creador sí, y vuelve a la carpeta padre
  const comoCreador = await (await fetch(`${base}/datos/grupo/familia/carpeta/cuadra`, { headers: { cookie: herme } })).text();
  assert.match(comoCreador, /datos\/borrar-carpeta/);
  const r2 = await fetch(`${base}/panel/datos/borrar-carpeta`, {
    ...formulario({ espacio: '', grupo: 'familia', carpeta: 'cuadra' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: herme },
  });
  assert.equal(r2.status, 302);
  assert.equal(r2.headers.get('location'), '/datos/grupo/familia?aviso=borrada');
  assert.equal(await almacen.leer('familia', 'cuadra/jugadores/j1.json'), null);
  assert.equal(await almacen.leer('familia', 'cuadra/a.txt'), null);
  const raizGrupo = await (await fetch(`${base}/datos/grupo/familia`, { headers: { cookie: herme } })).text();
  assert.doesNotMatch(raizGrupo, />cuadra</, 'la carpeta del grupo tampoco se ve');
  await new Promise((x) => srv.close(x));
});
