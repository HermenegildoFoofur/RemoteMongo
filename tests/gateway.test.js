/** Gateway por app: OpenAPI interno, variables de entorno y proxy público /app/<app>/… */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { normalizarGateway, gatewayVacio, sustituirVariables, ErrorGateway } from '../src/gateway.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
  redirect: 'manual',
});

async function arrancar() {
  /* Destino de pruebas: devuelve lo que recibe. */
  const destino = http.createServer(async (req, res) => {
    const trozos = [];
    for await (const t of req) trozos.push(t);
    const cuerpo = Buffer.concat(trozos).toString('utf8');
    if (req.url.startsWith('/status/404')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('no está');
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body: cuerpo }));
  });
  await new Promise((r) => destino.listen(0, '127.0.0.1', r));
  const puertoDestino = destino.address().port;

  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  for (const [nombre, rol] of [['herme', 'admin'], ['ana', 'usuario']]) {
    await almacen.crearUsuario({ usuario: nombre, hash: hashClave('contrasena-larga', sal), sal, rol });
  }
  await almacen.crearApp({ nombre: 'recetas', creador: 'herme' });
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: false, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const entrar = async (usuario) => {
    const r = await fetch(`${base}/entrar`, formulario({ usuario, clave: 'contrasena-larga' }));
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  return {
    base, almacen, puertoDestino, cookie: await entrar('herme'), cookieAna: await entrar('ana'),
    post: (ruta, cookie, campos) => fetch(`${base}${ruta}`, {
      ...formulario(campos), headers: { ...formulario(campos).headers, cookie },
    }),
    cerrar: async () => {
      await new Promise((x) => srv.close(x));
      await new Promise((x) => destino.close(x));
    },
  };
}

test('gateway: interfaz html, variables de entorno y endpoints en el OpenAPI interno', async () => {
  const a = await arrancar();
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookie } })).text();
  for (const texto of ['Gateway de la app', 'Variables de entorno', 'Endpoints del proxy', 'Archivo OpenAPI',
    'panel/misapps/gateway/variable', 'panel/misapps/gateway/endpoint', 'panel/misapps/gateway/openapi']) {
    assert.ok(html.includes(texto), `falta «${texto}» en la página del gateway`);
  }
  assert.match(html, /\/app\/recetas/);
  assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,320}Gateway/);

  const r = await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', accion: 'guardar', nombre: 'SECRETO', valor: 's3cr3t' });
  assert.match(r.headers.get('location') || '', /\/panel\/misapps\/recetas\/gateway\?aviso=variable/);
  assert.equal((await a.almacen.gatewayDe('recetas'))['x-env'].SECRETO, 's3cr3t');

  const malVar = await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', accion: 'guardar', nombre: 'mal nombre', valor: 'x' });
  assert.match(malVar.headers.get('location') || '', /aviso=variable_nombre/);

  const destino = `http://127.0.0.1:${a.puertoDestino}`;
  const rEnd = await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/eco', metodo: 'get', destino: `${destino}/echo?clave={{SECRETO}}`,
    cabeceras: 'X-Clave: ${SECRETO}\nAuthorization: Bearer {{SECRETO}}',
  });
  assert.match(rEnd.headers.get('location') || '', /aviso=endpoint/);
  const rPost = await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/enviar', metodo: 'post', destino: `${destino}/recibir`, cabeceras: '',
  });
  assert.match(rPost.headers.get('location') || '', /aviso=endpoint/);
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/no-encontrado', metodo: 'get', destino: `${destino}/status/404`,
  });

  const gw = await a.almacen.gatewayDe('recetas');
  assert.equal(gw.openapi, '3.0.3');
  assert.equal(gw.paths['/eco'].get['x-upstream-url'], `${destino}/echo?clave={{SECRETO}}`);
  assert.equal(gw.paths['/eco'].get['x-headers']['X-Clave'], '${SECRETO}');
  assert.equal(gw.paths['/enviar'].post['x-upstream-url'], `${destino}/recibir`);

  /* la página vuelve a pintar los endpoints y variables guardados */
  const html2 = await (await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookie } })).text();
  assert.match(html2, /\/app\/recetas\/eco/);
  assert.match(html2, /\{\{SECRETO\}\}/);
  assert.match(html2, /value="s3cr3t"/);

  /* solo el dueño configura: ana no tiene acceso a la app, y aunque lea un almacén tampoco entra */
  const noDuenio = await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookieAna }, redirect: 'manual' });
  assert.equal(noDuenio.status, 302);
  await a.almacen.darLectura('recetas', '', 'ana', true);
  const lectora = await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookieAna }, redirect: 'manual' });
  assert.equal(lectora.status, 302);
  assert.match(lectora.headers.get('location') || '', /\/panel\/misapps\/recetas\?aviso=permiso/);
  const intento = await a.post('/panel/misapps/gateway/variable', a.cookieAna, { app: 'recetas', nombre: 'X', valor: '1' });
  assert.match(intento.headers.get('location') || '', /\/panel\/misapps\?aviso=permiso/);
  await a.cerrar();
});

