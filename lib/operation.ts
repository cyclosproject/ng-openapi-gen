import { last, upperFirst } from 'lodash';
import { Content } from './content';
import { resolveRef, typeName } from './gen-utils';
import { Logger } from './logger';
import { resolveMediaType } from './media-types';
import {
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  PathItemObject,
  ReferenceObject,
  RequestBodyObject,
  ResponseObject,
  SecurityRequirementObject,
  SecuritySchemeObject,
  MediaTypeObject,
  ContentObject,
  isReferenceObject,
  isOpenApi32
} from './openapi-typings';
import { OperationVariant } from './operation-variant';
import { Options } from './options';
import { Parameter } from './parameter';
import { RequestBody } from './request-body';
import { Response } from './response';
import { Security } from './security';

/**
 * An operation descriptor
 */
export class Operation {
  tags: string[];
  methodName: string;
  pathVar: string;
  parameters: Parameter[] = [];
  hasParameters: boolean;
  parametersRequired = false;
  security: Security[][] = [];
  deprecated: boolean;

  requestBody?: RequestBody;
  successResponse?: Response;
  allResponses: Response[] = [];
  pathExpression: string;
  variants: OperationVariant[] = [];
  logger: Logger;

  constructor(
    public openApi: OpenAPIObject,
    public path: string,
    public pathSpec: PathItemObject,
    public method: string,
    public id: string,
    public spec: OperationObject,
    public options: Options) {

    this.logger = new Logger(options.silent);
    this.path = this.path.replace(/\'/g, '\\\'');
    this.tags = spec.tags || [];
    this.pathVar = `${upperFirst(id)}Path`;
    this.methodName = (spec as any)['x-operation-name'] || this.id;

    // Add both the common and specific parameters
    const allParams = [
      ...this.collectParameters(false, pathSpec.parameters),
      ...this.collectParameters(true, spec.parameters),
    ];
    // Maybe there were duplicated parameters? In this case, let specific parameters replace the general ones
    this.parameters = [];
    allParams.forEach(param => {
      let skip = false;
      if (!param.specific) {
        skip = !!allParams.find(p => p !== param && p.name === param.name && p.specific);
      }
      if (!skip) {
        this.parameters.push(param);
      }
    });
    this.checkQuerystring();
    if (this.parameters.find(p => p.required)) {
      this.parametersRequired = true;
    }
    this.hasParameters = this.parameters.length > 0;

    this.security = spec.security ? this.collectSecurity(spec.security) : this.collectSecurity(openApi.security);

    let body = spec.requestBody;
    if (body) {
      if (isReferenceObject(body)) {
        body = resolveRef(this.openApi, body.$ref);
      }
      body = body as RequestBodyObject;
      this.requestBody = new RequestBody(body, this.collectContent(body.content), this.options);
      if (body.required) {
        this.parametersRequired = true;
      }
    }
    const responses = this.collectResponses();
    this.successResponse = responses.success;
    this.allResponses = responses.all;
    this.pathExpression = this.toPathExpression();

    this.deprecated = !!spec.deprecated;

    // Now calculate the variants: request body content x success response content
    this.calculateVariants();
  }

  protected skipImport(): boolean {
    // All models are imported
    return false;
  }

  private collectParameters(specific: boolean, params: (ParameterObject | ReferenceObject)[] | undefined): Parameter[] {
    const result: Parameter[] = [];
    if (params) {
      for (let param of params) {
        if (isReferenceObject(param)) {
          param = resolveRef(this.openApi, param.$ref);
        }
        param = param as ParameterObject;

        if (param.in === 'cookie') {
          this.logger.warn(`Ignoring cookie parameter ${this.id}.${param.name} as cookie parameters cannot be sent in XmlHttpRequests.`);
        } else if (!this.paramIsExcluded(param)) {
          const parameter = new Parameter(param as ParameterObject, this.options, this.openApi);
          parameter.specific = specific;
          result.push(parameter);
        }
      }
    }
    return result;
  }

