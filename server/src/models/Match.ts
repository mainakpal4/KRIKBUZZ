import mongoose, { Schema, type Document } from 'mongoose';

export interface MatchDocument extends Document {
  matchId: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAPlayers: string[];
  teamBPlayers: string[];
  status: 'live' | 'completed';
  currentCycle: number;
  lastSeq: number;
  oversLimit: number;
  updatedAt: Date;
}

const matchSchema = new Schema<MatchDocument>(
  {
    matchId: { type: String, required: true, unique: true, trim: true },
    title: { type: String, required: true },
    teamA: { type: String, required: true },
    teamB: { type: String, required: true },
    teamAPlayers: { type: [String], required: true },
    teamBPlayers: { type: [String], required: true },
    status: { type: String, enum: ['live', 'completed'], default: 'live', required: true },
    currentCycle: { type: Number, default: 1, required: true },
    lastSeq: { type: Number, default: 0, required: true },
    oversLimit: { type: Number, default: 20, required: true },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);

export const MatchModel = mongoose.model<MatchDocument>('Match', matchSchema);
