/**
 * A small schema builder for MCP tool inputs: one definition gives both the
 * JSON Schema that clients see in `tools/list` and the parser that checks
 * what they send. Pure, so it can be unit-tested directly.
 */

export class InputError extends Error {}

type JsonSchema = Record<string, unknown>;

export interface Field<T> {
  schema: JsonSchema;
  /** Throws InputError naming `path` when `value` doesn't fit. */
  parse(value: unknown, path: string): T;
  optional?: boolean;
}

type Infer<F> = F extends Field<infer T> ? T : never;

function fail(path: string, message: string): never {
  throw new InputError(`${path || 'arguments'} ${message}`);
}

export function string(
  options: {
    description?: string;
    minLength?: number;
    maxLength: number;
    trim?: boolean;
  } = { maxLength: 500 },
): Field<string> {
  const { description, minLength = 0, maxLength, trim = true } = options;
  return {
    schema: {
      type: 'string',
      ...(description ? { description } : {}),
      ...(minLength ? { minLength } : {}),
      maxLength,
    },
    parse(value, path) {
      if (typeof value !== 'string') fail(path, 'must be a string');
      const text = trim ? value.trim() : value;
      if (text.length < minLength) {
        fail(
          path,
          minLength === 1
            ? 'must not be empty'
            : `must be at least ${minLength} characters`,
        );
      }
      if (text.length > maxLength) {
        fail(path, `must be at most ${maxLength} characters`);
      }
      return text;
    },
  };
}

export function integer(options: {
  description?: string;
  minimum: number;
  maximum: number;
}): Field<number> {
  const { description, minimum, maximum } = options;
  return {
    schema: {
      type: 'integer',
      ...(description ? { description } : {}),
      minimum,
      maximum,
    },
    parse(value, path) {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        fail(path, 'must be an integer');
      }
      if (value < minimum || value > maximum) {
        fail(path, `must be between ${minimum} and ${maximum}`);
      }
      return value;
    },
  };
}

export function boolean(description?: string): Field<boolean> {
  return {
    schema: { type: 'boolean', ...(description ? { description } : {}) },
    parse(value, path) {
      if (typeof value !== 'boolean') fail(path, 'must be true or false');
      return value;
    },
  };
}

export function enumeration<const T extends string>(
  values: readonly T[],
  description?: string,
): Field<T> {
  return {
    schema: {
      type: 'string',
      enum: [...values],
      ...(description ? { description } : {}),
    },
    parse(value, path) {
      if (typeof value !== 'string' || !values.includes(value as T)) {
        fail(path, `must be one of: ${values.join(', ')}`);
      }
      return value as T;
    },
  };
}

export function array<T>(
  item: Field<T>,
  options: {
    description?: string;
    minItems?: number;
    maxItems: number;
    unique?: boolean;
  },
): Field<T[]> {
  const { description, minItems = 0, maxItems, unique = false } = options;
  return {
    schema: {
      type: 'array',
      items: item.schema,
      ...(description ? { description } : {}),
      ...(minItems ? { minItems } : {}),
      maxItems,
      ...(unique ? { uniqueItems: true } : {}),
    },
    parse(value, path) {
      if (!Array.isArray(value)) fail(path, 'must be an array');
      if (value.length < minItems) {
        fail(path, `must have at least ${minItems} item(s)`);
      }
      if (value.length > maxItems) {
        fail(path, `must have at most ${maxItems} items`);
      }
      const parsed = value.map((entry, index) =>
        item.parse(entry, `${path}[${index}]`),
      );
      if (unique && new Set(parsed).size !== parsed.length) {
        fail(path, 'must not contain duplicates');
      }
      return parsed;
    },
  };
}

export function optional<T>(field: Field<T>): Field<T | undefined> {
  return {
    schema: field.schema,
    optional: true,
    parse(value, path) {
      return value === undefined || value === null
        ? undefined
        : field.parse(value, path);
    },
  };
}

type Shape = Record<string, Field<unknown>>;
type ObjectOf<S extends Shape> = { [K in keyof S]: Infer<S[K]> };

export function object<S extends Shape>(
  shape: S,
  description?: string,
): Field<ObjectOf<S>> {
  const required = Object.entries(shape)
    .filter(([, field]) => !field.optional)
    .map(([key]) => key);
  return {
    schema: {
      type: 'object',
      ...(description ? { description } : {}),
      properties: Object.fromEntries(
        Object.entries(shape).map(([key, field]) => [key, field.schema]),
      ),
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    parse(value, path) {
      const input = value ?? {};
      if (typeof input !== 'object' || Array.isArray(input)) {
        fail(path, 'must be an object');
      }
      const record = input as Record<string, unknown>;
      const unknown = Object.keys(record).filter((key) => !(key in shape));
      if (unknown.length) {
        fail(path, `has unknown field(s): ${unknown.join(', ')}`);
      }
      return Object.fromEntries(
        Object.entries(shape).map(([key, field]) => [
          key,
          field.parse(record[key], path === '' ? key : `${path}.${key}`),
        ]),
      ) as ObjectOf<S>;
    },
  };
}

/** Parse tool arguments, with field paths relative to the arguments. */
export function parseArguments<T>(field: Field<T>, value: unknown): T {
  return field.parse(value, '');
}