  /**
   * There can be a single querystring parameter, which cannot be combined with query parameters
   */
  private checkQuerystring() {
    const querystring = this.parameters.filter(p => p.in === 'querystring');
    if (querystring.length === 0) {
      return;
    }
    if (querystring.length > 1) {
      const used = querystring[querystring.length - 1];
      this.logger.warn(`Operation ${this.id} has multiple querystring parameters. Only '${used.name}' is used.`);
      this.parameters = this.parameters.filter(p => p.in !== 'querystring' || p === used);
    }
    if (this.parameters.some(p => p.in === 'query')) {
      this.logger.warn(`Operation ${this.id} has both query and querystring parameters. Query parameters are appended after the querystring.`);
    }
  }

  private collectSecurity(params: (SecurityRequirementObject)[] | undefined): Security[][] {
    if (!params) {
      return [];
    }

    return params.map((param) => {
      const result: Security[] = [];
      for (const key of Object.keys(param)) {
        const security = this.securityScheme(key);
        if (security) {
          result.push(new Security(key, security, param[key]));
        }
      }
      return result;
    });
  }

  private securityScheme(key: string): SecuritySchemeObject | undefined {
    // OpenAPI 3.2 also allows the URI of a Security Scheme Object, but component names take precedence
    if (isOpenApi32(this.openApi) && !(this.openApi.components?.securitySchemes as any)?.[key]) {
      if (key.startsWith('#/')) {
        return resolveRef(this.openApi, key);
      }
      if (key.includes('/') || key.includes('#')) {
        this.logger.warn(`Ignoring security scheme '${key}', which is not in this document.`);
        return undefined;
      }
    }
    return resolveRef(this.openApi, `#/components/securitySchemes/${key}`);
  }

  private paramIsExcluded(param: ParameterObject): boolean {
    const excludedParameters = this.options.excludeParameters || [];
    return excludedParameters.includes(param.name);
  }

  private collectContent(desc: ContentObject | undefined, isResponse = false): Content[] {
    const result: Content[] = [];
    if (desc) {
      for (const type of Object.keys(desc)) {
        // Only 3.2 allows references here. Earlier versions are read as before
        const mediaType = (isOpenApi32(this.openApi) ? resolveMediaType(this.openApi, desc[type]) : desc[type]) as MediaTypeObject;
        result.push(new Content(type, mediaType, this.options, this.openApi, isResponse));
      }
    }
    return result;
  }

  private collectResponses(): { success: Response | undefined; all: Response[] } {
    let successResponse: Response | undefined = undefined;
    const allResponses: Response[] = [];
    const responses = this.spec.responses || {};
    const responseByType = new Map<string, Response>();
    for (const statusCode of Object.keys(responses)) {
      const response = this.getResponse(responses[statusCode], statusCode);
      allResponses.push(response);
      const statusInt = Number.parseInt(statusCode.trim(), 10);
      if (statusInt >= 200 && statusInt < 300 && !responseByType.has('successResponse')) {
        responseByType.set('successResponse', response);
      } else if (statusCode === 'default') {
        responseByType.set('defaultResponse', response);
      }
    }
    successResponse = responseByType.get('successResponse') ?? responseByType.get('defaultResponse');

    return { success: successResponse, all: allResponses };
  }

  private getResponse(responseObject: ResponseObject | ReferenceObject, statusCode: string): Response {
    let responseDesc = undefined;
    if (isReferenceObject(responseObject)) {
      responseDesc = resolveRef(this.openApi, responseObject.$ref);
    } else {
      responseDesc = responseObject as ResponseObject;
    }
    const response = new Response(
      statusCode,
      responseDesc.description || '',
      this.collectContent(responseDesc.content, true),
      this.options
    );

    return response;
  }

