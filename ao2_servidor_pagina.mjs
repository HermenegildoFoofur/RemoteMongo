import { readFileSync, writeFileSync } from 'node:fs';
const base = '/home/hermenegildo/proyectos/remotemongo/';
const aplica = (archivo, cambios) => {
  let s = readFileSync(base + archivo, 'utf8');
  for (const [viejo, nuevo, nombre] of cambios) {
    if (!s.includes(viejo)) throw new Error(`${archivo}: no encuentro «${nombre}»`);
    s = s.replace(viejo, nuevo);
  }
  writeFileSync(base + archivo, s);
  console.log(archivo + ':', cambios.map((c) => c[2]).join(' · '));
};

/* ============================== servidor.js ============================== */
aplica('src/servidor.js', [
  /* GET /oauth/<addr>: compartidos que pide la app */
  [`          const sesionPermiso = await sesionDe(req);
          const tokensCuenta = await almacen.listarTokens(usuario);`,
`          const sesionPermiso = await sesionDe(req);
          const tokensCuenta = await almacen.listarTokens(usuario);

          /* Scopes con destino (@almacén/módulo): qué almacén compartido pide la app y
             si la sesión que hay abierta tiene acceso a él. */
          const compartidos = [];
          for (const s of analizarScopes(scope).filter((x) => x.destino)) {
            const { cuenta: g, espacio: e } = partirDireccion(s.destino);
            const existe = g ? await almacen.grupo(g) : null;
            const permisoTxt = s.lectura && s.escritura ? 'leer y escribir' : s.escritura ? 'escribir' : 'leer';
            let aviso = '';
            if (!existe) aviso = 'Ese almacén compartido no existe.';
            else if (sesionPermiso) {
              const p = await almacen.permisoEnAlmacen(g, e, sesionPermiso.usuario);
              if (!p) aviso = \`Tu cuenta \${sesionPermiso.usuario} no tiene acceso a ese almacén.\`;
              else if (p === 'r' && s.escritura) aviso = 'En ese almacén solo tienes lectura: no podrás conceder escritura.';
            }
            compartidos.push({ direccion: s.destino, grupo: g, almacen: e, modulo: s.categoria, permiso: permisoTxt, aviso });
          }`, 'GET compartidos'],

  [`            usuario, scope, permisos, almacenNuevo, espacio: espacioPedido,`,
`            usuario, scope, permisos, almacenNuevo, espacio: espacioPedido, compartidos,`, 'pasar compartidos a la pantalla'],

  /* POST: validar destinos y separar scopes locales de extras */
  [`          const scopes = analizarScopes(datos.scope);
          if (!scopes.length) {
            return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
              titulo: 'Permisos no válidos', texto: 'No se ha concedido nada.',
              enlace: '/', boton: 'Inicio',
            }));
          }

          if (almacenNuevo) await almacen.crearEspacio(usuario, espacioPedido);`,
`          const scopes = analizarScopes(datos.scope);
          if (!scopes.length) {
            return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
              titulo: 'Permisos no válidos', texto: 'No se ha concedido nada.',
              enlace: '/', boton: 'Inicio',
            }));
          }

          /* Scopes con destino (@grupo[+almacén]/módulo:rw): acceso extra a un almacén
             compartido pedido desde la cuenta propia. Se comprueba aquí que quien aprueba
             tiene de verdad permiso en ese almacén, y que no concede escritura si solo lee. */
          const modoDeScope = (s) => (s.lectura && s.escritura ? 'rw' : s.escritura ? 'w' : 'r');
          const conDestino = scopes.filter((s) => s.destino);
          const extras = [];
          if (conDestino.length) {
            if (duenio.tipo !== 'usuario' || espacioPedido) {
              return respuesta(res, 400, avisoPagina({ raiz: raizPeticion,
                titulo: 'Permisos no válidos',
                texto: 'Los permisos «@almacén/módulo» solo se piden a la cuenta propia.',
                enlace: '/', boton: 'Inicio',
              }));
            }
            for (const s of conDestino) {
              const { cuenta: g, espacio: e } = partirDireccion(s.destino);
              const suyo = g ? await almacen.permisoEnAlmacen(g, e, cuenta.usuario) : null;
              if (!suyo) {
                return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
                  titulo: 'Sin acceso a ese almacén compartido',
                  texto: \`La aplicación pide permiso sobre el almacén compartido \${s.destino}, pero tu cuenta \${cuenta.usuario} no tiene acceso a él. No se ha concedido nada.\`,
                  enlace: '/panel', boton: 'Mi panel',
                }));
              }
              if (suyo === 'r' && s.escritura) {
                return respuesta(res, 403, avisoPagina({ raiz: raizPeticion,
                  titulo: 'Solo lectura en ese almacén',
                  texto: \`En el almacén compartido \${s.destino} solo puedes leer, así que no puedes conceder escritura sobre él.\`,
                  enlace: '/panel', boton: 'Mi panel',
                }));
              }
              extras.push({ direccion: s.destino, scope: \`\${s.categoria}:\${modoDeScope(s)}\` });
            }
          }
          const scopeLocal = scopes.filter((s) => !s.destino).map((s) => \`\${s.categoria}:\${modoDeScope(s)}\`).join(' ');
          const scopePedido = datos.scope;

          if (almacenNuevo) await almacen.crearEspacio(usuario, espacioPedido);`, 'POST validar destinos'],

  /* PKCE: guardar extras junto al código */
  [`            codigos.set(codigo, {
              usuario, scope: datos.scope, reto: datos.reto, redirect: datos.redirect,
              dispositivo, cliente: String(datos.cliente || '').slice(0, 64), hasta: Date.now() + 5 * 60 * 1000,
              aprobadoPor: aprobador, etiqueta: etiquetaDeApp(datos.app, datos.redirect),
            });`,
`            codigos.set(codigo, {
              usuario, scope: scopeLocal, extra: extras, scopePedido, reto: datos.reto, redirect: datos.redirect,
              dispositivo, cliente: String(datos.cliente || '').slice(0, 64), hasta: Date.now() + 5 * 60 * 1000,
              aprobadoPor: aprobador, etiqueta: etiquetaDeApp(datos.app, datos.redirect),
            });`, 'PKCE con extras'],

  /* implícito */
  [`          await almacen.guardarToken({
            token, usuario, scope: datos.scope, app: datos.app || 'app', caduca: null,
            etiqueta: etiquetaDeApp(datos.app, datos.redirect), dispositivo,
            cliente: String(datos.cliente || '').slice(0, 64), aprobadoPor: aprobador,
          });`,
`          await almacen.guardarToken({
            token, usuario, scope: scopeLocal, extra: extras, scopePedido, app: datos.app || 'app', caduca: null,
            etiqueta: etiquetaDeApp(datos.app, datos.redirect), dispositivo,
            cliente: String(datos.cliente || '').slice(0, 64), aprobadoPor: aprobador,
          });`, 'implícito con extras'],

  /* canje de código */
  [`          aprobadoPor: guardado.aprobadoPor || '',
          etiqueta: guardado.etiqueta || etiquetaDeApp(datos.client_id || 'app', guardado.redirect),
        });`,
`          aprobadoPor: guardado.aprobadoPor || '',
          etiqueta: guardado.etiqueta || etiquetaDeApp(datos.client_id || 'app', guardado.redirect),
          extra: guardado.extra || [],
          scopePedido: guardado.scopePedido || guardado.scope || '',
        });`, 'canje con extras'],

  /* almacén: tokens con extra abren también su almacén */
  [`          if (datosToken.usuario !== usuario) return json(res, 403, { error: 'el token no es de esa cuenta' });

          const scopes = analizarScopes(datosToken.scope);`,
`          /* El token es del almacén pedido, o de la cuenta que aprobó un scope «@almacén/…» */
          let scopes;
          if (datosToken.usuario === usuario) {
            scopes = analizarScopes(datosToken.scope);
          } else {
            const extra = (datosToken.extra || []).find((e) => e.direccion === usuario);
            if (!extra) return json(res, 403, { error: 'el token no es de esa cuenta' });
            scopes = analizarScopes(extra.scope);
          }`, 'token extra en /storage'],
]);

