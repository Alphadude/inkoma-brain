export const STORY_PUBLISHED = 'story.published';
export const CHAPTER_PUBLISHED = 'chapter.published';
export const STORY_UPDATED = 'story.updated';
export const STORY_UNPUBLISHED = 'story.unpublished';
export const STORY_DELETED = 'story.deleted';

export type StoryEventType =
  | typeof STORY_PUBLISHED
  | typeof CHAPTER_PUBLISHED
  | typeof STORY_UPDATED
  | typeof STORY_UNPUBLISHED
  | typeof STORY_DELETED;

export interface StoryEventPayload {
  storyId: string;
  title?: string;
  status?: string;
  chapterId?: string;
  chapterNumber?: number;
}