  /**
   * Returns a path expression to be evaluated, for example:
   * "/a/{var1}/b/{var2}/" returns "/a/${params.var1}/b/${params.var2}"
   */
  private toPathExpression() {
    return (this.path || '').replace(/\{([^}]+)}/g, (_, pName) => {
      const param = this.parameters.find(p => p.name === pName);
      const paramName = param ? param.var : pName;
      return '${params.' + paramName + '}';
    });
  }

  private contentsByMethodPart(hasContent?: { content?: Content[] }): Map<string, Content | null> {
    const map = new Map<string, Content | null>();
    if (hasContent) {
      const content = hasContent.content;
      if (content && content.length > 0) {
        for (const type of content) {
          if (type && type.mediaType) {
            const part = this.variantMethodPart(type);

            if (map.has(part)) {
              this.logger.warn(`Overwriting variant method part '${part}' for media type '${map.get(part)?.mediaType}' by media type '${type.mediaType}'.`);
            }

            map.set(part, type);
          }
        }
      }
    }
    if (map.size === 0) {
      map.set('', null);
    } else if (map.size === 1) {
      const content = [...map.values()][0];
      map.clear();
      map.set('', content);
    }
    return map;
  }

  private calculateVariants() {
    // It is possible to have multiple content types which end up in the same method.
    // For example: application/json, application/foo-bar+json, text/json ...
    const requestVariants = this.contentsByMethodPart(this.requestBody);
    const responseVariants = this.contentsByMethodPart(this.successResponse);

    // Calculate total number of variants - if there's only one combination, no suffixes needed
    const totalVariants = Math.max(1, requestVariants.size) * Math.max(1, responseVariants.size);

    // Check if we have a potential ambiguity: both request and response have single content types
    // that would result in the same method suffix, causing duplicate method names
    const hasAmbiguity = totalVariants > 1 &&
      requestVariants.size === 1 && responseVariants.size === 1 &&
      [...requestVariants.keys()][0] === '' && [...responseVariants.keys()][0] === '' &&
      [...requestVariants.values()][0] !== null && [...responseVariants.values()][0] !== null;

    if (hasAmbiguity) {
      // Additional check: are the media types actually the same?
      const requestMediaType = [...requestVariants.values()][0]?.mediaType;
      const responseMediaType = [...responseVariants.values()][0]?.mediaType;

      if (requestMediaType && responseMediaType) {
        // Calculate what the method parts would be for each
        const requestPart = this.variantMethodPart([...requestVariants.values()][0]!);
        const responsePart = this.variantMethodPart([...responseVariants.values()][0]!);

        // Only recalculate with preserved suffixes if the method parts would be the same
        if (requestPart === responsePart) {
          requestVariants.clear();
          responseVariants.clear();

          if (this.requestBody?.content && this.requestBody.content.length > 0) {
            for (const content of this.requestBody.content) {
              if (content && content.mediaType) {
                const part = this.variantMethodPart(content);
                requestVariants.set(part, content);
              }
            }
          } else {
            requestVariants.set('', null);
          }

          if (this.successResponse?.content && this.successResponse.content.length > 0) {
            for (const content of this.successResponse.content) {
              if (content && content.mediaType) {
                const part = this.variantMethodPart(content);
                responseVariants.set(part, content);
              }
            }
          } else {
            responseVariants.set('', null);
          }
        }
      }
    }

    requestVariants.forEach((requestContent, requestPart) => {
      responseVariants.forEach((responseContent, responsePart) => {
        const methodName = this.methodName + requestPart + responsePart;
        this.variants.push(new OperationVariant(this, methodName, requestContent, responseContent, this.options));
      });
    });
  }

  /**
   * Returns how the given content is represented on the method name
   */
  private variantMethodPart(content: Content | null): string {
    if (content) {
      const keep = this.keepFullResponseMediaType(content.mediaType);
      let type = content.mediaType;
      type = content.mediaType.replace(/\/\*/, '');
      if (type === '*' || type === 'application/octet-stream') {
        return '$Any';
      }

      if (keep !== 'full') {
        type = last(type.split('/')) as string;

        if (keep !== 'tail') {
          const plus = type.lastIndexOf('+');
          if (plus >= 0) {
            type = type.substring(plus + 1);
          }
        }
      }

      return this.options.skipJsonSuffix && type === 'json' ? '' : `$${typeName(type)}`;
    } else {
      return '';
    }
  }

  /**
   * Returns hint, how the expected response type in the request method names should be abbreviated.
   */
  private keepFullResponseMediaType(mediaType: string) {
    if (this.options.keepFullResponseMediaType === true) {
      return 'full';
    }

    if (Array.isArray(this.options.keepFullResponseMediaType)) {
      for (const check of this.options.keepFullResponseMediaType) {
        if (check.mediaType === undefined || new RegExp(check.mediaType).test(mediaType)) {
          return check.use ?? 'short';
        }
      }
    }

    return 'short';
  }

  get tag() {
    return this.tags[0] || this.options.defaultTag || 'operations';
  }
}
