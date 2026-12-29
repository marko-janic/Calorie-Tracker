import { AIItem, generateJSONSchema } from './schema';

export interface PromptOptions {
  /** Photos are attached to the request: the model identifies the food in them. */
  withPhotos?: boolean;
  /** The user checked a first estimate and asks for a correction. The photos are not sent again. */
  refinement?: { items: AIItem[]; instruction: string };
}

/**
 * Build the AI import prompt.
 *
 * Per section 10.3, this is the built-in prompt (not editable in v1).
 * It includes instructions, the JSON Schema, and the user's description.
 * A refinement adds the current estimate and the user's correction, so one request is enough and
 * the numbers the user already edited are part of it.
 */
export function buildPrompt(description?: string, options: PromptOptions = {}): string {
  const schema = generateJSONSchema();
  const schemaJson = JSON.stringify(schema, null, 2);
  const { refinement } = options;
  const task = refinement
    ? 'You already estimated the food and drinks under "What I ate" at the end of this message. The user checked the "Current estimate" and asks for a correction. Apply the "Correction from the user" and change only what it affects: when an amount changes, scale kcal and all macros of that item together, and keep the other items as they are. Reply with the complete corrected list, including the items that did not change. Leave out an item the correction removes, and add an item for food the correction adds. Believe the user over your earlier estimate.'
    : options.withPhotos
      ? 'Identify the food and drinks in the attached photos and estimate them. If a description is given under "What I ate" at the end of this message, use it together with the photos, e.g. for amounts and ingredients that are not visible. If a photo shows a nutrition label, use its values. Write "name" and "notes" in English.'
      : 'Estimate the food and drinks described under "What I ate" at the end of this message.';
  const refinementSections = refinement
    ? `

Current estimate (the user may have edited the numbers):
${JSON.stringify({ schemaVersion: 1, items: refinement.items }, null, 2)}

Correction from the user:
${refinement.instruction.trim()}`
    : '';
  // Not for a refinement: its photos are not attached any more, so the rule could empty a correct list
  const noFoodRule = refinement
    ? ''
    : '\n13. If neither the description nor an attached photo contains any food or drink, reply with an empty "items" list. Never invent an item.';
  const eaten = description || (refinement ? '(not described in words; the first estimate came from photos that are not attached now)' : '');

  return `You estimate nutrition values for a food diary app.

${task}

Rules:
1. Reply with exactly one JSON object inside a single \`\`\`json code block. No other text.
2. The JSON must be valid against the JSON Schema below. No comments, no trailing commas.
3. Create one item per distinct food or drink. Keep the name free of the amount, e.g. "Basmati rice, cooked".
4. Put the amount of the whole portion that was eaten into "portionSize", with "portionUnit" set to "g" for solid food or "ml" for drinks, e.g. 150 and "g". All other values describe that whole portion - not per 100 g and not per piece.
5. "portionSize" and "portionUnit" are either both given or both null. If the amount cannot be given in grams or millilitres, set both to null.
6. "kcal" is energy in kilocalories. "protein_g", "carbs_g", "fat_g" and "fibre_g" are grams.
7. "carbs_g" follows the EU food-label convention: available carbohydrates WITHOUT dietary fibre. Put fibre only into "fibre_g".
8. Never use null for "protein_g", "carbs_g" or "fat_g". If the food contains none of a macro, write 0. Always give your best estimate. Use null for "fibre_g" only if you genuinely cannot estimate it, and avoid that whenever possible.
9. Round kcal to whole numbers and grams to one decimal place.
10. Set "mealType" only if the description says which meal it was (breakfast, lunch, dinner or snack). Otherwise leave it out.
11. Use "notes" for one short sentence about important assumptions, e.g. "Assumed 1 tbsp olive oil for frying."
12. If no amount is given, assume a typical single portion, use it as "portionSize" and say so in "notes".${noFoodRule}

JSON Schema:
${schemaJson}

What I ate:
${eaten}${refinementSections}`;
}
