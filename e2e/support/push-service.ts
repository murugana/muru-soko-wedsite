/**
 * A local stand-in for a browser push service (FCM / Apple / Mozilla): an HTTPS server that records what the
 * app's web-push sender POSTs to a subscription endpoint, and can decrypt it (RFC 8291 aes128gcm) with the
 * subscription's private key. The e2e server trusts its self-signed cert via NODE_EXTRA_CA_CERTS
 * (e2e/start-server.mjs).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import type { AddressInfo } from "node:net";

const require = createRequire(import.meta.url);
// Transitive dependency of web-push (same library the server uses to encrypt).
const ece = require("http_ece") as { decrypt: (buf: Buffer, params: Record<string, unknown>) => Buffer };

export interface ReceivedPush {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export interface PushService {
  origin: string;
  received: ReceivedPush[];
  /** Status to answer with (201 by default; 410 simulates an expired subscription). */
  respondWith: number;
  close: () => Promise<void>;
}

export async function startPushService(): Promise<PushService> {
  const dir = path.join(process.cwd(), "e2e/support");
  const received: ReceivedPush[] = [];
  const svc: PushService = { origin: "", received, respondWith: 201, close: async () => {} };
  const server = https.createServer(
    { key: fs.readFileSync(path.join(dir, "push-service.key.pem")), cert: fs.readFileSync(path.join(dir, "push-service.cert.pem")) },
    (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        received.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) });
        res.statusCode = svc.respondWith;
        res.end();
      });
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  svc.origin = `https://localhost:${(server.address() as AddressInfo).port}`;
  svc.close = () => new Promise((resolve) => server.close(() => resolve()));
  return svc;
}

/** Decrypt an aes128gcm push body with the subscriber's private key (JWK) and auth secret (base64url). */
export function decryptPush(body: Buffer, privateJwk: JsonWebKey, authSecret: string): string {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(privateJwk.d!, "base64url"));
  return ece.decrypt(body, { version: "aes128gcm", privateKey: ecdh, authSecret }).toString("utf8");
}
