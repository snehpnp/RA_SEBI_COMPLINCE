import mongoose, { Schema, Document, Types } from 'mongoose';
import { baseSchemaOptions } from './_schemaOptions';

export interface IPlatformPlanRequest extends Document {
  _id: Types.ObjectId;
  id: string;
  tenantId?: Types.ObjectId | string | null;
  companyName: string;
  companyEmail?: string;
  companyDomain?: string;
  requestedByName?: string;
  requestedByEmail?: string;
  planId: Types.ObjectId;
  planName: string;
  planCode?: string;
  price: number;
  durationDays: number;
  maxActiveClients: number;
  remarks?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason?: string;
  reviewedAt?: Date;
  reviewedBy?: string;
  subscriptionId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const PlatformPlanRequestSchema = new Schema<IPlatformPlanRequest>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'AllCompany', default: null, index: true },
    companyName: { type: String, required: true, trim: true },
    companyEmail: { type: String, default: '' },
    companyDomain: { type: String, default: '' },
    requestedByName: { type: String, default: '' },
    requestedByEmail: { type: String, default: '' },
    planId: { type: Schema.Types.ObjectId, ref: 'PlatformPlan', required: true },
    planName: { type: String, required: true },
    planCode: { type: String, default: '' },
    price: { type: Number, default: 0 },
    durationDays: { type: Number, default: 30 },
    maxActiveClients: { type: Number, default: 0 },
    remarks: { type: String, default: '' },
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
    rejectionReason: { type: String, default: '' },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: String, default: '' },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'TenantSubscription', default: null }
  },
  { ...baseSchemaOptions, collection: 'PlatformPlanRequest' }
);

export const PlatformPlanRequest =
  mongoose.models.PlatformPlanRequest ||
  mongoose.model<IPlatformPlanRequest>('PlatformPlanRequest', PlatformPlanRequestSchema, 'PlatformPlanRequest');
export default PlatformPlanRequest;
