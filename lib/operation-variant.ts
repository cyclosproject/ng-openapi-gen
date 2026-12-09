import { upperFirst } from 'lodash';
import { Content } from './content';
import { GenType } from './gen-type';
import { ensureNotReserved, fileName, resolveRef, tsComments } from './gen-utils';
import { Importable } from './importable';
import { SequentialFormat } from './media-types';
import { SchemaObject, isReferenceObject } from './openapi-typings';
import { Operation } from './operation';
import { Options } from './options';

/**
 * An operation has a variant per distinct possible body content
 */
export class OperationVariant extends GenType implements Importable {
  responseMethodName: string;
  resultType: string;
  responseType: string;
  accept: string;
  isVoid: boolean;
  isNumber: boolean;
  isBoolean: boolean;
  isOther: boolean;
  /** Whether the response body is parsed into an array of items (OpenAPI 3.2) */
  isSequential: boolean;
  /** Whether a function emitting each item as it arrives is also generated */
  isStream: boolean;
  sequentialFormat?: SequentialFormat;
  streamItemType?: string;
  streamTsComments?: string;
  streamMethodTsComments?: string;
  responseMethodTsComments: string;
  bodyMethodTsComments: string;

  paramsType: string;
  paramsImport: Importable;

  importName: string;
  importPath: string;
  importFile: string;
  exportName: string;
  paramsTypeExportName: string;

  constructor(
    public operation: Operation,
    public methodName: string,
    public requestBody: Content | null,
    public successResponse: Content | null,
    public options: Options) {

    super(methodName, n => n, options);

    this.responseMethodName = `${methodName}$Response`;
    if (successResponse) {
      this.resultType = successResponse.type;
      this.responseType = this.inferResponseType(successResponse, operation, options);
      this.accept = successResponse.mediaType;
    } else {
      this.resultType = 'void';
      this.responseType = 'text';
      this.accept = '*/*';
    }
    this.isVoid = this.resultType === 'void';
    this.isNumber = this.resultType === 'number';
    this.isBoolean = this.resultType === 'boolean';
    this.sequentialFormat = successResponse?.sequential;
    this.streamItemType = successResponse?.itemType;
    this.isStream = !!this.sequentialFormat;
    this.isSequential = this.isStream && !(options.customizedResponseType || {})[operation.path];
    this.isOther = !this.isVoid && !this.isNumber && !this.isBoolean && !this.isSequential;
    if (this.isStream) {
      const description = this.streamDescription();
      this.streamTsComments = tsComments(description, 0, operation.deprecated);
      this.streamMethodTsComments = tsComments(description, 1, operation.deprecated);
    }
    this.responseMethodTsComments = tsComments(this.responseMethodDescription(), 1, operation.deprecated);
    this.bodyMethodTsComments = tsComments(this.bodyMethodDescription(), 1, operation.deprecated);

    this.importPath = 'fn/' + fileName(this.operation.tag);
    this.importName = ensureNotReserved(methodName);
    this.importFile = fileName(methodName);

    this.paramsType = `${upperFirst(methodName)}$Params`;
    this.paramsImport = {
      importName: this.paramsType,
      importFile: this.importFile,
      importPath: this.importPath
    };

    // Collect parameter imports
    for (const parameter of this.operation.parameters) {
      this.collectImports(parameter.schema, false, true);
    }
    // Collect the request body imports
    this.collectImports(this.requestBody?.schema);
    // Collect the response imports
    this.collectImports(this.successResponse?.schema);
    this.collectImports(this.successResponse?.itemSchema);

    // Finally, update the imports
    this.updateImports();
  }

  private inferResponseType(successResponse: Content, operation: Operation, { customizedResponseType = {} }: Pick<Options, 'customizedResponseType'>): string {
    const customizedResponseTypeByPath = customizedResponseType[operation.path];
    if (customizedResponseTypeByPath) {
      return customizedResponseTypeByPath.toUse;
    }

    // Sequential content is parsed from the text
    if (successResponse.sequential) {
      return 'text';
    }

    // When the schema is in binary format, return 'blob'
    let schemaOrRef = successResponse.schema || { type: 'string' };
    if (isReferenceObject(schemaOrRef)) {
      schemaOrRef = resolveRef(operation.openApi, schemaOrRef.$ref);
    }
    const schema = schemaOrRef as SchemaObject;
    if (schema.format === 'binary') {
      return 'blob';
    }

    const mediaType = successResponse.mediaType.toLowerCase();
    if (mediaType.includes('/json') || mediaType.includes('+json')) {
      return 'json';
    } else if (mediaType.startsWith('text/')) {
      return 'text';
    } else {
      return 'blob';
    }
  }

  private responseMethodDescription() {
    return `${this.descriptionPrefix()}This method provides access to the full \`HttpResponse\`, allowing access to response headers.
To access only the response body, use \`${this.methodName}()\` instead.${this.descriptionSuffix()}`;
  }

  private bodyMethodDescription() {
    return `${this.descriptionPrefix()}This method provides access only to the response body.
To access the full response (for headers, for example), \`${this.responseMethodName}()\` instead.${this.descriptionSuffix()}`;
  }

  private streamDescription() {
    return `${this.descriptionPrefix()}This method emits each item of the \`${this.successResponse!.mediaType}\` response as soon as it is received.
Unsubscribing aborts the request. Note that \`HttpClient\` keeps the whole response text in memory until it ends.${this.descriptionSuffix()}`;
  }

  private descriptionPrefix() {
    let description = (this.operation.spec.description || '').trim();
    let summary = this.operation.spec.summary;
    if (summary) {
      if (!summary.endsWith('.')) {
        summary += '.';
      }
      description = summary + '\n\n' + description;
    }
    if (description !== '') {
      description += '\n\n';
    }
    return description;
  }

  private descriptionSuffix() {
    const sends = this.requestBody ? 'sends `' + this.requestBody.mediaType + '` and ' : '';
    const handles = this.requestBody
      ? `handles request body of type \`${this.requestBody.mediaType}\``
      : 'doesn\'t expect any request body';
    return `\n\nThis method ${sends}${handles}.`;
  }

  protected skipImport(): boolean {
    return false;
  }

  protected initPathToRoot(): string {
    return this.importPath.split(/\//g).map(() => '..').join('/') + '/';
  }

  get tag() {
    return this.operation.tag;
  }
}
