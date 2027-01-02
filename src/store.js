/** Almacén de documentos sobre MongoDB.
 *
 *  remoteStorage habla de ficheros, no de colecciones consultables: la clave es el path
 *  («quemo/2026-11-19.json») y lo que se guarda es su contenido con un ETag. Mongo hace
 *  de almacén de claves con un índice único por (usuario, almacén, path), y de ahí salen
 *  también los listados de carpeta.
 *
 *  Una cuenta puede tener varios almacenes: «herme» (el de por defecto) y «herme+trabajo».
 *  Son mundos separados —mismo nombre de carpeta, documentos distintos, tokens distintos— y
 *  la cuota se cuenta por cuenta, sumando todos sus almacenes.
 */

import { createHash, randomBytes } from 'node:crypto';
import { crearCifrador } from './cifrado.js';
import { partirDireccion } from './cuentas.js';

export const COLECCIONES = {
  documentos: 'documentos', usuarios: 'usuarios', tokens: 'tokens', recuperaciones: 'recuperaciones',
};

/** Hash corto y estable: es el ETag del documento. */
export const etagDe = (cuerpo) => `"${createHash('sha256').update(cuerpo).digest('base64url').slice(0, 22)}"`;

/** Los tokens no se guardan: solo su huella. Un dump de Mongo no sirve para entrar. */
const huellaToken = (valor) => createHash('sha256').update(String(valor)).digest('hex');
const idToken = () => randomBytes(12).toString('hex');

/** «herme+trabajo» → { usuario: 'herme', espacio: 'trabajo' } */
const trocear = (direccion) => partirDireccion(direccion);

/** Grupos antiguos: miembros con permiso global y espacios como lista. */
/** Permiso de una cuenta en un almacén de grupo.
 *  - Miembro del grupo: lo de siempre (escritura o solo lectura).
 *  - Cualquier otra cuenta del servidor: lo que diga la apertura del almacén
 *    ('lectura' o 'escritura'); con 'nadie' (o sin valor) queda fuera.
 *  Siempre hay que estar autenticado: esto solo dice qué puede hacer una cuenta
 *  que ya ha entrado con su contraseña o paskey. */
function permisoSegunAlmacen(g, espacio, usuario) {
  if (!g) return null;
  const usu = String(usuario || '').toLowerCase();
  const almacen = (g.almacenes || {})[String(espacio || '').toLowerCase()];
  if (!almacen) return null;
  /* Las apps no tienen miembros: el permiso es de cada almacén (por defecto y por cuenta). */
  if (g.tipo === 'app') {
    if (!usu) return null;
    if (g.creador === usu || almacen.creador === usu) return 'rw';
    if ((almacen.escritura || []).includes(usu)) return 'rw';
    if ((almacen.lectura || []).includes(usu)) return 'r';
    if (almacen.abierto === 'escritura') return 'rw';
    if (almacen.abierto === 'lectura') return 'r';
    return null;
  }
  if ((g.miembros || []).includes(usu)) return (almacen.escritura || []).includes(usu) ? 'rw' : 'r';
  if (almacen.abierto === 'escritura') return 'rw';
  if (almacen.abierto === 'lectura') return 'r';
  return null;
}

/** ¿Puede esta cuenta crear almacenes nuevos en el grupo?
 *  El creador del grupo siempre; de los miembros, todos si el creador no ha dicho otra cosa
 *  (campo «crear» sin definir), o solo los que él haya dejado en esa lista. */
function puedeCrearEnGrupo(g, usuario) {
  if (!g) return false;
  const usu = String(usuario || '').toLowerCase();
  if (g.creador === usu) return true;
  /* En las apps no hay miembros: solo su dueño crea almacenes. */
  if (g.tipo === 'app') return false;
  if (!(g.miembros || []).includes(usu)) return false;
  return g.crear === undefined ? true : (g.crear || []).includes(usu);
}

/* ¿Quién puede cambiar la apertura? El creador del grupo o el del almacén. */
function puedeAbrir(g, espacio, usuario) {
  if (!g) return false;
  const usu = String(usuario || '').toLowerCase();
  const almacen = (g.almacenes || {})[String(espacio || '').toLowerCase()];
  if (!almacen) return false;
  return g.creador === usu || almacen.creador === usu;
}

function normalizaGrupo(g) {
  if (!g) return g;
  const grupo = { ...g };
  grupo.tipo = grupo.tipo === 'app' ? 'app' : 'grupo';
  grupo.almacenes = grupo.almacenes || {};
  // lista antigua de espacios → cada uno con su creador y escritura del creador del grupo
  for (const e of (Array.isArray(grupo.espacios) ? grupo.espacios : [])) {
    if (!grupo.almacenes[e]) grupo.almacenes[e] = { creador: grupo.creador, escritura: [grupo.creador] };
  }
  delete grupo.espacios;
  // miembros antiguos {usuario, permiso} → lista de usuarios, y quien tuviera rw escribe en el de por defecto
  grupo.miembros = (grupo.miembros || []).map((m) => (typeof m === 'string' ? m : m.usuario));
  const conEscritura = (g.miembros || [])
    .filter((m) => typeof m !== 'string' && m.permiso === 'rw')
    .map((m) => m.usuario);
  if (!grupo.almacenes['']) {
    grupo.almacenes[''] = { creador: grupo.creador, escritura: [grupo.creador, ...conEscritura] };
  } else {
    grupo.almacenes[''].escritura = [...new Set([...(grupo.almacenes[''].escritura || []), ...conEscritura])];
  }
  return grupo;
}

export class AlmacenMongo {
  constructor(db, cifrador = null) {
    this.db = db;
    this.cifrador = cifrador || crearCifrador(null);
    this.docs = db.collection(COLECCIONES.documentos);
    this.usuarios = db.collection(COLECCIONES.usuarios);
    this.tokens = db.collection(COLECCIONES.tokens);
    this.recuperaciones = db.collection(COLECCIONES.recuperaciones);
    this.credenciales = db.collection('credenciales');
    this.grupos = db.collection('grupos');
    this.ops = db.collection('operaciones');
    this.correos = db.collection('correos');
    this.ajustes = db.collection('ajustes');
  }

  /** Índices: el path es único por usuario y almacén; los listados van por prefijo. */
  static async preparar(db, cifrador = null) {
    const docs = db.collection(COLECCIONES.documentos);
    await docs.createIndex({ usuario: 1, espacio: 1, path: 1 }, { unique: true });
    await db.collection(COLECCIONES.usuarios).createIndex({ usuario: 1 }, { unique: true });
    await db.collection(COLECCIONES.tokens).createIndex({ huella: 1 }, { unique: true });
    await db.collection(COLECCIONES.tokens).createIndex({ id: 1 }, { unique: true });
    await db.collection(COLECCIONES.recuperaciones).createIndex({ huella: 1 }, { unique: true });
    await db.collection(COLECCIONES.recuperaciones).createIndex({ caduca: 1 }, { expireAfterSeconds: 0 });
    await db.collection('credenciales').createIndex({ id: 1 }, { unique: true });
    await db.collection('credenciales').createIndex({ usuario: 1 });
    await db.collection('grupos').createIndex({ nombre: 1 }, { unique: true });
    await db.collection('grupos').createIndex({ 'miembros.usuario': 1 });
    await db.collection('correos').createIndex({ usuario: 1, clave: 1 }, { unique: true });
    await db.collection('correos').createIndex({ usuario: 1, fecha: -1 });
    /* Limpieza única: el campo «correo» de recuperación se retiró sin llegar a usarse. */
    await db.collection(COLECCIONES.usuarios).updateMany({ correo: { $exists: true } }, { $unset: { correo: '' } });
    await db.collection(COLECCIONES.recuperaciones).createIndex({ huella: 1 }, { unique: true });
    await db.collection(COLECCIONES.recuperaciones).createIndex({ caduca: 1 }, { expireAfterSeconds: 0 });
    return new AlmacenMongo(db, cifrador);
  }

  /** Filtro de un almacén concreto. */
  filtro(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    return { usuario: cuenta, espacio };
  }

  /* ------------------------------------------------------------- documentos */
  async leer(direccion, ruta) {
    const doc = await this.docs.findOne({ ...this.filtro(direccion), path: normal(ruta), carpeta: false });
    if (!doc) return null;
    return {
      cuerpo: this.cifrador.descifrar(Buffer.from(doc.cuerpo.buffer ?? doc.cuerpo)),
      tipo: doc.tipo,
      etag: doc.etag,
      fecha: doc.fecha,
    };
  }

  async escribir(direccion, ruta, cuerpo, tipo, { ifMatch, ifNoneMatch, cuotaMax } = {}) {
    const { cuenta, espacio } = trocear(direccion);
    const path = normal(ruta);
    const buffer = Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(cuerpo);
    const etag = etagDe(buffer);
    const actual = await this.docs.findOne({ usuario: cuenta, espacio, path, carpeta: false });

    if (ifNoneMatch === '*' && actual) return { conflicto: 'existe' };
    if (ifMatch && (!actual || actual.etag !== ifMatch)) return { conflicto: 'etag' };
    if (actual && actual.etag === etag) return { sinCambios: true, etag };

    if (cuotaMax != null) {
      const usado = await this.totalUsado(cuenta);   // la cuota es de la cuenta entera
      const quedaria = usado - (actual ? actual.tamano : 0) + buffer.length;
      if (quedaria > cuotaMax) return { conflicto: 'cuota', usado, cuota: cuotaMax, quedaria };
    }

    await this.docs.updateOne(
      { usuario: cuenta, espacio, path },
      {
        $set: {
          usuario: cuenta, espacio, path, carpeta: false, tipo: tipo || 'application/octet-stream',
          etag, tamano: buffer.length, fecha: new Date().toISOString(),
          cuerpo: this.cifrador.cifrar(buffer), cifrado: this.cifrador.activo,
        },
      },
      { upsert: true },
    );
    return { etag, tamano: buffer.length };
  }

