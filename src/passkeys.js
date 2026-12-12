/** Passkeys (WebAuthn) para RemoteMongo.
 *
 *  - Registro desde el panel, con la sesión ya abierta.
 *  - Acceso desde /entrar, y también al aprobar un permiso OAuth.
 *
 *  El dominio se resuelve por petición (Host / X-Forwarded-*), así que una passkey creada en
 *  midominio.net sigue valiendo ahí aunque el servidor también se publique con otro nombre.
 *  Cada credencial guarda el dominio con el que se creó.
 */
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';

/** Dominio de la configuración, sin esquema ni ruta. */
export function datosWebAuthn(ajustes) {
  const dominio = String(ajustes?.dominio || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const host = dominio.split(':')[0];
  return { rpID: host, rpName: 'RemoteMongo', origen: `${ajustes?.https ? 'https' : 'http'}://${dominio}` };
}

/** Dominio por el que ha llegado esta petición: manda el Host, con respeto al proxy. */
export function datosDePeticion(req, ajustes) {
  const deProxy = (valor) => String(valor || '').split(',')[0].trim();
  const host = deProxy(req?.headers?.['x-forwarded-host']) || deProxy(req?.headers?.host)
    || String(ajustes?.dominio || '').replace(/^https?:\/\//, '');
  const proto = deProxy(req?.headers?.['x-forwarded-proto']) || (ajustes?.https ? 'https' : 'http');
  return { rpID: host.split(':')[0], rpName: 'RemoteMongo', origen: `${proto}://${host}` };
}

/** Acepta tanto { rp } como { ajustes }: el dominio puede venir ya resuelto o no. */
const resolver = ({ rp, ajustes } = {}) => rp || datosWebAuthn(ajustes || {});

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

export async function opcionesDeRegistro({ usuario, credenciales = [], ...resto }) {
  const rp = resolver(resto);
  return generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userID: Buffer.from(String(usuario), 'utf8'),
    userName: `${usuario}@${rp.rpID}`,
    userDisplayName: usuario,
    attestationType: 'none',
    // Solo se excluyen las de este dominio: en otro, el navegador no las vería.
    excludeCredentials: credenciales
      .filter((c) => !c.rpID || c.rpID === rp.rpID)
      .map((c) => ({ id: c.id, transports: c.transportes || [] })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
}

/** Alta sin contraseña: la passkey tiene que ser descubrible (residentKey). */
export async function opcionesDeAlta({ usuario, ...resto }) {
  const rp = resolver(resto);
  return generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userID: Buffer.from(String(usuario), 'utf8'),
    userName: `${usuario}@${rp.rpID}`,
    userDisplayName: usuario,
    attestationType: 'none',
    excludeCredentials: [],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    timeout: 120000,
  });
}

export async function comprobarRegistro({ reto, respuesta, ...resto }) {
  const rp = resolver(resto);
  return verifyRegistrationResponse({
    response: respuesta,
    expectedChallenge: reto,
    expectedOrigin: rp.origen,
    expectedRPID: rp.rpID,
    requireUserVerification: false,
  });
}

export async function opcionesDeAcceso({ credenciales = [], ...resto }) {
  const rp = resolver(resto);
  return generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: credenciales
      .filter((c) => !c.rpID || c.rpID === rp.rpID)
      .map((c) => ({ id: c.id, transports: c.transportes || [] })),
    userVerification: 'preferred',
  });
}

export async function comprobarAcceso({ reto, respuesta, credencial, ...resto }) {
  const rp = resolver(resto);
  if (credencial.rpID && credencial.rpID !== rp.rpID) {
    throw new Error(`esa passkey es de ${credencial.rpID}, no de ${rp.rpID}`);
  }
  return verifyAuthenticationResponse({
    response: respuesta,
    expectedChallenge: reto,
    expectedOrigin: rp.origen,
    expectedRPID: rp.rpID,
    credential: {
      id: credencial.id,
      publicKey: Buffer.from(credencial.clavePublica, 'base64url'),
      counter: Number(credencial.contador || 0),
      transports: credencial.transportes || [],
    },
    requireUserVerification: false,
  });
}
