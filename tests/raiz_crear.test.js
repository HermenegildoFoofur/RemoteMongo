/** Crear carpetas y ficheros en la raíz del almacén (propio o de grupo). */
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

test('raíz: Nueva carpeta y Nuevo fichero funcionan en la raíz de cuenta y de grupo', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'lector', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'playgamic', creador: 'herme' });
  await almacen.ponerMiembro('playgamic', 'lector', true);
  await almacen.crearAlmacenGrupo('playgamic', 'casa', 'herme');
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
  const post = (cookie, campos) => fetch(`${base}/panel/datos/carpeta`, {
    ...formulario(campos), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  });

  // Cuenta: la raíz sin carpeta ya enseña los formularios de crear
  const raiz = await (await fetch(`${base}/datos/usuario/herme`, { headers: { cookie: herme } })).text();
  assert.match(raiz, /action="[^"]*panel\/datos\/carpeta"/);
  assert.match(raiz, /Nueva carpeta/);
  assert.doesNotMatch(raiz, /action="[^"]*panel\/datos\/nuevo"/, 'en la raíz no se ofrece Nuevo fichero');
  assert.doesNotMatch(raiz, /Nuevo fichero/);
  assert.match(raiz, /solo se crean carpetas/);

  const r1 = await post(herme, { espacio: '', grupo: '', carpeta: '', nombre: 'notas' });
  assert.equal(r1.status, 302);
  assert.equal(r1.headers.get('location'), '/datos/usuario/herme?aviso=carpeta');
  assert.ok(Object.hasOwn((await almacen.listar('herme', '')).carpetas, 'notas'), 'carpeta creada en la raíz propia');
  const tras = await (await fetch(`${base}/datos/usuario/herme`, { headers: { cookie: herme } })).text();
  assert.match(tras, /href="datos\/usuario\/herme\/carpeta\/notas"/);

  // Un fichero en la raíz por POST directo: no se crea, vuelve a la raíz
  const rn = await fetch(`${base}/panel/datos/nuevo`, {
    ...formulario({ espacio: '', grupo: '', carpeta: '', nombre: 'hola.txt' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: herme },
  });
  assert.equal(rn.status, 302);
  assert.equal(rn.headers.get('location'), '/datos/usuario/herme');
  assert.equal(await almacen.leer('herme', 'hola.txt'), null, 'en la raíz nada de ficheros desde el panel');
  // dentro de una carpeta sí se crea el fichero
  const rf = await fetch(`${base}/panel/datos/nuevo`, {
    ...formulario({ espacio: '', grupo: '', carpeta: 'notas', nombre: 'dentro.txt' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: herme },
  });
  assert.equal(rf.status, 302);
  assert.match(rf.headers.get('location'), /^\/panel\/datos\/ver\?.*ruta=notas%2Fdentro\.txt/);
  assert.ok(await almacen.leer('herme', 'notas/dentro.txt'));

  // Grupo (almacén por defecto)
  const g1 = await post(herme, { espacio: '', grupo: 'playgamic', carpeta: '', nombre: 'juegos' });
  assert.equal(g1.status, 302);
  assert.equal(g1.headers.get('location'), '/datos/grupo/playgamic?aviso=carpeta');
  assert.ok(Object.hasOwn((await almacen.listar('playgamic', '')).carpetas, 'juegos'));
  const htmlG = await (await fetch(`${base}/datos/grupo/playgamic`, { headers: { cookie: herme } })).text();
  assert.match(htmlG, /href="datos\/grupo\/playgamic\/carpeta\/juegos"/);
  const ops = await almacen.operacionesDe('playgamic');
  assert.ok(ops.some((o) => o.accion === 'crear carpeta' && o.ruta === 'juegos/'));

  // Grupo, almacén con nombre
  const g2 = await post(herme, { espacio: 'casa', grupo: 'playgamic', carpeta: '', nombre: 'fotos' });
  assert.equal(g2.status, 302);
  assert.equal(g2.headers.get('location'), '/datos/grupo/playgamic/espacio/casa?aviso=carpeta');
  assert.ok(Object.hasOwn((await almacen.listar('playgamic+casa', '')).carpetas, 'fotos'));

  // Un miembro de solo lectura no ve los formularios ni puede crear en la raíz
  const raizLector = await (await fetch(`${base}/datos/grupo/playgamic`, { headers: { cookie: lector } })).text();
  assert.doesNotMatch(raizLector, /Nueva carpeta|panel\/datos\/carpeta/);
  const nl = await post(lector, { espacio: '', grupo: 'playgamic', carpeta: '', nombre: 'ajeno' });
  assert.equal(nl.status, 403);
  assert.equal(Object.hasOwn((await almacen.listar('playgamic', '')).carpetas, 'ajeno'), false);
  await new Promise((x) => srv.close(x));
});
