import mongoose, { Schema, Document, Types } from 'mongoose';
import { baseSchemaOptions } from './_schemaOptions';

export interface IBasketConstituent {
  symbol: string;
  companyName?: string;
  weightPercent: number;
  action: 'BUY' | 'HOLD' | 'SELL';
  suggestedPrice?: number | null;
  cmpPrice?: number | null;
  entryPrice?: number | null;
  targetPrice?: number | null;
  stopLoss?: number | null;
}

export interface IBasket extends Document {
  tenantId: Types.ObjectId;
  createdById?: Types.ObjectId | null;
  name: string;
  description?: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  rebalanceFrequency: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'CUSTOM';
  minInvestment: number;
  accessType: 'INCLUDED_IN_PLAN' | 'STANDALONE_PAID';
  includeAllPlans?: boolean;
  includedPlanIds: Types.ObjectId[];
  price: number;
  validityDays: number;
  constituents: IBasketConstituent[];
  rationale?: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  currentVersion?: number;
  lastRebalancedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ConstituentSchema = new Schema<IBasketConstituent>(
  {
    symbol: { type: String, required: true, trim: true, uppercase: true },
    companyName: { type: String, default: '' },
    weightPercent: { type: Number, required: true, min: 0, max: 100 },
    action: { type: String, enum: ['BUY', 'HOLD', 'SELL'], default: 'BUY' },
    suggestedPrice: { type: Number, default: null },
    cmpPrice: { type: Number, default: null },
    entryPrice: { type: Number, default: null },
    targetPrice: { type: Number, default: null },
    stopLoss: { type: Number, default: null }
  },
  { _id: false }
);

export const BasketSchema = new Schema<IBasket>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
    rebalanceFrequency: { type: String, enum: ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'CUSTOM'], default: 'MONTHLY' },
    minInvestment: { type: Number, default: 10000 },
    accessType: { type: String, enum: ['INCLUDED_IN_PLAN', 'STANDALONE_PAID'], default: 'INCLUDED_IN_PLAN' },
    includeAllPlans: { type: Boolean, default: false },
    includedPlanIds: [{ type: Schema.Types.ObjectId, ref: 'Plan' }],
    price: { type: Number, default: 0 },
    validityDays: { type: Number, default: 30 },
    constituents: { type: [ConstituentSchema], default: [] },
    rationale: { type: String, default: '' },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'], default: 'DRAFT' },
    currentVersion: { type: Number, default: 1 },
    lastRebalancedAt: { type: Date, default: null }
  },
  { ...baseSchemaOptions, collection: 'Basket' }
);

export const Basket =
  mongoose.models.Basket || mongoose.model<IBasket>('Basket', BasketSchema, 'Basket');

export interface IBasketRebalanceLog extends Document {
  tenantId: Types.ObjectId;
  basketId: Types.ObjectId;
  version: number;
  rebalanceDate: Date;
  constituents: IBasketConstituent[];
  rationale?: string;
  updatedById?: Types.ObjectId | null;
}

export const BasketRebalanceLogSchema = new Schema<IBasketRebalanceLog>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    basketId: { type: Schema.Types.ObjectId, ref: 'Basket', required: true },
    version: { type: Number, default: 1 },
    rebalanceDate: { type: Date, default: Date.now },
    constituents: { type: [ConstituentSchema], default: [] },
    rationale: { type: String, default: '' },
    updatedById: { type: Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { ...baseSchemaOptions, collection: 'BasketRebalanceLog' }
);

export const BasketRebalanceLog =
  mongoose.models.BasketRebalanceLog ||
  mongoose.model<IBasketRebalanceLog>('BasketRebalanceLog', BasketRebalanceLogSchema, 'BasketRebalanceLog');

export interface IBasketSubscription extends Document {
  tenantId: Types.ObjectId;
  clientId: Types.ObjectId;
  basketId: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  amountPaid: number;
  status: 'ACTIVE' | 'EXPIRED';
  source?: 'PLAN' | 'STANDALONE';
  planId?: Types.ObjectId | null;
  subscriptionId?: Types.ObjectId | null;
  paymentRef?: string | null;
}

