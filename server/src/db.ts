import mongoose from 'mongoose';

/** Connects Mongoose to MongoDB using the given URI. */
export async function connectDb(uri: string): Promise<typeof mongoose> {
  return mongoose.connect(uri);
}

/** Disconnects Mongoose cleanly. */
export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}
