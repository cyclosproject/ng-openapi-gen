import $RefParser from '@apidevtools/json-schema-ref-parser';
import eol from 'eol';
import { upperFirst } from 'lodash';

// Import centralized OpenAPI types and utilities
import {
  OpenAPIObject,
  PathItemObject,
  PathsObject,
  ReferenceObject,
  SchemaObject,
  isOpenApi32
} from './openapi-typings';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { parseOptions } from './cmd-args';
import { deleteDirRecursive, methodName, pathOperations, simpleName, syncDirs, resolveRef } from './gen-utils';
import { Globals } from './globals';
import { HandlebarsManager } from './handlebars-manager';
import { Logger } from './logger';
import { Model } from './model';
import { Operation } from './operation';
import { OperationVariant } from './operation-variant';
import { Options } from './options';
import { Service } from './service';
import { Templates } from './templates';
import { ModelIndex } from './model-index';
import { localizeSelfReferences } from './self-uri';

/**
 * Main generator class
 */
export class NgOpenApiGen {
  globals!: Globals;
  handlebarsManager!: HandlebarsManager;
  templates!: Templates;
  models = new Map<string, Model>();
  services = new Map<string, Service>();
  operations = new Map<string, Operation>();
  outDir: string;
  logger: Logger;
  tempDir: string;

  constructor(
    public openApi: OpenAPIObject,
    public options: Options) {

    this.logger = new Logger(options.silent);
    this.setDefaults();

    // Validate OpenAPI version
    this.validateOpenApiVersion();
    if (isOpenApi32(this.openApi)) {
      this.openApi = localizeSelfReferences(this.openApi);
    }

    this.outDir = this.options.output || 'src/app/api';
    // Make sure the output path doesn't end with a slash
    if (this.outDir.endsWith('/') || this.outDir.endsWith('\\')) {
      this.outDir = this.outDir.substring(0, this.outDir.length - 1);
    }
    this.tempDir = this.outDir + '$';

    this.initTempDir();
    this.initHandlebars();
    this.readTemplates();
    this.readModels();
    this.readServices();
    this.readFeatures();

    // Ignore the unused models if not set to false in options
    if (this.options.ignoreUnusedModels !== false) {
      this.ignoreUnusedModels();
    }
  }

  /**
   * Set the temp dir to a system temporary directory if option useTempDir is set
   */
  initTempDir(): void {
    if (this.options.useTempDir === true) {
      const systemTempDir = path.join(os.tmpdir(), `ng-openapi-gen-${path.basename(this.outDir)}$`);
      this.tempDir = systemTempDir;
    }
  }

