import mongoose, { Schema, Document, Types } from 'mongoose';
import { baseSchemaOptions } from './_schemaOptions';

export interface IStrategyLeg {
  segment: 'FUTURE' | 'OPTION';
  callType: 'BUY' | 'SELL';
  expiry: string;
  optionType?: 'CE' | 'PE' | null;
  strikePrice?: number | null;
  lots: number;
  lotSize: number;
  entryPrice: number;
  cmpPrice?: number | null;
  exitPrice?: number | null;
}

export interface IStrategy extends Document {
  tenantId: Types.ObjectId;
  createdById?: Types.ObjectId | null;
  name: string;
  underlying: string;
  strategyType: string;
  tradeDuration: 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'WEEKLY' | 'MONTHLY';
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  maxProfit: string;
  maxLoss: string;
  requiredMargin: number;
  accessType: 'INCLUDED_IN_PLAN' | 'STANDALONE_PAID';
  includeAllPlans: boolean;
  includedPlanIds: Types.ObjectId[];
  price: number;
  validityDays: number;
  legs: IStrategyLeg[];
  rationale?: string;
  reportUrl?: string | null;
  status: 'DRAFT' | 'OPEN' | 'PARTIALLY_CLOSED' | 'CLOSED' | 'TARGET_HIT' | 'SL_HIT' | 'AVOIDED';
  closeMode?: 'FULLY_CLOSED' | 'PARTIALLY_CLOSED' | 'AVOID_SIGNAL' | null;
  closeOutcome?: 'MAX_PROFIT' | 'MAX_LOSS' | 'AVOID' | null;
  closeRemark?: string;
  closedAt?: Date | null;
  totalPnl: number;
  totalPnlPercent: number;
  createdAt: Date;
  updatedAt: Date;
}

const StrategyLegSchema = new Schema<IStrategyLeg>(
  {
    segment: { type: String, enum: ['FUTURE', 'OPTION'], required: true },
    callType: { type: String, enum: ['BUY', 'SELL'], required: true },
    expiry: { type: String, required: true, trim: true },
    optionType: { type: String, enum: ['CE', 'PE', null], default: null },
    strikePrice: { type: Number, default: null },
    lots: { type: Number, required: true, min: 1 },
    lotSize: { type: Number, default: 1, min: 1 },
    entryPrice: { type: Number, required: true, min: 0 },
    cmpPrice: { type: Number, default: null },
    exitPrice: { type: Number, default: null }
  },
  { _id: false }
);

export const StrategySchema = new Schema<IStrategy>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, required: true, trim: true },
    underlying: { type: String, required: true, trim: true, uppercase: true },
    strategyType: { type: String, required: true, trim: true },
    tradeDuration: {
      type: String,
      enum: ['INTRADAY', 'SWING', 'POSITIONAL', 'WEEKLY', 'MONTHLY'],
      default: 'INTRADAY'
    },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
    maxProfit: { type: String, default: '0' },
    maxLoss: { type: String, default: '0' },
    requiredMargin: { type: Number, default: 50000 },
    accessType: { type: String, enum: ['INCLUDED_IN_PLAN', 'STANDALONE_PAID'], default: 'INCLUDED_IN_PLAN' },
    includeAllPlans: { type: Boolean, default: false },
    includedPlanIds: [{ type: Schema.Types.ObjectId, ref: 'Plan' }],
    price: { type: Number, default: 0 },
    validityDays: { type: Number, default: 30 },
    legs: { type: [StrategyLegSchema], default: [] },
    rationale: { type: String, default: '' },
    reportUrl: { type: String, default: null },
    status: {
      type: String,
      enum: ['DRAFT', 'OPEN', 'PARTIALLY_CLOSED', 'CLOSED', 'TARGET_HIT', 'SL_HIT', 'AVOIDED'],
      default: 'OPEN'
    },
    closeMode: { type: String, enum: ['FULLY_CLOSED', 'PARTIALLY_CLOSED', 'AVOID_SIGNAL', null], default: null },
    closeOutcome: { type: String, enum: ['MAX_PROFIT', 'MAX_LOSS', 'AVOID', null], default: null },
    closeRemark: { type: String, default: '' },
    closedAt: { type: Date, default: null },
    totalPnl: { type: Number, default: 0 },
    totalPnlPercent: { type: Number, default: 0 }
  },
  { ...baseSchemaOptions, collection: 'Strategy' }
);

export const Strategy =
  mongoose.models.Strategy || mongoose.model<IStrategy>('Strategy', StrategySchema, 'Strategy');

export interface IStrategySubscription extends Document {
  tenantId: Types.ObjectId;
  clientId: Types.ObjectId;
  strategyId: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  amountPaid: number;
  status: 'ACTIVE' | 'EXPIRED';
  source?: 'PLAN' | 'STANDALONE';
  planId?: Types.ObjectId | null;
  paymentRef?: string;
}

export const StrategySubscriptionSchema = new Schema<IStrategySubscription>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    strategyId: { type: Schema.Types.ObjectId, ref: 'Strategy', required: true },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date, required: true },
    amountPaid: { type: Number, default: 0 },
    status: { type: String, enum: ['ACTIVE', 'EXPIRED'], default: 'ACTIVE' },
    source: { type: String, enum: ['PLAN', 'STANDALONE'], default: 'PLAN' },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', default: null },
    paymentRef: { type: String, default: '' }
  },
  { ...baseSchemaOptions, collection: 'StrategySubscription' }
);

export const StrategySubscription =
  mongoose.models.StrategySubscription ||
  mongoose.model<IStrategySubscription>('StrategySubscription', StrategySubscriptionSchema, 'StrategySubscription');
