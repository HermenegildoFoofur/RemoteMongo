import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/store.js';
let s = readFileSync(p, 'utf8');

/* Mongo */
const vm = `  async cambiarClave(usuario, hash, sal) {
    const r = await this.usuarios.updateOne(
      { usuario: trocear(usuario).cuenta },
      { $set: { hash, sal } },
    );
    return r.matchedCount > 0;
  }`;
if (!s.includes(vm)) throw new Error('no encuentro cambiarClave (mongo)');
s = s.replace(vm, vm + `
  /** Correo de recuperación (opcional). Vacío = quitarlo. */
  async guardarCorreo(usuario, correo) {
    const r = await this.usuarios.updateOne(
      { usuario: trocear(usuario).cuenta },
      { $set: { correo: String(correo || '').trim() } },
    );
    return r.matchedCount > 0;
  }`, 1);

/* Memoria */
const vme = `  async cambiarClave(usuario, hash, sal) {
    const u = this.usuarios.get(trocear(usuario).cuenta);
    if (!u) return false;
    u.hash = hash; u.sal = sal;
    return true;
  }`;
if (!s.includes(vme)) throw new Error('no encuentro cambiarClave (memoria)');
s = s.replace(vme, vme + `
  async guardarCorreo(usuario, correo) {
    const u = this.usuarios.get(trocear(usuario).cuenta);
    if (!u) return false;
    u.correo = String(correo || '').trim();
    return true;
  }`, 1);

writeFileSync(p, s);
console.log('store: guardarCorreo (mongo y memoria)');
