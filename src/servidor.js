/** RemoteMongo — servidor remoteStorage sobre MongoDB.
 *
 *  Primera vez: asistente de instalación para la ruta de Mongo, el dominio
 *  y la cuenta de administración. Después: entrar / crear cuenta / panel de usuario, y un
 *  panel de administración que solo ve metadatos (apps y espacio), nunca el contenido.
 */

import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { Binary, EJSON } from 'bson';
import { zipSync, unzipSync } from 'fflate';
import { AlmacenMongo, AlmacenMemoria, normal } from './store.js';
import { analizarScopes, permite } from './scopes.js';
import {
  claveCorrecta, crearSal, direccionValida, espacioValido, hashClave, nuevoToken, partirDireccion,
  permisosLegibles, pkceCorrecto, usuarioValido,
} from './cuentas.js';
import { cookieDe, crearSesion, leerSesion, unirCookies } from './sesiones.js';
import {
  almacenDeRetos, comprobarAcceso, comprobarRegistro, datosDePeticion, opcionesDeAcceso, opcionesDeRegistro,
  opcionesDeAlta,
} from './passkeys.js';
import { fusionarTexto } from './mezcla.js';
import {
  ErrorGateway, METODOS, gatewayVacio, normalizarGateway, operacionDe, metodosDe,
  urlDestino, cabecerasDestino, listaDeEndpoints, aclDe, permiteAcceso,
} from './gateway.js';
import { recogerCorreo, transporteCorreo, errorLegible } from './correo.js';
import {
  guardarAjustes, guardarInstalacion, leerInstalacion, claveDeCifrado, normalizarRutaBase, CUOTA_BASE, dirCopias,
} from './instalacion.js';
import { crearCifrador, nuevaClave } from './cifrado.js';
import {
  alta, altaConPasskey, appDatos, appDetalle, appDocumentos, buzon, buzonCorreo, carpetasDeAlmacen, copiasAdmin, correoAdmin, avisoPagina, BOTON_PASSKEY, datos, documento, entrar,
  almacenesPagina, fichaApp, misAppsPagina,
  grupos as paginaGrupos, ponerVersionCss,
  instalar,
  misApps, panelAdmin, panelUsuario,
  passkeys as paginaPasskeys, permiso, recuperar, recordar, SCRIPT_PASSKEY,
  redirigir, respuesta,
  registro,
} from './paginas.js';

/** Versión del paquete, para /salud y la cabecera del panel. */
const ARRANQUE = new Date().toISOString();
const VERSION = (() => {
  try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; }
  catch { return 'desconocida'; }
})();

/* el CSS se pide con la versión, para no servir una hoja vieja desde la caché */
ponerVersionCss(VERSION);

const CABECERAS_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, DELETE, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match, Origin, X-Requested-With',
  'Access-Control-Expose-Headers': 'ETag, Content-Length, Content-Type',
  'Access-Control-Max-Age': '86400',
  /* Chrome no deja que una web pública (GitHub Pages) hable con una dirección privada
     (Tailscale, 100.64/10) salvo que el servidor lo declare en el preflight. Sin esto,
     conectar desde el móvil o desde una ventana nueva daba «failed to fetch». */
  'Access-Control-Allow-Private-Network': 'true',
};

const CABECERAS_GATEWAY = {
  ...CABECERAS_CORS,
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Origin, X-Requested-With',
};

function json(res, codigo, datos, extra = {}) {
  const cuerpo = JSON.stringify(datos);
  res.writeHead(codigo, {
    ...CABECERAS_CORS, 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(cuerpo), ...extra,
  });
  res.end(cuerpo);
}

async function leerCuerpo(req, limite = 8 * 1024 * 1024) {
  const trozos = [];
  let total = 0;
  for await (const t of req) {
    total += t.length;
    if (total > limite) throw new Error('demasiado grande');
    trozos.push(t);
  }
  return Buffer.concat(trozos);
}

const form = (cuerpo) => Object.fromEntries(new URLSearchParams(cuerpo.toString('utf8')));

/** Ruta de instalación del formulario, saneada: «remotemongo/» → «/remotemongo». */
function rutaValida(valor) {
  const v = String(valor ?? '').trim();
  if (!v || v === '/') return '';
  return normalizarRutaBase(`/${v.replace(/^\/+/, '').replace(/\/+$/, '')}`);
}

/**
 * @param {object} opciones
 * @param {object} opciones.almacen            almacén listo (memoria en las pruebas)
 * @param {object} opciones.config             {configurado, dominio, https, registroAbierto, secreto, mongoUrl, mongoDb}
 * @param {function} [opciones.conectarMongo]  async (url, db) => almacén (solo para la instalación)
 */
/* ------------------------------------------------------------ copias de seguridad */
/** Pasa los Buffer a Binary: así EJSON los guarda y los devuelve tal cual. */
const aBson = (v) => {
  if (Buffer.isBuffer(v)) return new Binary(v);
  if (Array.isArray(v)) return v.map(aBson);
  if (v && typeof v === 'object' && !(v instanceof Date) && !v._bsontype) {
    const o = {};
    for (const k of Object.keys(v)) o[k] = aBson(v[k]);
    return o;
  }
  return v;
};

const nombreDeCopia = (d = new Date()) => `remotemongo-${d.toISOString().replace(/[:.]/g, '-')}.json`;

/** Copia completa: la base tal cual (cifrada) más la clave que descifra. Se guardan 10. */
export async function crearCopiaCompleta(almacen) {
  const dir = dirCopias();
  mkdirSync(dir, { recursive: true });
  const inst = leerInstalacion();
  const copia = {
    formato: 'remotemongo-copia', version: 1, fecha: new Date().toISOString(),
    dominio: inst.dominio || '', claveCifrado: inst.claveCifrado || '',
    datos: await almacen.volcadoCrudo(),
  };
  const nombre = nombreDeCopia();
  writeFileSync(path.join(dir, nombre), EJSON.stringify(aBson(copia), { relaxed: false }), { mode: 0o600 });
  const todas = readdirSync(dir).filter((f) => /^remotemongo-.*\.json$/.test(f)).sort();
  for (const vieja of todas.slice(0, Math.max(0, todas.length - 10))) {
    try { unlinkSync(path.join(dir, vieja)); } catch { /* da igual */ }
  }
  return { nombre, fecha: copia.fecha };
}

export function listarCopias() {
  try {
    return readdirSync(dirCopias())
      .filter((f) => /\.json$/.test(f))
      .sort().reverse()
      .map((f) => {
        const s = statSync(path.join(dirCopias(), f));
        return { nombre: f, tamano: s.size, fecha: s.mtime.toISOString() };
      });
  } catch { return []; }
}

/** Restaura una copia entera; si trae otra clave, se adopta (y hay que reiniciar). */
export async function restaurarTextoDeCopia(almacen, texto) {
  let obj;
  try { obj = EJSON.parse(String(texto)); } catch { throw new Error('el fichero no es una copia válida'); }
  if (!obj || obj.formato !== 'remotemongo-copia' || !obj.datos) {
    throw new Error('no parece una copia de RemoteMongo');
  }
  await almacen.restaurarCrudo(obj.datos);
  let clave = false;
  const inst = leerInstalacion();
  if (obj.claveCifrado && obj.claveCifrado !== inst.claveCifrado) {
    guardarAjustes({ claveCifrado: obj.claveCifrado });
    clave = true;
  }
  return { fecha: obj.fecha || '', documentos: (obj.datos.documentos || []).length, clave };
}

/** Al arrancar y cada pocas horas: si no hay copia de los últimos RM_COPIAS_DIAS (7), se hace. */
export async function copiaSiToca(almacen) {
  const dias = Number(process.env.RM_COPIAS_DIAS || 7);
  const copias = listarCopias();
  const ultima = copias.length ? new Date(copias[0].fecha).getTime() : 0;
  if (Date.now() - ultima >= dias * 24 * 3600 * 1000) {
    const r = await crearCopiaCompleta(almacen);
    console.log(`remotemongo: copia de seguridad ${r.nombre}`);
  }
}

