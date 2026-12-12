// Minimal JSON Schema subset validator for MCP tool arguments.
// Supports the constructs used by the evidence tool schemas:
// type:object, integer/string/boolean/number properties, required,
// additionalProperties:false, minimum, maximum.
// Every error names the offending field so callers can diagnose.

export function validateArguments(schema, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.getPrototypeOf(args) !== Object.prototype)
    return { ok: false, error: 'Expected a plain arguments object' };
  const properties = schema?.properties ?? {};
  const required = Array.isArray(schema?.required) ? schema.required : [];
  for (const name of required)
    if (!Object.hasOwn(args, name)) return { ok: false, error: `Missing required argument: ${name}` };
  for (const [key, value] of Object.entries(args)) {
    const def = properties[key];
    if (!def) return { ok: false, error: `Unexpected argument: ${key}` };
    const type = def.type;
    const validType =
      type === 'integer' ? Number.isInteger(value)
      : type === 'number' ? (typeof value === 'number' && Number.isFinite(value))
      : type === 'string' ? typeof value === 'string'
      : type === 'boolean' ? typeof value === 'boolean'
      : false;
    if (!validType) return { ok: false, error: `Invalid type for argument: ${key} (expected ${type})` };
    if (typeof def.minimum === 'number' && value < def.minimum)
      return { ok: false, error: `Argument ${key} below minimum ${def.minimum}` };
    if (typeof def.maximum === 'number' && value > def.maximum)
      return { ok: false, error: `Argument ${key} above maximum ${def.maximum}` };
  }
  return { ok: true, value: args };
}
