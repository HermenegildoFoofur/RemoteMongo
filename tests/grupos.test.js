/** Almacenes compartidos: todos leen; escribe quien el creador del almacén autorice. */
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
  await almacen.crearUsuario({ usuario: 'hermano', hash: hashClave('otra-contrasena', sal), sal, rol: 'usuario' });
  await almacen.crearUsuario({ usuario: 'prima', hash: hashClave('tercera-clave', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const entrar = async (usuario, clave) => {
    const r = await fetch(`${base}/entrar`, { ...formulario({ usuario, clave }), redirect: 'manual' });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  const post = (ruta, cookie, campos) => fetch(`${base}${ruta}`, {
    ...formulario(campos),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  return { base, almacen, entrar, post, cerrar: () => new Promise((r) => servidor.close(r)) };
}

async function conGrupo() {
  const ctx = await arrancar();
  const cookieJefa = await ctx.entrar('herme', 'contrasena-larga');
  const cookieHermano = await ctx.entrar('hermano', 'otra-contrasena');
  await ctx.post('/panel/grupo', cookieJefa, { grupo: 'familia' });
  await ctx.post('/panel/grupo/miembro', cookieJefa, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  return { ...ctx, cookieJefa, cookieHermano };
}

test('grupos: el nombre no puede ser el de una cuenta', async () => {
  const { post, almacen, entrar, cerrar } = await arrancar();
  const cookie = await entrar('herme', 'contrasena-larga');
  assert.match((await post('/panel/grupo', cookie, { grupo: 'hermano' })).headers.get('location'), /aviso=ocupado/);
  assert.match((await post('/panel/grupo', cookie, { grupo: 'familia' })).headers.get('location'), /aviso=creado/);
  assert.equal((await almacen.grupo('familia')).creador, 'herme');
  await cerrar();
});

test('grupos: los miembros solo los toca el creador', async () => {
  const { post, almacen, entrar, cerrar } = await arrancar();
  const cookieJefa = await entrar('herme', 'contrasena-larga');
  const cookieHermano = await entrar('hermano', 'otra-contrasena');
  await post('/panel/grupo', cookieJefa, { grupo: 'familia' });

  await post('/panel/grupo/miembro', cookieHermano, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  assert.equal((await almacen.grupo('familia')).miembros.length, 1, 'quien no lo creó no se mete solo');

  await post('/panel/grupo/miembro', cookieJefa, { grupo: 'familia', miembro: 'hermano', accion: 'dentro' });
  assert.deepEqual((await almacen.grupo('familia')).miembros, ['herme', 'hermano']);
  await cerrar();
});

test('grupos: cualquier miembro crea almacenes y todos pueden leer', async () => {
  const { post, almacen, cookieHermano, cerrar } = await conGrupo();
  const r = await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  assert.match(r.headers.get('location'), /aviso=espacio/);

  const grupo = await almacen.grupo('familia');
  assert.equal(grupo.almacenes.viajes.creador, 'hermano');
  assert.deepEqual(grupo.almacenes.viajes.escritura, ['hermano']);
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'herme'), 'r', 'los demás leen');
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'hermano'), 'rw');
  await cerrar();
});

test('grupos: el creador del almacén reparte la escritura', async () => {
  const { post, almacen, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  await post('/panel/grupo/escritura', cookieJefa, { grupo: 'familia', espacio: 'viajes', miembro: 'herme', si: '1' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'herme'), 'r', 'no es su almacén');

  await post('/panel/grupo/escritura', cookieHermano, { grupo: 'familia', espacio: 'viajes', miembro: 'herme', si: '1' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'herme'), 'rw');

  await post('/panel/grupo/escritura', cookieHermano, { grupo: 'familia', espacio: 'viajes', miembro: 'herme', si: '0' });
  assert.equal(await almacen.permisoEnAlmacen('familia', 'viajes', 'herme'), 'r');
  await cerrar();
});

test('grupos: permiso a una app según lo que puedas escribir en ese almacén', async () => {
  const { base, almacen, post, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  const pedir = (cookie, scope, direccion) => fetch(`${base}/oauth/${direccion}`, {
    ...formulario({ scope, redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'Móvil' }),
    headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });

  assert.equal((await pedir(cookieJefa, 'notas:rw', 'familia+viajes')).status, 403, 'lee pero no escribe');
  assert.equal((await pedir(cookieJefa, 'notas:r', 'familia+viajes')).status, 302);
  assert.equal((await pedir(cookieHermano, 'notas:rw', 'familia+viajes')).status, 302);
  assert.equal((await almacen.listarTokens('familia+viajes')).length, 2);
  await cerrar();
});

test('grupos: sin ser miembro no se entra ni se ve', async () => {
  const { base, almacen, entrar, cerrar } = await conGrupo();
  const cookiePrima = await entrar('prima', 'tercera-clave');
  // la lista de grupos del intruso no incluye el ajeno
  const suyos = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookiePrima } })).text();
  assert.doesNotMatch(suyos, /familia@datos\.test/);
  // y sus documentos tampoco se abren
  const docs = await fetch(`${base}/panel/app/datos?app=notas&grupo=familia`,
    { headers: { cookie: cookiePrima }, redirect: "manual" });
  assert.equal(docs.status, 302, 'la URL vieja lleva a la nueva');
  const nueva = await fetch(`${base}${docs.headers.get('location')}`, { headers: { cookie: cookiePrima }, redirect: 'manual' });
  assert.equal(nueva.status, 404, 'y en la nueva no entra');

  const oauth = await fetch(`${base}/oauth/familia`, {
    ...formulario({ scope: 'notas:r', redirect: 'https://app.test/', app: 'https://app.test', dispositivo: 'X' }),
    headers: { cookie: cookiePrima, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(oauth.status, 401);
  assert.equal(await almacen.permisoEnAlmacen('familia', '', 'prima'), null);
  await cerrar();
});

test('grupos: los datos de cada almacén van aparte y se borran con el almacén', async () => {
  const { post, almacen, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  await almacen.escribir('familia+viajes', 'notas/a.json', '{"x":1}', 'application/json');
  await almacen.escribir('herme', 'notas/a.json', '{"y":2}', 'application/json');

  assert.ok(await almacen.leer('familia+viajes', 'notas/a.json'));
  assert.equal(String((await almacen.leer('herme', 'notas/a.json')).cuerpo), '{"y":2}');

  await post('/panel/grupo/almacen/borrar', cookieJefa, { grupo: 'familia', espacio: 'viajes' });
  assert.ok((await almacen.grupo('familia')).almacenes.viajes, 'herme no lo creó');

  await post('/panel/grupo/almacen/borrar', cookieHermano, { grupo: 'familia', espacio: 'viajes' });
  assert.equal((await almacen.grupo('familia')).almacenes.viajes, undefined);
  assert.equal(await almacen.leer('familia+viajes', 'notas/a.json'), null);
  assert.ok(await almacen.leer('herme', 'notas/a.json'), 'la cuenta de herme sigue igual');
  await cerrar();
});

test('grupos: se ve en el panel con sus almacenes y su creador', async () => {
  const { base, post, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieHermano, { grupo: 'familia', espacio: 'viajes' });

  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieJefa } })).text();
  assert.match(html, /familia\+viajes@datos\.test/);
  assert.match(html, /creado por hermano/);
  assert.match(html, /Quién puede escribir aquí/);
  await cerrar();
});

test('grupos: el WebFinger y la pantalla de permiso conocen el grupo', async () => {
  const { base, almacen, cookieJefa, cerrar } = await conGrupo();

  const wf = await fetch(`${base}/.well-known/webfinger?resource=${encodeURIComponent('acct:familia@datos.test')}`);
  assert.equal(wf.status, 200, 'el grupo se descubre como una cuenta');
  const datos = await wf.json();
  const enlace = datos.links.find((l) => String(l.rel).toLowerCase() === 'remotestorage');
  assert.match(enlace.href, /\/storage\/familia\/$/);
  assert.match(enlace.properties['auth-endpoint'], /\/oauth\/familia$/);

  // y la pantalla de permisos se abre para el grupo
  const pagina = await fetch(`${base}/oauth/familia?redirect_uri=https%3A%2F%2Fapp.test&scope=notas%3Arw`,
    { headers: { cookie: cookieJefa } });
  assert.equal(pagina.status, 200);
  assert.match(await pagina.text(), /almacén compartido/i);
  await cerrar();
});

test('grupos: la página de compartidos trae botón de copiar la dirección', async () => {
  const { base, cookieJefa, cerrar } = await conGrupo();
  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieJefa } })).text();
  assert.match(html, /data-copiar="familia@datos\.test"/);
  assert.match(html, /data-copiar="familia\+viajes@datos\.test"|data-copiar="familia@datos\.test"/);
  assert.match(html, /navigator\.clipboard/);
  await cerrar();
});

