import { readFileSync, writeFileSync } from 'node:fs';
const sv = '/home/hermenegildo/proyectos/remotemongo/src/servidor.js';
let s = readFileSync(sv, 'utf8');

const antes = `        return json(res, 200, {
          usuarios,
          config: {
            registroAbierto: ajustes.registroAbierto,
            cuotaBase: ajustes.cuotaBase,
            cifrado: Boolean(ajustes.cifrado),
          },
        });`;
if (!s.includes(antes)) throw new Error('no encuentro la respuesta de api/admin');

s = s.replace(antes, `        /* Almacenes compartidos: quién es quién y cuánto ocupan. */
        const grupos = [];
        for (const g of await almacen.listarGrupos()) {
          const almacenes = [];
          let total = 0;
          for (const [espacio, datos] of Object.entries(g.almacenes || {})) {
            const dir = espacio ? \`\${g.nombre}+\${espacio}\` : g.nombre;
            const m = await almacen.resumenMetadatos(dir);
            total += m.totalBytes;
            almacenes.push({
              espacio,
              direccion: \`\${dir}@\${ajustes.dominio}\`,
              usado: m.totalBytes,
              apps: m.apps.length,
              creador: (datos || {}).creador || g.creador,
              escritura: (datos || {}).escritura || [],
            });
          }
          grupos.push({
            nombre: g.nombre,
            direccion: \`\${g.nombre}@\${ajustes.dominio}\`,
            creador: g.creador,
            miembros: g.miembros || [],
            almacenes,
            totalBytes: total,
          });
        }

        return json(res, 200, {
          usuarios,
          grupos,
          config: {
            registroAbierto: ajustes.registroAbierto,
            cuotaBase: ajustes.cuotaBase,
            cifrado: Boolean(ajustes.cifrado),
          },
        });`);

writeFileSync(sv, s);
console.log('api/admin con grupos:', s.includes('grupos.push({'));
