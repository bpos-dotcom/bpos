/** Para las pruebas de Capel y la nube local (scripts/nube-local.ts) */
import type { CapelBucket } from "../nube/capel";

/** R2 de mentiras: guarda en memoria, sube por pedazos y lee por rangos */
export function memoryBucket() {
  const files = new Map<string, { data: Uint8Array; type: string }>();
  const uploads = new Map<string, { key: string; type: string; parts: Map<number, Uint8Array> }>();
  const stream = (data: Uint8Array) => new Response(data as BodyInit).body;
  const bucket: CapelBucket = {
    async head(key) {
      const f = files.get(key);
      return f ? { size: f.data.length, httpMetadata: { contentType: f.type } } : null;
    },
    async get(key, options) {
      const f = files.get(key);
      if (!f) return null;
      const data = options?.range ? f.data.slice(options.range.offset, options.range.offset + options.range.length) : f.data;
      return { body: stream(data), size: f.data.length, httpMetadata: { contentType: f.type } };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) files.delete(k);
    },
    async createMultipartUpload(key, options) {
      const uploadId = `up-${uploads.size + 1}`;
      uploads.set(uploadId, { key, type: options?.httpMetadata?.contentType || "application/octet-stream", parts: new Map() });
      return { uploadId };
    },
    resumeMultipartUpload(key, uploadId) {
      return {
        async uploadPart(partNumber, value) {
          const up = uploads.get(uploadId);
          if (!up || up.key !== key) throw new Error("subida desconocida");
          up.parts.set(partNumber, new Uint8Array(value instanceof ArrayBuffer ? value : value.buffer));
          return { partNumber, etag: `etag-${partNumber}` };
        },
        async complete(parts) {
          const up = uploads.get(uploadId);
          if (!up) throw new Error("subida desconocida");
          const chunks = parts.map((p) => up.parts.get(p.partNumber)!);
          const data = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
          let off = 0;
          for (const c of chunks) {
            data.set(c, off);
            off += c.length;
          }
          files.set(key, { data, type: up.type });
          uploads.delete(uploadId);
        },
        async abort() {
          uploads.delete(uploadId);
        },
      };
    },
  };
  return { bucket, files, uploads };
}
