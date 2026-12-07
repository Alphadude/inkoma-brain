import mongoose, { Document, Model, Schema } from 'mongoose';

export interface IUserRecommendation extends Document {
  userId: string;
  recommendations: { storyId: string; score: number }[];
  dismissedStoryIds: string[];
  explorationStoryIds: string[];
  updatedAt: Date;
}

const userRecommendationSchema = new Schema(
  {
    userId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    recommendations: [
      {
        storyId: { type: String, required: true },
        score: { type: Number, default: 0 },
      },
    ],
    dismissedStoryIds: {
      type: [String],
      default: [],
    },
    explorationStoryIds: {
      type: [String],
      default: [],
    },
  },
  { timestamps: true }
);

const UserRecommendation: Model<IUserRecommendation> =
  mongoose.model<IUserRecommendation>('UserRecommendation', userRecommendationSchema);

export default UserRecommendation;