export function crearServidor({ almacen, config, conectarMongo = null, reiniciar = null, correoTransporte = null }) {
  const transporteDeCorreo = correoTransporte || transporteCorreo;
  const codigos = new Map();
  const ajustes = {
    ...config,
    dominio: config.dominio || `localhost:${config.puerto || 8790}`,
    cuotaBase: Number(config.cuotaBase) || CUOTA_BASE,
    rutaBase: normalizarRutaBase(config.rutaBase),
  };
  /* El nombre por el que te preguntan. Así el mismo servidor vale por Tailscale
     (hermenegildohome.tail0b719f.ts.net) y por el proxy público (remotemongo.eines.net):
     el webfinger anuncia el que se ha usado, y cada cliente sigue su camino. */
  /* Nombre por el que llega la petición. Los proxys suelen reescribir Host con la dirección
     interna y dejar el nombre de verdad en X-Forwarded-Host: se prefieren esos. */
  const nombrePublico = (req) => {
    const cabeceras = (req && req.headers) || {};
    const reenviado = String(cabeceras['x-forwarded-host'] || '').split(',')[0].trim();
    if (reenviado) return reenviado;
    const propio = String(cabeceras.host || '').trim();
    return propio;
  };

  /** https si lo dice el proxy (X-Forwarded-Proto) o si la instalación se declaró https. */
  const protocoloDe = (req) => {
    const dicho = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (dicho === 'http') return 'http';
    if (dicho === 'https') return 'https';
    return ajustes.https ? 'https' : 'http';
  };

  const conElOtroProtocolo = async (fn, opciones) => {
    try {
      return await fn(opciones);
    } catch (e) {
      const mensaje = String(e?.message || '');
      const soloProtocolo = /response origin/i.test(mensaje) && /https?:\/\//i.test(mensaje);
      if (!soloProtocolo || !opciones.ajustes) throw e;
      const otro = { ...opciones.ajustes, https: !opciones.ajustes.https };
      console.warn('passkey: el origen no cuadraba; se reintenta como',
        otro.https ? 'https' : 'http', '·', mensaje);
      return fn({ ...opciones, ajustes: otro });
    }
  };

  const base = (req) => {
    const pedido = nombrePublico(req);
    const bueno = /^[a-z0-9.-]+(:\d+)?$/i.test(pedido) ? pedido : '';
    return `${protocoloDe(req)}://${bueno || ajustes.dominio}`;
  };
  /** Ruta de instalación normalizada: '' (raíz) o algo como '/remotemongo'. */
  const raiz = () => normalizarRutaBase(ajustes.rutaBase);
  /** URL interna con la ruta de instalación delante. */
  const con = (ruta) => `${raiz()}${ruta}`;

  /** Quién es el dueño de una dirección: una cuenta o un grupo compartido. */
  async function resolverDuenio(direccion) {
    const { cuenta: nombre, espacio } = partirDireccion(direccion || '');
    if (!nombre) return null;
    const usuario = await almacen.usuario(nombre);
    if (usuario) {
      return { tipo: 'usuario', nombre, espacio, espacios: usuario.espacios || [], cuenta: usuario };
    }
    const grupo = await almacen.grupo(nombre);
    if (!grupo) return null;
    const almacenes = Object.keys(grupo.almacenes || {});
    return {
      tipo: 'grupo', nombre, espacio, grupo,
      espacios: almacenes,
      cuenta: {
        usuario: grupo.nombre, rol: 'grupo', espacios: almacenes,
        creador: grupo.creador, miembros: grupo.miembros || [],
      },
    };
  }

  /** Almacén de un grupo al que pertenezco: devuelve su dirección y mi permiso. */
  async function almacenDeGrupo(cuenta, grupo, espacio) {
    if (!grupo) return null;
    const esp = String(espacio || '').toLowerCase();
    const grupoDoc = await almacen.grupo(grupo);
    if (!grupoDoc || !(grupoDoc.almacenes || {})[esp]) return null;
    if (grupoDoc.tipo === 'app') {
      /* En las apps no hay miembros: manda el permiso del almacén. */
      const permisoApp = await almacen.permisoEnAlmacen(grupo, esp, cuenta.usuario);
      if (!permisoApp) return null;
      return { dir: esp ? `${grupo}+${esp}` : grupo, permiso: permisoApp, nombre: grupo };
    }
    if (!(await almacen.esMiembro(grupo, cuenta.usuario))) return null;
    const dir = esp ? `${grupo}+${esp}` : grupo;
    const permiso = await almacen.permisoEnAlmacen(grupo, esp, cuenta.usuario);
    return { dir, permiso, nombre: grupo };
  }

  /** Si un documento no está en mi almacén, puede estar en el de un grupo al que pertenezco. */
  async function buscarEnMisGrupos(cuenta, rutaDoc) {
    const encontrados = [];
    for (const g of await almacen.gruposDe(cuenta.usuario)) {
      for (const espacio of Object.keys(g.almacenes || {})) {
        const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
        if (await almacen.leer(dir, rutaDoc)) encontrados.push({ grupo: g.nombre, espacio });
      }
    }
    return encontrados;
  }

  /** Cuota que se le aplica a una cuenta: la suya si la tiene, si no la base del servidor. */
  const cuotaDe = async (direccion) => {
    const { cuenta, espacio } = partirDireccion(direccion);
    const cuentaDoc = await almacen.usuario(cuenta);
    if (cuentaDoc) return cuentaDoc.cuota != null ? Number(cuentaDoc.cuota) : ajustes.cuotaBase;
    const grupo = await almacen.grupo(cuenta);
    if (grupo) {
      const suyo = (grupo.almacenes || {})[espacio || ''];
      if (suyo && suyo.cuota != null) return Number(suyo.cuota);
      if (grupo.cuota != null) return Number(grupo.cuota);
    }
    return ajustes.cuotaBase;
  };

  /** Nombre legible: host + ruta, para separar varias apps del mismo dominio (Pages). */
  function etiquetaDeApp(app, redirect) {
    const nombre = String(app || 'app');
    let destino = null;
    try { destino = new URL(String(redirect || '')); } catch { /* sin vuelta válida */ }
    let origen = null;
    try { origen = new URL(nombre).origin; } catch { /* no es una URL */ }

    if (destino && (!origen || destino.origin === origen)) {
      const camino = destino.pathname.replace(/\/+$/, '');
      return camino ? `${destino.host}${camino}` : destino.host;
    }
    if (destino) return `${destino.host}${destino.pathname.replace(/\/+$/, '')}`;
    try { return new URL(nombre).host; } catch { return nombre; }
  }

  /** Nombre genérico a partir del navegador, para proponerlo en el permiso. */
  function nombreDeDispositivo(ua) {
    const t = String(ua || '');
    if (/iPhone/i.test(t)) return 'iPhone';
    if (/iPad/i.test(t)) return 'iPad';
    if (/Android/i.test(t)) return 'Android';
    if (/Windows/i.test(t)) return 'Windows';
    if (/Macintosh|Mac OS X/i.test(t)) return 'Mac';
    if (/CrOS/i.test(t)) return 'Chromebook';
    if (/Linux/i.test(t)) return 'Linux';
    return 'dispositivo';
  }

  /** Propone un nombre libre para esa persona: Android, Android 2, Android 3… */
  function sugerirDispositivo(tokens, ua) {
    const base = nombreDeDispositivo(ua);
    const usados = new Set((tokens || []).map((t) => String(t.dispositivo || '').toLowerCase()));
    if (!usados.has(base.toLowerCase())) return base;
    for (let n = 2; n < 100; n += 1) {
      if (!usados.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
    }
    return base;
  }

  /** Una app puede tener varias conexiones (móvil, PC…): una sola fila por app y permiso. */
  /** Módulo en el que escribe una app: su scope, o el único que haya en el almacén. */
  function moduloDeApp(app, scope, modulos) {
    const delScope = String(scope || '').split(':')[0];
    if (delScope && delScope !== '*' && modulos.includes(delScope)) return delScope;
    const nombre = String(app || '').toLowerCase();
    const porNombre = modulos.find((m) => nombre.includes(m));
    if (porNombre) return porNombre;
    if (modulos.length === 1) return modulos[0];
    if (modulos.includes(delScope)) return delScope;
    return '';
  }

  /** Nombre corto para la app: si es una URL, su host; si no, tal cual. */
  function nombreDeApp(app) {
    const texto = String(app || 'app');
    try {
      const u = new URL(texto);
      return u.hostname;
    } catch { return texto; }
  }

  /** Ruta de la app dentro de su dominio: dos apps del mismo host se distinguen por aquí. */
  function rutaDeApp(app) {
    try {
      const u = new URL(String(app || ''));
      const ruta = u.pathname.replace(/\/$/, '');
      return ruta === '' ? '' : ruta;
    } catch { return ''; }
  }

  function agruparApps(apps, modulos = []) {
    const mapa = new Map();
    for (const a of apps || []) {
      const clave = [a.app, a.scope, a.etiqueta || ''].join('|');
      let grupo = mapa.get(clave);
      if (!grupo) {
        grupo = {
          app: a.app, nombre: a.etiqueta || nombreDeApp(a.app), scope: a.scope,
          ids: [], conexiones: [], creado: a.creado, n: 0,
        };
        mapa.set(clave, grupo);
      }
      grupo.ids.push(a.id);
      grupo.conexiones.push({
        id: a.id, creado: a.creado, dispositivo: a.dispositivo || '',
        aprobadoPor: a.aprobadoPor || '',
      });
      grupo.n += 1;
      if (a.creado && (!grupo.creado || a.creado > grupo.creado)) grupo.creado = a.creado;
    }
    for (const g of mapa.values()) g.modulo = moduloDeApp(g.app, g.scope, modulos);
    return [...mapa.values()].sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es'));
  }

  /** Todas las apps de la cuenta, con el desglose por almacén. */
  async function appsDeCuenta(cuenta) {
    const nombres = ['', ...(cuenta.espacios || [])];
    const porApp = new Map();
    const nombreDe = new Map();

    for (const e of nombres) {
      const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
      const listado = await almacen.listadoDe(dir);
      const resumen = await almacen.resumenMetadatos(dir);
      for (const a of agruparApps(resumen.apps, [...new Set(listado.map((d) => String(d.path).split('/')[0]))])) {
        if (a.modulo) nombreDe.set(a.modulo, a.nombre);
      }
      const agrupado = new Map();
      for (const d of listado) {
        const modulo = String(d.path).split('/')[0];
        const fila = agrupado.get(modulo) || { documentos: 0, bytes: 0, ultimo: '' };
        fila.documentos += 1;
        fila.bytes += d.tamano || 0;
        if (d.fecha && (!fila.ultimo || d.fecha > fila.ultimo)) fila.ultimo = d.fecha;
        agrupado.set(modulo, fila);
      }
      for (const [modulo, fila] of agrupado) {
        const app = porApp.get(modulo) || {
          modulo, nombre: nombreDe.get(modulo) || modulo, documentos: 0, bytes: 0, ultimo: '', almacenes: [],
        };
        app.documentos += fila.documentos;
        app.bytes += fila.bytes;
        if (fila.ultimo && (!app.ultimo || fila.ultimo > app.ultimo)) app.ultimo = fila.ultimo;
        app.almacenes.push({
          espacio: e, etiqueta: e || 'por defecto', direccion: `${dir}@${ajustes.dominio}`,
          documentos: fila.documentos, bytes: fila.bytes,
        });
        porApp.set(modulo, app);
      }
      // los almacenes sin datos de esa app también cuentan como destino posible
      for (const [modulo, app] of porApp) {
        if (!app.almacenes.some((x) => x.espacio === e)) {
          app.almacenes.push({
            espacio: e, etiqueta: e || 'por defecto', direccion: `${dir}@${ajustes.dominio}`, documentos: 0, bytes: 0,
          });
        }
      }
    }

    for (const app of porApp.values()) {
      app.almacenes.sort((x, y) => x.etiqueta.localeCompare(y.etiqueta, 'es'));
      if (!app.nombre || app.nombre === app.modulo) {
        const conNombre = [...nombreDe.entries()].find(([m]) => m === app.modulo);
        if (conNombre) app.nombre = conNombre[1];
      }
    }
    return [...porApp.values()].sort((a, b) => b.documentos - a.documentos);
  }


  /** Un token puede traer varios scopes: «recipes:rw groceries:rw». */
  function scopesDeToken(token) {
    const crudo = String(token.scope || '').trim();
    if (!crudo) return [];
    return crudo.split(/\s+/).map((trozo) => {
      const i = trozo.lastIndexOf(':');
      if (i <= 0) return { carpeta: trozo, permiso: 'r' };
      return { carpeta: trozo.slice(0, i) || '*', permiso: trozo.slice(i + 1) || 'r' };
    }).filter((x) => x.carpeta);
  }

  /** Por carpeta: cada scope es una carpeta, y dentro las apps que la piden. */
  async function carpetasDelPanel(cuenta) {
    const nombres = ['', ...(cuenta.espacios || [])];
    const carpetas = new Map();
    const asegura = (nombre) => {
      let c = carpetas.get(nombre);
      if (!c) {
        c = { carpeta: nombre, permisos: [], apps: new Map(), almacenes: [], documentos: 0, bytes: 0, ultimo: '' };
        carpetas.set(nombre, c);
      }
      return c;
    };

    for (const e of nombres) {
      const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
      const etiqueta = e || 'por defecto';
      const direccion = `${dir}@${ajustes.dominio}`;
      const listado = await almacen.listadoDe(dir);
      const tokens = await almacen.listarTokens(dir);

      const modulos = new Map();
      for (const d of listado) {
        const modulo = String(d.path).split('/')[0];
        const fila = modulos.get(modulo) || { documentos: 0, bytes: 0 };
        fila.documentos += 1;
        fila.bytes += d.tamano || 0;
        modulos.set(modulo, fila);
      }

      for (const [modulo, datos] of modulos) {
        const c = asegura(modulo);
        c.almacenes.push({ espacio: e, etiqueta, direccion, documentos: datos.documentos, bytes: datos.bytes });
        c.documentos += datos.documentos;
        c.bytes += datos.bytes;
      }

      for (const t of tokens) {
        for (const { carpeta, permiso } of scopesDeToken(t)) {
          const c = asegura(carpeta === '*' ? 'todo' : carpeta);
          if (permiso && !c.permisos.includes(permiso)) c.permisos.push(permiso);
          if (!c.almacenes.some((a) => a.espacio === e)) {
            c.almacenes.push({ espacio: e, etiqueta, direccion, documentos: 0, bytes: 0 });
          }
          const clave = String(t.app || t.etiqueta || 'app');
          const app = c.apps.get(clave) || {
            app: t.app, nombre: t.etiqueta || nombreDeApp(t.app), ruta: rutaDeApp(t.app),
            permiso: '', dispositivos: [], creado: t.creado,
          };
          if (permiso === 'rw') app.permiso = 'rw';
          else if (!app.permiso) app.permiso = permiso;
          app.dispositivos.push({
            id: t.id, dispositivo: t.dispositivo || '', creado: t.creado,
            scope: `${carpeta}:${permiso}`, etiqueta, espacio: e,
          });
          if (t.creado && (!app.creado || t.creado < app.creado)) app.creado = t.creado;
          if (t.creado && (!c.ultimo || t.creado > c.ultimo)) c.ultimo = t.creado;
          c.apps.set(clave, app);
        }
      }
    }

    return [...carpetas.values()].map((c) => ({
      ...c,
      apps: [...c.apps.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es')),
      almacenes: c.almacenes.sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')),
    })).sort((a, b) => String(a.carpeta).localeCompare(String(b.carpeta), 'es'));
  }

  /** Por app: qué carpetas pide, con qué permiso, y en qué almacenes tiene datos. */
  async function appsDelPanel(cuenta) {
    const nombres = ['', ...(cuenta.espacios || [])];
    const apps = new Map();

    for (const e of nombres) {
      const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
      const etiqueta = e || 'por defecto';
      const direccion = `${dir}@${ajustes.dominio}`;
      const listado = await almacen.listadoDe(dir);
      const tokens = await almacen.listarTokens(dir);

      const modulos = new Map();
      for (const d of listado) {
        const modulo = String(d.path).split('/')[0];
        const fila = modulos.get(modulo) || { documentos: 0, bytes: 0 };
        fila.documentos += 1;
        fila.bytes += d.tamano || 0;
        modulos.set(modulo, fila);
      }

      for (const t of tokens) {
        const clave = String(t.app || t.etiqueta || 'app');
        const app = apps.get(clave) || {
          app: t.app, nombre: t.etiqueta || nombreDeApp(t.app), ruta: rutaDeApp(t.app),
          carpetas: [], almacenes: [], dispositivos: [], documentos: 0, bytes: 0, ultimo: '',
        };
        for (const { carpeta, permiso } of scopesDeToken(t)) {
          const nombre = carpeta === '*' ? 'todo' : carpeta;
          const fila = app.carpetas.find((x) => x.carpeta === nombre);
          if (fila) {
            if (permiso === 'rw') fila.permiso = 'rw';
          } else {
            app.carpetas.push({ carpeta: nombre, permiso });
          }
        }
        if (!app.almacenes.some((a) => a.espacio === e)) {
          app.almacenes.push({ espacio: e, etiqueta, direccion, documentos: 0, bytes: 0 });
        }
        app.dispositivos.push({
          id: t.id, dispositivo: t.dispositivo || '', creado: t.creado,
          scope: String(t.scope || ''), etiqueta, espacio: e,
        });
        if (t.creado && (!app.ultimo || t.creado > app.ultimo)) app.ultimo = t.creado;
        apps.set(clave, app);
      }

      for (const [modulo, datos] of modulos) {
        const fila = [...apps.values()].find((a) => a.carpetas.some((c) => c.carpeta === modulo));
        if (!fila) continue;
        const alm = fila.almacenes.find((a) => a.espacio === e);
        if (alm) { alm.documentos = datos.documentos; alm.bytes = datos.bytes; }
        fila.documentos += datos.documentos;
        fila.bytes += datos.bytes;
      }
    }

    return [...apps.values()].map((a) => ({
      ...a,
      carpetas: a.carpetas.sort((x, y) => x.carpeta.localeCompare(y.carpeta, 'es')),
      almacenes: a.almacenes.sort((x, y) => x.etiqueta.localeCompare(y.etiqueta, 'es')),
      dispositivos: a.dispositivos.sort((x, y) => String(y.creado || '').localeCompare(String(x.creado || ''))),
    })).sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es'));
  }

  /** Datos del panel: la cuenta con todos sus almacenes y lo que ocupa cada uno. */
  async function panelDeCuenta(cuenta) {
    const nombres = ['', ...(cuenta.espacios || [])];
    const espacios = [];
    for (const e of nombres) {
      const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
      const m = await almacen.resumenMetadatos(dir);
      const listado = await almacen.listadoDe(dir);
      const modulos = [...new Set(listado.map((d) => String(d.path).split('/')[0]))];
      const bytesListado = listado.reduce((t, d) => t + (d.tamano || 0), 0);
      espacios.push({
        espacio: e,
        direccion: `${dir}@${ajustes.dominio}`,
        apps: agruparApps(m.apps, modulos),
        categorias: m.categorias,
        documentos: listado.length,
        usado: Math.max(Number(m.totalBytes) || 0, bytesListado),
      });
    }
    const carpetas = await carpetasDelPanel(cuenta);
    const apps = await appsDelPanel(cuenta);
    return {
      usuario: cuenta.usuario,
      rol: cuenta.rol || 'usuario',
      dominio: ajustes.dominio,
      cuota: cuenta.cuota != null ? Number(cuenta.cuota) : ajustes.cuotaBase,
      usado: espacios.reduce((s, e) => s + e.usado, 0),
      espacios,
      carpetas,
      apps,
      almacenes: espacios.map((e) => ({
        espacio: e.espacio, etiqueta: e.espacio || 'por defecto',
        direccion: e.direccion, documentos: e.documentos || 0, bytes: e.usado || 0,
      })),
    };
  }

  /** Usuario de la sesión, comprobado contra la base (y que siga activo). */
  async function sesionDe(req) {
    const s = leerSesion(ajustes.secreto || '', req.headers.cookie);
    if (!s) return null;
    const cuenta = await almacen.usuario(s.usuario);
    if (!cuenta || cuenta.activo === false) return null;
    return cuenta;
  }
  /** Cuenta autenticada en una petición al gateway: sesión del sitio o token Bearer de remoteStorage. */
  async function usuarioDeGateway(req) {
    const sesion = await sesionDe(req);
    if (sesion && sesion.usuario) return sesion.usuario;
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
    if (!token) return '';
    const datos = await almacen.token(token);
    if (!datos) return '';
    const directa = await almacen.usuario(datos.usuario);
    if (directa) return directa.usuario;
    if (datos.aprobadoPor) {
      const aprob = await almacen.usuario(datos.aprobadoPor);
      if (aprob) return aprob.usuario;
    }
    return '';
  }


  const soloAdmin = (u) => Boolean(u && u.rol === 'admin');
  /** Une la cookie principal con las que vengan en extra (antes se pisaban). */
  const conCookie = (valor, extra = {}) => {
    const { 'Set-Cookie': otras, ...resto } = extra;
    return { 'Set-Cookie': unirCookies(valor, otras), ...CABECERAS_CORS, ...resto };
  };

  /* ---------------------------------------------------------------- passkeys */
  const retosPasskey = almacenDeRetos();
  const COOKIE_RETO = 'rm_reto';
  const cookieReto = (valor, borrar = false, protocolo = 'https') => ({
    'Set-Cookie': `${COOKIE_RETO}=${borrar ? '' : valor}; Path=/; HttpOnly; SameSite=Lax; `
      + `Max-Age=${borrar ? 0 : 300}${protocolo === 'https' ? '; Secure' : ''}`,
  });
  const retoDeLaPeticion = (req) => {
    const crudo = String(req.headers.cookie || '');
    const parte = crudo.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE_RETO}=`));
    return parte ? parte.slice(COOKIE_RETO.length + 1) : '';
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, base(req));

    // La ruta de instalación se acepta con prefijo o sin él: así también funciona
    // detrás de un proxy que la quita (tailscale serve --set-path, nginx, etc.).
    const pre = raiz();
    let camino = url.pathname;
    /* ¿la petición traía la ruta de instalación? Tailscale y el proxy la quitan al reenviar.
       Se guarda para anunciar las direcciones tal y como llega la gente: con prefijo por
       /remotemongo y sin él por el dominio propio. */
    const pidioPrefijo = Boolean(pre && (camino.startsWith(`${pre}/`) || camino === pre));
    /* Las passkeys están atadas al dominio desde el que se usan: se toman del Host de la
       petición, para que valgan por Tailscale y por el dominio público. */
    const hostPedido = nombrePublico(req);
    const ajustesWeb = {
      ...ajustes,
      ...(/^[a-z0-9.-]+(:\d+)?$/i.test(hostPedido) ? { dominio: hostPedido } : {}),
      https: protocoloDe(req) === 'https',
    };
    /* Las redirecciones, con el prefijo solo si se llegó con él: por el dominio propio no
       aparece /remotemongo y por Tailscale sí. */
    const ruta = (x) => (pidioPrefijo ? con(x) : x);
    /** La raíz que ven las páginas: sin prefijo si se llegó por el dominio propio. */
    const porTailscale = /\.ts\.net$/i.test(String(req.headers.host || '').split(':')[0]);
    const raizPeticion = (pidioPrefijo || porTailscale) ? pre : '';
    if (pre && camino.startsWith(`${pre}/`)) camino = camino.slice(pre.length);
    else if (pre && camino === pre) camino = '/';

    if (req.method === 'OPTIONS') {
      res.writeHead(204, camino === '/app' || camino.startsWith('/app/') ? CABECERAS_GATEWAY : CABECERAS_CORS);
      return res.end();
    }

    try {
      /* ------------------------------------------------------------- estático */
      // Solo lo que la web necesita: hoja de Tailwind, Vue de reserva y tipografías.
      if (/^\/(tailwind\.css|vue\.global\.prod\.js|fuentes\/[a-z0-9._-]+\.woff2|favicon\.ico|favicon\.svg|apple-touch-icon\.png|icono-(192|512)\.png|manifest\.webmanifest|alta-passkey\.js|importar\.js|carpetas\.js|datos_menu\.js|fontawesome\/css\/all\.min\.css|fontawesome\/webfonts\/fa-(solid-900|regular-400|brands-400)\.woff2)$/.test(camino)) {
        const { readFileSync } = await import('node:fs');
        const tipo = camino.endsWith('.css') ? 'text/css'
          : camino.endsWith('.woff2') ? 'font/woff2'
            : camino.endsWith('.svg') ? 'image/svg+xml'
              : camino.endsWith('.png') ? 'image/png'
                : camino.endsWith('.ico') ? 'image/x-icon'
                  : camino.endsWith('.webmanifest') ? 'application/manifest+json'
                    : 'text/javascript';
        try {
          const contenido = readFileSync(new URL(`../web${camino}`, import.meta.url));
          res.writeHead(200, {
            'Content-Type': `${tipo}${tipo.startsWith('text/') ? '; charset=utf-8' : ''}`,
            'Cache-Control': 'public, max-age=86400',
          });
          return res.end(contenido);
        } catch {
          res.writeHead(404);
          return res.end();
        }
      }

      /* -------------------------------------------------- instalación inicial */
      if (!ajustes.configurado) {
        if (camino === '/instalar' && req.method === 'GET') {
          return respuesta(res, 200, instalar({ raiz: raizPeticion,
            valores: {
              mongoUrl: ajustes.mongoUrl, mongoDb: ajustes.mongoDb,
              dominio: ajustes.dominio, https: ajustes.https, rutaBase: ajustes.rutaBase,
            },
          }));
        }
        if (camino === '/instalar' && req.method === 'POST') {
          const datos = form(await leerCuerpo(req));
          const volver = (error) => respuesta(res, 400, instalar({ raiz: raizPeticion,
            error, valores: { ...datos, rutaBase: datos.rutaBase, https: datos.https === 'on' },
          }));
          if (!datos.mongoUrl || !datos.dominio) return volver('Faltan la ruta de MongoDB o el dominio.');
          if (!usuarioValido(datos.admin)) return volver('Usuario de administración no válido (minúsculas, 2-32 caracteres).');
          if (!datos.clave || String(datos.clave).length < 8) return volver('La contraseña debe tener al menos 8 caracteres.');
          const rutaMal = datos.rutaBase && !/^\/?[a-z0-9][a-z0-9._-]*$/i.test(String(datos.rutaBase).trim().replace(/\/$/, ''));
          if (rutaMal) return volver('La ruta de instalación solo puede llevar letras, números, guiones y puntos (por ejemplo /remotemongo).');
          if (datos.clave !== datos.clave2) return volver('Las dos contraseñas no coinciden.');
          if (!conectarMongo) return volver('Este servidor no puede conectar con MongoDB.');

          let nuevo;
          const clave = nuevaClave();
          try {
            nuevo = await conectarMongo(datos.mongoUrl, datos.mongoDb || 'remotemongo', crearCifrador(clave));
          } catch (err) {
            return volver(`No pude conectar con MongoDB: ${err.message}`);
          }
          const instalacion = guardarInstalacion({
            mongoUrl: datos.mongoUrl,
            mongoDb: datos.mongoDb || 'remotemongo',
            dominio: datos.dominio,
            https: datos.https === 'on',
            puerto: ajustes.puerto,
            claveCifrado: clave,
            rutaBase: rutaValida(datos.rutaBase),
          });
          Object.assign(ajustes, {
            configurado: true, dominio: instalacion.dominio, https: instalacion.https,
            secreto: instalacion.secreto, mongoUrl: datos.mongoUrl, mongoDb: instalacion.mongoDb,
            cifrado: true, rutaBase: instalacion.rutaBase,
          });
          almacen = nuevo;   // desde aquí todo (datos y cuentas) va contra Mongo
          const sal = crearSal();
          await almacen.crearUsuario({
            usuario: String(datos.admin).toLowerCase(), hash: hashClave(datos.clave, sal), sal, rol: 'admin',
          });
          return respuesta(res, 200, instalar({ raiz: raizPeticion, paso: 'hecho' }));
        }
        // sin instalar la ruta aún no se conoce: redirección relativa, que funciona
        // igual en la raíz del dominio que detrás de un montaje con prefijo
        return redirigir(res, ajustes.rutaBase ? con('/instalar') : 'instalar');
      }

      /* ------------------------------------------------------ descubrimiento */
      // WebFinger vive en la raíz del host. Se acepta también «/webfinger» porque
      // algunos proxys (tailscale serve --set-path /.well-known) quitan el prefijo.
      if (camino === '/.well-known/webfinger' || camino === '/webfinger') {
        const recurso = url.searchParams.get('resource') || '';
        const m = /^acct:([a-z0-9._+\-\s]+)@/i.exec(recurso);
        // en la cadena de consulta un «+» sin codificar llega como espacio: se recupera
        const usuario = m ? m[1].trim().toLowerCase().replace(/\s+/g, '+') : '';
        /* Una dirección puede ser de una cuenta o de un grupo compartido
           (dracspadel@dominio): las dos se anuncian igual. */
        const { cuenta: nombreBase } = partirDireccion(usuario || '');
        const existeCuenta = Boolean(nombreBase) && await almacen.usuario(nombreBase);
        const existeGrupo = !existeCuenta && Boolean(nombreBase) && await almacen.grupo(nombreBase);
        if (!existeCuenta && !existeGrupo) return json(res, 404, { error: 'no existe esa cuenta' });
        // El almacén no hace falta crearlo antes: si la cuenta existe, el almacén se
        // anuncia y será la pantalla de permiso la que lo cree al aprobarlo.
        const { espacio, cuenta: cuentaBase } = partirDireccion(usuario);
        if (espacio && !direccionValida(usuario)) {
          return json(res, 404, { error: 'ese nombre de almacén no vale' });
        }
        return json(res, 200, {
          // el sujeto con el nombre por el que te han preguntado: la app comprueba que
          // coincide con la dirección que escribió la persona, así cuadra por Tailscale
          // y por el proxy público
          subject: `acct:${usuario}@${base(req).replace(/^https?:\/\//, '')}`,
          links: [
          /* Las direcciones se anuncian tal y como se llega: por la tailnet el almacén
             vive bajo su ruta de instalación (/remotemongo), y anunciarlo sin ella manda a
             las apps a /storage/… y /oauth/…, que en ese host no existen (404 con el cuerpo
             «ruta desconocida»): el permiso no llega a abrirse y parece que la cuenta no existe. */
            /* Alias con mayúsculas: lo usaban clientes antiguos y no molesta a los nuevos. */
            {
              rel: 'remoteStorage',
              href: `${base(req)}${raizPeticion}/storage/${usuario}/`,
              properties: {
                'http://remotestorage.io/spec/version': 'draft-dejong-remotestorage-22',
                /* la librería estándar busca aquí la URL de autorización; sin esto no
                   salta la pantalla de permisos (no da error, simplemente no hace nada) */
                'http://tools.ietf.org/html/rfc6749#section-4.2':
                  `${base(req)}${raizPeticion}/oauth/${usuario}`,
                'auth-endpoint':
                  `${base(req)}${raizPeticion}/oauth/${usuario}`,
              },
            },
            { rel: 'http://tools.ietf.org/id/draft-dejong-remotestorage', href: `${base(req)}${raizPeticion}/oauth/${usuario}`, properties: {} },
          ],
        });
      }

      /* --------------------------------------------------- permiso de una app */
      /* Permiso sin nombrar cuenta en la URL: la app pide scopes a secas y aquí se entra
         (usuario+contraseña o passkey); después se sigue con la dirección de quien ha entrado.
         Los clientes remoteStorage estándar usan /oauth/<dirección>, que sigue igual. */
      const oauthSinCuenta = camino === '/oauth' || camino === '/oauth/';
      let sesionSinCuenta = null;
      if (oauthSinCuenta) {
        sesionSinCuenta = await sesionDe(req);
        if (!sesionSinCuenta) {
          if (req.method !== 'GET') {
            return respuesta(res, 401, avisoPagina({ raiz: raizPeticion,
              titulo: 'Entra en tu cuenta', texto: 'Para conceder el permiso, entra primero en tu cuenta.',
              enlace: '/entrar', boton: 'Entrar',
            }));
          }
          return respuesta(res, 200, entrar({ raiz: raizPeticion,
            abierto: ajustes.registroAbierto,
            aviso: 'Para conceder el permiso, entra en tu cuenta. Después volverás a la pantalla de permiso.',
            volver: req.url,
          }));
        }
      }

      if ((camino.startsWith('/oauth/') && camino !== '/oauth/token') || oauthSinCuenta) {
        let usuario = oauthSinCuenta ? String(sesionSinCuenta.usuario) : (camino.split('/')[2] || '');
        try { usuario = decodeURIComponent(usuario); } catch { /* se queda tal cual */ }
        const duenio = await resolverDuenio(usuario);
        const cuenta = duenio ? duenio.cuenta : null;
        const espacioPedido = duenio ? duenio.espacio : '';
        const almacenes = duenio ? duenio.espacios.filter(Boolean) : [];
        const almacenNuevo = Boolean(espacioPedido) && !almacenes.includes(espacioPedido);
        if (!cuenta || (espacioPedido && !direccionValida(usuario))) {
          return respuesta(res, 404, avisoPagina({ raiz: raizPeticion,
            titulo: 'Esa cuenta no existe',
            texto: 'Revisa la dirección que has puesto en la app.',
            enlace: '/', boton: 'Inicio',
          }));
        }

        if (req.method === 'GET') {
          const scope = url.searchParams.get('scope') || '';
          const permisos = permisosLegibles(scope);
          if (!permisos.length) {
            return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
              titulo: 'Permisos no válidos',
              texto: 'La aplicación no ha pedido ningún permiso válido.',
              enlace: '/', boton: 'Inicio',
            }));
          }
          const sesionPermiso = await sesionDe(req);
          const tokensCuenta = await almacen.listarTokens(usuario);

          /* En un almacén compartido, la cuenta propia del miembro es la buena: no es
             «otra sesión». Vale cualquiera del grupo que tenga permiso en ese almacén. */
          let sesionValida = Boolean(sesionPermiso && sesionPermiso.usuario === usuario);
          if (!sesionValida && sesionPermiso && duenio.tipo === 'grupo') {
            const suyo = await almacen.permisoEnAlmacen(duenio.nombre, duenio.espacio || '', sesionPermiso.usuario);
            sesionValida = Boolean(suyo);
          }
          return respuesta(res, 200, permiso({ raiz: raizPeticion,
            dispositivo: sugerirDispositivo(tokensCuenta, req.headers['user-agent']),
            esGrupo: duenio.tipo === 'grupo' ? duenio.nombre : '',
            conSesion: sesionValida ? sesionPermiso.usuario : '',
            otraSesion: sesionPermiso && !sesionValida ? sesionPermiso.usuario : '',
            volver: req.url, dominio: ajustes.dominio, abierto: ajustes.registroAbierto,
            sinCuenta: oauthSinCuenta,
            usuario, scope, permisos, almacenNuevo, espacio: espacioPedido,
            app: url.searchParams.get('client_id') || 'una aplicación',
            redirect: url.searchParams.get('redirect_uri') || '',
            estado: url.searchParams.get('state') || '',
            reto: url.searchParams.get('code_challenge') || '',
            metodo: url.searchParams.get('code_challenge_method') || '',
          }));
        }

        if (req.method === 'POST') {
          const datos = form(await leerCuerpo(req));
          const sesionYa = await sesionDe(req);
          /* Persona que dice que sí: en un almacén abierto es lo único que dice quién usa la app. */
          let aprobador = String((sesionYa && sesionYa.usuario) || datos.miembro || '').toLowerCase();
          let permisoGrupo = null;
          if (duenio.tipo === 'grupo') {
            const quien = sesionYa ? sesionYa.usuario : String(datos.miembro || '').toLowerCase();
            const cuentaQuien = quien ? await almacen.usuario(quien) : null;
            const entra = cuentaQuien && (sesionYa ? true : claveCorrecta(datos.clave || '', cuentaQuien));
            if (entra) permisoGrupo = await almacen.permisoEnAlmacen(duenio.nombre, duenio.espacio, quien);
            if (!permisoGrupo) {
              return respuesta(res, 401, avisoPagina({ raiz: raizPeticion,
                titulo: 'Solo para el grupo',
                texto: 'Este almacén es compartido: entra con tu cuenta y vuelve a conceder el permiso.',
                enlace: '/entrar', boton: 'Entrar',
              }));
            }
          }
          const conPasskey = duenio.tipo === 'grupo'
            ? Boolean(permisoGrupo)
            : sesionYa && sesionYa.usuario === cuenta.usuario;
          if (!conPasskey && !claveCorrecta(datos.clave || '', cuenta)) {
            return respuesta(res, 401, avisoPagina({ raiz: raizPeticion,
              titulo: 'Contraseña incorrecta',
              texto: 'No se ha concedido el permiso.',
              enlace: '/entrar', boton: 'Entrar',
            }));
          }
          const scopesPedidos = analizarScopes(datos.scope);
          if (permisoGrupo === 'r' && scopesPedidos.some((x) => x.escritura)) {
            return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
              titulo: 'Tu permiso es de solo lectura',
              texto: 'En este grupo puedes leer, pero no dar permiso de escritura a una app.',
              enlace: '/panel', boton: 'Mi panel',
            }));
          }
          const dispositivo = String(datos.dispositivo || '').trim().slice(0, 40);
          if (!dispositivo) {
            return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
              titulo: 'Falta el nombre del dispositivo',
              texto: 'Vuelve a la pantalla de permiso y ponle un nombre para reconocerlo luego.',
              enlace: '/panel', boton: 'Mi panel',
            }));
          }
          const scopes = analizarScopes(datos.scope);
          if (!scopes.length) {
            return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
              titulo: 'Permisos no válidos', texto: 'No se ha concedido nada.',
              enlace: '/', boton: 'Inicio',
            }));
          }

          /* Scopes con destino (@grupo[+almacén]/módulo:rw): acceso extra a un almacén
             compartido pedido desde la cuenta propia. Se comprueba que quien aprueba tiene
             de verdad permiso en ese almacén, y que no concede escritura si solo lee. */
          const modoDeScope = (s) => (s.lectura && s.escritura ? 'rw' : s.escritura ? 'w' : 'r');
          const conDestino = scopes.filter((s) => s.destino);
          const extras = [];
          if (conDestino.length) {
            if (duenio.tipo !== 'usuario' || espacioPedido) {
              return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
                titulo: 'Permisos no válidos',
                texto: 'Los permisos «@almacén/módulo» solo se piden a la cuenta propia.',
                enlace: '/', boton: 'Inicio',
              }));
            }
            for (const s of conDestino) {
              const { cuenta: g, espacio: e } = partirDireccion(s.destino);
              const suyo = g ? await almacen.permisoEnAlmacen(g, e, cuenta.usuario) : null;
              if (!suyo) {
                return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
                  titulo: 'Sin acceso a ese almacén compartido',
                  texto: `La aplicación pide permiso sobre el almacén compartido ${s.destino}, pero tu cuenta ${cuenta.usuario} no tiene acceso a él. No se ha concedido nada.`,
                  enlace: '/panel', boton: 'Mi panel',
                }));
              }
              if (suyo === 'r' && s.escritura) {
                return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
                  titulo: 'Solo lectura en ese almacén',
                  texto: `En el almacén compartido ${s.destino} solo puedes leer, así que no puedes conceder escritura sobre él.`,
                  enlace: '/panel', boton: 'Mi panel',
                }));
              }
              extras.push({ direccion: s.destino, scope: `${s.categoria}:${modoDeScope(s)}` });
            }
          }
          /* Quien aprueba la cuenta propia es la propia cuenta, conste o no en la pantalla */
          if (extras.length && !aprobador) aprobador = cuenta.usuario;
          const scopeLocal = scopes.filter((s) => !s.destino).map((s) => `${s.categoria}:${modoDeScope(s)}`).join(' ');
          const scopePedido = datos.scope;

          if (almacenNuevo) await almacen.crearEspacio(usuario, espacioPedido);

          const destino = datos.redirect || '';
          const separador = destino.includes('#') ? '&' : '#';
          if (datos.reto) {
            const codigo = nuevoToken();
            codigos.set(codigo, {
              usuario, scope: scopeLocal, extra: extras, scopePedido, reto: datos.reto, redirect: datos.redirect,
              dispositivo, cliente: String(datos.cliente || '').slice(0, 64), hasta: Date.now() + 5 * 60 * 1000,
              aprobadoPor: aprobador, etiqueta: etiquetaDeApp(datos.app, datos.redirect),
            });
            const u = new URL(destino);
            u.searchParams.set('code', codigo);
            if (datos.estado) u.searchParams.set('state', datos.estado);
            /* Extra no estándar pero inocuo: qué cuenta de este servidor aprobó el permiso.
               Las apps que no lo conozcan lo ignoran; las demás pueden enseñarlo. */
            if (aprobador) u.searchParams.set('rs_user', aprobador);
            return redirigir(res, u.toString());
          }
          const token = nuevoToken();
          await almacen.guardarToken({
            token, usuario, scope: scopeLocal, extra: extras, scopePedido, app: datos.app || 'app', caduca: null,
            etiqueta: etiquetaDeApp(datos.app, datos.redirect), dispositivo,
            cliente: String(datos.cliente || '').slice(0, 64), aprobadoPor: aprobador,
          });
          const fragmento = `access_token=${encodeURIComponent(token)}`
            + `&token_type=bearer&scope=${encodeURIComponent(datos.scope)}`
            + (datos.estado ? `&state=${encodeURIComponent(datos.estado)}` : '')
            + (aprobador ? `&rs_user=${encodeURIComponent(aprobador)}` : '');
          return redirigir(res, `${destino}${separador}${fragmento}`);
        }
      }

      if (camino === '/oauth/token' && req.method === 'POST') {
        /* Traza temporal: qué llega al canje del código (sin el verificador). */
        const datos = form(await leerCuerpo(req));
        if (datos.grant_type !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' });
        const guardado = codigos.get(datos.code);
        if (!guardado || guardado.hasta < Date.now()) return json(res, 400, { error: 'invalid_grant' });
        if (!pkceCorrecto(datos.code_verifier, guardado.reto)) {
          return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE no cuadra' });
        }
        codigos.delete(datos.code);
        const token = nuevoToken();
        await almacen.guardarToken({
          token, usuario: guardado.usuario, scope: guardado.scope,
          app: datos.client_id || 'app', caduca: null,
          etiqueta: etiquetaDeApp(datos.client_id, guardado.redirect),
          dispositivo: guardado.dispositivo || '',
          cliente: guardado.cliente || '',
          aprobadoPor: guardado.aprobadoPor || '',
          etiqueta: guardado.etiqueta || etiquetaDeApp(datos.client_id || 'app', guardado.redirect),
          extra: guardado.extra || [],
          scopePedido: guardado.scopePedido || guardado.scope || '',
        });
        return json(res, 200, { access_token: token, token_type: 'bearer', scope: guardado.scopePedido || guardado.scope,
          ...(guardado.aprobadoPor ? { rs_user: guardado.aprobadoPor } : {}) });
      }

      /* ------------------------------------------------ gateway público (/app/app/…) */
      if (camino === '/app' || camino.startsWith('/app/')) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, CABECERAS_GATEWAY);
          return res.end();
        }
        const cola = camino.slice('/app'.length).replace(/^\/+/, '');
        const barra = cola.indexOf('/');
        let nombreGateway = '';
        try {
          nombreGateway = decodeURIComponent(barra === -1 ? cola : cola.slice(0, barra)).toLowerCase();
        } catch { nombreGateway = ''; }
        const appGateway = nombreGateway ? await almacen.app(nombreGateway) : null;
        if (!appGateway) return json(res, 404, { error: 'no existe esa app' }, CABECERAS_GATEWAY);
        const gateway = await almacen.gatewayDe(nombreGateway);
        if (!gateway) return json(res, 404, { error: 'esa app no tiene gateway configurado' }, CABECERAS_GATEWAY);
        const subrutaBruta = barra === -1 ? '' : cola.slice(barra + 1);
        let subruta = '';
        try {
          subruta = subrutaBruta.split('/').map((x) => decodeURIComponent(x)).join('/');
        } catch { return json(res, 400, { error: 'ruta no válida' }, CABECERAS_GATEWAY); }
        if (!subruta) {
          const usuarioIndice = await usuarioDeGateway(req);
          const endpoints = [];
          for (const [ruta, item] of Object.entries(gateway.paths || {})) {
            const metodos = Object.keys(item || {})
              .filter((m) => METODOS.includes(m) && permiteAcceso(item[m], usuarioIndice));
            if (metodos.length) endpoints.push({ ruta, metodos });
          }
          return json(res, 200, {
            app: nombreGateway, gateway: `/app/${nombreGateway}`, endpoints,
          }, CABECERAS_GATEWAY);
        }
        const rutaGateway = `/${subruta.replace(/^\/+|\/+$/g, '')}`;
        const metodoGateway = String(req.method || '').toLowerCase();
        const op = operacionDe(gateway, rutaGateway, metodoGateway);
        if (op && aclDe(op).modo !== 'todos') {
          const usuarioGateway = await usuarioDeGateway(req);
          if (!usuarioGateway) {
            return json(res, 401, {
              error: aclDe(op).modo === 'autenticados'
                ? 'este endpoint es para usuarios autenticados: inicia sesión o envía un token Bearer válido'
                : 'este endpoint es solo para usuarios autorizados: inicia sesión o envía un token Bearer válido',
              codigo: 'acl',
            }, CABECERAS_GATEWAY);
          }
          if (!permiteAcceso(op, usuarioGateway)) {
            return json(res, 403, { error: 'tu cuenta no tiene acceso a este endpoint', codigo: 'acl' }, CABECERAS_GATEWAY);
          }
        }
        if (!op) {
          const permitidos = metodosDe(gateway, rutaGateway);
          if (permitidos.length) {
            res.writeHead(405, {
              ...CABECERAS_GATEWAY, Allow: permitidos.map((m) => m.toUpperCase()).join(', '),
              'Content-Type': 'application/json; charset=utf-8',
            });
            return res.end(JSON.stringify({ error: 'método no permitido en ese endpoint' }));
          }
          return json(res, 404, { error: 'endpoint no configurado en el gateway' }, CABECERAS_GATEWAY);
        }
        try {
          const vars = gateway['x-env'] || {};
          const urlDest = urlDestino(gateway, rutaGateway, op, url.search ? url.search.slice(1) : '', vars);
          const cabeceras = {};
          for (const h of ['accept', 'content-type', 'accept-language']) {
            if (req.headers[h]) cabeceras[h] = req.headers[h];
          }
          Object.assign(cabeceras, cabecerasDestino(op, vars));
          const metodoArriba = String(op['x-upstream-method'] || req.method).toUpperCase();
          let cuerpo = null;
          if (!['GET', 'HEAD'].includes(metodoArriba)) {
            try {
              cuerpo = await leerCuerpo(req, 4 * 1024 * 1024);
            } catch {
              return json(res, 413, { error: 'el cuerpo es demasiado grande para el proxy' }, CABECERAS_GATEWAY);
            }
          }
          const ms = Math.min(Math.max(Number(op['x-timeout-ms']) || 15000, 100), 60000);
          const ctrl = new AbortController();
          const reloj = setTimeout(() => ctrl.abort(), ms);
          let arriba;
          try {
            arriba = await fetch(urlDest, {
              method: metodoArriba,
              headers: cabeceras,
              body: !['GET', 'HEAD'].includes(metodoArriba) && cuerpo && cuerpo.length ? cuerpo : undefined,
              signal: ctrl.signal,
              redirect: 'follow',
            });
          } catch (e) {
            return json(res, 502, {
              error: e && e.name === 'AbortError'
                ? 'el destino no respondió a tiempo' : 'no se pudo conectar con el destino',
            }, CABECERAS_GATEWAY);
          } finally {
            clearTimeout(reloj);
          }
          const cuerpoArriba = Buffer.from(await arriba.arrayBuffer());
          const salida = {
            ...CABECERAS_GATEWAY,
            'Content-Type': arriba.headers.get('content-type') || 'application/octet-stream',
            'Cache-Control': 'no-store',
          };
          const disposicion = arriba.headers.get('content-disposition');
          if (disposicion) salida['Content-Disposition'] = disposicion;
          res.writeHead(arriba.status, salida);
          return res.end(req.method === 'HEAD' ? undefined : cuerpoArriba);
        } catch (e) {
          const status = e instanceof ErrorGateway ? e.status : 500;
          return json(res, status, { error: e && e.message ? e.message : 'error del gateway' }, CABECERAS_GATEWAY);
        }
      }

      /* --------------------------------------------------------------- almacén */
      if (camino.startsWith('/storage/')) {
        /* Barra doble: `/storage/herme//quemo/…` es lo mismo que `/storage/herme/quemo/…`.
           La biblioteca de remoteStorage une la dirección del almacén (que trae `/` final)
           con la ruta, y el cliente se quedaba con la ruta `/quemo/…` (con barra delante), así
           que el listado salía vacío aunque los ficheros estuvieran ahí. */
        const resto = camino.slice('/storage/'.length).replace(/\/{2,}/g, '/');
        const barra = resto.indexOf('/');
        const usuario = decodeURIComponent(barra === -1 ? resto : resto.slice(0, barra)).toLowerCase();
        const ruta = normal(barra === -1 ? '' : resto.slice(barra + 1), camino.endsWith('/'));

        /* /public: se lee sin token; escribir sigue pidiendo token con permiso.
           Vale para cuentas, almacenes propios y almacenes de grupo (grupo o grupo+almacén). */
        const enPublico = ruta === 'public' || ruta.startsWith('public/');
        const lecturaLibre = enPublico && (req.method === 'GET' || req.method === 'HEAD');

        const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
        let datosToken = null;
        if (!lecturaLibre) {
          datosToken = token ? await almacen.token(token) : null;
          if (!datosToken) {
            return json(res, 401, { error: 'falta el token' });
          }
          /* El token es del almacén pedido, o de la cuenta que aprobó un scope «@almacén/…» */
          let scopes;
          if (datosToken.usuario === usuario) {
            scopes = analizarScopes(datosToken.scope);
          } else {
            const extra = (datosToken.extra || []).find((e) => e.direccion === usuario);
            if (!extra) return json(res, 403, { error: 'el token no es de esa cuenta' });
            scopes = analizarScopes(extra.scope);
          }
          const escribir = req.method === 'PUT' || req.method === 'DELETE';
          if (req.method !== 'HEAD' && !permite(scopes, ruta, { escribir })) {
            return json(res, 403, { error: 'el permiso no alcanza a esa carpeta' });
          }
        }

        const esCarpeta = camino.endsWith('/') || ruta === '';

        if (req.method === 'GET' || req.method === 'HEAD') {
          if (esCarpeta) {
            const listado = await almacen.listar(usuario, ruta);
            if (!listado) return json(res, 404, { error: 'no existe' });
            const cuerpo = {
              '@context': 'http://remotestorage.io/spec/folder-description',
              items: listado.items,
              ...(Object.keys(listado.carpetas).length ? { folders: listado.carpetas } : {}),
            };
            return json(res, 200, cuerpo, { ETag: `"${Object.keys(listado.items).length}"` });
          }
          let doc;
          try {
            doc = await almacen.leer(usuario, ruta);
          } catch {
            /* Documento cifrado con otra clave del servidor (p. ej. tras mover la base de datos
               sin su state/): se avisa en claro en vez de soltar el error de OpenSSL. */
            return json(res, 500, {
              error: 'documento ilegible: se guardó con otra clave de cifrado del servidor',
              codigo: 'ilegible',
            });
          }
          if (!doc) return json(res, 404, { error: 'no existe' });
          res.writeHead(200, {
            ...CABECERAS_CORS, 'Content-Type': doc.tipo, ETag: doc.etag, 'Content-Length': doc.cuerpo.length,
          });
          return res.end(req.method === 'HEAD' ? undefined : doc.cuerpo);
        }

        if (req.method === 'PUT') {
          if (esCarpeta) return json(res, 400, { error: 'no se puede escribir en una carpeta sin nombre' });
          const cuerpo = await leerCuerpo(req);
          const cuotaMax = await cuotaDe(usuario);
          const r = await almacen.escribir(usuario, ruta, cuerpo, req.headers['content-type'], {
            ifMatch: req.headers['if-match'],
            ifNoneMatch: req.headers['if-none-match'],
            cuotaMax,
          });
          if (r.conflicto === 'existe') return json(res, 412, { error: 'ya existe' });
          if (r.conflicto === 'etag') return json(res, 412, { error: 'el ETag no cuadra' });
          if (r.conflicto === 'cuota') {
            return json(res, 413, {
              error: 'cuota de espacio superada',
              usado: r.usado, cuota: r.cuota,
              detalle: `Ocupas ${r.usado} B de ${r.cuota} B. Borra algo o pide más espacio.`,
            });
          }
          if (r.sinCambios) {
            res.writeHead(304, { ...CABECERAS_CORS, ETag: r.etag });
            return res.end();
          }
          await almacen.anotar({
            direccion: usuario, quien: (datosToken && datosToken.aprobadoPor) || '',
            app: (datosToken && (datosToken.etiqueta || datosToken.app)) || 'app',
            accion: 'guardar', ruta, bytes: cuerpo.length,
            dispositivo: (datosToken && datosToken.dispositivo) || '',
            conexion: (datosToken && datosToken.id) || '',
          });
          res.writeHead(200, { ...CABECERAS_CORS, ETag: r.etag, 'Content-Length': 0 });
          return res.end();
        }

        if (req.method === 'DELETE') {
          const r = await almacen.borrar(usuario, ruta, { ifMatch: req.headers['if-match'] });
          if (r.falta) return json(res, 404, { error: 'no existe' });
          if (r.conflicto) return json(res, 412, { error: 'el ETag no cuadra' });
          await almacen.anotar({
            direccion: usuario, quien: (datosToken && datosToken.aprobadoPor) || '',
            app: (datosToken && (datosToken.etiqueta || datosToken.app)) || 'app',
            accion: 'borrar', ruta,
            dispositivo: (datosToken && datosToken.dispositivo) || '',
            conexion: (datosToken && datosToken.id) || '',
          });
          res.writeHead(200, CABECERAS_CORS);
          return res.end();
        }

        return json(res, 405, { error: 'método no permitido' });
      }

      /* ----------------------------------------------------------- entrar / salir */
      if (camino === '/salud') {
        /* Huella de la clave: sirve para comprobar que el servidor no ha cambiado de clave
           entre reinicios (si cambia, los documentos guardados antes ya no se pueden leer). */
        const huella = ajustes.claveHuella
          || (ajustes.claveCifrado
            ? createHash('sha256').update(String(ajustes.claveCifrado)).digest('hex').slice(0, 8)
            : null);
        return json(res, 200, {
          ok: true, version: VERSION, configurado: Boolean(ajustes.configurado),
          cifrado: Boolean(ajustes.cifrado), dominio: ajustes.dominio || null,
          clave: huella,
          claveDe: process.env.RM_CLAVE_CIFRADO ? 'entorno' : 'estado',
          claveNueva: Boolean(ajustes.claveNueva),
          arrancado: ARRANQUE,
        });
      }

      /* Vuelta interna: solo rutas de este servidor (para regresar al permiso tras entrar o crear la cuenta). */
      const volverPedido = (v) => { const x = String(v || ''); return /^\/(?![\/\\])/.test(x) ? x : ''; };

      /* «¿No recuerdas la contraseña?»: enseña el recordatorio que guardó la persona.
         Sin decir si el usuario existe o no: si no hay, el mensaje es el mismo. */
      if (camino === '/recordar') {
        if (req.method === 'GET') return respuesta(res, 200, recordar({ raiz: raizPeticion }));
        const datos = form(await leerCuerpo(req));
        const nombre = String(datos.usuario || '').trim().toLowerCase();
        const suya = nombre ? await almacen.usuario(nombre) : null;
        return respuesta(res, 200, recordar({ raiz: raizPeticion, usuario: nombre, buscado: true, pista: (suya && suya.pista) || '' }));
      }

      if (camino === '/entrar') {
        if (req.method === 'GET') {
          return respuesta(res, 200, entrar({ raiz: raizPeticion,
            abierto: ajustes.registroAbierto, aviso: url.searchParams.get('aviso') || '',
            volver: volverPedido(url.searchParams.get('volver')),
          }));
        }
        const datos = form(await leerCuerpo(req));
        const volver = volverPedido(datos.volver);
        const cuenta = await almacen.usuario(String(datos.usuario || '').toLowerCase());
        if (cuenta && !cuenta.hash) {
          return respuesta(res, 400, entrar({ raiz: raizPeticion, abierto: ajustes.registroAbierto, volver,
            error: 'Esa cuenta no tiene contraseña: entra con su passkey.' }));
        }
        if (!cuenta || !claveCorrecta(datos.clave || '', cuenta)) {
          return respuesta(res, 401, entrar({ raiz: raizPeticion, abierto: ajustes.registroAbierto, error: 'Usuario o contraseña incorrectos.', volver }));
        }
        if (cuenta.activo === false) {
          return respuesta(res, 403, entrar({ raiz: raizPeticion, abierto: ajustes.registroAbierto, error: 'Esa cuenta está desactivada.', volver }));
        }
        const sesion = crearSesion(ajustes.secreto, cuenta.usuario, cuenta.rol || 'usuario');
        res.writeHead(302, conCookie(cookieDe(sesion, { seguro: protocoloDe(req) === 'https' }), {
          Location: volver || (cuenta.rol === 'admin' ? ruta('/admin') : ruta('/panel')),
        }));
        return res.end();
      }

      if (camino === '/salir') {
        const volver = String(url.searchParams.get('volver') || '');
        const destino = /^\/(?![\/\\])/.test(volver) ? volver : ruta('/entrar');
        res.writeHead(302, conCookie(cookieDe('', { seguro: protocoloDe(req) === 'https', borrar: true }), { Location: destino }));
        return res.end();
      }

      /* ------------------------------------------------------------ alta de cuenta */
      if (camino === '/recuperar') {
        if (req.method === 'GET') {
          const t = String(url.searchParams.get('t') || '');
          if (!t) return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
            titulo: 'Enlace no válido', texto: 'Falta el código del enlace.', enlace: '/entrar', boton: 'Entrar' }));
          return respuesta(res, 200, recuperar({ raiz: raizPeticion, token: t }));
        }
        const datos = form(await leerCuerpo(req));
        const cliente = String(datos.t || '');
        const usuarioEnlace = cliente ? await almacen.usuarioDeRecuperacion(cliente) : null;
        if (!usuarioEnlace) {
          return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
            titulo: 'Enlace caducado', texto: 'Ese enlace ya se usó o ha caducado. Pide otro.',
            enlace: '/entrar', boton: 'Entrar' }));
        }
        if (!datos.clave || String(datos.clave).length < 8) {
          return respuesta(res, 400, recuperar({ raiz: raizPeticion, token: cliente,
            error: 'La contraseña debe tener al menos 8 caracteres.' }));
        }
        if (datos.clave !== datos.clave2) {
          return respuesta(res, 400, recuperar({ raiz: raizPeticion, token: cliente,
            error: 'Las dos contraseñas no coinciden.' }));
        }
        const sal = crearSal();
        await almacen.cambiarClave(usuarioEnlace, hashClave(datos.clave, sal), sal);
        await almacen.borrarRecuperacion(cliente);
        return redirigir(res, ruta('/entrar?aviso=' + encodeURIComponent('Contraseña cambiada. Ya puedes entrar.')));
      }

      if (camino === '/alta/hecha' && req.method === 'GET') {
        const t = String(url.searchParams.get('t') || '');
        if (!t) return redirigir(res, ruta('/panel'));
        const nombre = await almacen.usuarioDeRecuperacion(t);
        if (!nombre) return redirigir(res, ruta('/panel'));
        /* El enlace bueno es el completo (con dominio y ruta), para copiarlo o compartirlo */
        const rutaRec = ruta(`/recuperar?t=${encodeURIComponent(t)}`);
        return respuesta(res, 200, altaConPasskey({
          raiz: raizPeticion, usuario: nombre, dominio: ajustes.dominio,
          enlace: rutaRec,
          mostrado: `${base(req)}${rutaRec}`,
          volver: volverPedido(url.searchParams.get('volver')),
        }));
      }

      if (camino === '/alta/passkey/opciones' && req.method === 'POST') {
        if (!ajustes.registroAbierto) return json(res, 403, { error: 'el registro está cerrado' });
        let cuerpo;
        try { cuerpo = JSON.parse((await leerCuerpo(req)).toString('utf8')); } catch {
          return json(res, 400, { error: 'cuerpo no válido' });
        }
        const nombre = String(cuerpo.usuario || '').toLowerCase().trim();
        if (!usuarioValido(nombre)) return json(res, 400, { error: 'usuario no válido' });
        if (await almacen.usuario(nombre) || await almacen.grupo(nombre)) {
          return json(res, 409, { error: 'ese usuario ya existe' });
        }
        const opciones = await opcionesDeAlta({ ajustes: ajustesWeb, usuario: nombre });
        const id = retosPasskey.crear({
          reto: opciones.challenge, usuario: nombre, tipo: 'alta',
          rpID: ajustesWeb.dominio.split(':')[0],
        });
        return json(res, 200, opciones, cookieReto(id, false, protocoloDe(req)));
      }

      if (camino === '/alta/passkey' && req.method === 'POST') {
        if (!ajustes.registroAbierto) return json(res, 403, { error: 'el registro está cerrado' });
        let cuerpo;
        try { cuerpo = JSON.parse((await leerCuerpo(req)).toString('utf8')); } catch {
          return json(res, 400, { error: 'cuerpo no válido' });
        }
        const nombre = String(cuerpo.usuario || '').toLowerCase().trim();
        const reto = retosPasskey.tomar(retoDeLaPeticion(req));
        if (!reto || reto.tipo !== 'alta' || reto.usuario !== nombre) {
          return json(res, 400, { error: 'el reto caducó: vuelve a intentarlo' });
        }
        if (await almacen.usuario(nombre) || await almacen.grupo(nombre)) {
          return json(res, 409, { error: 'ese usuario ya existe' });
        }
        try {
          const r = await conElOtroProtocolo(comprobarRegistro,
            { ajustes: ajustesWeb, reto: reto.reto, respuesta: cuerpo.respuesta });
          if (!r.verified || !r.registrationInfo) return json(res, 400, { error: 'no se pudo comprobar' });
          /* Cuenta sin contraseña: hash y sal vacíos. Se entra solo con la passkey. */
          await almacen.crearUsuario({ usuario: nombre, hash: null, sal: null, rol: 'usuario' });
          const c = r.registrationInfo.credential;
          await almacen.guardarCredencial({
            id: c.id, usuario: nombre,
            clavePublica: Buffer.from(c.publicKey).toString('base64url'),
            contador: c.counter || 0,
            transportes: c.transports || cuerpo?.respuesta?.response?.transports || [],
            nombre: cuerpo.nombre || 'Passkey', rpID: reto.rpID,
          });
          /* Enlace de recuperación, que sirve para poner contraseña si se pierde el aparato. */
          const enlace = randomBytes(24).toString('hex');
          await almacen.guardarRecuperacion({
            token: enlace, usuario: nombre, caduca: Date.now() + 365 * 24 * 3600 * 1000,
          });
          const sesion = crearSesion(ajustes.secreto, nombre, 'usuario');
          const volver = volverPedido(cuerpo && cuerpo.volver);
          const url = `${base(req)}${raiz()}/alta/hecha?t=${enlace}`
            + (volver ? `&volver=${encodeURIComponent(volver)}` : '');
          return json(res, 200, { ok: true, destino: url }, {
            'Set-Cookie': cookieDe(sesion, { seguro: protocoloDe(req) === 'https' }),
          });
        } catch (err) {
          /* La cuenta pudo quedar creada a medias: se deshace. */
          try { await almacen.borrarCuenta(nombre); } catch { /* nada */ }
          return json(res, 400, { error: 'no se pudo comprobar: ' + err.message });
        }
      }

      if (camino === '/alta') {
        if (req.method === 'GET') return respuesta(res, 200, alta({ raiz: raizPeticion, abierto: ajustes.registroAbierto,
          volver: volverPedido(url.searchParams.get('volver')) }));
        if (!ajustes.registroAbierto) return respuesta(res, 403, alta({ raiz: raizPeticion, abierto: false }));
        const datos = form(await leerCuerpo(req));
        const volver = volverPedido(datos.volver);
        const nombre = String(datos.usuario || '').toLowerCase().trim();
        if (!usuarioValido(nombre)) return respuesta(res, 400, alta({ raiz: raizPeticion, abierto: true, error: 'Usuario no válido.', volver }));
        if (!datos.clave || String(datos.clave).length < 8) {
          return respuesta(res, 400, alta({ raiz: raizPeticion, abierto: true, error: 'La contraseña debe tener al menos 8 caracteres.', volver }));
        }
        if (await almacen.usuario(nombre) || await almacen.grupo(nombre)) {
          return respuesta(res, 409, alta({ raiz: raizPeticion, abierto: true, error: 'Ese usuario ya existe.', volver }));
        }
        const sal = crearSal();
        await almacen.crearUsuario({ usuario: nombre, hash: hashClave(datos.clave, sal), sal, rol: 'usuario' });
        const sesion = crearSesion(ajustes.secreto, nombre, 'usuario');
        if (volver) {
          /* Ya está dentro: de vuelta a la pantalla de permisos, que ahora le deja aprobar. */
          res.writeHead(302, conCookie(cookieDe(sesion, { seguro: protocoloDe(req) === 'https' }), { Location: volver }));
          return res.end();
        }
        res.writeHead(200, conCookie(cookieDe(sesion, { seguro: protocoloDe(req) === 'https' })));
        return res.end(alta({ raiz: raizPeticion,
          creada: { direccion: `${nombre}@${ajustes.dominio}` },
        }));
      }

      /* -------------------------------------------------- datos de los paneles */
      if (camino === '/api/panel') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        return json(res, 200, await panelDeCuenta(cuenta));
      }

      if (camino === '/api/admin') {
        const cuenta = await sesionDe(req);
        if (!soloAdmin(cuenta)) return json(res, 403, { error: 'solo administración' });
        const lista = await almacen.listarUsuarios();
        const usuarios = [];
        for (const u of lista) {
          const nombres = ['', ...(u.espacios || [])];
          const espacios = [];
          let total = 0;
          const apps = [];
          for (const e of nombres) {
            const dir = e ? `${u.usuario}+${e}` : u.usuario;
            const m = await almacen.resumenMetadatos(dir);
            total += m.totalBytes;
            apps.push(...m.apps.map((a) => ({ ...a, espacio: e })));
            espacios.push({ espacio: e, usado: m.totalBytes, apps: m.apps.length });
          }
          usuarios.push({
            usuario: u.usuario, rol: u.rol, activo: u.activo,
            apps: agruparApps(apps), totalBytes: total, espacios,
            cuota: u.cuota != null ? Number(u.cuota) : ajustes.cuotaBase,
            cuotaPropia: u.cuota != null,
          });
        }
        /* Almacenes compartidos: quién es quién y cuánto ocupan. */
        const grupos = [];
        for (const g of await almacen.listarGrupos()) {
          const almacenes = [];
          const appsDelGrupo = [];
          let total = 0;
          for (const [espacio, datos] of Object.entries(g.almacenes || {})) {
            const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
            const m = await almacen.resumenMetadatos(dir);
            total += m.totalBytes;
            appsDelGrupo.push(...m.apps.map((a) => ({ ...a, espacio })));
            almacenes.push({
              espacio,
              direccion: `${dir}@${ajustes.dominio}`,
              usado: m.totalBytes,
              apps: m.apps.length,
              appsDetalle: agruparApps(m.apps.map((a) => ({ ...a, espacio }))),
              cuota: (datos || {}).cuota != null ? Number(datos.cuota)
                : (g.cuota != null ? Number(g.cuota) : ajustes.cuotaBase),
              cuotaPropia: (datos || {}).cuota != null,
              creador: (datos || {}).creador || g.creador,
              escritura: (datos || {}).escritura || [],
            });
          }
          grupos.push({
            nombre: g.nombre,
            direccion: `${g.nombre}@${ajustes.dominio}`,
            creador: g.creador,
            miembros: g.miembros || [],
            almacenes,
            apps: agruparApps(appsDelGrupo),
            appsTotal: new Set(appsDelGrupo.map((a) => a.id)).size,
            totalBytes: total,
          });
        }

        return json(res, 200, {
          usuarios,
          grupos,
          config: {
            registroAbierto: ajustes.registroAbierto,
            cuotaBase: ajustes.cuotaBase,
            cifrado: Boolean(ajustes.cifrado),
          },
        });
      }

      /* -------------------------------------------------------- panel de usuario */
      /* ------------------------------------------------------------- passkeys */
      if (camino === '/panel/passkeys' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const codigo = url.searchParams.get('aviso');
        const suya = await almacen.usuario(cuenta.usuario);
        return respuesta(res, 200, paginaPasskeys({
          raiz: raizPeticion, usuario: cuenta.usuario, rol: cuenta.rol || 'usuario',
          credenciales: await almacen.credencialesDe(cuenta.usuario),
          pista: (suya && suya.pista) || '',
          tieneClave: Boolean(suya && suya.hash),
          aviso: codigo === 'creada' ? 'Passkey añadida. Ya puedes entrar con ella.'
            : codigo === 'borrada' ? 'Passkey borrada.'
              : codigo === 'pista' ? 'Recordatorio de contraseña guardado.'
                : codigo === 'pista-quitada' ? 'Recordatorio de contraseña quitado.'
                  : codigo === 'clave' ? 'Contraseña actualizada. Ya puedes entrar escribiéndola.' : '',
          error: codigo === 'fallo' ? 'No se pudo comprobar la passkey. Prueba otra vez.'
            : codigo === 'actual' ? 'La contraseña actual no es correcta.'
              : codigo === 'corta' ? 'La contraseña nueva debe tener al menos 8 caracteres.'
                : codigo === 'coinciden' ? 'Las dos contraseñas nuevas no coinciden.' : '',
        }));
      }

      /* Recordatorio de contraseña (opcional): se guarda en la cuenta; vacío lo quita. */
      /* Cambiar la contraseña o añadirla (cuenta creada solo con passkey). */
      /* «No me acuerdo de la actual»: con la sesión abierta se genera un enlace de un solo uso
         (15 minutos) que lleva a la pantalla de poner una contraseña nueva sin saber la vieja. */
      if (camino === '/panel/clave/enlace' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const enlace = randomBytes(24).toString('hex');
        await almacen.guardarRecuperacion({ token: enlace, usuario: cuenta.usuario, caduca: Date.now() + 15 * 60 * 1000 });
        return redirigir(res, ruta(`/recuperar?t=${enlace}`));
      }

      if (camino === '/panel/clave' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const suya = await almacen.usuario(cuenta.usuario);
        const datos = form(await leerCuerpo(req));
        const volver = (codigo) => ruta(`/panel/passkeys?aviso=${codigo}`);
        if (!suya) return redirigir(res, volver('fallo'));
        if (suya.hash && !claveCorrecta(String(datos.actual || ''), suya)) {
          return redirigir(res, volver('actual'));
        }
        const nueva = String(datos.nueva || '');
        if (nueva.length < 8) return redirigir(res, volver('corta'));
        if (nueva !== String(datos.nueva2 || '')) return redirigir(res, volver('coinciden'));
        const sal = crearSal();
        await almacen.cambiarClave(cuenta.usuario, hashClave(nueva, sal), sal);
        return redirigir(res, volver('clave'));
      }

      if (camino === '/panel/pista' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const pista = String(datos.pista || '').trim().slice(0, 200);
        await almacen.guardarPista(cuenta.usuario, pista);
        return redirigir(res, ruta(`/panel/passkeys?aviso=${pista ? 'pista' : 'pista-quitada'}`));
      }

      if (camino === '/panel/passkeys/opciones') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        const opciones = await opcionesDeRegistro({
          ajustes: ajustesWeb, usuario: cuenta.usuario, credenciales: await almacen.credencialesDe(cuenta.usuario),
        });
        const id = retosPasskey.crear({
          reto: opciones.challenge, usuario: cuenta.usuario, tipo: 'registro',
          rpID: ajustesWeb.dominio.split(':')[0],
        });
        return json(res, 200, opciones, cookieReto(id, false, protocoloDe(req)));
      }

      if (camino === '/panel/passkeys' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        let cuerpo;
        try { cuerpo = JSON.parse((await leerCuerpo(req)).toString('utf8')); } catch {
          return json(res, 400, { error: 'cuerpo no válido' });
        }
        const reto = retosPasskey.tomar(retoDeLaPeticion(req));
        if (!reto || reto.tipo !== 'registro' || reto.usuario !== cuenta.usuario) {
          return json(res, 400, { error: 'el reto caducó: vuelve a intentarlo' });
        }
        try {
          const r = await conElOtroProtocolo(comprobarRegistro,
            { ajustes: ajustesWeb, reto: reto.reto, respuesta: cuerpo.respuesta });
          if (!r.verified || !r.registrationInfo) return json(res, 400, { error: 'no se pudo comprobar' });
          const c = r.registrationInfo.credential;
          await almacen.guardarCredencial({
            id: c.id, usuario: cuenta.usuario,
            clavePublica: Buffer.from(c.publicKey).toString('base64url'),
            contador: c.counter || 0,
            transportes: c.transports || cuerpo?.respuesta?.response?.transports || [],
            nombre: cuerpo.nombre, rpID: reto.rpID,
          });
          return json(res, 200, { ok: true }, cookieReto('', true, protocoloDe(req)));
        } catch (err) {
          return json(res, 400, { error: 'no se pudo comprobar: ' + err.message });
        }
      }

      if (camino === '/panel/passkeys/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        await almacen.borrarCredencial(cuenta.usuario, datos.id);
        return redirigir(res, ruta('/panel/passkeys?aviso=borrada'));
      }

      if (camino === '/entrar/passkeys/opciones') {
        const opciones = await opcionesDeAcceso({ ajustes: ajustesWeb, credenciales: [] });
        const id = retosPasskey.crear({
          reto: opciones.challenge, tipo: 'acceso', rpID: ajustesWeb.dominio.split(':')[0],
        });
        return json(res, 200, opciones, cookieReto(id, false, protocoloDe(req)));
      }

      if (camino === '/entrar/passkeys' && req.method === 'POST') {
        let cuerpo;
        try { cuerpo = JSON.parse((await leerCuerpo(req)).toString('utf8')); } catch {
          return json(res, 400, { error: 'cuerpo no válido' });
        }
        const reto = retosPasskey.tomar(retoDeLaPeticion(req));
        if (!reto || reto.tipo !== 'acceso') return json(res, 400, { error: 'el reto caducó: vuelve a intentarlo' });
        const credencial = await almacen.credencialPorId(String(cuerpo?.respuesta?.id || ''));
        if (!credencial) return json(res, 401, { error: 'esa passkey no está registrada' });
        try {
          const r = await conElOtroProtocolo(comprobarAcceso,
            { ajustes: ajustesWeb, reto: reto.reto, respuesta: cuerpo.respuesta, credencial });
          if (!r.verified) return json(res, 401, { error: 'no se pudo verificar' });
          await almacen.actualizarContador(credencial.id, r.authenticationInfo?.newCounter ?? credencial.contador);
          const cuenta = await almacen.usuario(credencial.usuario);
          if (!cuenta || cuenta.activo === false) return json(res, 403, { error: 'cuenta desactivada' });
          const sesion = crearSesion(ajustes.secreto, cuenta.usuario, cuenta.rol || 'usuario');
          /* Con «volver» (p. ej. desde /oauth) se regresa ahí en vez de al panel */
          const volver = [cuerpo && cuerpo.volver, url.searchParams.get('volver')]
            .map((x) => String(x || '')).find((x) => /^\/(?![\/\\])/.test(x)) || '';
          return json(res, 200,
            { ok: true, destino: volver || con(cuenta.rol === 'admin' ? '/admin' : '/panel') },
            conCookie(cookieDe(sesion, { seguro: protocoloDe(req) === 'https' }), cookieReto('', true, protocoloDe(req))));
        } catch (err) {
          return json(res, 401, { error: 'no se pudo verificar: ' + err.message });
        }
      }

      /* ---------------------------------------------------------- almacenes */
      if (camino === '/panel/almacenes' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const lista = [];
        for (const e of ['', ...(cuenta.espacios || [])]) {
          const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
          const docs = await almacen.listadoDe(dir);
          lista.push({
            espacio: e, direccion: `${dir}@${ajustes.dominio}`,
            documentos: docs.length, bytes: docs.reduce((t, d) => t + (Number(d.tamano) || 0), 0),
          });
        }
        const cuota = cuenta.cuota != null ? Number(cuenta.cuota) : ajustes.cuotaBase;
        return respuesta(res, 200, almacenesPagina({
          usuario: cuenta.usuario, dominio: ajustes.dominio, rol: cuenta.rol || 'usuario', almacenes: lista,
          cuota, usado: await almacen.totalUsado(cuenta.usuario), raiz: raizPeticion,
          aviso: String(url.searchParams.get('aviso') || ''),
        }));
      }

      /* ------------------------------------------------------------- buzón */
      if (camino === '/panel/buzon' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        return respuesta(res, 200, buzon({
          usuario: cuenta.usuario, dominio: ajustes.dominio, correos: await almacen.listarCorreos(cuenta.usuario),
          cuota: cuenta.cuota != null ? Number(cuenta.cuota) : ajustes.cuotaBase,
          usado: await almacen.bytesCorreo(cuenta.usuario),
          raiz: raizPeticion, rol: cuenta.rol || 'usuario', aviso: String(url.searchParams.get('aviso') || ''),
        }));
      }

      if (camino === '/panel/buzon/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        await almacen.borrarCorreo(cuenta.usuario, String(datos.id || ''));
        return redirigir(res, ruta('/panel/buzon?aviso=borrado'));
      }

      if (camino.startsWith('/panel/buzon/adjunto/') && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const partes = camino.slice('/panel/buzon/adjunto/'.length).split('/');
        let id = partes[0] || '';
        try { id = decodeURIComponent(id); } catch { /* tal cual */ }
        const idx = Number(partes[1]);
        const correo = await almacen.correoDe(cuenta.usuario, id);
        const adj = correo && correo.adjuntos && correo.adjuntos[idx];
        if (!adj) return json(res, 404, { error: 'no existe ese adjunto' });
        const limpio = String(adj.nombre || 'adjunto').replace(/[\r\n"\\]/g, '_');
        const ascii = limpio.replace(/[^\x20-\x7e]/g, '_');
        res.writeHead(200, {
          'Content-Type': adj.tipo || 'application/octet-stream',
          'Content-Length': adj.datos.length,
          'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(limpio)}`,
          'Cache-Control': 'no-store',
        });
        return res.end(adj.datos);
      }

      if (camino.startsWith('/panel/buzon/') && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        let id = camino.slice('/panel/buzon/'.length);
        try { id = decodeURIComponent(id); } catch { /* tal cual */ }
        const correo = await almacen.correoDe(cuenta.usuario, id);
        if (!correo) return redirigir(res, ruta('/panel/buzon'));
        await almacen.marcarCorreo(cuenta.usuario, id, true);
        return respuesta(res, 200, buzonCorreo({
          usuario: cuenta.usuario, correo: { ...correo, leido: true },
          raiz: raizPeticion, rol: cuenta.rol || 'usuario',
        }));
      }

      if (camino === '/panel') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        return respuesta(res, 200, panelUsuario({ raiz: raizPeticion, rol: cuenta.rol || 'usuario', usuario: cuenta.usuario }));
      }

      if (camino === '/panel/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        if (datos.id) await almacen.renombrarToken(cuenta.usuario, datos.id, datos.nombre);
        return redirigir(res, ruta('/panel'));
      }

      if (camino === '/panel/revocar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        for (const id of String(datos.ids || datos.id || datos.token || '').split(',').map((x) => x.trim()).filter(Boolean)) {
          await almacen.revocarToken(cuenta.usuario, id);
        }
        return redirigir(res, ruta('/panel'));
      }

      if (camino === '/panel/grupo/revocar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = String(datos.grupo || '').toLowerCase();
        if (!(await almacen.esMiembro(grupo, cuenta.usuario))) {
          return respuesta(res, 403, avisoPagina({ raiz: raizPeticion, titulo: 'No tienes acceso',
            texto: 'Ese almacén compartido no es tuyo.', enlace: '/panel/grupos', boton: 'Mis grupos' }));
        }
        const ids = String(datos.ids || '').split(',').map((x) => x.trim()).filter(Boolean);
        for (const id of ids) await almacen.revocarPorIdDeGrupo(grupo, id);
        return redirigir(res, ruta('/panel/grupos'));
      }

      if (camino === '/panel/espacio' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        if (datos.accion === 'borrar') {
          const esp = String(datos.espacio || '').toLowerCase();
          if (esp && (cuenta.espacios || []).includes(esp)) {
            await almacen.borrarEspacio(cuenta.usuario, esp);
            return redirigir(res, ruta('/panel/almacenes?aviso=borrado'));
          }
          return redirigir(res, ruta('/panel/almacenes'));
        }
        const nombre = String(datos.espacio || '').toLowerCase().trim();
        if (!espacioValido(nombre)) return redirigir(res, ruta('/panel/almacenes?aviso=nombre'));
        await almacen.crearEspacio(cuenta.usuario, nombre);
        return redirigir(res, ruta('/panel/almacenes?aviso=creado'));
      }

      if (camino === '/panel/almacen/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const viejo = String(datos.espacio || '').toLowerCase().trim();
        const nombre = String(datos.nombre || '').toLowerCase().trim();
        if (!viejo || !espacioValido(nombre)) return redirigir(res, ruta('/panel/almacenes?aviso=nombre'));
        const ok = await almacen.renombrarEspacioCuenta(cuenta.usuario, viejo, nombre);
        return redirigir(res, ruta(`/panel/almacenes?aviso=${ok ? 'renombrado' : 'ocupado'}`));
      }

      if (camino === '/panel/app/exportar') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const pedida = String(url.searchParams.get('app') || '');
        const modulos = String(url.searchParams.get('modulos') || '').split(',').filter(Boolean);
        const soloEspacio = url.searchParams.get('espacio');
        const nombres = soloEspacio === null ? ['', ...(cuenta.espacios || [])] : [String(soloEspacio)];
        const almacenes = [];
        for (const e of nombres) {
          const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
          /* Se salta lo que no se descifre (documentos de otra clave) en vez de fallar entero. */
          const copia = await documentosParaCopiaConAviso(almacen, dir);
          const vale = (d) => !modulos.length || modulos.includes(String(d.ruta).split('/')[0]);
          const documentos = copia.documentos.filter(vale);
          const ilegibles = copia.ilegibles.filter((r) => vale({ ruta: r }));
          if (documentos.length || ilegibles.length) {
            almacenes.push({ almacen: dir, documentos, ...(ilegibles.length ? { ilegibles } : {}) });
          }
        }
        const nombre = (pedida || 'todo').replace(/[^a-z0-9._-]+/gi, '-').toLowerCase();
        const cuerpo = JSON.stringify({
          usuario: cuenta.usuario, app: pedida || '', exportado: new Date().toISOString(), almacenes,
        }, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="remotemongo-${cuenta.usuario}-${nombre}-${new Date().toISOString().slice(0, 10)}.json"`,
          'Cache-Control': 'no-store',
        });
        return res.end(cuerpo);
      }

      if (camino === '/panel/grupo/exportar' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const nombreG = String(url.searchParams.get('grupo') || '').toLowerCase();
        const espacio = String(url.searchParams.get('espacio') || '').toLowerCase();
        if (!nombreG || (espacio && !espacioValido(espacio))) {
          return json(res, 400, { error: 'grupo o almacén no válido' });
        }
        const permiso = await almacen.permisoEnAlmacen(nombreG, espacio, cuenta.usuario);
        if (!permiso) return json(res, 403, { error: 'no tienes acceso a ese almacén del grupo' });
        const dir = espacio ? `${nombreG}+${espacio}` : nombreG;
        const copia = await exportacionDeUnAlmacen({
          almacen, dir, servidor: base(req),
          extra: { grupo: nombreG, ...(permiso !== 'rw' ? { soloLectura: true } : {}) },
        });
        const fecha = new Date().toISOString().slice(0, 10);
        return descargarJson(res, `remotemongo-grupo-${nombreG}${espacio ? `-${espacio}` : ''}-${fecha}.json`, copia);
      }

      if (camino === '/panel/misapps/exportar' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const nombreA = String(url.searchParams.get('app') || '').toLowerCase();
        const espacio = String(url.searchParams.get('espacio') || '').toLowerCase();
        if (!nombreA || (espacio && !espacioValido(espacio))) {
          return json(res, 400, { error: 'app o almacén no válido' });
        }
        const app = await almacen.app(nombreA);
        if (!app || !(await accesoApp(almacen, app, cuenta.usuario))) {
          return json(res, 403, { error: 'no tienes acceso a esa app' });
        }
        if (!Object.prototype.hasOwnProperty.call(app.almacenes || {}, espacio)) {
          return json(res, 404, { error: 'ese almacén no existe en la app' });
        }
        const dir = espacio ? `${nombreA}+${espacio}` : nombreA;
        const copia = await exportacionDeUnAlmacen({
          almacen, dir, servidor: base(req), extra: { app: nombreA },
        });
        const fecha = new Date().toISOString().slice(0, 10);
        return descargarJson(res, `remotemongo-app-${nombreA}${espacio ? `-${espacio}` : ''}-${fecha}.json`, copia);
      }

      if (camino === '/panel/exportar') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const pedido = url.searchParams.get('espacio');
        const copia = await exportacionDe({ almacen, cuenta, servidor: base(req) });
        if (pedido !== null) {
          const esp = pedido === '' ? '' : pedido.toLowerCase();
          copia.almacenes = copia.almacenes.filter((a) => a.almacen === (esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario));
        }
        const cuerpo = JSON.stringify(copia, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="remotemongo-${cuenta.usuario}-${new Date().toISOString().slice(0, 10)}.json"`,
          'Cache-Control': 'no-store',
        });
        return res.end(cuerpo);
      }

      if (camino === '/panel/importar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        let cuerpo;
        try { cuerpo = JSON.parse((await leerCuerpo(req)).toString('utf8')); } catch {
          return json(res, 400, { error: 'el fichero no es JSON válido' });
        }
        let exp = cuerpo.exportacion || cuerpo;
        if (!exp || !Array.isArray(exp.almacenes)) {
          return json(res, 400, { error: 'no parece una copia de RemoteMongo: falta «almacenes»' });
        }
        const modo = cuerpo.modo === 'reemplazar' ? 'reemplazar' : 'fusionar';
        /* Destino concreto: la copia se mete entera en ese almacén (cuenta, grupo o app propia). */
        if (cuerpo.destino && typeof cuerpo.destino === 'object') {
          const tipo = String(cuerpo.destino.tipo || '');
          const espacio = String(cuerpo.destino.espacio || '').toLowerCase();
          if (espacio && !espacioValido(espacio)) return json(res, 400, { error: 'nombre de almacén no válido' });
          const docsDe = (filtro) => exp.almacenes.filter(filtro).flatMap((a) => a.documentos || []);
          if (tipo === 'cuenta') {
            const documentos = docsDe((a) => !a.grupo && !a.app);
            exp = { almacenes: [{ almacen: espacio ? `${cuenta.usuario}+${espacio}` : cuenta.usuario, documentos }] };
          } else if (tipo === 'grupo') {
            const grupo = String(cuerpo.destino.grupo || '').toLowerCase();
            if (!grupo) return json(res, 400, { error: 'falta el grupo' });
            const g = await almacen.grupo(grupo);
            if (!g || !Object.prototype.hasOwnProperty.call(g.almacenes || {}, espacio)) {
              return json(res, 404, { error: 'ese almacén no existe en el grupo' });
            }
            if ((await almacen.permisoEnAlmacen(grupo, espacio, cuenta.usuario)) !== 'rw') {
              return json(res, 403, { error: 'En ese almacén del grupo no puedes escribir.' });
            }
            const dir = espacio ? `${grupo}+${espacio}` : grupo;
            let documentos = docsDe((a) => a.grupo === grupo && String(a.almacen || '') === dir);
            if (!documentos.length) documentos = docsDe((a) => a.grupo === grupo);
            if (!documentos.length) documentos = docsDe((a) => !a.grupo && !a.app);
            exp = { almacenes: [{ almacen: dir, grupo, documentos }] };
          } else if (tipo === 'app') {
            const nombreApp = String(cuerpo.destino.app || '').toLowerCase();
            const app = await almacen.app(nombreApp);
            if (!app) return json(res, 404, { error: 'esa app no existe' });
            if (!Object.prototype.hasOwnProperty.call(app.almacenes || {}, espacio)) {
              return json(res, 404, { error: 'ese almacén no existe en la app' });
            }
            if (permisoEnAlmacenApp(app, espacio, cuenta.usuario) !== 'rw') {
              return json(res, 403, { error: 'En ese almacén de la app no puedes escribir.' });
            }
            const dir = espacio ? `${nombreApp}+${espacio}` : nombreApp;
            let documentos = docsDe((a) => a.app === nombreApp && String(a.almacen || '') === dir);
            if (!documentos.length) documentos = docsDe((a) => a.app === nombreApp);
            if (!documentos.length) documentos = docsDe((a) => a.grupo === nombreApp);
            if (!documentos.length) documentos = docsDe((a) => !a.grupo && !a.app);
            exp = { almacenes: [{ almacen: dir, app: nombreApp, documentos }] };
          } else {
            return json(res, 400, { error: 'destino desconocido' });
          }
        }
        const resultado = await importarAlmacenes({
          almacen, cuenta, exportacion: exp, modo, cuotaMax: await cuotaDe(cuenta.usuario),
        });
        return json(res, 200, resultado);
      }

      /* ------------------------------------------------------------ mis apps */
      if (camino === '/panel/misapps' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const apps = await almacen.appsDe(cuenta.usuario);
        const lista = [];
        for (const g of apps) {
          let documentos = 0;
          let bytes = 0;
          let conectadas = 0;
          for (const espacio of Object.keys(g.almacenes || {})) {
            const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
            const m = await almacen.resumenMetadatos(dir);
            documentos += m.categorias.reduce((s, c) => s + (Number(c.documentos) || 0), 0);
            bytes += Number(m.totalBytes) || 0;
            conectadas += m.apps.length;
          }
          lista.push({
            ...g, dominio: ajustes.dominio, nAlmacenes: Object.keys(g.almacenes || {}).length,
            documentos, bytes, conectadas,
          });
        }
        return respuesta(res, 200, misAppsPagina({
          usuario: cuenta.usuario, rol: cuenta.rol || 'usuario', apps: lista, dominio: ajustes.dominio,
          raiz: raizPeticion, aviso: String(url.searchParams.get('aviso') || ''),
        }));
      }

      if (camino.startsWith('/panel/misapps/') && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        let partes = [];
        try {
          partes = camino.slice('/panel/misapps/'.length).split('/').filter(Boolean).map(decodeURIComponent);
        } catch { partes = []; }
        const nombre = String(partes[0] || '').toLowerCase();
        const seccion = ['almacenes', 'conectadas', 'gateway'].includes(partes[1]) ? partes[1] : 'resumen';
        if (!nombre) return redirigir(res, ruta('/panel/misapps'));
        const app = await almacen.app(nombre);
        if (!app || !(await accesoApp(almacen, app, cuenta.usuario))) {
          return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
        }
        if (seccion === 'gateway' && app.creador !== cuenta.usuario) {
          return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(nombre)}?aviso=permiso`));
        }
        if (partes.length > 2) {
          return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(nombre)}/${seccion}`));
        }
        const almacenes = [];
        for (const espacio of Object.keys(app.almacenes || {})) {
          const dir = espacio ? `${app.nombre}+${espacio}` : app.nombre;
          const docs = await almacen.listadoDe(dir);
          almacenes.push({
            espacio, direccion: `${dir}@${ajustes.dominio}`, creador: app.almacenes[espacio].creador,
            escritura: app.almacenes[espacio].escritura || [],
            lectura: app.almacenes[espacio].lectura || [],
            abierto: app.almacenes[espacio].abierto || 'nadie',
            documentos: docs.length, bytes: docs.reduce((t, d) => t + (Number(d.tamano) || 0), 0),
          });
        }
        const conectadas = [];
        const vistos = new Set();
        for (const al of almacenes) {
          const dir = al.espacio ? `${app.nombre}+${al.espacio}` : app.nombre;
          const tokens = await almacen.listarTokens(dir);
          for (const t of tokens) {
            if (vistos.has(t.id)) continue;
            vistos.add(t.id);
            const extra = (t.extra || []).find((e) => e.direccion === dir);
            conectadas.push({
              id: t.id, app: t.app, etiqueta: t.etiqueta || '',
              scope: t.usuario === dir ? (t.scopePedido || t.scope) : (extra ? extra.scope : t.scope),
              dispositivo: t.dispositivo || '', creado: t.creado, aprobadoPor: t.aprobadoPor || '',
              direccion: al.direccion,
            });
          }
        }
        const cuentas = (await almacen.listarUsuarios()).map((u) => u.usuario);
        const conPermiso = { ...app, puedeCrear: await almacen.puedeCrearAlmacen(app.nombre, cuenta.usuario) };
        const gateway = seccion === 'gateway'
          ? normalizarGateway((await almacen.gatewayDe(app.nombre)) || gatewayVacio(app.nombre), { titulo: app.nombre })
          : null;
        return respuesta(res, 200, fichaApp({
          usuario: cuenta.usuario, rol: cuenta.rol || 'usuario', app: conPermiso, seccion,
          almacenes, conectadas, cuentas, dominio: ajustes.dominio, raiz: raizPeticion,
          gateway, aviso: String(url.searchParams.get('aviso') || ''),
        }));
      }

      if (camino === '/panel/misapps/crear' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const nombre = String(datos.nombre || '').trim().toLowerCase();
        if (!usuarioValido(nombre)) return redirigir(res, ruta('/panel/misapps?aviso=nombre'));
        if (await almacen.usuario(nombre) || await almacen.grupo(nombre)) {
          return redirigir(res, ruta('/panel/misapps?aviso=ocupado'));
        }
        await almacen.crearApp({ nombre, creador: cuenta.usuario });
        return redirigir(res, ruta('/panel/misapps?aviso=creado'));
      }

      if (camino === '/panel/misapps/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (app && app.creador === cuenta.usuario) {
          await almacen.anotar({
            direccion: app.nombre, quien: cuenta.usuario, app: 'panel', accion: 'borrar app', ruta: '',
          });
          await almacen.borrarGrupo(app.nombre);
          return redirigir(res, ruta('/panel/misapps?aviso=borrado'));
        }
        return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
      }

      if (camino === '/panel/misapps/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app || app.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
        const nombre = String(datos.nombre || '').toLowerCase().trim();
        if (!usuarioValido(nombre)) return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(app.nombre)}?aviso=nombre`));
        const ok = await almacen.renombrarGrupo(app.nombre, nombre);
        if (!ok) return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(app.nombre)}?aviso=ocupado`));
        return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(nombre)}?aviso=renombrada`));
      }

      if (camino === '/panel/misapps/almacen/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        const viejo = String(datos.espacio || '').toLowerCase().trim();
        const almacenDatos = (app.almacenes || {})[viejo];
        if (!almacenDatos || !viejo || (almacenDatos.creador !== cuenta.usuario && app.creador !== cuenta.usuario)) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        const nombre = String(datos.nombre || '').toLowerCase().trim();
        if (!espacioValido(nombre)) return redirigir(res, ruta(`${base}?aviso=nombre`));
        const ok = await almacen.renombrarEspacioGrupo(app.nombre, viejo, nombre);
        return redirigir(res, ruta(`${base}?aviso=${ok ? 'renombrado' : 'ocupado'}`));
      }

      if (camino === '/panel/misapps/almacen' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        if (!(await almacen.puedeCrearAlmacen(app.nombre, cuenta.usuario))) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        const espacio = String(datos.espacio || '').trim().toLowerCase();
        if (!espacioValido(espacio)) return redirigir(res, ruta(`${base}?aviso=nombre`));
        const creado = await almacen.crearAlmacenGrupo(app.nombre, espacio, cuenta.usuario);
        return redirigir(res, ruta(`${base}?aviso=${creado ? 'espacio' : 'ocupado'}`));
      }

      if (camino === '/panel/misapps/almacen/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        const espacio = String(datos.espacio || '').toLowerCase();
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        const almacenDatos = espacio && (app.almacenes || {})[espacio];
        if (!almacenDatos || (almacenDatos.creador !== cuenta.usuario && app.creador !== cuenta.usuario)) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        await almacen.anotar({
          direccion: `${app.nombre}+${espacio}`, quien: cuenta.usuario, app: 'panel', accion: 'borrar almacén', ruta: '',
        });
        await almacen.borrarAlmacenGrupo(app.nombre, espacio);
        return redirigir(res, ruta(`${base}?aviso=borrado_almacen`));
      }

      if (camino === '/panel/misapps/escritura' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        const espacio = String(datos.espacio || '').toLowerCase();
        const almacenDatos = (app.almacenes || {})[espacio];
        if (!almacenDatos || (almacenDatos.creador !== cuenta.usuario && app.creador !== cuenta.usuario)) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        const miembro = String(datos.miembro || '').trim().toLowerCase();
        if (!miembro || miembro === app.creador || miembro === almacenDatos.creador || !(await almacen.usuario(miembro))) {
          return redirigir(res, ruta(`${base}?aviso=miembro_malo`));
        }
        await almacen.darEscritura(app.nombre, espacio, miembro, String(datos.si || '') === '1');
        return redirigir(res, ruta(`${base}?aviso=escritura`));
      }

      if (camino === '/panel/misapps/abierto' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        const espacio = String(datos.espacio || '').toLowerCase();
        const almacenDatos = (app.almacenes || {})[espacio];
        if (!almacenDatos) return redirigir(res, ruta(`${base}?aviso=permiso`));
        if (almacenDatos.creador !== cuenta.usuario && app.creador !== cuenta.usuario) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        const ok = await almacen.setApertura(app.nombre, espacio, String(datos.abierto || 'nadie'));
        return redirigir(res, ruta(`${base}?aviso=${ok ? 'abierto' : 'permiso'}`));
      }

      if (camino === '/panel/misapps/permiso' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app) return redirigir(res, ruta('/panel/misapps'));
        const base = `/panel/misapps/${encodeURIComponent(app.nombre)}/almacenes`;
        const espacio = String(datos.espacio || '').toLowerCase();
        const almacenDatos = (app.almacenes || {})[espacio];
        if (!almacenDatos || (almacenDatos.creador !== cuenta.usuario && app.creador !== cuenta.usuario)) {
          return redirigir(res, ruta(`${base}?aviso=permiso`));
        }
        const usuario = String(datos.usuario || '').trim().toLowerCase();
        if (!usuario || usuario === app.creador || usuario === almacenDatos.creador || !(await almacen.usuario(usuario))) {
          return redirigir(res, ruta(`${base}?aviso=miembro_malo`));
        }
        const nivel = String(datos.nivel || '');
        if (!['r', 'rw', ''].includes(nivel)) return redirigir(res, ruta(`${base}?aviso=permiso`));
        await almacen.darEscritura(app.nombre, espacio, usuario, nivel === 'rw');
        await almacen.darLectura(app.nombre, espacio, usuario, nivel === 'r');
        return redirigir(res, ruta(`${base}?aviso=permisos`));
      }

      /* Configuración del gateway (OpenAPI + variables de entorno): solo el dueño de la app. */
      if (camino === '/panel/misapps/gateway/variable' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app || app.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
        const volver = `/panel/misapps/${encodeURIComponent(app.nombre)}/gateway`;
        const actual = normalizarGateway((await almacen.gatewayDe(app.nombre)) || gatewayVacio(app.nombre), { titulo: app.nombre });
        const vars = { ...(actual['x-env'] || {}) };
        const nombreVar = String(datos.nombre || '').trim();
        if (String(datos.accion || '') === 'borrar') {
          delete vars[nombreVar];
          await almacen.guardarGateway(app.nombre, { ...actual, 'x-env': vars });
          return redirigir(res, ruta(`${volver}?aviso=variable_borrada`));
        }
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nombreVar)) return redirigir(res, ruta(`${volver}?aviso=variable_nombre`));
        const original = String(datos.original || '').trim();
        if (original && original !== nombreVar) {
          if (Object.prototype.hasOwnProperty.call(vars, nombreVar)) {
            return redirigir(res, ruta(`${volver}?aviso=variable_existe`));
          }
          if (Object.prototype.hasOwnProperty.call(vars, original)) delete vars[original];
        }
        vars[nombreVar] = String(datos.valor ?? '');
        await almacen.guardarGateway(app.nombre, { ...actual, 'x-env': vars });
        return redirigir(res, ruta(`${volver}?aviso=variable`));
      }

      if (camino === '/panel/misapps/gateway/endpoint' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const crudo = (await leerCuerpo(req)).toString('utf8');
        const params = new URLSearchParams(crudo);
        const datos = Object.fromEntries(params);
        const app = await almacen.app(datos.app);
        if (!app || app.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
        const volver = `/panel/misapps/${encodeURIComponent(app.nombre)}/gateway`;
        const actual = normalizarGateway((await almacen.gatewayDe(app.nombre)) || gatewayVacio(app.nombre), { titulo: app.nombre });
        const rutaEnd = String(datos.ruta || '').trim();
        const clave = `/${rutaEnd.replace(/^\/+|\/+$/g, '')}`;
        if (clave === '/' || /\s|\.\./.test(clave)) return redirigir(res, ruta(`${volver}?aviso=ruta`));
        const metodo = String(datos.metodo || '').toLowerCase();
        if (!METODOS.includes(metodo)) return redirigir(res, ruta(`${volver}?aviso=metodo`));
        const paths = { ...(actual.paths || {}) };
        if (String(datos.accion || '') === 'borrar') {
          if (paths[clave]) {
            const copia = { ...paths[clave] };
            delete copia[metodo];
            if (Object.keys(copia).length) paths[clave] = copia; else delete paths[clave];
          }
          await almacen.guardarGateway(app.nombre, { ...actual, paths });
          return redirigir(res, ruta(`${volver}?aviso=endpoint_borrado`));
        }
        const destino = String(datos.destino || '').trim();
        if (!destino) return redirigir(res, ruta(`${volver}?aviso=destino`));
        const cabeceras = {};
        for (const linea of String(datos.cabeceras || '').split(/\r?\n/)) {
          if (!linea.trim()) continue;
          const pos = linea.indexOf(':');
          if (pos < 1) return redirigir(res, ruta(`${volver}?aviso=cabecera`));
          cabeceras[linea.slice(0, pos).trim()] = linea.slice(pos + 1).trim();
        }
        const previa = paths[clave] && paths[clave][metodo] ? paths[clave][metodo] : {};
        const traeAcceso = params.has('acceso');
        const acceso = traeAcceso
          ? (['usuarios', 'autenticados'].includes(String(datos.acceso || '')) ? String(datos.acceso) : 'todos')
          : (['usuarios', 'autenticados'].includes(previa['x-acceso']) ? previa['x-acceso'] : 'todos');
        let usuarios = Array.isArray(previa['x-usuarios'])
          ? [...new Set(previa['x-usuarios'].map((u) => String(u).trim().toLowerCase()).filter(Boolean))] : [];
        if (acceso === 'usuarios') {
          if (traeAcceso || params.has('usuarios') || !previa['x-acceso']) {
            const marcados = [...new Set(params.getAll('usuarios').map((u) => String(u).trim().toLowerCase()).filter(Boolean))];
            for (const u of marcados) {
              if (!(await almacen.usuario(u))) return redirigir(res, ruta(`${volver}?aviso=usuario`));
            }
            if (!marcados.length) return redirigir(res, ruta(`${volver}?aviso=usuarios`));
            usuarios = marcados;
          } else if (!usuarios.length) {
            return redirigir(res, ruta(`${volver}?aviso=usuarios`));
          }
        } else {
          usuarios = [];
        }
        const nuevaOp = { ...previa, 'x-upstream-url': destino, 'x-acceso': acceso, 'x-usuarios': usuarios };
        if (Object.keys(cabeceras).length) nuevaOp['x-headers'] = cabeceras; else delete nuevaOp['x-headers'];
        paths[clave] = { ...(paths[clave] || {}), [metodo]: nuevaOp };
        await almacen.guardarGateway(app.nombre, { ...actual, paths });
        return redirigir(res, ruta(`${volver}?aviso=endpoint`));
      }

      if (camino === '/panel/misapps/gateway/openapi' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app || app.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/misapps?aviso=permiso'));
        const volver = `/panel/misapps/${encodeURIComponent(app.nombre)}/gateway`;
        let doc;
        try { doc = JSON.parse(String(datos.texto || '')); } catch {
          return redirigir(res, ruta(`${volver}?aviso=json`));
        }
        let limpio;
        try {
          limpio = normalizarGateway(doc, { titulo: app.nombre });
        } catch (e) {
          return redirigir(res, ruta(`${volver}?aviso=openapi`));
        }
        await almacen.guardarGateway(app.nombre, limpio);
        return redirigir(res, ruta(`${volver}?aviso=openapi_guardado`));
      }

      if (camino === '/panel/misapps/revocar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const app = await almacen.app(datos.app);
        if (!app || !(await accesoApp(almacen, app, cuenta.usuario))) {
          return respuesta(res, 403, avisoPagina({ raiz: raizPeticion, titulo: 'No tienes acceso',
            texto: 'Esa app no es tuya.', enlace: '/panel/misapps', boton: 'Mis Apps' }));
        }
        const ids = String(datos.ids || '').split(',').map((x) => x.trim()).filter(Boolean);
        for (const id of ids) await almacen.revocarPorIdDeGrupo(app.nombre, id);
        return redirigir(res, ruta(`/panel/misapps/${encodeURIComponent(app.nombre)}/conectadas?aviso=revocado`));
      }

      /* ---------------------------------------------------- almacenes compartidos */
      if (camino === '/panel/grupos') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const suyos = await almacen.gruposDe(cuenta.usuario);
        const todos = (await almacen.listarUsuarios()).map((u) => u.usuario);
        const codigo = url.searchParams.get('aviso');
        const conApps = [];
        for (const g of suyos) {
          const todas = [];
          const conUsuarios = {};
          for (const espacio of Object.keys(g.almacenes || {})) {
            const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
            const m = await almacen.resumenMetadatos(dir);
            todas.push(...m.apps.map((a) => ({ ...a, espacio })));
            /* quién ha autorizado alguna app contra este almacén (cuentas ajenas al grupo) */
            conUsuarios[espacio] = {
              ...g.almacenes[espacio],
              usuarios: await almacen.usuariosDeAlmacen(g.nombre, espacio, g.miembros || []),
            };
          }
          const modulos = [...new Set(todas.map((a) => String(a.scope || "").split(":")[0])
            .filter((m) => m && m !== "*"))];
          conApps.push({ ...g, almacenes: conUsuarios, dominio: ajustes.dominio, apps: agruparApps(todas, modulos) });
        }
        return respuesta(res, 200, paginaGrupos({
          usuario: cuenta.usuario, raiz: raizPeticion, cuentas: todos, rol: cuenta.rol || 'usuario',
          grupos: conApps,
          aviso: codigo === 'renombrado' ? 'Nombre cambiado.'
            : codigo === 'crear' ? 'Quién puede crear almacenes: actualizado.'
            : codigo === 'abierto' ? 'Quién puede entrar en el almacén: actualizado.'
            : codigo === 'creado' ? 'Grupo creado.' : codigo === 'miembro' ? 'Miembros actualizados.'
            : codigo === 'espacio' ? 'Almacén del grupo creado.' : '',
          error: codigo === 'ocupado' ? 'Ese nombre ya es de una cuenta o de otro grupo.'
            : codigo === 'nombre' ? 'El nombre no vale: minúsculas, números, punto, guion o guion bajo.'
              : codigo === 'permiso' ? 'Solo el creador del grupo puede cambiar los miembros y quién crea almacenes.' : '',
        }));
      }

      if (camino === '/panel/grupo' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const nombre = String(datos.grupo || '').trim().toLowerCase();
        if (!usuarioValido(nombre)) return redirigir(res, ruta('/panel/grupos?aviso=nombre'));
        if (await almacen.usuario(nombre) || await almacen.grupo(nombre)) {
          return redirigir(res, ruta('/panel/grupos?aviso=ocupado'));
        }
        await almacen.crearGrupo({ nombre, creador: cuenta.usuario });
        return redirigir(res, ruta('/panel/grupos?aviso=creado'));
      }

      if (camino === '/panel/grupo/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        if (!grupo || grupo.tipo === 'app' || grupo.creador !== cuenta.usuario) {
          return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        }
        const nombre = String(datos.nombre || '').toLowerCase().trim();
        if (!usuarioValido(nombre)) return redirigir(res, ruta('/panel/grupos?aviso=nombre'));
        const ok = await almacen.renombrarGrupo(grupo.nombre, nombre);
        return redirigir(res, ruta(`/panel/grupos?aviso=${ok ? 'renombrado' : 'ocupado'}`));
      }

      if (camino === '/panel/grupo/espacio/renombrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        const viejo = String(datos.espacio || '').toLowerCase().trim();
        const almacenDatos = grupo && (grupo.almacenes || {})[viejo];
        if (!grupo || grupo.tipo === 'app' || !almacenDatos || !viejo
          || (almacenDatos.creador !== cuenta.usuario && grupo.creador !== cuenta.usuario)) {
          return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        }
        const nombre = String(datos.nombre || '').toLowerCase().trim();
        if (!espacioValido(nombre)) return redirigir(res, ruta('/panel/grupos?aviso=nombre'));
        const ok = await almacen.renombrarEspacioGrupo(grupo.nombre, viejo, nombre);
        return redirigir(res, ruta(`/panel/grupos?aviso=${ok ? 'renombrado' : 'ocupado'}`));
      }

      if (camino === '/panel/grupo/miembro' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        if (!grupo || grupo.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        const miembro = String(datos.miembro || '').trim().toLowerCase();
        if (!miembro || !(await almacen.usuario(miembro))) return redirigir(res, ruta('/panel/grupos?aviso=miembro'));
        if (miembro === grupo.creador) return redirigir(res, ruta('/panel/grupos?aviso=miembro'));
        const dentro = String(datos.accion || '') !== 'quitar';
        await almacen.ponerMiembro(grupo.nombre, miembro, dentro);
        return redirigir(res, ruta('/panel/grupos?aviso=miembro'));
      }

      // cualquier miembro crea almacenes del grupo; el creador del almacén da la escritura
      if (camino === '/panel/grupo/espacio' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        if (!grupo || !(await almacen.puedeCrearAlmacen(grupo.nombre, cuenta.usuario))) {
          return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        }
        const espacio = String(datos.espacio || '').trim().toLowerCase();
        if (!espacioValido(espacio)) return redirigir(res, ruta('/panel/grupos?aviso=nombre'));
        const creado = await almacen.crearAlmacenGrupo(grupo.nombre, espacio, cuenta.usuario);
        return redirigir(res, ruta(`/panel/grupos?aviso=${creado ? 'espacio' : 'ocupado'}`));
      }

      /* El creador del grupo decide quién de los miembros puede crear almacenes nuevos. */
      if (camino === '/panel/grupo/crear' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        if (!grupo || grupo.creador !== cuenta.usuario) return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        await almacen.darCrearAlmacen(grupo.nombre, String(datos.miembro || ''), String(datos.si || '') === '1');
        return redirigir(res, ruta('/panel/grupos?aviso=crear'));
      }

      /* Abrir el almacén a cualquier cuenta del servidor, o volver a solo miembros */
      if (camino === '/panel/grupo/abierto' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        const espacio = String(datos.espacio || '').toLowerCase();
        const almacenDatos = grupo && (grupo.almacenes || {})[espacio];
        if (!almacenDatos || almacenDatos.creador !== cuenta.usuario) {
          return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        }
        const ok = await almacen.setApertura(grupo.nombre, espacio, String(datos.abierto || 'nadie'));
        return redirigir(res, ruta(`/panel/grupos?aviso=${ok ? 'abierto' : 'nombre'}`));
      }

      /* Registro de operaciones de un almacén (propio o de grupo) */
      if (camino === '/panel/registro') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));

        const pedidoGrupo = String(url.searchParams.get('grupo') || '').trim().toLowerCase();
        const direccion = String(url.searchParams.get('direccion') || '').trim().toLowerCase();
        let nombreMostrar = '';
        let base = {};
        let conAlmacen = false;
        let todas = [];
        let appPropia = '';

        if (pedidoGrupo) {
          /* Por grupo o app: lo de todos sus almacenes, para el creador, un miembro de la app o administración. */
          const g = await almacen.grupo(pedidoGrupo);
          const esApp = Boolean(g && g.tipo === 'app');
          const volverReg = esApp ? `/panel/misapps/${encodeURIComponent(g.nombre)}` : '/panel/grupos';
          if (!g) return redirigir(res, ruta('/panel/grupos'));
          const permitidoReg = g.creador === cuenta.usuario || cuenta.rol === 'admin'
            || (esApp && (await accesoApp(almacen, g, cuenta.usuario)));
          if (!permitidoReg) return redirigir(res, ruta(volverReg));
          if (esApp && (g.creador === cuenta.usuario || (await accesoApp(almacen, g, cuenta.usuario)))) {
            appPropia = g.nombre;
          }
          for (const espacio of Object.keys(g.almacenes || {})) {
            const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
            const suyas = await almacen.operacionesDe(dir, 300);
            todas.push(...suyas.map((o) => ({ ...o, direccion: dir })));
          }
          const soloAlmacen = String(url.searchParams.get('espacio') || '').toLowerCase();
          if (soloAlmacen) todas = todas.filter((o) => o.direccion === `${g.nombre}+${soloAlmacen}`);
          nombreMostrar = soloAlmacen ? `${g.nombre}+${soloAlmacen}` : `${g.nombre} (todos los almacenes)`;
          base = soloAlmacen ? { grupo: g.nombre, espacio: soloAlmacen } : { grupo: g.nombre };
          conAlmacen = true;
        } else if (direccion) {
          const { cuenta: nombre, espacio } = partirDireccion(direccion);
          let permitido = false;
          if (nombre) {
            const usu = await almacen.usuario(nombre);
            if (usu) permitido = cuenta.usuario === nombre || cuenta.rol === 'admin';
            else {
              const g = await almacen.grupo(nombre);
              const alm = g && (g.almacenes || {})[espacio];
              permitido = Boolean(g && (g.creador === cuenta.usuario || (alm && alm.creador === cuenta.usuario)
                || cuenta.rol === 'admin'
                || (g.tipo === 'app' && (await accesoApp(almacen, g, cuenta.usuario)))));
              if (permitido && g && g.tipo === 'app'
                && (g.creador === cuenta.usuario || (await accesoApp(almacen, g, cuenta.usuario)))) {
                appPropia = g.nombre;
              }
            }
          }
          if (!permitido) return redirigir(res, ruta('/panel/grupos'));
          todas = await almacen.operacionesDe(direccion, 300);
          nombreMostrar = direccion;
          base = { direccion };
        } else if (cuenta.rol === 'admin') {
          todas = await almacen.operacionesGlobales(300);
          nombreMostrar = 'todos los almacenes';
          conAlmacen = true;
        } else {
          return redirigir(res, ruta('/panel/grupos'));
        }

        todas.sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));

        /* Filtros: carpeta (el módulo, la primera parte de la ruta), app, conexión y quién. */
        const filtros = {
          carpeta: String(url.searchParams.get('carpeta') || '').trim(),
          app: String(url.searchParams.get('app') || '').trim(),
          conexion: String(url.searchParams.get('conexion') || '').trim(),
          quien: String(url.searchParams.get('quien') || '').trim().toLowerCase(),
        };
        const carpetaDe = (o) => String(o.ruta || '').split('/')[0];
        const etiquetaConexion = (o) => `${o.dispositivo || 'dispositivo sin nombre'} · ${o.app || 'app'}${o.quien ? ` · ${o.quien}` : ''}`;
        const opciones = {
          carpetas: [...new Set(todas.map(carpetaDe).filter(Boolean))].sort(),
          apps: [...new Set(todas.map((o) => o.app).filter(Boolean))].sort(),
          conexiones: [...new Map(todas.filter((o) => o.conexion)
            .map((o) => [o.conexion, etiquetaConexion(o)])).entries()]
            .map(([id, texto]) => ({ id, texto })),
          quienes: [...new Set(todas.map((o) => o.quien).filter(Boolean))].sort(),
        };
        const ops = todas.filter((o) => (!filtros.carpeta || o.ruta === filtros.carpeta
          || String(o.ruta || '').startsWith(`${filtros.carpeta}/`))
          && (!filtros.app || o.app === filtros.app)
          && (!filtros.conexion || o.conexion === filtros.conexion)
          && (!filtros.quien || o.quien === filtros.quien));

        return respuesta(res, 200, registro({
          usuario: cuenta.usuario, raiz: raizPeticion, direccion: direccion || pedidoGrupo || '', rol: cuenta.rol || 'usuario',
          nombre: nombreMostrar, ops: ops.slice(0, 100), conAlmacen, limite: 100,
          filtros, opciones, base, appPropia,
        }));
      }

      if (camino === '/panel/grupo/escritura' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        const espacio = String(datos.espacio || '').toLowerCase();
        const almacenDatos = grupo && (grupo.almacenes || {})[espacio];
        if (!almacenDatos || almacenDatos.creador !== cuenta.usuario) {
          return redirigir(res, ruta('/panel/grupos?aviso=permiso'));
        }
        const miembro = String(datos.miembro || '').trim().toLowerCase();
        if (!grupo.miembros.includes(miembro)) return redirigir(res, ruta('/panel/grupos?aviso=miembro'));
        const si = String(datos.si || '') === '1';
        await almacen.darEscritura(grupo.nombre, espacio, miembro, si);
        return redirigir(res, ruta('/panel/grupos?aviso=escritura'));
      }

      /* El panel también deja rastro: se anotan los borrados hechos a mano */
      if (camino === '/panel/grupo/almacen/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        const espacio = String(datos.espacio || '').toLowerCase();
        /* El almacén por defecto es el propio grupo: borrarlo es borrar el grupo entero. */
        if (grupo && espacio === '') {
          if (grupo.creador === cuenta.usuario) {
            await almacen.anotar({
              direccion: grupo.nombre, quien: cuenta.usuario, app: 'panel', accion: 'borrar grupo', ruta: '',
            });
            await almacen.borrarGrupo(grupo.nombre);
          }
          return redirigir(res, ruta('/panel/grupos'));
        }
        const almacenDatos = grupo && (grupo.almacenes || {})[espacio];
        if (almacenDatos && almacenDatos.creador === cuenta.usuario) {
          await almacen.anotar({
            direccion: espacio ? `${grupo.nombre}+${espacio}` : grupo.nombre,
            quien: cuenta.usuario, app: 'panel', accion: 'borrar almacén', ruta: '',
          });
          await almacen.borrarAlmacenGrupo(grupo.nombre, espacio);
        }
        return redirigir(res, ruta('/panel/grupos'));
      }

      if (camino === '/panel/grupo/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const grupo = await almacen.grupo(datos.grupo);
        if (grupo && grupo.creador === cuenta.usuario) await almacen.borrarGrupo(grupo.nombre);
        return redirigir(res, ruta('/panel/grupos'));
      }

      /* ------------------------------------------------- vistas por carpeta */
      if (camino === '/panel/carpeta/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const carpeta = String(datos.carpeta || '').trim();
        const solo = datos.espacio === undefined || datos.espacio === null ? null : String(datos.espacio).toLowerCase();
        if (carpeta) {
          const almacenes = solo === null ? ['', ...(cuenta.espacios || [])] : [solo];
          for (const e of almacenes) {
            const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
            const suyos = (await almacen.listadoDe(dir))
              .filter((d) => String(d.path).startsWith(`${carpeta}/`));
            for (const d of suyos) await almacen.borrar(dir, d.path);
            // y los permisos de las apps que pedían esa carpeta
            for (const token of await almacen.listarTokens(dir)) {
              if (String(token.scope || '').split(':')[0] === carpeta) {
                await almacen.revocarPorApp(dir, token.app, token.scope);
              }
            }
          }
        }
        return redirigir(res, ruta('/panel'));
      }


      if (camino === '/panel/apps') {
        /* Los grupos ya se ven en /panel/grupos, con sus apps y sus datos. */
        return redirigir(res, ruta('/panel/grupos'));
      }

      if (camino === '/panel/app' && req.method === 'GET') {
        /* Enlaces antiguos (/panel/app?app=cuadra): a los documentos de esa carpeta,
           no al panel, que es lo que venía pasando. */
        const app = String(url.searchParams.get('app') || url.searchParams.get('modulo') || '').trim();
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        if (!app) return redirigir(res, ruta('/panel'));
        const gr = String(url.searchParams.get('grupo') || '').toLowerCase();
        const destino = `/panel/datos?folder=${encodeURIComponent(app)}`
          + (esp ? `&espacio=${encodeURIComponent(esp)}` : '')
          + (gr ? `&grupo=${encodeURIComponent(gr)}` : '');
        return redirigir(res, ruta(destino));
      }

      /* La página vieja de carpetas ya no existe: es el explorador de datos. */
      if (camino === '/panel/carpetas') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        const base = grupo
          ? `/datos/grupo/${encodeURIComponent(grupo)}`
          : `/datos/usuario/${encodeURIComponent(cuenta.usuario)}`;
        return redirigir(res, ruta(`${base}${esp ? `/espacio/${encodeURIComponent(esp)}` : ''}`));
      }

      /* Explorador de datos con rutas limpias, en español:
         /datos/grupo/<grupo>/[espacio/<almacén>/]carpeta/<ruta...>
         /datos/usuario/<usuario>/[espacio/<almacén>/]carpeta/<ruta...>
         Las URLs con query (/panel/datos?folder=…&espacio=…&grupo=…) redirigen a estas. */
      const urlDatos = (usuarioCuenta, { grupo = '', esp = '', carpeta = '' } = {}) => {
        const base = grupo
          ? `/datos/grupo/${encodeURIComponent(grupo)}`
          : `/datos/usuario/${encodeURIComponent(usuarioCuenta)}`;
        const conEsp = esp ? `/espacio/${encodeURIComponent(esp)}` : '';
        const resto = String(carpeta || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
        return `${base}${conEsp}${resto ? `/carpeta/${resto}` : ''}`;
      };

      async function vistaDatos(res, cuenta, { grupo = '', esp = '', carpeta = '', dir, aviso = '' }) {
        const listado = await almacen.listadoDe(dir);
        const prefijo = carpeta ? `${carpeta}/` : '';
        const docs = listado.filter((d) => {
          const ruta = String(d.path || '');
          if (!ruta.startsWith(prefijo)) return false;
          return !ruta.slice(prefijo.length).includes('/');
        });
        const delListado = await almacen.listar(dir, carpeta);
        const subcarpetas = Object.keys((delListado && delListado.carpetas) || {})
          .sort((x, y) => x.localeCompare(y, 'es'));
        const candidatos = grupo ? Object.keys((await almacen.grupo(grupo)).almacenes || {})
          : ['', ...(cuenta.espacios || [])];
        const almacenes = [];
        for (const e of candidatos) {
          const suyo = e ? `${grupo || cuenta.usuario}+${e}` : (grupo || cuenta.usuario);
          const l = await almacen.listadoDe(suyo);
          const n = Object.keys((l && l.items) || {}).filter((r) => {
            if (prefijo && !r.startsWith(prefijo)) return false;
            return !r.slice(prefijo.length).includes('/');
          }).length;
          if (n || e === esp) {
            almacenes.push({ espacio: e, docs: n, activo: e === esp,
              url: urlDatos(cuenta.usuario, { grupo, esp: e, carpeta }).replace(/^\//, '') });
          }
        }
        /* Sin sesión (carpeta pública) es solo lectura: nada de crear, borrar ni registro */
        const anonimo = Boolean(cuenta && cuenta.anonimo);
        /* Borrar el almacén (o el grupo, si es el de por defecto) desde el explorador */
        /* Quien puede borrar ficheros/carpetas: siempre en lo propio; en grupo, con escritura */
        const puedeBorrar = anonimo ? false
          : (grupo ? (await almacen.permisoEnAlmacen(grupo, esp, cuenta.usuario)) === 'rw' : true);
        let borrar = null;
        if (grupo && !anonimo) {
          const g = await almacen.grupo(grupo);
          const creador = esp ? (((g && g.almacenes) || {})[esp] || {}).creador : (g && g.creador);
          if (g && creador === cuenta.usuario) {
            borrar = {
              grupo, espacio: esp,
              etiqueta: esp ? 'Borrar almacén' : 'Borrar grupo',
              texto: esp
                ? 'Se borrará este almacén del grupo y sus datos. ¿Seguro?'
                : 'Es el almacén por defecto: se borrará el grupo entero, con todos sus almacenes y datos. ¿Seguro?',
            };
          }
        }
        const appPropia = grupo ? ((await almacen.app(grupo)) || null) : null;
        return respuesta(res, 200, appDocumentos({
          usuario: cuenta.usuario, app: { modulo: carpeta }, espacio: esp, docs, raiz: raizPeticion,
          grupo, almacenes, subcarpetas, aviso, anonimo, direccion: anonimo ? '' : dir, borrar, puedeBorrar,
          baseDatos: urlDatos(cuenta.usuario, { grupo, esp, carpeta }).replace(/^\//, ''),
          baseAlmacen: urlDatos(cuenta.usuario, { grupo, esp, carpeta: '' }).replace(/^\//, ''),
          rol: (cuenta && cuenta.rol) || 'usuario', appPropia: appPropia ? appPropia.nombre : '',
        }));
      }

      if (camino === '/panel/app/datos' || camino === '/panel/datos') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const modulo = String(url.searchParams.get('folder') || url.searchParams.get('app') || '')
          .trim().replace(/^\/+|\/+$/g, '');
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        return redirigir(res, ruta(urlDatos(cuenta.usuario, { grupo, esp, carpeta: modulo })));
      }

      /* ------------------------------------ almacenes del subárbol de Datos */
      if (camino === '/panel/datos/almacenes' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        const grupo = String(url.searchParams.get('grupo') || '').trim().toLowerCase();
        const lista = [];
        if (grupo) {
          const g = await almacen.grupo(grupo);
          if (!g) return json(res, 404, { error: 'no existe' });
          if (g.tipo === 'app') {
            if (!(await accesoApp(almacen, g, cuenta.usuario))) return json(res, 403, { error: 'sin acceso' });
          } else if (!(await almacen.esMiembro(grupo, cuenta.usuario))) {
            return json(res, 403, { error: 'sin acceso' });
          }
          const extras = Object.keys(g.almacenes || {}).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
          const nombres = Object.prototype.hasOwnProperty.call(g.almacenes || {}, '') ? ['', ...extras] : extras;
          for (const e of nombres) {
            if (g.tipo === 'app' && !(await almacen.permisoEnAlmacen(grupo, e, cuenta.usuario))) continue;
            lista.push({
              espacio: e, etiqueta: e ? `+${e}` : 'Por defecto',
              direccion: `${e ? `${grupo}+${e}` : grupo}@${ajustes.dominio}`,
              url: `/datos/grupo/${encodeURIComponent(grupo)}${e ? `/espacio/${encodeURIComponent(e)}` : ''}`,
            });
          }
        } else {
          const extras = [...new Set((cuenta.espacios || []).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
          for (const e of ['', ...extras]) {
            lista.push({
              espacio: e, etiqueta: e ? `+${e}` : 'Por defecto',
              direccion: `${e ? `${cuenta.usuario}+${e}` : cuenta.usuario}@${ajustes.dominio}`,
              url: `/datos/usuario/${encodeURIComponent(cuenta.usuario)}${e ? `/espacio/${encodeURIComponent(e)}` : ''}`,
            });
          }
        }
        return json(res, 200, { almacenes: lista });
      }

      /* ------------------------------------------- ZIP de una carpeta de Datos */
      if (camino === '/panel/datos/zip' && req.method === 'GET') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const carpeta = carpetaDeQuery(url);
        if (carpeta === null) return json(res, 400, { error: 'carpeta no válida' });
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return json(res, 403, { error: 'no tienes acceso a ese almacén' });
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        const prefijo = carpeta ? `${carpeta}/` : '';
        const docs = (await almacen.listadoDe(dir)).filter((d) => String(d.path || '').startsWith(prefijo));
        const ficheros = {};
        for (const d of docs) {
          const leido = await almacen.leer(dir, d.path).catch(() => null);
          if (!leido) continue;
          const nombre = String(d.path).slice(prefijo.length);
          if (!nombre || nombre.endsWith('/')) continue;
          ficheros[nombre] = new Uint8Array(Buffer.isBuffer(leido.cuerpo) ? leido.cuerpo : Buffer.from(leido.cuerpo));
        }
        const zip = zipSync(ficheros, { level: 6 });
        const trozo = (carpeta || dir).split('/').pop().replace(/[^a-z0-9._-]+/gi, '-').toLowerCase();
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="remotemongo-${trozo || 'carpeta'}-${new Date().toISOString().slice(0, 10)}.zip"`,
          'Cache-Control': 'no-store',
        });
        return res.end(Buffer.from(zip));
      }

      if (camino === '/panel/datos/zip' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return json(res, 401, { error: 'sin sesión' });
        const carpeta = carpetaDeQuery(url);
        if (carpeta === null) return json(res, 400, { error: 'carpeta no válida' });
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return json(res, 403, { error: 'no tienes acceso a ese almacén' });
          if ((await almacen.permisoEnAlmacen(grupo, esp, cuenta.usuario)) !== 'rw') {
            return json(res, 403, { error: 'En ese almacén solo puedes leer.' });
          }
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        let cuerpo;
        try { cuerpo = await leerCuerpo(req, 64 * 1024 * 1024); } catch {
          return json(res, 413, { error: 'El ZIP es demasiado grande (máximo 64 MB).' });
        }
        let ficheros;
        try { ficheros = unzipSync(new Uint8Array(cuerpo)); } catch {
          return json(res, 400, { error: 'el fichero no es un ZIP válido' });
        }
        const cuotaMax = await cuotaDe(cuenta.usuario);
        const resultado = { escritos: 0, errores: 0, corte: '' };
        const nombres = Object.keys(ficheros).sort();
        for (const nombre of nombres) {
          if (nombre.endsWith('/')) continue;
          if (nombre.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|\._[^/]*)$/.test(nombre)) continue;
          const limpio = normal(nombre);
          const segmentos = limpio.split('/').filter(Boolean);
          if (!segmentos.length || segmentos.some((x) => x === '.' || x === '..')) { resultado.errores += 1; continue; }
          const relativa = segmentos.join('/');
          const rutaDoc = carpeta ? `${carpeta}/${relativa}` : relativa;
          const r = await almacen.escribir(dir, rutaDoc, Buffer.from(ficheros[nombre]), tipoDeArchivo(relativa), { cuotaMax })
            .catch(() => null);
          if (!r || r.conflicto === 'cuota') { resultado.corte = 'cuota'; break; }
          if (r.conflicto) { resultado.errores += 1; continue; }
          resultado.escritos += 1;
        }
        return json(res, resultado.corte === 'cuota' ? 413 : 200, resultado);
      }

      if (camino === '/datos' || camino.startsWith('/datos/')) {
        let cuenta = await sesionDe(req);
        const trozos = camino.slice('/datos'.length).split('/').filter(Boolean).map((x) => {
          try { return decodeURIComponent(x); } catch { return x; }
        });
        const tipo = String(trozos[0] || '').toLowerCase();
        const nombre = String(trozos[1] || '').toLowerCase();
        let resto = trozos.slice(2);
        let esp = '';
        if (resto[0] === 'espacio') {
          esp = String(resto[1] || '').toLowerCase();
          resto = resto.slice(2);
        }
        /* La carpeta (y sus subcarpetas) va detrás de «carpeta»; sin eso es la raíz del almacén. */
        let carpeta = '';
        let sobra = false;
        if (resto.length) {
          if (resto[0] === 'carpeta') carpeta = resto.slice(1).join('/');
          else sobra = true;
        }
        if (sobra || carpeta !== carpeta.replace(/^\/+|\/+$/g, '') || /(^|\/)\.\.(\/|$)/.test(carpeta)) {
          return json(res, 400, { error: 'ruta no válida' });
        }
        /* Lo público (public/… y lo que cuelga) se lee sin sesión; el resto pide entrar. */
        const esPublica = carpeta === 'public' || carpeta.startsWith('public/');
        let anonimo = false;
        if (!cuenta) {
          if (!esPublica) return redirigir(res, ruta('/entrar'));
          anonimo = true;
        }
        const aviso = String(url.searchParams.get('aviso') || '');
        let grupo = '';
        let dir;
        if (tipo === 'grupo') {
          grupo = nombre;
          if (!grupo) return redirigir(res, ruta('/entrar'));
          if (anonimo) {
            const g = await almacen.grupo(grupo);
            if (!g || (esp && !((g.almacenes || {})[esp]))) {
              return json(res, 404, { error: 'no existe ese almacén compartido' });
            }
            dir = esp ? `${grupo}+${esp}` : grupo;
            cuenta = { usuario: '', espacios: [], anonimo: true };
          } else {
            const suyo = await almacenDeGrupo(cuenta, grupo, esp);
            if (!suyo) return json(res, 404, { error: 'no tienes acceso a ese almacén compartido' });
            dir = suyo.dir;
          }
        } else if (tipo === 'usuario') {
          if (anonimo) {
            const u = nombre ? await almacen.usuario(nombre) : null;
            if (!u) return json(res, 404, { error: 'no existe esa cuenta' });
            if (esp && !(u.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
            cuenta = { usuario: u.usuario, espacios: u.espacios || [], anonimo: true };
          } else {
            if (!nombre || nombre !== cuenta.usuario) return json(res, 403, { error: 'esa no es tu cuenta' });
            if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          }
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        } else {
          return redirigir(res, ruta('/entrar'));
        }
        /* Se normaliza la ruta en la URL: mayúsculas, barras sobrantes... */
        const canonica = urlDatos(cuenta.usuario || nombre, { grupo, esp, carpeta }).replace(/^\//, '');
        const pedida = camino.replace(/^\/+/, '');
        if (pedida !== canonica) return redirigir(res, ruta(`/${canonica}`));
        return await vistaDatos(res, cuenta, { grupo, esp, carpeta, dir, aviso });
      }

      if (camino === '/panel/app/mover' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const modulo = String(datos.app || '').trim();
        const origen = String(datos.origen || '').toLowerCase();
        const destino = String(datos.destino || '').toLowerCase();
        const modo = String(datos.modo || 'fusionar');
        const volverApp = ruta(`/panel/app?app=${encodeURIComponent(modulo)}`);
        if (origen === destino) return redirigir(res, `${volverApp}&error=mismo`);
        const validos = ['', ...(cuenta.espacios || [])];
        if (!validos.includes(origen) || !validos.includes(destino)) return json(res, 404, { error: 'almacén desconocido' });

        const dirOrigen = origen ? `${cuenta.usuario}+${origen}` : cuenta.usuario;
        const dirDestino = destino ? `${cuenta.usuario}+${destino}` : cuenta.usuario;
        const docs = (await almacen.listadoDe(dirOrigen)).filter((d) => String(d.path).startsWith(`${modulo}/`));
        const cuotaMax = await cuotaDe(cuenta.usuario);
        const resultado = { modo, origen, destino, copiados: 0, fusionados: 0, reemplazados: 0, saltados: 0, errores: 0 };
        let corte = '';

        for (const d of docs) {
          const desde = await almacen.leer(dirOrigen, d.path);
          if (!desde) { resultado.errores += 1; continue; }
          const textoOrigen = Buffer.isBuffer(desde.cuerpo) ? desde.cuerpo.toString('utf8') : String(desde.cuerpo);
          const hacia = await almacen.leer(dirDestino, d.path);

          let texto = textoOrigen;
          let tipo = desde.tipo || 'application/octet-stream';
          if (!hacia) {
            // no está: se copia tal cual
          } else if (modo === 'fusionar') {
            const fusion = fusionarTexto(
              Buffer.isBuffer(hacia.cuerpo) ? hacia.cuerpo.toString('utf8') : String(hacia.cuerpo),
              textoOrigen,
            );
            if (!fusion) { resultado.saltados += 1; continue; }
            texto = fusion;
          }

          const r = await almacen.escribir(dirDestino, d.path, Buffer.from(texto, 'utf8'), tipo, { cuotaMax });
          if (r.conflicto === 'cuota') { corte = 'cuota'; break; }
          if (r.conflicto) { resultado.errores += 1; continue; }

          if (!hacia) resultado.copiados += 1;
          else if (modo === 'fusionar') resultado.fusionados += 1;
          else resultado.reemplazados += 1;

          if (modo === 'mover') await almacen.borrar(dirOrigen, d.path);
        }

        const detalle = (await appsDeCuenta(cuenta)).find((a) => a.modulo === modulo);
        return respuesta(res, corte === 'cuota' ? 413 : 200, appDetalle({
          usuario: cuenta.usuario, app: detalle, almacenes: detalle ? detalle.almacenes : [], raiz: raizPeticion,
          resultado, error: corte === 'cuota' ? 'Se paró a medias: no cabe en la cuota de la cuenta.' : '',
        }));
      }

if (camino === '/panel/app') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
        const dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        const modulo = String(url.searchParams.get('modulo') || '').trim();
        const todos = await almacen.listadoDe(dir);
        const suyos = modulo ? todos.filter((d) => d.path.startsWith(`${modulo}/`)) : [];
        if (!modulo || !suyos.length) {
          return respuesta(res, 404, avisoPagina({ raiz: raizPeticion, titulo: 'Esa app no tiene datos',
            texto: 'No hay documentos de esa app en este almacén.', enlace: '/panel', boton: 'Mi panel' }));
        }
        const codigo = url.searchParams.get('error');
        return respuesta(res, 200, appDatos({
          usuario: cuenta.usuario, espacio: esp, modulo, docs: suyos, raiz: raizPeticion, rol: cuenta.rol || 'usuario',
          error: codigo === 'cuota' ? 'No cabe: pasarías de la cuota de la cuenta.'
            : codigo === 'json' ? 'El texto no es JSON válido y no se ha guardado.'
              : codigo === 'ruta' ? 'Esa ruta no vale: no puede acabar en barra ni llevar «..».' : '',
        }));
      }

      if (camino === '/panel/datos/ver') {
        let cuenta = await sesionDe(req);
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        const rutaDoc = String(url.searchParams.get('ruta') || '').replace(/^\/+/, '');
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        const usuarioParam = String(url.searchParams.get('usuario') || '').toLowerCase();
        const esPublicoDoc = rutaDoc === 'public' || rutaDoc.startsWith('public/');
        const anonimo = !cuenta && esPublicoDoc;
        if (!cuenta && !anonimo) return redirigir(res, ruta('/entrar'));
        let dir;
        let usuarioDueno = '';
        if (grupo) {
          if (anonimo) {
            const g = await almacen.grupo(grupo);
            if (!g || (esp && !((g.almacenes || {})[esp]))) {
              return json(res, 404, { error: 'no existe ese almacén compartido' });
            }
            dir = esp ? `${grupo}+${esp}` : grupo;
            cuenta = { usuario: '', espacios: [], anonimo: true };
          } else {
            const suyo = await almacenDeGrupo(cuenta, grupo, esp);
            if (!suyo) return json(res, 403, { error: 'no tienes acceso a ese almacén compartido' });
            dir = suyo.dir;
          }
        } else {
          /* Carpeta pública de una cuenta: el enlace lleva «usuario» para verse sin sesión */
          const duenoNombre = usuarioParam || (cuenta ? cuenta.usuario : '');
          const u = duenoNombre ? await almacen.usuario(duenoNombre) : null;
          if (!u) return json(res, 404, { error: 'no existe esa cuenta' });
          const esMia = Boolean(cuenta && !cuenta.anonimo && cuenta.usuario === u.usuario);
          if (!anonimo && !esMia && !esPublicoDoc) return json(res, 403, { error: 'no puedes ver ese documento' });
          if (esp && !(u.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          if (anonimo) cuenta = { usuario: u.usuario, espacios: u.espacios || [], anonimo: true };
          usuarioDueno = u.usuario;
          dir = esp ? `${u.usuario}+${esp}` : u.usuario;
        }
        let doc = null;
        let ilegible = false;
        try {
          doc = rutaDoc ? await almacen.leer(dir, rutaDoc) : null;
        } catch {
          /* El documento está guardado con otra clave de cifrado (típico al mover la base de
             datos sin su state/): se avisa en claro en vez de soltar el error de OpenSSL. */
          ilegible = true;
        }
        if (ilegible) {
          return respuesta(res, 409, avisoPagina({
            raiz: raizPeticion,
            titulo: 'Documento ilegible',
            texto: 'Este documento está cifrado con otra clave: la base de datos y la clave de '
              + 'cifrado no son de este servidor. Vuelve a importar la copia con la clave actual.',
            enlace: '/panel', boton: 'Mi panel',
          }));
        }
        if (!doc && !grupo && rutaDoc && !anonimo && !usuarioParam) {
          /* Enlaces viejos sin grupo: el documento puede vivir en un almacén compartido. */
          const sitios = await buscarEnMisGrupos(cuenta, rutaDoc);
          if (sitios.length === 1) {
            const { grupo: g, espacio: e } = sitios[0];
            return redirigir(res, ruta(`/panel/datos/ver?espacio=${encodeURIComponent(e)}`
              + `&ruta=${encodeURIComponent(rutaDoc)}&grupo=${encodeURIComponent(g)}`));
          }
          if (sitios.length > 1) {
            return respuesta(res, 300, avisoPagina({ raiz: raizPeticion, titulo: '¿De qué almacén?',
              texto: `«${rutaDoc}» está en varios almacenes compartidos: `
                + sitios.map((x) => `${x.grupo}${x.espacio ? `+${x.espacio}` : ''}`).join(', ') + '.',
              enlace: '/panel', boton: 'Mi panel' }));
          }
        }
        if (!doc) {
          return respuesta(res, 404, avisoPagina({ raiz: raizPeticion, titulo: 'No hay tal documento',
            texto: `No existe «${rutaDoc}» en este almacén.`, enlace: '/panel', boton: 'Mi panel' }));
        }
        const cuerpo = Buffer.isBuffer(doc.cuerpo) ? doc.cuerpo : Buffer.from(doc.cuerpo);
        const tipo = doc.tipo || 'application/octet-stream';
        if (url.searchParams.get('descargar')) {
          res.writeHead(200, {
            'Content-Type': tipo,
            'Content-Length': cuerpo.length,
            'Content-Disposition': `attachment; filename="${rutaDoc.split('/').pop() || 'documento'}"`,
            'Cache-Control': 'no-store',
          });
          return res.end(cuerpo);
        }
        const texto = cuerpo.toString('utf8');
        // Un texto con muchos caracteres inválidos es un cuerpo cifrado, no un JSON raro.
        /* Algunas apps guardan la imagen entera como data: URI dentro del documento. */
        const dataUri = /^data:[a-z]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(texto.trim())
          ? texto.trim() : '';
        const rotos = (texto.match(/\uFFFD/g) || []).length;
        const esBinarioDeclarado = /^(image|video|audio)\//.test(tipo) || tipo === 'application/pdf';
        const cifrado = !dataUri && !esBinarioDeclarado && rotos > 0 && rotos / Math.max(1, texto.length) > 0.05;
        const codigo = url.searchParams.get('error');
        const fallo = codigo === 'cuota' ? 'No cabe: pasarías de la cuota de la cuenta.'
          : codigo === 'json' ? 'El texto no es JSON válido y no se ha guardado.' : '';
        const esTexto = /^(text\/|application\/(json|javascript|xml|ld\+json)|image\/svg)/.test(tipo);
        const appPropia = grupo ? ((await almacen.app(grupo)) || null) : null;
        return respuesta(res, 200, documento({
          ruta: rutaDoc, espacio: esp, grupo, usuario: usuarioDueno || cuenta.usuario, tipo, raiz: raizPeticion,
          cifrado, dataUri, anonimo, rol: (cuenta && cuenta.rol) || 'usuario',
          appPropia: appPropia ? appPropia.nombre : '',
          binario: !esTexto && !cifrado && !dataUri, tamano: cuerpo.length, error: fallo,
          texto: (esTexto || cifrado) ? texto : `(documento binario, ${cuerpo.length} bytes: descárgalo para verlo)`,
        }));
      }

      /* Sustituir el contenido por un archivo: el navegador manda los bytes tal cual. */
      if (camino === '/panel/datos/sustituir' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const esp = String(url.searchParams.get('espacio') || '').toLowerCase();
        const grupo = String(url.searchParams.get('grupo') || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return json(res, 403, { error: 'no tienes acceso' });
          if (suyo.permiso !== 'rw') return json(res, 403, { error: 'en este almacén solo puedes leer' });
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        const rutaDoc = String(url.searchParams.get('ruta') || '').trim().replace(/^\/+/, '');
        if (!rutaDoc || rutaDoc.endsWith('/') || /(^|\/)\.\.(\/|$)/.test(rutaDoc)) {
          return json(res, 400, { error: 'ruta' });
        }
        const tipo = String(req.headers['content-type'] || 'application/octet-stream').slice(0, 120);
        let cuerpo;
        try {
          cuerpo = await leerCuerpo(req, 25 * 1024 * 1024);
        } catch {
          return json(res, 413, { error: 'no cabe: máximo 25 MB por archivo' });
        }
        const r = await almacen.escribir(dir, rutaDoc, cuerpo, tipo, { cuotaMax: await cuotaDe(cuenta.usuario) });
        if (r && r.conflicto === 'cuota') return json(res, 413, { error: 'cuota: pasarías del espacio de la cuenta' });
        const q = new URLSearchParams();
        if (esp) q.set('espacio', esp);
        if (grupo) q.set('grupo', grupo);
        q.set('ruta', rutaDoc);
        return redirigir(res, ruta(`/panel/datos/ver?${q.toString()}`));
      }

      /* Apertura común de las acciones de la vista de datos: dice el almacén y el permiso. */
      async function destinoDeDatos(datos) {
        const cuenta = await sesionDe(req);
        if (!cuenta) return { error: 'sesion' };
        const esp = String(datos.espacio || '').toLowerCase();
        const grupo = String(datos.grupo || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return { error: 'acceso' };
          if (suyo.permiso !== 'rw') return { error: 'lectura' };
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return { error: 'espacio' };
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        return { cuenta, esp, grupo, dir };
      }
      const volverADatos = (esp, grupo, carpeta, extra = {}, usuario = '') => {
        /* A la misma carpeta del explorador (ruta limpia); si no hay cuenta, la vieja con query. */
        if (!usuario && !grupo) {
          const q = new URLSearchParams();
          if (carpeta) q.set('folder', carpeta);
          if (esp) q.set('espacio', esp);
          for (const [k, v] of Object.entries(extra)) q.set(k, v);
          const cola = q.toString();
          return `/panel/datos${cola ? '?' + cola : ''}`;
        }
        const base = grupo
          ? `/datos/grupo/${encodeURIComponent(grupo)}`
          : `/datos/usuario/${encodeURIComponent(usuario)}`;
        const conEsp = esp ? `/espacio/${encodeURIComponent(esp)}` : '';
        const resto = String(carpeta || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(extra)) q.set(k, v);
        const cola = q.toString();
        return `${base}${conEsp}${resto ? `/carpeta/${resto}` : ''}${cola ? `?${cola}` : ''}`;
      };
      const nombreSimple = (nombre) => Boolean(nombre) && !/[/\\]/.test(nombre) && nombre !== '.' && nombre !== '..'
        && !/\.\./.test(nombre) && nombre.length <= 120;

      /* Crear un fichero vacío dentro de la carpeta en la que estás */
      if (camino === '/panel/datos/nuevo' && req.method === 'POST') {
        const datos = form(await leerCuerpo(req));
        const d = await destinoDeDatos(datos);
        if (d.error === 'sesion') return redirigir(res, ruta('/entrar'));
        if (d.error === 'acceso') return json(res, 403, { error: 'no tienes acceso' });
        if (d.error === 'lectura') return json(res, 403, { error: 'en este almacén solo puedes leer' });
        if (d.error === 'espacio') return json(res, 404, { error: 'no existe ese almacén' });
        const carpeta = String(datos.carpeta || '').trim().replace(/^\/+|\/+$/g, '');
        const nombre = String(datos.nombre || '').trim();
        /* En la raíz no se crean ficheros desde el panel: solo carpetas */
        if (!carpeta) return redirigir(res, ruta(volverADatos(d.esp, d.grupo, '', {}, d.cuenta.usuario)));
        if (!nombreSimple(nombre)) return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'nombre' }, d.cuenta.usuario)));
        const rutaDoc = `${carpeta}/${nombre}`;
        const tipo = String(datos.tipo || 'text/plain; charset=utf-8');
        const r = await almacen.escribir(d.dir, rutaDoc, '', tipo);
        if (r.conflicto === 'existe') return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'existe' }, d.cuenta.usuario)));
        await almacen.anotar({ direccion: d.dir, quien: d.cuenta.usuario, app: 'panel', accion: 'guardar', ruta: rutaDoc });
        const q = new URLSearchParams({ ruta: rutaDoc });
        if (d.esp) q.set('espacio', d.esp);
        if (d.grupo) q.set('grupo', d.grupo);
        return redirigir(res, ruta(`/panel/datos/ver?${q.toString()}`));
      }

      /* Crear una carpeta (aunque esté vacía) */
      if (camino === '/panel/datos/carpeta' && req.method === 'POST') {
        const datos = form(await leerCuerpo(req));
        const d = await destinoDeDatos(datos);
        if (d.error === 'sesion') return redirigir(res, ruta('/entrar'));
        if (d.error === 'acceso') return json(res, 403, { error: 'no tienes acceso' });
        if (d.error === 'lectura') return json(res, 403, { error: 'en este almacén solo puedes leer' });
        if (d.error === 'espacio') return json(res, 404, { error: 'no existe ese almacén' });
        const carpeta = String(datos.carpeta || '').trim().replace(/^\/+|\/+$/g, '');
        const nombre = String(datos.nombre || '').trim();
        if (!nombreSimple(nombre)) return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'nombre' }, d.cuenta.usuario)));
        const rutaNueva = carpeta ? `${carpeta}/${nombre}` : nombre;
        const r = await almacen.crearCarpeta(d.dir, rutaNueva);
        if (r === 'existe') return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'existe' }, d.cuenta.usuario)));
        if (r !== 'creada') return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'nombre' }, d.cuenta.usuario)));
        await almacen.anotar({ direccion: d.dir, quien: d.cuenta.usuario, app: 'panel', accion: 'crear carpeta', ruta: `${rutaNueva}/` });
        return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, { aviso: 'carpeta' }, d.cuenta.usuario)));
      }

      /* Borrar varios documentos elegidos de una vez */
      /* Borrar una carpeta (y todo su contenido) desde el explorador */
      if (camino === '/panel/datos/borrar-carpeta' && req.method === 'POST') {
        const datos = form(await leerCuerpo(req));
        const d = await destinoDeDatos(datos);
        if (d.error === 'sesion') return redirigir(res, ruta('/entrar'));
        if (d.error === 'acceso') return json(res, 403, { error: 'no tienes acceso' });
        if (d.error === 'lectura') return json(res, 403, { error: 'en este almacén solo puedes leer' });
        if (d.error === 'espacio') return json(res, 404, { error: 'no existe ese almacén' });
        const carpeta = String(datos.carpeta || '').trim().replace(/^\/+|\/+$/g, '');
        if (!carpeta || /(^|\/)\.\.(\/|$)/.test(carpeta)) return json(res, 400, { error: 'ruta no válida' });
        /* Documentos y marcadores de carpeta (incluida la propia carpeta): si no, queda vacía y visible */
        await almacen.borrarCarpeta(d.dir, carpeta);
        await almacen.anotar({
          direccion: d.dir, quien: d.cuenta.usuario, app: 'panel', accion: 'borrar carpeta', ruta: `${carpeta}/`,
        });
        const padre = carpeta.includes('/') ? carpeta.split('/').slice(0, -1).join('/') : '';
        return redirigir(res, ruta(volverADatos(d.esp, d.grupo, padre, { aviso: 'borrada' }, d.cuenta.usuario)));
      }

      if (camino === '/panel/datos/borrar-varios' && req.method === 'POST') {
        const crudo = (await leerCuerpo(req)).toString('utf8');
        const params = new URLSearchParams(crudo);
        const d = await destinoDeDatos({ espacio: params.get('espacio'), grupo: params.get('grupo') });
        if (d.error === 'sesion') return redirigir(res, ruta('/entrar'));
        if (d.error === 'acceso') return json(res, 403, { error: 'no tienes acceso' });
        if (d.error === 'lectura') return json(res, 403, { error: 'en este almacén solo puedes leer' });
        if (d.error === 'espacio') return json(res, 404, { error: 'no existe ese almacén' });
        const carpeta = String(params.get('carpeta') || '').trim().replace(/^\/+|\/+$/g, '');
        const rutas = params.getAll('rutas').map((x) => String(x || '').trim().replace(/^\/+/, ''))
          .filter((x) => x && !/(^|\/)\.\.(\/|$)/.test(x));
        for (const rutaDoc of rutas) {
          await almacen.borrar(d.dir, rutaDoc);
          await almacen.anotar({ direccion: d.dir, quien: d.cuenta.usuario, app: 'panel', accion: 'borrar', ruta: rutaDoc });
        }
        return redirigir(res, ruta(volverADatos(d.esp, d.grupo, carpeta, rutas.length ? { aviso: 'borrados' } : {}, d.cuenta.usuario)));
      }

      if (camino === '/panel/datos/guardar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const esp = String(datos.espacio || '').toLowerCase();
        const grupo = String(datos.grupo || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return json(res, 403, { error: 'no tienes acceso' });
          if (suyo.permiso !== 'rw') return json(res, 403, { error: 'en este almacén solo puedes leer' });
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        const rutaDoc = String(datos.ruta || '').trim().replace(/^\/+/, '');
        const texto = String(datos.texto ?? '');
        const carpetaPadre = rutaDoc.includes('/') ? rutaDoc.split('/').slice(0, -1).join('/') : '';
        if (!rutaDoc || rutaDoc.endsWith('/') || /(^|\/)\.\.(\/|$)/.test(rutaDoc)) {
          return redirigir(res, ruta(volverADatos(esp, grupo, carpetaPadre, {}, cuenta.usuario)));
        }
        const verDoc = (extra = {}) => {
          const q = new URLSearchParams();
          if (esp) q.set('espacio', esp);
          if (grupo) q.set('grupo', grupo);
          q.set('ruta', rutaDoc);
          for (const [k, v] of Object.entries(extra)) q.set(k, v);
          return ruta(`/panel/datos/ver?${q.toString()}`);
        };
        if (/\.json$/i.test(rutaDoc)) {
          try { JSON.parse(texto); } catch {
            return redirigir(res, verDoc({ error: 'json' }));
          }
        }
        const tipo = /\.json$/i.test(rutaDoc) ? 'application/json'
          : /\.(md|markdown)$/i.test(rutaDoc) ? 'text/markdown; charset=utf-8'
            : 'text/plain; charset=utf-8';
        const r = await almacen.escribir(dir, rutaDoc, Buffer.from(texto, 'utf8'), tipo, { cuotaMax: await cuotaDe(cuenta.usuario) });
        if (r.conflicto === 'cuota') {
          return redirigir(res, verDoc({ error: 'cuota' }));
        }
        return redirigir(res, verDoc());
      }

      /* Borrar un documento desde el panel: queda en el registro del almacén */
      if (camino === '/panel/datos/borrar' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const esp = String(datos.espacio || '').toLowerCase();
        const grupo = String(datos.grupo || '').toLowerCase();
        let dir;
        if (grupo) {
          const suyo = await almacenDeGrupo(cuenta, grupo, esp);
          if (!suyo) return json(res, 403, { error: 'no tienes acceso' });
          if (suyo.permiso !== 'rw') return json(res, 403, { error: 'en este almacén solo puedes leer' });
          dir = suyo.dir;
        } else {
          if (esp && !(cuenta.espacios || []).includes(esp)) return json(res, 404, { error: 'no existe ese almacén' });
          dir = esp ? `${cuenta.usuario}+${esp}` : cuenta.usuario;
        }
        const rutaDoc = String(datos.ruta || '').trim();
        if (rutaDoc) {
          await almacen.borrar(dir, rutaDoc);
          await almacen.anotar({ direccion: dir, quien: cuenta.usuario, app: 'panel', accion: 'borrar', ruta: rutaDoc });
        }
        /* Volver a la carpeta de la que salía el documento (la suya, aunque esté anidada). */
        const carpetaPadre = rutaDoc.includes('/') ? rutaDoc.split('/').slice(0, -1).join('/') : '';
        return redirigir(res, ruta(urlDatos(cuenta.usuario, { grupo, esp, carpeta: carpetaPadre })));
      }

      /* ----------------------------------------------------------- administración */
      if (camino === '/admin/exportar') {
        const cuenta = await sesionDe(req);
        if (!soloAdmin(cuenta)) return json(res, 403, { error: 'solo administración' });
        const objetivo = String(url.searchParams.get('usuario') || '').toLowerCase();
        const suya = objetivo ? await almacen.usuario(objetivo) : null;
        if (!suya) return json(res, 404, { error: 'esa cuenta no existe' });
        const copia = JSON.stringify(
          await exportacionDe({ almacen, cuenta: suya, servidor: base(req) }), null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="remotemongo-${suya.usuario}-${new Date().toISOString().slice(0, 10)}.json"`,
          'Cache-Control': 'no-store',
        });
        return res.end(copia);
      }

      if (camino.startsWith('/admin')) {
        const cuenta = await sesionDe(req);
        if (!soloAdmin(cuenta)) {
          return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
            titulo: 'Solo administración',
            texto: 'Esta zona es solo para la cuenta de administración.',
            enlace: '/panel', boton: 'Mi panel',
          }));
        }
        /* Correo entrante: configuración de la cuenta de recogida IMAP/POP3 */
        if (camino === '/admin/correo' && req.method === 'GET') {
          const configCorreo = await almacen.configCorreo();
          const codigo = String(url.searchParams.get('error') || '');
          return respuesta(res, 200, correoAdmin({
            config: configCorreo, usuario: cuenta.usuario, rol: cuenta.rol || 'admin', raiz: raizPeticion, dominio: ajustes.dominio,
            aviso: String(url.searchParams.get('aviso') || ''),
            error: codigo === 'clave' ? 'Falta la contraseña del buzón de recogida.'
              : codigo === 'datos' ? 'Para activar la recogida hacen falta el servidor y el usuario del buzón.' : '',
          }));
        }
        if (camino === '/admin/correo' && req.method === 'POST') {
          const datos = form(await leerCuerpo(req));
          const previa = (await almacen.configCorreo()) || {};
          const modo = datos.modo === 'pop3' ? 'pop3' : 'imap';
          const servidor = String(datos.servidor || '').trim();
          const usuarioBuzon = String(datos.usuario || '').trim();
          const carpeta = String(datos.carpeta || 'INBOX').trim() || 'INBOX';
          const activo = datos.activo === '1';
          let puerto = Number(String(datos.puerto || '').trim());
          if (!Number.isFinite(puerto) || puerto <= 0 || puerto > 65535) puerto = 0;
          const intervalo = Math.max(1, Math.min(1440, Number(datos.intervalo) || 5));
          const clave = String(datos.clave || '');
          let claveCifrada = previa.claveCifrada || '';
          if (clave) claveCifrada = almacen.cifrador.cifrar(Buffer.from(clave, 'utf8')).toString('base64');
          if (activo && !claveCifrada) return redirigir(res, ruta('/admin/correo?error=clave'));
          if (activo && (!servidor || !usuarioBuzon)) return redirigir(res, ruta('/admin/correo?error=datos'));
          const cambio = (previa.modo || 'imap') !== modo || (previa.servidor || '') !== servidor
            || (previa.usuario || '') !== usuarioBuzon || (previa.carpeta || 'INBOX') !== carpeta;
          await almacen.guardarConfigCorreo({
            ...previa, activo, modo, servidor, puerto, tls: datos.tls === '1', usuario: usuarioBuzon,
            carpeta, intervalo, borrar: datos.borrar === '1', claveCifrada,
            ...(cambio ? { ultimoUid: 0, uidls: [], ultimaRecogida: '', ultimoResultado: null } : {}),
          });
          return redirigir(res, ruta('/admin/correo?aviso=guardado'));
        }
        if (camino === '/admin/correo/recoger' && req.method === 'POST') {
          const dominioCorreo = String(ajustes.dominio || '').toLowerCase().split(':')[0];
          try {
            await recogerCorreo(almacen, {
              transporte: transporteDeCorreo, dominio: dominioCorreo, cuotaBase: ajustes.cuotaBase,
            });
          } catch (e) {
            /* Nunca una página en blanco: el fallo queda guardado y la pantalla lo enseña. */
            const cfg = (await almacen.configCorreo()) || {};
            await almacen.guardarConfigCorreo({
              ...cfg, ultimaRecogida: new Date().toISOString(),
              ultimoResultado: {
                fecha: new Date().toISOString(), recibidos: 0, entregados: 0, descartados: 0,
                duplicados: 0, sinEspacio: 0, errores: 1, error: errorLegible(e),
                errorDetalle: String((e && e.message) || e), destinatarios: [],
              },
            });
          }
          return redirigir(res, ruta('/admin/correo?aviso=recogido'));
        }

        if (req.method === 'POST' && camino === '/admin/importar') {
          const crudo = await leerCuerpo(req);
          let cuerpo;
          try { cuerpo = JSON.parse(crudo.toString('utf8')); } catch { cuerpo = null; }
          const objetivo = String(cuerpo?.usuario || '').toLowerCase();
          const cuentaDestino = objetivo ? await almacen.usuario(objetivo) : null;
          const exp = cuerpo && (cuerpo.exportacion || cuerpo);
          if (!cuentaDestino) return json(res, 400, { error: 'esa cuenta no existe' });
          if (!exp || !Array.isArray(exp.almacenes)) {
            return json(res, 400, { error: 'no parece una copia de RemoteMongo' });
          }
          const resultado = await importarAlmacenes({
            almacen, cuenta: cuentaDestino, exportacion: exp,
            modo: cuerpo.modo === 'reemplazar' ? 'reemplazar' : 'fusionar',
            cuotaMax: await cuotaDe(cuentaDestino.usuario),
          });
          return json(res, 200, resultado);
        }

        /* Copias de seguridad completas: listar, crear, descargar, restaurar y subir */
        if (camino === '/admin/copias' && req.method === 'GET') {
          const aviso = String(url.searchParams.get('aviso') || '');
          const textos = {
            creada: 'Copia creada.',
            restaurada: 'Copia restaurada. Si tenía otra clave de cifrado, el servidor se reinicia ahora.',
            error: 'No se pudo restaurar esa copia.',
          };
          return respuesta(res, 200, copiasAdmin({ raiz: raizPeticion, copias: listarCopias(), aviso: textos[aviso] || '', usuario: cuenta.usuario, rol: cuenta.rol || 'admin' }));
        }
        if (camino === '/admin/copias/crear' && req.method === 'POST') {
          await crearCopiaCompleta(almacen);
          return redirigir(res, ruta('/admin/copias?aviso=creada'));
        }
        if (camino === '/admin/copias/descargar' && req.method === 'GET') {
          const nombre = String(url.searchParams.get('f') || '');
          if (!/^[\w.-]+\.json$/.test(nombre)) return json(res, 400, { error: 'nombre no válido' });
          let contenido;
          try { contenido = readFileSync(path.join(dirCopias(), nombre)); } catch {
            return json(res, 404, { error: 'no existe esa copia' });
          }
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${nombre}"`,
            'Cache-Control': 'no-store',
          });
          return res.end(contenido);
        }
        if (camino === '/admin/copias/restaurar' && req.method === 'POST') {
          const crudo = (await leerCuerpo(req)).toString('utf8');
          let cuerpo = null;
          try { cuerpo = JSON.parse(crudo); } catch { /* quizá viene de un formulario */ }
          let texto = '';
          const leerDelServidor = (nombreBruto) => {
            const nombre = String(nombreBruto || '');
            if (!/^[\w.-]+\.json$/.test(nombre)) return { error: 'nombre no válido' };
            try { return { texto: readFileSync(path.join(dirCopias(), nombre), 'utf8') }; } catch {
              return { error: 'no existe esa copia' };
            }
          };
          if (cuerpo && typeof cuerpo === 'object' && !cuerpo.formato) {
            const r = leerDelServidor(cuerpo.nombre || cuerpo.ficha);
            if (r.error) return json(res, r.error === 'no existe esa copia' ? 404 : 400, { error: r.error });
            texto = r.texto;
          } else if (cuerpo && cuerpo.formato) {
            texto = crudo; /* la propia copia subida */
          } else {
            const datosForm = form(crudo);
            const r = leerDelServidor(datosForm.ficha || datosForm.nombre);
            if (r.error) return json(res, r.error === 'no existe esa copia' ? 404 : 400, { error: r.error });
            texto = r.texto;
          }
          try {
            const r = await restaurarTextoDeCopia(almacen, texto);
            if (r.clave && reiniciar) setTimeout(() => reiniciar(), 400);
            return json(res, 200, { ok: true, ...r });
          } catch (err) {
            return json(res, 400, { error: err.message });
          }
        }

        if (req.method === 'POST') {
          const datos = form(await leerCuerpo(req));
          if (camino === '/admin/borrar-usuario') {
            const objetivo = String(datos.usuario || '').trim().toLowerCase();
            if (!objetivo || objetivo === cuenta.usuario) {
              return redirigir(res, ruta('/admin?aviso=propia'));
            }
            const suya = await almacen.usuario(objetivo);
            if (!suya) return redirigir(res, ruta('/admin?aviso=noexiste'));
            if (String(datos.confirmar || '') !== '1') return redirigir(res, ruta('/admin?aviso=confirma'));
            await almacen.borrarUsuarioCompleto(objetivo);
            return redirigir(res, ruta('/admin?aviso=borrado'));
          }
          if (camino === '/admin/revocar') {
            const ids = String(datos.ids || datos.id || datos.token || '').split(',').map((x) => x.trim()).filter(Boolean);
            for (const id of ids) {
              if (datos.usuario) await almacen.revocarToken(datos.usuario, id);
              else await almacen.revocarPorId(id);
            }
            return redirigir(res, ruta('/admin'));
          }
          if (camino === '/admin/estado') {
            await almacen.cambiarEstado(datos.usuario, datos.activo === '1');
            return redirigir(res, ruta('/admin'));
          }
          if (camino === '/admin/registro') {
            ajustes.registroAbierto = datos.abierto === '1';
            guardarAjustes({ registroAbierto: ajustes.registroAbierto });
            return redirigir(res, ruta('/admin'));
          }
          if (camino === '/admin/cuota') {
            // En MB. Vacío o «base» = quitar la cuota propia y usar la del servidor.
            const valor = String(datos.mb || '').trim().replace(',', '.');
            if (!valor || valor.toLowerCase() === 'base') {
              await almacen.cambiarCuota(datos.usuario, null);
              return redirigir(res, ruta('/admin'));
            }
            const mb = Number(valor);
            if (!Number.isFinite(mb) || mb < 1) return redirigir(res, ruta('/admin?error=cuota'));
            await almacen.cambiarCuota(datos.usuario, Math.round(mb * 1024 * 1024));
            return redirigir(res, ruta('/admin'));
          }
          if (camino === '/admin/grupo/cuota') {
            const grupo = String(datos.grupo || '').toLowerCase();
            const espacio = String(datos.espacio || '').toLowerCase();
            const valor = String(datos.mb || '').trim().replace(',', '.');
            if (!grupo) return redirigir(res, ruta('/admin?error=cuota'));
            if (!valor || valor.toLowerCase() === 'base') {
              const quitado = await almacen.cambiarCuotaAlmacenGrupo(grupo, espacio, null);
              if (!quitado) return redirigir(res, ruta('/admin?error=grupo'));
              return redirigir(res, ruta('/admin'));
            }
            const mb = Number(valor);
            if (!Number.isFinite(mb) || mb < 1) return redirigir(res, ruta('/admin?error=cuota'));
            const puesto = await almacen.cambiarCuotaAlmacenGrupo(grupo, espacio, Math.round(mb * 1024 * 1024));
            if (!puesto) return redirigir(res, ruta('/admin?error=grupo'));
            return redirigir(res, ruta('/admin'));
          }
          if (camino === '/admin/cuota-base') {
            const mb = Number(String(datos.mb || '').trim().replace(',', '.'));
            if (!Number.isFinite(mb) || mb < 1) return redirigir(res, ruta('/admin?error=cuota'));
            ajustes.cuotaBase = Math.round(mb * 1024 * 1024);
            guardarAjustes({ cuotaBase: ajustes.cuotaBase });
            return redirigir(res, ruta('/admin'));
          }
        }
        const lista = await almacen.listarUsuarios();
        const usuarios = [];
        for (const u of lista) {
          const m = await almacen.resumenMetadatos(u.usuario);
          usuarios.push({
            usuario: u.usuario, rol: u.rol, activo: u.activo,
            apps: agruparApps(m.apps), totalBytes: m.totalBytes,
            cuota: u.cuota != null ? Number(u.cuota) : ajustes.cuotaBase,
            cuotaPropia: u.cuota != null,
          });
        }
        return respuesta(res, 200, panelAdmin({ raiz: raizPeticion, usuario: cuenta.usuario, rol: cuenta.rol || 'admin',
          error: url.searchParams.get('error') === 'cuota'
            ? 'Esa cuota no vale: pon un número de MB mayor que cero.'
            : url.searchParams.get('error') === 'grupo' ? 'Ese almacén de grupo ya no existe.' : '',
        }));
      }

      /* ---------------------------------------------------------------- portada */
      if (camino === '/') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        return redirigir(res, con('/panel'));
      }

      return json(res, 404, { error: 'ruta desconocida' });
    } catch (err) {
      return json(res, 500, { error: err.message });
    }
  });
}

