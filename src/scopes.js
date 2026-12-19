/** Permisos al estilo remoteStorage: «quemo:rw» = categoría quemo, lectura y escritura. */

/** Convierte un scope en {categoria, lectura, escritura, comodin, destino}.
 *
 * Además del scope estándar «quemo:rw» se admite, en la cuenta propia, «@destino/quemo:rw»:
 * el mismo módulo pero en otro almacén (un grupo o un almacén con nombre de un grupo).
 * El destino es la dirección sin dominio: «dracspadel» o «dracspadel+casa». */
export function analizarScope(scope) {
  const limpio = String(scope || '').trim();
  const m = /^(?:@([a-z0-9][a-z0-9._+-]*)\/)?([a-zA-Z0-9._-]+|\*):(r|rw|w)?$/.exec(limpio);
  if (!m) return null;
  const modo = m[3] || 'r';
  return {
    categoria: m[2],
    lectura: modo === 'r' || modo === 'rw',
    escritura: modo === 'rw' || modo === 'w',
    comodin: m[2] === '*',
    destino: (m[1] || '').toLowerCase(),
  };
}

/** Lista de scopes de una petición OAuth. */
export const analizarScopes = (texto) =>
  String(texto || '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(analizarScope)
    .filter(Boolean);

/** Comprueba si unos scopes concedidos permiten leer/escribir un path concreto. */
export function permite(scopes, ruta, { escribir = false } = {}) {
  /* El protocolo remoteStorage dice que el scope de un módulo vale para su carpeta privada
     y también para la pública: «quemo:rw» da acceso a /quemo/… y a /public/quemo/… .
     En public/… también vale el scope «public», que cubre toda la carpeta pública. */
  const partes = String(ruta || '').replace(/^\/+/, '').split('/');
  if (!partes[0]) return false;
  const categorias = partes[0] === 'public'
    ? ['public', ...(partes[1] ? [partes[1]] : [])]
    : [partes[0]];
  for (const s of scopes) {
    if (s.comodin || categorias.includes(s.categoria)) {
      if (escribir ? s.escritura : s.lectura) return true;
    }
  }
  return false;
}

/** Texto legible para la pantalla de permiso. */
export function describirScope(scope) {
  const s = typeof scope === 'string' ? analizarScope(scope) : scope;
  if (!s) return String(scope);
  const permiso = s.lectura && s.escritura ? 'leer y escribir' : s.escritura ? 'escribir' : 'leer';
  return `${s.destino ? `en ${s.destino}: ` : ''}${s.categoria} (${permiso})`;
}
