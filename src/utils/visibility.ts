import { Types } from 'mongoose';
import User from '../models/user.model';

/**
 * Returns IDs of all suspended/blocked user accounts (indexed lookup).
 */
export const getSuspendedAuthorIds = async (): Promise<Types.ObjectId[]> => {
  return User.find({ isSuspended: true }).distinct('_id');
};

/**
 * Returns a MongoDB filter excluding suspended stories and stories
 * authored by suspended/blocked users.
 */
export const getPublicStoryVisibilityFilter = async (): Promise<Record<string, any>> => {
  const suspendedAuthorIds = await getSuspendedAuthorIds();
  if (suspendedAuthorIds.length === 0) {
    return { isSuspended: { $ne: true } };
  }
  return {
    isSuspended: { $ne: true },
    author: { $nin: suspendedAuthorIds },
  };
};
