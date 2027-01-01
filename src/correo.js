/** Buzón de solo recepción: recoge el correo de una cuenta real (IMAP o POP3), lo parte en
 *  mensajes y lo reparte a las cuentas del servidor (`usuario@dominio`). Sin SMTP: aquí no se
 *  envía nada.
 *
 *  El transporte se puede sustituir (pruebas): basta un objeto con
 *  `abrir(config, estado) → { mensajes: [{ uid, crudo }], purgar(uid), cerrar() }`.
 */

import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { simpleParser } from 'mailparser';

/** Tope por mensaje: lo que pase de aquí se cuenta como error y no se guarda. */
export const MAX_MENSAJE = 8 * 1024 * 1024;

const correoDe = (texto) => String(texto || '').trim().toLowerCase();

/** Direcciones de todos los destinatarios: To, Cc, Bcc y las cabeceras de reparto. */
function direccionesDe(correo, cabeceras) {
  const vistas = new Set();
  const meter = (v) => {
    if (!v) return;
    if (Array.isArray(v)) { for (const x of v) meter(x); return; }
    if (typeof v === 'object') {
      if (v.address) vistas.add(correoDe(v.address));
      if (Array.isArray(v.value)) meter(v.value);
      else if (typeof v.value === 'string') meter(v.value);
      if (typeof v.text === 'string' && !v.address && !v.value) meter(v.text);
      return;
    }
    for (const m of String(v).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      vistas.add(correoDe(m[0]));
    }
  };
  meter(correo.to); meter(correo.cc); meter(correo.bcc); meter(correo.deliveredTo);
  for (const h of ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to', 'original-recipient']) {
    try { if (cabeceras && typeof cabeceras.get === 'function') meter(cabeceras.get(h)); } catch { /* nada */ }
  }
  return [...vistas].filter((d) => d.includes('@'));
}

/** Traduce los fallos de conexión/POP3/IMAP a un mensaje claro para la pantalla de administración. */
export function errorLegible(e) {
  const t = String((e && e.message) || e || '').toLowerCase();
  if (/tiempo agotado|timeout|timed out|etimedout/.test(t)) return 'El servidor de correo no responde (tiempo agotado).';
  if (/enotfound|eai_again|getaddrinfo/.test(t)) return 'No se encuentra el servidor de correo: revisa el nombre.';
  if (/econnrefused|connection refused/.test(t)) return 'El servidor rechaza la conexión: revisa el puerto y si pide TLS.';
  if (/econnreset|socket.*closed|conexión cerrada|connection closed/.test(t)) return 'La conexión con el servidor de correo se cortó antes de tiempo.';
  if (/authentication|rechazados|invalid credentials|auth.*fail|login/i.test(t)) return 'El usuario o la contraseña del buzón no valen.';
  if (/cert|self[- ]signed|tls|ssl/.test(t)) return 'El certificado TLS del servidor no es válido.';
  return String((e && e.message) || e || 'Error desconocido');
}

/** La contraseña del buzón externo, descifrada con la clave del servidor. */
export function claveDeConfig(almacen, cfg) {
  if (!cfg || !cfg.claveCifrada) return '';
  try {
    return almacen.cifrador.descifrar(Buffer.from(String(cfg.claveCifrada), 'base64')).toString('utf8');
  } catch { return ''; }
}

