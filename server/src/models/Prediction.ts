import mongoose, { Schema, type Document } from 'mongoose';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionDocument extends Document {
  userId: mongoose.Types.ObjectId;
  userName: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  /** 1-indexed over number (1..20). */
  over: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}

const predictionSchema = new Schema<PredictionDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true, trim: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    pointsAwarded: { type: Number, default: null },
    scoredAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

predictionSchema.index(
  { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true },
);
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, scoredAt: 1 });

export const PredictionModel = mongoose.model<PredictionDocument>('Prediction', predictionSchema);
