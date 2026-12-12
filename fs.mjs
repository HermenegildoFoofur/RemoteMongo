import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/store.js';
let s = readFileSync(p, 'utf8');
const hecho = [];
const pon = (a, b, n) => { if (!s.includes(a)) throw new Error('no encuentro: ' + n); s = s.replace(a, b); hecho.push(n); };

/* 1) dar/quitar escritura sin rutas con campo vacío (el almacén por defecto es la clave '') */
pon(`  async darEscritura(nombre, espacio, usuario, si = true) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    const almacen = g && g.almacenes[e];
    if (!almacen) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(almacen.escritura || []), usu])]
      : (almacen.escritura || []).filter((u) => u !== usu);
    await this.grupos.updateOne({ nombre: g.nombre }, { $set: { [\`almacenes.\${e}.escritura\`]: lista } });
    return true;
  }`,
`  async darEscritura(nombre, espacio, usuario, si = true) {
    const g = await this.grupo(nombre);
    const e = String(espacio || '').toLowerCase();
    const almacen = g && g.almacenes && g.almacenes[e];
    if (!almacen) return false;
    const usu = String(usuario).toLowerCase();
    const lista = si ? [...new Set([...(almacen.escritura || []), usu])]
      : (almacen.escritura || []).filter((u) => u !== usu);
    /* Se reemplaza el mapa entero: con la clave '' no valen las rutas «almacenes..campo». */
    const almacenes = { ...g.almacenes, [e]: { ...almacen, escritura: lista } };
    await this.grupos.updateOne({ nombre: g.nombre }, { $set: { almacenes } });
    return true;
  }`, 'darEscritura');

/* 2) la cuota del almacén, igual */
pon(`    const almacen = g && g.almacenes[e];`,
`    const almacen = g && g.almacenes && g.almacenes[e];`, 'lectura defensiva cuota');

pon(`    const cambio = cuota == null
      ? { $unset: { [\`almacenes.\${e}.cuota\`]: '' } }
      : { $set: { [\`almacenes.\${e}.cuota\`]: Number(cuota) } };
    await this.grupos.updateOne({ nombre: n }, cambio);`,
`    const almacenes = { ...(grupo.almacenes || {}) };
    const suyo = { ...(almacenes[e] || {}) };
    if (cuota == null) delete suyo.cuota;
    else suyo.cuota = Number(cuota);
    almacenes[e] = suyo;
    await this.grupos.updateOne({ nombre: n }, { $set: { almacenes } });`, 'cuota sin ruta vacía');

/* 3) revocar un token de cualquiera de los almacenes de la cuenta */
pon(`  async revocarToken(direccion, valor) {
    const r = await this.tokens.deleteOne({
      usuario: String(direccion).toLowerCase(),
      $or: [{ id: String(valor) }, { huella: huellaToken(valor) }, { token: valor }],
    });
    return r.deletedCount > 0;
  }`,
`  async revocarToken(direccion, valor) {
    /* El token puede vivir en «cuenta» o en «cuenta+almacen»: valen los dos. */
    const base = String(direccion).toLowerCase().replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    const r = await this.tokens.deleteOne({
      usuario: { $regex: \`^\${base}(\\\\+|$)\` },
      $or: [{ id: String(valor) }, { huella: huellaToken(valor) }, { token: valor }],
    });
    return r.deletedCount > 0;
  }`, 'revocarToken por prefijo');

pon(`  async revocarToken(direccion, valor) {
    const etiqueta = String(direccion).toLowerCase();
    const h = huellaToken(valor);
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario !== etiqueta) continue;`,
`  async revocarToken(direccion, valor) {
    const etiqueta = String(direccion).toLowerCase();
    const h = huellaToken(valor);
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario !== etiqueta && !String(t.usuario).startsWith(\`\${etiqueta}+\`)) continue;`, 'memoria revocarToken');

writeFileSync(p, s);
console.log('store:', hecho.join(' · '));
