/**
 * Capel (capacitación en línea): revisar el PIN del empleado en el servidor y
 * firmar los pases de la página y de los videos.
 *
 * El PIN de B-POS se guarda como PBKDF2-SHA256 con 210 000 vueltas
 * (lib/pin-hash.ts). Cloudflare Workers no deja más de 100 000 vueltas en
 * crypto.subtle, así que si falla se calcula aquí mismo con SHA-256 en
 * JavaScript (unos cientos de milisegundos para un PIN).
 */

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const W = new Uint32Array(64);

function compress(h: Uint32Array, block: Uint32Array) {
  for (let i = 0; i < 16; i++) W[i] = block[i];
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15];
    const y = W[i - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
  for (let i = 0; i < 64; i++) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (k + s1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    k = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  h[0] = (h[0] + a) | 0;
  h[1] = (h[1] + b) | 0;
  h[2] = (h[2] + c) | 0;
  h[3] = (h[3] + d) | 0;
  h[4] = (h[4] + e) | 0;
  h[5] = (h[5] + f) | 0;
  h[6] = (h[6] + g) | 0;
  h[7] = (h[7] + k) | 0;
}

/** Termina un SHA-256 que empezó en `state` (ya llevaba `prefixLen` bytes) con `msg` */
function finish(state: Uint32Array, msg: Uint8Array, prefixLen: number) {
  const h = Uint32Array.from(state);
  const padLen = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(padLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const bits = (prefixLen + msg.length) * 8;
  buf[padLen - 5] = Math.floor(bits / 2 ** 32) & 0xff;
  buf[padLen - 4] = (bits >>> 24) & 0xff;
  buf[padLen - 3] = (bits >>> 16) & 0xff;
  buf[padLen - 2] = (bits >>> 8) & 0xff;
  buf[padLen - 1] = bits & 0xff;
  const block = new Uint32Array(16);
  for (let off = 0; off < padLen; off += 64) {
    for (let j = 0; j < 16; j++) block[j] = (buf[off + 4 * j] << 24) | (buf[off + 4 * j + 1] << 16) | (buf[off + 4 * j + 2] << 8) | buf[off + 4 * j + 3];
    compress(h, block);
  }
  return h;
}

function wordsToBytes(words: Uint32Array) {
  const out = new Uint8Array(words.length * 4);
  words.forEach((w, i) => {
    out[4 * i] = w >>> 24;
    out[4 * i + 1] = (w >>> 16) & 0xff;
    out[4 * i + 2] = (w >>> 8) & 0xff;
    out[4 * i + 3] = w & 0xff;
  });
  return out;
}

export function sha256(msg: Uint8Array) {
  return wordsToBytes(finish(IV, msg, 0));
}

/** PBKDF2-HMAC-SHA256 de 32 bytes, en JavaScript */
export function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, iterations: number) {
  let key = password;
  if (key.length > 64) key = sha256(key);
  const padState = (pad: number) => {
    const block = new Uint32Array(16);
    const bytes = new Uint8Array(64);
    bytes.set(key);
    for (let i = 0; i < 64; i++) bytes[i] ^= pad;
    for (let j = 0; j < 16; j++) block[j] = (bytes[4 * j] << 24) | (bytes[4 * j + 1] << 16) | (bytes[4 * j + 2] << 8) | bytes[4 * j + 3];
    const h = Uint32Array.from(IV);
    compress(h, block);
    return h;
  };
  const inner = padState(0x36);
  const outer = padState(0x5c);
  const first = new Uint8Array(salt.length + 4);
  first.set(salt);
  first[salt.length + 3] = 1;
  const u = finish(outer, wordsToBytes(finish(inner, first, 64)), 64);
  const t = Uint32Array.from(u);
  // Las demás vueltas: el mensaje siempre mide 32 bytes (un solo bloque con su relleno fijo)
  const ib = new Uint32Array(16);
  const ob = new Uint32Array(16);
  ib[8] = ob[8] = 0x80000000;
  ib[15] = ob[15] = (64 + 32) * 8;
  const h = new Uint32Array(8);
  for (let i = 1; i < iterations; i++) {
    for (let j = 0; j < 8; j++) ib[j] = u[j];
    h.set(inner);
    compress(h, ib);
    for (let j = 0; j < 8; j++) ob[j] = h[j];
    h.set(outer);
    compress(h, ob);
    for (let j = 0; j < 8; j++) {
      u[j] = h[j];
      t[j] ^= h[j];
    }
  }
  return wordsToBytes(t);
}

const fromB64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number) {
  const password = new TextEncoder().encode(pin);
  try {
    const key = await crypto.subtle.importKey("raw", password as BufferSource, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
  } catch {
    // Cloudflare: más de 100 000 vueltas no se puede con crypto.subtle
    return pbkdf2Sha256(password, salt, iterations);
  }
}

/** ¿El PIN corresponde al usuario de B-POS? (pinHash "pbkdf2$<vueltas>$<sal>$<hash>", o el PIN viejo en texto) */
export async function checkPin(pin: string, user: { pin?: unknown; pinHash?: unknown }) {
  if (!pin) return false;
  if (typeof user.pinHash === "string" && user.pinHash) {
    const [scheme, iterations, salt, hash] = user.pinHash.split("$");
    const n = Number(iterations);
    if (scheme !== "pbkdf2" || !salt || !hash || !Number.isInteger(n) || n < 1 || n > 1_000_000) return false;
    const expected = fromB64(hash);
    const actual = await derive(pin, fromB64(salt), n);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  }
  return typeof user.pin === "string" && user.pin !== "" && user.pin === pin;
}

// ------------------------------------------------------------ pases firmados

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (text: string) => fromB64(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(`capel:${secret}`) as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Pase firmado: datos en base64url + firma. `exp` en milisegundos. */
export async function signPass(secret: string, payload: Record<string, unknown> & { exp: number }) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body) as BufferSource));
  return `${body}.${b64url(sig)}`;
}

export async function readPass<T extends Record<string, unknown>>(secret: string, token: string | null | undefined, now = Date.now()): Promise<(T & { exp: number }) | null> {
  if (!token || token.length > 2000) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig) as BufferSource, new TextEncoder().encode(body) as BufferSource);
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as T & { exp: number };
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ misma red

/** IPv6 a sus 8 grupos (o null si no es IPv6) */
function ipv6Groups(ip: string): string[] | null {
  if (!ip.includes(":")) return null;
  let text = ip.toLowerCase().split("%")[0];
  // IPv4 dentro de IPv6 (::ffff:1.2.3.4)
  const v4 = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = text.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array(Math.max(0, fill)).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.replace(/^0+(?=.)/, ""));
}

/** IPv4 de una dirección (también la que viene dentro de IPv6 ::ffff:) */
function ipv4Of(ip: string): string | null {
  const m = ip.match(/^(?:::ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  return m ? m[1] : null;
}

/**
 * ¿Las dos direcciones son del mismo internet? IPv4: la misma. IPv6: los
 * mismos primeros 4 grupos (/64): cada equipo de una casa tiene su propia
 * IPv6, pero todos comparten ese principio.
 */
export function sameNetwork(a: string | null | undefined, b: string | null | undefined) {
  const x = String(a || "").trim();
  const y = String(b || "").trim();
  if (!x || !y) return false;
  const x4 = ipv4Of(x);
  const y4 = ipv4Of(y);
  if (x4 || y4) return x4 === y4;
  const gx = ipv6Groups(x);
  const gy = ipv6Groups(y);
  return Boolean(gx && gy && gx.slice(0, 4).join(":") === gy.slice(0, 4).join(":"));
}
