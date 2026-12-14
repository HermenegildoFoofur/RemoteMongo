/** Detrás de un proxy con TLS: qué protocolo se anuncia y cuándo la cookie es segura. */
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

async function arrancar({ https = false } = {}) {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return { base, cerrar: () => new Promise((r) => servidor.close(r)) };
}

const entra = (base, cabeceras = {}) => fetch(`${base}/entrar`, {
  ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }),
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...cabeceras },
});

test('proxy: con X-Forwarded-Proto https la cookie es segura aunque dentro sea http', async () => {
  const { base, cerrar } = await arrancar({ https: false });
  const r = await entra(base, { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'mi.dominio' });
  const galleta = r.headers.get('set-cookie') || '';
  assert.match(galleta, /Secure/, 'la cookie viaja marcada como segura');
  await cerrar();
});

test('proxy: sin la cabecera y sin https declarado, la cookie no lleva Secure', async () => {
  const { base, cerrar } = await arrancar({ https: false });
  const r = await entra(base);
  assert.doesNotMatch(r.headers.get('set-cookie') || '', /Secure/);
  await cerrar();
});

test('proxy: si el proxy dice http, manda el proxy aunque la instalación sea https', async () => {
  const { base, cerrar } = await arrancar({ https: true });
  const r = await entra(base, { 'x-forwarded-proto': 'http' });
  assert.doesNotMatch(r.headers.get('set-cookie') || '', /Secure/,
    'en local por http la cookie segura no llegaría');
  await cerrar();
});

test('proxy: las passkeys toman el dominio y el origen de la petición', async () => {
  const { base, cerrar } = await arrancar({ https: false });
  const r = await fetch(`${base}/alta/passkey/opciones`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'remotemongo.midominio.net',
    },
    body: JSON.stringify({ usuario: 'nueva' }),
  });
  assert.equal(r.status, 200);
  const o = await r.json();
  assert.equal(o.rp.id, 'remotemongo.midominio.net', 'el rpID es el dominio público');
  assert.match(o.user.name, /@remotemongo\.midominio\.net$/);
  await cerrar();
});
