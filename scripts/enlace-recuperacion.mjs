/** Genera un enlace de recuperación de contraseña para una cuenta.
 *
 *  Uso:  node scripts/enlace-recuperacion.mjs <usuario> [minutos]
 *  Imprime la URL completa. El enlace sirve una sola vez y caduca.
 */
import { MongoClient } from 'mongodb';
import { randomBytes } from 'node:crypto';
import { leerInstalacion } from '../src/instalacion.js';
import { AlmacenMongo } from '../src/store.js';
import { crearCifrador } from '../src/cifrado.js';

const usuario = String(process.argv[2] || '').trim().toLowerCase();
const minutos = Number(process.argv[3] || 30);
if (!usuario) {
  console.error('Falta el usuario: node scripts/enlace-recuperacion.mjs herme [minutos]');
  process.exit(1);
}

const inst = leerInstalacion();
if (!inst.configurado) {
  console.error('El servidor no está instalado todavía.');
  process.exit(1);
}

const cliente = new MongoClient(inst.mongoUrl, { serverSelectionTimeoutMS: 5000 });
await cliente.connect();
const almacen = new AlmacenMongo(cliente.db(inst.mongoDb), crearCifrador(inst.claveCifrado));

if (!(await almacen.usuario(usuario))) {
  console.error(`No existe la cuenta «${usuario}». Cuentas:` +
    (await almacen.listarUsuarios()).map((u) => ' ' + u.usuario).join(''));
  await cliente.close();
  process.exit(1);
}

const token = randomBytes(32).toString('base64url');
await almacen.guardarRecuperacion({ token, usuario, caduca: new Date(Date.now() + minutos * 60_000) });
await cliente.close();

const base = `${inst.https ? 'https' : 'http'}://${inst.dominio}${inst.rutaBase || ''}`;
console.log(`${base}/recuperar?t=${token}`);
console.error(`(para ${usuario}, caduca en ${minutos} minutos, un solo uso)`);