test('grupos: se pueden ver los documentos de un almacén compartido', async () => {
  const { base, almacen, entrar, cookieJefa, cookieHermano, cerrar } = await conGrupo();

  // un documento escrito por la dueña en el almacén del grupo
  await almacen.escribir('familia', 'notas/una.txt', Buffer.from('hola grupo'), 'text/plain');

  const lista = await fetch(`${base}/panel/app/datos?app=notas&grupo=familia`, { headers: { cookie: cookieJefa } });
  assert.equal(lista.status, 200, 'la dueña ve el almacén del grupo');
  const html = await lista.text();
  assert.ok(!html.includes('Volver al grupo'), 'sin enlaces repetidos: Grupos ya está en el menú');
  assert.match(html, /id="menu-lateral"/);
  assert.match(html, /una\.txt/);

  // el miembro también lo ve (lectura mínima)
  const listaMiembro = await fetch(`${base}/panel/app/datos?app=notas&grupo=familia`, { headers: { cookie: cookieHermano } });
  assert.equal(listaMiembro.status, 200);

  // pero no puede guardar: solo tiene lectura
  const guardar = await fetch(`${base}/panel/datos/guardar`, {
    method: 'POST',
    headers: { cookie: cookieHermano, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grupo: 'familia', espacio: '', ruta: 'notas/una.txt', texto: 'cambio' }),
    redirect: 'manual',
  });
  assert.equal(guardar.status, 403);
  assert.match(await guardar.text(), /solo puedes leer/);

  // y quien no es del grupo no entra
  // alguien con cuenta pero ajeno al grupo tampoco
  const cookiePrima = await entrar('prima', 'tercera-clave');
  const ajeno = await fetch(`${base}/panel/app/datos?app=notas&grupo=familia`,
    { headers: { cookie: cookiePrima }, redirect: 'manual' });
  assert.equal(ajeno.status, 302, 'la URL vieja lleva a la nueva');
  const ajenaNueva = await fetch(`${base}${ajeno.headers.get('location')}`, { headers: { cookie: cookiePrima }, redirect: 'manual' });
  assert.equal(ajenaNueva.status, 404, 'quien no es del grupo no entra');
  await cerrar();
});