/** Configuración del servidor a partir de la instalación guardada.
 *
 *  Exportada para poder probarla: si aquí se olvida un campo (pasó con `rutaBase`),
 *  el servidor arranca con valores por defecto y la web se publica donde no toca.
 */
export function configDeInstalacion(instalacion, { cifrador = null, cifrado = false } = {}) {
  return {
    configurado: Boolean(instalacion.configurado),
    dominio: instalacion.dominio || `localhost:${instalacion.puerto}`,
    https: instalacion.https,
    registroAbierto: String(process.env.RM_REGISTRO || 'si') === 'si',
    secreto: instalacion.secreto || 'sin-instalar',
    mongoUrl: instalacion.mongoUrl,
    mongoDb: instalacion.mongoDb,
    puerto: instalacion.puerto,
    cuotaBase: instalacion.cuotaBase,
    rutaBase: normalizarRutaBase(instalacion.rutaBase),
    cifrado: cifrador ? Boolean(cifrador.activo) : Boolean(cifrado),
  };
}

/** Los documentos de un almacén, listos para la copia (en claro y en texto o base64). */
async function documentosParaCopiaConAviso(almacen, dir) {
  const aDocumento = (d) => {
    const texto = /^(text\/|application\/(json|javascript|xml|ld\+json))/i.test(d.tipo || '');
    const bytes = Buffer.from(d.contenido, 'base64');
    return {
      ruta: d.path, tipo: d.tipo, fecha: d.fecha,
      contenido: texto ? bytes.toString('utf8') : { base64: d.contenido },
    };
  };
  try {
    return { documentos: (await almacen.todoDe(dir)).map(aDocumento), ilegibles: [] };
  } catch {
    /* Algún documento no se descifra con la clave de este servidor (pasa al mover la base
       sin su state/ o al cambiar de clave). Se copian los que sí y se dicen los que no. */
    const documentos = [];
    const ilegibles = [];
    for (const d of await almacen.listadoDe(dir).catch(() => [])) {
      try {
        const doc = await almacen.leer(dir, d.path);
        if (!doc) continue;
        const cuerpo = Buffer.isBuffer(doc.cuerpo) ? doc.cuerpo : Buffer.from(doc.cuerpo);
        documentos.push(aDocumento({
          path: d.path, tipo: doc.tipo || d.tipo, fecha: doc.fecha || d.fecha,
          contenido: cuerpo.toString('base64'),
        }));
      } catch { ilegibles.push(d.path); }
    }
    return { documentos, ilegibles };
  }
}