  /** Crear una carpeta (también vacía): queda anotada como marca, no como documento. */
  async crearCarpeta(direccion, ruta) {
    const { usuario: cuenta, espacio } = this.filtro(direccion);
    const carpeta = String(ruta || '').replace(/^\/+|\/+$/g, '');
    if (!carpeta || /(^|\/)\.\.(\/|$)/.test(carpeta)) return 'ruta';
    const path = `${carpeta}/`;
    const hay = await this.docs.findOne({ usuario: cuenta, espacio, carpeta: false,
      path: { $regex: `^${escaparRegex(carpeta)}/` } });
    if (hay) return 'existe';
    const ya = await this.docs.findOne({ usuario: cuenta, espacio, carpeta: true, path });
    if (ya) return 'existe';
    const vacio = Buffer.alloc(0);
    await this.docs.insertOne({
      usuario: cuenta, espacio, path, carpeta: true, cuerpo: this.cifrador.cifrar(vacio),
      tipo: 'application/octet-stream', etag: etagDe(vacio), tamano: 0,
      fecha: new Date().toISOString(), cifrado: this.cifrador.activo,
    });
    return 'creada';
  }

  async borrar(direccion, ruta, { ifMatch } = {}) {
    const actual = await this.docs.findOne({ ...this.filtro(direccion), path: normal(ruta), carpeta: false });
    if (!actual) return { falta: true };
    if (ifMatch && actual.etag !== ifMatch) return { conflicto: 'etag' };
    await this.docs.deleteOne({ _id: actual._id });
    return { borrado: true };
  }

  /** Listado de carpeta tal y como lo pide el protocolo (JSON-LD). */
  async listar(direccion, ruta) {
    const base = this.filtro(direccion);
    const carpeta = normal(ruta, true);
    const prefijo = carpeta ? `${carpeta}/` : '';
    const hijos = await this.docs
      .find({ ...base, path: { $regex: `^${escaparRegex(prefijo)}` }, carpeta: false })
      .project({ path: 1, etag: 1, tipo: 1, tamano: 1 })
      .toArray();
    if (!hijos.length) {
      const marcas = await this.docs.find({ ...base, carpeta: true, path: { $regex: `^${escaparRegex(prefijo)}` } },
        { projection: { path: 1 } }).toArray();
      if (!marcas.length) return null;
      const carpetas = {};
      for (const m of marcas) {
        const resto = m.path.slice(prefijo.length).replace(/\/+$/, '');
        const [primero, ...demas] = resto.split('/');
        if (primero && (demas.length || m.path.endsWith('/'))) carpetas[primero] = '';
      }
      return { items: {}, carpetas };
    }
    const items = {};
    const carpetas = {};
    for (const h of hijos) {
      const resto = h.path.slice(prefijo.length);
      const [primero, ...demas] = resto.split('/');
      if (demas.length) {
        carpetas[primero] = '';
      } else {
        items[primero] = { ETag: h.etag, 'Content-Type': h.tipo, 'Content-Length': h.tamano };
      }
    }
    const marcas = await this.docs.find({ ...base, carpeta: true, path: { $regex: `^${escaparRegex(prefijo)}` } },
      { projection: { path: 1 } }).toArray();
    for (const m of marcas) {
      const resto = m.path.slice(prefijo.length).replace(/\/+$/, '');
      const [primero, ...demas] = resto.split('/');
      /* Una carpeta vacía en este mismo nivel (marcador «juegos/») también cuenta aunque haya ficheros */
      if (primero && (demas.length || m.path.endsWith('/'))) carpetas[primero] = '';
    }
    return { items, carpetas };
  }

  /* --------------------------------------------------------------- usuarios */
  async crearUsuario({ usuario, hash, sal, rol = 'usuario', cuota = null }) {
    await this.usuarios.insertOne({
      usuario, hash, sal, rol, creado: new Date().toISOString(), activo: true,
      espacios: [], ...(cuota != null ? { cuota } : {}),
    });
    return { usuario, rol };
  }

  /** Cuota propia de la cuenta, o null para que mande la cuota base del servidor. */
  /** Deshace un alta a medias: cuenta, passkeys y enlaces de recuperación. */
  async borrarCuenta(usuario) {
    const u = trocear(usuario).cuenta;
    await Promise.all([
      this.usuarios.deleteOne({ usuario: u }),
      this.credenciales.deleteMany({ usuario: u }),
      this.recuperaciones.deleteMany({ usuario: u }),
      this.correos.deleteMany({ usuario: u }),
    ]);
    return true;
  }
  /** Borrar una cuenta entera desde administración: cuenta, documentos, tokens, passkeys y registro. */
  async borrarUsuarioCompleto(usuario) {
    const u = trocear(usuario).cuenta;
    const escapar = (x) => x.replace(/[.*+?^()|[\]\\]/g, (c) => '\\' + c);
    const re = new RegExp('^' + escapar(u) + '(\\+|$)');
    const docs = await this.docs.deleteMany({ usuario: u });
    await this.tokens.deleteMany({ usuario: { $regex: re } });
    await this.ops.deleteMany({ direccion: { $regex: re } });
    await this.credenciales.deleteMany({ usuario: u });
    await this.recuperaciones.deleteMany({ usuario: u });
    await this.correos.deleteMany({ usuario: u });
    await this.usuarios.deleteOne({ usuario: u });
    return { documentos: docs.deletedCount };
  }

  /** Últimas operaciones de todos los almacenes (solo para administración). */
  async operacionesGlobales(limite = 100) {
    return this.ops.find({}, { projection: { _id: 0 } }).sort({ fecha: -1 }).limit(limite).toArray();
  }

  async cambiarCuota(usuario, cuota) {
    const cambio = cuota == null ? { $unset: { cuota: '' } } : { $set: { cuota: Number(cuota) } };
    const r = await this.usuarios.updateOne({ usuario: trocear(usuario).cuenta }, cambio);
    return r.matchedCount > 0;
  }

  /** Bytes ocupados: los de un almacén, o los de la cuenta entera si no se dice cuál. */
  async totalUsado(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    const match = espacio ? { usuario: cuenta, espacio } : { usuario: cuenta };
    const r = await this.docs.aggregate([
      { $match: { ...match, carpeta: false } },
      { $group: { _id: null, bytes: { $sum: '$tamano' } } },
    ]).toArray();
    let bytes = r[0]?.bytes || 0;
    /* El buzón ocupa de la cuota de la cuenta (no de un almacén con nombre). */
    if (!espacio) bytes += await this.bytesCorreo(cuenta);
    return bytes;
  }

  /* --------------------------------------------------------------- buzón */
  async configCorreo() {
    const d = await this.ajustes.findOne({ _id: 'correo' });
    if (!d) return null;
    const { _id, ...resto } = d;
    return resto;
  }

  async guardarConfigCorreo(cfg) {
    const doc = { ...(cfg || {}) };
    delete doc._id;
    await this.ajustes.updateOne({ _id: 'correo' }, { $set: doc }, { upsert: true });
    return true;
  }

  /** Guarda un correo cifrado en reposo; si ya está (misma clave) no lo duplica. */
  async guardarCorreo(m) {
    const doc = {
      usuario: m.usuario, id: m.id, clave: m.clave, de: m.de || '', para: m.para || [],
      cc: m.cc || [], asunto: m.asunto || '', fecha: m.fecha, recibido: m.recibido,
      tamano: m.tamano || 0, leido: false,
      texto: this.cifrador.cifrar(Buffer.from(String(m.texto || ''), 'utf8')),
      html: m.html != null ? this.cifrador.cifrar(Buffer.from(String(m.html), 'utf8')) : null,
      adjuntos: (m.adjuntos || []).map((a) => ({
        nombre: a.nombre || 'adjunto', tipo: a.tipo || 'application/octet-stream',
        tamano: a.tamano || (a.datos ? a.datos.length : 0),
        datos: this.cifrador.cifrar(Buffer.isBuffer(a.datos) ? a.datos : Buffer.from(a.datos || '')),
      })),
    };
    try {
      await this.correos.insertOne(doc);
      return { guardado: true, id: m.id };
    } catch (e) {
      if (e && e.code === 11000) return { duplicado: true };
      throw e;
    }
  }

  async listarCorreos(usuario) {
    const docs = await this.correos
      .find({ usuario: trocear(usuario).cuenta }, { projection: { texto: 0, html: 0, 'adjuntos.datos': 0 } })
      .sort({ fecha: -1, recibido: -1 }).toArray();
    return docs.map((d) => ({
      id: d.id, de: d.de || '', para: d.para || [], asunto: d.asunto || '',
      fecha: d.fecha, recibido: d.recibido, tamano: d.tamano || 0,
      leido: Boolean(d.leido), adjuntos: (d.adjuntos || []).length,
    }));
  }

  async correoDe(usuario, id) {
    const d = await this.correos.findOne({ usuario: trocear(usuario).cuenta, id: String(id) });
    if (!d) return null;
    const textoDe = (x) => (x == null ? '' : this.cifrador.descifrar(Buffer.from(x.buffer ?? x)).toString('utf8'));
    return {
      id: d.id, de: d.de || '', para: d.para || [], cc: d.cc || [], asunto: d.asunto || '',
      fecha: d.fecha, recibido: d.recibido, tamano: d.tamano || 0, leido: Boolean(d.leido),
      texto: textoDe(d.texto), html: textoDe(d.html),
      adjuntos: (d.adjuntos || []).map((a) => ({
        nombre: a.nombre || 'adjunto', tipo: a.tipo || 'application/octet-stream', tamano: a.tamano || 0,
        datos: this.cifrador.descifrar(Buffer.from(a.datos.buffer ?? a.datos)),
      })),
    };
  }

  async marcarCorreo(usuario, id, leido = true) {
    const r = await this.correos.updateOne(
      { usuario: trocear(usuario).cuenta, id: String(id) }, { $set: { leido: Boolean(leido) } });
    return r.matchedCount > 0;
  }

  async borrarCorreo(usuario, id) {
    const r = await this.correos.deleteOne({ usuario: trocear(usuario).cuenta, id: String(id) });
    return r.deletedCount > 0;
  }

  async bytesCorreo(usuario) {
    const r = await this.correos.aggregate([
      { $match: { usuario: trocear(usuario).cuenta } },
      { $group: { _id: null, bytes: { $sum: '$tamano' } } },
    ]).toArray();
    return r[0]?.bytes || 0;
  }

  /** Lista de cuentas para el panel: sin hash ni sal (el admin no ve credenciales). */
  async listarUsuarios() {
    return this.usuarios
      .find({}, { projection: { hash: 0, sal: 0 } })
      .sort({ creado: 1 })
      .toArray();
  }

