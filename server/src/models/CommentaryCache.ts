import mongoose, { Schema, type Document } from 'mongoose';

export interface CommentaryCacheDocument extends Document {
  key: string;
  line: string;
  createdAt: Date;
}

const commentaryCacheSchema = new Schema<CommentaryCacheDocument>(
  {
    key: { type: String, required: true, unique: true },
    line: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const CommentaryCacheModel = mongoose.model<CommentaryCacheDocument>(
  'CommentaryCache',
  commentaryCacheSchema,
);
