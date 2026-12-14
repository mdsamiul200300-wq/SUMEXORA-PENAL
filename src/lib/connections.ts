import "server-only";
import { db } from "@/db";
import { projectConnections } from "@/db/schema";
import { encrypt, randomToken, sha256 } from "./crypto";

export const DEFAULT_SCOPES = ["project:read", "users:sync", "users:ban", "notifications:send", "activity:read", "settings:write", "commands:execute"];

export function newCredentials() {
  const accessToken = `sat_${randomToken(30)}`;
  const privateKey = `sk_${randomToken(36)}`;
  return {
    projectKey: `prj_${randomToken(12).replace(/[-_]/g, "x")}`,
    publicKey: `pk_${randomToken(18)}`,
    accessToken,
    privateKey,
    stored: {
      accessTokenHash: sha256(accessToken),
      accessTokenPrefix: accessToken.slice(0, 10),
      privateKeyEnc: encrypt(privateKey),
      privateKeyPrefix: privateKey.slice(0, 8),
    },
  };
}

export async function createConnection(name: string, projectId: string | null, providerLabel: string | null, scopes = DEFAULT_SCOPES) {
  const cr = newCredentials();
  const [row] = await db.insert(projectConnections).values({
    name, projectId, projectKey: cr.projectKey, publicKey: cr.publicKey, providerLabel, scopes, status: "pending", ...cr.stored,
  }).returning();
  return { connection: row, secrets: { projectId: cr.projectKey, publicKey: cr.publicKey, accessToken: cr.accessToken, privateKey: cr.privateKey } };
}
