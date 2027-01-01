/** Buzón: configuración de la cuenta de recogida, reparto por destinatario, cuota, lectura y POP3. */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';
import { crearSal, hashClave } from '../src/cuentas.js';
import { recogerCorreo, transporteCorreo, claveDeConfig } from '../src/correo.js';

const formulario = (campos) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(campos),
});

async function entrar(base, usuario, clave = 'contrasena-larga') {
  const r = await fetch(`${base}/entrar`, { ...formulario({ usuario, clave }), redirect: 'manual' });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function arrancar({ transporte = null } = {}) {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'herme', hash: hashClave('contrasena-larga', sal), sal, rol: 'admin' });
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal, rol: 'usuario' });
  const servidor = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
    correoTransporte: transporte,
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cookieAdmin = await entrar(base, 'herme');
  const cookieAna = await entrar(base, 'ana');
  return { base, cookieAdmin, cookieAna, almacen, cerrar: () => new Promise((x) => servidor.close(x)) };
}

const crudoSimple = (extra = {}) => [
  'From: Banco <no-reply@banco.test>',
  'To: ana@datos.test',
  `Subject: ${extra.asunto || 'Tu código de recuperación'}`,
  'Date: Thu, 01 Jan 2027 10:00:00 +0000',
  `Message-ID: <${extra.id || 'abc123'}@banco.test>`,
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  extra.texto || 'Hola Ana, tu código es 4721.',
].join('\r\n');

const crudoConAdjunto = [
  'From: Amiga <amiga@ejemplo.test>',
  'To: ana@datos.test',
  'Subject: Con adjunto',
  'Date: Thu, 01 Jan 2027 11:00:00 +0000',
  'Message-ID: <adj1@ejemplo.test>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="XX"',
  '',
  '--XX',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Mira el adjunto.',
  '--XX',
  'Content-Type: application/octet-stream; name="datos.bin"',
  'Content-Disposition: attachment; filename="datos.bin"',
  'Content-Transfer-Encoding: base64',
  '',
  'AAECAwQ=',
  '--XX--',
  '',
].join('\r\n');

/** Transporte falso: entrega los mensajes dados (y opcionalmente ignora el estado). */
function transporteFalso(mensajes, { repetir = false } = {}) {
  return {
    async abrir(cfg, estado) {
      const lista = repetir ? mensajes : mensajes.filter((m) => Number(m.uid) > (Number(estado.ultimoUid) || 0));
      return { mensajes: lista, purgar: async () => {}, cerrar: async () => {} };
    },
  };
}

test('buzón: el admin guarda la cuenta de recogida con la contraseña cifrada y sin mostrarla', async () => {
  const { base, cookieAdmin, almacen, cerrar } = await arrancar();
  const antes = await (await fetch(`${base}/admin/correo`, { headers: { cookie: cookieAdmin } })).text();
  assert.match(antes, /Correo entrante/);
  assert.match(antes, /catch-all/i);
  assert.match(antes, /id="menu-lateral"[\s\S]*Correo entrante/);

  const r = await fetch(`${base}/admin/correo`, {
    ...formulario({ activo: '1', modo: 'imap', servidor: 'imap.ejemplo.test', puerto: '993', tls: '1',
      usuario: 'buzon@datos.test', clave: 'secreta-123', carpeta: 'INBOX', intervalo: '5' }),
    headers: { cookie: cookieAdmin, 'Content-Type': 'application/x-www-form-urlencoded' },
    redirect: 'manual',
  });
  assert.equal(r.status, 302);
  const cfg = await almacen.configCorreo();
  assert.equal(cfg.servidor, 'imap.ejemplo.test');
  assert.equal(cfg.usuario, 'buzon@datos.test');
  assert.ok(cfg.claveCifrada && cfg.claveCifrada !== 'secreta-123', 'la contraseña no se guarda en claro');
  assert.equal(claveDeConfig(almacen, cfg), 'secreta-123');

  const despues = await (await fetch(`${base}/admin/correo`, { headers: { cookie: cookieAdmin } })).text();
  assert.ok(!despues.includes('secreta-123'), 'la contraseña no vuelve al HTML');
  assert.match(despues, /Recoger ahora/);
  await cerrar();
});

test('buzón: un usuario normal no entra en la configuración de correo', async () => {
  const { base, cookieAna, cerrar } = await arrancar();
  for (const ruta of ['/admin/correo', '/admin/correo/recoger']) {
    const r = await fetch(`${base}${ruta}`, ruta.endsWith('recoger')
      ? { ...formulario({}), headers: { cookie: cookieAna } }
      : { headers: { cookie: cookieAna } });
    assert.equal(r.status, 403, `${ruta} tiene que ser solo de administración`);
  }
  await cerrar();
});