  /**
   * Actually generates the files
   */
  generate(): void {
    // Make sure the temporary directory is empty before starting
    deleteDirRecursive(this.tempDir);
    fs.mkdirsSync(this.tempDir);

    try {
      // Generate each model
      const models = [...this.models.values()];
      for (const model of models) {
        this.write('model', model, model.fileName, 'models');
        if (this.options.enumArray && model.enumArrayFileName) {
          this.write('enumArray', model, model.enumArrayFileName, 'models');
        }
      }

      // Generate each service and function
      const generateServices = !!this.options.services;
      const services = [...this.services.values()];
      for (const service of services) {
        if (generateServices) {
          this.checkDuplicatedMethods(service);
          this.write('service', service, service.fileName, 'services');
        }
      }

      // Generate each function. Services of a multi-tagged operation share its variants, so
      // de-duplicate them (see #379)
      const allFunctions: OperationVariant[] = services.reduce<OperationVariant[]>((acc, service) => [
        ...acc,
        ...service.operations.reduce<OperationVariant[]>((opAcc, operation) => [
          ...opAcc,
          ...operation.variants
        ], [])
      ], []);
      const functions = [...new Set(allFunctions)];

      // Detect duplicated method names, such as the same 'x-operation-name' under different tags (see #389)
      const methodNameCounts = new Map<string, number>();
      for (const fn of functions) {
        const count = methodNameCounts.get(fn.methodName) || 0;
        methodNameCounts.set(fn.methodName, count + 1);
      }

      // Set exportName and paramsTypeExportName, disambiguating duplicates by tag, then write each function
      const usedExportNames = new Set<string>();
      const writtenFiles = new Set<string>();
      for (const fn of functions) {
        const isDuplicate = (methodNameCounts.get(fn.methodName) || 0) > 1;
        const tagSuffix = isDuplicate ? upperFirst(methodName(fn.tag)) : '';

        if (tagSuffix) {
          fn.exportName = fn.methodName + tagSuffix;
          fn.paramsTypeExportName = fn.paramsType.replace(/\$Params$/, '') + tagSuffix + '$Params';
        } else {
          fn.exportName = fn.importName;
          fn.paramsTypeExportName = fn.paramsType;
        }

        // Duplicated export name or file. The tag cannot disambiguate, so fail
        const file = `${fn.importPath}/${fn.importFile}`;
        if (usedExportNames.has(fn.exportName)) {
          throw new Error(`Multiple operations would be exported as '${fn.exportName}'. `
            + 'Make sure operation ids (or \'x-operation-name\') are unique within a tag.');
        }
        if (writtenFiles.has(file)) {
          throw new Error(`Multiple operations would be generated to the file '${file}.ts'. `
            + 'Make sure operation ids (or \'x-operation-name\') are unique within a tag.');
        }
        usedExportNames.add(fn.exportName);
        writtenFiles.add(file);

        this.write('fn', fn, fn.importFile, fn.importPath);
      }

      // Context object passed to general templates
      const general = { services, models, functions };

      // Generate the general files
      this.write('configuration', general, this.globals.configurationFile);
      this.write('response', general, this.globals.responseFile);
      this.write('requestBuilder', general, this.globals.requestBuilderFile);
      if (this.globals.hasStreams) {
        this.write('sequential', general, 'sequential');
      }
      if (generateServices) {
        this.write('baseService', general, this.globals.baseServiceFile);
      }
      if (this.globals.apiServiceFile) {
        this.write('apiService', general, this.globals.apiServiceFile);
      }
      if (generateServices && this.globals.moduleClass && this.globals.moduleFile) {
        this.write('module', general, this.globals.moduleFile);
      }

      const modelIndex = this.globals.modelIndexFile || this.options.indexFile ? new ModelIndex(models, this.options) : null;
      if (this.globals.modelIndexFile) {
        this.write('modelIndex', { ...general, modelIndex }, this.globals.modelIndexFile);
      }
      if (this.globals.functionIndexFile) {
        this.write('functionIndex', general, this.globals.functionIndexFile);
      }
      if (generateServices && this.globals.serviceIndexFile) {
        this.write('serviceIndex', general, this.globals.serviceIndexFile);
      }
      if (this.options.indexFile) {
        this.write('index', { ...general, modelIndex }, 'index');
      }

      // Now synchronize the temp to the output folder
      syncDirs(this.tempDir, this.outDir, this.options.removeStaleFiles !== false, this.logger);

      this.logger.info(`Generation from ${this.options.input} finished with ${models.length} models and ${services.length} services.`);
    } finally {
      // Always remove the temporary directory
      deleteDirRecursive(this.tempDir);
    }
  }

  /**
   * A service can't declare the same method twice. Only reachable when distinct operations
   * sharing a tag also share a method name (see #392)
   */
  private checkDuplicatedMethods(service: Service) {
    const variantsByMethodName = new Map<string, OperationVariant>();
    for (const operation of service.operations) {
      for (const variant of operation.variants) {
        const other = variantsByMethodName.get(variant.methodName);
        if (other) {
          throw new Error(`Operations '${other.operation.id}' and '${variant.operation.id}' would both be generated `
            + `as method '${variant.methodName}' of the service for tag '${service.name}'. `
            + 'Make sure operation ids (or \'x-operation-name\') are unique among operations sharing a tag.');
        }
        variantsByMethodName.set(variant.methodName, variant);
      }
    }
  }

  private write(template: string, model: any, baseName: string, subDir?: string) {
    const ts = this.setEndOfLine(this.templates.apply(template, model));
    const file = path.join(this.tempDir, subDir || '.', `${baseName}.ts`);
    const dir = path.dirname(file);

    fs.ensureDirSync(dir);
    fs.writeFileSync(file, ts, { encoding: 'utf-8' });
  }

