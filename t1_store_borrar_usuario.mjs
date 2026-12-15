import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/store.js';
let s = readFileSync(p, 'utf8');

const mongoViejo = `  async borrarCuenta(usuario) {
    const u = trocear(usuario).cuenta;
    await Promise.all([
      this.usuarios.deleteOne({ usuario: u }),
      this.credenciales.deleteMany({ usuario: u }),
      this.recuperaciones.deleteMany({ usuario: u }),
    ]);
    return true;
  }`;
const memVieja = `  async borrarCuenta(usuario) {
    const u = trocear(usuario).cuenta;
    this.usuarios.delete(u);
    for (const [k, c] of this.credenciales.entries()) {
      if (c.usuario === u) this.credenciales.delete(k);
    }
    for (const [k, r] of this.recuperaciones.entries()) {
      if (r.usuario === u) this.recuperaciones.delete(k);
    }
    return true;
  }`;
if (!s.includes(mongoViejo) || !s.includes(memVieja)) throw new Error('no encuentro borrarCuenta');

const mongoNuevo = mongoViejo + `
  /** Borrar una cuenta entera desde administración: cuenta, documentos, tokens, passkeys y registro. */
  async borrarUsuarioCompleto(usuario) {
    const u = trocear(usuario).cuenta;
    const re = new RegExp(\`^\${u.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')}(\\\\+|$)\`);
    const docs = await this.docs.deleteMany({ usuario: u });
    await this.tokens.deleteMany({ usuario: { $regex: re } });
    await this.ops.deleteMany({ direccion: { $regex: re } });
    await this.credenciales.deleteMany({ usuario: u });
    await this.recuperaciones.deleteMany({ usuario: u });
    await this.usuarios.deleteOne({ usuario: u });
    return { documentos: docs.deletedCount };
  }
  /** Últimas operaciones de todos los almacenes (solo para administración). */
  async operacionesGlobales(limite = 100) {
    return this.ops.find({}, { projection: { _id: 0 } }).sort({ fecha: -1 }).limit(limite).toArray();
  }`;

const memNueva = memVieja + `
  async borrarUsuarioCompleto(usuario) {
    const u = trocear(usuario).cuenta;
    let documentos = 0;
    for (const [k, d] of this.docs.entries()) {
      if (d.usuario === u) { this.docs.delete(k); documentos += 1; }
    }
    for (const [k, t] of this.tokens.entries()) {
      if (t.usuario === u || String(t.usuario).startsWith(\`\${u}+\`)) this.tokens.delete(k);
    }
    this.ops = this.ops.filter((o) => o.direccion !== u && !String(o.direccion).startsWith(\`\${u}+\`));
    this.usuarios.delete(u);
    for (const [k, c] of this.credenciales.entries()) {
      if (c.usuario === u) this.credenciales.delete(k);
    }
    for (const [k, r] of this.recuperaciones.entries()) {
      if (r.usuario === u) this.recuperaciones.delete(k);
    }
    return { documentos };
  }
  async operacionesGlobales(limite = 100) {
    return this.ops.slice(-limite).reverse();
  }`;

s = s.replace(mongoViejo, mongoNuevo, 1).replace(memVieja, memNueva, 1);
writeFileSync(p, s);
console.log('store: borrarUsuarioCompleto + operacionesGlobales');