test('buzón: recoger entrega al destinatario que existe, descarta desconocidos y no repite', async () => {
  const mensajes = [
    { uid: 1, crudo: Buffer.from(crudoSimple()) },
    { uid: 2, crudo: Buffer.from(crudoSimple({ id: 'otro', asunto: 'Para nadie' })
      .replace('To: ana@datos.test', 'To: nadie@datos.test')) },
    { uid: 3, crudo: Buffer.from(crudoSimple({ id: 'fuera', asunto: 'Otro dominio' })
      .replace('To: ana@datos.test', 'To: ana@otro-sitio.test')) },
  ];
  const { base, cookieAdmin, cookieAna, almacen, cerrar } = await arrancar({ transporte: transporteFalso(mensajes) });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', puerto: 993, tls: true,
    usuario: 'buzon@datos.test', carpeta: 'INBOX', intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('secreta-123')).toString('base64'),
  });

  const r = await fetch(`${base}/admin/correo/recoger`, {
    ...formulario({}), headers: { cookie: cookieAdmin }, redirect: 'manual',
  });
  assert.equal(r.status, 302);
  const cfg = await almacen.configCorreo();
  assert.equal(cfg.ultimoResultado.recibidos, 3);
  assert.equal(cfg.ultimoResultado.entregados, 1);
  assert.equal(cfg.ultimoResultado.descartados, 2);
  assert.deepEqual(cfg.ultimoResultado.destinatarios, ['ana']);

  const lista = await almacen.listarCorreos('ana');
  assert.equal(lista.length, 1);
  assert.equal(lista[0].asunto, 'Tu código de recuperación');
  assert.equal(lista[0].leido, false);

  const html = await (await fetch(`${base}/panel/buzon`, { headers: { cookie: cookieAna } })).text();
  assert.match(html, /id="menu-lateral"/);
  assert.match(html, /aria-current="page"[^>]*>[\s\S]{0,320}Buzón/);
  assert.match(html, /Tu código de recuperación/);
  assert.match(html, /ana@datos\.test/);
  assert.ok(!html.includes('Para nadie'));
  await cerrar();
});

test('buzón: un mensaje repetido no se duplica aunque el buzón externo lo vuelva a servir', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  const t = transporteFalso([{ uid: 1, crudo: Buffer.from(crudoSimple()) }], { repetir: true });
  const r1 = await recogerCorreo(almacen, { transporte: t, dominio: 'datos.test', cuotaBase: 104857600 });
  const r2 = await recogerCorreo(almacen, { transporte: t, dominio: 'datos.test', cuotaBase: 104857600 });
  assert.equal(r1.entregados, 1);
  assert.equal(r2.entregados, 0);
  assert.equal(r2.duplicados, 1);
  assert.equal((await almacen.listarCorreos('ana')).length, 1);
});

test('buzón: ocupa de la cuota de la cuenta y se corta si no cabe', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  await almacen.cambiarCuota('ana', 120);
  const t = transporteFalso([{ uid: 1, crudo: Buffer.from(crudoSimple()) }], { repetir: true });
  const r = await recogerCorreo(almacen, { transporte: t, dominio: 'datos.test', cuotaBase: 104857600 });
  assert.equal(r.sinEspacio, 1);
  assert.equal(r.entregados, 0);
  assert.equal((await almacen.listarCorreos('ana')).length, 0);

  await almacen.cambiarCuota('ana', 104857600);
  const r2 = await recogerCorreo(almacen, { transporte: t, dominio: 'datos.test', cuotaBase: 104857600 });
  assert.equal(r2.entregados, 1);
  const usado = await almacen.totalUsado('ana');
  assert.ok(usado > 0, 'el correo cuenta en el espacio usado de la cuenta');
  const uso = await almacen.uso('ana');
  const buzon = uso.find((c) => c.categoria === 'buzon');
  assert.ok(buzon && buzon.documentos === 1 && buzon.bytes > 0);
});

test('buzón: leer un correo lo marca leído, enseña el texto y deja borrarlo', async () => {
  const { base, cookieAna, almacen, cerrar } = await arrancar({
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoSimple()) }]),
  });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  await recogerCorreo(almacen, { transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoSimple()) }]),
    dominio: 'datos.test', cuotaBase: 104857600 });
  const [m] = await almacen.listarCorreos('ana');

  const detalle = await (await fetch(`${base}/panel/buzon/${m.id}`, { headers: { cookie: cookieAna } })).text();
  assert.match(detalle, /Tu código de recuperación/);
  assert.match(detalle, /Hola Ana, tu código es 4721/);
  assert.match(detalle, /Volver al buzón/);
  assert.ok(!/Responder|Enviar/.test(detalle), 'el buzón no tiene envío ni respuesta');
  assert.equal((await almacen.listarCorreos('ana'))[0].leido, true, 'abrir el correo lo marca leído');

  const borrar = await fetch(`${base}/panel/buzon/borrar`, {
    ...formulario({ id: m.id }), headers: { cookie: cookieAna }, redirect: 'manual',
  });
  assert.equal(borrar.status, 302);
  assert.equal((await almacen.listarCorreos('ana')).length, 0);
  await cerrar();
});