/** Los documentos de un almacén en claro, saltándose los que no se descifren. */
async function documentosParaCopia(almacen, dir) {
  return (await documentosParaCopiaConAviso(almacen, dir)).documentos;
}

/** La copia completa de una cuenta: sus almacenes y los de grupo a los que tiene acceso. */
/** Permiso de una cuenta en un almacén de una app propia: sin miembros de app, el permiso
 *  va por almacén (dueño de la app y creador del almacén siempre escriben; luego escritura,
 *  lectura y la apertura por defecto para cualquier cuenta del servidor). */
function permisoEnAlmacenApp(app, espacio, usuario) {
  if (!app) return null;
  const al = (app.almacenes || {})[String(espacio || '').toLowerCase()];
  if (!al) return null;
  const usu = String(usuario || '').toLowerCase();
  if (!usu) return null;
  if (app.creador === usu || al.creador === usu) return 'rw';
  if ((al.escritura || []).includes(usu)) return 'rw';
  if ((al.lectura || []).includes(usu)) return 'r';
  if (al.abierto === 'escritura') return 'rw';
  if (al.abierto === 'lectura') return 'r';
  return null;
}

/** ¿Puede esta cuenta ver o usar una app? Su dueño o quien tenga permiso en algún almacén. */
async function accesoApp(almacen, app, usuario) {
  if (!app) return false;
  if (app.creador === usuario) return true;
  for (const e of Object.keys(app.almacenes || {})) {
    if (await almacen.permisoEnAlmacen(app.nombre, e, usuario)) return true;
  }
  return false;
}