test('gateway: el endpoint público /app/<app>/<ruta> hace de proxy con query, cuerpo, método y cabeceras', async () => {
  const a = await arrancar();
  const destino = `http://127.0.0.1:${a.puertoDestino}`;
  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', nombre: 'SECRETO', valor: 's3cr3t' });
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/eco', metodo: 'get',
    destino: `${destino}/echo?clave={{SECRETO}}`, cabeceras: 'X-Clave: ${SECRETO}',
  });
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/enviar', metodo: 'post', destino: `${destino}/recibir`,
  });
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/no-encontrado', metodo: 'get', destino: `${destino}/status/404`,
  });

  const indice = await fetch(`${a.base}/app/recetas`);
  assert.equal(indice.status, 200);
  const info = await indice.json();
  assert.equal(info.app, 'recetas');
  assert.equal(info.gateway, '/app/recetas');
  assert.deepEqual(info.endpoints.map((e) => e.ruta).sort(), ['/eco', '/enviar', '/no-encontrado']);

  const eco = await fetch(`${a.base}/app/recetas/eco?q=hola&x=1`, { headers: { Accept: 'application/json' } });
  assert.equal(eco.status, 200);
  const datos = await eco.json();
  assert.equal(datos.method, 'GET');
  assert.equal(datos.url, '/echo?clave=s3cr3t&q=hola&x=1', 'query reenviada y variables sustituidas');
  assert.equal(datos.headers['x-clave'], 's3cr3t');
  assert.match(eco.headers.get('access-control-allow-origin') || '', /\*/);

  const post = await fetch(`${a.base}/app/recetas/enviar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}',
  });
  assert.equal(post.status, 200);
  const ecoPost = await post.json();
  assert.equal(ecoPost.method, 'POST');
  assert.equal(ecoPost.body, '{"a":1}');
  assert.equal(ecoPost.headers['content-type'], 'application/json');

  const noEnc = await fetch(`${a.base}/app/recetas/no-encontrado`);
  assert.equal(noEnc.status, 404, 'el estado del destino pasa tal cual');
  assert.equal(await noEnc.text(), 'no está');

  const malMetodo = await fetch(`${a.base}/app/recetas/eco`, { method: 'POST', body: 'x' });
  assert.equal(malMetodo.status, 405);
  assert.match(malMetodo.headers.get('allow') || '', /GET/);
  const noExiste = await fetch(`${a.base}/app/recetas/no-configurado`);
  assert.equal(noExiste.status, 404);
  const appNo = await fetch(`${a.base}/app/no-existe/eco`);
  assert.equal(appNo.status, 404);
  const preflight = await fetch(`${a.base}/app/recetas/eco`, { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);

  /* variable que falta: error claro de configuración */
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'guardar', ruta: '/sin-var', metodo: 'get',
    destino: `${destino}/echo?k={{NO_DEFINIDA}}`,
  });
  const falta = await fetch(`${a.base}/app/recetas/sin-var`);
  assert.equal(falta.status, 500);
  assert.match((await falta.json()).error, /Falta la variable de entorno: NO_DEFINIDA/);
  await a.cerrar();
});

test('gateway: borrar endpoints/variables y editar el OpenAPI a mano', async () => {
  const a = await arrancar();
  const destino = `http://127.0.0.1:${a.puertoDestino}`;
  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', nombre: 'V1', valor: 'uno' });
  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', accion: 'borrar', nombre: 'V1' });
  assert.equal((await a.almacen.gatewayDe('recetas'))['x-env'].V1, undefined);

  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', ruta: '/a', metodo: 'get', destino: `${destino}/a`,
  });
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', accion: 'borrar', ruta: '/a', metodo: 'get',
  });
  assert.equal((await a.almacen.gatewayDe('recetas')).paths['/a'], undefined);

  /* OpenAPI crudo: guarda endpoints y variables y el proxy los respeta */
  const doc = gatewayVacio('recetas');
  doc['x-env'] = { CLAVE: 'abc' };
  doc.paths['/crudo'] = { get: { 'x-upstream-url': `${destino}/crudo?k={{CLAVE}}`, 'x-headers': { 'X-A': 'b' } } };
  const r = await a.post('/panel/misapps/gateway/openapi', a.cookie, { app: 'recetas', texto: JSON.stringify(doc) });
  assert.match(r.headers.get('location') || '', /aviso=openapi_guardado/);
  const resp = await (await fetch(`${a.base}/app/recetas/crudo`)).json();
  assert.equal(resp.url, '/crudo?k=abc');
  assert.equal(resp.headers['x-a'], 'b');

  const malJson = await a.post('/panel/misapps/gateway/openapi', a.cookie, { app: 'recetas', texto: '{roto' });
  assert.match(malJson.headers.get('location') || '', /aviso=json/);
  const malForma = await a.post('/panel/misapps/gateway/openapi', a.cookie, {
    app: 'recetas', texto: JSON.stringify({ openapi: '3.0.3', paths: { '/x': 'no-es-objeto' } }),
  });
  assert.match(malForma.headers.get('location') || '', /aviso=openapi/);
  await a.cerrar();
});