  async cambiarEstado(usuario, activo) {
    const r = await this.usuarios.updateOne({ usuario: trocear(usuario).cuenta }, { $set: { activo: Boolean(activo) } });
    return r.modifiedCount > 0;
  }

  /* -------------------------------------------------------------- almacenes */
  async espaciosDe(usuario) {
    const cuenta = await this.usuario(usuario);
    return cuenta?.espacios || [];
  }

  async crearEspacio(usuario, espacio) {
    const r = await this.usuarios.updateOne(
      { usuario: trocear(usuario).cuenta },
      { $addToSet: { espacios: String(espacio).toLowerCase() } },
    );
    return r.matchedCount > 0;
  }

  /** Borra un almacén y todo lo suyo. Devuelve cuántos documentos se llevó. */
  async borrarEspacio(usuario, espacio) {
    const { cuenta } = trocear(usuario);
    const r = await this.docs.deleteMany({ usuario: cuenta, espacio: String(espacio).toLowerCase() });
    await this.tokens.deleteMany({ usuario: `${cuenta}+${String(espacio).toLowerCase()}` });
    await this.usuarios.updateOne({ usuario: cuenta }, { $pull: { espacios: String(espacio).toLowerCase() } });
    return r.deletedCount;
  }

  /** Solo metadatos: cuántas apps y cuánto ocupa cada categoría. Nunca el contenido. */
  /** Metadatos de todo lo guardado (sin contenido), para el visor del panel. */
  async listadoDe(direccion) {
    const docs = await this.docs
      .find({ ...this.filtro(direccion), carpeta: false })
      .project({ path: 1, tipo: 1, tamano: 1, fecha: 1, etag: 1 })
      .toArray();
    return docs.map((d) => ({ path: d.path, tipo: d.tipo, tamano: d.tamano || 0, fecha: d.fecha, etag: d.etag }));
  }

  /** Borra una carpeta entera: sus documentos y sus marcadores (incluida ella misma). */
  async borrarCarpeta(direccion, carpeta) {
    const prefijo = `${String(carpeta || '').replace(/^\/+|\/+$/g, '')}/`;
    if (prefijo === '/') return 0;
    const r = await this.docs.deleteMany({ ...this.filtro(direccion), path: { $regex: `^${escaparRegex(prefijo)}` } });
    return r.deletedCount || 0;
  }