  private initHandlebars() {
    this.handlebarsManager = new HandlebarsManager();
    this.handlebarsManager.readCustomJsFile(this.options);
  }

  private readTemplates() {
    const hasLib = __dirname.endsWith(path.sep + 'lib');
    const builtInDir = path.join(__dirname, hasLib ? '../templates' : 'templates');
    const customDir = this.options.templates || '';
    this.globals = new Globals(this.options);
    this.globals.rootUrl = this.readRootUrl();
    this.templates = new Templates(builtInDir, customDir, this.handlebarsManager.instance);
    this.templates.setGlobals(this.globals);
  }

  private readRootUrl() {
    if (!this.openApi.servers || this.openApi.servers.length === 0) {
      return '';
    }
    const server = this.openApi.servers[0];
    let rootUrl = server.url;
    if (rootUrl == null || rootUrl.length === 0) {
      return '';
    }
    const vars = server.variables || {};
    for (const key of Object.keys(vars)) {
      const value = String(vars[key].default);
      rootUrl = rootUrl.replace(`{${key}}`, value);
    }
    return rootUrl;
  }

  private readModels() {
    const schemas = (this.openApi.components || {}).schemas || {};
    for (const name of Object.keys(schemas)) {
      const schema = schemas[name];
      if (!schema) continue;

      // Resolve reference if needed
      let resolvedSchema: SchemaObject;
      if ('$ref' in schema) {
        // It's a ReferenceObject, resolve it
        resolvedSchema = resolveRef(this.openApi, schema.$ref) as SchemaObject;
      } else {
        // It's already a SchemaObject
        resolvedSchema = schema;
      }

      const model = new Model(this.openApi, name, resolvedSchema, this.options);
      this.models.set(name, model);
    }
  }

  private readServices() {
    const defaultTag = this.options.defaultTag || 'Api';

    // First read all operations, as tags are by operation
    const operationsByTag = new Map<string, Operation[]>();
    if (this.openApi.paths) {
      for (const opPath of Object.keys(this.openApi.paths)) {
        const pathSpec = this.openApi.paths[opPath] as PathItemObject;
        if (!pathSpec) continue;
        for (const { method, spec: methodSpec } of pathOperations(pathSpec, opPath, this.logger)) {
          let id = methodSpec.operationId;
          if (id) {
            // Make sure the id is valid
            id = methodName(id);
          } else {
            // Generate an id
            id = methodName(`${opPath}.${method}`);
            this.logger.warn(`Operation '${opPath}.${method}' didn't specify an 'operationId'. Assuming '${id}'.`);
          }
          if (this.operations.has(id)) {
            // Duplicated id. Add a suffix
            let suffix = 0;
            let newId = id;
            while (this.operations.has(newId)) {
              newId = `${id}_${++suffix}`;
            }
            this.logger.warn(`Duplicate operation id '${id}'. Assuming id ${newId} for operation '${opPath}.${method}'.`);
            id = newId;
          }

          const operation = new Operation(this.openApi, opPath, pathSpec, method, id, methodSpec, this.options);
          // Set a default tag if no tags are found
          if (operation.tags.length === 0) {
            this.logger.warn(`No tags set on operation '${opPath}.${method}'. Assuming '${defaultTag}'.`);
            operation.tags.push(defaultTag);
          }
          for (const tag of operation.tags) {
            let operations = operationsByTag.get(tag);
            if (!operations) {
              operations = [];
              operationsByTag.set(tag, operations);
            }
            operations.push(operation);
          }

          // Store the operation
          this.operations.set(id, operation);
        }
      }

      // Then create a service per operation, as long as the tag is included
      const includeTags = this.options.includeTags || [];
      const excludeTags = this.options.excludeTags || [];
      const tags = this.openApi.tags || [];
      for (const tagName of operationsByTag.keys()) {
        if (includeTags.length > 0 && !includeTags.includes(tagName)) {
          this.logger.info(`Ignoring tag ${tagName} because it is not listed in the 'includeTags' option`);
          continue;
        }
        if (excludeTags.length > 0 && excludeTags.includes(tagName)) {
          this.logger.info(`Ignoring tag ${tagName} because it is listed in the 'excludeTags' option`);
          continue;
        }
        const operations = operationsByTag.get(tagName) || [];
        let tag = tags.find(t => t.name === tagName) || { name: tagName };
        // OpenAPI 3.2 added a summary to tags, which is documented along with the description
        const summary = isOpenApi32(this.openApi) ? (tag as any).summary : undefined;
        if (summary) {
          tag = { ...tag, description: [summary, tag.description].filter(t => !!t).join('\n\n') };
        }
        const service = new Service(tag, operations, this.options);
        this.services.set(tag.name, service);
      }
    }
  }

