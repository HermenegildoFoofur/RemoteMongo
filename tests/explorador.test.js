/** Explorador de datos: rutas limpias /datos/... y navegación por carpetas tipo explorador. */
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
  for (const [u, c] of [['herme', 'contrasena-larga'], ['otro', 'otra-contrasena']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave(c, sal), sal, rol: 'usuario' });
  }
  await almacen.crearGrupo({ nombre: 'dracspadel', creador: 'herme' });
  await almacen.crearAlmacenGrupo('dracspadel', 'casa', 'herme');
  await almacen.escribir('dracspadel', 'cuadra/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('dracspadel', 'cuadra/jugadores/j1.json', '{"j":1}', 'application/json');
  await almacen.escribir('dracspadel', 'cuadra/jugadores/j2.json', '{"j":2}', 'application/json');
  await almacen.escribir('dracspadel', 'notas/n.md', '# n', 'text/markdown');
  await almacen.escribir('dracspadel+casa', 'cuadra/c.json', '{"c":1}', 'application/json');
  await almacen.escribir('herme', 'quemo/q.json', '{"q":1}', 'application/json');
  await almacen.crearCarpeta('dracspadel', 'cuadra/vacia');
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
  return { base, almacen, entrar, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('explorador: carpeta de grupo con migas, subcarpetas primero y volver arriba', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');

  const raiz = await fetch(`${a.base}/datos/grupo/dracspadel`, { headers: { cookie } });
  assert.equal(raiz.status, 200);
  const h0 = await raiz.text();
  assert.match(h0, /href="datos\/grupo\/dracspadel\/carpeta\/cuadra"/, 'carpeta cuadra');
  assert.match(h0, /href="datos\/grupo\/dracspadel\/carpeta\/notas"/, 'carpeta notas');
  assert.doesNotMatch(h0, /Volver a la carpeta superior/, 'en la raíz no hay superior');

  const cuadra = await fetch(`${a.base}/datos/grupo/dracspadel/carpeta/cuadra`, { headers: { cookie } });
  assert.equal(cuadra.status, 200);
  const h1 = await cuadra.text();
  assert.match(h1, /Volver a la carpeta superior/, 'primera entrada: volver arriba');
  assert.match(h1, /href="datos\/grupo\/dracspadel"[^>]*>[\s\S]{0,240}Volver a la carpeta superior/,
    'la vuelta lleva a la raíz del almacén');
  assert.match(h1, /href="datos\/grupo\/dracspadel\/carpeta\/cuadra\/jugadores"/, 'subcarpeta jugadores');
  assert.match(h1, /href="datos\/grupo\/dracspadel\/carpeta\/cuadra\/vacia"/, 'subcarpeta vacía');
  assert.match(h1, />a\.json</, 'el fichero directo');
  assert.doesNotMatch(h1, />j1\.json</, 'lo de dentro de subcarpetas no sale en el nivel');

  const juga = await fetch(`${a.base}/datos/grupo/dracspadel/carpeta/cuadra/jugadores`, { headers: { cookie } });
  const h2 = await juga.text();
  assert.match(h2, /href="datos\/grupo\/dracspadel\/carpeta\/cuadra"[^>]*>[\s\S]{0,240}Volver a la carpeta superior/,
    'la vuelta lleva a la carpeta padre');
  assert.match(h2, />j1\.json</);
  assert.match(h2, />j2\.json</);
  await a.cerrar();
});

test('explorador: almacén con nombre (espacio) y URLs viejas que redirigen', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');

  const casa = await fetch(`${a.base}/datos/grupo/dracspadel/espacio/casa/carpeta/cuadra`, { headers: { cookie } });
  assert.equal(casa.status, 200);
  const h = await casa.text();
  assert.match(h, />c\.json</, 'sale el fichero del almacén casa');
  assert.match(h, /Volver a la carpeta superior/);

  const vieja = await fetch(`${a.base}/panel/datos?folder=cuadra%2Fjugadores&espacio=&grupo=dracspadel`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(vieja.status, 302);
  assert.equal(vieja.headers.get('location'), '/datos/grupo/dracspadel/carpeta/cuadra/jugadores');

  const vieja2 = await fetch(`${a.base}/panel/datos?folder=cuadra&espacio=casa&grupo=dracspadel`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(vieja2.headers.get('location'), '/datos/grupo/dracspadel/espacio/casa/carpeta/cuadra');

  // con barra final o sin normalizar, redirige a la canónica
  const rara = await fetch(`${a.base}/datos/grupo/dracspadel/carpeta/cuadra/`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(rara.status, 302);
  assert.equal(rara.headers.get('location'), '/datos/grupo/dracspadel/carpeta/cuadra');
  await a.cerrar();
});

test('explorador: cuenta propia con /datos/usuario/... y nadie más', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const propia = await fetch(`${a.base}/datos/usuario/herme/carpeta/quemo`, { headers: { cookie } });
  assert.equal(propia.status, 200);
  assert.match(await propia.text(), />q\.json</);

  const vieja = await fetch(`${a.base}/panel/datos?folder=quemo&espacio=`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(vieja.headers.get('location'), '/datos/usuario/herme/carpeta/quemo');

  const ajena = await fetch(`${a.base}/datos/usuario/otro/carpeta/x`, { headers: { cookie } });
  assert.equal(ajena.status, 403, 'no puedes mirar la cuenta de otro');

  const cookieO = await a.entrar('otro', 'otra-contrasena');
  const grupoAjeno = await fetch(`${a.base}/datos/grupo/dracspadel/carpeta/cuadra`, { headers: { cookie: cookieO } });
  assert.equal(grupoAjeno.status, 404, 'ni un grupo del que no eres miembro');

  const sinSesion = await fetch(`${a.base}/datos/grupo/dracspadel`, { redirect: 'manual' });
  assert.equal(sinSesion.status, 302);
  await a.cerrar();
});

test('explorador: cada carpeta trae Ver registro, y el registro filtra por esa carpeta', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');
  await a.almacen.anotar({ direccion: 'dracspadel', quien: 'herme', app: 'app.test', accion: 'guardar', ruta: 'cuadra/jugadores/j1.json' });
  await a.almacen.anotar({ direccion: 'dracspadel', quien: 'herme', app: 'app.test', accion: 'guardar', ruta: 'cuadra/a.json' });

  const html = await (await fetch(`${a.base}/datos/grupo/dracspadel/carpeta/cuadra`, { headers: { cookie } })).text();
  assert.match(html, /panel\/registro\?direccion=dracspadel&carpeta=cuadra%2Fjugadores/, 'botón de registro en la subcarpeta');
  assert.match(html, /panel\/registro\?direccion=dracspadel&carpeta=cuadra"/, 'y en la carpeta actual');
  assert.match(html, /Registro de esta carpeta/);

  const reg = await (await fetch(`${a.base}/panel/registro?direccion=dracspadel&carpeta=cuadra%2Fjugadores`, { headers: { cookie } })).text();
  assert.match(reg, /jugadores\/j1\.json/, 'sale lo de jugadores');
  assert.doesNotMatch(reg, /cuadra\/a\.json/, 'y no lo del resto de la carpeta padre');

  // el botón de la tarjeta del grupo ya lleva al explorador
  const grupos = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie } })).text();
  assert.match(grupos, /datos\/grupo\/dracspadel/);
  assert.doesNotMatch(grupos, /panel\/carpetas/);
  await a.cerrar();
});

