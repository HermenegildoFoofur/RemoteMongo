import { readFileSync, writeFileSync } from 'node:fs';
const p = '/home/hermenegildo/proyectos/remotemongo/src/servidor.js';
let s = readFileSync(p, 'utf8');
const pasos = [];
const pon = (a, b, n) => { if (!s.includes(a)) throw new Error('no encuentro: ' + n); s = s.replace(a, b, 1); pasos.push(n); };

/* 1) la página de passkeys lleva el correo y los avisos nuevos */
pon(`        return respuesta(res, 200, paginaPasskeys({
          raiz: raizPeticion,
          credenciales: await almacen.credencialesDe(cuenta.usuario),
          aviso: codigo === 'creada' ? 'Passkey añadida. Ya puedes entrar con ella.'
            : codigo === 'borrada' ? 'Passkey borrada.' : '',
          error: codigo === 'fallo' ? 'No se pudo comprobar la passkey. Prueba otra vez.' : '',
        }));`,
`        const suya = await almacen.usuario(cuenta.usuario);
        return respuesta(res, 200, paginaPasskeys({
          raiz: raizPeticion,
          credenciales: await almacen.credencialesDe(cuenta.usuario),
          correo: (suya && suya.correo) || '',
          aviso: codigo === 'creada' ? 'Passkey añadida. Ya puedes entrar con ella.'
            : codigo === 'borrada' ? 'Passkey borrada.'
              : codigo === 'correo' ? 'Correo de recuperación guardado.'
                : codigo === 'correo-quitado' ? 'Correo de recuperación quitado.' : '',
          error: codigo === 'fallo' ? 'No se pudo comprobar la passkey. Prueba otra vez.'
            : codigo === 'correo' ? 'Ese correo no parece válido.' : '',
        }));`, 'passkeys con correo');

/* 2) guardar o quitar el correo */
pon(`      if (camino === '/panel/passkeys/opciones') {`,
`      /* Correo de recuperación (opcional): se guarda en la cuenta; vacío lo quita. */
      if (camino === '/panel/correo' && req.method === 'POST') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, ruta('/entrar'));
        const datos = form(await leerCuerpo(req));
        const correo = String(datos.correo || '').trim();
        if (correo && (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(correo) || correo.length > 254)) {
          return redirigir(res, ruta('/panel/passkeys?aviso=correo'));
        }
        await almacen.guardarCorreo(cuenta.usuario, correo);
        return redirigir(res, ruta(\`/panel/passkeys?aviso=\${correo ? 'correo' : 'correo-quitado'}\`));
      }

      if (camino === '/panel/passkeys/opciones') {`, 'ruta panel/correo');

/* 3) administración ve el correo de cada cuenta */
pon(`            cuotaPropia: u.cuota != null,
          });
        }
        /* Almacenes compartidos: quién es quién y cuánto ocupan. */`,
`            cuotaPropia: u.cuota != null,
            correo: u.correo || '',
          });
        }
        /* Almacenes compartidos: quién es quién y cuánto ocupan. */`, 'correo en api admin');

pon(`            cuota: u.cuota != null ? Number(u.cuota) : ajustes.cuotaBase,
            cuotaPropia: u.cuota != null,
          });
        }
        return respuesta(res, 200, panelAdmin({`,
`            cuota: u.cuota != null ? Number(u.cuota) : ajustes.cuotaBase,
            cuotaPropia: u.cuota != null,
            correo: u.correo || '',
          });
        }
        return respuesta(res, 200, panelAdmin({`, 'correo en el panel admin');

writeFileSync(p, s);
console.log('servidor:', pasos.join(' · '));