test('gateway: validaciones de configuración (variables, URL destino, rutas y cabeceras)', async () => {
  const a = await arrancar();
  const sinDestino = await a.post('/panel/misapps/gateway/endpoint', a.cookie, { app: 'recetas', ruta: '/x', metodo: 'get', destino: '' });
  assert.match(sinDestino.headers.get('location') || '', /aviso=destino/);
  const rutaMala = await a.post('/panel/misapps/gateway/endpoint', a.cookie, { app: 'recetas', ruta: 'no barra', metodo: 'get', destino: 'http://x.test/' });
  assert.match(rutaMala.headers.get('location') || '', /aviso=ruta/);
  const metodoMalo = await a.post('/panel/misapps/gateway/endpoint', a.cookie, { app: 'recetas', ruta: '/x', metodo: 'options', destino: 'http://x.test/' });
  assert.match(metodoMalo.headers.get('location') || '', /aviso=metodo/);
  const cabeceraMala = await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', ruta: '/x', metodo: 'get', destino: 'http://x.test/', cabeceras: 'sin dos puntos',
  });
  assert.match(cabeceraMala.headers.get('location') || '', /aviso=cabecera/);

  assert.throws(() => normalizarGateway({ paths: { '/x': { get: { 'x-upstream-url': 'http://x.test' } } }, 'x-env': { 'mal nombre': '1' } }), ErrorGateway);
  assert.equal(sustituirVariables('{{A}}-${B}', { A: '1', B: '2' }), '1-2');
  assert.throws(() => sustituirVariables('{{FALTA}}', {}), /FALTA/);
  await a.cerrar();
});

