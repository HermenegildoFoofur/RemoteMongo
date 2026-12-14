/** El pie de página dice la versión del servidor. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearServidor } from '../src/servidor.js';
import { AlmacenMemoria } from '../src/store.js';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

test('todas las páginas llevan la versión en el pie', async () => {
  const almacen = await AlmacenMemoria.preparar();
  const srv = crearServidor({
    almacen,
    config: { configurado: true, dominio: 'datos.test', https: false, registroAbierto: true, secreto: 'x', rutaBase: '' },
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  for (const ruta of ['/entrar', '/alta']) {
    const html = await (await fetch(base + ruta)).text();
    const pie = (html.match(/<footer[\s\S]*?<\/footer>/) || [''])[0];
    assert.match(pie, /RemoteMongo/);
    assert.ok(pie.includes(`v${version}`), `el pie de ${ruta} dice v${version}`);
    assert.match(pie, /remoteStorage sobre MongoDB/);
  }
  await new Promise((r) => srv.close(r));
});
