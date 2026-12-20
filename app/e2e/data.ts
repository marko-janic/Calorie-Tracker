import type { EntryInput, ProfileInput } from '../src/domain/types';

/** The frozen "now" of every test: a Saturday, noon in Vienna (UTC+1, before the clocks change). */
export const NOW = new Date('2026-03-14T12:00:00+01:00');

const eatenAt = (time: string) => `2026-03-14T${time}:00+01:00`;

const none = { proteinG: null, carbsG: null, fatG: null, fibreG: null, portionSize: null, portionUnit: null, notes: null };

/** A full day: every meal, one entry with unknown macros and one with a note and a quantity. */
export const DUMMY_ENTRIES: EntryInput[] = [
  { ...none, name: 'Porridge with berries', kcal: 380, proteinG: 14, carbsG: 62, fatG: 8, fibreG: 9, quantity: 1, portionSize: 250, portionUnit: 'g', mealType: null, eatenAt: eatenAt('07:45') },
  { ...none, name: 'Coffee with oat milk', kcal: 60, proteinG: 1, carbsG: 8, fatG: 2, quantity: 2, mealType: 'breakfast', eatenAt: eatenAt('08:30') },
  { ...none, name: 'Chicken wrap', kcal: 520, proteinG: 34, carbsG: 48, fatG: 20, fibreG: 5, quantity: 1, mealType: null, eatenAt: eatenAt('12:10'), notes: 'From the canteen' },
  { ...none, name: 'Apple', kcal: 95, carbsG: 25, fibreG: 4, quantity: 1, mealType: 'snack', eatenAt: eatenAt('15:30') },
  { ...none, name: 'Salmon with rice', kcal: 640, proteinG: 42, carbsG: 70, fatG: 21, fibreG: 3, quantity: 1, portionSize: 350, portionUnit: 'g', mealType: null, eatenAt: eatenAt('19:00') }
];

export const DUMMY_PROFILE: ProfileInput = {
  sex: 'male',
  birthYear: 1990,
  heightCm: 180,
  weightKg: 80,
  bodyFatPercent: null,
  activityLevel: 'moderate',
  goalKgPerWeek: 0,
  targets: { kcal: 2400, proteinG: 150, carbsG: 280, fatG: 80, fibreG: 30 }
};

/** What an AI chat answers to the import prompt. */
export const AI_ANSWER = JSON.stringify(
  {
    schemaVersion: 1,
    items: [
      { name: 'Greek yogurt with honey', kcal: 210, protein_g: 12, carbs_g: 24, fat_g: 7, fibre_g: 0, portionSize: 200, portionUnit: 'g', mealType: 'breakfast', notes: null },
      { name: 'Banana', kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0.4, fibre_g: 3.1, portionSize: null, portionUnit: null, mealType: 'snack', notes: 'Medium size' }
    ]
  },
  null,
  2
);
