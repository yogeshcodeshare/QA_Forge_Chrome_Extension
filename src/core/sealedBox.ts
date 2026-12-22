/**
 * GitHub accepts a secret only sealed with the repo's public key (libsodium's crypto_box_seal), so the value
 * leaves this browser already encrypted and only GitHub Actions can read it. QA Forge never stores it.
 *
 * crypto_box_seal(m, pk) = ephemeral public key ‖ crypto_box(m, nonce, pk, ephemeral secret key),
 * where nonce = BLAKE2b-192(ephemeral public key ‖ pk).
 */
import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';

const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

/** Seal `value` for the base64 public key GitHub gives; returns the base64 to send as encrypted_value. */
export function sealForGitHub(publicKeyB64: string, value: string): string {
  const pk = fromB64(publicKeyB64);
  if (pk.length !== nacl.box.publicKeyLength) throw new Error('GitHub sent an unexpected public key.');
  const eph = nacl.box.keyPair();
  const nonceIn = new Uint8Array(eph.publicKey.length + pk.length);
  nonceIn.set(eph.publicKey);
  nonceIn.set(pk, eph.publicKey.length);
  const nonce = blake2b(nonceIn, undefined, nacl.box.nonceLength);
  const boxed = nacl.box(new TextEncoder().encode(value), nonce, pk, eph.secretKey);
  eph.secretKey.fill(0);
  const out = new Uint8Array(eph.publicKey.length + boxed.length);
  out.set(eph.publicKey);
  out.set(boxed, eph.publicKey.length);
  return toB64(out);
}