/** Exporta un solo almacén (de grupo o de app propia) como copia de RemoteMongo. */
async function exportacionDeUnAlmacen({ almacen, dir, extra = {}, servidor = '' }) {
  const { documentos, ilegibles } = await documentosParaCopiaConAviso(almacen, dir);
  return {
    formato: 'remotemongo-export', version: 1, servidor, exportado: new Date().toISOString(),
    almacenes: [{ almacen: dir, ...extra, documentos, ...(ilegibles.length ? { ilegibles } : {}) }],
  };
}

/** Tipo MIME por extensión para lo que llega dentro de un ZIP. */
const TIPOS_POR_EXT = {
  txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json',
  js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  mp4: 'video/mp4', webm: 'video/webm', zip: 'application/zip', wasm: 'application/wasm',
};
function tipoDeArchivo(nombre) {
  const ext = String(nombre || '').split('.').pop().toLowerCase();
  return TIPOS_POR_EXT[ext] || 'application/octet-stream';
}

/** Valida la carpeta que llega por querystring: sin «..» ni barras dobles ni rutas absolutas. */
function carpetaDeQuery(url) {
  const bruta = String(url.searchParams.get('carpeta') || '');
  if (/\\/.test(bruta) || bruta.includes('..')) return null;
  const limpia = bruta.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  if (limpia && limpia.split('/').some((x) => !x || x === '.' || x === '..')) return null;
  return limpia;
}

