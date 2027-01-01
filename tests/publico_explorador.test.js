/** Las carpetas public/ se pueden leer sin sesión desde el explorador y el visor (solo lectura). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const get = (url, cookie = '') => fetch(url, { headers: cookie ? { cookie } : {}, redirect: 'manual' });

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.crearAlmacenGrupo('familia', 'casa', 'herme');
  await almacen.escribir('herme', 'public/aviso.txt', 'hola mundo', 'text/plain');
  await almacen.escribir('herme', 'public/sub/c.json', '{"c":1}', 'application/json');
  await almacen.escribir('herme', 'privado/priv.txt', 'secreto', 'text/plain');
  await almacen.escribir('familia', 'public/hola.txt', 'hola grupo', 'text/plain');
  await almacen.escribir('familia+casa', 'public/otro.txt', 'hola casa', 'text/plain');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async () => {
    const r = await fetch(`${base}/entrar`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual',
    });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return { base, entrar, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('público: la carpeta public de una cuenta se ve sin sesión y en solo lectura', async () => {
  const a = await arrancar();

  // raíz del almacén y carpetas privadas: siguen pidiendo entrar
  for (const u of ['/datos/usuario/herme', '/datos/usuario/herme/carpeta/privado', '/datos/usuario/herme/carpeta/public/../privado']) {
    const r = await get(`${a.base}${u}`);
    assert.ok([302, 400].includes(r.status), `sin sesión ${u} → ${r.status}`);
  }

  const pub = await get(`${a.base}/datos/usuario/herme/carpeta/public`);
  assert.equal(pub.status, 200);
  const html = await pub.text();
  assert.match(html, /Solo lectura · carpeta pública/);
  assert.match(html, /aviso\.txt/);
  assert.match(html, /href="datos\/usuario\/herme\/carpeta\/public\/sub"/, 'se navega a la subcarpeta');
  assert.doesNotMatch(html, /Nuevo fichero|Nueva carpeta/, 'no ofrece crear');
  assert.doesNotMatch(html, /Borrar esta carpeta|action="[^"]*datos\/borrar/, 'no ofrece borrar');
  assert.doesNotMatch(html, /← Mi panel/, 'no enlaza al panel privado');

  const sub = await get(`${a.base}/datos/usuario/herme/carpeta/public/sub`);
  assert.equal(sub.status, 200);
  assert.match(await sub.text(), /c\.json/);

  // el documento se lee sin sesión, sin editar ni borrar ni sustituir
  const doc = await get(`${a.base}/panel/datos/ver?espacio=&ruta=public%2Faviso.txt&usuario=herme`);
  assert.equal(doc.status, 200);
  const hd = await doc.text();
  assert.match(hd, /hola mundo/);
  assert.match(hd, /href="datos\/usuario\/herme\/carpeta\/public"[^>]*>← Volver a la carpeta public</);
  assert.doesNotMatch(hd, /Guardar cambios|Borrar documento|Sustituir el contenido|name="texto"/);
  assert.match(hd, /<pre[^>]*>hola mundo<\/pre>/, 'el texto se lee en la pestaña de solo lectura');
  assert.match(hd, /Descargar/);

  // documento privado: no
  assert.equal((await get(`${a.base}/panel/datos/ver?espacio=&ruta=privado%2Fpriv.txt&usuario=herme`)).status, 302);
  // another user's private doc even with usuario param: no
  assert.equal((await get(`${a.base}/panel/datos/ver?espacio=&ruta=privado%2Fpriv.txt`)).status, 302);

  // con sesión, la misma carpeta sí permite crear/editar
  const cookie = await a.entrar();
  const conSesion = await (await get(`${a.base}/datos/usuario/herme/carpeta/public`, cookie)).text();
  assert.match(conSesion, /Nuevo fichero/);
  assert.match(conSesion, /Ver \/ editar/);
  await a.cerrar();
});

test('público: también los public de los almacenes de grupo', async () => {
  const a = await arrancar();

  assert.equal((await get(`${a.base}/datos/grupo/familia`)).status, 302, 'la raíz del grupo no es pública');
  const pub = await get(`${a.base}/datos/grupo/familia/carpeta/public`);
  assert.equal(pub.status, 200);
  const html = await pub.text();
  assert.match(html, /Solo lectura · carpeta pública/);
  assert.match(html, /hola\.txt/);
  assert.doesNotMatch(html, /Borrar esta carpeta|Nuevo fichero|← Mi panel/);

  const casa = await get(`${a.base}/datos/grupo/familia/espacio/casa/carpeta/public`);
  assert.equal(casa.status, 200);
  assert.match(await casa.text(), /otro\.txt/);

  const doc = await get(`${a.base}/panel/datos/ver?espacio=&ruta=public%2Fhola.txt&grupo=familia`);
  assert.equal(doc.status, 200);
  const hd = await doc.text();
  assert.match(hd, /hola grupo/);
  assert.match(hd, /href="datos\/grupo\/familia\/carpeta\/public"[^>]*>← Volver a la carpeta public</);
  assert.doesNotMatch(hd, /Borrar documento|Guardar cambios/);
  assert.match(hd, /<pre[^>]*>hola grupo<\/pre>/);

  // un almacén de grupo que no existe: 404 y no filtra nada
  assert.equal((await get(`${a.base}/datos/grupo/otro/carpeta/public`)).status, 404);
  await a.cerrar();
});
