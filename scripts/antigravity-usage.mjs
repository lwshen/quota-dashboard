import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Read protobuf scalars and length-delimited fields without decoding prompt or tool content.
function varint(bytes, offset) {
  let value = 0;
  for (let index = offset; index < bytes.length && index < offset + 10; index++) {
    const byte = bytes[index];
    value += (byte & 127) * 2 ** (7 * (index - offset));
    if (byte < 128) return [value, index + 1];
  }
  throw new Error("Invalid Antigravity protobuf varint");
}

function fields(bytes) {
  const result = new Map();
  if (!(bytes instanceof Uint8Array)) return result;
  let offset = 0;
  while (offset < bytes.length) {
    const [tag, start] = varint(bytes, offset);
    const field = Math.floor(tag / 8);
    switch (tag % 8) {
      case 0: {
        const [value, next] = varint(bytes, start);
        result.set(field, value);
        offset = next;
        break;
      }
      case 1: offset = start + 8; break;
      case 2: {
        const [size, content] = varint(bytes, start);
        offset = content + size;
        result.set(field, bytes.subarray(content, offset));
        break;
      }
      case 5: offset = start + 4; break;
      default: throw new Error("Invalid Antigravity protobuf wire type");
    }
    if (!field || offset > bytes.length) throw new Error("Truncated Antigravity protobuf");
  }
  return result;
}

const stringField = (bytes) => bytes instanceof Uint8Array ? Buffer.from(bytes).toString("utf8") : undefined;

export function* antigravityEvents(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get()) return;
    const step = db.prepare("SELECT metadata FROM steps WHERE idx = ?");
    for (const row of db.prepare("SELECT idx, data FROM gen_metadata").iterate()) {
      // CortexStepGeneratorMetadata.chat_model -> ChatModelMetadata.usage -> ModelUsageStats.
      const generator = fields(row.data);
      const chat = fields(generator.get(1));
      const usage = fields(chat.get(4));
      const indices = generator.get(2);
      if (!usage.size || !indices?.length) continue;
      const [firstStep] = varint(indices, 0);
      const created = fields(fields(step.get(firstStep)?.metadata).get(1));
      const time = created.get(1) * 1000 + Math.floor((created.get(2) ?? 0) / 1e6);
      if (!Number.isSafeInteger(time)) continue;

      const [input, output, cacheWrite, cacheRead] = [2, 3, 4, 5].map((key) => usage.get(key) ?? 0);
      const total = input + output + cacheWrite + cacheRead;
      if (![input, output, cacheWrite, cacheRead, total].every(Number.isSafeInteger)) continue;
      const model = stringField(chat.get(19)) || stringField(chat.get(21));
      const id = stringField(usage.get(7)) || JSON.stringify([basename(path), row.idx]);
      yield { time, model, id, input, output, cacheWrite, cacheRead, total };
    }
  } finally {
    db.close();
  }
}