function descargarJson(res, nombre, cuerpo) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${nombre}"`,
    'Cache-Control': 'no-store',
  });
  return res.end(JSON.stringify(cuerpo, null, 2));
}

async function exportacionDe({ almacen, cuenta, servidor }) {
  const almacenes = [];
  for (const e of ['', ...(cuenta.espacios || [])]) {
    const dir = e ? `${cuenta.usuario}+${e}` : cuenta.usuario;
    const { documentos, ilegibles } = await documentosParaCopiaConAviso(almacen, dir);
    almacenes.push({ almacen: dir, documentos, ...(ilegibles.length ? { ilegibles } : {}) });
  }
  for (const g of await almacen.gruposDe(cuenta.usuario)) {
    for (const espacio of Object.keys(g.almacenes || {})) {
      const dir = espacio ? `${g.nombre}+${espacio}` : g.nombre;
      const permiso = await almacen.permisoEnAlmacen(g.nombre, espacio, cuenta.usuario);
      if (!permiso) continue;
      const { documentos, ilegibles } = await documentosParaCopiaConAviso(almacen, dir);
      almacenes.push({
        almacen: dir, grupo: g.nombre, soloLectura: permiso !== 'rw',
        documentos, ...(ilegibles.length ? { ilegibles } : {}),
      });
    }
  }
  return {
    formato: 'remotemongo-export', version: 1, usuario: cuenta.usuario,
    servidor, exportado: new Date().toISOString(), almacenes,
  };
}