const postMulti = (base, cookie, ruta, pares) => fetch(`${base}${ruta}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie },
  body: new URLSearchParams(pares),
  redirect: 'manual',
});

test('gateway: cada endpoint tiene ACL (abierto a cualquiera o solo usuarios autorizados)', async () => {
  const a = await arrancar();
  const destino = `http://127.0.0.1:${a.puertoDestino}`;
  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', nombre: 'S', valor: '1' });
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', ruta: '/abierto', metodo: 'get', destino: `${destino}/abierto`,
  });
  const r = await postMulti(a.base, a.cookie, '/panel/misapps/gateway/endpoint', [
    ['app', 'recetas'], ['accion', 'guardar'], ['ruta', '/privado'], ['metodo', 'get'],
    ['destino', `${destino}/privado?k={{S}}`], ['acceso', 'usuarios'], ['usuarios', 'herme'],
  ]);
  assert.match(r.headers.get('location') || '', /aviso=endpoint/);
  const gw = await a.almacen.gatewayDe('recetas');
  assert.equal(gw.paths['/privado'].get['x-acceso'], 'usuarios');
  assert.deepEqual(gw.paths['/privado'].get['x-usuarios'], ['herme']);
  assert.equal(gw.paths['/abierto'].get['x-acceso'], 'todos');

  /* sin sesión: 401 en el cerrado, 200 en el abierto */
  const anonPrivado = await fetch(`${a.base}/app/recetas/privado`);
  assert.equal(anonPrivado.status, 401);
  assert.equal((await anonPrivado.json()).codigo, 'acl');
  assert.equal((await fetch(`${a.base}/app/recetas/abierto`)).status, 200);

  /* ana con sesión pero no autorizada: 403; herme autorizado: 200 */
  const deAna = await fetch(`${a.base}/app/recetas/privado`, { headers: { cookie: a.cookieAna } });
  assert.equal(deAna.status, 403);
  assert.equal((await deAna.json()).codigo, 'acl');
  const deHerme = await fetch(`${a.base}/app/recetas/privado`, { headers: { cookie: a.cookie } });
  assert.equal(deHerme.status, 200);
  assert.equal((await deHerme.json()).url, '/privado?k=1');

  /* el índice público solo enseña los endpoints a los que puede entrar quien pregunta */
  const indiceAnon = await (await fetch(`${a.base}/app/recetas`)).json();
  assert.deepEqual(indiceAnon.endpoints.map((e) => e.ruta), ['/abierto']);
  const indiceAna = await (await fetch(`${a.base}/app/recetas`, { headers: { cookie: a.cookieAna } })).json();
  assert.deepEqual(indiceAna.endpoints.map((e) => e.ruta), ['/abierto']);
  const indiceHerme = await (await fetch(`${a.base}/app/recetas`, { headers: { cookie: a.cookie } })).json();
  assert.deepEqual(indiceHerme.endpoints.map((e) => e.ruta).sort(), ['/abierto', '/privado']);

  /* la página del gateway enseña el ACL y las casillas de usuarios */
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /name="acceso"/);
  assert.match(html, /Solo usuarios autorizados/);
  assert.match(html, /name="usuarios" value="herme"/);
  assert.match(html, /solo usuarios \(herme\)/);
  assert.match(html, /Abierto a cualquiera/);

  /* actualizar el destino sin tocar el acceso conserva el ACL */
  await a.post('/panel/misapps/gateway/endpoint', a.cookie, {
    app: 'recetas', ruta: '/privado', metodo: 'get', destino: `${destino}/privado2`,
  });
  const gw2 = await a.almacen.gatewayDe('recetas');
  assert.equal(gw2.paths['/privado'].get['x-acceso'], 'usuarios');
  assert.deepEqual(gw2.paths['/privado'].get['x-usuarios'], ['herme']);

  /* validaciones del ACL */
  const sinUsuarios = await postMulti(a.base, a.cookie, '/panel/misapps/gateway/endpoint', [
    ['app', 'recetas'], ['accion', 'guardar'], ['ruta', '/otro'], ['metodo', 'get'],
    ['destino', `${destino}/x`], ['acceso', 'usuarios'],
  ]);
  assert.match(sinUsuarios.headers.get('location') || '', /aviso=usuarios/);
  const usuarioMalo = await postMulti(a.base, a.cookie, '/panel/misapps/gateway/endpoint', [
    ['app', 'recetas'], ['accion', 'guardar'], ['ruta', '/otro'], ['metodo', 'get'],
    ['destino', `${destino}/x`], ['acceso', 'usuarios'], ['usuarios', 'noexiste'],
  ]);
  assert.match(usuarioMalo.headers.get('location') || '', /aviso=usuario/);

  /* el OpenAPI a mano también admite x-acceso / x-usuarios */
  const doc = gatewayVacio('recetas');
  doc.paths['/solo-ana'] = {
    get: { 'x-upstream-url': `${destino}/solo-ana`, 'x-acceso': 'usuarios', 'x-usuarios': ['ana'] },
  };
  const rOpen = await a.post('/panel/misapps/gateway/openapi', a.cookie, { app: 'recetas', texto: JSON.stringify(doc) });
  assert.match(rOpen.headers.get('location') || '', /aviso=openapi_guardado/);
  assert.equal((await fetch(`${a.base}/app/recetas/solo-ana`)).status, 401);
  assert.equal((await fetch(`${a.base}/app/recetas/solo-ana`, { headers: { cookie: a.cookie } })).status, 403);
  assert.equal((await fetch(`${a.base}/app/recetas/solo-ana`, { headers: { cookie: a.cookieAna } })).status, 200);
  await a.cerrar();
});