  async resumenMetadatos(direccion) {
    const dir = String(direccion).toLowerCase();
    const [tokens, uso] = await Promise.all([
      this.tokens.find({ $or: [{ usuario: dir }, { 'extra.direccion': dir }] }, { projection: { huella: 0, token: 0 } }).toArray(),
      this.uso(direccion),
    ]);
    const bytes = uso.reduce((s, c) => s + c.bytes, 0);
    return {
      usuario: direccion,
      apps: tokens.map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '',
        scope: t.usuario === dir ? (t.scopePedido || t.scope)
          : ((t.extra || []).find((e) => e.direccion === dir) || {}).scope || t.scope,
        dispositivo: t.dispositivo || '', creado: t.creado,
        aprobadoPor: t.aprobadoPor || '',
      })),
      categorias: uso,
      totalBytes: bytes,
    };
  }

  /* ------------------------------------------- copia y restauración completas */
  /** Todas las colecciones tal cual (el contenido sigue cifrado) para una copia. */
  async volcadoCrudo() {
    const datos = {};
    for (const c of ['documentos', 'usuarios', 'tokens', 'grupos', 'credenciales', 'operaciones', 'correos', 'ajustes']) {
      datos[c] = await this.db.collection(c).find({}).toArray();
    }
    return datos;
  }

  /** Sustituye el contenido de la base por el de una copia. La clave la gestiona quien llama. */
  async restaurarCrudo(datos = {}) {
    for (const c of ['documentos', 'usuarios', 'tokens', 'grupos', 'credenciales', 'operaciones', 'correos', 'ajustes']) {
      await this.db.collection(c).deleteMany({});
      const lista = Array.isArray(datos[c]) ? datos[c] : [];
      if (lista.length) await this.db.collection(c).insertMany(lista);
    }
    return true;
  }

  async usuario(nombre) {
    return this.usuarios.findOne({ usuario: trocear(nombre).cuenta });
  }

  /* ---------------------------------------------------------- recuperación */
  /** Guarda un enlace de recuperación: solo se almacena su huella. */
  async guardarRecuperacion({ token, usuario, caduca }) {
    await this.recuperaciones.insertOne({
      huella: huellaToken(token), usuario: String(usuario).toLowerCase(), caduca: new Date(caduca),
    });
  }

  /** Cuenta a la que pertenece el enlace, si sigue vivo (no lo gasta todavía). */
  async usuarioDeRecuperacion(token) {
    const doc = await this.recuperaciones.findOne({ huella: huellaToken(token) });
    if (!doc) return null;
    if (doc.caduca && new Date(doc.caduca) < new Date()) return null;
    return doc.usuario;
  }

  /** Gasta el enlace (un solo uso). */
  async borrarRecuperacion(token) {
    const r = await this.recuperaciones.deleteOne({ huella: huellaToken(token) });
    return r.deletedCount > 0;
  }

  /** Cambia la contraseña de una cuenta (hash y sal ya calculados). */
  async cambiarClave(usuario, hash, sal) {
    const r = await this.usuarios.updateOne(
      { usuario: trocear(usuario).cuenta },
      { $set: { hash, sal } },
    );
    return r.matchedCount > 0;
  }
  /** Recordatorio de contraseña (opcional). Vacío = quitarlo. */
  async guardarPista(usuario, pista) {
    const r = await this.usuarios.updateOne(
      { usuario: trocear(usuario).cuenta },
      { $set: { pista: String(pista || '').slice(0, 200) } },
    );
    return r.matchedCount > 0;
  }

  /** Pone o cambia el nombre de un dispositivo ya conectado. */
  async renombrarToken(usuario, id, nombre) {
    const r = await this.tokens.updateOne(
      { id: String(id), usuario: String(usuario).toLowerCase() },
      { $set: { dispositivo: String(nombre || '').trim().slice(0, 40) } },
    );
    return r.matchedCount > 0;
  }

  /* ----------------------------------------------------------------- grupos */
  async crearGrupo({ nombre, creador, cuota = null, tipo = 'grupo' }) {
    const doc = {
      nombre: String(nombre).toLowerCase(), creador: String(creador).toLowerCase(),
      miembros: [String(creador).toLowerCase()],
      almacenes: { '': { creador: String(creador).toLowerCase(), escritura: [String(creador).toLowerCase()] } },
      cuota, tipo: tipo === 'app' ? 'app' : 'grupo', creado: new Date().toISOString(),
    };
    await this.grupos.insertOne(doc);
    return doc;
  }

  /** Una app es como un grupo con dueño: app@dominio y almacenes app+nombre@dominio. */
  async crearApp({ nombre, creador }) {
    return this.crearGrupo({ nombre, creador, tipo: 'app' });
  }
  async grupo(nombre) {
    const bruto = await this.grupos.findOne({ nombre: trocear(nombre).cuenta });
    return bruto ? normalizaGrupo(bruto) : null;
  }
  async listarGrupos() {
    return (await this.grupos.find({ tipo: { $ne: 'app' } }).sort({ nombre: 1 }).toArray()).map(normalizaGrupo);
  }
  async gruposDe(usuario) {
    const usu = String(usuario).toLowerCase();
    return (await this.grupos.find({ miembros: usu, tipo: { $ne: 'app' } }).sort({ nombre: 1 }).toArray()).map(normalizaGrupo);
  }
  async appsDe(usuario) {
    const usu = String(usuario).toLowerCase();
    return (await this.grupos.find({ tipo: 'app', miembros: usu }).sort({ nombre: 1 }).toArray()).map(normalizaGrupo);
  }
  async app(nombre) {
    const g = await this.grupo(nombre);
    return g && g.tipo === 'app' ? g : null;
  }
  /** Documento OpenAPI del gateway de una app (null si aún no tiene). */
  async gatewayDe(nombre) {
    const g = await this.grupo(nombre);
    return g && g.tipo === 'app' ? (g.gateway || null) : null;
  }
  async guardarGateway(nombre, gateway) {
    const r = await this.grupos.updateOne(
      { nombre: trocear(nombre).cuenta, tipo: 'app' }, { $set: { gateway } },
    );
    return r.matchedCount > 0;
  }
  async esMiembro(nombre, usuario) {
    const g = await this.grupo(nombre);
    return Boolean(g && g.miembros.includes(String(usuario).toLowerCase()));
  }
  async ponerMiembro(nombre, usuario, dentro = true) {
    const g = await this.grupo(nombre);
    if (!g) return false;
    const usu = String(usuario).toLowerCase();
    if (usu === g.creador) return true;
    await this.grupos.updateOne(
      { nombre: g.nombre },
      dentro ? { $addToSet: { miembros: usu } } : { $pull: { miembros: usu } },
    );
    return true;
  }
  async crearAlmacenGrupo(nombre, espacio, creador) {
    const g = await this.grupo(nombre);
    if (!g) return false;
    const e = String(espacio || '').toLowerCase();
    if (g.almacenes[e]) return false;
    const quien = String(creador).toLowerCase();
    await this.grupos.updateOne(
      { nombre: g.nombre },
      { $set: { [`almacenes.${e}`]: { creador: quien, escritura: [quien] } } },
    );
    return true;
  }
  async darEscritura(nombre, espacio, usuario, si = true) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    const almacen = g && g.almacenes && g.almacenes[e];
    if (!almacen) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(almacen.escritura || []), usu])]
      : (almacen.escritura || []).filter((u) => u !== usu);
    /* Se manda el mapa entero: con el almacén por defecto (clave '') las rutas
       «almacenes..escritura» son inválidas para MongoDB. */
    const almacenes = { ...g.almacenes, [e]: { ...almacen, escritura: lista } };
    await this.grupos.updateOne({ nombre: g.nombre }, { $set: { almacenes } });
    return true;
  }
  async darLectura(nombre, espacio, usuario, si = true) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    const almacen = g && g.almacenes && g.almacenes[e];
    if (!almacen) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(almacen.lectura || []), usu])]
      : (almacen.lectura || []).filter((u) => u !== usu);
    const almacenes = { ...g.almacenes, [e]: { ...almacen, lectura: lista } };
    await this.grupos.updateOne({ nombre: g.nombre }, { $set: { almacenes } });
    return true;
  }
  /** ¿Puede esta cuenta crear almacenes nuevos en el grupo? */
  async puedeCrearAlmacen(nombre, usuario) {
    return puedeCrearEnGrupo(await this.grupo(nombre), usuario);
  }
  /** El creador del grupo permite o quita a un miembro crear almacenes nuevos. */
  async darCrearAlmacen(nombre, usuario, si = true) {
    const g = await this.grupo(nombre);
    if (!g) return false;
    const usu = String(usuario || '').toLowerCase();
    if (usu === g.creador || !(g.miembros || []).includes(usu)) return false;
    const actual = g.crear === undefined ? [...g.miembros] : [...(g.crear || [])];
    const lista = si ? [...new Set([...actual, usu])] : actual.filter((u) => u !== usu);
    await this.grupos.updateOne({ nombre: g.nombre }, { $set: { crear: lista } });
    return true;
  }

  async setApertura(nombre, espacio, abierto) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    const val = ['lectura', 'escritura'].includes(abierto) ? abierto : 'nadie';
    if (!g || !g.almacenes[e]) return false;
    const almacenes = { ...g.almacenes, [e]: { ...g.almacenes[e], abierto: val } };
    await this.grupos.updateOne({ nombre: trocear(nombre).cuenta },
      { $set: { almacenes, espacios: Object.keys(almacenes).filter((x) => x) } });
    return true;
  }
  /* --------------------------------------------------- registro de operaciones */
  /** Anota una operación de escritura y poda: se guardan las últimas 300 por almacén. */
  async anotar({ direccion, quien, app, accion, ruta, bytes = 0, dispositivo = '', conexion = '' }) {
    const doc = {
      fecha: new Date().toISOString(), direccion: String(direccion || '').toLowerCase(),
      quien: String(quien || '').toLowerCase(), app: String(app || '').slice(0, 80),
      accion: String(accion || '').slice(0, 20), ruta: String(ruta || '').slice(0, 400),
      bytes: Number(bytes) || 0,
      dispositivo: String(dispositivo || '').slice(0, 80),
      conexion: String(conexion || '').slice(0, 60),
    };
    await this.ops.insertOne(doc);
    await this.podarOperaciones(doc.direccion);
    return doc;
  }
  async podarOperaciones(direccion, tope = 300) {
    const n = await this.ops.countDocuments({ direccion });
    if (n <= tope) return;
    const viejas = await this.ops.find({ direccion }, { projection: { _id: 1 } })
      .sort({ fecha: 1 }).limit(n - tope).toArray();
    if (viejas.length) await this.ops.deleteMany({ _id: { $in: viejas.map((v) => v._id) } });
  }
  async operacionesDe(direccion, limite = 100) {
    return this.ops.find({ direccion: String(direccion || '').toLowerCase() }, { projection: { _id: 0 } })
      .sort({ fecha: -1 }).limit(limite).toArray();
  }
  /** Apunta quién usó un almacén abierto: las cuentas de este servidor que aprobaron apps. */
  async usuariosDeAlmacen(nombre, espacio, miembros) {
    const dir = String(espacio ? `${nombre}+${espacio}` : nombre).toLowerCase();
    const tokens = await this.listarTokens(dir);
    const deApps = [...new Set(tokens.map((t) => t.aprobadoPor).filter(Boolean))];
    const fuera = deApps.filter((u) => !miembros.includes(u));
    return { todos: deApps, ajenos: fuera };
  }
  async borrarOperaciones(direccion) {
    await this.ops.deleteMany({ direccion: String(direccion || '').toLowerCase() });
  }
  async permisoEnAlmacen(nombre, espacio, usuario) {
    return permisoSegunAlmacen(await this.grupo(nombre), espacio, usuario);
  }
  async borrarAlmacenGrupo(nombre, espacio) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    if (!g || e === '' || !g.almacenes[e]) return false;
    await this.grupos.updateOne({ nombre: g.nombre }, { $unset: { [`almacenes.${e}`]: '' } });
    const due = { usuario: g.nombre, espacio: e };
    await this.docs.deleteMany(due);
    await this.tokens.deleteMany(due);
    return true;
  }
  async cambiarCuotaGrupo(nombre, cuota) {
    await this.grupos.updateOne({ nombre: trocear(nombre).cuenta }, { $set: { cuota: cuota == null ? null : Number(cuota) } });
  }
  /** Cuota propia de un almacén de grupo; null = la del grupo (o la del servidor). */
  async cambiarCuotaAlmacenGrupo(nombre, espacio, cuota) {
    const n = trocear(nombre).cuenta;
    const e = String(espacio || '').toLowerCase();
    const grupo = await this.grupo(n);
    if (!grupo || !(grupo.almacenes || {})[e]) return false;
    const almacenes = { ...grupo.almacenes };
    const suyo = { ...(almacenes[e] || {}) };
    if (cuota == null) delete suyo.cuota;
    else suyo.cuota = Number(cuota);
    almacenes[e] = suyo;
    await this.grupos.updateOne({ nombre: n }, { $set: { almacenes } });
    return true;
  }

  async borrarGrupo(nombre) {
    const n = trocear(nombre).cuenta;
    await this.docs.deleteMany({ $or: [{ usuario: n }, { usuario: new RegExp(`^${n}\\+`) }] });
    await this.tokens.deleteMany({ $or: [{ usuario: n }, { usuario: new RegExp(`^${n}\\+`) }] });
    await this.grupos.deleteOne({ nombre: n });
  }

  /** Renombra un grupo o una app: su nombre, sus documentos, tokens y registro. */
  async renombrarGrupo(viejo, nuevo) {
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    const g = await this.grupo(v);
    if (!g) return false;
    if (await this.grupo(n) || await this.usuario(n)) return false;
    await this.grupos.updateOne({ nombre: v }, { $set: { nombre: n } });
    await this.docs.updateMany({ usuario: v }, { $set: { usuario: n } });
    const reV = new RegExp(`^${escaparRegex(v)}(\\+|$)`);
    const toks = await this.tokens.find({ $or: [{ usuario: reV }, { 'extra.direccion': reV }] }).toArray();
    for (const t of toks) {
      const cambios = {};
      if (typeof t.usuario === 'string' && reV.test(t.usuario)) cambios.usuario = t.usuario.replace(reV, `${n}$1`);
      const extra = t.extra || [];
      if (extra.some((e) => e && typeof e.direccion === 'string' && reV.test(e.direccion))) {
        cambios.extra = extra.map((e) => (e && typeof e.direccion === 'string' && reV.test(e.direccion)
          ? { ...e, direccion: e.direccion.replace(reV, `${n}$1`) } : e));
      }
      if (Object.keys(cambios).length) await this.tokens.updateOne({ _id: t._id }, { $set: cambios });
    }
    const ops = await this.ops.find({ direccion: reV }).toArray();
    for (const o of ops) {
      await this.ops.updateOne({ _id: o._id }, { $set: { direccion: String(o.direccion).replace(reV, `${n}$1`) } });
    }
    return true;
  }

  /** Renombra un almacén extra (de grupo o app): cambia la clave y mueve sus documentos y tokens. */
  async renombrarEspacioGrupo(nombre, viejo, nuevo) {
    const g = await this.grupo(nombre);
    if (!g) return false;
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    if (!(g.almacenes || {})[v] || (g.almacenes || {})[n]) return false;
    const almacenes = {};
    for (const [k, val] of Object.entries(g.almacenes || {})) {
      if (k === v) almacenes[n] = val; else almacenes[k] = val;
    }
    await this.grupos.updateOne({ nombre: g.nombre },
      { $set: { almacenes, espacios: Object.keys(almacenes).filter((x) => x) } });
    await this.docs.updateMany({ usuario: g.nombre, espacio: v }, { $set: { espacio: n } });
    const dirV = `${g.nombre}+${v}`;
    const dirN = `${g.nombre}+${n}`;
    const toks = await this.tokens.find({ $or: [{ usuario: dirV }, { 'extra.direccion': dirV }] }).toArray();
    for (const t of toks) {
      const cambios = {};
      if (t.usuario === dirV) cambios.usuario = dirN;
      const extra = t.extra || [];
      if (extra.some((e) => e && e.direccion === dirV)) {
        cambios.extra = extra.map((e) => (e && e.direccion === dirV ? { ...e, direccion: dirN } : e));
      }
      if (Object.keys(cambios).length) await this.tokens.updateOne({ _id: t._id }, { $set: cambios });
    }
    await this.ops.updateMany({ direccion: dirV }, { $set: { direccion: dirN } });
    return true;
  }

  /** Renombra un almacén extra de una cuenta (usuario+viejo → usuario+nuevo). */
  async renombrarEspacioCuenta(usuario, viejo, nuevo) {
    const { cuenta } = trocear(usuario);
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    const u = await this.usuario(cuenta);
    const espacios = (u && u.espacios) || [];
    if (!espacios.includes(v) || espacios.includes(n)) return false;
    await this.usuarios.updateOne({ usuario: cuenta }, { $set: { espacios: espacios.map((e) => (e === v ? n : e)) } });
    await this.docs.updateMany({ usuario: cuenta, espacio: v }, { $set: { espacio: n } });
    const dirV = `${cuenta}+${v}`;
    const dirN = `${cuenta}+${n}`;
    const toks = await this.tokens.find({ $or: [{ usuario: dirV }, { 'extra.direccion': dirV }] }).toArray();
    for (const t of toks) {
      const cambios = {};
      if (t.usuario === dirV) cambios.usuario = dirN;
      const extra = t.extra || [];
      if (extra.some((e) => e && e.direccion === dirV)) {
        cambios.extra = extra.map((e) => (e && e.direccion === dirV ? { ...e, direccion: dirN } : e));
      }
      if (Object.keys(cambios).length) await this.tokens.updateOne({ _id: t._id }, { $set: cambios });
    }
    await this.ops.updateMany({ direccion: dirV }, { $set: { direccion: dirN } });
    return true;
  }

  /* --------------------------------------------------------------- passkeys */
  async guardarCredencial({ id, usuario, clavePublica, contador = 0, transportes = [], nombre = '', rpID = '' }) {
    await this.credenciales.updateOne(
      { id: String(id) },
      {
        $set: {
          id: String(id), usuario: trocear(usuario).cuenta, clavePublica,
          contador: Number(contador) || 0, transportes: transportes || [],
          nombre: String(nombre || 'Passkey').slice(0, 40), rpID: String(rpID || ''),
          creado: new Date().toISOString(),
        },
      },
      { upsert: true },
    );
  }
  async credencialesDe(usuario) {
    return this.credenciales.find({ usuario: trocear(usuario).cuenta }).sort({ creado: 1 }).toArray();
  }
  async credencialPorId(id) {
    return this.credenciales.findOne({ id: String(id) });
  }
  async actualizarContador(id, contador) {
    await this.credenciales.updateOne({ id: String(id) }, { $set: { contador: Number(contador) || 0 } });
  }
  async borrarCredencial(usuario, id) {
    const r = await this.credenciales.deleteOne({ id: String(id), usuario: trocear(usuario).cuenta });
    return r.deletedCount > 0;
  }

  /** Quita las conexiones anteriores de la misma app en el mismo almacén. */
  async revocarPorApp(direccion, app, scope) {
    const r = await this.tokens.deleteMany({
      usuario: String(direccion).toLowerCase(), app: String(app || 'app'), scope: String(scope || ''),
    });
    return r.deletedCount;
  }

  /* ----------------------------------------------------------------- tokens */
  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor, extra = [], scopePedido = '' }) {
    const usu = String(usuario).toLowerCase();
    const nombreApp = app || 'app';
    /* Cada autorización estrena token y el anterior SIGUE VALIENDO: si se renovaba en el mismo
       registro, al reconectar desde otro sitio (una pestaña, la app instalada) el permiso que
       tenía guardado el primero moría y todas sus lecturas daban 401 — el historial salía a
       cero aunque la sesión dijera «conectado». Los hermanos de la misma app se limpian solos
       cuando pasan 7 días. */
    /* El mismo navegador reconectando la misma app no debe dejar tres (ni treinta)
       conexiones: se reemplaza la anterior de ese cliente. Otro dispositivo tiene otro
       id de cliente, así que sus conexiones se conservan. */
    const quien = String(cliente || '').trim();
    if (quien) {
      await this.tokens.deleteMany({ usuario: usu, app: nombreApp, scope, cliente: quien });
    } else if (dispositivo) {
      await this.tokens.deleteMany({ usuario: usu, app: nombreApp, scope, dispositivo: String(dispositivo).trim() });
    }
    const hace7dias = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    await this.tokens.deleteMany({ usuario: usu, app: nombreApp, scope, creado: { $lt: hace7dias } });
    const id = idToken();
    await this.tokens.insertOne({
      id, huella: huellaToken(token), usuario: usu, scope, app: nombreApp,
      creado: new Date().toISOString(), caduca: caduca || null,
      /* el nombre del dispositivo que se pidió al autorizar y la etiqueta de la app:
         sin estos dos campos el panel no podía enseñar ni renombrar nada */
      etiqueta: etiqueta || '', dispositivo: String(dispositivo || '').trim(),
      cliente: String(cliente || '').trim(),
      aprobadoPor: String(aprobadoPor || '').trim(),
      /* accesos adicionales a almacenes compartidos pedidos en esta misma autorización */
      extra: Array.isArray(extra) ? extra : [],
      scopePedido: String(scopePedido || ''),
    });
    return id;
  }

  async token(valor) {
    // La huella es lo normal; `token: valor` solo por si queda algo de una versión anterior.
    const t = await this.tokens.findOne({ $or: [{ huella: huellaToken(valor) }, { token: valor }] });
    if (!t) return null;
    if (t.caduca && new Date(t.caduca) < new Date()) return null;
    return t;
  }

  async listarTokens(direccion) {
    const dir = String(direccion).toLowerCase();
    return this.tokens
      .find({ $or: [{ usuario: dir }, { 'extra.direccion': dir }] }, { projection: { _id: 0, huella: 0, token: 0 } })
      .sort({ creado: -1 })
      .toArray();
  }

  /** Revocar una conexión de un almacén de grupo (comprobando que es suya). */
  async revocarPorIdDeGrupo(grupo, id) {
    const n = String(grupo).toLowerCase();
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = await this.tokens.deleteOne({
      id: String(id),
      $or: [
        { usuario: n },
        { usuario: new RegExp(`^${esc}\\+`) },
        { 'extra.direccion': n },
        { 'extra.direccion': new RegExp(`^${esc}\\+`) },
      ],
    });
    return r.deletedCount > 0;
  }

  /** Para administración: revocar por id sin saber de quién es. */
  async revocarPorId(id) {
    const r = await this.tokens.deleteOne({ id: String(id) });
    return r.deletedCount > 0;
  }

  async revocarToken(direccion, valor) {
    /* El token puede estar en «cuenta» o en «cuenta+almacen»: valen los dos. */
    const base = String(direccion).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = await this.tokens.deleteOne({
      usuario: { $regex: `^${base}(\\+|$)` },
      $or: [{ id: String(valor) }, { huella: huellaToken(valor) }, { token: valor }],
    });
    return r.deletedCount > 0;
  }

  /** Todos los documentos de un almacén, para su copia de seguridad (en claro). */
  async todoDe(direccion) {
    const docs = await this.docs.find({ ...this.filtro(direccion), carpeta: false }).toArray();
    return docs.map((d) => ({
      path: d.path, tipo: d.tipo, etag: d.etag, fecha: d.fecha,
      contenido: this.cifrador.descifrar(Buffer.from(d.cuerpo.buffer ?? d.cuerpo)).toString('base64'),
    }));
  }

  /** Tamaño ocupado por cada categoría (la primera carpeta del path). */
  async uso(direccion) {
    const porCategoria = await this.docs.aggregate([
      { $match: { ...this.filtro(direccion), carpeta: false } },
      { $project: { categoria: { $arrayElemAt: [{ $split: ['$path', '/'] }, 0] }, tamano: 1 } },
      { $group: { _id: '$categoria', documentos: { $sum: 1 }, bytes: { $sum: '$tamano' } } },
      { $sort: { _id: 1 } },
    ]).toArray();
    const lista = porCategoria.map((c) => ({ categoria: c._id, documentos: c.documentos, bytes: c.bytes }));
    const { cuenta, espacio } = trocear(direccion);
    if (!espacio) {
      const r = await this.correos.aggregate([
        { $match: { usuario: cuenta } },
        { $group: { _id: null, documentos: { $sum: 1 }, bytes: { $sum: '$tamano' } } },
      ]).toArray();
      if (r[0] && r[0].documentos) lista.push({ categoria: 'buzon', documentos: r[0].documentos, bytes: r[0].bytes || 0 });
    }
    return lista;
  }
}

