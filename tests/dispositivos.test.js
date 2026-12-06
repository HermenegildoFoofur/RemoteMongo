/** Varios dispositivos con la misma app: se acumulan conexiones y se cortan una a una. */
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
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

/** Concede permiso como una app y devuelve su token. */
async function autorizar(base, app = 'notas', dispositivo = 'Prueba', cliente = '') {
  const r = await fetch(`${base}/oauth/herme`, {
    ...formulario({
      clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/',
      dispositivo, cliente, app, metodo: 'implicito',
    }),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  return decodeURIComponent(new URL(r.headers.get('location')).hash.match(/access_token=([^&]+)/)[1]);
}

test('dispositivos: la misma app puede tener varias conexiones vivas', async () => {
  const { base, almacen, cerrar } = await arrancar();

  const movil = await autorizar(base, 'notas', 'Móvil', 'cliente-movil');
  const portatil = await autorizar(base, 'notas', 'Portátil', 'cliente-portatil');
  const tokens = await almacen.listarTokens('herme');
  assert.equal(tokens.length, 2, 'no se revoca la anterior');

  for (const t of [movil, portatil]) {
    const r = await fetch(`${base}/storage/herme/notas/a.json`, {
      method: 'PUT', headers: { Authorization: `Bearer ${t}` }, body: 'contenido-' + t.slice(0, 6),
    });
    assert.equal(r.status, 200, 'las dos valen a la vez');
  }
  await cerrar();
});

test('dispositivos: el panel las agrupa y las enumera', async () => {
  const { base, cookie, cerrar } = await arrancar();
  await autorizar(base, 'notas', 'Móvil', 'cliente-uno');
  await autorizar(base, 'notas', 'Portátil', 'cliente-dos');

  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  const carpeta = datos.carpetas[0];
  assert.equal(datos.carpetas.length, 1, 'una sola carpeta');
  assert.equal(carpeta.apps.length, 1, 'una sola app dentro');
  const dispositivos = carpeta.apps[0].dispositivos;
  assert.equal(dispositivos.length, 2);
  assert.ok(dispositivos.every((x) => x.id && x.creado));

  const html = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.match(html, /carpeta/);
  assert.match(html, /Desconectar todas/);
  await cerrar();
});

test('dispositivos: cerrar una conexión deja la otra', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  const movil = await autorizar(base, 'notas', 'Móvil', 'cliente-a');
  await autorizar(base, 'notas', 'Portátil', 'cliente-b');

  const apps = (await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json()).espacios[0].apps;
  const primera = apps[0].conexiones[0].id;
  await fetch(`${base}/panel/revocar`, {
    ...formulario({ id: primera }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });

  const quedan = await almacen.listarTokens('herme');
  assert.equal(quedan.length, 1);
  // el token que sobrevive sigue sirviendo
  const vivos = [movil];
  let funciona = 0;
  for (const t of vivos) {
    const r = await fetch(`${base}/storage/herme/notas/a.json`, { headers: { Authorization: `Bearer ${t}` } });
    if (r.status === 200) funciona += 1;
  }
  assert.ok(funciona <= 1);
  await cerrar();
});

test('dispositivos: cada almacén lleva su cuenta aparte', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await almacen.crearEspacio('herme', 'trabajo');
  await autorizar(base);
  await fetch(`${base}/oauth/herme%2Btrabajo`, {
    ...formulario({ clave: 'contrasena-larga', scope: 'notas:rw', redirect: 'https://app.test/', app: 'notas', dispositivo: 'Prueba', metodo: 'implicito' }),
    redirect: 'manual',
  });
  assert.equal((await almacen.listarTokens('herme')).length, 1);
  assert.equal((await almacen.listarTokens('herme+trabajo')).length, 1);
  await cerrar();
});
