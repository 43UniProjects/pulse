import mongoose from 'mongoose';
import { connection } from 'next/server';
import { connectToDatabase } from '@/lib/db/connect';

export async function GET() {
  await connection();

  try {
    await connectToDatabase();
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB database handle is not initialized.');
    }

    await db.admin().ping();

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
