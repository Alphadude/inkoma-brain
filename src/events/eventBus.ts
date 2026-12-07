import { EventEmitter } from 'events';
import {
  STORY_PUBLISHED,
  CHAPTER_PUBLISHED,
  STORY_UPDATED,
  STORY_UNPUBLISHED,
  STORY_DELETED,
} from './types';
import { StoryEventPayload } from './types';

class StoryEventBus extends EventEmitter {
  emitStoryPublished(payload: StoryEventPayload): boolean {
    return this.emit(STORY_PUBLISHED, payload);
  }

  emitChapterPublished(payload: StoryEventPayload): boolean {
    return this.emit(CHAPTER_PUBLISHED, payload);
  }

  emitStoryUpdated(payload: StoryEventPayload): boolean {
    return this.emit(STORY_UPDATED, payload);
  }

  emitStoryUnpublished(payload: StoryEventPayload): boolean {
    return this.emit(STORY_UNPUBLISHED, payload);
  }

  emitStoryDeleted(payload: StoryEventPayload): boolean {
    return this.emit(STORY_DELETED, payload);
  }
}

const storyEventBus = new StoryEventBus();

export default storyEventBus;
