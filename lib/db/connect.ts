import mongoose from 'mongoose';
import { getMongoUri } from '@/lib/db/config';

// Define the global cache object shape
declare global {
  var mongooseConnection: {
    conn: mongoose.Connection | null;
    promise: Promise<mongoose.Connection> | null;
  };
}

// Initialize the cache
let cached = global.mongooseConnection;

if (!cached) {
  cached = global.mongooseConnection = { conn: null, promise: null };
}

export async function connectToDatabase() {
  if (cached.conn && cached.conn.readyState === 1) {
    return cached.conn;
  }

  if (cached.conn && cached.conn.readyState !== 1) {
    cached.conn = null;
  }

  if (!cached.promise) {
    const uri = getMongoUri();

    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        dbName: process.env.MONGO_DATABASE_NAME || 'pulse_db',
      })
      .then((mongooseInstance) => {
        return mongooseInstance.connection;
      });
  }

  const pendingPromise = cached.promise;

  try {
    cached.conn = await pendingPromise;
  } catch (e) {
    if (cached.promise === pendingPromise) {
      cached.promise = null;
    }
    throw e;
  }

  return cached.conn;
}