/** Mete una copia exportada en una cuenta: crea los almacenes que falten y escribe lo que falte. */
async function importarAlmacenes({ almacen, cuenta, exportacion, modo = 'fusionar', cuotaMax = 0 }) {
  const resultado = { modo, almacenes: 0, documentos: 0, saltados: 0, sinGrupo: 0, sinApp: 0, gruposCreados: 0, ilegibles: 0, errores: 0, corte: '' };
  for (const a of exportacion.almacenes || []) {
    const partes = String(a.almacen || '').split('+');
    const espacio = (partes[1] || '').toLowerCase().trim();
    if (espacio && !espacioValido(espacio)) { resultado.errores += 1; continue; }

    let dir;
    if (a.grupo) {
      /* Almacén compartido: se escribe si existes en ese grupo con escritura. Si el grupo
         no existe en este servidor, se crea con quien importa como creador; si existe pero
         no eres miembro, se deja fuera y se cuenta aparte. */
      const grupo = String(a.grupo).toLowerCase();
      let permiso = await almacen.permisoEnAlmacen(grupo, espacio, cuenta.usuario);

      if (!permiso) {
        const existeGrupo = await almacen.grupo(grupo);
        const esCuenta = await almacen.usuario(grupo);

        if (!existeGrupo && !esCuenta) {
          /* El grupo no está en este servidor: se crea con quien importa como creador. */
          await almacen.crearGrupo({ nombre: grupo, creador: cuenta.usuario });
          await almacen.ponerMiembro(grupo, cuenta.usuario, true).catch(() => {});
          if (espacio) await almacen.crearAlmacenGrupo(grupo, espacio, cuenta.usuario);
          permiso = await almacen.permisoEnAlmacen(grupo, espacio, cuenta.usuario);
          if (permiso) resultado.gruposCreados = (resultado.gruposCreados || 0) + 1;
        } else if (existeGrupo && espacio) {
          /* El grupo existe pero le falta este almacén: si puedo escribir en el grupo, se crea. */
          const enElGrupo = await almacen.permisoEnAlmacen(grupo, '', cuenta.usuario);
          if (enElGrupo === 'rw') {
            await almacen.crearAlmacenGrupo(grupo, espacio, cuenta.usuario);
            permiso = await almacen.permisoEnAlmacen(grupo, espacio, cuenta.usuario);
            if (permiso === 'rw') resultado.gruposCreados = (resultado.gruposCreados || 0) + 1;
          }
        }
      }

      if (!permiso || permiso !== 'rw') {
        resultado.sinGrupo = (resultado.sinGrupo || 0) + 1;
        continue;
      }
      dir = espacio ? `${grupo}+${espacio}` : grupo;
    } else if (a.app) {
      /* Almacén de una app propia: solo escribe quien sea miembro y tenga escritura en él. */
      const nombreApp = String(a.app).toLowerCase();
      const app = await almacen.app(nombreApp);
      const permiso = permisoEnAlmacenApp(app, espacio, cuenta.usuario);
      if (permiso !== 'rw') {
        resultado.sinApp = (resultado.sinApp || 0) + 1;
        continue;
      }
      dir = espacio ? `${nombreApp}+${espacio}` : nombreApp;
    } else {
      if (espacio) await almacen.crearEspacio(cuenta.usuario, espacio);
      dir = espacio ? `${cuenta.usuario}+${espacio}` : cuenta.usuario;
    }
    resultado.almacenes += 1;

    for (const d of a.documentos || []) {
      const ruta = normal(String(d.ruta || ''));
      if (!ruta) { resultado.errores += 1; continue; }
      let ya = null;
      try {
        ya = await almacen.leer(dir, ruta);
      } catch {
        /* Existe pero no se descifra con la clave de este servidor. En «fusionar» se respeta;
           en «reemplazar» se pisa con el de la copia. */
        resultado.ilegibles += 1;
        if (modo !== 'reemplazar') { resultado.errores += 1; continue; }
      }
      if (ya && modo === 'fusionar') { resultado.saltados += 1; continue; }
      const contenido = d.contenido;
      const bytes = contenido && typeof contenido === 'object' && contenido.base64
        ? Buffer.from(String(contenido.base64), 'base64')
        : Buffer.from(String(contenido ?? ''), 'utf8');
      let r = null;
      try {
        r = await almacen.escribir(dir, ruta, bytes, d.tipo || 'application/octet-stream', { cuotaMax });
      } catch (e) {
        resultado.errores += 1;
        resultado.ultimoError = String(e.message || e);
        continue;
      }
      if (r && r.conflicto === 'cuota') {
        resultado.errores += 1;
        resultado.corte = 'cuota';
        return resultado;
      }
      resultado.documentos += 1;
    }
  }
  return resultado;
}