test('grupos: la administración ve los grupos y sus almacenes', async () => {
  const { base, almacen, cookieJefa, cerrar } = await conGrupo();
  await almacen.escribir('familia', 'notas/una.txt', Buffer.from('hola'), 'text/plain');

  const r = await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } });
  assert.equal(r.status, 200);
  const datos = await r.json();
  const g = (datos.grupos || []).find((x) => x.nombre === 'familia');
  assert.ok(g, 'el grupo sale en administración');
  assert.equal(g.direccion, 'familia@datos.test');
  assert.equal(g.creador, 'herme');
  assert.ok(g.miembros.includes('hermano'));
  assert.ok(g.almacenes.some((a) => a.direccion === 'familia@datos.test'));
  assert.ok(g.almacenes[0].escritura.includes('herme'), 'dice quién puede escribir');
  assert.ok(g.totalBytes > 0, 'cuenta lo que ocupa');
  await cerrar();
});

test('grupos: un enlace sin grupo encuentra el documento del almacén compartido', async () => {
  const { base, almacen, cookieJefa, cerrar } = await conGrupo();
  await almacen.escribir('familia', 'notas/una.txt', Buffer.from('hola grupo'), 'text/plain');

  // como el enlace viejo: sin &grupo
  const viejo = await fetch(`${base}/panel/datos/ver?espacio=&ruta=notas%2Funa.txt`,
    { headers: { cookie: cookieJefa }, redirect: 'manual' });
  assert.equal(viejo.status, 302, 'se da cuenta de que está en el grupo');
  assert.match(viejo.headers.get('location'), /grupo=familia/);

  // siguiendo la redirección, se ve el contenido
  const final = await fetch(new URL(viejo.headers.get('location'), base), { headers: { cookie: cookieJefa } });
  assert.equal(final.status, 200);
  assert.match(await final.text(), /hola grupo/);
  await cerrar();
});

test('grupos: la administración cambia la cuota de un almacén del grupo', async () => {
  const { base, post, almacen, cookieJefa, cerrar } = await conGrupo();

  const r = await post('/admin/grupo/cuota', cookieJefa, { grupo: 'familia', espacio: '', mb: '2' });
  assert.equal(r.status, 302);

  const api = await (await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } })).json();
  const g = api.grupos.find((x) => x.nombre === 'familia');
  const a = g.almacenes.find((x) => x.espacio === '');
  assert.equal(a.cuota, 2 * 1024 * 1024);
  assert.equal(a.cuotaPropia, true);

  // «base» la devuelve a la del servidor
  await post('/admin/grupo/cuota', cookieJefa, { grupo: 'familia', espacio: '', mb: 'base' });
  const api2 = await (await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } })).json();
  const a2 = api2.grupos.find((x) => x.nombre === 'familia').almacenes.find((x) => x.espacio === '');
  assert.equal(a2.cuotaPropia, false);
  assert.equal(a2.cuota, api2.config.cuotaBase);

  // y una cuota que no vale no se acepta
  const malo = await post('/admin/grupo/cuota', cookieJefa, { grupo: 'familia', espacio: '', mb: '0' });
  assert.match(malo.headers.get('location'), /error=cuota/);
  await cerrar();
});