/** «/quemo/a.json» → «quemo/a.json»; con carpeta=true quita la barra final. */
export function normal(ruta, carpeta = false) {
  let p = String(ruta || '').replace(/^\/+/, '').replace(/\/+/g, '/');
  if (carpeta) p = p.replace(/\/+$/, '');
  else p = p.replace(/\/$/, '');
  return p;
}

const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ------------------------------------------------------------------- memoria */

/** Almacén en memoria, para los tests (misma interfaz que el de Mongo). */
export class AlmacenMemoria {
  constructor(cifrador = null) {
    this.cifrador = cifrador || crearCifrador(null);
    this.docs = new Map();
    this.usuarios = new Map();
    this.tokens = new Map();
    this.recuperaciones = new Map();
    this.credenciales = new Map();
    this.grupos = new Map();
    this.ops = [];
    this.correos = new Map();
    this.cfgCorreo = null;
  }

  static async preparar(cifrador = null) { return new AlmacenMemoria(cifrador); }

  filtro(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    return { usuario: cuenta, espacio };
  }

  clave(direccion, ruta) {
    const { cuenta, espacio } = trocear(direccion);
    return `${cuenta}\u0000${espacio}\u0000${normal(ruta)}`;
  }

  async leer(direccion, ruta) {
    const d = this.docs.get(this.clave(direccion, ruta));
    if (!d || d.carpeta) return null;
    return { cuerpo: this.cifrador.descifrar(d.cuerpo), tipo: d.tipo, etag: d.etag, fecha: d.fecha };
  }

  async escribir(direccion, ruta, cuerpo, tipo, { ifMatch, ifNoneMatch, cuotaMax } = {}) {
    const { cuenta, espacio } = trocear(direccion);
    const k = this.clave(direccion, ruta);
    const buffer = Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(cuerpo);
    const etag = etagDe(buffer);
    const actual = this.docs.get(k);
    if (ifNoneMatch === '*' && actual) return { conflicto: 'existe' };
    if (ifMatch && (!actual || actual.etag !== ifMatch)) return { conflicto: 'etag' };
    if (actual && actual.etag === etag) return { sinCambios: true, etag };
    if (cuotaMax != null) {
      const usado = await this.totalUsado(cuenta);
      const quedaria = usado - (actual ? actual.tamano : 0) + buffer.length;
      if (quedaria > cuotaMax) return { conflicto: 'cuota', usado, cuota: cuotaMax, quedaria };
    }
    this.docs.set(k, {
      usuario: cuenta, espacio, path: normal(ruta), carpeta: false, cuerpo: this.cifrador.cifrar(buffer),
      tipo: tipo || 'application/octet-stream', etag, tamano: buffer.length,
      fecha: new Date().toISOString(), cifrado: this.cifrador.activo,
    });
    return { etag, tamano: buffer.length };
  }

  async crearCarpeta(direccion, ruta) {
    const { cuenta, espacio } = trocear(direccion);
    const carpeta = String(ruta || '').replace(/^\/+|\/+$/g, '');
    if (!carpeta || /(^|\/)\.\.(\/|$)/.test(carpeta)) return 'ruta';
    const path = `${carpeta}/`;
    for (const d of this.docs.values()) {
      if (d.usuario !== cuenta || d.espacio !== espacio) continue;
      if (d.carpeta && d.path === path) return 'existe';
      if (!d.carpeta && d.path.startsWith(path)) return 'existe';
    }
    this.docs.set(this.clave(direccion, path), {
      usuario: cuenta, espacio, path, carpeta: true, cuerpo: this.cifrador.cifrar(Buffer.alloc(0)),
      tipo: 'application/octet-stream', etag: etagDe(Buffer.alloc(0)), tamano: 0,
      fecha: new Date().toISOString(), cifrado: this.cifrador.activo,
    });
    return 'creada';
  }

