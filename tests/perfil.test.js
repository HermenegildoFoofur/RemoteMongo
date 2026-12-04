/** Cada app lleva a su módulo, y hay una exportación aparte con todo lo propio. */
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
  await almacen.crearUsuario({ usuario: 'otra', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearEspacio('adela', 'trabajo');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;

  // adela tiene dos apps: una con nombre feo (URL) y otra normal
  await almacen.guardarToken({ token: 't1', usuario: 'adela', scope: 'quemo:rw', app: 'https://hermenegildohome.tail0b719f.ts.net' });
  await almacen.guardarToken({ token: 't2', usuario: 'adela', scope: 'notas:rw', app: 'notas' });
  await almacen.escribir('adela', 'quemo/ajustes.json', '{"peso":85}', 'application/json');
  await almacen.escribir('adela', 'notas/idea.json', '{"nota":"hola"}', 'application/json');
  await almacen.escribir('adela+trabajo', 'quemo/ruta.json', '{"km":1}', 'application/json');
  await almacen.escribir('otra', 'quemo/secreto.json', '{"mio":true}', 'application/json');

  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'adela', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('perfil: la app con nombre URL apunta a su módulo real', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const apps = datos.espacios[0].apps;

  const quemo = apps.find((a) => a.scope === 'quemo:rw');
  assert.equal(quemo.modulo, 'quemo', 'sale del scope, no de la URL');
  assert.equal(quemo.nombre, 'hermenegildohome.tail0b719f.ts.net', 'nombre corto para la vista');
  assert.equal(apps.find((a) => a.scope === 'notas:rw').modulo, 'notas');

  // y el enlace funciona de verdad
  const html = await (await fetch(`${base}/panel/app/datos?app=${quemo.modulo}`, { headers: { cookie } })).text();
  assert.match(html, /ajustes\.json/);
  await cerrar();
});

test('perfil: sin botón que mezcle todas las apps del almacén', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const panel = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.doesNotMatch(panel, /Ver y editar los datos/);
  assert.match(panel, /ver sus datos/);
  assert.match(panel, /panel\/exportar/);
  await cerrar();
});

test('exportar: un JSON con todo lo mío y nada de los demás', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const r = await fetch(`${base}/panel/exportar`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="remotemongo-adela-\d{4}-\d{2}-\d{2}\.json"/);

  const copia = await r.json();
  assert.equal(copia.usuario, 'adela');
  assert.equal(copia.almacenes.length, 2, 'por defecto y trabajo');

  const porDefecto = copia.almacenes.find((a) => a.almacen === 'adela');
  const rutas = porDefecto.documentos.map((d) => d.ruta).sort();
  assert.deepEqual(rutas, ['notas/idea.json', 'quemo/ajustes.json']);

  const ajustes = porDefecto.documentos.find((d) => d.ruta === 'quemo/ajustes.json');
  assert.equal(ajustes.contenido, '{"peso":85}', 'el contenido va en claro, no en base64');

  const texto = JSON.stringify(copia);
  assert.doesNotMatch(texto, /secreto\.json/, 'nada de otras cuentas');
  await cerrar();
});

test('exportar: sin sesión no hay copia', async () => {
  const { base, cerrar } = await arrancar();
  assert.equal((await fetch(`${base}/panel/exportar`, { redirect: 'manual' })).status, 302);
  await cerrar();
});
