import fs from 'fs';
import path from 'path';

function readSecret(secretName: string): string {
  // 1. Check Docker Secrets (Production / Docker Compose)
  const dockerSecretPath = path.join('/run/secrets', secretName);
  if (fs.existsSync(dockerSecretPath)) {
    return fs.readFileSync(dockerSecretPath, 'utf8').trim();
  }

  // 2. Check local .secrets folder
  const localSecretPath = path.join(
    process.cwd(),
    '.secrets',
    `${secretName}.txt`,
  );
  if (fs.existsSync(localSecretPath)) {
    return fs.readFileSync(localSecretPath, 'utf8').trim();
  }

  // 3. Ultimate fallback to environment variables
  const envName = secretName.toUpperCase();
  return process.env[envName] || '';
}

export function getMongoUri(): string {
  // Allow full URI override if explicitly set in environment
  if (process.env.MONGODB_URI) {
    return process.env.MONGODB_URI;
  }

  const user = readSecret('db_username');
  const pass = readSecret('db_password');

  // Default to the Docker service name 'mongodb:27018'
  const host = process.env.MONGO_DATABASE_HOST || 'mongodb';
  const port = process.env.MONGO_DATABASE_PORT || '27018';
  const dbName = process.env.MONGO_DATABASE_NAME || 'pulse_db';

  if (!user || !pass) {
    throw new Error('Database credentials are not configured.');
  }

  return `mongodb://${user}:${pass}@${host}:${port}/${dbName}?authSource=admin`;
}
