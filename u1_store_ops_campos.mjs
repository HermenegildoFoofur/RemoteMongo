import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/store.js';
let s = readFileSync(p, 'utf8');
let n = 0;

const viejaFirma = 'async anotar({ direccion, quien, app, accion, ruta, bytes = 0 }) {';
const nuevaFirma = 'async anotar({ direccion, quien, app, accion, ruta, bytes = 0, dispositivo = \'\', conexion = \'\' }) {';
if (!s.includes(viejaFirma)) throw new Error('no encuentro la firma de anotar');
s = s.split(viejaFirma).join(nuevaFirma); n += 1;

const viejoDoc = '      bytes: Number(bytes) || 0,\n    };';
const nuevoDoc = '      bytes: Number(bytes) || 0,\n      dispositivo: String(dispositivo || \'\').slice(0, 80),\n      conexion: String(conexion || \'\').slice(0, 60),\n    };';
const veces = s.split(viejoDoc).length - 1;
if (veces !== 2) throw new Error('esperaba 2 documentos de operación, hay ' + veces);
s = s.split(viejoDoc).join(nuevoDoc);

writeFileSync(p, s);
console.log('store: anotar con dispositivo y conexión (2 clases)');
