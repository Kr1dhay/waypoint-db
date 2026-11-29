// One instance of each profile, looked up by kind.
//
// Profiles are stateless — everything a turn needs travels in the
// BookTurnContext — so a single shared instance per kind is correct and
// saves rebuilding them on every question.
import type { BookKind } from '../../../../shared/book-types';
import type { BookProfile } from './BookProfile';
import { PythonBookProfile } from './PythonBookProfile';
import { SafetyBookProfile } from './SafetyBookProfile';

const PROFILES: Record<BookKind, BookProfile> = {
  safety: new SafetyBookProfile(),
  python: new PythonBookProfile(),
};

export function profileFor(kind: BookKind): BookProfile {
  return PROFILES[kind];
}
