/** Recuperación de contraseña por enlace de un solo uso. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave, claveCorrecta } from '../src/cuentas.js';

const config = {
  configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x',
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

async function cuenta(base, almacen, usuario = 'herme', clave = 'contrasena-larga') {
  await fetch(`${base}/alta`, formulario({ usuario, clave }));
  const sal = crearSal();
  await almacen.crearUsuario({ usuario, hash: hashClave(clave, sal), sal, rol: 'usuario' });
}

test('recuperación: el enlace cambia la contraseña y no sirve dos veces', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await cuenta(base, almacen, 'jefa');
  // se borra la cuenta anterior para que quede la de la prueba
  await fetch(`${base}/alta`, formulario({ usuario: 'herme', clave: 'vieja-contraseña' }));

  const token = 'enlace-de-prueba';
  await almacen.guardarRecuperacion({ token, usuario: 'herme', caduca: new Date(Date.now() + 60000) });

  // el formulario se sirve con el código
  const pantalla = await fetch(`${base}/recuperar?t=${token}`);
  assert.equal(pantalla.status, 200);
  assert.match(await pantalla.text(), /Nueva contraseña/);

  // contraseñas que no coinciden
  const malo = await fetch(`${base}/recuperar`, formulario({ t: token, clave: 'nueva-larga', clave2: 'otra-cosa' }));
  assert.equal(malo.status, 400);

  // y la buena
  const bien = await fetch(`${base}/recuperar`, {
    ...formulario({ t: token, clave: 'nueva-larga', clave2: 'nueva-larga' }), redirect: 'manual',
  });
  assert.equal(bien.status, 302);
  assert.match(bien.headers.get('location'), /entrar\?aviso=/);

  const cuentaAhora = await almacen.usuario('herme');
  assert.equal(claveCorrecta('nueva-larga', cuentaAhora), true, 'la contraseña nueva entra');
  assert.equal(claveCorrecta('vieja-contraseña', cuentaAhora), false, 'la vieja ya no');

  // el mismo enlace ya no vale
  const repetido = await fetch(`${base}/recuperar`, formulario({ t: token, clave: 'otra-larga', clave2: 'otra-larga' }));
  assert.equal(repetido.status, 400);
  await cerrar();
});

test('recuperación: un enlace caducado no cambia nada', async () => {
  const { base, almacen, cerrar } = await arrancar();
  await fetch(`${base}/alta`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));

  await almacen.guardarRecuperacion({
    token: 'caducado', usuario: 'herme', caduca: new Date(Date.now() - 1000),
  });

  const r = await fetch(`${base}/recuperar`, formulario({ t: 'caducado', clave: 'nueva-larga', clave2: 'nueva-larga' }));
  assert.equal(r.status, 400);
  assert.match(await r.text(), /caducado/i);
  assert.equal(claveCorrecta('contrasena-larga', await almacen.usuario('herme')), true);
  await cerrar();
});

test('recuperación: sin código no hay formulario', async () => {
  const { base, cerrar } = await arrancar();
  const r = await fetch(`${base}/recuperar`);
  assert.equal(r.status, 400);
  await cerrar();
});
