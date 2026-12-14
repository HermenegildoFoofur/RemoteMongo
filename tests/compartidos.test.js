/** Los almacenes compartidos viajan en la copia y se recrean al importar. */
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

async function servidor() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

const importar = (base, cookie, cuerpo) => fetch(`${base}/panel/importar`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(cuerpo),
});

test('compartidos: la copia los incluye y al importar se recrean', async () => {
  const origen = await servidor();
  await origen.almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await origen.almacen.crearAlmacenGrupo('familia', 'casa', 'herme');
  await origen.almacen.escribir('familia', 'cuadra/uno.json', '{"n":1}', 'application/json');
  await origen.almacen.escribir('familia+casa', 'cuadra/dos.json', '{"n":2}', 'application/json');

  const copia = await (await fetch(`${origen.base}/panel/exportar`, { headers: { cookie: origen.cookie } })).json();
  const compartidos = copia.almacenes.filter((a) => a.grupo === 'familia');
  assert.equal(compartidos.length, 2, 'van los dos almacenes del grupo');

  // en el destino no existe el grupo: se crea y entra el contenido
  const destino = await servidor();
  const r = await (await importar(destino.base, destino.cookie, { exportacion: copia })).json();
  assert.equal(r.documentos, 2);
  assert.equal(r.gruposCreados, 2, 'crea el grupo y el almacén que faltaban');

  const grupo = await destino.almacen.grupo('familia');
  assert.ok(grupo, 'el grupo existe en el destino');
  assert.ok(grupo.miembros.includes('herme'));
  assert.equal((await destino.almacen.leer('familia', 'cuadra/uno.json')).cuerpo.toString(), '{"n":1}');
  assert.equal((await destino.almacen.leer('familia+casa', 'cuadra/dos.json')).cuerpo.toString(), '{"n":2}');

  await origen.cerrar();
  await destino.cerrar();
});

test('compartidos: si el grupo existe y no eres miembro, no entra nada', async () => {
  const origen = await servidor();
  await origen.almacen.crearGrupo({ nombre: 'ajeno', creador: 'herme' });
  await origen.almacen.escribir('ajeno', 'cuadra/uno.json', '{"n":1}', 'application/json');
  const copia = await (await fetch(`${origen.base}/panel/exportar`, { headers: { cookie: origen.cookie } })).json();

  const destino = await servidor();
  // en el destino el grupo es de otra persona
  await destino.almacen.crearUsuario({ usuario: 'otro', hash: null, sal: null, rol: 'usuario' });
  await destino.almacen.crearGrupo({ nombre: 'ajeno', creador: 'otro' });

  const r = await (await importar(destino.base, destino.cookie, { exportacion: copia })).json();
  assert.equal(r.sinGrupo, 1, 'se cuenta aparte, no se escribe');
  assert.equal(r.documentos, 0);
  await origen.cerrar();
  await destino.cerrar();
});