export const BasketSubscriptionSchema = new Schema<IBasketSubscription>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    basketId: { type: Schema.Types.ObjectId, ref: 'Basket', required: true },
    startDate: { type: Date, default: Date.now },
    endDate: { type: Date, required: true },
    amountPaid: { type: Number, default: 0 },
    status: { type: String, enum: ['ACTIVE', 'EXPIRED'], default: 'ACTIVE' },
    source: { type: String, enum: ['PLAN', 'STANDALONE'], default: 'STANDALONE' },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', default: null },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null },
    paymentRef: { type: String, default: null }
  },
  { ...baseSchemaOptions, collection: 'BasketSubscription' }
);

export const BasketSubscription =
  mongoose.models.BasketSubscription ||
  mongoose.model<IBasketSubscription>('BasketSubscription', BasketSubscriptionSchema, 'BasketSubscription');

export interface IClientPortfolioHolding {
  symbol: string;
  companyName?: string;
  weightPercent: number;
  qty: number;
  avgBuyPrice: number;
  investedAmount: number;
}

export interface IClientPortfolioOrder {
  symbol: string;
  action: 'BUY' | 'SELL' | 'HOLD';
  oldQty: number;
  newQty: number;
  diffQty: number;
  price: number;
  value: number;
}

export interface IClientPortfolioVersionSnapshot {
  version: number;
  appliedAt: Date;
  investedAmount: number;
  portfolioValueAtApply: number;
  cashBalance: number;
  pnlAmount: number;
  pnlPercent: number;
  orders: IClientPortfolioOrder[];
}

export interface IClientBasketPortfolio extends Document {
  tenantId: Types.ObjectId;
  clientId: Types.ObjectId;
  basketId: Types.ObjectId;
  mode: 'PAPER' | 'DEMAT';
  dematBroker?: string | null;
  initialCapital: number;
  actualInvested: number;
  cashBalance: number;
  appliedVersion: number;
  holdings: IClientPortfolioHolding[];
  versionSnapshots: IClientPortfolioVersionSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

const HoldingSchema = new Schema<IClientPortfolioHolding>(
  {
    symbol: { type: String, required: true, trim: true, uppercase: true },
    companyName: { type: String, default: '' },
    weightPercent: { type: Number, default: 0 },
    qty: { type: Number, default: 0 },
    avgBuyPrice: { type: Number, default: 0 },
    investedAmount: { type: Number, default: 0 }
  },
  { _id: false }
);

const OrderSchema = new Schema<IClientPortfolioOrder>(
  {
    symbol: { type: String, required: true, trim: true, uppercase: true },
    action: { type: String, enum: ['BUY', 'SELL', 'HOLD'], default: 'BUY' },
    oldQty: { type: Number, default: 0 },
    newQty: { type: Number, default: 0 },
    diffQty: { type: Number, default: 0 },
    price: { type: Number, default: 0 },
    value: { type: Number, default: 0 }
  },
  { _id: false }
);

const VersionSnapshotSchema = new Schema<IClientPortfolioVersionSnapshot>(
  {
    version: { type: Number, required: true },
    appliedAt: { type: Date, default: Date.now },
    investedAmount: { type: Number, default: 0 },
    portfolioValueAtApply: { type: Number, default: 0 },
    cashBalance: { type: Number, default: 0 },
    pnlAmount: { type: Number, default: 0 },
    pnlPercent: { type: Number, default: 0 },
    orders: { type: [OrderSchema], default: [] }
  },
  { _id: false }
);

export const ClientBasketPortfolioSchema = new Schema<IClientBasketPortfolio>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    basketId: { type: Schema.Types.ObjectId, ref: 'Basket', required: true },
    mode: { type: String, enum: ['PAPER', 'DEMAT'], default: 'PAPER' },
    dematBroker: { type: String, default: null },
    initialCapital: { type: Number, default: 0 },
    actualInvested: { type: Number, default: 0 },
    cashBalance: { type: Number, default: 0 },
    appliedVersion: { type: Number, default: 1 },
    holdings: { type: [HoldingSchema], default: [] },
    versionSnapshots: { type: [VersionSnapshotSchema], default: [] }
  },
  { ...baseSchemaOptions, collection: 'ClientBasketPortfolio' }
);

export const ClientBasketPortfolio =
  mongoose.models.ClientBasketPortfolio ||
  mongoose.model<IClientBasketPortfolio>('ClientBasketPortfolio', ClientBasketPortfolioSchema, 'ClientBasketPortfolio');