  /**
   * Finds which optional parts of the generated runtime code are needed
   */
  private readFeatures() {
    for (const service of this.services.values()) {
      for (const operation of service.operations) {
        this.globals.hasQuerystring ||= operation.parameters.some(p => p.in === 'querystring');
        for (const variant of operation.variants) {
          this.globals.hasSequentialBody ||= variant.requestBody?.bodyMethod === 'sequentialBody';
          this.globals.hasMultipartBody ||= variant.requestBody?.bodyMethod === 'multipartBody';
          this.globals.hasStreams ||= variant.isStream;
        }
      }
    }
    this.templates.setGlobals(this.globals);
  }

  private ignoreUnusedModels() {
    // First, collect all type names used by services
    const usedNames = new Set<string>();
    for (const service of this.services.values()) {
      for (const imp of service.imports) {
        if (imp.path.includes('/models/')) {
          usedNames.add(imp.typeName);
        }
      }
      for (const op of service.operations) {
        for (const variant of op.variants) {
          for (const imp of variant.imports) {
            if (imp.path.includes('/models/')) {
              usedNames.add(imp.typeName);
            }
          }
        }
      }
      for (const imp of service.additionalDependencies) {
        usedNames.add(imp);
      }
    }

    // Collect dependencies on models themselves
    const referencedModels = Array.from(usedNames);
    usedNames.clear();
    referencedModels.forEach(name => this.collectDependencies(name, usedNames));

    // Then delete all unused models
    for (const model of this.models.values()) {
      if (!usedNames.has(model.name)) {
        this.logger.debug(`Ignoring model ${model.name} because it is not used anywhere`);
        this.models.delete(model.name);
      }
    }
  }

  private collectDependencies(name: string, usedNames: Set<string>) {
    const model = this.models.get(name);
    if (!model || usedNames.has(model.name)) {
      return;
    }

    // Add the model name itself
    usedNames.add(model.name);
    // Then find all referenced names and recurse
    this.allReferencedNames(model.schema).forEach(n => this.collectDependencies(n, usedNames));
  }

  private allReferencedNames(schema: SchemaObject | ReferenceObject | undefined): string[] {
    if (!schema) {
      return [];
    }
    // Type guard for ReferenceObject
    if ('$ref' in schema) {
      return [simpleName(schema.$ref)];
    }
    // Now we know it's a SchemaObject
    const result: string[] = [];
    (schema.allOf || []).forEach(s => Array.prototype.push.apply(result, this.allReferencedNames(s)));
    (schema.anyOf || []).forEach(s => Array.prototype.push.apply(result, this.allReferencedNames(s)));
    (schema.oneOf || []).forEach(s => Array.prototype.push.apply(result, this.allReferencedNames(s)));
    if (schema.properties) {
      for (const prop of Object.keys(schema.properties)) {
        Array.prototype.push.apply(result, this.allReferencedNames(schema.properties[prop]));
      }
    }
    if (typeof schema.additionalProperties === 'object') {
      Array.prototype.push.apply(result, this.allReferencedNames(schema.additionalProperties));
    }
    // Type guard for ArraySchemaObject (has items property)
    if ('type' in schema && schema.type === 'array' && 'items' in schema) {
      Array.prototype.push.apply(result, this.allReferencedNames(schema.items));
    }
    // Tuple members
    if (([] as string[]).concat((schema as any).type ?? []).includes('array')) {
      for (const item of (schema as any).prefixItems || []) {
        Array.prototype.push.apply(result, this.allReferencedNames(item));
      }
    }
    return result;
  }

