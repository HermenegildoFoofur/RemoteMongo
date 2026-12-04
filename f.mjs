/** Datos por app (sin portada mezclada) y exportación completa aparte. */
import { readFileSync, writeFileSync } from 'node:fs';
const raiz = '/home/hermenegildo/proyectos/remotemongo';
const leer = (p) => readFileSync(`${raiz}/${p}`, 'utf8');
const guardar = (p, s) => writeFileSync(`${raiz}/${p}`, s);

/* -------------------------------------------------------------- servidor.js */
let srv = leer('src/servidor.js');

// la app sabe en qué módulo escribe (por su scope) y cómo llamarse
const antesAgrupar = `  function agruparApps(apps) {
    const mapa = new Map();
    for (const a of apps || []) {
      const clave = \`\${a.app}|\${a.scope}\`;
      let grupo = mapa.get(clave);
      if (!grupo) {
        grupo = { app: a.app, scope: a.scope, ids: [], creado: a.creado, n: 0 };
        mapa.set(clave, grupo);
      }
      grupo.ids.push(a.id);
      grupo.n += 1;
      if (a.creado && (!grupo.creado || a.creado > grupo.creado)) grupo.creado = a.creado;
    }
    return [...mapa.values()].sort((x, y) => String(x.app).localeCompare(String(y.app), 'es'));
  }`;

const despuesAgrupar = `  /** Módulo en el que escribe una app: su scope, o el único que haya en el almacén. */
  function moduloDeApp(app, scope, modulos) {
    const delScope = String(scope || '').split(':')[0];
    if (delScope && delScope !== '*' && modulos.includes(delScope)) return delScope;
    const nombre = String(app || '').toLowerCase();
    const porNombre = modulos.find((m) => nombre.includes(m));
    if (porNombre) return porNombre;
    if (modulos.length === 1) return modulos[0];
    if (modulos.includes(delScope)) return delScope;
    return '';
  }

  /** Nombre corto para la app: si es una URL, su host; si no, tal cual. */
  function nombreDeApp(app) {
    const texto = String(app || 'app');
    try {
      const u = new URL(texto);
      return u.hostname;
    } catch { return texto; }
  }

  function agruparApps(apps, modulos = []) {
    const mapa = new Map();
    for (const a of apps || []) {
      const clave = \`\${a.app}|\${a.scope}\`;
      let grupo = mapa.get(clave);
      if (!grupo) {
        grupo = { app: a.app, nombre: nombreDeApp(a.app), scope: a.scope, ids: [], creado: a.creado, n: 0 };
        mapa.set(clave, grupo);
      }
      grupo.ids.push(a.id);
      grupo.n += 1;
      if (a.creado && (!grupo.creado || a.creado > grupo.creado)) grupo.creado = a.creado;
    }
    for (const g of mapa.values()) g.modulo = moduloDeApp(g.app, g.scope, modulos);
    return [...mapa.values()].sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es'));
  }`;

if (!srv.includes(antesAgrupar)) throw new Error('no encuentro agruparApps');
srv = srv.replace(antesAgrupar, despuesAgrupar);

// panel: módulos de cada almacén para resolver la app
const antesPanel = `      const m = await almacen.resumenMetadatos(dir);
      espacios.push({
        espacio: e,
        direccion: \`\${dir}@\${ajustes.dominio}\`,
        apps: agruparApps(m.apps),`;
if (!srv.includes(antesPanel)) throw new Error('no encuentro panelDeCuenta');
srv = srv.replace(antesPanel, `      const m = await almacen.resumenMetadatos(dir);
      const listado = await almacen.listadoDe(dir);
      const modulos = [...new Set(listado.map((d) => String(d.path).split('/')[0]))];
      espacios.push({
        espacio: e,
        direccion: \`\${dir}@\${ajustes.dominio}\`,
        apps: agruparApps(m.apps, modulos),`);

// exportación completa (solo lo suyo)
if (!srv.includes("'/panel/exportar'")) {
  srv = srv.replace(
    "      if (camino === '/panel/datos') {",
    `      if (camino === '/panel/exportar') {
        const cuenta = await sesionDe(req);
        if (!cuenta) return redirigir(res, con('/entrar'));
        const nombres = ['', ...(cuenta.espacios || [])];
        const almacenes = [];
        for (const e of nombres) {
          const dir = e ? \`\${cuenta.usuario}+\${e}\` : cuenta.usuario;
          const docs = (await almacen.todoDe(dir)).map((d) => {
            const texto = /^(text\\/|application\\/(json|javascript|xml|ld\\+json))/i.test(d.tipo || '');
            const bytes = Buffer.from(d.contenido, 'base64');
            return {
              ruta: d.path, tipo: d.tipo, fecha: d.fecha,
              contenido: texto ? bytes.toString('utf8') : { base64: d.contenido },
            };
          });
          almacenes.push({ almacen: dir, documentos: docs });
        }
        const cuerpo = JSON.stringify({
          usuario: cuenta.usuario, exportado: new Date().toISOString(), almacenes,
        }, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': \`attachment; filename="remotemongo-\${cuenta.usuario}-\${new Date().toISOString().slice(0, 10)}.json"\`,
          'Cache-Control': 'no-store',
        });
        return res.end(cuerpo);
      }

      if (camino === '/panel/datos') {`,
  );
}
guardar('src/servidor.js', srv);

/* --------------------------------------------------------------- paginas.js */
let pag = leer('src/paginas.js');

// fuera el botón de la portada mezclada
const botonPortada = `          <a class="boton-principal mt-4 inline-block text-xs" :href="'panel/datos?espacio=' + esp.espacio">
            Ver y editar los datos</a>`;
if (pag.includes(botonPortada)) pag = pag.replace(botonPortada, '');

// nombre corto y enlace por app
pag = pag.replace(
  `                <strong class="text-sm">{{ a.app }}</strong>`,
  `                <strong class="text-sm" :title="a.app">{{ a.nombre }}</strong>`,
);
pag = pag.replace(
  `                <a class="text-xs text-acento hover:underline"
                   :href="'panel/app?espacio=' + esp.espacio + '&modulo=' + encodeURIComponent(a.app)">ver sus datos</a>`,
  `                <a v-if="a.modulo" class="text-xs text-acento hover:underline"
                   :href="'panel/app?espacio=' + esp.espacio + '&modulo=' + encodeURIComponent(a.modulo)">ver sus datos</a>
                <span v-else class="text-xs text-tenue">todavía no ha escrito nada</span>`,
);

// exportación en la cabecera del panel
const cabecera = `            <p class="mt-1 text-sm text-tenue">Cada almacén es un espacio aparte: sus carpetas, sus apps y su copia.</p>
          </div>`;
if (!pag.includes(cabecera)) throw new Error('no encuentro la cabecera del panel');
pag = pag.replace(cabecera, `            <p class="mt-1 text-sm text-tenue">Cada almacén es un espacio aparte. Los datos se miran y se editan app por app.</p>
            <a class="boton-suave mt-3 inline-block text-xs" href="panel/exportar">
              ⬇️ Descargar todos mis datos (JSON)</a>
          </div>`);

guardar('src/paginas.js', pag);
console.log('por app y exportación:', srv.includes("'/panel/exportar'") && pag.includes('a.modulo'));