/* -------------------------------------------------------------- arranque real */
if (import.meta.url === `file://${process.argv[1]}`) {
  const { MongoClient } = await import('mongodb');
  const instalacion = leerInstalacion();

  /* Si no hay clave guardada (ni en el volumen ni en RM_CLAVE_CIFRADO) pero ya hay documentos
     cifrados en la base, generar una nueva los dejaría ilegibles para siempre. Mejor no arrancar. */
  if (instalacion.configurado && !instalacion.claveCifrado && !process.env.RM_CLAVE_CIFRADO) {
    try {
      const cliente = new MongoClient(instalacion.mongoUrl, { serverSelectionTimeoutMS: 5000 });
      await cliente.connect();
      const n = await cliente.db(instalacion.mongoDb).collection('documentos').countDocuments({});
      await cliente.close();
      if (n > 0) {
        console.error(`remotemongo: hay ${n} documento(s) cifrados en la base y no encuentro la clave.`);
        console.error('remotemongo: no arranco con una clave nueva (dejaría todo ilegible).');
        console.error('remotemongo: recupera state/instalacion.json (volumen rm-estado) o pon RM_CLAVE_CIFRADO en el .env.');
        process.exit(1);
      }
    } catch (err) {
      console.error('remotemongo: no pude comprobar si hay documentos:', err.message);
    }
  }

  // La clave de cifrado vive en instalacion.json, nunca en MongoDB.
  const claveUsada = instalacion.configurado ? claveDeCifrado(instalacion) : null;
  const cifrador = crearCifrador(claveUsada);
  /* Huella de la clave para /salud: si cambia entre reinicios, los documentos viejos
     dejan de poder leerse y se nota a la primera. */
  if (claveUsada) {
    instalacion.claveHuella = createHash('sha256').update(String(claveUsada)).digest('hex').slice(0, 8);
  }

  const conectarMongo = async (url, db, propio = cifrador) => {
    const cliente = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
    await cliente.connect();
    await cliente.db(db).command({ ping: 1 });
    return AlmacenMongo.preparar(cliente.db(db), propio);
  };

  const almacen = instalacion.configurado
    ? await conectarMongo(instalacion.mongoUrl, instalacion.mongoDb)
    : await AlmacenMemoria.preparar(cifrador);

  // En Docker la cuenta de administración se puede crear desde el entorno.
  const usuarioAdmin = String(process.env.RM_ADMIN_USUARIO || '').trim();
  const claveAdmin = String(process.env.RM_ADMIN_CLAVE || '');
  if (usuarioAdmin && claveAdmin) {
    if (!usuarioValido(usuarioAdmin)) {
      console.error('remotemongo: RM_ADMIN_USUARIO no vale como nombre de cuenta');
    } else if (!(await almacen.usuario(usuarioAdmin))) {
      const sal = crearSal();
      await almacen.crearUsuario({
        usuario: usuarioAdmin, hash: hashClave(claveAdmin, sal), sal, rol: 'admin',
      });
      console.log(`remotemongo: cuenta de administración «${usuarioAdmin}» creada`);
    }
  }

  const config = configDeInstalacion(instalacion, { cifrador });
  if (instalacion.claveHuella) config.claveHuella = instalacion.claveHuella;
  if (instalacion.claveNueva) config.claveNueva = true;

  const servidor = crearServidor({ almacen, config, conectarMongo, reiniciar: () => {
    console.log('remotemongo: reiniciando tras restaurar una copia con otra clave');
    setTimeout(() => process.exit(0), 500);
  } });
  servidor.listen(config.puerto, '0.0.0.0', () => {
    console.log(`remotemongo: :${config.puerto} · ${config.configurado ? config.dominio : 'SIN INSTALAR (/instalar)'}`
      + ` · cifrado ${cifrador.activo ? 'activo' : 'INACTIVO'}`);
  });
  /* Copia automática: al arrancar si toca, y se vuelve a mirar cada 6 horas. */
  if (instalacion.configurado) {
    const avisar = (e) => console.error('remotemongo: la copia automática falló:', e.message);
    copiaSiToca(almacen).catch(avisar);
    setInterval(() => copiaSiToca(almacen).catch(avisar), 6 * 3600 * 1000).unref();
  }
  /* Buzón: cada minuto mira si toca recoger correo de la cuenta externa configurada. */
  if (instalacion.configurado) {
    const dominioCorreo = String(instalacion.dominio || '').toLowerCase().split(':')[0];
    const mirarCorreo = async () => {
      const cfg = await almacen.configCorreo();
      if (!cfg || !cfg.activo) return;
      const cada = Math.max(1, Number(cfg.intervalo) || 5) * 60000;
      const ultima = cfg.ultimaRecogida ? Date.parse(cfg.ultimaRecogida) : 0;
      if (Date.now() - ultima < cada) return;
      const r = await recogerCorreo(almacen, {
        transporte: transporteCorreo, dominio: dominioCorreo,
        cuotaBase: Number(instalacion.cuotaBase) || CUOTA_BASE,
      });
      if (r.recibidos || r.error) {
        console.log(`remotemongo: buzón · ${r.recibidos} recibidos · ${r.entregados} entregados`
          + `${r.error ? ` · ${r.error}` : ''}`);
      }
    };
    setInterval(() => mirarCorreo().catch((e) => console.error('remotemongo: buzón:', e.message)), 60000).unref();
  }
  for (const senal of ['SIGTERM', 'SIGINT']) {
    process.on(senal, () => servidor.close(() => process.exit(0)));
  }
}
