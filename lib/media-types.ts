import { resolveRef } from './gen-utils';
import { MediaTypeObject32, OpenAPIObject, isReferenceObject } from './openapi-typings';

/** The sequential media type families the generated code can read and write */
export type SequentialFormat = 'json-lines' | 'json-seq' | 'event-stream';

/**
 * Returns the media type without parameters, in lower case
 */
export function baseMediaType(mediaType: string): string {
  return mediaType.split(';')[0].trim().toLowerCase();
}

/**
 * Whether the media type is JSON or has the `+json` suffix
 */
export function isJsonMediaType(mediaType: string): boolean {
  const type = baseMediaType(mediaType);
  return type === 'application/json' || type.endsWith('+json');
}

/**
 * Returns the format of a sequential media type, or undefined for other media types
 */
export function sequentialFormat(mediaType: string): SequentialFormat | undefined {
  const type = baseMediaType(mediaType);
  if (type === 'application/jsonl' || type === 'application/x-ndjson') {
    return 'json-lines';
  }
  if (type === 'application/json-seq' || type.endsWith('+json-seq')) {
    return 'json-seq';
  }
  return type === 'text/event-stream' ? 'event-stream' : undefined;
}

/**
 * Follows references, such as to `#/components/mediaTypes/Name` (OpenAPI 3.2), until reaching an actual object
 */
export function dereference<T = any>(openApi: OpenAPIObject, objectOrRef: any): T {
  const visited = new Set<string>();
  while (isReferenceObject(objectOrRef)) {
    if (visited.has(objectOrRef.$ref)) {
      throw new Error(`Circular reference ${objectOrRef.$ref}`);
    }
    visited.add(objectOrRef.$ref);
    objectOrRef = resolveRef(openApi, objectOrRef.$ref);
  }
  return objectOrRef as T;
}

/**
 * Returns the Media Type Object of a `content` entry, which may be a reference
 */
export function resolveMediaType(openApi: OpenAPIObject, mediaType: any): MediaTypeObject32 {
  return dereference<MediaTypeObject32>(openApi, mediaType ?? {});
}