test('buzón: los adjuntos se descargan como fichero', async () => {
  const { base, cookieAna, almacen, cerrar } = await arrancar({
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoConAdjunto) }]),
  });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  await recogerCorreo(almacen, {
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoConAdjunto) }]),
    dominio: 'datos.test', cuotaBase: 104857600,
  });
  const [m] = await almacen.listarCorreos('ana');
  assert.equal(m.adjuntos, 1);

  const detalle = await (await fetch(`${base}/panel/buzon/${m.id}`, { headers: { cookie: cookieAna } })).text();
  assert.match(detalle, /datos\.bin/);
  assert.match(detalle, new RegExp(`href="panel/buzon/adjunto/${m.id}/0"`));

  const adj = await fetch(`${base}/panel/buzon/adjunto/${m.id}/0`, { headers: { cookie: cookieAna } });
  assert.equal(adj.status, 200);
  assert.match(adj.headers.get('content-disposition') || '', /attachment/);
  assert.deepEqual(Buffer.from(await adj.arrayBuffer()), Buffer.from([0, 1, 2, 3, 4]));
  await cerrar();
});

test('buzón: con cifrado activo el contenido del correo no se guarda en claro', async () => {
  const { crearCifrador, nuevaClave } = await import('../src/cifrado.js');
  const almacen = await AlmacenMemoria.preparar(crearCifrador(nuevaClave()));
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  await recogerCorreo(almacen, {
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoSimple()) }]),
    dominio: 'datos.test', cuotaBase: 104857600,
  });
  const guardado = [...almacen.correos.values()][0];
  assert.ok(Buffer.isBuffer(guardado.texto));
  assert.ok(!guardado.texto.toString('utf8').includes('4721'), 'el cuerpo va cifrado en la base');
  const [m] = await almacen.listarCorreos('ana');
  const leido = await almacen.correoDe('ana', m.id);
  assert.match(leido.texto, /4721/, 'al leerlo se descifra');
});

test('buzón: el transporte POP3 real recoge, no repite y purga si se le pide', async () => {
  const raw = crudoSimple({ id: 'pop1', asunto: 'Por POP3' });
  const lineas = raw.split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l));
  const cuerpo = `${lineas.join('\r\n')}\r\n`;
  const estado = { borradas: [], uidls: ['uid-viejo'] };
  const servidorPop = net.createServer((socket) => {
    socket.write('+OK POP3 de prueba\r\n');
    let enDatos = false;
    let datos = '';
    socket.on('data', (d) => {
      datos += d.toString('latin1');
      if (enDatos) {
        if (datos.includes('\r\n.\r\n')) { enDatos = false; datos = datos.slice(datos.indexOf('\r\n.\r\n') + 5); }
        else return;
      }
      while (datos.includes('\r\n')) {
        const i = datos.indexOf('\r\n');
        const cmd = datos.slice(0, i).trim();
        datos = datos.slice(i + 2);
        if (!cmd) continue;
        const [op, arg] = cmd.toUpperCase().split(/\s+/);
        if (op === 'USER' || op === 'PASS') socket.write('+OK\r\n');
        else if (op === 'UIDL') socket.write(`+OK\r\n1 uid-nuevo\r\n2 uid-viejo\r\n.\r\n`);
        else if (op === 'RETR') {
          if (arg === '1') socket.write(`+OK ${cuerpo.length} octetos\r\n${cuerpo}\r\n.\r\n`);
          else socket.write('-ERR no existe\r\n');
        } else if (op === 'DELE') { estado.borradas.push(arg); socket.write('+OK\r\n'); }
        else if (op === 'QUIT') { socket.write('+OK\r\n'); socket.end(); }
        else socket.write('-ERR orden desconocida\r\n');
      }
    });
  });
  await new Promise((r) => servidorPop.listen(0, '127.0.0.1', r));
  const puerto = servidorPop.address().port;

  const almacen = await AlmacenMemoria.preparar();
  const sal = crearSal();
  await almacen.crearUsuario({ usuario: 'ana', hash: hashClave('contrasena-larga', sal), sal });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'pop3', servidor: '127.0.0.1', puerto, tls: false,
    usuario: 'buzon@datos.test', intervalo: 5, borrar: true,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  try {
    const r = await recogerCorreo(almacen, { transporte: transporteCorreo, dominio: 'datos.test', cuotaBase: 104857600 });
    assert.equal(r.recibidos, 1, 'solo el UIDL nuevo');
    assert.equal(r.entregados, 1);
    assert.equal(r.error, '');
    const lista = await almacen.listarCorreos('ana');
    assert.equal(lista.length, 1);
    assert.equal(lista[0].asunto, 'Por POP3');
    assert.deepEqual(estado.borradas, ['1'], 'con borrar=true se purga lo recogido');
    const cfg = await almacen.configCorreo();
    assert.ok(cfg.uidls.includes('uid-nuevo'));
  } finally {
    await new Promise((x) => servidorPop.close(x));
  }
});

