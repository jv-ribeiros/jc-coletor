// Web Push sem pacote de fora (o atualizador não instala dependências): RFC 8291 (cifra aes128gcm) + RFC 8292 (VAPID, ES256).
// O aviso passa pelo serviço de push do navegador (no Android, o do Google): o servidor precisa sair para a internet.
import crypto from "node:crypto";

export type Vapid = { x: string; y: string; d: string }; // chave P-256 em JWK (base64url)
export type Inscricao = { endpoint: string; p256dh: string; auth: string };

const hmac = (k: Buffer, d: Buffer) => crypto.createHmac("sha256", k).update(d).digest();
const b = (s: string) => Buffer.from(s, "base64url");

export function novaVapid(): Vapid {
  const jwk = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
  return { x: jwk.x!, y: jwk.y!, d: jwk.d! };
}
// chave pública no formato que o navegador pede (ponto não comprimido, 65 bytes)
export const publica = (v: Vapid) => Buffer.concat([Buffer.from([4]), b(v.x), b(v.y)]).toString("base64url");

// RFC 8291: a mensagem só o aparelho abre. "teste" fixa sal e chave efêmera (vetor do apêndice A da RFC).
export function cifrar(dados: Buffer, ins: Pick<Inscricao, "p256dh" | "auth">, teste?: { sal: Buffer; privada: Buffer }) {
  const ua = b(ins.p256dh), segredo = b(ins.auth), ecdh = crypto.createECDH("prime256v1");
  if (teste) ecdh.setPrivateKey(teste.privada); else ecdh.generateKeys();
  const as = ecdh.getPublicKey(), comum = ecdh.computeSecret(ua);
  const ikm = hmac(hmac(segredo, comum), Buffer.concat([Buffer.from("WebPush: info\0"), ua, as, Buffer.from([1])])).subarray(0, 32);
  const sal = teste?.sal || crypto.randomBytes(16), prk = hmac(sal, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "latin1")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "latin1")).subarray(0, 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([dados, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([sal, rs, Buffer.from([as.length]), as, cifrado]);
}

// RFC 8292: o serviço de push confere que fomos nós (a mesma chave com que o aparelho se inscreveu)
function jwt(v: Vapid, aud: string, sub: string) {
  const parte = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const corpo = `${parte({ typ: "JWT", alg: "ES256" })}.${parte({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })}`;
  const chave = crypto.createPrivateKey({ key: { kty: "EC", crv: "P-256", ...v }, format: "jwk" });
  return `${corpo}.${crypto.sign("sha256", Buffer.from(corpo), { key: chave, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

// 201 = o serviço aceitou. 404/410 = a inscrição não existe mais (app reinstalado, dados apagados).
export async function enviar(ins: Inscricao, msg: object, v: Vapid, o: { sub: string; topico?: string; ttl?: number }) {
  const r = await fetch(ins.endpoint, {
    method: "POST", signal: AbortSignal.timeout(15_000), body: cifrar(Buffer.from(JSON.stringify(msg)), ins),
    headers: { TTL: String(o.ttl ?? 4 * 3600), Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      Authorization: `vapid t=${jwt(v, new URL(ins.endpoint).origin, o.sub)}, k=${publica(v)}`, ...(o.topico ? { Topic: o.topico } : {}) },
  });
  return { status: r.status, ok: r.status >= 200 && r.status < 300, erro: r.ok ? "" : (await r.text().catch(() => "")).slice(0, 200) };
}
