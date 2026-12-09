import { tsType } from './gen-utils';
import { Logger } from './logger';
import { SequentialFormat, baseMediaType, dereference, resolveMediaType, sequentialFormat } from './media-types';
import { EncodingObject, MediaTypeObject, MediaTypeObject32, OpenAPIObject, ReferenceObject, SchemaObject, isOpenApi32 } from './openapi-typings';
import { Options } from './options';

/** How each part of a positional multipart body is sent */
export interface PartEncoding {
  contentType?: string;
  headers?: { [name: string]: string };
  prefixEncoding?: PartEncoding[];
  itemEncoding?: PartEncoding;
}

/**
 * Either a request body or response content
 */
export class Content {
  type: string;
  /** Schema of the complete content, from which the type and imports are derived */
  schema?: SchemaObject | ReferenceObject;
  /** Format of a sequential media type whose items are described (OpenAPI 3.2) */
  sequential?: SequentialFormat;
  /** Schema of each item of a sequential media type */
  itemSchema?: SchemaObject | ReferenceObject;
  /** Type of each item of a sequential media type */
  itemType?: string;
  /** RequestBuilder method used for request bodies which need special serialization */
  bodyMethod?: 'sequentialBody' | 'multipartBody';
  /** Last argument for `bodyMethod`, as TypeScript source */
  bodyOptions?: string;

  constructor(
    public mediaType: string,
    public spec: MediaTypeObject,
    public options: Options,
    public openApi: OpenAPIObject,
    isResponse = false) {
    this.schema = spec.schema;
    if (isOpenApi32(openApi)) {
      this.readOpenApi32(spec as MediaTypeObject32, isResponse);
    }
    this.type = tsType(this.schema, options, openApi);
  }

  private readOpenApi32(media: MediaTypeObject32, isResponse: boolean) {
    const mediaType = baseMediaType(this.mediaType);
    const format = sequentialFormat(this.mediaType);
    const schema = media.schema ? dereference(this.openApi, media.schema) : undefined;
    const isArray = !!schema && ([] as string[]).concat(schema.type ?? []).includes('array');
    const items = media.itemSchema;
    const arrayOfItems = items === undefined ? undefined : { type: 'array', items } as SchemaObject;

    if (format) {
      // Sequential media types are mapped to arrays, either by an array schema or by itemSchema
      if (items === undefined && !isArray) {
        return;
      }
      this.sequential = format;
      this.itemSchema = items ?? schema.items ?? {};
      this.itemType = tsType(this.itemSchema, this.options, this.openApi);
      // A schema which is not an array only adds constraints, such as a maximum length
      this.schema = isArray ? media.schema : arrayOfItems;
      if (!isResponse) {
        this.bodyMethod = 'sequentialBody';
        this.bodyOptions = `'${format}'`;
      }
    } else if (mediaType.startsWith('multipart/')) {
      // Multipart without named parts, where the data is an array with one item per part
      const positional = !!media.prefixEncoding || !!media.itemEncoding
        || (mediaType !== 'multipart/form-data' && (items !== undefined || isArray));
      if (!positional) {
        return;
      }
      if (isResponse) {
        // Multipart responses are not parsed, so the raw content is returned
        this.schema = { type: 'string', format: 'binary' };
      } else {
        this.schema = media.schema ?? arrayOfItems;
        this.bodyMethod = 'multipartBody';
        this.bodyOptions = JSON.stringify(this.partEncoding(media));
      }
    } else if (items !== undefined) {
      new Logger(this.options.silent).warn(`Ignoring itemSchema of '${this.mediaType}', which is not a supported sequential media type.`);
    }
  }

  /**
   * Keeps what is needed at runtime from an Encoding Object, or from the positional encodings of a Media Type Object
   */
  private partEncoding(encoding: EncodingObject): PartEncoding {
    const logger = new Logger(this.options.silent);
    const result: PartEncoding = {};
    if (encoding.contentType) {
      result.contentType = encoding.contentType;
    }
    for (const name of Object.keys(encoding.headers || {})) {
      if (name.toLowerCase() === 'content-type') {
        continue;
      }
      // Only header values fixed by the description can be sent
      const header = dereference(this.openApi, encoding.headers![name]);
      const content = Object.values(header.content || {})[0];
      const rawSchema = header.schema ?? (content ? resolveMediaType(this.openApi, content).schema : undefined);
      const schema = rawSchema ? dereference(this.openApi, rawSchema) : undefined;
      const value = schema?.const ?? (schema?.enum?.length === 1 ? schema.enum[0] : undefined);
      if (value !== undefined) {
        result.headers = { ...result.headers, [name]: String(value) };
      } else if (header.required) {
        logger.warn(`Required part header '${name}' of '${this.mediaType}' has no constant value, so it won't be sent.`);
      }
    }
    // For Media Type Objects, `encoding` is by name and mutually exclusive with the positional ones
    if (encoding.encoding) {
      logger.warn(`Encoding by name inside the positional multipart '${this.mediaType}' is not supported.`);
    }
    if (encoding.prefixEncoding) {
      result.prefixEncoding = encoding.prefixEncoding.map(e => this.partEncoding(e));
    }
    if (encoding.itemEncoding) {
      result.itemEncoding = this.partEncoding(encoding.itemEncoding);
    }
    return result;
  }
}
