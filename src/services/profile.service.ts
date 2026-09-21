import { pool } from '../db/pool.js';
import type {
  SkinConcern,
  SkinProfile,
  SkinSensitivity,
  SkinType,
} from '../domain/skin-profile.js';

type SkinProfileRow = {
  skin_type: SkinType;
  sensitivity: SkinSensitivity;
  main_concerns: SkinConcern[];
  ingredients_to_avoid: string[];
};

function ingredientsForStorage(value: string): string[] {
  return [...new Set(value.split(',').map((ingredient) => ingredient.trim()).filter(Boolean))];
}

function toSkinProfile(row: SkinProfileRow): SkinProfile {
  return {
    skinType: row.skin_type,
    sensitivity: row.sensitivity,
    concerns: row.main_concerns,
    ingredientsToAvoid: row.ingredients_to_avoid.join(', '),
  };
}

export async function getSkinProfile(userId: string): Promise<SkinProfile | null> {
  const result = await pool.query<SkinProfileRow>(
    `
      SELECT skin_type, sensitivity, main_concerns, ingredients_to_avoid
      FROM skin_profiles
      WHERE user_id = $1
    `,
    [userId],
  );
  const row = result.rows[0];
  return row ? toSkinProfile(row) : null;
}

export async function upsertSkinProfile(
  userId: string,
  profile: SkinProfile,
): Promise<SkinProfile> {
  const result = await pool.query<SkinProfileRow>(
    `
      INSERT INTO skin_profiles (
        user_id, skin_type, sensitivity, main_concerns, ingredients_to_avoid
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id) DO UPDATE
      SET skin_type = EXCLUDED.skin_type,
          sensitivity = EXCLUDED.sensitivity,
          main_concerns = EXCLUDED.main_concerns,
          ingredients_to_avoid = EXCLUDED.ingredients_to_avoid,
          updated_at = now()
      RETURNING skin_type, sensitivity, main_concerns, ingredients_to_avoid
    `,
    [
      userId,
      profile.skinType,
      profile.sensitivity,
      profile.concerns,
      ingredientsForStorage(profile.ingredientsToAvoid),
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Skin profile upsert returned no row');
  return toSkinProfile(row);
}
