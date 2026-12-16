import SCHEMA_SOURCE from '../rules-runtime/testcase.schema.json?raw';

export const SCHEMA_PATH = 'testcases/testcase.schema.json';

/**
 * Projects made before a test-case field existed reject it (the schema has additionalProperties: false), so
 * `npm run verify` would fail on GitHub. Returns the updated schema when fields are missing: the project's own
 * edits are kept, only the missing properties are added. null = nothing to change.
 */
export function schemaUpdate(current: string | null | undefined): string | null {
  const ours = JSON.parse(SCHEMA_SOURCE) as { properties: Record<string, unknown> };
  if (!current) return null; // no schema in this repo: nothing checks the files
  let theirs: { properties?: Record<string, unknown> };
  try {
    theirs = JSON.parse(current);
  } catch {
    return null; // not ours to fix
  }
  if (!theirs.properties) return null;
  const missing = Object.keys(ours.properties).filter((k) => !(k in theirs.properties!));
  // ids got a feature part (TC-HOME-SEARCH-001): an old id pattern would reject new ids
  const id = theirs.properties.id as { pattern?: string } | undefined;
  const oldId = id?.pattern === '^TC-[A-Z]+-\\d{3}$';
  if (!missing.length && !oldId) return null;
  for (const k of missing) theirs.properties[k] = ours.properties[k];
  if (oldId) theirs.properties.id = ours.properties.id;
  return `${JSON.stringify(theirs, null, 2)}\n`;
}
