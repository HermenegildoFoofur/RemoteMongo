/** Copias de seguridad completas y restauración desde la administración. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'rm-copias-'));
  process.env.RM_INSTALACION = path.join(tmp, 'instalacion.json');
  process.env.RM_COPIAS = path.join(tmp, 'copias');
  mkdirSync(process.env.RM_COPIAS, { recursive: true });
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'jefa', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'otra', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.escribir('jefa', 'quemo/a.json', '{"a":1}', 'application/json');
  await almacen.escribir('jefa', 'quemo/b.json', '{"b":2}', 'application/json');
  let reinicios = 0;
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
    reiniciar: () => { reinicios += 1; },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (u, clave) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario: u, clave }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return { base, almacen, entrar, tmp, dir: process.env.RM_COPIAS, reinicios: () => reinicios,
    cerrar: () => new Promise((x) => srv.close(x)) };
}

test('copias: crear, listar, descargar y restaurar sustituye todo por lo de la copia', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('jefa', 'contrasena-larga');

  // la página de administración enlaza con las copias
  const admin = await (await fetch(`${a.base}/admin`, { headers: { cookie } })).text();
  assert.match(admin, /admin\/copias/);

  // crear copia desde el botón
  const crear = await fetch(`${a.base}/admin/copias/crear`, { ...formulario({}), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(crear.status, 302);
  assert.equal(crear.headers.get('location'), '/admin/copias?aviso=creada');
  const ficheros = readdirSync(a.dir).filter((f) => f.endsWith('.json'));
  assert.equal(ficheros.length, 1, 'se ha creado una copia');
  assert.match(ficheros[0], /^remotemongo-.*\.json$/);

  // la copia es JSON válido, con formato, clave y datos
  const copia = JSON.parse(readFileSync(path.join(a.dir, ficheros[0]), 'utf8'));
  assert.equal(copia.formato, 'remotemongo-copia');
  assert.ok('claveCifrado' in copia);
  assert.equal(copia.datos.documentos.length, 2);
  assert.equal(copia.datos.usuarios.length, 2);

  // listar y descargar
  const pag = await (await fetch(`${a.base}/admin/copias`, { headers: { cookie } })).text();
  assert.match(pag, new RegExp(ficheros[0].replace(/\./g, '\\.')));
  assert.match(pag, /Hacer copia ahora/);
  const des = await fetch(`${a.base}/admin/copias/descargar?f=${encodeURIComponent(ficheros[0])}`, { headers: { cookie } });
  assert.equal(des.status, 200);
  assert.match(des.headers.get('content-disposition'), new RegExp(ficheros[0].replace(/\./g, '\\.')));
  assert.equal(await des.text(), readFileSync(path.join(a.dir, ficheros[0]), 'utf8'), 'se descarga la copia tal cual');

  // cambiar cosas: borrar uno, añadir otro, borrar una cuenta
  await a.almacen.borrar('jefa', 'quemo/a.json');
  await a.almacen.escribir('jefa', 'quemo/nuevo.json', '{"n":1}', 'application/json');
  await a.almacen.borrarUsuarioCompleto('otra');

  // restaurar la copia del servidor (JSON)
  const rest = await fetch(`${a.base}/admin/copias/restaurar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ nombre: ficheros[0] }),
  });
  assert.equal(rest.status, 200);
  const jr = await rest.json();
  assert.equal(jr.ok, true);
  assert.equal(jr.documentos, 2);
  assert.equal(jr.clave, false, 'la misma clave: no hace falta reiniciar');
  assert.equal(a.reinicios(), 0);

  // el estado es el de la copia
  assert.ok(await a.almacen.leer('jefa', 'quemo/a.json'), 'vuelve el documento borrado');
  assert.equal(await a.almacen.leer('jefa', 'quemo/nuevo.json'), null, 'desaparece lo que no estaba');
  assert.ok(await a.almacen.usuario('otra'), 'vuelve la cuenta borrada');
  assert.equal((await a.almacen.leer('jefa', 'quemo/a.json')).cuerpo.toString(), '{"a":1}');

  // subir un fichero de copia: tras cambiar la clave del fichero, se adopta y pide reinicio
  const subida = { ...copia, claveCifrado: 'clave-distinta-de-prueba' };
  const rest2 = await fetch(`${a.base}/admin/copias/restaurar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(subida),
  });
  assert.equal(rest2.status, 200);
  const jr2 = await rest2.json();
  assert.equal(jr2.clave, true, 'clave distinta: se adopta');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(a.reinicios(), 1, 'pide reiniciar');
  const inst = JSON.parse(readFileSync(process.env.RM_INSTALACION, 'utf8'));
  assert.equal(inst.claveCifrado, 'clave-distinta-de-prueba');

  // un fichero que no es copia: 400
  const malo = await fetch(`${a.base}/admin/copias/restaurar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ hola: 1 }),
  });
  assert.equal(malo.status, 400);
  await a.cerrar();
});

test('copias: solo administración', async () => {
  const a = await arrancar();
  const cookie = await a.entrar('otra', 'otra-contrasena');
  assert.equal((await fetch(`${a.base}/admin/copias`, { headers: { cookie } })).status, 403);
  assert.equal((await fetch(`${a.base}/admin/copias/crear`, { method: 'POST', headers: { cookie } })).status, 403);
  assert.equal(readdirSync(a.dir).length, 0);
  await a.cerrar();
});
