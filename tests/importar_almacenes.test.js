/** Exportar e importar almacenes concretos: de la cuenta, de grupos y de Mis Apps. */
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
  for (const [nombre, rol] of [['herme', 'admin'], ['prima', 'usuario']]) {
    const sal = crearSal();
    await almacen.crearUsuario({ usuario: nombre, hash: hashClave('contrasena-larga', sal), sal, rol });
  }
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (usuario) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario, clave: 'contrasena-larga' }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return {
    base, almacen, cookie: await entrar('herme'), cookiePrima: await entrar('prima'),
    cerrar: () => new Promise((x) => srv.close(x)),
  };
}

const importar = (base, cookie, cuerpo) => fetch(`${base}/panel/importar`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(cuerpo),
});

test('almacenes: cada uno tiene Exportar e Importar, cargando el script que lo hace', async () => {
  const a = await arrancar();
  await a.almacen.crearEspacio('herme', 'extra');
  const html = await (await fetch(`${a.base}/panel/almacenes`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /panel\/exportar\?espacio=extra/);
  assert.match(html, /data-importar/);
  assert.match(html, /data-tipo="cuenta"/);
  assert.match(html, /data-espacio="extra"/);
  assert.match(html, /data-espacio=""/);
  assert.match(html, /importar\.js/);
  assert.equal((html.match(/data-importar/g) || []).length, 2, 'uno por almacén: por defecto y extra');
  await a.cerrar();
});

test('importar a un almacén de la cuenta: destino fijo y sin pisar lo que ya existe', async () => {
  const a = await arrancar();
  await a.almacen.crearEspacio('herme', 'viajes');
  await a.almacen.escribir('herme+viajes', 'notas/una.txt', Buffer.from('hola viaje'), 'text/plain');
  const copia = await (await fetch(`${a.base}/panel/exportar?espacio=viajes`, { headers: { cookie: a.cookie } })).json();

  const r = await importar(a.base, a.cookie, { exportacion: copia, destino: { tipo: 'cuenta', espacio: 'copia' } });
  assert.equal(r.status, 200);
  const res = await r.json();
  assert.equal(res.documentos, 1);
  assert.equal((await a.almacen.leer('herme+copia', 'notas/una.txt')).cuerpo.toString(), 'hola viaje');

  const otra = await importar(a.base, a.cookie, { exportacion: copia, destino: { tipo: 'cuenta', espacio: '' } });
  assert.equal((await otra.json()).documentos, 1);
  assert.equal((await a.almacen.leer('herme', 'notas/una.txt')).cuerpo.toString(), 'hola viaje');

  const repetida = await importar(a.base, a.cookie, { exportacion: copia, destino: { tipo: 'cuenta', espacio: 'viajes' } });
  const resRep = await repetida.json();
  assert.equal(resRep.documentos, 0, 'lo que ya existe no se pisa');
  assert.equal(resRep.saltados, 1);
  await a.cerrar();
});

test('grupos: exportar e importar cada almacén del grupo', async () => {
  const a = await arrancar();
  await a.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await a.almacen.ponerMiembro('familia', 'prima', true);
  await a.almacen.escribir('familia', 'casa/lista.txt', Buffer.from('lista'), 'text/plain');
  await a.almacen.crearAlmacenGrupo('familia', 'viajes', 'herme');
  await a.almacen.escribir('familia+viajes', 'maleta.txt', Buffer.from('pasaporte'), 'text/plain');
  await a.almacen.crearAlmacenGrupo('familia', 'copia', 'herme');

  const html = await (await fetch(`${a.base}/panel/grupos`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /panel\/grupo\/exportar\?grupo=familia&amp;espacio=viajes/);
  assert.match(html, /data-tipo="grupo"/);
  assert.match(html, /data-grupo="familia"/);
  assert.match(html, /importar\.js/);

  const rExp = await fetch(`${a.base}/panel/grupo/exportar?grupo=familia&espacio=viajes`, { headers: { cookie: a.cookie } });
  assert.equal(rExp.status, 200);
  assert.match(rExp.headers.get('content-disposition') || '', /remotemongo-grupo-familia-viajes-/);
  const copia = await rExp.json();
  assert.equal(copia.formato, 'remotemongo-export');
  assert.equal(copia.almacenes.length, 1);
  assert.equal(copia.almacenes[0].grupo, 'familia');
  assert.equal(copia.almacenes[0].almacen, 'familia+viajes');
  assert.equal(copia.almacenes[0].documentos[0].contenido, 'pasaporte');

  const rImp = await importar(a.base, a.cookie, {
    exportacion: copia, destino: { tipo: 'grupo', grupo: 'familia', espacio: 'copia' },
  });
  assert.equal(rImp.status, 200);
  const res = await rImp.json();
  assert.equal(res.documentos, 1);
  assert.equal((await a.almacen.leer('familia+copia', 'maleta.txt')).cuerpo.toString(), 'pasaporte');

  const copiaRaiz = await (await fetch(`${a.base}/panel/grupo/exportar?grupo=familia&espacio=`, { headers: { cookie: a.cookie } })).json();
  assert.equal(copiaRaiz.almacenes[0].almacen, 'familia');

  /* Una miembro que solo lee puede exportar, pero no importar. */
  const expPrima = await fetch(`${a.base}/panel/grupo/exportar?grupo=familia&espacio=viajes`, { headers: { cookie: a.cookiePrima } });
  assert.equal(expPrima.status, 200);
  assert.equal((await expPrima.json()).almacenes[0].soloLectura, true);
  const impPrima = await importar(a.base, a.cookiePrima, {
    exportacion: copia, destino: { tipo: 'grupo', grupo: 'familia', espacio: 'copia' },
  });
  assert.equal(impPrima.status, 403);

  const ajeno = await importar(a.base, a.cookie, {
    exportacion: copia, destino: { tipo: 'grupo', grupo: 'familia', espacio: 'no-existe' },
  });
  assert.equal(ajeno.status, 404);
  await a.cerrar();
});

test('mis apps: exportar e importar cada almacén de la app', async () => {
  const a = await arrancar();
  await a.almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await a.almacen.escribir('recetas', 'sopa.txt', Buffer.from('verduras'), 'text/plain');
  await a.almacen.crearAlmacenGrupo('recetas', 'fotos', 'herme');
  await a.almacen.escribir('recetas+fotos', 'plato.txt', Buffer.from('foto'), 'text/plain');
  await a.almacen.crearAlmacenGrupo('recetas', 'copia', 'herme');

  const html = await (await fetch(`${a.base}/panel/misapps/recetas/almacenes`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /panel\/misapps\/exportar\?app=recetas&amp;espacio=fotos/);
  assert.match(html, /panel\/misapps\/exportar\?app=recetas&amp;espacio=/);
  assert.match(html, /data-tipo="app"/);
  assert.match(html, /data-app="recetas"/);
  assert.match(html, /importar\.js/);

  const rExp = await fetch(`${a.base}/panel/misapps/exportar?app=recetas&espacio=fotos`, { headers: { cookie: a.cookie } });
  assert.equal(rExp.status, 200);
  const copia = await rExp.json();
  assert.equal(copia.almacenes[0].app, 'recetas');
  assert.equal(copia.almacenes[0].almacen, 'recetas+fotos');
  assert.equal(copia.almacenes[0].documentos[0].contenido, 'foto');

  const rImp = await importar(a.base, a.cookie, {
    exportacion: copia, destino: { tipo: 'app', app: 'recetas', espacio: 'copia' },
  });
  assert.equal(rImp.status, 200);
  assert.equal((await rImp.json()).documentos, 1);
  assert.equal((await a.almacen.leer('recetas+copia', 'plato.txt')).cuerpo.toString(), 'foto');

  /* Quien no es miembro de la app no puede ni exportar ni importar. */
  const expAjena = await fetch(`${a.base}/panel/misapps/exportar?app=recetas&espacio=fotos`, { headers: { cookie: a.cookiePrima } });
  assert.equal(expAjena.status, 403);
  const impAjena = await importar(a.base, a.cookiePrima, {
    exportacion: copia, destino: { tipo: 'app', app: 'recetas', espacio: 'copia' },
  });
  assert.equal(impAjena.status, 403);
  await a.cerrar();
});
