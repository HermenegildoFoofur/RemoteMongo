/** El panel enseña la dirección para la app y nada de endpoints técnicos. */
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
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  await almacen.crearEspacio('herme', 'trabajo');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '/rm' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('panel: solo la dirección de la app, sin endpoints', async () => {
  const { base, cookie, cerrar } = await arrancar();
  const panel = await (await fetch(`${base}/panel`, { headers: { cookie } })).text();
  assert.doesNotMatch(panel, /endpoint/i, 'ni oculto ni citado');
  assert.doesNotMatch(panel, /Dirección técnica/);
  assert.ok(!panel.includes('Almacenes de tu cuenta'), 'los almacenes ya tienen su propia sección');

  const html = await (await fetch(`${base}/panel/almacenes`, { headers: { cookie } })).text();
  assert.match(html, /Almacenes de tu cuenta/);
  assert.match(html, /herme@datos\.test/);
  assert.match(html, /herme\+trabajo@datos\.test/, 'también el almacén extra creado');
  assert.match(html, /Crear almacén/);
  assert.doesNotMatch(html, /endpoint/i, 'ni oculto ni citado');
  assert.doesNotMatch(html, /Dirección técnica/);
  assert.match(html, /Ver datos/);
  assert.doesNotMatch(html, /Descargar copia/);

  const datos = await (await fetch(`${base}/api/panel`, { headers: { cookie } })).json();
  assert.equal(datos.espacios[0].endpoint, undefined, 'tampoco viaja en los datos del panel');
  await cerrar();
});