/* ============================== paginas.js ============================== */
aplica('src/paginas.js', [
  [`export function permiso({ usuario, scope, permisos, app, redirect, estado, reto, metodo, espacio = '', almacenNuevo = false, raiz = '', conSesion = '', otraSesion = '', volver = '', dominio = '', dispositivo = '', esGrupo = '', abierto = true }) {`,
`export function permiso({ usuario, scope, permisos, app, redirect, estado, reto, metodo, espacio = '', almacenNuevo = false, raiz = '', conSesion = '', otraSesion = '', volver = '', dominio = '', dispositivo = '', esGrupo = '', abierto = true, compartidos = [] }) {`, 'firma con compartidos'],

  [`        <ul class="mt-3 space-y-1">
          \${permisos.map((p) => \`<li class="mono rounded-lg bg-superficie-2 px-3 py-2 text-sm">\${esc(p)}</li>\`).join('')}
        </ul>
        <form method="post" action="/oauth/\${esc(usuario)}" class="mt-5 space-y-4">`,
`        <ul class="mt-3 space-y-1">
          \${permisos.map((p) => \`<li class="mono rounded-lg bg-superficie-2 px-3 py-2 text-sm">\${esc(p)}</li>\`).join('')}
        </ul>
        \${compartidos.length ? \`<div class="mt-3 rounded-lg border border-acento/40 bg-acento/10 px-3 py-2 text-sm">
          <p class="font-medium text-acento">Además, con tu cuenta pidió acceso a
            \${compartidos.length === 1 ? 'un almacén compartido' : \`\${compartidos.length} almacenes compartidos\`}:</p>
          <ul class="mt-2 space-y-2">
            \${compartidos.map((c) => \`<li>
              <span class="mono font-medium">\${esc(c.direccion)}</span>
              <span class="text-tenue">(grupo \${esc(c.grupo)}\${c.almacen ? \`, almacén \${esc(c.almacen)}\` : ', almacén por defecto'})</span>:
              módulo <span class="mono">\${esc(c.modulo)}</span> (\${esc(c.permiso)}).
              \${c.aviso ? \`<span class="block text-error">\${esc(c.aviso)}</span>\` : ''}
            </li>\`).join('')}
          </ul>
          <p class="mt-2 text-xs text-tenue">Se aprueba todo junto: esta conexión dará acceso a tu cuenta
            y a \${compartidos.length === 1 ? 'ese almacén' : 'esos almacenes'}; si la desconectas, se cortan
            todos. Solo se concede si tu cuenta tiene acceso a
            \${compartidos.length === 1 ? 'ese almacén compartido' : 'esos almacenes compartidos'}.</p>
        </div>\` : ''}
        <form method="post" action="/oauth/\${esc(usuario)}" class="mt-5 space-y-4">`, 'caja de almacenes compartidos'],
]);
