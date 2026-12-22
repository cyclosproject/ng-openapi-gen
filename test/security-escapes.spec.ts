/* eslint-disable @typescript-eslint/naming-convention */
import * as fs from 'fs-extra';
import path from 'path';
import ts from 'typescript';
import { NgOpenApiGen } from '../lib/ng-openapi-gen';
import { OpenAPIObject } from '../lib/openapi-typings';
import { Options } from '../lib/options';

function generate(name: string, spec: any, options?: Partial<Options>): string {
  const outDir = path.join('out', 'security', name);
  fs.removeSync(outDir);
  const gen = new NgOpenApiGen(spec as OpenAPIObject, {
    input: name,
    output: outDir,
    services: true,
    indexFile: true,
    ignoreUnusedModels: false,
    silent: true,
    ...options
  } as Options);
  gen.generate();
  return outDir;
}

function listTsFiles(dir: string): string[] {
  return fs.readdirSync(dir).flatMap(entry => {
    const file = path.join(dir, entry);
    return fs.statSync(file).isDirectory() ? listTsFiles(file) : [file];
  }).filter(file => file.endsWith('.ts'));
}

/**
 * Every generated TypeScript file must parse, and marker names must not appear
 * as executable identifiers or standalone string literals produced by a breakout.
 */
function assertGeneratedIsSafe(outDir: string, markers: string[]) {
  const files = listTsFiles(outDir);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const result = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        experimentalDecorators: true
      },
      reportDiagnostics: true
    });
    const errors = (result.diagnostics ?? [])
      .filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)
      .map(diagnostic => `${file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    expect(errors).toEqual([]);

    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const leaked: string[] = [];
    const visit = (node: ts.Node) => {
      if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && markers.includes(node.text)) {
        leaked.push(`${file}: ${node.text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    expect(leaked).toEqual([]);
  }
}

