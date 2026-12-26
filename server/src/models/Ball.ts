import mongoose, { Schema, type Document } from 'mongoose';

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';

export interface BallData {
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  /** 1-indexed over number (1..20). */
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  dismissedPlayer: string | null;
  commentary: string;
  createdAt?: Date;
}

export interface BallDocument extends Document, Omit<BallData, 'createdAt'> {
  createdAt: Date;
}

const ballSchema = new Schema<BallDocument>(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    seq: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    ballInOver: { type: Number, required: true, min: 0, max: 6 },
    batter: { type: String, required: true },
    nonStriker: { type: String, required: true },
    bowler: { type: String, required: true },
    runsBatter: { type: Number, required: true, min: 0 },
    runsExtras: { type: Number, required: true, min: 0 },
    totalRuns: { type: Number, required: true, min: 0 },
    extraType: {
      type: String,
      enum: ['none', 'wide', 'noball', 'bye', 'legbye'],
      default: 'none',
      required: true,
    },
    isLegal: { type: Boolean, required: true },
    isWicket: { type: Boolean, default: false, required: true },
    wicketKind: { type: String, default: null },
    dismissedPlayer: { type: String, default: null },
    commentary: { type: String, default: '', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1 });

export const BallModel = mongoose.model<BallDocument>('Ball', ballSchema);
