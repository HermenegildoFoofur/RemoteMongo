/** Una autorización puede abarcar un módulo propio y otro de un almacén compartido (@almacén/módulo). */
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
  for (const [u, c] of [['herme', 'contrasena-larga'], ['hermano', 'otra-contrasena'], ['prima', 'tercera-clave']]) {
    await almacen.crearUsuario({ usuario: u, hash: hashClave(c, sal), sal, rol: 'usuario' });
  }
  await almacen.crearGrupo({ nombre: 'dracspadel', creador: 'herme' });
  await almacen.ponerMiembro('dracspadel', 'hermano', true);
  await almacen.crearAlmacenGrupo('dracspadel', 'casa', 'herme');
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
  const pide = (usuario, campos, cookie = '') => fetch(`${base}/oauth/${usuario}`, {
    ...formulario(campos), headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  });
  const api = (ruta, token, metodo = 'GET', cuerpo = null) => fetch(`${base}/storage/${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo,
  });
  return { base, almacen, entrar, pide, api, cerrar: () => new Promise((r) => srv.close(r)) };
}

const tokenDe = (r) => new URLSearchParams(r.headers.get('location').split('#')[1]).get('access_token');

test('@almacén/módulo: una petición da la carpeta propia y la del almacén compartido', async () => {
  const a = await arrancar();
  const scope = 'quemo:rw @dracspadel+casa/fotos:rw';

  // la pantalla de permiso lo enseña claro
  const cookie = await a.entrar('herme', 'contrasena-larga');
  const pantalla = await (await fetch(`${a.base}/oauth/herme?scope=${encodeURIComponent(scope)}&client_id=fotos`, { headers: { cookie } })).text();
  assert.match(pantalla, /dracspadel\+casa/);
  assert.match(pantalla, /módulo <span class="mono">fotos<\/span>/);
  assert.match(pantalla, /Se aprueba todo junto/);
  assert.doesNotMatch(pantalla, /no tiene acceso|solo tienes lectura/);

  const r = await a.pide('herme', { clave: 'contrasena-larga', scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.equal(r.status, 302);
  const token = tokenDe(r);
  assert.ok(token, 'se entrega el token');
  assert.match(r.headers.get('location'), /access_token=/);

  // lo propio
  assert.equal((await a.api('herme/quemo/nota.json', token, 'PUT', '{"a":1}')).status, 200);
  // lo compartido, con el mismo token: el almacén se llama casa y el módulo fotos
  assert.equal((await a.api('dracspadel+casa/fotos/f1.json', token, 'PUT', '{"f":1}')).status, 200);
  assert.equal((await a.api('dracspadel+casa/fotos/f1.json', token)).status, 200);
  // y nada más: ni otro módulo del compartido, ni el almacén por defecto, ni más almacenes propios
  assert.equal((await a.api('dracspadel+casa/notas/f1.json', token)).status, 403);
  assert.equal((await a.api('dracspadel/fotos/f1.json', token)).status, 403);
  assert.equal((await a.api('herme/otro/f1.json', token)).status, 403);

  // lo escrito queda anotado a nombre de quien aprobó
  const ops = await a.almacen.operacionesDe('dracspadel+casa');
  assert.ok(ops.some((o) => o.ruta === 'fotos/f1.json' && o.accion === 'guardar' && o.quien === 'herme'),
    'el registro del almacén compartido dice que escribió herme');

  // el almacén compartido ve la conexión y se puede desconectar desde su panel (corta también lo propio)
  const meta = await a.almacen.resumenMetadatos('dracspadel+casa');
  const app = meta.apps.find((x) => x.app === 'fotos');
  assert.ok(app, 'la conexión sale en el almacén compartido');
  assert.equal(app.scope, 'fotos:rw');
  assert.equal(app.aprobadoPor, 'herme');
  assert.equal(await a.almacen.revocarPorIdDeGrupo('dracspadel', app.id), true);
  assert.equal((await a.api('dracspadel+casa/fotos/f1.json', token)).status, 401, 'revocada: ya no vale');
  assert.equal((await a.api('herme/quemo/nota.json', token)).status, 401);

  // la lista de la cuenta propia enseña la petición completa tal cual se pidió
  const r2 = await a.pide('herme', { clave: 'contrasena-larga', scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  const token2 = tokenDe(r2);
  const propia = await a.almacen.resumenMetadatos('herme');
  assert.equal(propia.apps.find((x) => x.id).scope.includes('@dracspadel+casa/fotos:rw'), true);
  assert.equal((await a.api('herme/quemo/nota.json', token2)).status, 200);
  await a.cerrar();
});

test('@almacén/módulo: se exige permiso real en el almacén compartido y no se da escritura de más', async () => {
  const a = await arrancar();
  const scope = 'quemo:rw @dracspadel+casa/fotos:rw';

  // prima no es del grupo
  const prima = await a.pide('prima', { clave: 'tercera-clave', scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.equal(prima.status, 403);
  assert.match(await prima.text(), /no tiene acceso a él/);

  // hermano es miembro: lee el almacén, pero no escribe, así que no puede conceder escritura
  const hermanoPag = await (await fetch(`${a.base}/oauth/herme?scope=${encodeURIComponent(scope)}&client_id=fotos`,
    { headers: { cookie: await a.entrar('hermano', 'otra-contrasena') } })).text();
  assert.match(hermanoPag, /no podrás conceder escritura/);
  const hermano = await a.pide('hermano', { clave: 'otra-contrasena', scope, redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.equal(hermano.status, 403);
  assert.match(await hermano.text(), /solo puedes leer/);

  // solo lectura si pide lectura
  const soloR = await a.pide('hermano', { clave: 'otra-contrasena', scope: '@dracspadel+casa/fotos:r', redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.equal(soloR.status, 302);
  const token = tokenDe(soloR);
  assert.equal((await a.api('dracspadel+casa/fotos/f1.json', token, 'PUT', '{"f":1}')).status, 403, 'lectura no escribe');
  assert.equal((await a.api('dracspadel+casa/fotos/f1.json', token)).status, 404, 'pero lee');
  assert.equal((await a.api('herme/quemo/nota.json', token)).status, 403, 'y no toca la cuenta ajena');

  // no se admite el destino en la dirección de un grupo
  const enGrupo = await a.pide('dracspadel', { clave: 'x', scope: '@dracspadel+y/fotos:rw', redirect: 'https://app.test/', app: 'fotos', dispositivo: 'Prueba' });
  assert.ok([400, 401, 403].includes(enGrupo.status), 'rechazado');
  await a.cerrar();
});
