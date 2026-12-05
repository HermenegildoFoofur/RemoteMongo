/** Borra una carpeta solo en un almacén y deja el resto intacto. */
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
  await almacen.crearEspacio('herme', 'andando');
  await almacen.escribir('herme', 'quemo/a.json', '{"x":1}', 'application/json');
  await almacen.escribir('herme', 'otra/b.json', '{"y":2}', 'application/json');
  await almacen.escribir('herme+andando', 'quemo/c.json', '{"z":3}', 'application/json');
  await almacen.escribir('herme+andando', 'otra/d.json', '{"w":4}', 'application/json');
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario: 'herme', clave: 'contrasena-larga' }), redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((x) => servidor.close(x)) };
}

test('carpeta: borrarla en un almacén no toca el otro ni el resto de carpetas', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();

  const r = await fetch(`${base}/panel/carpeta/borrar`, {
    ...formulario({ carpeta: 'quemo', espacio: 'andando' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);

  assert.equal(await almacen.leer('herme+andando', 'quemo/c.json'), null, 'fuera en andando');
  assert.ok(await almacen.leer('herme+andando', 'otra/d.json'), 'el resto de andando sigue');
  assert.ok(await almacen.leer('herme', 'quemo/a.json'), 'el almacén por defecto no se toca');
  assert.ok(await almacen.leer('herme', 'otra/b.json'));
  await cerrar();
});

test('carpeta: sin almacén se borra en todos', async () => {
  const { base, almacen, cookie, cerrar } = await arrancar();
  await fetch(`${base}/panel/carpeta/borrar`, {
    ...formulario({ carpeta: 'quemo' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(await almacen.leer('herme+andando', 'quemo/c.json'), null);
  assert.equal(await almacen.leer('herme', 'quemo/a.json'), null);
  assert.ok(await almacen.leer('herme', 'otra/b.json'));
  await cerrar();
});