describe('Security escaping', () => {

  it('escapes reported string sinks and rejects invalid parameter locations', () => {
    const rootUrl = 'https://api.example.com\'; static { globalThis.ROOT_PWN = true; } x: string = \'';
    const operationPath = '/a\\\'; globalThis.PATH_PWN = true; //';
    const parameterName = 'limit\', globalThis.NAME_PWN = true, \'';
    const requestMediaType = 'application/json\'; globalThis.REQ_MT_PWN = true; //';
    const responseMediaType = 'application/json\'; globalThis.RESP_MT_PWN = true; //';
    const spec = {
      openapi: '3.0.3',
      info: { title: 'Security', version: '1.0.0' },
      servers: [{ url: rootUrl }],
      paths: {
        [operationPath]: {
          post: {
            operationId: 'secureOperation',
            parameters: [
              { name: parameterName, in: 'query', schema: { type: 'string' } },
              {
                name: 'invalidLocation',
                in: 'query\');globalThis.IN_PWN++;//',
                schema: { type: 'string' }
              }
            ],
            requestBody: {
              required: true,
              content: {
                [requestMediaType]: { schema: { type: 'string' } }
              }
            },
            responses: {
              '200': {
                description: 'ok',
                content: {
                  [responseMediaType]: { schema: { type: 'string' } }
                }
              }
            }
          }
        }
      }
    };

    const outDir = generate('reported-sinks', spec);
    assertGeneratedIsSafe(outDir, [
      'ROOT_PWN', 'PATH_PWN', 'NAME_PWN', 'REQ_MT_PWN', 'RESP_MT_PWN', 'IN_PWN'
    ]);

    const fnDir = path.join(outDir, 'fn');
    const fnFiles = listTsFiles(fnDir);
    const generated = fnFiles.map(file => fs.readFileSync(file, 'utf8')).join('\n');
    expect(generated).toContain('limit');
    expect(generated).toContain('application/json');
    expect(generated).not.toContain('invalidLocation');
  });

  it('escapes identifiers, inline types, enum names/values and namespaces', () => {
    const escapeIdProperty = 'foo\\\': string; }; globalThis.ESC_PWN++; interface Dummy { a: string//';
    const inlineProperty = 'x\': string; }; globalThis.INLINE_PWN++; type Dummy = { a: string//';
    const enumMemberName = 'A = 1 } ; globalThis.ENUM_NAME_PWN++ ; enum Dummy { B';
    const enumValue = 'v\\\'; globalThis.ENUM_VALUE_PWN++; //';
    const numericEnumValue = 'numberValue\'; globalThis.NUM_ENUM_PWN++; //';
    const discriminatorProperty = 'kind\': string; }; globalThis.DISC_PROP_PWN++; type Dummy2 = { a';
    const discriminatorValue = 'disc\'; globalThis.DISC_VALUE_PWN++; type Dummy3 = { a';
    const orphanRequired = 'evil\\\'; }; globalThis.ORPHAN_PWN++; type Dummy4 = { a';
    const namespaceSchemaName = 'Evil\';globalThis[\'NS_PWN\']++;let z=\'.Thing';
    const invalidSchemaType = 'string; globalThis.TYPE_PWN++; type Dummy5 = string';
    const invalidSchemaTypeArrayEntry = 'number; globalThis.TYPE_ARRAY_PWN++; type Dummy6 = string';

    const spec = {
      openapi: '3.0.3',
      info: { title: 'Security', version: '1.0.0' },
      paths: {
        '/models': {
          get: {
            operationId: 'models',
            responses: {
              '200': {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: {
                      oneOf: [
                        { $ref: '#/components/schemas/EvilProps' },
                        { $ref: '#/components/schemas/InlineModel' },
                        { $ref: '#/components/schemas/Derived' },
                        { $ref: '#/components/schemas/DerivedRequired' },
                        { $ref: `#/components/schemas/${namespaceSchemaName}` }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      },
      components: {
        schemas: {
          EvilProps: {
            type: 'object',
            properties: {
              [escapeIdProperty]: { type: 'string' }
            }
          },
          InlineModel: {
            allOf: [{
              type: 'object',
              properties: {
                [inlineProperty]: { type: 'string' }
              }
            }]
          },
          EnumModel: {
            type: 'string',
            enum: [enumValue],
            'x-enumNames': [enumMemberName]
          },
          NumericEnum: {
            type: 'number',
            enum: [numericEnumValue]
          },
          InvalidSchemaType: {
            type: invalidSchemaType
          },
          InvalidSchemaTypeArray: {
            type: ['string', invalidSchemaTypeArrayEntry]
          },
          Base: {
            type: 'object',
            discriminator: {
              propertyName: discriminatorProperty,
              mapping: {
                [discriminatorValue]: '#/components/schemas/Derived'
              }
            },
            properties: {
              base: { type: 'string' }
            }
          },
          Derived: {
            allOf: [{ $ref: '#/components/schemas/Base' }]
          },
          BaseRequired: {
            type: 'object',
            properties: {
              [orphanRequired]: { type: 'string' }
            }
          },
          DerivedRequired: {
            required: [orphanRequired],
            allOf: [{ $ref: '#/components/schemas/BaseRequired' }]
          },
          [namespaceSchemaName]: {
            type: 'string'
          }
        }
      }
    };

    const outDir = generate('named-sinks', spec, { enumStyle: 'pascal' });
    assertGeneratedIsSafe(outDir, [
      'ESC_PWN', 'INLINE_PWN', 'ENUM_NAME_PWN', 'ENUM_VALUE_PWN', 'NUM_ENUM_PWN',
      'DISC_PROP_PWN', 'DISC_VALUE_PWN', 'ORPHAN_PWN', 'NS_PWN',
      'TYPE_PWN', 'TYPE_ARRAY_PWN'
    ]);

    const modelFiles = listTsFiles(path.join(outDir, 'models'));
    const modelSources = modelFiles.map(file => fs.readFileSync(file, 'utf8')).join('\n');
    expect(modelSources).toContain('EvilProps');
    expect(modelSources).toContain('RequiredProperties');
  });

  it('sanitizes x-operation-name before emitting identifiers', () => {
    const spec = {
      openapi: '3.0.3',
      info: { title: 'Security', version: '1.0.0' },
      paths: {
        '/operation-name': {
          get: {
            operationId: 'safeOperation',
            'x-operation-name': 'evil() { globalThis.OP_PWN++; } //',
            responses: {
              '200': { description: 'ok' }
            }
          }
        }
      }
    };

    const outDir = generate('operation-name', spec);
    assertGeneratedIsSafe(outDir, ['OP_PWN']);
    const files = listTsFiles(outDir);
    const generated = files.map(file => fs.readFileSync(file, 'utf8')).join('\n');
    expect(generated).not.toContain('globalThis.OP_PWN');
  });
});
