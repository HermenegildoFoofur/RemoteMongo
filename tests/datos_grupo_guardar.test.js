/** Guardar (y sustituir) un documento de un grupo o app conserva el grupo en la redirección. */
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
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearGrupo({ nombre: 'familia', creador: 'herme' });
  await almacen.crearAlmacenGrupo('familia', 'config', 'herme');
  await almacen.escribir('familia+config', 'playgamic-config/bgg.json', '{"v":1}', 'application/json');
  await almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  await almacen.crearAlmacenGrupo('recetas', 'config', 'herme');
  await almacen.escribir('recetas+config', 'playgamic-config/bgg.json', '{"v":1}', 'application/json');
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(`${base}/entrar`, formulario({ usuario: 'herme', clave: 'contrasena-larga' }));
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { base, almacen, cookie, cerrar: () => new Promise((x) => srv.close(x)) };
}

const paramsDe = (r) => new URL(r.headers.get('location') || 'http://x', 'http://x').searchParams;

test('guardar en documento de grupo: la redirección mantiene grupo, espacio y ruta', async () => {
  const a = await arrancar();
  const ver = await fetch(`${a.base}/panel/datos/ver?ruta=playgamic-config%2Fbgg.json&espacio=config&grupo=familia`,
    { headers: { cookie: a.cookie } });
  const html = await ver.text();
  assert.match(html, /name="grupo" value="familia"/, 'el formulario lleva el grupo escondido');

  const r = await fetch(`${a.base}/panel/datos/guardar`, {
    ...formulario({ espacio: 'config', grupo: 'familia', ruta: 'playgamic-config/bgg.json', texto: '{"v":2}' }),
    headers: { ...formulario({}).headers, cookie: a.cookie },
  });
  assert.equal(r.status, 302);
  const q = paramsDe(r);
  assert.equal(q.get('grupo'), 'familia');
  assert.equal(q.get('espacio'), 'config');
  assert.equal(q.get('ruta'), 'playgamic-config/bgg.json');

  const seguir = await fetch(`${a.base}${r.headers.get('location')}`, { headers: { cookie: a.cookie } });
  assert.equal(seguir.status, 200);
  const seguido = await seguir.text();
  assert.match(seguido, /&quot;v&quot;: 2|\{"v": 2\}/);
  assert.match(seguido, /Grupo|familia/);
  assert.equal((await a.almacen.leer('familia+config', 'playgamic-config/bgg.json')).cuerpo.toString(), '{"v":2}');
  assert.equal(await a.almacen.leer('herme+config', 'playgamic-config/bgg.json'), null, 'no se escribe en la cuenta propia');

  /* JSON roto: vuelve al documento con grupo y error */
  const mal = await fetch(`${a.base}/panel/datos/guardar`, {
    ...formulario({ espacio: 'config', grupo: 'familia', ruta: 'playgamic-config/bgg.json', texto: '{roto' }),
    headers: { ...formulario({}).headers, cookie: a.cookie },
  });
  const qm = paramsDe(mal);
  assert.equal(qm.get('grupo'), 'familia');
  assert.equal(qm.get('error'), 'json');
  await a.cerrar();
});

test('guardar y sustituir en documento de app: conserva grupo=app y actualiza su almacén', async () => {
  const a = await arrancar();
  const r = await fetch(`${a.base}/panel/datos/guardar`, {
    ...formulario({ espacio: 'config', grupo: 'recetas', ruta: 'playgamic-config/bgg.json', texto: '{"v":3}' }),
    headers: { ...formulario({}).headers, cookie: a.cookie },
  });
  const q = paramsDe(r);
  assert.equal(q.get('grupo'), 'recetas');
  assert.equal(q.get('espacio'), 'config');
  assert.equal((await a.almacen.leer('recetas+config', 'playgamic-config/bgg.json')).cuerpo.toString(), '{"v":3}');
  const html = await (await fetch(`${a.base}${r.headers.get('location')}`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /aria-label="Menú de la app"/, 'el visor mantiene el menú de la app');

  const sust = await fetch(`${a.base}/panel/datos/sustituir?espacio=config&grupo=recetas&ruta=playgamic-config%2Fbgg.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: a.cookie },
    body: '{"v":4}',
    redirect: 'manual',
  });
  assert.equal(sust.status, 302);
  const qs = paramsDe(sust);
  assert.equal(qs.get('grupo'), 'recetas');
  assert.equal((await a.almacen.leer('recetas+config', 'playgamic-config/bgg.json')).cuerpo.toString(), '{"v":4}');
  assert.equal(await a.almacen.leer('herme', 'playgamic-config/bgg.json'), null);

  const ver = await (await fetch(`${a.base}/panel/datos/ver?espacio=config&grupo=recetas&ruta=playgamic-config%2Fbgg.json`,
    { headers: { cookie: a.cookie } })).text();
  assert.match(ver, /&grupo=' \+ encodeURIComponent\("recetas"\)/, 'el script de sustituir manda el grupo');
  await a.cerrar();
});
