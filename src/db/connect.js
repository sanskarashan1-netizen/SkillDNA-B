import mongoose from 'mongoose';

let memoryServer = null;

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  let uri = process.env.MONGODB_URI?.trim();

  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create({
      instance: {
        dbName: 'skilldna',
      },
    });
    uri = memoryServer.getUri();
    console.log('MONGODB_URI not set — running local MongoMemoryServer for development.');
  }

  await mongoose.connect(uri, {
    dbName: process.env.MONGODB_DB || 'skilldna',
  });
  console.log('Connected to MongoDB via Mongoose.');
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
