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

/* ============================== scopes.js ============================== */
aplica('src/scopes.js', [
  [`/** Convierte un scope en {categoria, lectura, escritura, comodin}. */
export function analizarScope(scope) {
  const limpio = String(scope || '').trim();
  const m = /^([a-zA-Z0-9._-]+|\\*):(r|rw|w)?$/.exec(limpio);
  if (!m) return null;
  const modo = m[2] || 'r';
  return {
    categoria: m[1],
    lectura: modo === 'r' || modo === 'rw',
    escritura: modo === 'rw' || modo === 'w',
    comodin: m[1] === '*',
  };
}`,
`/** Convierte un scope en {categoria, lectura, escritura, comodin, destino}.
 *
 * Además del scope estándar «quemo:rw», se admite en la cuenta propia «@destino/quemo:rw»:
 * el mismo módulo pero en otro almacén (un grupo o un almacén con nombre de un grupo).
 * El destino es la dirección sin dominio: «dracspadel» o «dracspadel+casa». */
export function analizarScope(scope) {
  const limpio = String(scope || '').trim();
  const m = /^(?:@([a-z0-9][a-z0-9._+-]*)\\/)?([a-zA-Z0-9._-]+|\\*):(r|rw|w)?$/.exec(limpio);
  if (!m) return null;
  const modo = m[3] || 'r';
  return {
    categoria: m[2],
    lectura: modo === 'r' || modo === 'rw',
    escritura: modo === 'rw' || modo === 'w',
    comodin: m[2] === '*',
    destino: (m[1] || '').toLowerCase(),
  };
}`, 'analizarScope con destino'],

  [`  const permiso = s.lectura && s.escritura ? 'leer y escribir' : s.escritura ? 'escribir' : 'leer';
  return \`\${s.categoria} (\${permiso})\`;`,
`  const permiso = s.lectura && s.escritura ? 'leer y escribir' : s.escritura ? 'escribir' : 'leer';
  return \`\${s.destino ? \`en \${s.destino}: \` : ''}\${s.categoria} (\${permiso})\`;`, 'describirScope con destino'],
]);

