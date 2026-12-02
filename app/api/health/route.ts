import mongoose from 'mongoose';
import { connection } from 'next/server';
import { connectToDatabase } from '@/lib/db/connect';

const HEALTH_TIMEOUT_MS = 2000;
const PING_MAX_TIME_MS = 1500;

async function checkDatabaseWithTimeout(): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const checkPromise = (async () => {
    await connectToDatabase();
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB database handle is not initialized.');
    }

    await db.admin().command({ ping: 1, maxTimeMS: PING_MAX_TIME_MS });
  })();

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error('Database health check timed out'));
    }, HEALTH_TIMEOUT_MS);
  });

  try {
    await Promise.race([checkPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function GET() {
  await connection();

  try {
    await checkDatabaseWithTimeout();

    return Response.json(
      {
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (error) {
    console.error(
      '[API: health]',
      error instanceof Error ? error.message : 'Database ping failed',
    );
    return Response.json(
      {
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
