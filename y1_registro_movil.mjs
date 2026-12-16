import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/paginas.js';
let s = readFileSync(p, 'utf8');
const pasos = [];
const pon = (a, b, n) => { if (!s.includes(a)) throw new Error('no encuentro: ' + n); s = s.replace(a, b, 1); pasos.push(n); };

/* 1) fecha legible en hora de casa y conexión corta en la tabla */
pon(`  const filas = ops.length ? ops.map((o) => {
    const cuando = String(o.fecha || '').replace('T', ' ').slice(0, 19);`,
`  const cuandoDe = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '').replace('T', ' ').slice(0, 16);
    try {
      return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Madrid' }).format(d);
    } catch { return String(iso || '').replace('T', ' ').slice(0, 16); }
  };
  const filas = ops.length ? ops.map((o) => {
    const cuando = cuandoDe(o.fecha);`, 'fecha legible');

pon(`      ? \`<td class="py-1 pr-2 text-xs text-tenue">\${esc(o.dispositivo || '')}\${o.dispositivo ? \` · \${esc(o.conexion || '')}\` : esc(o.conexion || '')}</td>\``,
`      ? \`<td class="py-1 pr-2 text-xs text-tenue">\${esc(o.dispositivo || '')}\${o.dispositivo && o.conexion ? ' · ' : ''}\${esc(String(o.conexion || '').slice(0, 6))}</td>\``, 'conexión corta');

/* 2) tarjetas para el móvil, una por operación */
pon(`  }).join('') : \`<tr><td colspan="\${conAlmacen ? 7 : 6}" class="py-6 text-center text-sm text-tenue">
      \${hayFiltro ? 'Ninguna operación con esos filtros.' : 'Todavía no hay operaciones anotadas en este almacén.'}</td></tr>\`;
`,
`  }).join('') : \`<tr><td colspan="\${conAlmacen ? 7 : 6}" class="py-6 text-center text-sm text-tenue">
      \${hayFiltro ? 'Ninguna operación con esos filtros.' : 'Todavía no hay operaciones anotadas en este almacén.'}</td></tr>\`;

  /* En el móvil, una tarjeta por operación en vez de una tabla de seis columnas. */
  const tarjetas = ops.length ? ops.map((o) => {
    const cuando = cuandoDe(o.fecha);
    const quiEn = o.quien || (o.app === 'panel' ? usuario : '—');
    const conexion = o.dispositivo || o.conexion
      ? \`<div class="mt-1 text-xs text-tenue">Conexión:
          <span class="\${'mono'}">\${esc(o.dispositivo || 'sin nombre')}</span>\${o.conexion ? \` · <span class="mono">\${esc(String(o.conexion).slice(0, 8))}</span>\` : ''}</div>\`
      : '';
    return \`
      <li class="rounded-lg border border-borde px-3 py-2">
        <div class="flex items-start justify-between gap-2">
          <span class="text-xs text-tenue">\${esc(cuando)}</span>
          <span class="text-xs \${colores[o.accion] || 'text-tenue'}">\${esc(o.accion || '')}</span>
        </div>
        <div class="mt-1 break-all font-mono text-sm">\${esc(o.ruta || '')}</div>
        <div class="mt-1 text-xs text-tenue">
          \${conAlmacen ? \`Almacén: <span class="mono">\${esc(o.direccion || '')}</span> · \` : ''}
          Quién: <span class="mono">\${esc(quiEn)}</span> · App: \${esc(o.app || '')}
        </div>
        \${conexion}
      </li>\`;
  }).join('') : '';

/* 3) tabla solo en pantallas grandes; en el móvil, la lista de tarjetas */
pon(`    <div class="mt-3 overflow-x-auto">
      <table class="w-full text-left">`,
`    <div class="mt-3 hidden overflow-x-auto sm:block">
      <table class="w-full text-left">`, 'tabla solo en grandes');

pon(`        <tbody>\${filas}</tbody>
      </table>
    </div>
  </section>`,
`        <tbody>\${filas}</tbody>
      </table>
    </div>
    \${ops.length ? \`<ul class="mt-3 space-y-2 sm:hidden">\${tarjetas}</ul>\` : ''}
  </section>`, 'tarjetas en el móvil');

writeFileSync(p, s);
console.log('páginas:', pasos.join(' · '));
