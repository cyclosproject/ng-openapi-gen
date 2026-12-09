// The JIT compiler is needed to use Angular classes outside an Angular build
import '@angular/compiler';
import { FetchBackend, HttpClient, HttpEvent, HttpHandler, HttpRequest } from '@angular/common/http';
import { DestroyRef, Injector, NgZone, ɵINJECTOR_SCOPE as injectorScope } from '@angular/core';
import fs from 'fs-extra';
import { IncomingHttpHeaders, ServerResponse, createServer } from 'http';
import { AddressInfo } from 'net';
import path from 'path';
import { Observable } from 'rxjs';
import ts from 'typescript';
import { NgOpenApiGen } from '../lib/ng-openapi-gen';
import { OpenAPIObject } from '../lib/openapi-typings';
import { Options } from '../lib/options';

/** Generates the code of a specification */
export function generate(spec: unknown, options: unknown): NgOpenApiGen {
  const gen = new NgOpenApiGen(spec as OpenAPIObject, { ...options as Options });
  gen.generate();
  return gen;
}

/** Reads a generated file */
export function read(gen: NgOpenApiGen, file: string): string {
  return fs.readFileSync(path.join(gen.outDir, file), 'utf-8');
}

/**
 * Type-checks all generated files with strict compiler flags, optionally with additional code using them.
 * Returns the error messages.
 */
export function typeCheck(gen: NgOpenApiGen, usage?: string): string[] {
  if (usage) {
    fs.writeFileSync(path.join(gen.outDir, 'usage.ts'), usage);
  }
  const files: string[] = [];
  const collect = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        collect(file);
      } else if (file.endsWith('.ts')) {
        files.push(file);
      }
    }
  };
  collect(gen.outDir);
  const program = ts.createProgram(files, {
    strict: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    noImplicitReturns: true,
    noEmit: true,
    skipLibCheck: true,
    experimentalDecorators: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: []
  });
  return ts.getPreEmitDiagnostics(program).map(d =>
    `${d.file ? path.relative(gen.outDir, d.file.fileName) : ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
}

/** Imports a generated module, so that it can be run */
export function load(gen: NgOpenApiGen, file: string): Promise<any> {
  const target = path.resolve(gen.outDir, `${file}.ts`);
  return import(/* @vite-ignore */ target);
}

/** An actual HttpClient, using the fetch backend of Angular, optionally with an interceptor */
export function createHttpClient(intercept?: (request: HttpRequest<unknown>, next: HttpHandler) => Observable<HttpEvent<unknown>>): HttpClient {
  const injector = Injector.create({
    providers: [
      { provide: injectorScope, useValue: 'root' },
      { provide: NgZone, useValue: { runOutsideAngular: (fn: () => unknown) => fn() } },
      { provide: DestroyRef, useValue: { destroyed: false } },
      { provide: FetchBackend, useClass: FetchBackend }
    ]
  });
  const backend = injector.get(FetchBackend);
  return new HttpClient(intercept ? { handle: (request: HttpRequest<unknown>) => intercept(request, backend) } : backend);
}

export interface ReceivedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A local server which records requests */
export async function startServer() {
  const requests: ReceivedRequest[] = [];
  const result = {
    url: '',
    requests,
    /** How to answer the next requests */
    respond: (response: ServerResponse): void => {
      response.setHeader('Content-Type', 'application/json');
      response.end('{}');
    },
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    })
  };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        method: request.method!,
        url: request.url!,
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf-8')
      });
      result.respond(response);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  result.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return result;
}
