/** Editar, crear y borrar documentos desde el panel; y nada de copias completas. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'adela', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearEspacio('adela', 'trabajo');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('editar: guarda un documento existente', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');

  const r = await fetch(`${base}/panel/datos/guardar`, {
    ...formulario({ espacio: '', ruta: 'quemo/ajustes.json', texto: '{"peso":80}' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /panel\/datos\/ver\?.*ruta=quemo%2Fajustes\.json/);

  const doc = await almacen.leer('adela', 'quemo/ajustes.json');
  assert.equal(doc.cuerpo.toString(), '{"peso":80}');
  await cerrar();
});

test('editar: crea uno nuevo y respeta el almacén', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await fetch(`${base}/panel/datos/guardar`, {
    ...formulario({ espacio: 'trabajo', ruta: 'quemo/nota.json', texto: '{"a":1}' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.ok(await almacen.leer('adela+trabajo', 'quemo/nota.json'));
  assert.equal(await almacen.leer('adela', 'quemo/nota.json'), null, 'no se cuela en el almacén por defecto');
  await cerrar();
});

test('editar: un JSON roto no se guarda', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');

  const r = await fetch(`${base}/panel/datos/guardar`, {
    ...formulario({ espacio: '', ruta: 'quemo/ajustes.json', texto: '{"peso":' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /error=json/);
  assert.equal((await almacen.leer('adela', 'quemo/ajustes.json')).cuerpo.toString(), '{"peso":85}');
  await cerrar();
});

test('editar: borra el documento', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');

  const r = await fetch(`${base}/panel/datos/borrar`, {
    ...formulario({ espacio: '', ruta: 'quemo/ajustes.json' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal(await almacen.leer('adela', 'quemo/ajustes.json'), null);
  await cerrar();
});

test('editar: sin sesión no se toca nada', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  const r = await fetch(`${base}/panel/datos/guardar`, {
    ...formulario({ espacio: '', ruta: 'quemo/ajustes.json', texto: '{"peso":1}' }), redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.equal((await almacen.leer('adela', 'quemo/ajustes.json')).cuerpo.toString(), '{"peso":85}');
  await cerrar();
});

test('sin copia completa: la ruta de respaldo ya no existe', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/respaldo`, { headers: { cookie } });
  assert.equal(r.status, 404);
  const panel = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.doesNotMatch(panel, /Descargar copia/);
  assert.match(panel, /ver sus datos|todavía no ha escrito nada/);
  await cerrar();
});