test('grupos: un almacén de grupo con cuota propia corta al escribir', async () => {
  const { almacen, cerrar } = await conGrupo();
  await almacen.cambiarCuotaAlmacenGrupo('familia', '', 200); // 200 bytes
  const r = await almacen.escribir('familia', 'notas/grande.txt', Buffer.alloc(400, 'a'), 'text/plain',
    { cuotaMax: 200 });
  assert.equal(r.conflicto, 'cuota', 'no deja pasar de su cuota');
  await cerrar();
});

test('grupos: las apps del grupo se ven y se desconectan', async () => {
  const { base, post, almacen, cookieJefa, cerrar } = await conGrupo();

  const id = await almacen.guardarToken({
    token: 'token-de-prueba-del-grupo',
    usuario: 'familia',
    scope: 'notas:rw',
    app: 'https://cuadra.test',
    etiqueta: 'cuadra.test',
    dispositivo: 'Portátil de prueba',
    caduca: null,
  });
  assert.ok(id);

  const api = await (await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } })).json();
  const g = api.grupos.find((x) => x.nombre === 'familia');
  assert.equal(g.apps.length, 1, 'la administración ve la app del grupo');
  assert.equal(g.apps[0].scope, 'notas:rw');
  assert.equal(g.apps[0].conexiones[0].dispositivo, 'Portátil de prueba');

  const q = await post('/admin/revocar', cookieJefa, { ids: id });
  assert.equal(q.status, 302);

  const despues = await (await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } })).json();
  assert.equal(despues.grupos.find((x) => x.nombre === 'familia').apps.length, 0, 'y la puede desconectar');
  await cerrar();
});

