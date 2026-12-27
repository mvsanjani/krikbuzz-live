import jwt, { type JwtPayload } from "jsonwebtoken";

export interface AuthIdentity {
  id: string;
  role: "fan" | "admin";
}

export function signAuthToken(
  secret: string,
  identity: AuthIdentity
): string {
  return jwt.sign(
    {
      sub: identity.id,
      role: identity.role
    },
    secret,
    { expiresIn: "24h" }
  );
}

export function verifyAuthToken(
  secret: string,
  token: string
): AuthIdentity {
  const payload = jwt.verify(token, secret) as JwtPayload;
  if (
    typeof payload.sub !== "string" ||
    (payload.role !== "fan" && payload.role !== "admin")
  ) {
    throw new Error("Invalid JWT payload");
  }

  return {
    id: payload.sub,
    role: payload.role
  };
}
