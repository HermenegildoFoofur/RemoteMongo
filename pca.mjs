import { readFileSync, writeFileSync } from 'node:fs';
import { crearSesion } from './src/sesiones.js';

const cfg = JSON.parse(readFileSync('state/instalacion.json', 'utf8'));
const galleta = 'rm_sesion=' + crearSesion(cfg.secreto || '', 'adela', 'admin');
const html = await (await fetch('http://127.0.0.1:8790/admin', { headers: { cookie: galleta } })).text();
const i = html.indexOf('<div id="app">');
const j = html.lastIndexOf('</div>');
const trozo = html.slice(i + '<div id="app">'.length, j);
writeFileSync('/tmp/plantilla_admin.html', trozo);
console.log('plantilla:', trozo.length, 'caracteres');

/* Compilarla como lo haría el navegador: si falla, la página se queda en blanco. */
const Vue = (await import('./web/vue.global.prod.js')).default ?? globalThis.Vue;
try {
  globalThis.document = { createElement: () => ({ style: {} }) };
  const { compile } = await import('./web/vue.global.prod.js');
  console.log('compilador disponible:', typeof compile);
} catch (e) {
  console.log('sin compilador en node:', e.message);
}
