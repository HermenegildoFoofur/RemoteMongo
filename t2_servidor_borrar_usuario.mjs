import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/servidor.js';
let s = readFileSync(p, 'utf8');
const pasos = [];
const pon = (a, b, n) => { if (!s.includes(a)) throw new Error('no encuentro: ' + n); s = s.replace(a, b, 1); pasos.push(n); };

/* 1) borrar una cuenta (solo administración) */
pon(`          if (camino === '/admin/revocar') {`,
`          if (camino === '/admin/borrar-usuario') {
            const objetivo = String(datos.usuario || '').trim().toLowerCase();
            if (!objetivo || objetivo === cuenta.usuario) {
              return redirigir(res, ruta('/admin?aviso=propia'));
            }
            const suya = await almacen.usuario(objetivo);
            if (!suya) return redirigir(res, ruta('/admin?aviso=noexiste'));
            if (String(datos.confirmar || '') !== '1') return redirigir(res, ruta('/admin?aviso=confirma'));
            await almacen.borrarUsuarioCompleto(objetivo);
            return redirigir(res, ruta('/admin?aviso=borrado'));
          }
          if (camino === '/admin/revocar') {`, 'ruta borrar usuario');

/* 2) registro global para administración (sin direccion ni grupo) */
pon(`        const direccion = String(url.searchParams.get('direccion') || '').trim().toLowerCase();
        const { cuenta: nombre, espacio } = partirDireccion(direccion);
        let permitido = false;`,
`        const direccion = String(url.searchParams.get('direccion') || '').trim().toLowerCase();
        if (!direccion && cuenta.rol === 'admin') {
          const ops = await almacen.operacionesGlobales(100);
          return respuesta(res, 200, registro({
            usuario: cuenta.usuario, raiz: raizPeticion, direccion: '',
            nombre: 'todos los almacenes', ops, conAlmacen: true, limite: 100,
          }));
        }
        const { cuenta: nombre, espacio } = partirDireccion(direccion);
        let permitido = false;`, 'registro global');

writeFileSync(p, s);
console.log('servidor:', pasos.join(' · '));
