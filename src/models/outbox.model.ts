import mongoose, { Document, Model, Schema } from 'mongoose';

export interface IOutbox extends Document {
  eventId: string;
  type: string;
  payload: Record<string, any>;
  attempts: number;
  processed: boolean;
  processedAt?: Date;
  lockedAt?: Date | null;
}

const OUTBOX_EVENT_TYPES = [
  'story.published',
  'chapter.published',
  'story.updated',
  'story.unpublished',
  'story.deleted',
];

const outboxSchema = new Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    type: {
      type: String,
      required: true,
      enum: OUTBOX_EVENT_TYPES,
      index: true,
    },
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    processed: {
      type: Boolean,
      default: false,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const Outbox: Model<IOutbox> = mongoose.model<IOutbox>('Outbox', outboxSchema);

export default Outbox;
