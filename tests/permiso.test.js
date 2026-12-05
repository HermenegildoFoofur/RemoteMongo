/** La página de permiso y todo lo anidado resuelven con la base de la instalación. */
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

async function arrancar(rutaBase = '') {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: {
      configurado: true, dominio: 'datos.test', https: false, registroAbierto: true,
      secreto: 'x', rutaBase,
    },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${servidor.address().port}`, cerrar: () => new Promise((r) => servidor.close(r)) };
}

/** Resuelve como el navegador: contra la base del documento. */
const conBase = (html, ruta) => {
  const baseHref = html.match(/<base href="([^"]*)"/)[1];
  return new URL(ruta, new URL(baseHref, 'https://host.test/')).pathname;
};

test('permiso: estilos y formulario con la instalación en una subruta', async () => {
  const { base, cerrar } = await arrancar('/remotemongo');
  const url = `${base}/remotemongo/oauth/herme?scope=quemo:rw&client_id=quemo`;
  const html = await (await fetch(url)).text();

  assert.match(html, /<base href="\/remotemongo\/">/);
  assert.match(html, /href="tailwind\.css(\?v=[^"]*)?"/);

  const accion = conBase(html, html.match(/action="([^"]+)"/)[1]);
  assert.equal(accion, '/remotemongo/oauth/herme');
  assert.equal(conBase(html, 'tailwind.css'), '/remotemongo/tailwind.css',
    'los estilos apuntan a la raíz de la instalación');

  const r = await fetch(`${base}${accion}`, {
    ...formulario({ clave: 'contrasena-larga', scope: 'quemo:rw', redirect: 'https://app.test/', app: 'quemo' , dispositivo: 'Prueba'}),
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  await cerrar();
});

test('permiso: instalación en la raíz del host', async () => {
  const { base, cerrar } = await arrancar('');
  const url = `${base}/oauth/herme?scope=quemo:rw&client_id=quemo`;
  const html = await (await fetch(url)).text();

  assert.match(html, /<base href="\/">/);
  assert.equal(conBase(html, html.match(/action="([^"]+)"/)[1]), '/oauth/herme');
  assert.equal(conBase(html, 'tailwind.css'), '/tailwind.css');
  await cerrar();
});
