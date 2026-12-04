/** Fusión de documentos JSON de dos almacenes del mismo usuario. */

const esObjeto = (v) => v && typeof v === 'object' && !Array.isArray(v);
const claveDe = (v) => (esObjeto(v) ? String(v.id ?? v.nombre ?? v.etiqueta ?? JSON.stringify(v)) : JSON.stringify(v));

/** Une listas: si los elementos tienen id/nombre, se queda uno por clave. */
export function unirListas(destino = [], origen = []) {
  const salida = [...destino];
  const vistas = new Set(salida.map(claveDe));
  for (const item of origen) {
    const clave = claveDe(item);
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    salida.push(item);
  }
  return salida;
}

/** Mezcla profunda: lo del destino manda en los escalares, las listas se unen. */
export function fusionarJson(destino, origen) {
  if (Array.isArray(destino) && Array.isArray(origen)) return unirListas(destino, origen);
  if (esObjeto(destino) && esObjeto(origen)) {
    const salida = { ...destino };
    for (const [clave, valor] of Object.entries(origen)) {
      salida[clave] = clave in salida ? fusionarJson(salida[clave], valor) : valor;
    }
    return salida;
  }
  // Tipos distintos o valores sueltos: se queda lo que ya había en el destino.
  return destino === undefined ? origen : destino;
}

/** Devuelve el contenido fusionado, o null si alguno no es JSON. */
export function fusionarTexto(destinoTexto, origenTexto) {
  try {
    const destino = JSON.parse(destinoTexto);
    const origen = JSON.parse(origenTexto);
    return JSON.stringify(fusionarJson(destino, origen), null, 2);
  } catch {
    return null;
  }
}