test('grupos: el panel del grupo tiene pestañas y deja desconectar sus apps', async () => {
  const { base, post, almacen, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  const id = await almacen.guardarToken({
    token: 'token-cuadra-grupo', usuario: 'familia', scope: 'cuadra:rw',
    app: 'https://cuadra.test', etiqueta: 'cuadra.test', dispositivo: 'Portátil', caduca: null,
  });

  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieJefa } })).text();
  assert.match(html, /data-pestana="carpetas"/);
  assert.match(html, /data-pestana="apps"/);
  assert.match(html, /cuadra\.test/, 'la pestaña de apps lista la app');
  assert.match(html, /panel\/grupo\/revocar/, 'y se puede desconectar');

  // un miembro puede desconectarla
  const r = await post('/panel/grupo/revocar', cookieHermano, { grupo: 'familia', ids: id });
  assert.equal(r.status, 302);
  const api = await (await fetch(`${base}/api/admin`, { headers: { cookie: cookieJefa } })).json();
  assert.equal(api.grupos.find((g) => g.nombre === 'familia').apps.length, 0);

  // y quien no es del grupo no puede
  const fuera = await post('/panel/grupo/revocar', await (async () => {
    const r2 = await fetch(`${base}/entrar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ usuario: 'prima', clave: 'tercera-clave' }),
      redirect: 'manual',
    });
    return (r2.headers.get('set-cookie') || '').split(';')[0];
  })(), { grupo: 'familia', ids: 'x' });
  assert.equal(fuera.status, 403);
  await cerrar();
});

test('grupos: de la app del grupo se va directo a sus documentos', async () => {
  const { base, almacen, cookieJefa, cerrar } = await conGrupo();
  await almacen.guardarToken({
    token: 'token-directo', usuario: 'familia', scope: 'cuadra:rw',
    app: 'https://cuadra.test', etiqueta: 'cuadra.test', dispositivo: 'Portátil', caduca: null,
  });

  const html = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieJefa } })).text();
  assert.match(html, /datos\/grupo\/familia/,
    'los datos se abren desde la carpeta del almacén, no desde la app');
  assert.doesNotMatch(html, /panel\/apps\?grupo=/, 'ya no se enlaza la página vieja');

  // la página vieja redirige al panel de grupos
  const vieja = await fetch(`${base}/panel/apps?grupo=familia`, { headers: { cookie: cookieJefa }, redirect: 'manual' });
  assert.equal(vieja.status, 302);
  assert.match(vieja.headers.get('location'), /\/panel\/grupos$/);

  // y los documentos vuelven al grupo
  const docs = await (await fetch(`${base}/panel/app/datos?app=cuadra&grupo=familia`, { headers: { cookie: cookieJefa } })).text();
  assert.ok(!docs.includes('Volver al grupo'), 'no repite el enlace de Grupos en la página');
  assert.match(docs, /id="menu-lateral"/);
  await cerrar();
});

test('grupos: el almacén enseña sus carpetas y lleva a sus datos', async () => {
  const { base, almacen, cookieJefa, cookieHermano, cerrar } = await conGrupo();
  await almacen.escribir('familia', 'notas/una.txt', Buffer.from('hola'), 'text/plain');
  await almacen.escribir('familia', 'recetas/dos.txt', Buffer.from('mas'), 'text/plain');

  // la página vieja /panel/carpetas ya no existe: redirige al explorador de datos
  const vieja = await fetch(`${base}/panel/carpetas?espacio=&grupo=familia`, { headers: { cookie: cookieHermano }, redirect: 'manual' });
  assert.equal(vieja.status, 302);
  assert.equal(vieja.headers.get('location'), '/datos/grupo/familia');
  const lista = await fetch(`${base}/panel/carpetas?espacio=&grupo=familia`, { headers: { cookie: cookieHermano } });
  assert.equal(lista.status, 200);
  const html = await lista.text();
  assert.match(html, /notas/, 'sale la carpeta notas');
  assert.match(html, /recetas/, 'y la carpeta recetas');
  assert.match(html, /datos\/grupo\/familia\/carpeta\/notas/, 'enlaza a la carpeta en el explorador');

  // y la tarjeta del grupo ofrece Ver carpetas en cada almacén
  const grupos = await (await fetch(`${base}/panel/grupos`, { headers: { cookie: cookieJefa } })).text();
  assert.match(grupos, /datos\/grupo\/familia/);
  await cerrar();
});

test('grupos: dar escritura en el almacén por defecto no rompe', async () => {
  const { post, almacen, cookieJefa, cerrar } = await conGrupo();

  const r = await post('/panel/grupo/escritura', cookieJefa,
    { grupo: 'familia', espacio: '', miembro: 'hermano', si: '1' });
  assert.equal(r.status, 302);

  assert.equal(await almacen.permisoEnAlmacen('familia', '', 'hermano'), 'rw');
  const g = await almacen.grupo('familia');
  assert.ok(g.almacenes[''].escritura.includes('hermano'), 'queda guardado');

  // y quitarla
  await post('/panel/grupo/escritura', cookieJefa, { grupo: 'familia', espacio: '', miembro: 'hermano', si: '0' });
  assert.equal(await almacen.permisoEnAlmacen('familia', '', 'hermano'), 'r');
  await cerrar();
});

test('grupos: desconectar una app de un almacén con nombre la quita de verdad', async () => {
  const { base, post, almacen, cookieJefa, cerrar } = await conGrupo();
  await post('/panel/grupo/espacio', cookieJefa, { grupo: 'familia', espacio: 'trabajo' });

  const id = await almacen.guardarToken({
    token: 'token-de-trabajo', usuario: 'familia+trabajo', scope: 'notas:rw',
    app: 'https://app.test', etiqueta: 'app.test', dispositivo: 'Portátil', caduca: null,
  });
  assert.ok(id);

  // la desconexión desde la tarjeta del grupo mira también los almacenes con nombre
  const r = await post('/panel/grupo/revocar', cookieJefa, { grupo: 'familia', ids: id });
  assert.equal(r.status, 302);
  const quedan = await almacen.resumenMetadatos('familia+trabajo');
  assert.equal(quedan.apps.length, 0, 'la conexión ya no está');
  await cerrar();
});

test('cuenta: desconectar una app de un almacén con nombre propio también funciona', async () => {
  const { post, almacen, cookieJefa, cerrar } = await conGrupo();
  await post('/panel/espacio', cookieJefa, { accion: 'crear', espacio: 'trabajo' });

  const id = await almacen.guardarToken({
    token: 'token-propio-trabajo', usuario: 'herme+trabajo', scope: 'notas:rw',
    app: 'https://app.test', etiqueta: 'app.test', dispositivo: 'Móvil', caduca: null,
  });
  assert.ok(id);

  const r = await post('/panel/revocar', cookieJefa, { ids: id });
  assert.equal(r.status, 302);
  const quedan = await almacen.resumenMetadatos('herme+trabajo');
  assert.equal(quedan.apps.length, 0, 'la conexión ya no está');
  await cerrar();
});
