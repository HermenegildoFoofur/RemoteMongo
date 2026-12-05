/** Passkeys: opciones, retos de un solo uso, permiso y almacén de credenciales. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { datosWebAuthn } from '../src/passkeys.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});
const enviarJson = (url, cuerpo, cookie = '') => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(cuerpo),
});

const config = {
  configurado: true, dominio: 'datos.test', https: true, registroAbierto: true, secreto: 'x', rutaBase: '/rm',
};

async function arrancar() {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  const servidor = crearServidor({ almacen, config: { ...config } });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/rm`;
  const entrada = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (entrada.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((r) => servidor.close(r)) };
}

test('passkeys: el dominio da rpID y origen', () => {
  const d = datosWebAuthn({ dominio: 'datos.test', https: true });
  assert.equal(d.rpID, 'datos.test');
  assert.equal(d.origen, 'https://datos.test');
  assert.equal(datosWebAuthn({ dominio: 'https://otro.test:8443/x', https: true }).rpID, 'otro.test');
});

test('passkeys: entrar sin contraseña ofrece opciones y reto', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/entrar/passkeys/opciones`);
  assert.equal(r.status, 200);
  const opciones = await r.json();
  assert.ok(opciones.challenge);
  assert.equal(opciones.rpId, new URL(base).hostname, 'el dominio sale de la petición');
  assert.deepEqual(opciones.allowCredentials, []);
  assert.match(r.headers.get('set-cookie'), /rm_reto=/);
  await cerrar();
});

test('passkeys: una respuesta inventada no entra', async () => {
  const { base, cerrar, almacen } = await arrancar();
  const opciones = await (await fetch(`${base}/entrar/passkeys/opciones`)).text();
  const cookie = 'rm_reto=' + opciones.length; // reto inexistente
  const r = await enviarJson(`${base}/entrar/passkeys`, { respuesta: { id: 'inventada' } }, cookie);
  assert.ok([400, 401].includes(r.status));
  assert.equal((await almacen.credencialesDe('herme')).length, 0);
  await cerrar();
});

test('passkeys: registrar necesita sesión y un reto vivo', async () => {
  const { base, cookie, cerrar } = await arrancar();

  // sin sesión no hay opciones
  assert.equal((await fetch(`${base}/panel/passkeys/opciones`)).status, 401);

  // con sesión, llegan opciones con el usuario y el reto
  const r = await fetch(`${base}/panel/passkeys/opciones`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const opciones = await r.json();
  assert.ok(opciones.challenge);
  assert.ok(opciones.user.id, 'el usuario va como identificador');
  assert.deepEqual(opciones.excludeCredentials, []);
  const reto = (r.headers.get('set-cookie') || '').split(';')[0];
  assert.match(reto, /^rm_reto=/);

  // con reto pero sin attestation válida, se rechaza
  const malo = await enviarJson(`${base}/panel/passkeys`, { respuesta: { id: 'x', response: {} } }, `${cookie}; ${reto}`);
  assert.equal(malo.status, 400);

  // y el reto ya está gastado: repetirlo tampoco
  const repetido = await enviarJson(`${base}/panel/passkeys`, { respuesta: { id: 'x', response: {} } }, `${cookie}; ${reto}`);
  assert.equal(repetido.status, 400);
  await cerrar();
});

test('passkeys: la página vive en el panel y pide sesión', async () => {
  const { base, cookie, cerrar } = await arrancar();
  assert.equal((await fetch(`${base}/panel/passkeys`, { redirect: 'manual' })).status, 302);

  const r = await fetch(`${base}/panel/passkeys`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Añadir passkey/);
  assert.match(html, /Todavía no hay ninguna/);
  await cerrar();
});

test('passkeys: la credencial se guarda, se usa y se borra', async () => {
  const { almacen, cerrar } = await arrancar();
  await almacen.guardarCredencial({
    id: 'cred-1', usuario: 'herme', clavePublica: 'AAAA', contador: 0, transportes: ['internal'], nombre: 'Móvil',
  });
  const suyas = await almacen.credencialesDe('herme');
  assert.equal(suyas.length, 1);
  assert.equal(suyas[0].nombre, 'Móvil');

  assert.equal((await almacen.credencialPorId('cred-1')).clavePublica, 'AAAA');
  await almacen.actualizarContador('cred-1', 7);
  assert.equal((await almacen.credencialPorId('cred-1')).contador, 7);

  // no se puede borrar la de otra cuenta
  assert.equal(await almacen.borrarCredencial('otra', 'cred-1'), false);
  assert.equal(await almacen.borrarCredencial('herme', 'cred-1'), true);
  assert.equal((await almacen.credencialesDe('herme')).length, 0);
  await cerrar();
});