  private validateOpenApiVersion(): void {
    const version = this.openApi.openapi;
    if (!version) {
      throw new Error('OpenAPI specification version is missing');
    }

    // Check if it's a supported version (3.0.x, 3.1.x or 3.2.x)
    const versionRegex = /^3\.(0|1|2)(\.\d+)?$/;
    if (!versionRegex.test(version)) {
      throw new Error(`Unsupported OpenAPI version: ${version}. Only OpenAPI 3.0.x, 3.1.x and 3.2.x are supported.`);
    }

    this.logger.info(`Using OpenAPI specification version: ${version}`);
  }

  private setEndOfLine(text: string): string {
    switch (this.options.endOfLineStyle) {
    case 'cr':
      return eol.cr(text);
    case 'lf':
      return eol.lf(text);
    case 'crlf':
      return eol.crlf(text);
    default:
      return eol.auto(text);
    }
  }

  private setDefaults(): void {
    if (this.options.module === undefined) {
      this.options.module = false;
    } else if (this.options.module === true) {
      this.options.module = 'ApiModule';
    }
    if (!this.options.enumStyle) {
      this.options.enumStyle = 'alias';
    }
    if (this.options.enumStyle === 'alias' && this.options.enumArray == null) {
      this.options.enumArray = true;
    }
  }
}

/**
 * Parses the command-line arguments, reads the configuration file and run the generation
 */
export async function runNgOpenApiGen() {
  const options = parseOptions();
  const refParser = new $RefParser();
  let input = options.input;

  const timeout = options.fetchTimeout == null ? 20000 : options.fetchTimeout;

  try {
    // If input is a URL, try downloading it locally first to avoid URL-based $ref resolution issues
    if (input.startsWith('http://') || input.startsWith('https://')) {
      try {
        const response = await fetch(input);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        const specContent = await response.text();

        // Write to a temporary file
        const tempFile = path.join(os.tmpdir(), `ng-openapi-gen-${Date.now()}.json`);
        await fs.writeFile(tempFile, specContent);
        input = tempFile;

        // Clean up temp file after processing
        process.on('exit', () => {
          try {
            fs.unlinkSync(tempFile);
          } catch {
            // Ignore cleanup errors
          }
        });
      } catch (fetchError) {
        console.warn(`Failed to download spec from URL, will try direct parsing: ${fetchError}`);
        // Fall back to original input
        input = options.input;
      }
    }

    // Parse the OpenAPI specification without dereferencing to preserve $ref properties
    // The generator expects $ref properties to remain intact for proper model generation
    const openApi = await refParser.parse(input, {
      resolve: {
        http: { timeout }
      }
    }) as OpenAPIObject;

    const {excludeTags = [], excludePaths = [], includeTags = []} = options;
    openApi.paths = filterPaths(openApi.paths ?? {}, excludeTags, excludePaths, includeTags);

    const gen = new NgOpenApiGen(openApi, options);

    gen.generate();
  } catch (err) {
    console.log(`Error on API generation from ${input}: ${err}`);
    process.exit(1);
  }
}

export function filterPaths(paths: PathsObject, excludeTags: Options['excludeTags'] = [], excludePaths: Options['excludePaths'] = [], includeTags: Options['includeTags'] = []) {
  paths = JSON.parse(JSON.stringify(paths));
  const filteredPaths: PathsObject = {};
  for (const key in paths) {
    if (!paths.hasOwnProperty(key)) continue ;

    if (excludePaths?.includes(key)) {
      console.log(`Path ${key} is excluded by excludePaths`);
      continue;
    }

    const pathItem = paths[key];
    if (!pathItem) continue;

    let shouldRemovePath = false;

    for (const { method, spec: operation, additional } of pathOperations(pathItem)) {
      const tags: string[] = operation.tags || [];
      // if tag on method in includeTags then continue
      if (tags.some(tag => includeTags.includes(tag))) {
        continue;
      }
      // if tag on method in excludeTags then remove the method
      if (tags.some(tag => excludeTags.includes(tag)) || !!includeTags?.length) {
        console.log(`Path ${key} is excluded by excludeTags`);
        delete (additional ? (pathItem as any).additionalOperations : pathItem as any)[method];

        // if path has no method left then "should remove"
        if (pathOperations(pathItem).length === 0) {
          shouldRemovePath = true;
          break;
        }
      }
    }
    if (shouldRemovePath) {
      continue;
    }
    filteredPaths[key] = pathItem;
  }
  return filteredPaths;
}