/* ------------------------------------------------------------------ IMAP */
async function abrirImap(cfg, estado) {
  const { ImapFlow } = await import('imapflow');
  const puerto = Number(cfg.puerto) || (cfg.tls === false ? 143 : 993);
  const cliente = new ImapFlow({
    host: cfg.servidor, port: puerto, secure: cfg.tls !== false,
    auth: { user: cfg.usuario, pass: cfg.clave || '' }, logger: false,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 20000,
  });
  await cliente.connect();
  const bloqueo = await cliente.getMailboxLock(cfg.carpeta || 'INBOX');
  try {
    const desde = Math.max(0, Number(estado.ultimoUid) || 0);
    const encontrados = await cliente.search({ uid: desde > 0 ? `${desde + 1}:*` : '1:*' }, { uid: true });
    /* Como mucho 200 por tanda: si el buzón ya traía mucha historia, no se carga entera de golpe. */
    const uids = (Array.isArray(encontrados) ? encontrados : []).filter((u) => Number(u) > desde)
      .sort((a, b) => a - b).slice(-200);
    const mensajes = [];
    for (const uid of uids) {
      const m = await cliente.fetchOne(String(uid), { source: true }, { uid: true });
      if (m && m.source) mensajes.push({ uid, crudo: Buffer.from(m.source) });
    }
    return {
      mensajes,
      async purgar(uid) {
        await cliente.messageFlagsAdd(String(uid), ['\\Deleted'], { uid: true });
        await cliente.messageDelete(String(uid), { uid: true });
      },
      async cerrar() {
        try { bloqueo.release(); } catch { /* ya suelto */ }
        try { await cliente.logout(); } catch { /* ya cerrado */ }
      },
    };
  } catch (e) {
    try { bloqueo.release(); } catch { /* nada */ }
    try { await cliente.logout(); } catch { /* nada */ }
    throw e;
  }
}

/* ------------------------------------------------------------------ POP3 */
function conectarPop3(cfg) {
  return new Promise((resolve, reject) => {
    const puerto = Number(cfg.puerto) || (cfg.tls === false ? 110 : 995);
    const seguro = cfg.tls !== false;
    const socket = seguro
      ? tls.connect({ host: cfg.servidor, port: puerto, servername: cfg.servidor })
      : net.connect({ host: cfg.servidor, port: puerto });
    socket.setTimeout(8000, () => socket.destroy(new Error('POP3: tiempo agotado')));
    const listo = seguro ? 'secureConnect' : 'connect';
    socket.once('error', reject);
    socket.once(listo, () => { socket.removeListener('error', reject); resolve(socket); });
  });
}

/** Lee líneas CRLF de un socket y guarda los bytes tal cual (los adjuntos son binarios). */
function lectorPop3(socket) {
  let acumulado = Buffer.alloc(0);
  const cola = [];
  let despertar = null;
  let roto = null;
  socket.on('data', (d) => {
    acumulado = Buffer.concat([acumulado, d]);
    let i;
    while ((i = acumulado.indexOf('\r\n')) >= 0) {
      cola.push(acumulado.subarray(0, i));
      acumulado = acumulado.subarray(i + 2);
      if (despertar) { const f = despertar; despertar = null; f(); }
    }
  });
  socket.on('error', (e) => { roto = e; if (despertar) { const f = despertar; despertar = null; f(); } });
  socket.on('close', () => { if (!roto) roto = new Error('POP3: conexión cerrada'); if (despertar) { const f = despertar; despertar = null; f(); } });
  const linea = async () => {
    while (!cola.length && !roto) await new Promise((r) => { despertar = r; });
    if (cola.length) return cola.shift();
    throw roto;
  };
  const multinea = async () => {
    const trozos = [];
    for (;;) {
      const l = await linea();
      if (l.length === 1 && l[0] === 46) break;   // «.» final
      trozos.push(l[0] === 46 ? l.subarray(1) : l);
      trozos.push(Buffer.from('\r\n'));
    }
    return Buffer.concat(trozos);
  };
  const cmd = async (texto) => {
    socket.write(`${texto}\r\n`);
    const l = await linea();
    const s = l.toString('latin1');
    return { ok: s.startsWith('+OK'), texto: s, linea: l };
  };
  return { linea, multinea, cmd };
}

