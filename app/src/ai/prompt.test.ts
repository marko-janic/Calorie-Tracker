import { buildPrompt } from './prompt';
import { generateJSONSchema } from './schema';

describe('buildPrompt', () => {
  it('includes the JSON Schema', () => {
    const prompt = buildPrompt();

    expect(prompt).toContain('JSON Schema:');
    expect(prompt).toContain('"schemaVersion"');
    expect(prompt).toContain('"const": 1');
  });

  it('includes the description when provided', () => {
    const description = 'I had chicken and rice for lunch';
    const prompt = buildPrompt(description);

    expect(prompt).toContain('What I ate:');
    expect(prompt).toContain(description);
  });

  it('has empty description section when not provided', () => {
    const prompt = buildPrompt();

    expect(prompt).toContain('What I ate:\n');
  });

  it('includes all rules', () => {
    const prompt = buildPrompt();

    expect(prompt).toContain('Reply with exactly one JSON object');
    expect(prompt).toContain('EU food-label convention');
    expect(prompt).toContain('Never use null for "protein_g", "carbs_g" or "fat_g"');
    expect(prompt).toContain('Use null for "fibre_g" only if you genuinely cannot estimate it');
  });

  it('asks for the amount in portionSize and portionUnit and keeps it out of the name', () => {
    const prompt = buildPrompt();

    expect(prompt).toContain('Keep the name free of the amount');
    expect(prompt).toContain('"portionSize"');
    expect(prompt).toContain('"portionUnit" set to "g" for solid food or "ml" for drinks');
    expect(prompt).not.toContain('Put the amount into the name');
  });

  it('states the both-or-neither rule, which the generated JSON Schema cannot express', () => {
    expect(buildPrompt()).toContain('"portionSize" and "portionUnit" are either both given or both null');
  });

  it('allows an empty list when there is no food, but not in a refinement, where the photos are missing', () => {
    const rule = 'reply with an empty "items" list';

    expect(buildPrompt('nothing yet')).toContain(rule);
    expect(buildPrompt(undefined, { withPhotos: true })).toContain(rule);
    expect(buildPrompt(undefined, { refinement: { items: [{ name: 'Salmon', kcal: 640 }], instruction: 'less' } })).not.toContain(rule);
  });

  it('keeps the rules and schema in the photo-aware variant, which identifies the food from the photos', () => {
    const prompt = buildPrompt('with extra cheese', { withPhotos: true });

    expect(prompt).toContain('Identify the food and drinks in the attached photos');
    expect(prompt).not.toContain('Estimate the food and drinks described');
    expect(prompt).toContain('EU food-label convention');
    expect(prompt).toContain('"schemaVersion"');
    expect(prompt).toContain('What I ate:\nwith extra cheese');
  });

  it('adds the current estimate and the correction to a refinement, and keeps the rules and schema', () => {
    const prompt = buildPrompt('salmon with rice', { refinement: { items: [{ name: 'Salmon', kcal: 640 }], instruction: 'much less salmon' } });

    expect(prompt).toContain('Apply the "Correction from the user"');
    expect(prompt).toContain('Current estimate (the user may have edited the numbers):');
    expect(prompt).toContain('"name": "Salmon"');
    expect(prompt).toMatch(/Correction from the user:\nmuch less salmon$/);
    expect(prompt).toContain('EU food-label convention');
    expect(prompt).toContain('"schemaVersion"');
    expect(buildPrompt('salmon')).not.toContain('Correction from the user:');
  });
});

describe('generateJSONSchema', () => {
  it('matches the spec from section 10.2', () => {
    const schema = generateJSONSchema();

    // Snapshot test to guard the generated schema output
    // The schema is generated from the zod schema using toJSONSchema
    expect(schema).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Kcal AI import v1',
      type: 'object',
      additionalProperties: false,
      required: ['schemaVersion', 'items'],
      properties: {
        schemaVersion: { const: 1, type: 'number' },
        items: {
          type: 'array',
          maxItems: 50,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'kcal'],
            properties: {
              name: { type: 'string', minLength: 1, maxLength: 200 },
              kcal: { type: 'number', minimum: 0, maximum: 10000 },
              protein_g: { type: ['number', 'null'], minimum: 0, maximum: 2000 },
              carbs_g: { type: ['number', 'null'], minimum: 0, maximum: 2000 },
              fat_g: { type: ['number', 'null'], minimum: 0, maximum: 2000 },
              fibre_g: { type: ['number', 'null'], minimum: 0, maximum: 2000 },
              portionSize: { type: ['number', 'null'], minimum: 0.1, maximum: 10000 },
              portionUnit: { enum: ['g', 'ml', null] },
              mealType: { enum: ['breakfast', 'lunch', 'dinner', 'snack', null] },
              notes: { type: ['string', 'null'], maxLength: 1000 }
            }
          }
        }
      }
    });
  });
});
