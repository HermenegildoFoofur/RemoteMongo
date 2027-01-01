/** Varios almacenes por cuenta: «herme+trabajo@dominio» es otro mundo. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';

const config = {
  configurado: true, dominio: 'datos.test', https: false, registroAbierto: true,
  secreto: 'secreto-de-pruebas', cuotaBase: 1000,
};

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const servidor = crearServidor({ almacen, config: { ...config } });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return { base, almacen, cerrar: () => new Promise((r) => servidor.close(r)) };
}

async function alta(base, usuario = 'herme') {
  const r = await fetch(`${base}/alta`, formulario({ usuario, clave: 'contrasena-larga' }));
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

const tok = (almacen, usuario, scope = 'quemo:rw') =>
  almacen.guardarToken({ token: `tok-${usuario}-${scope}`, usuario, scope, app: 'quemo' })
    .then(() => `tok-${usuario}-${scope}`);

test('webfinger: el «+» entrega otro almacén y solo si existe', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const cookie = await alta(base);

  // sin crear nada: el almacén por defecto responde y «trabajo» no
  let wf = await (await fetch(`${base}/.well-known/webfinger?resource=acct:herme@datos.test`)).json();
  assert.match(wf.links.find((l) => l.rel === 'remoteStorage').href, /\/storage\/herme\/$/);

  // sin crearlo antes: el almacén se anuncia igual y la app puede pedir permiso
  const antes = await fetch(`${base}/.well-known/webfinger?resource=acct:herme%2Btrabajo@datos.test`);
  assert.equal(antes.status, 200, 'no hace falta crearlo desde el panel');
  const wfAntes = await antes.json();
  assert.match(wfAntes.links.find((l) => l.rel === 'remoteStorage').href, /\/storage\/herme\+trabajo\/$/);

  // se crea desde el panel
  const r = await fetch(`${base}/panel/espacio`, {
    ...formulario({ espacio: 'trabajo' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);

  wf = await (await fetch(`${base}/.well-known/webfinger?resource=acct:herme%2Btrabajo@datos.test`)).json();
  assert.match(wf.links.find((l) => l.rel === 'remoteStorage').href, /\/storage\/herme\+trabajo\/$/);
  assert.equal(wf.subject, `acct:herme+trabajo@${new URL(base).host}`);

  // y el panel los lista
  const panel = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  assert.deepEqual(panel.espacios.map((e) => e.espacio), ['', 'trabajo']);
  await cerrar();
});

test('almacenes: misma ruta, documentos distintos y tokens que no se cruzan', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const cookie = await alta(base);
  await almacen.crearEspacio('herme', 'trabajo');

  const tCasa = await tok(almacen, 'herme');
  const tTrabajo = await tok(almacen, 'herme+trabajo');

  const put = (dir, t, ruta, cuerpo) => fetch(`${base}/storage/${dir}/${ruta}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${t}` }, body: cuerpo,
  });

  assert.equal((await put('herme', tCasa, 'quemo/a.json', 'CASA')).status, 200);
  assert.equal((await put('herme+trabajo', tTrabajo, 'quemo/a.json', 'TRABAJO')).status, 200);

  const leer = async (dir, t) => (await fetch(`${base}/storage/${dir}/quemo/a.json`, {
    headers: { Authorization: `Bearer ${t}` },
  })).text();

  assert.equal(await leer('herme', tCasa), 'CASA');
  assert.equal(await leer('herme+trabajo', tTrabajo), 'TRABAJO');

  // el token de un almacén no sirve en el otro (ni con scope comodín)
  const cruzado = await fetch(`${base}/storage/herme/quemo/a.json`, { headers: { Authorization: `Bearer ${tTrabajo}` } });
  assert.equal(cruzado.status, 403);
  const comodin = await tok(almacen, 'herme+trabajo', '*:rw');
  const intento = await fetch(`${base}/storage/herme/quemo/a.json`, { headers: { Authorization: `Bearer ${comodin}` } });
  assert.equal(intento.status, 403, 'el comodín solo alcanza a su almacén');

  // el listado de cada almacén solo ve lo suyo
  const lista = await (await fetch(`${base}/storage/herme+trabajo/quemo/`, { headers: { Authorization: `Bearer ${tTrabajo}` } })).json();
  assert.deepEqual(Object.keys(lista.items), ['a.json']);

  // y el visor de cada almacén enseña solo lo suyo
  const api = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const quemo = api.carpetas.find((c) => c.carpeta === 'quemo');
  assert.ok(quemo, 'la carpeta quemo está');
  assert.ok(quemo.almacenes.some((a) => a.direccion.includes('herme+trabajo')), 'con su almacén');
  await cerrar();
});

test('almacenes: la cuota es de la cuenta y suma todos los almacenes', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await alta(base);
  await almacen.crearEspacio('herme', 'trabajo');
  const tCasa = await tok(almacen, 'herme', '*:rw');
  const tTrabajo = await tok(almacen, 'herme+trabajo', '*:rw');

  // 1000 B de cuota en total: 600 en casa, 300 en trabajo y no caben 200 más
  await fetch(`${base}/storage/herme/quemo/a.json`, { method: 'PUT', headers: { Authorization: `Bearer ${tCasa}` }, body: 'x'.repeat(600) });
  await fetch(`${base}/storage/herme+trabajo/quemo/b.json`, { method: 'PUT', headers: { Authorization: `Bearer ${tTrabajo}` }, body: 'x'.repeat(300) });

  const noCabe = await fetch(`${base}/storage/herme+trabajo/quemo/c.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${tTrabajo}` }, body: 'x'.repeat(200),
  });
  assert.equal(noCabe.status, 413);
  const aviso = await noCabe.json();
  assert.equal(aviso.usado, 900, 'cuenta lo de los dos almacenes');

  const cabe = await fetch(`${base}/storage/herme+trabajo/quemo/c.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${tTrabajo}` }, body: 'x'.repeat(50),
  });
  assert.equal(cabe.status, 200);
  await cerrar();
});

test('almacenes: borrar uno se lleva sus datos y sus tokens', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const cookie = await alta(base);
  await almacen.crearEspacio('herme', 'trabajo');
  const tTrabajo = await tok(almacen, 'herme+trabajo');

  await fetch(`${base}/storage/herme+trabajo/quemo/a.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${tTrabajo}` }, body: 'DENTRO',
  });
  assert.equal(await almacen.totalUsado('herme+trabajo'), 6);

  await fetch(`${base}/panel/espacio`, {
    ...formulario({ accion: 'borrar', espacio: 'trabajo' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, redirect: 'manual',
  });

  assert.equal(await almacen.totalUsado('herme+trabajo'), 0);
  assert.equal(await almacen.token(tTrabajo), null, 'el token de ese almacén se revoca');
  const leer = await fetch(`${base}/storage/herme+trabajo/quemo/a.json`, { headers: { Authorization: `Bearer ${tTrabajo}` } });
  assert.equal(leer.status, 401);
  assert.deepEqual(await almacen.espaciosDe('herme'), [], 'el almacén ya no está en la cuenta');
  await cerrar();
});

test('almacenes: nombre inválido no se crea y el suyo no se puede borrar', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const cookie = await alta(base);
  const cabeceras = { 'Content-Type': 'application/x-www-form-urlencoded', cookie };

  const malo = await fetch(`${base}/panel/espacio`, {
    ...formulario({ espacio: 'con espacio' }), headers: cabeceras, redirect: 'manual',
  });
  assert.equal(malo.headers.get('location'), '/panel/almacenes?aviso=nombre');
  assert.deepEqual(await almacen.espaciosDe('herme'), []);

  // intentar borrar el almacén por defecto no hace nada
  await fetch(`${base}/panel/espacio`, {
    ...formulario({ accion: 'borrar', espacio: '' }), headers: cabeceras, redirect: 'manual',
  });
  assert.ok(await almacen.usuario('herme'), 'la cuenta sigue viva');
  await cerrar();
});


test('webfinger: también responde en /webfinger (proxys que quitan el prefijo)', async () => {
  const { base, cerrar } = await arrancar();
  await alta(base);
  const normal = await fetch(`${base}/.well-known/webfinger?resource=acct:herme@datos.test`);
  assert.equal(normal.status, 200);
  const corto = await fetch(`${base}/webfinger?resource=acct:herme@datos.test`);
  assert.equal(corto.status, 200);
  assert.deepEqual(await corto.json(), await normal.json());
  await cerrar();
});


test('el almacén se crea al aprobar el permiso, no antes', async () => {
  const { base, almacen, cerrar } = await arrancar();
  const cookie = await alta(base);

  // la app pide permiso para un almacén que no existe
  const pantalla = await (await fetch(`${base}/oauth/herme+trabajo?scope=quemo:rw&client_id=quemo`)).text();
  assert.match(pantalla, /todavía no existe/, 'la pantalla avisa de que se va a crear');
  assert.deepEqual(await almacen.espaciosDe('herme'), [], 'nada creado todavía');

  // se aprueba: ahí nace el almacén
  const r = await fetch(`${base}/oauth/herme+trabajo`, {
    ...formulario({ clave: 'contrasena-larga', scope: 'quemo:rw', redirect: 'https://app.test/', app: 'quemo' , dispositivo: 'Prueba'}),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.deepEqual(await almacen.espaciosDe('herme'), ['trabajo'], 'creado al aprobar');

  // y el token funciona contra ese almacén
  const salida = new URL(r.headers.get('location'));
  const t = new URLSearchParams(salida.hash.slice(1)).get('access_token');
  const put = await fetch(`${base}/storage/herme+trabajo/quemo/a.json`, {
    method: 'PUT', headers: { Authorization: `Bearer ${t}` }, body: 'dentro',
  });
  assert.equal(put.status, 200);
  assert.equal(await almacen.totalUsado('herme+trabajo'), 6);
  await cerrar();
});
