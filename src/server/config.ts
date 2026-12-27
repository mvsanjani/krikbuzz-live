export interface ServerConfig {
  databaseUrl: string;
  jwtSecret: string;
  adminEmail: string;
  adminPassword: string;
  port: number;
  host: string;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): ServerConfig {
  const databaseUrl = environment.DATABASE_URL?.trim();
  const jwtSecret = environment.JWT_SECRET?.trim();
  const adminEmail = environment.ADMIN_EMAIL?.trim();
  const adminPassword = environment.ADMIN_PASSWORD?.trim();

  if (!databaseUrl) {
    throw new Error("Missing required environment variable: DATABASE_URL");
  }
  if (!jwtSecret) {
    throw new Error("Missing required environment variable: JWT_SECRET");
  }
  if (Buffer.byteLength(jwtSecret, "utf8") < 32) {
    throw new Error(
      "JWT_SECRET must contain at least 32 bytes"
    );
  }
  if (!adminEmail) {
    throw new Error("Missing required environment variable: ADMIN_EMAIL");
  }
  if (!adminPassword) {
    throw new Error("Missing required environment variable: ADMIN_PASSWORD");
  }
  if (adminPassword.length < 8) {
    throw new Error("ADMIN_PASSWORD must be at least 8 characters");
  }

  const rawPort = environment.PORT?.trim() || "3000";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port");
  }

  return {
    databaseUrl,
    jwtSecret,
    adminEmail,
    adminPassword,
    port,
    host: "0.0.0.0"
  };
}