async function abrirPop3(cfg, estado) {
  const socket = await conectarPop3(cfg);
  const lec = lectorPop3(socket);
  const saludo = (await lec.linea()).toString('latin1');
  if (!saludo.startsWith('+OK')) { socket.destroy(); throw new Error('POP3: saludo inesperado'); }
  const usuario = await lec.cmd(`USER ${cfg.usuario}`);
  if (!usuario.ok) { socket.destroy(); throw new Error('POP3: usuario rechazado'); }
  const clave = await lec.cmd(`PASS ${cfg.clave || ''}`);
  if (!clave.ok) { socket.destroy(); throw new Error('POP3: usuario o contraseña rechazados'); }
  const uidl = await lec.cmd('UIDL');
  if (!uidl.ok) { socket.destroy(); throw new Error('POP3: el buzón no admite UIDL'); }
  /* UIDL es multinea: cmd ya leyó la línea +OK; el resto va hasta el «.» final. */
  const lista = await lec.multinea();
  const numeros = new Map();
  for (const l of lista.toString('latin1').split('\r\n')) {
    const [n, u] = l.trim().split(/\s+/);
    if (n && u) numeros.set(u, Number(n));
  }
  const vistos = new Set(estado.uidls || []);
  const mensajes = [];
  for (const [uid, n] of numeros) {
    if (vistos.has(uid)) continue;
    const cab = await lec.cmd(`RETR ${n}`);
    if (!cab.ok) continue;
    const crudo = await lec.multinea();
    mensajes.push({ uid, crudo });
  }
  return {
    mensajes,
    async purgar(uid) {
      const n = numeros.get(uid);
      if (n) await lec.cmd(`DELE ${n}`);
    },
    async cerrar() {
      try { await lec.cmd('QUIT'); } catch { /* nada */ }
      socket.destroy();
    },
  };
}

/** Abre la sesión real (IMAP o POP3 según la configuración). */
export async function abrirSesion(cfg, estado) {
  return cfg.modo === 'pop3' ? abrirPop3(cfg, estado) : abrirImap(cfg, estado);
}

export const transporteCorreo = { abrir: abrirSesion };

/* --------------------------------------------------------------- reparto */
/** Guarda un mensaje parseado en el buzón de cada destinatario que exista en el servidor. */
async function entregarMensaje({ almacen, config, crudo, cuotaBase }) {
  const res = { entregados: 0, descartados: 0, duplicados: 0, sinEspacio: 0, destinatarios: [], error: '' };
  const buffer = Buffer.isBuffer(crudo) ? crudo : Buffer.from(crudo);
  if (buffer.length > MAX_MENSAJE) {
    res.error = `mensaje demasiado grande (${buffer.length} bytes)`;
    res.descartados += 1;
    return res;
  }
  const correo = await simpleParser(buffer);
  const cabeceras = correo.headers instanceof Map ? correo.headers : new Map();
  const dominio = correoDe(config.dominio).split(':')[0];
  const locales = new Set();
  for (const dir of direccionesDe(correo, cabeceras)) {
    const [local, dom] = dir.split('@');
    if (!local || !dom) continue;
    if (dominio && dom !== dominio) continue;
    locales.add(local);
  }
  if (!locales.size) { res.descartados += 1; return res; }

  const tamano = buffer.length;
  const clave = String(correo.messageId || createHash('sha256').update(buffer).digest('hex'));
  const fecha = correo.date instanceof Date && !Number.isNaN(correo.date.getTime())
    ? correo.date.toISOString() : new Date().toISOString();
  const adjuntos = (correo.attachments || []).map((a) => ({
    nombre: a.filename || 'adjunto',
    tipo: a.contentType || 'application/octet-stream',
    tamano: Number(a.size) || (a.content ? a.content.length : 0),
    datos: Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content || ''),
  }));
  const html = correo.html == null || correo.html === false ? null : String(correo.html);

  for (const local of locales) {
    const cuenta = await almacen.usuario(local);
    if (!cuenta || cuenta.activo === false) { res.descartados += 1; continue; }
    const cuota = cuenta.cuota != null ? Number(cuenta.cuota) : Number(cuotaBase) || 0;
    if (cuota > 0) {
      const usado = await almacen.totalUsado(local);
      if (usado + tamano > cuota) { res.sinEspacio += 1; continue; }
    }
    const guardado = await almacen.guardarCorreo({
      usuario: local, id: randomBytes(8).toString('hex'), clave,
      de: (correo.from && (correo.from.text || (correo.from.value && correo.from.value[0] && correo.from.value[0].address))) || '',
      para: direccionesDe({ to: correo.to }, null),
      cc: direccionesDe({ cc: correo.cc }, null),
      asunto: correo.subject || '(sin asunto)',
      fecha, recibido: new Date().toISOString(), tamano,
      texto: correo.text || '', html, adjuntos,
    });
    if (guardado && guardado.duplicado) res.duplicados += 1;
    else { res.entregados += 1; res.destinatarios.push(local); }
  }
  return res;
}

