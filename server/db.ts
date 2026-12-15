import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { recipes } from './data.js';
import { RecipeModel } from './models/Recipe.js';

// Prevent NoSQL operator injection ($gt, $ne, etc.) in Mongoose query filters.
mongoose.set('sanitizeFilter', true);

export async function connectDB() {
  const uri = process.env.MONGODB_URI;
  const isProd = process.env.NODE_ENV === 'production';

  if (!uri) {
    if (isProd) {
      throw new Error('FATAL: MONGODB_URI must be set in production.');
    }
    console.warn('MONGODB_URI is not set in .env. Falling back to in-memory database.');
    return startMemoryDB();
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log('MongoDB connected');
  } catch (err) {
    if (isProd) {
      throw new Error(`FATAL: Failed to connect to MongoDB in production: ${(err as Error).message}`);
    }
    console.warn(`Failed to connect to MongoDB Atlas: ${(err as Error).message}`);
    console.log('Falling back to in-memory database for local development...');
    await startMemoryDB();
  }
}

async function startMemoryDB() {
  const mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  console.log('In-memory MongoDB connected');

  const count = await RecipeModel.countDocuments();
  if (count === 0) {
    console.log('Seeding memory database with initial recipes...');
    for (const recipe of recipes) {
      const { id, ...rest } = recipe;
      await RecipeModel.updateOne(
        { _id: id },
        { $set: rest },
        { upsert: true }
      );
    }
  }
}
