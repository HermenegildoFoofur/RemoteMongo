/** Gateway por app: documento OpenAPI (con extensión propia) y resolución de destinos.
 *
 *  El documento que se guarda en la app es un OpenAPI 3 reducido:
 *
 *    {
 *      "openapi": "3.0.3",
 *      "info": { "title": "...", "version": "1.0.0" },
 *      "servers": [{ "url": "https://destino" }],
 *      "x-env": { "TOKEN": "..." },
 *      "paths": {
 *        "/ruta-publica": {
 *          "get": {
 *            "x-upstream-url": "https://destino/api?clave={{TOKEN}}",
 *            "x-headers": { "Authorization": "Bearer {{TOKEN}}" },
 *            "x-timeout-ms": 15000
 *          }
 *        }
 *      }
 *    }
 *
 *  En cualquier texto de la configuración se pueden poner variables de `x-env` como
 *  `{{NOMBRE}}` o `${NOMBRE}`. La ruta pública es `/app/<app>/<ruta-publica>`.
 */

export const METODOS = ['get', 'post', 'put', 'patch', 'delete'];

export class ErrorGateway extends Error {
  constructor(mensaje, status = 500) {
    super(mensaje);
    this.status = status;
  }
}

export function gatewayVacio(titulo = '') {
  return {
    openapi: '3.0.3',
    info: { title: titulo ? `Gateway de ${titulo}` : 'Gateway', version: '1.0.0' },
    servers: [],
    paths: {},
    'x-env': {},
  };
}

/** Limpia y valida el documento OpenAPI que llega del formulario o de la base de datos. */
export function normalizarGateway(doc, { titulo = '' } = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new ErrorGateway('El OpenAPI tiene que ser un objeto JSON.', 400);
  }
  const base = gatewayVacio(titulo);
  const g = { ...base, ...doc };
  g.openapi = String(g.openapi || '3.0.3');
  g.info = g.info && typeof g.info === 'object' && !Array.isArray(g.info) ? g.info : base.info;
  g.servers = Array.isArray(g.servers)
    ? g.servers.filter((s) => s && typeof s === 'object' && typeof s.url === 'string')
    : [];
  const paths = {};
  for (const [ruta, item] of Object.entries(doc.paths || {})) {
    const bruta = String(ruta || '');
    const r = `/${bruta.replace(/^\/+|\/+$/g, '')}`;
    if (r === '/' || /\s|\.\./.test(r)) throw new ErrorGateway(`Ruta no válida: ${bruta}`, 400);
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ErrorGateway(`El path ${bruta} no es un objeto válido.`, 400);
    }
    const ops = {};
    for (const [clave, op] of Object.entries(item)) {
      const metodo = String(clave).toLowerCase();
      if (METODOS.includes(metodo)) {
        if (!op || typeof op !== 'object' || Array.isArray(op)) {
          throw new ErrorGateway(`Operación no válida en ${r} ${metodo}.`, 400);
        }
        const copia = { ...op };
        if (copia['x-upstream-url'] != null) copia['x-upstream-url'] = String(copia['x-upstream-url']);
        if (copia['x-headers'] != null && (typeof copia['x-headers'] !== 'object' || Array.isArray(copia['x-headers']))) {
          throw new ErrorGateway(`x-headers no válido en ${r} ${metodo}.`, 400);
        }
        copia['x-acceso'] = ['usuarios', 'autenticados'].includes(copia['x-acceso']) ? copia['x-acceso'] : 'todos';
        if (copia['x-usuarios'] != null) {
          if (!Array.isArray(copia['x-usuarios'])) {
            throw new ErrorGateway(`x-usuarios tiene que ser una lista en ${r} ${metodo}.`, 400);
          }
          copia['x-usuarios'] = [...new Set(copia['x-usuarios'].map((u) => String(u).trim().toLowerCase()).filter(Boolean))];
        } else if (copia['x-acceso'] === 'usuarios') {
          copia['x-usuarios'] = [];
        }
        ops[metodo] = copia;
      }
    }
    if (Object.keys(ops).length) paths[r] = ops;
  }
  g.paths = paths;
  const vars = {};
  const entrada = doc['x-env'];
  if (entrada != null && (typeof entrada !== 'object' || Array.isArray(entrada))) {
    throw new ErrorGateway('x-env tiene que ser un objeto de variables.', 400);
  }
  for (const [k, v] of Object.entries(entrada || {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new ErrorGateway(`Nombre de variable no válido: ${k}`, 400);
    vars[k] = String(v ?? '');
  }
  g['x-env'] = vars;
  return g;
}

export function operacionDe(gateway, ruta, metodo) {
  const item = gateway && gateway.paths && gateway.paths[ruta];
  if (!item) return null;
  const op = item[String(metodo || '').toLowerCase()];
  return op && typeof op === 'object' ? op : null;
}

export function metodosDe(gateway, ruta) {
  const item = gateway && gateway.paths && gateway.paths[ruta];
  return item ? Object.keys(item).filter((m) => METODOS.includes(m)) : [];
}

export function listaDeEndpoints(gateway) {
  const lista = [];
  for (const [ruta, item] of Object.entries((gateway && gateway.paths) || {})) {
    const metodos = Object.keys(item || {}).filter((m) => METODOS.includes(m));
    if (metodos.length) lista.push({ ruta, metodos });
  }
  return lista;
}

/** Sustituye {{NOMBRE}} y ${NOMBRE} en toda la configuración; falla si falta alguna variable. */
export function sustituirVariables(valor, vars) {
  const faltan = [];
  const cambio = (texto) => String(texto).replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}|\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, a, b) => {
    const nombre = a || b;
    if (!Object.prototype.hasOwnProperty.call(vars, nombre)) { faltan.push(nombre); return m; }
    return String(vars[nombre]);
  });
  const recorrer = (x) => {
    if (typeof x === 'string') return cambio(x);
    if (Array.isArray(x)) return x.map(recorrer);
    if (x && typeof x === 'object') {
      const o = {};
      for (const [k, v] of Object.entries(x)) o[k] = recorrer(v);
      return o;
    }
    return x;
  };
  const salida = recorrer(valor);
  if (faltan.length) {
    throw new ErrorGateway(`Falta la variable de entorno: ${[...new Set(faltan)].join(', ')}`, 500);
  }
  return salida;
}

