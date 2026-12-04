/** Passkeys (WebAuthn) para RemoteMongo.
 *
 *  - Registro desde el panel, con la sesión ya abierta.
 *  - Acceso desde /entrar sin contraseña.
 *
 *  El reto vive cinco minutos en memoria y se ata al navegador con una cookie HttpOnly:
 *  no se guarda nada de esto en MongoDB.
 */
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';

/** Dominio público, rpID y origen que espera WebAuthn. */
export function datosWebAuthn(ajustes) {
  const dominio = String(ajustes.dominio || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const host = dominio.split(':')[0];
  return {
    rpID: host,
    rpName: 'RemoteMongo',
    origen: `${ajustes.https ? 'https' : 'http'}://${dominio}`,
  };
}

/** Retos de un solo uso, en memoria. */
export function almacenDeRetos({ minutos = 5 } = {}) {
  const retos = new Map();
  const caduca = minutos * 60_000;
  const limpiar = () => {
    for (const [k, v] of retos) if (v.caduca < Date.now()) retos.delete(k);
  };
  return {
    crear(datos) {
      limpiar();
      const id = randomBytes(16).toString('base64url');
      retos.set(id, { ...datos, caduca: Date.now() + caduca });
      return id;
    },
    tomar(id) {
      const clave = String(id || '');
      const guardado = retos.get(clave);
      if (!guardado) return null;
      retos.delete(clave);
      return guardado.caduca < Date.now() ? null : guardado;
    },
    get tamano() { return retos.size; },
  };
}

export async function opcionesDeRegistro({ ajustes, usuario, credenciales = [] }) {
  const { rpID, rpName } = datosWebAuthn(ajustes);
  return generateRegistrationOptions({
    rpName,
    rpID,
    userID: Buffer.from(String(usuario), 'utf8'),
    userName: `${usuario}@${rpID}`,
    userDisplayName: usuario,
    attestationType: 'none',
    excludeCredentials: credenciales.map((c) => ({ id: c.id, transports: c.transportes || [] })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
}

export async function comprobarRegistro({ ajustes, reto, respuesta }) {
  const { rpID, origen } = datosWebAuthn(ajustes);
  return verifyRegistrationResponse({
    response: respuesta,
    expectedChallenge: reto,
    expectedOrigin: origen,
    expectedRPID: rpID,
    requireUserVerification: false,
  });
}

export async function opcionesDeAcceso({ ajustes, credenciales = [] }) {
  const { rpID } = datosWebAuthn(ajustes);
  return generateAuthenticationOptions({
    rpID,
    allowCredentials: credenciales.map((c) => ({ id: c.id, transports: c.transportes || [] })),
    userVerification: 'preferred',
  });
}

export async function comprobarAcceso({ ajustes, reto, respuesta, credencial }) {
  const { rpID, origen } = datosWebAuthn(ajustes);
  return verifyAuthenticationResponse({
    response: respuesta,
    expectedChallenge: reto,
    expectedOrigin: origen,
    expectedRPID: rpID,
    credential: {
      id: credencial.id,
      publicKey: Buffer.from(credencial.clavePublica, 'base64url'),
      counter: Number(credencial.contador || 0),
      transports: credencial.transportes || [],
    },
    requireUserVerification: false,
  });
}
