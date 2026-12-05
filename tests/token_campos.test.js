/** El token tiene que guardar el nombre del dispositivo: se comprueba en el código del almacén. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fuente = readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');

const insert = fuente.slice(fuente.indexOf("await this.tokens.insertOne({"));
const trozo = insert.slice(0, insert.indexOf('});'));

test('almacén: el token guarda etiqueta y dispositivo', () => {
  assert.match(trozo, /etiqueta:/, 'la etiqueta de la app');
  assert.match(trozo, /dispositivo:/, 'el nombre del dispositivo que se pidió al autorizar');
});

test('almacén: listarTokens los devuelve', () => {
  const listado = fuente.slice(fuente.indexOf('async listarTokens(direccion)'));
  assert.doesNotMatch(listado.slice(0, 400), /projection:\s*\{\s*_id: 0, huella: 0, token: 0, dispositivo: 0/,
    'no puede excluir el dispositivo');
});