test('gateway: acceso solo para usuarios autenticados (sesión del sitio o token Bearer)', async () => {
  const a = await arrancar();
  const destino = `http://127.0.0.1:${a.puertoDestino}`;
  const r = await postMulti(a.base, a.cookie, '/panel/misapps/gateway/endpoint', [
    ['app', 'recetas'], ['accion', 'guardar'], ['ruta', '/auth'], ['metodo', 'get'],
    ['destino', `${destino}/auth`], ['acceso', 'autenticados'],
  ]);
  assert.match(r.headers.get('location') || '', /aviso=endpoint/);
  const gw = await a.almacen.gatewayDe('recetas');
  assert.equal(gw.paths['/auth'].get['x-acceso'], 'autenticados');

  /* sin sesión ni token: 401 */
  const anon = await fetch(`${a.base}/app/recetas/auth`);
  assert.equal(anon.status, 401);
  assert.match((await anon.json()).error, /usuarios autenticados/);

  /* con sesión de cualquier cuenta: 200 */
  assert.equal((await fetch(`${a.base}/app/recetas/auth`, { headers: { cookie: a.cookieAna } })).status, 200);

  /* con un token Bearer de remoteStorage de una cuenta: 200 */
  await a.almacen.guardarToken({ token: 'tok-ana', usuario: 'ana', scope: 'notas:r', app: 'prueba' });
  const conToken = await fetch(`${a.base}/app/recetas/auth`, { headers: { Authorization: 'Bearer tok-ana' } });
  assert.equal(conToken.status, 200);
  assert.equal((await conToken.json()).method, 'GET');

  /* token de un almacén de app/ grupo aprobado por una cuenta: vale como esa cuenta */
  await a.almacen.crearApp({ nombre: 'otraapp', creador: 'ana' });
  await a.almacen.guardarToken({ token: 'tok-app', usuario: 'otraapp', scope: 'x:r', app: 'prueba', aprobadoPor: 'ana' });
  assert.equal((await fetch(`${a.base}/app/recetas/auth`, { headers: { Authorization: 'Bearer tok-app' } })).status, 200);

  /* token inventado: 401 */
  const malo = await fetch(`${a.base}/app/recetas/auth`, { headers: { Authorization: 'Bearer no-existe' } });
  assert.equal(malo.status, 401);

  /* índice: oculta el endpoint a anónimos y lo enseña con token o sesión */
  assert.deepEqual((await (await fetch(`${a.base}/app/recetas`)).json()).endpoints, []);
  assert.deepEqual((await (await fetch(`${a.base}/app/recetas`, { headers: { Authorization: 'Bearer tok-ana' } })).json())
    .endpoints.map((e) => e.ruta), ['/auth']);

  /* cerrado a solo usuarios: con token de ana no entra, con token de herme sí */
  await postMulti(a.base, a.cookie, '/panel/misapps/gateway/endpoint', [
    ['app', 'recetas'], ['accion', 'guardar'], ['ruta', '/solo-herme'], ['metodo', 'get'],
    ['destino', `${destino}/privado`], ['acceso', 'usuarios'], ['usuarios', 'herme'],
  ]);
  await a.almacen.guardarToken({ token: 'tok-herme', usuario: 'herme', scope: 'notas:r', app: 'prueba' });
  assert.equal((await fetch(`${a.base}/app/recetas/solo-herme`, { headers: { Authorization: 'Bearer tok-ana' } })).status, 403);
  assert.equal((await fetch(`${a.base}/app/recetas/solo-herme`, { headers: { Authorization: 'Bearer tok-herme' } })).status, 200);
  assert.equal((await fetch(`${a.base}/app/recetas/solo-herme`)).status, 401);

  /* la UI ofrece la opción de autenticados y el preflight permite POST/PATCH */
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /value="autenticados"/);
  assert.match(html, /Solo usuarios autenticados \(sesión o token\)/);
  assert.match(html, /solo usuarios autenticados \(sesión o token\)/);
  const pre = await fetch(`${a.base}/app/recetas/auth`, { method: 'OPTIONS' });
  assert.match(pre.headers.get('access-control-allow-methods') || '', /POST/);
  assert.match(pre.headers.get('access-control-allow-methods') || '', /PATCH/);
  await a.cerrar();
});

