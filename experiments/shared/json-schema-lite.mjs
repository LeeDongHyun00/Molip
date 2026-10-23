// Minimal JSON Schema validator for the keyword subset used by the eval
// contracts (response-schema.json and the Molip OpenAPI request body):
// $ref (local JSON pointers), type (incl. type arrays), enum, anyOf, oneOf,
// properties/required/additionalProperties, items/minItems/maxItems,
// minLength/maxLength (Unicode code points, like the Molip backend), pattern,
// format (date, uuid), minimum/maximum/exclusiveMinimum/exclusiveMaximum.
// Unknown keywords are ignored rather than guessed at.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCalendarDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match || match[1] === "0000") return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function decodePointer(token) {
  return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

export function resolvePointer(root, ref) {
  if (!ref.startsWith("#")) throw new Error(`Only local $ref values are supported: ${ref}`);
  const tokens = ref.slice(1).split("/").filter(Boolean).map(decodePointer);
  let node = root;
  for (const token of tokens) {
    if (node === null || typeof node !== "object" || !(token in node)) {
      throw new Error(`Unresolvable $ref: ${ref}`);
    }
    node = node[token];
  }
  return node;
}

/** Deep copy with every local $ref inlined (throws on cycles). */
export function inlineRefs(schema, root = schema, stack = []) {
  if (Array.isArray(schema)) return schema.map((item) => inlineRefs(item, root, stack));
  if (schema === null || typeof schema !== "object") return schema;
  if (typeof schema.$ref === "string") {
    if (stack.includes(schema.$ref)) throw new Error(`Cyclic $ref: ${schema.$ref}`);
    const { $ref, ...rest } = schema;
    const target = inlineRefs(resolvePointer(root, $ref), root, [...stack, $ref]);
    return { ...target, ...inlineRefs(rest, root, stack) };
  }
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [key, inlineRefs(value, root, stack)]),
  );
}

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value, type) {
  const actual = typeOf(value);
  if (type === "number") return actual === "number" || actual === "integer";
  if (type === "integer") return actual === "integer" && Number.isSafeInteger(value);
  return actual === type;
}

/** Returns [{ path, message }]; an empty array means valid. */
export function validate(schema, value, { root = schema, path = "$" } = {}) {
  const errors = [];
  const fail = (message, at = path) => errors.push({ path: at, message });

  if (schema === true || schema === undefined) return errors;
  if (schema === false) {
    fail("no value is allowed here");
    return errors;
  }
  if (typeof schema.$ref === "string") {
    errors.push(...validate(resolvePointer(root, schema.$ref), value, { root, path }));
  }
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((branch) => validate(branch, value, { root, path }).length === 0);
    if (!ok) fail("does not match any allowed schema (anyOf)");
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((branch) =>
      validate(branch, value, { root, path }).length === 0
    ).length;
    if (matches !== 1) fail(`must match exactly one schema (oneOf), matched ${matches}`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(value, type))) {
      fail(`must be ${types.join(" or ")}, got ${typeOf(value)}`);
      return errors;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => item === value)) {
    fail(`must be one of ${schema.enum.map((item) => JSON.stringify(item)).join(", ")}`);
  }

  if (typeof value === "string") {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) {
      fail(`must be at least ${schema.minLength} characters, got ${length}`);
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      fail(`must be at most ${schema.maxLength} characters, got ${length}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) {
      fail(`must match pattern ${schema.pattern}`);
    }
    if (schema.format === "date" && !isCalendarDate(value)) {
      fail("must be a valid YYYY-MM-DD calendar date");
    }
    if (schema.format === "uuid" && !UUID_RE.test(value)) fail("must be a UUID");
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      fail(`must be >= ${schema.minimum}, got ${value}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      fail(`must be <= ${schema.maximum}, got ${value}`);
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      fail(`must be > ${schema.exclusiveMinimum}, got ${value}`);
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      fail(`must be < ${schema.exclusiveMaximum}, got ${value}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      fail(`must contain at least ${schema.minItems} items, got ${value.length}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      fail(`must contain at most ${schema.maxItems} items, got ${value.length}`);
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => {
        errors.push(...validate(schema.items, item, { root, path: `${path}[${index}]` }));
      });
    }
  }

  if (typeOf(value) === "object") {
    for (const key of schema.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) {
        fail(`is missing required property "${key}"`);
      }
    }
    const properties = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) {
        errors.push(...validate(properties[key], item, { root, path: `${path}.${key}` }));
      } else if (schema.additionalProperties === false) {
        fail(`has unsupported property "${key}"`, `${path}.${key}`);
      } else if (typeof schema.additionalProperties === "object") {
        errors.push(
          ...validate(schema.additionalProperties, item, { root, path: `${path}.${key}` }),
        );
      }
    }
  }
  return errors;
}

/**
 * Reasons a (ref-inlined) schema cannot be sent as an OpenAI Structured Outputs
 * `strict: true` schema: every object needs additionalProperties:false and must
 * list all of its properties in `required` (optional fields would have to be
 * rewritten as required nullable unions, which changes the contract).
 */
export function strictModeIssues(schema, path = "$") {
  const issues = [];
  if (Array.isArray(schema)) {
    schema.forEach((item, index) => issues.push(...strictModeIssues(item, `${path}[${index}]`)));
    return issues;
  }
  if (schema === null || typeof schema !== "object") return issues;
  if (path === "$" && schema.type !== "object") issues.push("$: root must be an object");
  if (typeof schema.$ref === "string") issues.push(`${path}: unresolved $ref ${schema.$ref}`);
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes("object") && schema.properties) {
    if (schema.additionalProperties !== false) {
      issues.push(`${path}: additionalProperties must be false`);
    }
    const required = new Set(schema.required ?? []);
    for (const key of Object.keys(schema.properties)) {
      if (!required.has(key)) issues.push(`${path}.${key}: optional property (strict mode requires every property)`);
    }
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && value && typeof value === "object") {
      for (const [name, child] of Object.entries(value)) {
        issues.push(...strictModeIssues(child, `${path}.${name}`));
      }
    } else if (key === "items") {
      issues.push(...strictModeIssues(value, `${path}[]`));
    } else if (key === "anyOf" || key === "oneOf") {
      issues.push(...strictModeIssues(value, `${path}.${key}`));
    }
  }
  return issues;
}
