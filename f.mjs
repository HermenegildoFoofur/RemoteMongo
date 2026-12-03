/** Devuelve a AlmacenMemoria los métodos de recuperación que se perdieron al limpiar. */
import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/store.js';
let s = readFileSync(p, 'utf8');

const marca = '  async guardarToken({ token, usuario, scope, app, caduca }) {\n    const id = idToken();';
const donde = s.lastIndexOf(marca);
if (donde < 0) throw new Error('sin guardarToken en memoria');
if (s.includes('this.recuperaciones.set(huellaToken(token)')) {
  console.log('ya estaban');
} else {
  const bloque = `  async guardarRecuperacion({ token, usuario, caduca }) {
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

`;
  s = s.slice(0, donde) + bloque + s.slice(donde);
  writeFileSync(p, s);
  console.log('memoria restaurada');
}