test('buzón: el HTML del correo se pinta dentro de un iframe aislado, sin scripts sueltos', async () => {
  const crudoHtml = [
    'From: Tienda <tienda@ejemplo.test>',
    'To: ana@datos.test',
    'Subject: Oferta con HTML',
    'Date: Thu, 01 Jan 2027 12:00:00 +0000',
    'Message-ID: <html1@ejemplo.test>',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body><h1>Oferta</h1><script>alert(1)</script></body></html>',
  ].join('\r\n');
  const { base, cookieAna, almacen, cerrar } = await arrancar({
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoHtml) }]),
  });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.ejemplo.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  await recogerCorreo(almacen, {
    transporte: transporteFalso([{ uid: 1, crudo: Buffer.from(crudoHtml) }]),
    dominio: 'datos.test', cuotaBase: 104857600,
  });
  const [m] = await almacen.listarCorreos('ana');
  const detalle = await (await fetch(`${base}/panel/buzon/${m.id}`, { headers: { cookie: cookieAna } })).text();
  assert.match(detalle, /<iframe sandbox=""/);
  assert.match(detalle, /srcdoc="/);
  assert.ok(detalle.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'el HTML va escapado dentro de srcdoc');
  assert.ok(!detalle.includes('<script>alert(1)</script>'), 'no se cuela un script suelto en la página');
  await cerrar();
});

test('buzón: si la recogida no llega, la página lo dice claro en vez de quedarse en blanco', async () => {
  const transporteRoto = {
    async abrir() { throw Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:993'), { code: 'ETIMEDOUT' }); },
  };
  const { base, almacen, cookieAdmin, cerrar } = await arrancar({ transporte: transporteRoto });
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'imap.que-no-existe.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  const r = await fetch(`${base}/admin/correo/recoger`, {
    ...formulario({}), headers: { cookie: cookieAdmin }, redirect: 'manual',
  });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location') || '', /aviso=recogido/);

  const html = await (await fetch(`${base}/admin/correo?aviso=recogido`, { headers: { cookie: cookieAdmin } })).text();
  assert.equal(html.length > 500, true, 'la página no viene vacía');
  assert.match(html, /No se pudo recoger el correo/);
  assert.match(html, /no responde \(tiempo agotado\)/);
  assert.match(html, /connect ETIMEDOUT/, 'se guarda también el detalle técnico');
  const cfg = await almacen.configCorreo();
  assert.match(cfg.ultimoResultado.error, /no responde \(tiempo agotado\)/);
  assert.match(cfg.ultimoResultado.errorDetalle, /ETIMEDOUT/);
  await cerrar();
});

test('buzón: la apertura tiene tope de tiempo y los errores se traducen a mensajes claros', async () => {
  const almacen = await AlmacenMemoria.preparar();
  await almacen.guardarConfigCorreo({
    activo: true, modo: 'imap', servidor: 'lento.test', usuario: 'buzon@datos.test',
    puerto: 993, tls: true, intervalo: 5,
    claveCifrada: almacen.cifrador.cifrar(Buffer.from('x')).toString('base64'),
  });
  const colgado = { abrir() { return new Promise(() => {}); } };
  const t0 = Date.now();
  const r = await recogerCorreo(almacen, { transporte: colgado, dominio: 'datos.test', limiteApertura: 40 });
  assert.ok(Date.now() - t0 < 2000, 'no se queda esperando al servidor');
  assert.match(r.error, /no responde \(tiempo agotado\)/);
  assert.equal((await almacen.configCorreo()).ultimoResultado.error, r.error);

  const { errorLegible } = await import('../src/correo.js');
  assert.match(errorLegible(new Error('getaddrinfo ENOTFOUND imap.x')), /No se encuentra el servidor/);
  assert.match(errorLegible(new Error('connect ECONNREFUSED 127.0.0.1:993')), /rechaza la conexión/);
  assert.match(errorLegible(new Error('POP3: usuario o contraseña rechazados')), /usuario o la contraseña/);
  assert.match(errorLegible(new Error('self-signed certificate')), /certificado TLS/);
});
