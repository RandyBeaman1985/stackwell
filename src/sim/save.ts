// Save files: the state object as JSON, with version migration and full validation.
import type { GameState } from './types';
import { SAVE_VERSION, SaveError } from './types';
import { validateSave } from './validate';

export function serializeState(s: GameState): string {
  return JSON.stringify(s);
}

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Migrations from version N to N+1, keyed by N. Add an entry here whenever GameState changes shape;
 * a migration only adds what the new version needs (validation happens afterwards).
 */
export const MIGRATIONS: Record<number, Migration> = {
  // v2: civic commissions, graded Lantern Night, optional room tiers and lift upgrades (absent = 0)
  1: (raw) => {
    if (!Array.isArray(raw['commissions'])) raw['commissions'] = [];
    const ch = raw['charter'];
    if (isObj(ch)) {
      if (ch['festivalGrade'] === undefined) ch['festivalGrade'] = ch['festivalPassed'] === true ? 'silver' : 'none';
      if (ch['festivalTries'] === undefined) ch['festivalTries'] = ch['festivalScore'] !== null && ch['festivalScore'] !== undefined ? 1 : 0;
    }
    return raw;
  },
};

export function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  let v = raw['version'];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new SaveError('Save file is damaged at version: expected a whole number, got ' + (v === undefined ? 'nothing (missing)' : JSON.stringify(v)) + '.');
  if (v > SAVE_VERSION) throw new SaveError(`Save file is from a newer version of Stackwell (v${v}).`);
  let cur = raw;
  while (v < SAVE_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new SaveError(`No migration from save version ${v}.`);
    cur = m(cur);
    v++;
    cur['version'] = v;
  }
  return cur;
}

/** Validate every field's type and range and the references between objects. Throws SaveError. */
export function validateState(raw: Record<string, unknown>): GameState {
  return validateSave(raw);
}

export function parseSave(save: string): GameState {
  let raw: unknown;
  try {
    raw = JSON.parse(save);
  } catch {
    throw new SaveError('Save file is not valid JSON.');
  }
  if (!isObj(raw)) throw new SaveError('Save file is not a Stackwell save.');
  let migrated: Record<string, unknown>;
  try {
    migrated = migrate(raw);
  } catch (e) {
    if (e instanceof SaveError) throw e;
    throw new SaveError('Save file could not be upgraded: it is damaged.');
  }
  return validateState(migrated);
}