  async borrar(direccion, ruta, { ifMatch } = {}) {
    const k = this.clave(direccion, ruta);
    const actual = this.docs.get(k);
    if (!actual) return { falta: true };
    if (ifMatch && actual.etag !== ifMatch) return { conflicto: 'etag' };
    this.docs.delete(k);
    return { borrado: true };
  }

  async listar(direccion, ruta) {
    const { cuenta, espacio } = trocear(direccion);
    const carpeta = normal(ruta, true);
    const prefijo = carpeta ? `${carpeta}/` : '';
    const items = {};
    const carpetas = {};
    let alguno = false;
    for (const d of this.docs.values()) {
      if (d.usuario !== cuenta || d.espacio !== espacio || !d.path.startsWith(prefijo)) continue;
      if (d.carpeta) {
        const restoM = d.path.slice(prefijo.length).replace(/\/+$/, '');
        const [pM, ...mM] = restoM.split('/');
        if (pM && (mM.length || d.path.endsWith('/'))) { carpetas[pM] = ''; alguno = true; }
        continue;
      }
      alguno = true;
      const resto = d.path.slice(prefijo.length);
      const [primero, ...demas] = resto.split('/');
      if (demas.length) carpetas[primero] = '';
      else items[primero] = { ETag: d.etag, 'Content-Type': d.tipo, 'Content-Length': d.tamano };
    }
    return alguno ? { items, carpetas } : null;
  }