test('gateway: las variables de entorno se pueden renombrar, no solo cambiar el valor', async () => {
  const a = await arrancar();
  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', nombre: 'VIEJA', valor: 'uno' });
  const html = await (await fetch(`${a.base}/panel/misapps/recetas/gateway`, { headers: { cookie: a.cookie } })).text();
  assert.match(html, /name="original" value="VIEJA"/, 'el nombre de la variable es editable');
  assert.match(html, /id="var-nombre-VIEJA" name="nombre"\s+value="VIEJA"/);

  const r = await a.post('/panel/misapps/gateway/variable', a.cookie, {
    app: 'recetas', accion: 'guardar', original: 'VIEJA', nombre: 'NUEVA', valor: 'dos',
  });
  assert.match(r.headers.get('location') || '', /aviso=variable/);
  const gw = await a.almacen.gatewayDe('recetas');
  assert.deepEqual(gw['x-env'], { NUEVA: 'dos' });

  await a.post('/panel/misapps/gateway/variable', a.cookie, { app: 'recetas', nombre: 'OTRA', valor: 'tres' });
  const choque = await a.post('/panel/misapps/gateway/variable', a.cookie, {
    app: 'recetas', accion: 'guardar', original: 'NUEVA', nombre: 'OTRA', valor: 'cuatro',
  });
  assert.match(choque.headers.get('location') || '', /aviso=variable_existe/);
  assert.deepEqual((await a.almacen.gatewayDe('recetas'))['x-env'], { NUEVA: 'dos', OTRA: 'tres' });
  await a.cerrar();
});

