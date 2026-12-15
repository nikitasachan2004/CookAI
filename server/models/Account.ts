import mongoose, { Schema, Document } from 'mongoose';
import type { Goal } from '../types.js';

export type UserRole = 'user' | 'admin';

export interface IUserProfile {
  name: string;
  goal: Goal;
  equipment: string[];
}

export interface IAccount extends Document {
  email: string;
  passwordHash: string;
  role: UserRole;
  profile?: IUserProfile;
  createdAt: Date;
}

const AccountSchema = new Schema<IAccount>({
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  profile: {
    name: { type: String },
    goal: { type: String, enum: ['balanced', 'healthy', 'weight-loss', 'high-protein'] },
    equipment: { type: [String], default: [] },
  },
  createdAt: { type: Date, default: Date.now },
});

export const AccountModel = mongoose.model<IAccount>('Account', AccountSchema);
