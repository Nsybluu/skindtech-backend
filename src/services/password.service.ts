import { argon2id, hash, verify } from 'argon2';

const hashOptions = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

const dummyPasswordHash =
  '$argon2id$v=19$m=19456,p=1,t=2$opuhkWJyqlPyBNbAwwISLw$MGzdFieU5gb2qaOKKzUKvMK7ZMIhPQG11xLIfIclqUY';

export function hashPassword(password: string): Promise<string> {
  return hash(password, hashOptions);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}

export function performDummyPasswordCheck(password: string): Promise<boolean> {
  return verify(dummyPasswordHash, password);
}