test('visor: «volver» lleva a la carpeta que contiene el documento (también anidada) y tras borrar', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('herme', 'contrasena-larga');

  const grupo = await fetch(`${a.base}/panel/datos/ver?espacio=&ruta=cuadra%2Fjugadores%2Fj1.json&grupo=dracspadel`, { headers: { cookie } });
  assert.equal(grupo.status, 200);
  const hg = await grupo.text();
  assert.match(hg, /href="datos\/grupo\/dracspadel\/carpeta\/cuadra\/jugadores"[^>]*>← Volver a cuadra\/jugadores</,
    'vuelve a cuadra/jugadores, no a la raíz del almacén');
  assert.doesNotMatch(hg, /href="datos\/grupo\/dracspadel"[^>]*>←/);

  const propio = await (await fetch(`${a.base}/panel/datos/ver?espacio=&ruta=quemo%2Fq.json`, { headers: { cookie } })).text();
  assert.match(propio, /href="datos\/usuario\/herme\/carpeta\/quemo"[^>]*>← Volver a quemo</);

  // al borrar, vuelve a la carpeta del documento, no a la raíz
  const borrar = await fetch(`${a.base}/panel/datos/borrar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
    body: new URLSearchParams({ espacio: '', grupo: 'dracspadel', ruta: 'cuadra/jugadores/j2.json' }),
    redirect: 'manual',
  });
  assert.equal(borrar.status, 302);
  assert.equal(borrar.headers.get('location'), '/datos/grupo/dracspadel/carpeta/cuadra/jugadores');
  await a.cerrar();
});
