import mongoose, { Schema, Document } from 'mongoose';

export type SecurityEventType =
  | 'FAILED_LOGIN'
  | 'SECURITY_ALERT'
  | 'ADMIN_ACCESS_DENIED'
  | 'PASSWORD_RESET_REQUEST'
  | 'PASSWORD_RESET_USED';

export interface ISecurityEvent extends Document {
  type: SecurityEventType;
  email?: string;
  ip: string;
  userAgent: string;
  details: string;
  createdAt: Date;
}

const SecurityEventSchema = new Schema<ISecurityEvent>({
  type: {
    type: String,
    required: true,
    enum: ['FAILED_LOGIN', 'SECURITY_ALERT', 'ADMIN_ACCESS_DENIED', 'PASSWORD_RESET_REQUEST', 'PASSWORD_RESET_USED'],
  },
  email: { type: String, lowercase: true },
  ip: { type: String, required: true },
  userAgent: { type: String, default: 'unknown' },
  details: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, index: { expires: 30 * 24 * 3600 } },
});

export const SecurityEventModel = mongoose.model<ISecurityEvent>('SecurityEvent', SecurityEventSchema);
