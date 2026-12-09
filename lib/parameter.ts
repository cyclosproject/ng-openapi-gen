import { escapeId, tsComments, tsType } from './gen-utils';
import { baseMediaType, dereference, isJsonMediaType, resolveMediaType } from './media-types';
import { OpenAPIObject, ParameterObject, ReferenceObject, SchemaObject } from './openapi-typings';
import { Options } from './options';

type ParameterLocation = 'query' | 'querystring' | 'header' | 'path' | 'cookie';

/**
 * An operation parameter
 */
export class Parameter {

  var: string;
  varAccess: string;
  name: string;
  tsComments: string;
  required: boolean;
  in: ParameterLocation;
  type: string;
  /** Schema from which the type and imports are derived */
  schema?: SchemaObject | ReferenceObject;
  style?: string;
  explode?: boolean;
  parameterOptions: string;
  specific = false;

  constructor(public spec: ParameterObject, options: Options, openApi: OpenAPIObject) {
    this.in = (spec.in || 'query') as ParameterLocation;
    // The name of a querystring parameter (OpenAPI 3.2) is not used in the request, and may be omitted
    this.name = this.in === 'querystring' ? spec.name || 'querystring' : spec.name;
    this.var = escapeId(this.name);
    this.varAccess = this.var.includes('\'') ? `[${this.var}]` : `.${this.var}`;
    this.tsComments = tsComments(spec.description || '', 0, spec.deprecated);
    this.required = this.in === 'path' || spec.required || false;
    this.style = spec.style;
    this.explode = spec.explode;
    this.schema = spec.schema;
    this.parameterOptions = this.in === 'querystring'
      ? this.readQuerystring(openApi)
      : this.createParameterOptions();
    this.type = tsType(this.schema, options, openApi);
  }

  createParameterOptions(): string {
    const options: any = {};
    if (this.style) {
      options.style = this.style;
    }
    if (!!this.explode === this.explode) {
      options.explode = this.explode;
    }
    return JSON.stringify(options);
  }

  /**
   * A querystring parameter is described by `content`, with a single media type
   */
  private readQuerystring(openApi: OpenAPIObject): string {
    const content = (this.spec as any).content || {};
    const mediaType = Object.keys(content)[0] || 'application/x-www-form-urlencoded';
    const media = resolveMediaType(openApi, content[mediaType]);
    const isForm = baseMediaType(mediaType) === 'application/x-www-form-urlencoded';
    this.schema = media.schema;
    if (!isForm && !isJsonMediaType(mediaType)) {
      // Other formats cannot be built by the generated code, so the serialized text is expected
      const schema = media.schema ? dereference(openApi, media.schema) : undefined;
      if (schema?.type !== 'string') {
        this.schema = { type: 'string' };
      }
    }

    const options: any = { mediaType };
    if (isForm && media.encoding) {
      options.encoding = {};
      for (const [name, encoding] of Object.entries(media.encoding)) {
        // Any of style, explode or allowReserved selects the RFC6570 style serialization
        if (encoding.style !== undefined || encoding.explode !== undefined || encoding.allowReserved !== undefined) {
          const style = encoding.style || 'form';
          options.encoding[name] = { style, explode: encoding.explode ?? style === 'form' };
        } else if (encoding.contentType) {
          options.encoding[name] = { contentType: encoding.contentType };
        }
      }
    }
    return JSON.stringify(options);
  }
}