/** Recoge el correo pendiente de la cuenta externa y lo reparte. Guarda el resultado en la config. */
export async function recogerCorreo(almacen, { transporte = transporteCorreo, dominio = '', cuotaBase = 0, limiteApertura = 15000 } = {}) {
  const cfg = await almacen.configCorreo();
  const resumen = {
    fecha: new Date().toISOString(), activo: true, recibidos: 0, entregados: 0,
    descartados: 0, duplicados: 0, sinEspacio: 0, errores: 0, error: '', errorDetalle: '',
    destinatarios: [],
  };
  if (!cfg || !cfg.activo || !cfg.servidor || !cfg.usuario) {
    return { ...resumen, activo: false, error: 'sin-configurar' };
  }
  const config = { ...cfg, clave: claveDeConfig(almacen, cfg), dominio: dominio || cfg.dominio || '' };
  const estado = { ultimoUid: Number(cfg.ultimoUid) || 0, uidls: Array.isArray(cfg.uidls) ? [...cfg.uidls] : [] };
  let sesion = null;
  /* La apertura no puede dejar la petición colgada: si el servidor no contesta, se corta y se avisa. */
  const conLimite = (promesa, ms) => {
    let reloj = null;
    const corte = new Promise((_, rechazar) => {
      reloj = setTimeout(() => rechazar(new Error('tiempo agotado')), ms);
    });
    return Promise.race([promesa, corte]).finally(() => clearTimeout(reloj));
  };
  try {
    sesion = await conLimite(transporte.abrir(config, estado), limiteApertura);
    for (const m of sesion.mensajes || []) {
      resumen.recibidos += 1;
      try {
        const r = await entregarMensaje({ almacen, config, crudo: m.crudo, cuotaBase });
        resumen.entregados += r.entregados;
        resumen.descartados += r.descartados;
        resumen.duplicados += r.duplicados;
        resumen.sinEspacio += r.sinEspacio;
        if (r.error) resumen.error = r.error;
        for (const d of r.destinatarios) if (!resumen.destinatarios.includes(d)) resumen.destinatarios.push(d);
        if (config.borrar && !r.error) await sesion.purgar(m.uid).catch(() => {});
        if (config.modo === 'pop3') estado.uidls.push(String(m.uid));
        else if (Number(m.uid) > estado.ultimoUid) estado.ultimoUid = Number(m.uid);
      } catch (e) {
        resumen.errores += 1;
        resumen.error = errorLegible(e);
        resumen.errorDetalle = String(e.message || e);
      }
    }
  } catch (e) {
    resumen.error = errorLegible(e);
    resumen.errorDetalle = String(e.message || e);
  } finally {
    if (sesion && typeof sesion.cerrar === 'function') await sesion.cerrar().catch(() => {});
  }
  if (estado.uidls.length > 2000) estado.uidls = estado.uidls.slice(-2000);
  await almacen.guardarConfigCorreo({
    ...cfg, ultimoUid: estado.ultimoUid, uidls: estado.uidls,
    ultimaRecogida: resumen.fecha, ultimoResultado: resumen,
  });
  return resumen;
}
