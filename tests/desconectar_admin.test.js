/** El botón «Desconectar» del panel de administración llama bien a su función. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('admin: desconectar llama a desconectarAdmin(ids, nombre) con los argumentos buenos', () => {
  const js = readFileSync(new URL('../src/paginas.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /desconectarAdmin\(u\.usuario/, 'no se le pasa el nombre de la cuenta como ids');
  const llamadas = [...js.matchAll(/@click="desconectarAdmin\(([^)]*)\)"/g)].map((m) => m[1]);
  assert.ok(llamadas.length >= 3);
  for (const args of llamadas) {
    const primero = args.split(',')[0].trim();
    assert.match(primero, /^\[?[a-z]+\.(ids|id)\]?$/, `primer argumento debe ser ids: ${args}`);
  }
});