  async crearUsuario(u) {
    const conRol = { rol: 'usuario', activo: true, espacios: [], ...u };
    this.usuarios.set(String(conRol.usuario).toLowerCase(), conRol);
    return conRol;
  }
  async borrarCuenta(usuario) {
    const u = trocear(usuario).cuenta;
    this.usuarios.delete(u);
    for (const [k, c] of this.credenciales.entries()) {
      if (c.usuario === u) this.credenciales.delete(k);
    }
    for (const [k, r] of this.recuperaciones.entries()) {
      if (r.usuario === u) this.recuperaciones.delete(k);
    }
    for (const [k, c] of this.correos.entries()) {
      if (c.usuario === u) this.correos.delete(k);
    }
    return true;
  }
  async borrarUsuarioCompleto(usuario) {
    const u = trocear(usuario).cuenta;
    let documentos = 0;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario === u) { this.docs.delete(k); documentos += 1; }
    }
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario === u || String(t.usuario).startsWith(`${u}+`)) this.tokens.delete(k);
    }
    this.ops = this.ops.filter((o) => o.direccion !== u && !String(o.direccion).startsWith(`${u}+`));
    this.usuarios.delete(u);
    for (const [k, c] of this.credenciales.entries()) {
      if (c.usuario === u) this.credenciales.delete(k);
    }
    for (const [k, r] of this.recuperaciones.entries()) {
      if (r.usuario === u) this.recuperaciones.delete(k);
    }
    for (const [k, c] of this.correos.entries()) {
      if (c.usuario === u) this.correos.delete(k);
    }
    return { documentos };
  }
  async operacionesGlobales(limite = 100) {
    return this.ops.slice(-limite).reverse();
  }

  async cambiarCuotaAlmacenGrupo(nombre, espacio, cuota) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    const e = String(espacio || '').toLowerCase();
    if (!g || !(g.almacenes || {})[e]) return false;
    if (cuota == null) delete g.almacenes[e].cuota;
    else g.almacenes[e].cuota = Number(cuota);
    return true;
  }

  async cambiarCuota(direccion, cuota) {
    const u = this.usuarios.get(trocear(direccion).cuenta);
    if (!u) return false;
    if (cuota == null) delete u.cuota;
    else u.cuota = Number(cuota);
    return true;
  }
  async totalUsado(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    let total = 0;
    for (const d of this.docs.values()) {
      if (d.usuario !== cuenta || d.carpeta) continue;
      if (espacio && d.espacio !== espacio) continue;
      total += d.tamano;
    }
    if (!espacio) {
      for (const c of this.correos.values()) if (c.usuario === cuenta) total += c.tamano || 0;
    }
    return total;
  }

  /* --------------------------------------------------------------- buzón */
  async configCorreo() {
    return this.cfgCorreo ? { ...this.cfgCorreo } : null;
  }

  async guardarConfigCorreo(cfg) {
    this.cfgCorreo = { ...(cfg || {}) };
    delete this.cfgCorreo._id;
    return true;
  }

  async guardarCorreo(m) {
    for (const c of this.correos.values()) {
      if (c.usuario === m.usuario && c.clave === m.clave) return { duplicado: true };
    }
    const doc = {
      usuario: m.usuario, id: m.id, clave: m.clave, de: m.de || '', para: m.para || [],
      cc: m.cc || [], asunto: m.asunto || '', fecha: m.fecha, recibido: m.recibido,
      tamano: m.tamano || 0, leido: false,
      texto: this.cifrador.cifrar(Buffer.from(String(m.texto || ''), 'utf8')),
      html: m.html != null ? this.cifrador.cifrar(Buffer.from(String(m.html), 'utf8')) : null,
      adjuntos: (m.adjuntos || []).map((a) => ({
        nombre: a.nombre || 'adjunto', tipo: a.tipo || 'application/octet-stream',
        tamano: a.tamano || (a.datos ? a.datos.length : 0),
        datos: this.cifrador.cifrar(Buffer.isBuffer(a.datos) ? a.datos : Buffer.from(a.datos || '')),
      })),
    };
    this.correos.set(`${m.usuario}\u0000${m.id}`, doc);
    return { guardado: true, id: m.id };
  }

  async listarCorreos(usuario) {
    const u = trocear(usuario).cuenta;
    return [...this.correos.values()].filter((c) => c.usuario === u)
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.recibido).localeCompare(String(a.recibido)))
      .map((c) => ({
        id: c.id, de: c.de || '', para: c.para || [], asunto: c.asunto || '',
        fecha: c.fecha, recibido: c.recibido, tamano: c.tamano || 0,
        leido: Boolean(c.leido), adjuntos: (c.adjuntos || []).length,
      }));
  }

  async correoDe(usuario, id) {
    const c = this.correos.get(`${trocear(usuario).cuenta}\u0000${id}`);
    if (!c) return null;
    const textoDe = (x) => (x == null ? '' : this.cifrador.descifrar(Buffer.from(x)).toString('utf8'));
    return {
      id: c.id, de: c.de || '', para: c.para || [], cc: c.cc || [], asunto: c.asunto || '',
      fecha: c.fecha, recibido: c.recibido, tamano: c.tamano || 0, leido: Boolean(c.leido),
      texto: textoDe(c.texto), html: textoDe(c.html),
      adjuntos: (c.adjuntos || []).map((a) => ({
        nombre: a.nombre || 'adjunto', tipo: a.tipo || 'application/octet-stream', tamano: a.tamano || 0,
        datos: this.cifrador.descifrar(Buffer.from(a.datos)),
      })),
    };
  }

  async marcarCorreo(usuario, id, leido = true) {
    const c = this.correos.get(`${trocear(usuario).cuenta}\u0000${id}`);
    if (!c) return false;
    c.leido = Boolean(leido);
    return true;
  }

  async borrarCorreo(usuario, id) {
    return this.correos.delete(`${trocear(usuario).cuenta}\u0000${id}`);
  }

  async bytesCorreo(usuario) {
    const u = trocear(usuario).cuenta;
    let total = 0;
    for (const c of this.correos.values()) if (c.usuario === u) total += c.tamano || 0;
    return total;
  }
  async listarUsuarios() {
    return [...this.usuarios.values()].map(({ hash, sal, ...resto }) => resto);
  }
  async cambiarEstado(direccion, activo) {
    const u = this.usuarios.get(trocear(direccion).cuenta);
    if (!u) return false;
    u.activo = Boolean(activo);
    return true;
  }
  async espaciosDe(direccion) {
    const u = this.usuarios.get(trocear(direccion).cuenta);
    return u?.espacios || [];
  }
  async crearEspacio(direccion, espacio) {
    const u = this.usuarios.get(trocear(direccion).cuenta);
    if (!u) return false;
    u.espacios = [...new Set([...(u.espacios || []), String(espacio).toLowerCase()])];
    return true;
  }
  async borrarEspacio(direccion, espacio) {
    const { cuenta } = trocear(direccion);
    const esp = String(espacio).toLowerCase();
    let borrados = 0;
    for (const [k, d] of [...this.docs.entries()]) {
      if (d.usuario === cuenta && d.espacio === esp) { this.docs.delete(k); borrados += 1; }
    }
    for (const [k, t] of [...this.tokens.entries()]) {
      if (t.usuario === `${cuenta}+${esp}`) this.tokens.delete(k);
    }
    const u = this.usuarios.get(cuenta);
    if (u) u.espacios = (u.espacios || []).filter((x) => x !== esp);
    return borrados;
  }
  async listadoDe(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    return [...this.docs.values()]
      .filter((d) => d.usuario === cuenta && d.espacio === espacio && !d.carpeta)
      .map((d) => ({ path: d.path, tipo: d.tipo, tamano: d.tamano || 0, fecha: d.fecha, etag: d.etag }));
  }

  async borrarCarpeta(direccion, carpeta) {
    const { cuenta, espacio } = trocear(direccion);
    const prefijo = `${String(carpeta || '').replace(/^\/+|\/+$/g, '')}/`;
    if (prefijo === '/') return 0;
    let n = 0;
    for (const [k, d] of [...this.docs.entries()]) {
      if (d.usuario !== cuenta || d.espacio !== espacio) continue;
      if (String(d.path).startsWith(prefijo)) { this.docs.delete(k); n += 1; }
    }
    return n;
  }

  async resumenMetadatos(direccion) {
    const uso = await this.uso(direccion);
    const etiqueta = String(direccion).toLowerCase();
    const apps = [...this.tokens.values()]
      .filter((t) => t.usuario === etiqueta || (t.extra || []).some((e) => e.direccion === etiqueta))
      .map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '',
        scope: t.usuario === etiqueta ? (t.scopePedido || t.scope)
          : ((t.extra || []).find((e) => e.direccion === etiqueta) || {}).scope || t.scope,
        dispositivo: t.dispositivo || '', creado: t.creado,
        aprobadoPor: t.aprobadoPor || '',
      }));
    return {
      usuario: direccion,
      apps,
      categorias: uso,
      totalBytes: uso.reduce((s, c) => s + c.bytes, 0),
    };
  }
  async volcadoCrudo() {
    const lista = (m) => [...m.values()].map((x) => ({ ...x }));
    return {
      documentos: lista(this.docs), usuarios: lista(this.usuarios), tokens: lista(this.tokens),
      grupos: lista(this.grupos), credenciales: lista(this.credenciales),
      operaciones: this.ops.map((o) => ({ ...o })),
      correos: lista(this.correos),
      ajustes: this.cfgCorreo ? [{ _id: 'correo', ...this.cfgCorreo }] : [],
    };
  }

  async restaurarCrudo(datos = {}) {
    const aBuffer = (v) => {
      if (Buffer.isBuffer(v)) return v;
      if (v && typeof v === 'object' && v.buffer) return Buffer.from(v.buffer);
      return v;
    };
    this.docs.clear();
    for (const d of datos.documentos || []) {
      this.docs.set(this.clave(`${d.usuario}${d.espacio ? `+${d.espacio}` : ''}`, d.path), { ...d, cuerpo: aBuffer(d.cuerpo) });
    }
    this.usuarios.clear();
    for (const u of datos.usuarios || []) this.usuarios.set(String(u.usuario).toLowerCase(), { ...u });
    this.tokens.clear();
    for (const t of datos.tokens || []) this.tokens.set(t.id, { ...t });
    this.grupos.clear();
    for (const g of datos.grupos || []) this.grupos.set(g.nombre, { ...g });
    this.credenciales.clear();
    for (const c of datos.credenciales || []) this.credenciales.set(c.id, { ...c });
    this.ops = (datos.operaciones || []).map((o) => ({ ...o }));
    this.correos.clear();
    for (const c of datos.correos || []) {
      this.correos.set(`${c.usuario}\u0000${c.id}`, {
        ...c, texto: aBuffer(c.texto), html: c.html == null ? null : aBuffer(c.html),
        adjuntos: (c.adjuntos || []).map((a) => ({ ...a, datos: aBuffer(a.datos) })),
      });
    }
    const conf = (datos.ajustes || []).find((a) => a._id === 'correo');
    this.cfgCorreo = conf ? (() => { const { _id, ...resto } = conf; return resto; })() : null;
    return true;
  }

  async usuario(nombre) { return this.usuarios.get(trocear(nombre).cuenta) || null; }
  async guardarRecuperacion({ token, usuario, caduca }) {
    this.recuperaciones.set(huellaToken(token), {
      huella: huellaToken(token), usuario: String(usuario).toLowerCase(), caduca: new Date(caduca),
    });
  }
  async usuarioDeRecuperacion(token) {
    const doc = this.recuperaciones.get(huellaToken(token));
    if (!doc) return null;
    if (doc.caduca && new Date(doc.caduca) < new Date()) return null;
    return doc.usuario;
  }
  async borrarRecuperacion(token) {
    return this.recuperaciones.delete(huellaToken(token));
  }
  async cambiarClave(usuario, hash, sal) {
    const u = this.usuarios.get(trocear(usuario).cuenta);
    if (!u) return false;
    u.hash = hash; u.sal = sal;
    return true;
  }
  async guardarPista(usuario, pista) {
    const u = this.usuarios.get(trocear(usuario).cuenta);
    if (!u) return false;
    u.pista = String(pista || '').slice(0, 200);
    return true;
  }

  async renombrarToken(usuario, id, nombre) {
    const t = this.tokens.get(String(id));
    if (!t || t.usuario !== String(usuario).toLowerCase()) return false;
    t.dispositivo = String(nombre || '').trim().slice(0, 40);
    return true;
  }

  async guardarCredencial({ id, usuario, clavePublica, contador = 0, transportes = [], nombre = '', rpID = '' }) {
    this.credenciales.set(String(id), {
      id: String(id), usuario: trocear(usuario).cuenta, clavePublica,
      contador: Number(contador) || 0, transportes: transportes || [],
      nombre: String(nombre || 'Passkey').slice(0, 40), rpID: String(rpID || ''),
      creado: new Date().toISOString(),
    });
  }
  async credencialesDe(usuario) {
    return [...this.credenciales.values()].filter((c) => c.usuario === trocear(usuario).cuenta);
  }
  async credencialPorId(id) { return this.credenciales.get(String(id)) || null; }
  async actualizarContador(id, contador) {
    const c = this.credenciales.get(String(id));
    if (c) c.contador = Number(contador) || 0;
  }
  async borrarCredencial(usuario, id) {
    const c = this.credenciales.get(String(id));
    if (!c || c.usuario !== trocear(usuario).cuenta) return false;
    return this.credenciales.delete(String(id));
  }

  async revocarPorApp(direccion, app, scope) {
    const usu = String(direccion).toLowerCase();
    let fuera = 0;
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario === usu && t.app === String(app || 'app') && t.scope === String(scope || '')) {
        this.tokens.delete(k);
        fuera += 1;
      }
    }
    return fuera;
  }

  async crearGrupo({ nombre, creador, cuota = null, tipo = 'grupo' }) {
    const doc = {
      nombre: String(nombre).toLowerCase(), creador: String(creador).toLowerCase(),
      miembros: [String(creador).toLowerCase()],
      almacenes: { '': { creador: String(creador).toLowerCase(), escritura: [String(creador).toLowerCase()] } },
      cuota, tipo: tipo === 'app' ? 'app' : 'grupo', creado: new Date().toISOString(),
    };
    this.grupos.set(doc.nombre, doc);
    return normalizaGrupo(doc);
  }

  async crearApp({ nombre, creador }) {
    return this.crearGrupo({ nombre, creador, tipo: 'app' });
  }
  async grupo(nombre) {
    const bruto = this.grupos.get(trocear(nombre).cuenta);
    return bruto ? normalizaGrupo(bruto) : null;
  }
  async listarGrupos() {
    return [...this.grupos.values()].map(normalizaGrupo).filter((g) => g.tipo !== 'app');
  }
  async gruposDe(usuario) {
    const usu = String(usuario).toLowerCase();
    return [...this.grupos.values()].map(normalizaGrupo)
      .filter((g) => g.tipo !== 'app' && g.miembros.includes(usu));
  }
  async appsDe(usuario) {
    const usu = String(usuario).toLowerCase();
    return [...this.grupos.values()].map(normalizaGrupo)
      .filter((g) => g.tipo === 'app' && g.miembros.includes(usu))
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  }
  async app(nombre) {
    const g = await this.grupo(nombre);
    return g && g.tipo === 'app' ? g : null;
  }
  async gatewayDe(nombre) {
    const g = await this.grupo(nombre);
    return g && g.tipo === 'app' ? (g.gateway || null) : null;
  }
  async guardarGateway(nombre, gateway) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g || normalizaGrupo(g).tipo !== 'app') return false;
    g.gateway = gateway;
    return true;
  }
  async esMiembro(nombre, usuario) {
    const g = await this.grupo(nombre);
    return Boolean(g && g.miembros.includes(String(usuario).toLowerCase()));
  }
  async ponerMiembro(nombre, usuario, dentro = true) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const usu = String(usuario).toLowerCase();
    if (usu === g.creador) return true;
    const lista = new Set(normalizaGrupo(g).miembros);
    if (dentro) lista.add(usu); else lista.delete(usu);
    g.miembros = [...lista];
    return true;
  }
  async crearAlmacenGrupo(nombre, espacio, creador) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const normal = normalizaGrupo(g);
    const e = String(espacio || '').toLowerCase();
    if (normal.almacenes[e]) return false;
    const quien = String(creador).toLowerCase();
    g.almacenes = { ...normal.almacenes, [e]: { creador: quien, escritura: [quien] } };
    g.miembros = normal.miembros;
    delete g.espacios;
    return true;
  }
  async darEscritura(nombre, espacio, usuario, si = true) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const normal = normalizaGrupo(g);
    const e = String(espacio || '').toLowerCase();
    if (!normal.almacenes[e]) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(normal.almacenes[e].escritura || []), usu])]
      : (normal.almacenes[e].escritura || []).filter((u) => u !== usu);
    g.almacenes = { ...normal.almacenes, [e]: { ...normal.almacenes[e], escritura: lista } };
    return true;
  }
  async darLectura(nombre, espacio, usuario, si = true) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const normal = normalizaGrupo(g);
    const e = String(espacio || '').toLowerCase();
    if (!normal.almacenes[e]) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(normal.almacenes[e].lectura || []), usu])]
      : (normal.almacenes[e].lectura || []).filter((u) => u !== usu);
    g.almacenes = { ...normal.almacenes, [e]: { ...normal.almacenes[e], lectura: lista } };
    return true;
  }
    async puedeCrearAlmacen(nombre, usuario) {
    return puedeCrearEnGrupo(normalizaGrupo(this.grupos.get(trocear(nombre).cuenta)), usuario);
  }
  async darCrearAlmacen(nombre, usuario, si = true) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const normal = normalizaGrupo(g);
    const usu = String(usuario || '').toLowerCase();
    if (usu === normal.creador || !normal.miembros.includes(usu)) return false;
    const actual = normal.crear === undefined ? [...normal.miembros] : [...(normal.crear || [])];
    const lista = si ? [...new Set([...actual, usu])] : actual.filter((u) => u !== usu);
    g.crear = lista;
    return true;
  }

  async setApertura(nombre, espacio, abierto) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    const e = String(espacio || '').toLowerCase();
    const val = ['lectura', 'escritura'].includes(abierto) ? abierto : 'nadie';
    const normal = g ? normalizaGrupo(g) : null;
    if (!normal || !normal.almacenes[e]) return false;
    g.almacenes = { ...normal.almacenes, [e]: { ...normal.almacenes[e], abierto: val } };
    g.espacios = Object.keys(g.almacenes).filter((x) => x);
    return true;
  }
  async anotar({ direccion, quien, app, accion, ruta, bytes = 0, dispositivo = '', conexion = '' }) {
    const doc = {
      fecha: new Date().toISOString(), direccion: String(direccion || '').toLowerCase(),
      quien: String(quien || '').toLowerCase(), app: String(app || '').slice(0, 80),
      accion: String(accion || '').slice(0, 20), ruta: String(ruta || '').slice(0, 400),
      bytes: Number(bytes) || 0,
      dispositivo: String(dispositivo || '').slice(0, 80),
      conexion: String(conexion || '').slice(0, 60),
    };
    this.ops.push(doc);
    const deEsta = this.ops.filter((o) => o.direccion === doc.direccion);
    if (deEsta.length > 300) {
      const sobran = new Set(deEsta.slice(0, deEsta.length - 300));
      this.ops = this.ops.filter((o) => !sobran.has(o));
    }
    return doc;
  }
  async podarOperaciones(direccion, tope = 300) {
    const deEsta = this.ops.filter((o) => o.direccion === String(direccion || '').toLowerCase());
    if (deEsta.length > tope) {
      const sobran = new Set(deEsta.slice(0, deEsta.length - tope));
      this.ops = this.ops.filter((o) => !sobran.has(o));
    }
  }
  async operacionesDe(direccion, limite = 100) {
    return this.ops.filter((o) => o.direccion === String(direccion || '').toLowerCase())
      .slice(-limite).reverse();
  }
  async usuariosDeAlmacen(nombre, espacio, miembros) {
    const dir = String(espacio ? `${nombre}+${espacio}` : nombre).toLowerCase();
    const tokens = await this.listarTokens(dir);
    const deApps = [...new Set(tokens.map((t) => t.aprobadoPor).filter(Boolean))];
    return { todos: deApps, ajenos: deApps.filter((u) => !miembros.includes(u)) };
  }
  async borrarOperaciones(direccion) {
    const d = String(direccion || '').toLowerCase();
    this.ops = this.ops.filter((o) => o.direccion !== d);
  }
  async permisoEnAlmacen(nombre, espacio, usuario) {
    return permisoSegunAlmacen(await this.grupo(nombre), espacio, usuario);
  }
  async borrarAlmacenGrupo(nombre, espacio) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    const e = String(espacio || '').toLowerCase();
    if (!g || e === '') return false;
    const normal = normalizaGrupo(g);
    if (!normal.almacenes[e]) return false;
    const { [e]: fuera, ...resto } = normal.almacenes;
    g.almacenes = resto;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario === normal.nombre && (d.espacio || '') === e) this.docs.delete(k);
    }
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario === normal.nombre && (t.espacio || '') === e) this.tokens.delete(k);
    }
    return true;
  }
  async cambiarCuotaGrupo(nombre, cuota) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (g) g.cuota = cuota == null ? null : Number(cuota);
  }
  async borrarGrupo(nombre) {
    const n = trocear(nombre).cuenta;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario === n || d.usuario.startsWith(`${n}+`)) this.docs.delete(k);
    }
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario === n || t.usuario.startsWith(`${n}+`)) this.tokens.delete(k);
    }
    this.grupos.delete(n);
  }

  async renombrarGrupo(viejo, nuevo) {
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    const g = this.grupos.get(v);
    if (!g) return false;
    if (this.grupos.has(n) || this.usuarios.has(n)) return false;
    this.grupos.delete(v);
    g.nombre = n;
    this.grupos.set(n, g);
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario !== v) continue;
      d.usuario = n;
      const parts = k.split('\u0000');
      this.docs.delete(k);
      this.docs.set(`${n}\u0000${parts[1] ?? ''}\u0000${parts[2] ?? ''}`, d);
    }
    const reV = new RegExp(`^${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\+|$)`);
    for (const t of this.tokens.values()) {
      if (typeof t.usuario === 'string' && reV.test(t.usuario)) t.usuario = t.usuario.replace(reV, `${n}$1`);
      if ((t.extra || []).some((e) => e && typeof e.direccion === 'string' && reV.test(e.direccion))) {
        t.extra = t.extra.map((e) => (e && typeof e.direccion === 'string' && reV.test(e.direccion)
          ? { ...e, direccion: e.direccion.replace(reV, `${n}$1`) } : e));
      }
    }
    for (const o of this.ops) {
      if (o && typeof o.direccion === 'string' && reV.test(o.direccion)) {
        o.direccion = o.direccion.replace(reV, `${n}$1`);
      }
    }
    return true;
  }

  async renombrarEspacioGrupo(nombre, viejo, nuevo) {
    const g = this.grupos.get(trocear(nombre).cuenta);
    if (!g) return false;
    const normal = normalizaGrupo(g);
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    if (!normal.almacenes[v] || normal.almacenes[n]) return false;
    const almacenes = {};
    for (const [k, val] of Object.entries(normal.almacenes)) {
      if (k === v) almacenes[n] = val; else almacenes[k] = val;
    }
    g.almacenes = almacenes;
    g.espacios = Object.keys(almacenes).filter((x) => x);
    const dirV = `${g.nombre}+${v}`;
    const dirN = `${g.nombre}+${n}`;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario !== g.nombre || d.espacio !== v) continue;
      d.espacio = n;
      this.docs.delete(k);
      const parts = k.split('\u0000');
      this.docs.set(`${g.nombre}\u0000${n}\u0000${parts[2] ?? ''}`, d);
    }
    for (const t of this.tokens.values()) {
      if (t.usuario === dirV) t.usuario = dirN;
      if ((t.extra || []).some((e) => e && e.direccion === dirV)) {
        t.extra = t.extra.map((e) => (e && e.direccion === dirV ? { ...e, direccion: dirN } : e));
      }
    }
    for (const o of this.ops) if (o && o.direccion === dirV) o.direccion = dirN;
    return true;
  }

  async renombrarEspacioCuenta(usuario, viejo, nuevo) {
    const { cuenta } = trocear(usuario);
    const v = String(viejo || '').toLowerCase();
    const n = String(nuevo || '').toLowerCase();
    if (!v || !n || v === n) return false;
    const u = this.usuarios.get(cuenta);
    const espacios = (u && u.espacios) || [];
    if (!u || !espacios.includes(v) || espacios.includes(n)) return false;
    u.espacios = espacios.map((e) => (e === v ? n : e));
    const dirV = `${cuenta}+${v}`;
    const dirN = `${cuenta}+${n}`;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario !== cuenta || d.espacio !== v) continue;
      d.espacio = n;
      this.docs.delete(k);
      const parts = k.split('\u0000');
      this.docs.set(`${cuenta}\u0000${n}\u0000${parts[2] ?? ''}`, d);
    }
    for (const t of this.tokens.values()) {
      if (t.usuario === dirV) t.usuario = dirN;
      if ((t.extra || []).some((e) => e && e.direccion === dirV)) {
        t.extra = t.extra.map((e) => (e && e.direccion === dirV ? { ...e, direccion: dirN } : e));
      }
    }
    for (const o of this.ops) if (o && o.direccion === dirV) o.direccion = dirN;
    return true;
  }

  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor, extra = [], scopePedido = '' }) {
    /* El mismo navegador reconectando la misma app reemplaza su conexión anterior. */
    const quien = String(cliente || '').trim();
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario !== String(usuario).toLowerCase() || t.app !== (app || 'app') || t.scope !== scope) continue;
      if (quien ? t.cliente === quien : (dispositivo && t.dispositivo === dispositivo)) this.tokens.delete(k);
    }
    const id = idToken();
    this.tokens.set(id, {
      id, huella: huellaToken(token), usuario: String(usuario).toLowerCase(), scope, app: app || 'app',
      etiqueta: etiqueta || '', dispositivo: dispositivo || '', cliente: String(cliente || '').trim(),
      /* quién entró en la pantalla de permisos y dijo que sí: en un almacén abierto es
         la única forma de saber qué persona hay detrás de cada app */
      aprobadoPor: String(aprobadoPor || '').trim(),
      extra: Array.isArray(extra) ? extra : [],
      scopePedido: String(scopePedido || ''),
      creado: new Date().toISOString(), caduca: caduca || null,
    });
    return id;
  }
  async token(valor) {
    const h = huellaToken(valor);
    for (const t of this.tokens.values()) {
      if (t.huella === h || t.token === valor) return t;
    }
    return null;
  }
  async listarTokens(direccion) {
    const etiqueta = String(direccion).toLowerCase();
    return [...this.tokens.values()]
      .filter((t) => t.usuario === etiqueta || (t.extra || []).some((e) => e.direccion === etiqueta))
      .map(({ huella, token, ...resto }) => resto);
  }
  async revocarPorIdDeGrupo(grupo, id) {
    const n = String(grupo).toLowerCase();
    for (const [k, t] of this.tokens.entries()) {
      if (t.id !== String(id)) continue;
      if (t.usuario === n || String(t.usuario).startsWith(`${n}+`)) return this.tokens.delete(k);
      if ((t.extra || []).some((e) => e.direccion === n || String(e.direccion).startsWith(`${n}+`))) {
        return this.tokens.delete(k);
      }
    }
    return false;
  }

  async revocarPorId(id) {
    for (const [k, t] of this.tokens.entries()) {
      if (t.id === String(id)) return this.tokens.delete(k);
    }
    return false;
  }

  async revocarToken(direccion, valor) {
    const etiqueta = String(direccion).toLowerCase();
    const h = huellaToken(valor);
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario !== etiqueta && !String(t.usuario).startsWith(`${etiqueta}+`)) continue;
      if (t.id === String(valor) || t.huella === h || t.token === valor) return this.tokens.delete(k);
    }
    return false;
  }
  async todoDe(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    return [...this.docs.values()]
      .filter((d) => d.usuario === cuenta && d.espacio === espacio && !d.carpeta)
      .map((d) => ({
        path: d.path, tipo: d.tipo, etag: d.etag, fecha: d.fecha,
        contenido: this.cifrador.descifrar(d.cuerpo).toString('base64'),
      }));
  }

  async uso(direccion) {
    const { cuenta, espacio } = trocear(direccion);
    const mapa = new Map();
    for (const d of this.docs.values()) {
      if (d.usuario !== cuenta || d.espacio !== espacio || d.carpeta) continue;
      const cat = d.path.split('/')[0];
      const v = mapa.get(cat) || { categoria: cat, documentos: 0, bytes: 0 };
      v.documentos += 1;
      v.bytes += d.tamano;
      mapa.set(cat, v);
    }
    const lista = [...mapa.values()];
    if (!espacio) {
      const delBuzon = [...this.correos.values()].filter((c) => c.usuario === cuenta);
      if (delBuzon.length) {
        lista.push({ categoria: 'buzon', documentos: delBuzon.length,
          bytes: delBuzon.reduce((t, c) => t + (c.tamano || 0), 0) });
      }
    }
    return lista;
  }
}
