/** Exportar una app o una cuenta aunque haya documentos de otra clave: se saltan y se avisa. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { crearCifrador, nuevaClave } from '../src/cifrado.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function arrancar() {
  const sal = crearSal();
  const claveA = nuevaClave();
  const almacen = await AlmacenMemoria.preparar(crearCifrador(claveA));
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.escribir('herme', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  await almacen.escribir('herme', 'notas/idea.md', '# idea', 'text/markdown');

  // un documento cifrado con OTRA clave en el mismo almacén (como tras cambiar de clave)
  const ajena = await AlmacenMemoria.preparar(crearCifrador(nuevaClave()));
  ajena.docs = almacen.docs;
  await ajena.escribir('herme', 'quemo/viejo.json', '{"viejo":1}', 'application/json');

  const srv = crearServidor({
    almacen, cifrador: crearCifrador(claveA),
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrada = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

test('exportar app: se salta el documento de otra clave y lo dice', async () => {
  const a = await arrancar();
  const r = await fetch(`${a.base}/panel/app/exportar?app=quemo&modulos=quemo`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200, 'no revienta por un documento ilegible');
  const copia = await r.json();
  const almacenes = copia.almacenes;
  const herme = (almacenes || []).find((x) => x.almacen === 'herme');
  assert.ok(herme, 'trae el almacén');
  assert.deepEqual(herme.documentos.map((d) => d.ruta), ['quemo/ajustes.json'], 'copia el bueno');
  assert.deepEqual(herme.ilegibles, ['quemo/viejo.json'], 'y nombra el que no se pudo leer');
  await a.cerrar();
});

test('exportar cuenta: la copia completa tampoco revienta y anota los ilegibles', async () => {
  const a = await arrancar();
  const r = await fetch(`${a.base}/panel/exportar`, { headers: { cookie: a.cookie } });
  assert.equal(r.status, 200);
  const copia = await r.json();
  const herme = (copia.almacenes || []).find((x) => x.almacen === 'herme');
  assert.ok(herme);
  assert.ok(herme.documentos.some((d) => d.ruta === 'notas/idea.md'));
  assert.deepEqual(herme.ilegibles, ['quemo/viejo.json']);
  await a.cerrar();
});