/* ============================== store.js ============================== */
aplica('src/store.js', [
  /* Mongo: guardarToken */
  [`  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor }) {
    const usu = String(usuario).toLowerCase();`,
`  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor, extra = [], scopePedido = '' }) {
    const usu = String(usuario).toLowerCase();`, 'Mongo guardarToken firma'],

  [`      cliente: String(cliente || '').trim(),
      aprobadoPor: String(aprobadoPor || '').trim(),
    });
    return id;
  }

  async token(valor) {`,
`      cliente: String(cliente || '').trim(),
      aprobadoPor: String(aprobadoPor || '').trim(),
      /* accesos adicionales a almacenes compartidos pedidos desde esta misma autorización */
      extra: Array.isArray(extra) ? extra : [],
      scopePedido: String(scopePedido || ''),
    });
    return id;
  }

  async token(valor) {`, 'Mongo guardarToken extra'],

  [`  async listarTokens(direccion) {
    return this.tokens
      .find({ usuario: String(direccion).toLowerCase() }, { projection: { _id: 0, huella: 0, token: 0 } })`,
`  async listarTokens(direccion) {
    const dir = String(direccion).toLowerCase();
    return this.tokens
      .find({ $or: [{ usuario: dir }, { 'extra.direccion': dir }] }, { projection: { _id: 0, huella: 0, token: 0 } })`, 'Mongo listarTokens con extra'],

  [`    const r = await this.tokens.deleteOne({
      id: String(id),
      $or: [{ usuario: n }, { usuario: new RegExp(\`^\${n.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')}\\\\+`) }],
    });
    return r.deletedCount > 0;
  }

  /** Para administración: revocar por id sin saber de quién es. */`,
`    const r = await this.tokens.deleteOne({
      id: String(id),
      $or: [
        { usuario: n },
        { usuario: new RegExp(\`^\${n.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')}\\\\+`) },
        { 'extra.direccion': n },
        { 'extra.direccion': new RegExp(\`^\${n.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')}\\\\+`) },
      ],
    });
    return r.deletedCount > 0;
  }

  /** Para administración: revocar por id sin saber de quién es. */`, 'Mongo revocarPorIdDeGrupo con extra'],

  /* Mongo: resumenMetadatos */
  [`    const [tokens, uso] = await Promise.all([
      this.tokens.find({ usuario: String(direccion).toLowerCase() }, { projection: { huella: 0, token: 0 } }).toArray(),
      this.uso(direccion),
    ]);
    const bytes = uso.reduce((s, c) => s + c.bytes, 0);
    return {
      usuario: direccion,
      apps: tokens.map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '', scope: t.scope,`,
`    const dir = String(direccion).toLowerCase();
    const [tokens, uso] = await Promise.all([
      this.tokens.find({ $or: [{ usuario: dir }, { 'extra.direccion': dir }] }, { projection: { huella: 0, token: 0 } }).toArray(),
      this.uso(direccion),
    ]);
    const bytes = uso.reduce((s, c) => s + c.bytes, 0);
    return {
      usuario: direccion,
      apps: tokens.map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '',
        scope: t.usuario === dir ? (t.scopePedido || t.scope)
          : ((t.extra || []).find((e) => e.direccion === dir) || {}).scope || t.scope,`, 'Mongo resumenMetadatos con extra'],

  /* Memoria: guardarToken */
  [`  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor }) {
    /* El mismo navegador reconectando la misma app reemplaza su conexión anterior. */`,
`  async guardarToken({ token, usuario, scope, app, caduca, etiqueta, dispositivo, cliente, aprobadoPor, extra = [], scopePedido = '' }) {
    /* El mismo navegador reconectando la misma app reemplaza su conexión anterior. */`, 'Memoria guardarToken firma'],

  [`      aprobadoPor: String(aprobadoPor || '').trim(),
      creado: new Date().toISOString(), caduca: caduca || null,
    });
    return id;
  }
  async token(valor) {`,
`      aprobadoPor: String(aprobadoPor || '').trim(),
      extra: Array.isArray(extra) ? extra : [],
      scopePedido: String(scopePedido || ''),
      creado: new Date().toISOString(), caduca: caduca || null,
    });
    return id;
  }
  async token(valor) {`, 'Memoria guardarToken extra'],

  [`  async listarTokens(direccion) {
    const etiqueta = String(direccion).toLowerCase();
    return [...this.tokens.values()].filter((t) => t.usuario === etiqueta)
      .map(({ huella, token, ...resto }) => resto);
  }`,
`  async listarTokens(direccion) {
    const etiqueta = String(direccion).toLowerCase();
    return [...this.tokens.values()]
      .filter((t) => t.usuario === etiqueta || (t.extra || []).some((e) => e.direccion === etiqueta))
      .map(({ huella, token, ...resto }) => resto);
  }`, 'Memoria listarTokens con extra'],

  [`  async revocarPorIdDeGrupo(grupo, id) {
    const n = String(grupo).toLowerCase();
    for (const [k, t] of this.tokens.entries()) {
      if (t.id !== String(id)) continue;
      if (t.usuario === n || String(t.usuario).startsWith(\`\${n}+\`)) return this.tokens.delete(k);
    }
    return false;
  }`,
`  async revocarPorIdDeGrupo(grupo, id) {
    const n = String(grupo).toLowerCase();
    for (const [k, t] of this.tokens.entries()) {
      if (t.id !== String(id)) continue;
      if (t.usuario === n || String(t.usuario).startsWith(\`\${n}+\`)) return this.tokens.delete(k);
      if ((t.extra || []).some((e) => e.direccion === n || String(e.direccion).startsWith(\`\${n}+\`))) {
        return this.tokens.delete(k);
      }
    }
    return false;
  }`, 'Memoria revocarPorIdDeGrupo con extra'],

  [`  async resumenMetadatos(direccion) {
    const uso = await this.uso(direccion);
    const etiqueta = String(direccion).toLowerCase();
    const apps = [...this.tokens.values()].filter((t) => t.usuario === etiqueta)
      .map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '', scope: t.scope,`,
`  async resumenMetadatos(direccion) {
    const uso = await this.uso(direccion);
    const etiqueta = String(direccion).toLowerCase();
    const apps = [...this.tokens.values()]
      .filter((t) => t.usuario === etiqueta || (t.extra || []).some((e) => e.direccion === etiqueta))
      .map((t) => ({
        id: t.id, app: t.app, etiqueta: t.etiqueta || '',
        scope: t.usuario === etiqueta ? (t.scopePedido || t.scope)
          : ((t.extra || []).find((e) => e.direccion === etiqueta) || {}).scope || t.scope,`, 'Memoria resumenMetadatos con extra'],
]);