export function urlDestino(gateway, ruta, op, queryString, vars) {
  let crudo = op['x-upstream-url'] || op['x-upstream'] || '';
  if (!crudo) {
    const base = gateway.servers && gateway.servers[0] && gateway.servers[0].url;
    if (!base) throw new ErrorGateway('El endpoint no tiene URL destino (x-upstream-url) ni servers[0].url.', 500);
    crudo = `${String(base).replace(/\/+$/, '')}${ruta}`;
  }
  let url;
  try {
    url = new URL(sustituirVariables(String(crudo), vars));
  } catch (e) {
    if (e instanceof ErrorGateway) throw e;
    throw new ErrorGateway('La URL destino del endpoint no es válida.', 500);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new ErrorGateway('La URL destino tiene que ser http o https.', 500);
  }
  if (queryString) {
    const q = new URLSearchParams(queryString);
    for (const [k, v] of q) url.searchParams.append(k, v);
  }
  return url;
}

export function cabecerasDestino(op, vars) {
  const configuradas = sustituirVariables(op['x-headers'] || op.headers || {}, vars) || {};
  const salida = {};
  for (const [k, v] of Object.entries(configuradas)) {
    const nombre = String(k || '').trim();
    if (!nombre || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(nombre)) {
      throw new ErrorGateway(`Cabecera no válida: ${k}`, 500);
    }
    salida[nombre] = String(v);
  }
  return salida;
}

/** ACL de un endpoint del gateway: abierto a todos o solo a las cuentas listadas. */
export function aclDe(op) {
  const modo = op && ['usuarios', 'autenticados'].includes(op['x-acceso']) ? op['x-acceso'] : 'todos';
  const usuarios = Array.isArray(op && op['x-usuarios'])
    ? op['x-usuarios'].map((u) => String(u).trim().toLowerCase()).filter(Boolean)
    : [];
  return { modo, usuarios };
}

export function permiteAcceso(op, usuario) {
  const { modo, usuarios } = aclDe(op);
  if (modo === 'todos') return true;
  if (modo === 'autenticados') return Boolean(usuario);
  return Boolean(usuario) && usuarios.includes(String(usuario).toLowerCase());
}
